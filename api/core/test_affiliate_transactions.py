"""The affiliate portal's transaction report.

    python manage.py test core.test_affiliate_transactions

Deposits and withdrawals of the affiliate's own players, on the day each was
requested: completed ones in the totals, pending ones in progress, failed ones
counted only. Never another affiliate's player, a sub-affiliate's player, a
manual adjustment, a transaction from before the player was the affiliate's,
or any payment detail. Export only when the admin allows it.

Runs on MySQL with the real ``database/init.sql`` loaded, like
``core.test_affiliate_managers`` (whose schema loader this reuses).
"""

import csv
import io
import json
from datetime import timedelta
from decimal import Decimal

from core.affiliate_models import AffiliateExtra
from core.affiliate_services import save_program_settings
from core.models import Transaction, User
from core.services import hash_password, start_admin_session
from core.test_affiliate_managers import setUpModule as _load_schema
from core.test_affiliate_portal_players import Base

PORTAL = '/api/v1/affiliate/transactions'
S = Transaction.Status
DEPOSIT, WITHDRAWAL = Transaction.TxType.DEPOSIT, Transaction.TxType.WITHDRAWAL
SECRETS = ('UTR-SECRET-123', 'NOTE-SECRET', 'DECLINE-SECRET', 'psp-secret-9',
           'https://proof.example/secret.png', 'upi-secret')


def setUpModule():
    _load_schema()


def money(amount, count):
    return {'amount': amount, 'count': count}


class ReportBase(Base):
    def setUp(self):
        super().setUp()
        self.alpha, self.alpha_ref = self._player('zz-alpha', registered=self.at(10))
        # Requested three days ago, completed two days ago: it stays on day 3.
        self._request(self.alpha, DEPOSIT, 1000, self.at(3, 10), S.COMPLETED,
                      completed=self.at(2, 9), payment_method='upi-secret',
                      reference_number='UTR-SECRET-123', provider_payment_id='psp-secret-9',
                      payment_proof_url='https://proof.example/secret.png',
                      notes='NOTE-SECRET')
        self._request(self.alpha, DEPOSIT, 500, self.at(3, 11), S.COMPLETED)
        self._request(self.alpha, WITHDRAWAL, 300, self.at(3, 12), S.PENDING)
        self._request(self.alpha, WITHDRAWAL, 200, self.at(2, 10), S.COMPLETED)
        self._request(self.alpha, DEPOSIT, 50, self.at(2, 11), S.FAILED,
                      error_message='DECLINE-SECRET')
        self._request(self.alpha, DEPOSIT, 70, self.at(2, 12), S.REJECTED)
        # Money staff moved by hand is not a deposit or a withdrawal.
        self._adjust(self.alpha, 999, self.at(2, 13))
        self._adjust(self.alpha, 888, self.at(2, 13), real_money=False)

        # Assigned two days ago: the deposit from before that is not theirs.
        self.beta, self.beta_ref = self._player(
            'zz-beta', registered=self.at(60), attributed=self.at(2, 9))
        self._request(self.beta, DEPOSIT, 4000, self.at(3, 10), S.COMPLETED)
        self._request(self.beta, DEPOSIT, 250, self.at(1, 10), S.PROCESSING)
        self._request(self.beta, DEPOSIT, 750, self.at(1, 11), S.COMPLETED)

        # Someone else's player, and a sub-affiliate's.
        stranger, self.stranger_ref = self._player(
            'zz-stranger', registered=self.at(10),
            affiliate=self._affiliate('ZZELSE', 'Else Media'))
        self._request(stranger, DEPOSIT, 9999, self.at(1, 10), S.COMPLETED)
        child = self._affiliate('ZZKID', 'Kid Media', parent=self.affiliate)
        kid, self.kid_ref = self._player('zz-kid', registered=self.at(10), affiliate=child)
        self._request(kid, DEPOSIT, 8888, self.at(1, 10), S.COMPLETED)

    def _request(self, user, tx_type, amount, requested, status, completed=None, **fields):
        tx = Transaction.objects.create(user=user, type=tx_type, amount=Decimal(amount),
                                        status=status, **fields)
        Transaction.objects.filter(id=tx.id).update(created_at=requested,
                                                    updated_at=completed or requested)

    def day(self, days_ago):
        return (self.today - timedelta(days=days_ago)).isoformat()

    def _report(self, query=''):
        return self._json(f'{PORTAL}?from={self.day(5)}&to={self.day(0)}{query}')

    def _export(self, query=''):
        return self._get(f'{PORTAL}/export?from={self.day(5)}&to={self.day(0)}{query}')

    def _csv(self, res):
        self.assertEqual(res.status_code, 200,
                         getattr(res, 'content', b'') if not res.streaming else '')
        text = b''.join(res.streaming_content).decode()
        lines = list(csv.reader(io.StringIO(text)))
        # A line saying when the file was generated comes before the header.
        at = next(i for i, row in enumerate(lines) if row[:1] in (['Requested on'], ['Date']))
        return text, lines[at], [row for row in lines[at + 1:] if row]


