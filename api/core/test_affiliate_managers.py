"""The promise this feature makes: a manager sees their assigned affiliates, and
nothing else.

    python manage.py test core.test_affiliate_managers

Needs a MySQL user allowed to create the test database. The router never migrates,
so Django's test database starts empty and the real ``database/init.sql`` is loaded
into it. The tests therefore run on the production columns, enums and foreign keys.
"""

import csv
import io
import json
from datetime import timedelta
from decimal import Decimal
from unittest.mock import patch

from django.conf import settings
from django.core import signing
from django.db import DatabaseError, connection
from django.test import TestCase
from django.utils import timezone

from core.affiliate_manager_models import AffiliateManager, AffiliateManagerAssignment
from core.affiliate_models import (Affiliate, AffiliateClick, AffiliateCommissionLedger,
                                   AffiliatePayout, AffiliateReferral)
from core.auth_jwt import sign_token
from core.backoffice_models import StaffGroup, StaffGroupPermission
from core.models import Transaction, User
from core.services import hash_password, start_admin_session
from tenants.state import get_current_tenant_id

PANEL = '/api/v1/affiliate-manager'
CONSOLE = '/api/v1/admin/affiliate-managers'
PASSWORD = 'correct-horse-1'
ER_EMPTY_QUERY = 1065


def setUpModule():
    schema = (settings.BASE_DIR / 'database' / 'init.sql').read_text(encoding='utf-8')
    # Stop before the stored procedures at the end of the dump. They need the mysql
    # client's DELIMITER command, and nothing these tests reach calls them.
    schema = schema.split('\nDELIMITER ', 1)[0]
    with connection.cursor() as cursor:
        # A mysqldump file: every statement ends in a semicolon at the end of a line.
        for statement in schema.split(';\n'):
            try:
                cursor.execute(statement)
            except DatabaseError as exc:
                # MySQL reads MariaDB's `/*M! ... */` lines and a trailing comment
                # as empty queries. Anything else is a real failure.
                if exc.args[0] != ER_EMPTY_QUERY:
                    raise
    # The dump leaves session settings behind (autocommit, sql_mode, time zone).
    connection.close()


class Base(TestCase):
    def setUp(self):
        self.admin = User.objects.create(
            username='owner', role=User.Role.ADMIN, password_hash=hash_password('x' * 12),
        )
        self.admin_token = start_admin_session(self.admin)
        self.mine = self._affiliate('MINE', 'Mine Media', total_commission=Decimal('100'))
        self.other = self._affiliate('OTHER', 'Other Media', total_commission=Decimal('900'))
        self.manager = self._create_manager('ravi')

    def _affiliate(self, code, name, **fields):
        fields.setdefault('status', Affiliate.Status.APPROVED)
        return Affiliate.objects.create(
            code=code, name=name, email=f'{code.lower()}@example.com', **fields
        )

    def _call(self, method, path, token=None, body=None):
        headers = {'HTTP_AUTHORIZATION': f'Bearer {token}'} if token else {}
        return getattr(self.client, method)(
            path,
            data=json.dumps(body) if body is not None else None,
            content_type='application/json',
            **headers,
        )

    def _create_manager(self, login_id, password=PASSWORD):
        res = self._call('post', CONSOLE, self.admin_token, {
            'loginId': login_id, 'name': login_id.title(), 'password': password,
        })
        self.assertEqual(res.status_code, 201, res.content)
        return AffiliateManager.objects.get(id=res.json()['id'])

    def _assign(self, manager, *affiliates):
        res = self._call('put', f'{CONSOLE}/{manager.id}/affiliates', self.admin_token, {
            'affiliateIds': [a.id for a in affiliates],
        })
        self.assertEqual(res.status_code, 200, res.content)
        return res.json()

    def _login(self, login_id='ravi', password=PASSWORD):
        res = self._call('post', f'{PANEL}/auth/login', body={
            'loginId': login_id, 'password': password,
        })
        self.assertEqual(res.status_code, 200, res.content)
        return res.json()['token']


class ManagerCommissionTermsTests(Base):
    def test_admin_sets_manager_terms_without_changing_affiliate_terms(self):
        original_type = self.mine.commission_type
        original_rate = self.mine.commission_rate

        res = self._call('patch', f'{CONSOLE}/{self.manager.id}', self.admin_token, {
            'commissionModel': 'affiliate_commission_percentage',
            'commissionRate': 12.5,
        })

        self.assertEqual(res.status_code, 200, res.content)
        self.assertEqual(res.json()['commission_model'], 'affiliate_commission_percentage')
        self.assertEqual(res.json()['commission_rate'], 12.5)
        self.mine.refresh_from_db()
        self.assertEqual(self.mine.commission_type, original_type)
        self.assertEqual(self.mine.commission_rate, original_rate)

    def test_manager_commission_is_a_separate_dashboard_value(self):
        self._assign(self.manager, self.mine)
        AffiliateManager.objects.filter(id=self.manager.id).update(
            commission_model=AffiliateManager.CommissionModel.AFFILIATE_COMMISSION_PERCENTAGE,
            commission_rate=Decimal('10'),
        )
        body = self._call('get', f'{PANEL}/dashboard', self._login()).json()

        self.assertEqual(body['affiliate_commission']['total'], 100)
        self.assertEqual(body['manager_commission'], {
            'model': 'affiliate_commission_percentage',
            'rate': 10,
            'base_affiliate_commission': 100,
            'amount': 10,
        })

    def test_invalid_manager_rate_is_rejected(self):
        res = self._call('patch', f'{CONSOLE}/{self.manager.id}', self.admin_token, {
            'commissionModel': 'affiliate_commission_percentage',
            'commissionRate': 101,
        })
        self.assertEqual(res.status_code, 400, res.content)


