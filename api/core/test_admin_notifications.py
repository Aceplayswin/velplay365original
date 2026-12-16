"""The admin console's notification feed.

    python manage.py test core.test_admin_notifications

* A first call returns a cursor and no items: opening the console announces
  nothing that came before it.
* A poll returns players' deposit and withdrawal requests and public agent and
  affiliate applications, and leaves out money staff moved themselves and
  accounts staff created directly.
* Each poll looks back OVERLAP before its cursor, for rows that committed late.
* A role sees only the kinds whose page it may view.
* The summary counts what arrived while the console was closed.

Needs a MySQL user allowed to create the test database (see
core/test_affiliate_managers.py): the real ``database/init.sql`` is loaded
into Django's empty test database.
"""

from datetime import timedelta

from django.conf import settings
from django.db import DatabaseError, connection
from django.test import TestCase
from django.utils import timezone

from core.admin_notifications import OVERLAP, to_ms
from core.auth_jwt import sign_token
from core.backoffice_models import StaffGroup, StaffGroupPermission
from core.models import Agent, Affiliate, Transaction, User
from core.services import hash_password, login_admin

FEED = '/api/v1/admin/notifications/feed'
PASSWORD = 'correct-horse-1'
ER_EMPTY_QUERY = 1065


def setUpModule():
    if connection.vendor != 'mysql':
        return
    schema = (settings.BASE_DIR / 'database' / 'init.sql').read_text(encoding='utf-8')
    schema = schema.split('\nDELIMITER ', 1)[0]
    with connection.cursor() as cursor:
        for statement in schema.split(';\n'):
            try:
                cursor.execute(statement)
            except DatabaseError as exc:
                if exc.args[0] != ER_EMPTY_QUERY:
                    raise
    connection.close()