class ReportTests(ReportBase):
    def test_totals_count_completed_money_only(self):
        body = self._report()
        totals = body['totals']
        self.assertEqual(totals['deposits'], {
            'completed': money(2250, 3), 'in_progress': money(250, 1),
            'unsuccessful': money(120, 2)})
        self.assertEqual(totals['withdrawals'], {
            'completed': money(200, 1), 'in_progress': money(300, 1),
            'unsuccessful': money(0, 0)})
        self.assertEqual((totals['transactions'], totals['players']), (8, 2))

    def test_days_newest_first_on_the_request_day(self):
        days = {d['date']: d for d in self._report()['days']}
        self.assertEqual(list(days), [self.day(1), self.day(2), self.day(3)])
        self.assertEqual(days[self.day(3)]['deposits']['completed'], money(1500, 2))
        self.assertEqual(days[self.day(3)]['withdrawals']['in_progress'], money(300, 1))
        self.assertEqual((days[self.day(1)]['players'], days[self.day(1)]['transactions']),
                         (1, 2))
        # A one-day range for the completion day does not pick it up.
        only = self._json(f'{PORTAL}?from={self.day(2)}&to={self.day(2)}')['totals']
        self.assertEqual(only['deposits']['completed'], money(0, 0))
        self.assertEqual(only['withdrawals']['completed'], money(200, 1))

    def test_a_day_lists_each_players_transactions_with_their_total(self):
        body = self._json(f'{PORTAL}/day?date={self.day(3)}')
        [player] = body['players']
        self.assertEqual((player['id'], player['username']), (self.alpha_ref.id, 'zz-alpha'))
        self.assertEqual(player['deposits']['completed'], money(1500, 2))
        self.assertEqual(
            [(t['type'], t['amount'], t['status']) for t in player['transactions']],
            [('deposit', 1000, 'completed'), ('deposit', 500, 'completed'),
             ('withdrawal', 300, 'pending')])
        first, _, pending = player['transactions']
        self.assertEqual(set(first), {'type', 'amount', 'status', 'status_label',
                                      'requested_at', 'completed_at'})
        self.assertEqual(first['completed_at'][:10], self.day(2))
        self.assertIsNone(pending['completed_at'])
        self.assertFalse(body['truncated'])

    def test_nothing_identifies_the_payment_or_the_account(self):
        texts = [json.dumps(self._report()), json.dumps(
            [self._json(f'{PORTAL}/day?date={self.day(d)}') for d in (1, 2, 3)])]
        for text in texts:
            for secret in SECRETS:
                self.assertNotIn(secret, text)
            self.assertNotIn('Real Name', text)
            # Amounts as the API writes them: another affiliate's player, a
            # sub-affiliate's, the two adjustments, and the pre-assignment deposit.
            for amount in ('9999.0', '8888.0', ' 999.0', ' 888.0', '4000.0'):
                self.assertNotIn(amount, text)

    def test_filter_by_one_player(self):
        body = self._report(f'&player={self.beta_ref.id}')
        self.assertEqual(body['player'], {'id': self.beta_ref.id, 'username': 'zz-beta'})
        self.assertEqual(body['totals']['deposits']['completed'], money(750, 1))
        self.assertEqual([d['date'] for d in body['days']], [self.day(1)])
        # The filter list still offers everyone active in the range.
        self.assertEqual([p['username'] for p in body['players']], ['zz-alpha', 'zz-beta'])
        day = self._json(f'{PORTAL}/day?date={self.day(3)}&player={self.beta_ref.id}')
        self.assertEqual(day['players'], [])

    def test_only_the_affiliates_own_players_can_be_chosen(self):
        for ref in (self.stranger_ref.id, self.kid_ref.id, 'abc'):
            res = self._get(f'{PORTAL}?player={ref}')
            self.assertEqual(res.status_code, 404, ref)
            res = self._get(f'{PORTAL}/day?date={self.day(1)}&player={ref}')
            self.assertEqual(res.status_code, 404, ref)

    def test_range_checks(self):
        for query in (f'?from={self.day(0)}&to={self.day(5)}',
                      f'?from={self.day(400)}&to={self.day(0)}',
                      '?from=yesterday', ):
            self.assertEqual(self._get(f'{PORTAL}{query}').status_code, 400, query)
        self.assertEqual(self._get(f'{PORTAL}/day?date=soon').status_code, 400)
        self.assertEqual(self._get(f'{PORTAL}?from={self.day(365)}&to={self.day(0)}')
                         .status_code, 200)