class InviteCodeTests(Base):
    def _apply(self, code, email='new@example.com'):
        res = self._call('post', '/api/v1/affiliate/apply', body={
            'fullName': 'New Partner', 'email': email, 'password': PASSWORD,
            'parentAffiliateCode': code,
        })
        self.assertEqual(res.status_code, 201, res.content)
        return Affiliate.objects.get(id=res.json()['affiliateId'])

    def _code(self):
        res = self._call('get', f'{PANEL}/invite-link', self._login())
        self.assertEqual(res.status_code, 200, res.content)
        body = res.json()
        self.assertTrue(body['url'].endswith(f"/apply?ref={body['code']}"))
        return body['code']

    def _holder(self, affiliate):
        row = AffiliateManagerAssignment.objects.filter(affiliate_id=affiliate.id).first()
        return row.manager_id if row else None

    def test_link_needs_a_manager_session(self):
        self.assertEqual(self._call('get', f'{PANEL}/invite-link').status_code, 401)

    def test_application_joins_the_manager_once_approved(self):
        affiliate = self._apply(self._code())
        self.assertEqual(self._holder(affiliate), self.manager.id)
        self.assertIsNone(affiliate.parent_id)

        panel = self._login()
        self.assertEqual(self._call('get', f'{PANEL}/affiliates', panel).json()['total'], 0)

        affiliate.status = Affiliate.Status.APPROVED
        affiliate.save(update_fields=['status'])
        panel = self._login()
        rows = self._call('get', f'{PANEL}/affiliates', panel).json()['records']
        self.assertEqual([r['id'] for r in rows], [affiliate.id])

    def test_typed_code_works_in_any_case(self):
        affiliate = self._apply(f'  {self._code().lower()} ')
        self.assertEqual(self._holder(affiliate), self.manager.id)

    def test_sponsor_lookup_recognises_a_manager_code(self):
        code = self._code()
        body = self._call('get', f'/api/v1/affiliate/sponsor?code={code.lower()}').json()
        self.assertEqual(body, {'valid': True, 'name': 'Ravi', 'code': code})

    def _old_link_token(self, manager_id):
        return signing.Signer(
            salt=f'affiliate-manager-invite:{get_current_tenant_id()}', sep='.'
        ).sign(str(manager_id))

    def test_old_link_resolves_to_the_managers_code(self):
        code = self._code()
        token = self._old_link_token(self.manager.id)
        body = self._call('get', f'/api/v1/affiliate/sponsor?code={token}').json()
        self.assertEqual(body, {'valid': True, 'name': 'Ravi', 'code': code})
        self.assertEqual(self._holder(self._apply(body['code'])), self.manager.id)

    def test_forged_old_link_is_rejected(self):
        other = self._create_manager('other')
        signature = self._old_link_token(self.manager.id).split('.', 1)[1]
        body = self._call(
            'get', f'/api/v1/affiliate/sponsor?code={other.id}.{signature}'
        ).json()
        self.assertEqual(body, {'valid': False})

    def test_partner_codes_still_set_the_parent(self):
        affiliate = self._apply('MINE')
        self.assertEqual(affiliate.parent_id, self.mine.id)
        self.assertIsNone(self._holder(affiliate))

    def test_forged_code_is_a_normal_application(self):
        other = self._create_manager('other')
        forged = f"MGR-{other.id}-{self._code().rsplit('-', 1)[1]}"
        self.assertIsNone(self._holder(self._apply(forged)))
        body = self._call('get', f'/api/v1/affiliate/sponsor?code={forged}').json()
        self.assertEqual(body, {'valid': False})

    def test_suspended_managers_code_is_a_normal_application(self):
        code = self._code()
        self.manager.status = AffiliateManager.Status.SUSPENDED
        self.manager.save(update_fields=['status'])
        self.assertIsNone(self._holder(self._apply(code)))

    def test_applicant_is_not_counted_or_dropped_by_the_console(self):
        applicant = self._apply(self._code())

        records = self._call('get', CONSOLE, self.admin_token).json()['records']
        self.assertEqual(records[0]['assigned_count'], 0)

        # The picker never lists applicants, so saving it must leave them in place.
        self._assign(self.manager, self.mine)
        self.assertEqual(self._holder(applicant), self.manager.id)