class FeedTests(TestCase):
    def setUp(self):
        self.admin = User.objects.create(
            username='owner@example.com', role=User.Role.ADMIN,
            password_hash=hash_password(PASSWORD),
        )
        self.token = login_admin(self.admin.username, PASSWORD)['token']
        self.player = User.objects.create(
            username='9000000001', phone='9000000001', full_name='Asha Player',
            role=User.Role.USER,
        )
        self.seq = 0

    # --- helpers -----------------------------------------------------------

    def _get(self, token=None, **params):
        headers = {'HTTP_AUTHORIZATION': f'Bearer {token or self.token}'}
        return self.client.get(FEED, params, **headers)

    def _feed(self, **params):
        response = self._get(**params)
        self.assertEqual(response.status_code, 200, response.content)
        return response.json()

    def _at(self, row, when):
        """Back-date a row; auto_now_add ignores a value given on create."""
        field = 'created_at' if isinstance(row, Transaction) else 'applied_at'
        type(row).objects.filter(id=row.id).update(**{field: when})
        return row

    def _tx(self, tx_type='deposit', when=None, **fields):
        fields.setdefault('payment_method', 'upi')
        fields.setdefault('status', Transaction.Status.PENDING)
        tx = Transaction.objects.create(
            user=self.player, type=tx_type, amount='1500.00', **fields,
        )
        return self._at(tx, when) if when else tx

    def _agent(self, when=None, applied=True, **fields):
        self.seq += 1
        fields.setdefault('status', Agent.Status.PENDING)
        agent = Agent.objects.create(
            code=f'TAG{self.seq}', username=f'test_agent_{self.seq}',
            name=f'Agent {self.seq}',
            applied_at=timezone.now() if applied else None, **fields,
        )
        return self._at(agent, when) if when and applied else agent

    def _affiliate(self, when=None, applied=True):
        self.seq += 1
        affiliate = Affiliate.objects.create(
            code=f'TAF{self.seq}', name=f'Partner {self.seq}',
            email=f'partner{self.seq}@example.com', status=Affiliate.Status.PENDING,
            applied_at=timezone.now() if applied else None,
        )
        return self._at(affiliate, when) if when and applied else affiliate

    @staticmethod
    def _keys(body):
        return {item['key'] for item in body['items']}

    # --- tests -------------------------------------------------------------

    def test_first_call_returns_a_cursor_and_no_items(self):
        self._tx()
        body = self._feed()
        self.assertEqual(body['items'], [])
        self.assertIsInstance(body['now'], int)
        self.assertEqual(
            body['kinds'],
            ['deposit', 'withdrawal', 'agent_application', 'affiliate_application'],
        )

    def test_first_call_marks_the_look_back_window_seen(self):
        # The next poll looks back OVERLAP, so anything in that window must be
        # reported as seen now or it would be announced as new.
        recent = self._tx()
        body = self._feed()
        self.assertIn(f'deposit:{recent.id}', body['seen'])

    def test_a_poll_returns_requests_and_applications(self):
        cursor = self._feed()['now']
        deposit = self._tx('deposit')
        withdrawal = self._tx('withdrawal', reference_number='UPI: asha@upi')
        agent = self._agent(company_name='Asha Exchange')
        affiliate = self._affiliate()

        body = self._feed(after=cursor)
        self.assertEqual(self._keys(body), {
            f'deposit:{deposit.id}',
            f'withdrawal:{withdrawal.id}',
            f'agent_application:{agent.id}',
            f'affiliate_application:{affiliate.id}',
        })
        by_kind = {item['kind']: item for item in body['items']}
        self.assertEqual(by_kind['deposit']['amount'], 1500.0)
        self.assertEqual(by_kind['deposit']['method'], 'upi')
        self.assertEqual(by_kind['deposit']['player']['fullName'], 'Asha Player')
        self.assertEqual(by_kind['agent_application']['company'], 'Asha Exchange')

    def test_money_staff_moved_and_staff_created_accounts_are_left_out(self):
        cursor = self._feed()['now']
        self._tx('deposit', payment_method='agent_transfer', status='completed')
        self._tx('withdrawal', payment_method='agent_transfer', status='completed')
        self._tx('adjustment', payment_method='manual_real_money', status='completed')
        self._tx('bet_settlement', payment_method=None, status='completed')
        self._agent(applied=False, status=Agent.Status.ACTIVE)
        self._affiliate(applied=False)
        no_method = self._tx('deposit', payment_method=None)

        # A deposit without a payment method is still a player's request.
        self.assertEqual(self._keys(self._feed(after=cursor)), {f'deposit:{no_method.id}'})

    def test_a_poll_looks_back_for_rows_that_committed_late(self):
        now = timezone.now()
        late = self._tx(when=now - OVERLAP + timedelta(seconds=10))
        old = self._tx(when=now - OVERLAP - timedelta(seconds=10))
        keys = self._keys(self._feed(after=to_ms(now)))
        self.assertIn(f'deposit:{late.id}', keys)
        self.assertNotIn(f'deposit:{old.id}', keys)

    def test_newest_first(self):
        now = timezone.now()
        older = self._tx(when=now - timedelta(seconds=5))
        newer = self._agent(when=now)
        body = self._feed(after=to_ms(now - timedelta(seconds=20)))
        self.assertEqual(
            [item['key'] for item in body['items']],
            [f'agent_application:{newer.id}', f'deposit:{older.id}'],
        )

    def test_a_role_sees_only_the_pages_it_may_view(self):
        group = StaffGroup.objects.create(name='Cashier desk')
        StaffGroupPermission.objects.create(group=group, module='withdrawals', permission='view')
        # An action grant without view does not count.
        StaffGroupPermission.objects.create(group=group, module='deposits', permission='approve')
        self.admin.staff_group_id = group.id
        self.admin.save(update_fields=['staff_group_id'])

        cursor = self._feed()['now']
        self._tx('deposit')
        withdrawal = self._tx('withdrawal')
        self._agent()
        self._affiliate()

        body = self._feed(after=cursor)
        self.assertEqual(body['kinds'], ['withdrawal'])
        self.assertEqual(self._keys(body), {f'withdrawal:{withdrawal.id}'})

    def test_summary_counts_what_arrived_while_closed(self):
        now = timezone.now()
        closed_at = now - timedelta(minutes=20)
        self._tx('deposit', when=now - timedelta(minutes=10))
        self._tx('deposit', when=now - timedelta(minutes=5))
        self._tx('withdrawal', when=now - timedelta(minutes=5))
        self._affiliate(when=now - timedelta(minutes=8))
        self._tx('deposit', when=now - timedelta(minutes=30))  # before it closed

        body = self._feed(after=to_ms(closed_at), summary='1')
        self.assertEqual(body['items'], [])
        self.assertEqual(body['summary'], {
            'deposit': 2, 'withdrawal': 1, 'agent_application': 0, 'affiliate_application': 1,
        })

    def test_summary_marks_the_look_back_window_seen(self):
        now = timezone.now()
        just_now = self._tx(when=now - timedelta(seconds=5))
        body = self._feed(after=to_ms(now - timedelta(minutes=5)), summary='1')
        self.assertEqual(body['summary']['deposit'], 1)
        self.assertIn(f'deposit:{just_now.id}', body['seen'])

    def test_pending_counts_match_each_page(self):
        # init.sql seeds rows of its own, so compare against a baseline.
        before = self._feed()['pending']
        self._tx('deposit', status=Transaction.Status.PENDING)
        self._tx('deposit', status=Transaction.Status.PROCESSING)
        self._tx('deposit', status=Transaction.Status.COMPLETED)
        self._tx('withdrawal', status=Transaction.Status.PENDING)
        self._tx('withdrawal', status=Transaction.Status.REJECTED)
        self._agent()
        self._agent(status=Agent.Status.INFO_REQUESTED)
        self._affiliate()
        self._affiliate()

        after = self._feed(after=self._feed()['now'])['pending']
        self.assertEqual(
            {kind: after[kind] - before[kind] for kind in after},
            {'deposit': 2, 'withdrawal': 1, 'agent_application': 1, 'affiliate_application': 2},
        )

    def test_pending_counts_only_for_pages_the_role_may_view(self):
        group = StaffGroup.objects.create(name='Partner desk')
        StaffGroupPermission.objects.create(
            group=group, module='affiliate_applications', permission='view',
        )
        self.admin.staff_group_id = group.id
        self.admin.save(update_fields=['staff_group_id'])
        self.assertEqual(list(self._feed()['pending']), ['affiliate_application'])

    def test_a_cursor_from_the_future_is_pulled_back_to_now(self):
        body = self._feed(after=to_ms(timezone.now() + timedelta(days=1)))
        self.assertEqual(body['items'], [])

    def test_a_bad_cursor_is_refused(self):
        self.assertEqual(self._get(after='yesterday').status_code, 400)

    def test_reads_live_from_a_demo_page(self):
        # The console sends X-Data-Env: live for this call from Demo pages too.
        cursor = self._feed()['now']
        deposit = self._tx()
        response = self.client.get(
            FEED, {'after': cursor},
            HTTP_AUTHORIZATION=f'Bearer {self.token}', HTTP_X_DATA_ENV='live',
        )
        self.assertEqual(response.status_code, 200)
        self.assertIn(f'deposit:{deposit.id}', self._keys(response.json()))

    def test_needs_a_console_session(self):
        self.assertEqual(self.client.get(FEED).status_code, 401)
        player = sign_token({'sub': self.player.id, 'role': 'user'})
        self.assertEqual(self._get(token=player).status_code, 403)