class ExportTests(ReportBase):
    def test_off_until_the_admin_allows_it(self):
        self.assertFalse(self._report()['can_export'])
        res = self._export()
        self.assertEqual(res.status_code, 403)
        self.assertIn('not enabled', res.json()['error'])

    def test_the_programme_switch_allows_every_affiliate(self):
        save_program_settings({'portal_transactions_export_enabled': True})
        self.assertTrue(self._report()['can_export'])
        text, header, rows = self._csv(self._export())
        self.assertEqual(header, ['Requested on', 'Requested at', 'Username', 'Type',
                                  'Amount', 'Status', 'Completed at'])
        self.assertEqual(len(rows), 8)
        self.assertEqual(rows[0][:6], [self.day(3), '10:00:00', 'zz-alpha', 'Deposit',
                                       '1000.0', 'Completed'])
        for secret in SECRETS:
            self.assertNotIn(secret, text)

    def test_the_daily_view_totals_each_player_per_day(self):
        save_program_settings({'portal_transactions_export_enabled': True})
        _, header, rows = self._csv(self._export('&view=daily'))
        lines = {(r[0], r[1]): dict(zip(header, r)) for r in rows}
        self.assertEqual(set(lines), {(self.day(3), 'zz-alpha'), (self.day(2), 'zz-alpha'),
                                      (self.day(1), 'zz-beta')})
        alpha = lines[(self.day(3), 'zz-alpha')]
        self.assertEqual((alpha['Deposits'], alpha['Deposit count'],
                          alpha['Withdrawals in progress']), ('1500.0', '2', '300.0'))
        self.assertEqual(lines[(self.day(2), 'zz-alpha')]['Unsuccessful'], '2')
        self.assertEqual(self._export('&view=everything').status_code, 400)

    def test_one_affiliate_can_be_allowed_or_blocked(self):
        AffiliateExtra.objects.create(affiliate_id=self.affiliate.id, transactions_export=True)
        self.assertEqual(self._export().status_code, 200)
        save_program_settings({'portal_transactions_export_enabled': True})
        AffiliateExtra.objects.filter(affiliate_id=self.affiliate.id).update(
            transactions_export=False)
        self.assertEqual(self._export().status_code, 403)
        self.assertFalse(self._report()['can_export'])

    def test_the_admin_sets_it_on_the_affiliates_controls(self):
        admin = User.objects.create(username='zz-tx-owner', role=User.Role.ADMIN,
                                    password_hash=hash_password('x' * 12))
        headers = {'HTTP_AUTHORIZATION': f'Bearer {start_admin_session(admin)}'}
        path = f'/api/v1/admin/affiliates/{self.affiliate.id}/controls'

        body = self.client.get(path, **headers).json()
        self.assertEqual((body['transactions_export'], body['transactions_export_default']),
                         ('default', False))
        res = self.client.put(path, data=json.dumps({'transactionsExport': 'allow'}),
                              content_type='application/json', **headers)
        self.assertEqual(res.status_code, 200, res.content)
        self.assertEqual(res.json()['transactions_export'], 'allow')
        self.assertTrue(self._report()['can_export'])

        res = self.client.put(path, data=json.dumps({'transactionsExport': 'default'}),
                              content_type='application/json', **headers)
        self.assertEqual(res.json()['transactions_export'], 'default')
        self.assertFalse(self._report()['can_export'])

        res = self.client.put(path, data=json.dumps({'transactionsExport': 'sometimes'}),
                              content_type='application/json', **headers)
        self.assertEqual(res.status_code, 400)