class PerformanceTests(Base):
    def setUp(self):
        super().setUp()
        self._assign(self.manager, self.mine)
        self.today = timezone.now()
        self.yesterday = self.today - timedelta(days=1)

    def _player(self, username, affiliate, **fields):
        player = User.objects.create(username=username, role=User.Role.USER)
        AffiliateReferral.objects.create(affiliate=affiliate, user=player, **fields)
        return player

    def _clicks(self, affiliate, count, when):
        ids = [AffiliateClick.objects.create(affiliate=affiliate).id for _ in range(count)]
        # created_at is stamped on insert, so moving it takes a second write.
        AffiliateClick.objects.filter(id__in=ids).update(created_at=when)

    def _transaction(self, player, tx_type, amount, status=Transaction.Status.COMPLETED):
        return Transaction.objects.create(user=player, type=tx_type, amount=amount, status=status)

    def _performance(self, query='', affiliate=None):
        affiliate = affiliate or self.mine
        return self._call('get', f'{PANEL}/affiliates/{affiliate.id}/performance{query}', self._login())

    def test_counts_per_day_cover_only_this_affiliate(self):
        self._assign(self.manager, self.mine, self.other)
        self._clicks(self.mine, 1, self.today)
        self._clicks(self.mine, 2, self.yesterday)
        self._clicks(self.other, 5, self.today)
        self._player('p1', self.mine, attributed_at=self.yesterday)
        self._player('p2', self.other, attributed_at=self.today)

        body = self._performance().json()
        self.assertEqual(body['totals']['clicks'], 3)
        self.assertEqual(body['totals']['signups'], 1)

        days = {d['date']: d for d in body['daily']}
        self.assertEqual(len(days), 30)
        today = days[self.today.date().isoformat()]
        yesterday = days[self.yesterday.date().isoformat()]
        self.assertEqual((today['clicks'], today['signups']), (1, 0))
        self.assertEqual((yesterday['clicks'], yesterday['signups']), (2, 1))

    def test_range_leaves_out_other_days(self):
        old = self.today - timedelta(days=10)
        self._clicks(self.mine, 4, old)

        self.assertEqual(self._performance('?days=7').json()['totals']['clicks'], 0)
        day = old.date().isoformat()
        body = self._performance(f'?from={day}&to={day}').json()
        self.assertEqual(body['totals']['clicks'], 4)
        self.assertEqual(len(body['daily']), 1)

    def test_long_range_keeps_the_most_recent_days(self):
        body = self._performance('?from=2000-01-01&to=2026-01-31').json()
        self.assertEqual(len(body['daily']), 366)
        self.assertEqual(body['daily'][0]['date'], '2026-01-31')

    def test_money_counts_only_completed_transactions(self):
        player = self._player('p1', self.mine, attributed_at=self.today)
        self._transaction(player, Transaction.TxType.DEPOSIT, Decimal('500'))
        self._transaction(player, Transaction.TxType.WITHDRAWAL, Decimal('120'))
        self._transaction(player, Transaction.TxType.WITHDRAWAL, Decimal('999'),
                          Transaction.Status.PENDING)

        totals = self._performance().json()['totals']
        self.assertEqual(totals['deposits'], 500)
        self.assertEqual(totals['withdrawals'], 120)

    def test_bonus_is_bonus_money_added_by_hand_and_never_a_deduction(self):
        player = self._player('p1', self.mine, attributed_at=self.today)
        self._transaction(player, Transaction.TxType.DEPOSIT, Decimal('500'))
        # Wallet adjustments are stored signed: a deduction is negative.
        for amount in (Decimal('300'), Decimal('-80')):
            Transaction.objects.create(
                user=player, type=Transaction.TxType.BONUS_CREDIT, amount=amount,
                status=Transaction.Status.COMPLETED, payment_method='manual_bonus_money')
        # A manual Real Money addition is not a bonus.
        Transaction.objects.create(
            user=player, type=Transaction.TxType.ADJUSTMENT, amount=Decimal('40'),
            status=Transaction.Status.COMPLETED, payment_method='manual_real_money')

        totals = self._performance().json()['totals']
        self.assertEqual(totals['bonus'], 300)
        # Neither one is a deposit or a withdrawal, so commission's base is unchanged.
        self.assertEqual(totals['deposits'], 500)
        self.assertEqual(totals['withdrawals'], 0)

    def test_commission_leaves_out_clawed_back_entries(self):
        ledger = AffiliateCommissionLedger.objects
        for key, status, amount in (
            ('kept', AffiliateCommissionLedger.Status.PENDING, Decimal('40')),
            ('gone', AffiliateCommissionLedger.Status.CLAWED_BACK, Decimal('900')),
        ):
            ledger.create(
                affiliate=self.mine, amount=amount, status=status, dedupe_key=key,
                entry_type=AffiliateCommissionLedger.EntryType.values[0],
                base_kind=AffiliateCommissionLedger.BaseKind.values[0],
                period_start=self.today.date(), period_end=self.today.date(),
            )
        self.assertEqual(self._performance().json()['totals']['commission'], 40)

    def test_affiliate_outside_the_assignment_answers_not_found(self):
        res = self._performance(affiliate=self.other)
        self.assertEqual(res.status_code, 404)
        self.assertEqual(res.json()['error'], 'Affiliate not found')

    def test_dashboard_total_withdrawal_covers_only_assigned_and_completed(self):
        mine = self._player('p1', self.mine)
        other = self._player('p2', self.other)
        self._transaction(mine, Transaction.TxType.WITHDRAWAL, Decimal('200'))
        self._transaction(mine, Transaction.TxType.WITHDRAWAL, Decimal('50'),
                          Transaction.Status.REJECTED)
        self._transaction(mine, Transaction.TxType.DEPOSIT, Decimal('900'))
        self._transaction(other, Transaction.TxType.WITHDRAWAL, Decimal('7000'))

        players = self._call('get', f'{PANEL}/dashboard', self._login()).json()['players']
        self.assertEqual(players['total_withdrawals'], 200)
        self.assertEqual(players['withdrawals_30d'], 200)


class ConsolePerformanceTests(PerformanceTests):
    """The console reads the same report for any affiliate, assigned or not, so the
    inherited tests also prove the two endpoints agree."""

    def _performance(self, query='', affiliate=None):
        affiliate = affiliate or self.mine
        return self._call('get', f'/api/v1/admin/affiliates/{affiliate.id}/performance{query}',
                          self.admin_token)

    def test_affiliate_outside_the_assignment_answers_not_found(self):
        self.assertEqual(self._performance(affiliate=self.other).status_code, 200)

    def test_unknown_affiliate_answers_not_found(self):
        res = self._call('get', '/api/v1/admin/affiliates/999999/performance', self.admin_token)
        self.assertEqual(res.status_code, 404)
        self.assertEqual(res.json()['error'], 'Affiliate not found')

    def test_needs_a_staff_session(self):
        path = f'/api/v1/admin/affiliates/{self.mine.id}/performance'
        self.assertEqual(self._call('get', path).status_code, 401)
        self.assertEqual(self._call('get', path, self._login()).status_code, 403)


class ManagerListTotalsTests(Base):
    """The console's manager list adds up each manager's assigned affiliates,
    over the requested date range."""

    def setUp(self):
        super().setUp()
        self.today = timezone.now()
        self.last_week = self.today - timedelta(days=7)
        self.second = self._affiliate('SECOND', 'Second Media')
        self.sita = self._create_manager('sita')
        self._assign(self.manager, self.mine, self.second)
        self._assign(self.sita, self.other)

    def _clicks(self, affiliate, count, when):
        ids = [AffiliateClick.objects.create(affiliate=affiliate).id for _ in range(count)]
        AffiliateClick.objects.filter(id__in=ids).update(created_at=when)

    def _player(self, username, affiliate, when):
        player = User.objects.create(username=username, role=User.Role.USER)
        AffiliateReferral.objects.create(affiliate=affiliate, user=player,
                                         attributed_at=when, first_deposit_at=when)
        return player

    def _txn(self, player, tx_type, amount, when, status=Transaction.Status.COMPLETED):
        tx = Transaction.objects.create(user=player, type=tx_type, amount=amount, status=status)
        # Completion time is updated_at, stamped on save, so moving it takes a second write.
        Transaction.objects.filter(id=tx.id).update(updated_at=when)

    def _adjust(self, player, amount, when):
        """A console Bonus Money adjustment: signed, and written already
        completed, so created_at is when the money moved. updated_at is left at
        now on purpose."""
        tx = Transaction.objects.create(user=player, type=Transaction.TxType.BONUS_CREDIT,
                                        amount=amount, status=Transaction.Status.COMPLETED,
                                        payment_method='manual_bonus_money')
        Transaction.objects.filter(id=tx.id).update(created_at=when)

    def _commission(self, affiliate, amount, when, key,
                    status=AffiliateCommissionLedger.Status.PENDING):
        AffiliateCommissionLedger.objects.create(
            affiliate=affiliate, amount=amount, status=status, dedupe_key=key,
            entry_type=AffiliateCommissionLedger.EntryType.values[0],
            base_kind=AffiliateCommissionLedger.BaseKind.values[0],
            period_start=when.date(), period_end=when.date(),
        )

    def _seed(self):
        deposit, withdrawal = Transaction.TxType.DEPOSIT, Transaction.TxType.WITHDRAWAL
        # Today
        self._clicks(self.mine, 2, self.today)
        self._clicks(self.second, 3, self.today)
        self._clicks(self.other, 7, self.today)
        p1 = self._player('p1', self.mine, self.today)
        p2 = self._player('p2', self.second, self.today)
        p3 = self._player('p3', self.other, self.today)
        self._txn(p1, deposit, Decimal('500'), self.today)
        self._txn(p2, deposit, Decimal('250'), self.today)
        self._txn(p1, withdrawal, Decimal('200'), self.today)
        self._txn(p1, withdrawal, Decimal('60'), self.today, Transaction.Status.REJECTED)
        self._txn(p3, deposit, Decimal('4000'), self.today)
        self._txn(p3, withdrawal, Decimal('900'), self.today)
        self._commission(self.mine, Decimal('40'), self.today, 'a')
        self._commission(self.second, Decimal('10'), self.today, 'b')
        self._commission(self.mine, Decimal('999'), self.today, 'c',
                         AffiliateCommissionLedger.Status.CLAWED_BACK)
        # Money added by hand counts as bonus. The deduction never shows.
        self._adjust(p1, Decimal('300'), self.today)
        self._adjust(p1, Decimal('-80'), self.today)
        self._adjust(p3, Decimal('1000'), self.today)
        # Last week
        self._clicks(self.mine, 4, self.last_week)
        old = self._player('p4', self.mine, self.last_week)
        self._txn(old, deposit, Decimal('1000'), self.last_week)
        self._txn(old, withdrawal, Decimal('300'), self.last_week)
        self._commission(self.mine, Decimal('25'), self.last_week, 'd')
        self._adjust(old, Decimal('150'), self.last_week)

    def _totals(self, query=''):
        res = self._call('get', f'{CONSOLE}{query}', self.admin_token)
        self.assertEqual(res.status_code, 200, res.content)
        body = res.json()
        return body['range'], {r['login_id']: r['totals'] for r in body['records']}

    def test_one_day_counts_only_that_days_activity(self):
        self._seed()
        day = self.today.date().isoformat()
        range_, totals = self._totals(f'?from={day}&to={day}')
        self.assertEqual(range_, {'from': day, 'to': day})
        self.assertEqual(totals['ravi'], {
            'clicks': 5, 'signups': 2, 'ftds': 2,
            'deposits': 750, 'bonus': 300, 'withdrawals': 200, 'stake': 0, 'win_loss': 0,
            'affiliate_commission': 50, 'manager_commission': 0,
        })
        self.assertEqual(totals['sita'], {
            'clicks': 7, 'signups': 1, 'ftds': 1,
            'deposits': 4000, 'bonus': 1000, 'withdrawals': 900, 'stake': 0, 'win_loss': 0,
            'affiliate_commission': 0, 'manager_commission': 0,
        })

    def test_wider_range_includes_earlier_days(self):
        self._seed()
        start = self.last_week.date().isoformat()
        end = self.today.date().isoformat()
        _, totals = self._totals(f'?from={start}&to={end}')
        self.assertEqual(totals['ravi'], {
            'clicks': 9, 'signups': 3, 'ftds': 3,
            'deposits': 1750, 'bonus': 450, 'withdrawals': 500, 'stake': 0, 'win_loss': 0,
            'affiliate_commission': 75, 'manager_commission': 0,
        })

    def test_no_range_means_everything_to_date(self):
        self._seed()
        range_, totals = self._totals()
        self.assertIsNone(range_)
        self.assertEqual(totals['ravi']['clicks'], 9)
        self.assertEqual(totals['ravi']['deposits'], 1750)
        self.assertEqual(totals['ravi']['bonus'], 450)

    def test_a_deduction_never_shows_as_bonus(self):
        player = self._player('p9', self.mine, self.today)
        self._adjust(player, Decimal('-500'), self.today)
        _, totals = self._totals()
        self.assertEqual(totals['ravi']['bonus'], 0)
        self.assertEqual(totals['ravi']['withdrawals'], 0)

    def test_console_affiliate_screens_show_bonus(self):
        self._seed()
        res = self._call('get', '/api/v1/admin/affiliates', self.admin_token)
        self.assertEqual(res.status_code, 200, res.content)
        self.assertEqual({r['code']: r['total_bonus'] for r in res.json()['records']},
                         {'MINE': 450, 'SECOND': 0, 'OTHER': 1000})

        res = self._call('get', f'/api/v1/admin/affiliates/{self.mine.id}', self.admin_token)
        self.assertEqual(res.status_code, 200, res.content)
        detail = res.json()
        self.assertEqual(detail['stats']['total_bonus'], 450)
        self.assertEqual({r['username']: r['bonus'] for r in detail['referred_users']},
                         {'p1': 300, 'p4': 150})

    def test_portal_referrals_never_show_bonus(self):
        """The console shows manual Bonus Money; an affiliate never sees it."""
        self._seed()
        Affiliate.objects.filter(id=self.mine.id).update(onboarding_complete=True)
        token = sign_token({'sub': self.mine.id, 'role': 'affiliate'})

        res = self._call('get', '/api/v1/affiliate/referrals/overview', token)
        self.assertEqual(res.status_code, 200, res.content)
        body = res.json()
        self.assertNotIn('bonus', body['summary'])
        self.assertEqual(body['summary']['deposits'], 1500)
        self.assertEqual({r['username']: r['totals']['deposits'] for r in body['records']},
                         {'p1': 500, 'p4': 1000})
        self.assertNotIn('bonus', json.dumps(body['records']))

        res = self._call('get', '/api/v1/affiliate/referrals/export', token)
        self.assertEqual(res.status_code, 200)
        lines = list(csv.reader(io.StringIO(b''.join(res.streaming_content).decode())))
        header_at = next(i for i, row in enumerate(lines) if row[:1] == ['Username'])
        self.assertNotIn('Bonus', lines[header_at])
        rows = [dict(zip(lines[header_at], row)) for row in lines[header_at + 1:]]
        self.assertEqual({r['Username']: float(r['Deposits']) for r in rows},
                         {'p1': 500.0, 'p4': 1000.0})

    def test_detail_figures_cover_the_range(self):
        self._seed()
        day = self.today.date().isoformat()
        res = self._call('get', f'{CONSOLE}/{self.manager.id}?from={day}&to={day}',
                         self.admin_token)
        self.assertEqual(res.status_code, 200, res.content)
        body = res.json()
        self.assertEqual(body['range'], {'from': day, 'to': day})

        mine = next(r for r in body['affiliates'] if r['id'] == self.mine.id)
        self.assertEqual(
            {k: mine[k] for k in ('clicks', 'signups', 'ftds', 'total_deposits', 'total_bonus',
                                  'total_withdrawals', 'total_earnings', 'pending_earnings')},
            {'clicks': 2, 'signups': 1, 'ftds': 1, 'total_deposits': 500, 'total_bonus': 300,
             'total_withdrawals': 200, 'total_earnings': 40, 'pending_earnings': None},
        )
        self.assertEqual(mine['conversion_rate'], 50.0)

        summary = body['summary']
        self.assertEqual(
            {k: summary[k] for k in ('clicks', 'signups', 'ftds', 'deposits', 'bonus',
                                     'withdrawals', 'affiliate_commission', 'manager_commission')},
            {'clicks': 5, 'signups': 2, 'ftds': 2, 'deposits': 750, 'bonus': 300,
             'withdrawals': 200, 'affiliate_commission': 50, 'manager_commission': 0},
        )

    def test_panel_list_figures_cover_the_range(self):
        self._seed()
        day = self.today.date().isoformat()
        res = self._call('get', f'{PANEL}/affiliates?from={day}&to={day}', self._login())
        self.assertEqual(res.status_code, 200, res.content)
        mine = next(r for r in res.json()['records'] if r['id'] == self.mine.id)
        self.assertEqual(
            {k: mine[k] for k in ('clicks', 'signups', 'ftds', 'total_deposits', 'total_bonus',
                                  'total_withdrawals', 'total_earnings', 'pending_earnings')},
            {'clicks': 2, 'signups': 1, 'ftds': 1, 'total_deposits': 500, 'total_bonus': 300,
             'total_withdrawals': 200, 'total_earnings': 40, 'pending_earnings': None},
        )

    def test_panel_dashboard_range_totals(self):
        self._seed()
        day = self.today.date().isoformat()
        res = self._call('get', f'{PANEL}/dashboard?from={day}&to={day}', self._login())
        self.assertEqual(res.status_code, 200, res.content)
        body = res.json()
        self.assertEqual(body['range'], {'from': day, 'to': day})
        self.assertEqual(body['in_range'], {
            'clicks': 5, 'signups': 2, 'ftds': 2, 'conversion_rate': 40.0,
            'deposits': 750, 'bonus': 300, 'withdrawals': 200, 'stake': 0, 'win_loss': 0,
            'affiliate_commission': 50, 'manager_commission': 0,
        })
        # Lifetime figures are still there.
        self.assertEqual(body['players']['clicks'], 9)
        self.assertEqual(body['players']['total_bonus'], 450)

    def test_panel_dashboard_without_range_has_no_range_totals(self):
        body = self._call('get', f'{PANEL}/dashboard', self._login()).json()
        self.assertIsNone(body['in_range'])

    def test_panel_activity_tabs_cover_the_range(self):
        self._seed()
        token = self._login()
        day = self.today.date().isoformat()

        def tab(kind, query=f'?from={day}&to={day}', affiliate=None):
            affiliate = affiliate or self.mine
            return self._call('get', f'{PANEL}/affiliates/{affiliate.id}/{kind}{query}', token)

        self.assertEqual([p['bonus'] for p in tab('players').json()['records']], [300])
        self.assertEqual(sorted(p['bonus'] for p in tab('players', '').json()['records']),
                         [150, 300])
        deposits = tab('deposits').json()['records']
        self.assertEqual([d['amount'] for d in deposits], [500])
        self.assertEqual(len(tab('deposits', '').json()['records']), 2)
        # Clawed-back entries are listed; the tab shows the ledger as it is.
        self.assertEqual(len(tab('commission').json()['records']), 2)
        self.assertEqual(tab('payouts').json()['records'], [])

        self.assertEqual(tab('nonsense').status_code, 400)
        self.assertEqual(tab('players', affiliate=self.other).status_code, 404)

    def test_detail_without_range_is_everything_to_date(self):
        self._seed()
        body = self._call('get', f'{CONSOLE}/{self.manager.id}', self.admin_token).json()
        self.assertIsNone(body['range'])
        self.assertEqual(body['summary']['clicks'], 9)

    def test_manager_without_affiliates_has_zero_totals(self):
        self._create_manager('empty')
        _, totals = self._totals()
        self.assertEqual(totals['empty'], {
            'clicks': 0, 'signups': 0, 'ftds': 0,
            'deposits': 0, 'bonus': 0, 'withdrawals': 0, 'stake': 0, 'win_loss': 0,
            'affiliate_commission': 0, 'manager_commission': 0,
        })


class PanelPerformanceAllowListTests(Base):
    def test_a_field_added_to_the_console_report_stays_out_of_the_panel(self):
        self._assign(self.manager, self.mine)
        report = {
            'from': '2026-01-01', 'to': '2026-01-01', 'staff_only': 'SECRET',
            'totals': {'clicks': 1, 'staff_only': 'SECRET'},
            'daily': [{'date': '2026-01-01', 'clicks': 1, 'signups': 0, 'staff_only': 'SECRET'}],
        }
        with patch('core.affiliate_admin_services.affiliate_performance', return_value=report):
            res = self._call('get', f'{PANEL}/affiliates/{self.mine.id}/performance', self._login())
        self.assertEqual(res.status_code, 200, res.content)
        self.assertEqual(res.json()['totals']['clicks'], 1)
        self.assertNotIn('SECRET', res.content.decode())


class ScopeTests(Base):
    def test_list_contains_only_assigned_affiliates(self):
        self._assign(self.manager, self.mine)
        res = self._call('get', f'{PANEL}/affiliates', self._login())
        self.assertEqual(res.status_code, 200)
        self.assertEqual([r['id'] for r in res.json()['records']], [self.mine.id])
        self.assertEqual(res.json()['total'], 1)

    def test_no_assignments_means_nothing_not_everything(self):
        token = self._login()
        res = self._call('get', f'{PANEL}/affiliates', token)
        self.assertEqual(res.json()['records'], [])
        self.assertEqual(res.json()['total'], 0)

        board = self._call('get', f'{PANEL}/dashboard', token).json()
        self.assertEqual(board['affiliates']['total'], 0)
        self.assertEqual(board['top_affiliates'], [])

    def test_filters_cannot_reach_outside_the_assignment(self):
        self._assign(self.manager, self.mine)
        token = self._login()
        for query in ('q=Other', 'q=OTHER', 'status=all', 'status=approved&q=Media', 'tier=Bronze'):
            res = self._call('get', f'{PANEL}/affiliates?{query}', token)
            ids = [r['id'] for r in res.json()['records']]
            self.assertNotIn(self.other.id, ids, query)

    def test_unassigned_and_missing_affiliates_answer_identically(self):
        self._assign(self.manager, self.mine)
        token = self._login()
        self.assertEqual(self._call('get', f'{PANEL}/affiliates/{self.mine.id}', token).status_code, 200)

        unassigned = self._call('get', f'{PANEL}/affiliates/{self.other.id}', token)
        missing = self._call('get', f'{PANEL}/affiliates/99999999', token)
        self.assertEqual(unassigned.status_code, 404)
        self.assertEqual(missing.status_code, 404)
        self.assertEqual(unassigned.content, missing.content)

    def test_dashboard_totals_cover_only_assigned_affiliates(self):
        self._assign(self.manager, self.mine)
        player = User.objects.create(username='p1', role=User.Role.USER)
        other_player = User.objects.create(username='p2', role=User.Role.USER)
        AffiliateReferral.objects.create(
            affiliate=self.mine, user=player, lifetime_deposits=Decimal('50'))
        AffiliateReferral.objects.create(
            affiliate=self.other, user=other_player, lifetime_deposits=Decimal('7000'))

        board = self._call('get', f'{PANEL}/dashboard', self._login()).json()
        self.assertEqual(board['affiliates']['total'], 1)
        self.assertEqual(board['players']['signups'], 1)
        self.assertEqual(board['players']['total_deposits'], 50)
        self.assertEqual(board['affiliate_commission']['total'], 100)
        self.assertEqual(board['manager_commission']['amount'], 0)
        self.assertEqual([a['id'] for a in board['top_affiliates']], [self.mine.id])
        self.assertEqual(
            [r['affiliate_id'] for r in board['recent_signups']], [self.mine.id]
        )

    def test_list_does_not_pass_on_the_programme_wide_summary(self):
        self._assign(self.manager, self.mine)
        res = self._call('get', f'{PANEL}/affiliates', self._login())
        self.assertNotIn('summary', res.json())

    def test_moving_an_affiliate_takes_it_away_from_the_old_manager(self):
        self._assign(self.manager, self.mine)
        token = self._login()
        second = self._create_manager('meera')

        self.assertEqual(self._assign(second, self.mine)['moved'], 1)

        self.assertEqual(AffiliateManagerAssignment.objects.get(
            affiliate_id=self.mine.id).manager_id, second.id)
        self.assertEqual(self._call('get', f'{PANEL}/affiliates/{self.mine.id}', token).status_code, 404)
        self.assertEqual(self._call('get', f'{PANEL}/affiliates', token).json()['total'], 0)
        self.assertEqual(self._call(
            'get', f'{PANEL}/affiliates/{self.mine.id}', self._login('meera')
        ).status_code, 200)

    def test_unassigning_takes_effect_on_the_live_session(self):
        self._assign(self.manager, self.mine)
        token = self._login()
        self.assertEqual(self._assign(self.manager)['removed'], 1)
        self.assertEqual(self._call('get', f'{PANEL}/affiliates/{self.mine.id}', token).status_code, 404)


class DetailPayloadTests(Base):
    def _detail(self, affiliate=None):
        affiliate = affiliate or self.mine
        res = self._call('get', f'{PANEL}/affiliates/{affiliate.id}', self._login())
        self.assertEqual(res.status_code, 200, res.content)
        return res.json()

    def test_sensitive_sections_are_left_out(self):
        self._assign(self.manager, self.mine)
        body = self._detail()
        for key in ('kyc_documents', 'payout_methods', 'activity_log',
                    'two_factor_enabled', 'notes', 'traffic_source',
                    'parent_name', 'parent_affiliate_id'):
            self.assertNotIn(key, body)

    def test_payout_rows_leave_out_account_details(self):
        AffiliatePayout.objects.create(
            affiliate=self.mine, amount=Decimal('10'), method_label='UPI',
            method_details='ACCOUNT-SECRET', reference='UTR-SECRET',
        )
        self._assign(self.manager, self.mine)
        body = self._detail()
        self.assertEqual(body['payout_history'][0]['method_label'], 'UPI')
        self.assertNotIn('SECRET', json.dumps(body))

    def test_parent_is_named_only_when_it_is_assigned_too(self):
        child = self._affiliate('CHILD', 'Child', parent=self.other)
        self._assign(self.manager, child)
        self.assertIsNone(self._detail(child)['parent'])
        self.assertNotIn('Other Media', json.dumps(self._detail(child)))

        self._assign(self.manager, child, self.other)
        self.assertEqual(self._detail(child)['parent']['name'], 'Other Media')


class SessionTests(Base):
    def test_wrong_password_and_unknown_id_look_the_same(self):
        wrong = self._call('post', f'{PANEL}/auth/login', body={'loginId': 'ravi', 'password': 'nope-nope'})
        unknown = self._call('post', f'{PANEL}/auth/login', body={'loginId': 'nobody', 'password': 'nope-nope'})
        self.assertEqual(wrong.status_code, 401)
        self.assertEqual(wrong.content, unknown.content)

    def test_login_id_is_case_insensitive(self):
        self.assertTrue(self._login('  RAVI '))

    def test_suspending_signs_the_manager_out_and_blocks_login(self):
        token = self._login()
        self._call('patch', f'{CONSOLE}/{self.manager.id}', self.admin_token, {'status': 'suspended'})
        self.assertEqual(self._call('get', f'{PANEL}/me', token).status_code, 401)
        res = self._call('post', f'{PANEL}/auth/login', body={'loginId': 'ravi', 'password': PASSWORD})
        self.assertEqual(res.status_code, 401)
        self.assertIn('suspended', res.json()['error'])

    def test_reactivating_does_not_revive_the_old_token(self):
        token = self._login()
        for status in ('suspended', 'active'):
            self._call('patch', f'{CONSOLE}/{self.manager.id}', self.admin_token, {'status': status})
        self.assertEqual(self._call('get', f'{PANEL}/me', token).status_code, 401)
        self.assertTrue(self._login())

    def test_admin_password_reset_ends_the_session(self):
        token = self._login()
        res = self._call('post', f'{CONSOLE}/{self.manager.id}/password', self.admin_token,
                         {'password': 'brand-new-pass'})
        self.assertEqual(res.status_code, 200)
        self.assertEqual(self._call('get', f'{PANEL}/me', token).status_code, 401)
        self.assertEqual(self._call('post', f'{PANEL}/auth/login', body={
            'loginId': 'ravi', 'password': PASSWORD}).status_code, 401)
        self.assertTrue(self._login(password='brand-new-pass'))

    def test_changing_own_password(self):
        token = self._login()
        bad = self._call('post', f'{PANEL}/profile/password', token, {
            'currentPassword': 'wrong-password', 'newPassword': 'brand-new-pass'})
        self.assertEqual(bad.status_code, 400)

        good = self._call('post', f'{PANEL}/profile/password', token, {
            'currentPassword': PASSWORD, 'newPassword': 'brand-new-pass'})
        self.assertEqual(good.status_code, 200)
        self.assertEqual(self._call('get', f'{PANEL}/me', token).status_code, 401)
        self.assertEqual(self._call('get', f'{PANEL}/me', good.json()['token']).status_code, 200)

    def test_a_new_login_ends_the_previous_session(self):
        first = self._login()
        second = self._login()
        self.assertEqual(self._call('get', f'{PANEL}/me', first).status_code, 401)
        self.assertEqual(self._call('get', f'{PANEL}/me', second).status_code, 200)

    def test_token_without_a_session_id_is_refused(self):
        token = sign_token({'sub': self.manager.id, 'role': 'affiliate_manager'})
        self.assertEqual(self._call('get', f'{PANEL}/me', token).status_code, 401)

    def test_deleted_manager_is_signed_out_and_affiliates_remain(self):
        self._assign(self.manager, self.mine)
        token = self._login()
        res = self._call('delete', f'{CONSOLE}/{self.manager.id}', self.admin_token)
        self.assertEqual(res.json()['unassigned'], 1)
        self.assertEqual(self._call('get', f'{PANEL}/me', token).status_code, 401)
        self.assertTrue(Affiliate.objects.filter(id=self.mine.id).exists())
        self.assertFalse(AffiliateManagerAssignment.objects.filter(affiliate_id=self.mine.id).exists())


class DatabaseTests(Base):
    def test_deleting_an_affiliate_removes_its_assignment(self):
        self._assign(self.manager, self.mine)
        res = self._call('delete', f'/api/v1/admin/affiliates/{self.mine.id}', self.admin_token)
        self.assertEqual(res.status_code, 200, res.content)
        self.assertFalse(AffiliateManagerAssignment.objects.filter(affiliate_id=self.mine.id).exists())
        self.assertEqual(self._call('get', f'{PANEL}/affiliates', self._login()).json()['total'], 0)


class TrustBoundaryTests(Base):
    def test_manager_token_cannot_use_the_console_or_the_affiliate_portal(self):
        token = self._login()
        for path in (CONSOLE, f'{CONSOLE}/assignable', '/api/v1/admin/affiliates',
                     f'/api/v1/admin/affiliates/{self.mine.id}', '/api/v1/affiliate/me',
                     '/api/v1/agent/me'):
            self.assertEqual(self._call('get', path, token).status_code, 403, path)

    def test_a_manager_cannot_change_their_own_assignment(self):
        token = self._login()
        res = self._call('put', f'{CONSOLE}/{self.manager.id}/affiliates', token,
                         {'affiliateIds': [self.other.id]})
        self.assertEqual(res.status_code, 403)

    def test_other_roles_cannot_use_the_panel(self):
        self._assign(self.manager, self.mine)
        for role in ('admin', 'user', 'affiliate', 'agent'):
            # Same id as the manager: only the role may tell them apart.
            token = sign_token({'sub': self.manager.id, 'role': role, 'sid': 'x'})
            # An admin token is refused before the panel sees it: 'x' is not a
            # session the console issued (core/middleware.py).
            expected = 401 if role == 'admin' else 403
            self.assertEqual(self._call('get', f'{PANEL}/affiliates', token).status_code,
                             expected, role)
        # A real console session is turned away by role.
        self.assertEqual(
            self._call('get', f'{PANEL}/affiliates', self.admin_token).status_code, 403)

    def test_panel_requires_a_token(self):
        for path in ('me', 'dashboard', 'affiliates', f'affiliates/{self.mine.id}'):
            self.assertEqual(self._call('get', f'{PANEL}/{path}').status_code, 401, path)

    def test_graphql_does_not_read_a_player_with_the_same_id(self):
        player = User.objects.create(
            id=self.manager.id + 5000, username='player-secret', role=User.Role.USER,
        )
        query = {'query': '{ me { id username } }'}
        for role in ('affiliate_manager', 'affiliate', 'agent'):
            token = sign_token({'sub': player.id, 'role': role, 'sid': 'x'})
            res = self._call('post', '/graphql', token, query)
            self.assertIsNone(res.json()['data']['me'], role)

        token = sign_token({'sub': player.id, 'role': 'user'})
        res = self._call('post', '/graphql', token, query)
        self.assertEqual(res.json()['data']['me']['username'], 'player-secret')


class ConsoleTests(Base):
    def test_login_id_rules(self):
        for bad in ('', 'ab', 'has space', '-leading', 'x' * 101):
            res = self._call('post', CONSOLE, self.admin_token, {
                'loginId': bad, 'name': 'N', 'password': PASSWORD})
            self.assertEqual(res.status_code, 400, bad)

    def test_duplicate_login_id_is_refused_whatever_the_case(self):
        res = self._call('post', CONSOLE, self.admin_token, {
            'loginId': 'RAVI', 'name': 'Second', 'password': PASSWORD})
        self.assertEqual(res.status_code, 400)
        self.assertIn('taken', res.json()['error'])

    def test_password_rule(self):
        res = self._call('post', CONSOLE, self.admin_token, {
            'loginId': 'shorty', 'name': 'N', 'password': 'short'})
        self.assertEqual(res.status_code, 400)

    def test_responses_never_contain_the_password_hash(self):
        for res in (self._call('get', CONSOLE, self.admin_token),
                    self._call('get', f'{CONSOLE}/{self.manager.id}', self.admin_token)):
            self.assertNotIn('password', res.content.decode())
            self.assertNotIn('session', res.content.decode())

    def test_only_approved_or_suspended_partners_can_be_assigned(self):
        applicant = self._affiliate('APPL', 'Applicant', status=Affiliate.Status.PENDING)
        for ids in ([applicant.id], [99999999]):
            res = self._call('put', f'{CONSOLE}/{self.manager.id}/affiliates', self.admin_token,
                             {'affiliateIds': ids})
            self.assertEqual(res.status_code, 400, ids)
        self.assertEqual(AffiliateManagerAssignment.objects.count(), 0)

    def test_malformed_assignment_lists_are_refused(self):
        for value in (None, 'x', self.mine.id, ['1'], [True], [1.5]):
            res = self._call('put', f'{CONSOLE}/{self.manager.id}/affiliates', self.admin_token,
                             {'affiliateIds': value})
            self.assertEqual(res.status_code, 400, value)

    def test_assignment_replaces_and_reports_counts(self):
        third = self._affiliate('THIRD', 'Third')
        self.assertEqual(self._assign(self.manager, self.mine, self.other),
                         {'assigned_count': 2, 'added': 2, 'moved': 0, 'removed': 0})
        self.assertEqual(self._assign(self.manager, self.other, third),
                         {'assigned_count': 2, 'added': 1, 'moved': 0, 'removed': 1})
        detail = self._call('get', f'{CONSOLE}/{self.manager.id}', self.admin_token).json()
        self.assertCountEqual(detail['affiliate_ids'], [self.other.id, third.id])

    def test_detail_lists_only_this_managers_affiliates(self):
        self._assign(self.manager, self.mine)
        detail = self._call('get', f'{CONSOLE}/{self.manager.id}', self.admin_token).json()
        self.assertEqual([r['code'] for r in detail['affiliates']], ['MINE'])
        self.assertEqual(detail['summary']['active'], 1)

    def test_assignable_shows_who_holds_each_affiliate(self):
        self._assign(self.manager, self.mine)
        self._affiliate('APPL', 'Applicant', status=Affiliate.Status.PENDING)
        rows = {r['code']: r for r in self._call(
            'get', f'{CONSOLE}/assignable', self.admin_token).json()['records']}
        self.assertEqual(rows['MINE']['manager_name'], 'Ravi')
        self.assertIsNone(rows['OTHER']['manager_id'])
        self.assertNotIn('APPL', rows)

    def test_assignment_changes_are_audited_on_the_affiliate(self):
        with patch('core.affiliate_manager_services.audit') as write_audit:
            self._assign(self.manager, self.mine)
            self._assign(self.manager)
        actions = [
            (call.args[2], call.kwargs.get('actor_id'), call.kwargs.get('target'))
            for call in write_audit.call_args_list
            if call.args[0] == self.mine.id
        ]
        self.assertEqual(actions, [
            ('affiliate.manager_assigned', self.admin.id, 'manager:ravi'),
            ('affiliate.manager_unassigned', self.admin.id, 'manager:ravi'),
        ])

    def test_role_grants_are_enforced_by_the_api(self):
        group = StaffGroup.objects.create(name='Partner desk')
        staff = User.objects.create(
            username='desk', role=User.Role.ADMIN, staff_group_id=group.id,
        )
        token = start_admin_session(staff)

        self.assertEqual(self._call('get', CONSOLE, token).status_code, 403)

        StaffGroupPermission.objects.create(
            group_id=group.id, module='affiliate_managers', permission='view')
        self.assertEqual(self._call('get', CONSOLE, token).status_code, 200)
        self.assertEqual(self._call('post', CONSOLE, token, {
            'loginId': 'newbie', 'name': 'N', 'password': PASSWORD}).status_code, 403)
        self.assertEqual(self._call('put', f'{CONSOLE}/{self.manager.id}/affiliates', token,
                                    {'affiliateIds': []}).status_code, 403)
        self.assertEqual(self._call('delete', f'{CONSOLE}/{self.manager.id}', token).status_code, 403)
        self.assertEqual(self._call('post', f'{CONSOLE}/{self.manager.id}/password', token,
                                    {'password': PASSWORD}).status_code, 403)
