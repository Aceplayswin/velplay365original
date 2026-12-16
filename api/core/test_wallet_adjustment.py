"""Manual wallet adjustments: the wallet they move, the admin who made them,
and how the Deposits page and reports keep them apart from payment deposits.

    python manage.py test core.test_wallet_adjustment

Runs on MySQL with the real ``database/init.sql`` loaded, like
``core.test_affiliate_managers`` (whose schema loader this reuses). The seeded
snapshot has ledger rows of its own, so every lookup here is narrowed to the
test's player.
"""

import json
from datetime import date, datetime, time, timedelta
from decimal import Decimal
from unittest import mock

from django.db import OperationalError, ProgrammingError
from django.test import TestCase
from django.utils import timezone

from core import admin_services, file_log_store, wallet_adjustments
from core.data_export import IST
from core.models import ManualWalletAdjustment, Transaction, User, UserSetting, Wallet
from core.services import hash_password, start_admin_session
from core.test_affiliate_managers import setUpModule as _load_schema


def setUpModule():
    _load_schema()


class Base(TestCase):
    def setUp(self):
        self.admin = User.objects.create(
            username='adjust-owner', role=User.Role.ADMIN,
            password_hash=hash_password('x' * 12),
        )
        self.token = start_admin_session(self.admin)
        self.player = User.objects.create(username='zz-adjust-player', role=User.Role.USER,
                                          full_name='Adjust Player')
        UserSetting.objects.create(user=self.player)
        self.wallet = Wallet.objects.create(user=self.player, main_balance=Decimal('1000.00'),
                                            bonus_balance=Decimal('200.00'))

    def _call(self, method, path, body=None):
        return getattr(self.client, method)(
            path,
            data=json.dumps(body) if body is not None else None,
            content_type='application/json',
            HTTP_AUTHORIZATION=f'Bearer {self.token}',
        )

    def _adjust(self, amount, category, notes=''):
        body = {'amount': amount, 'notes': notes}
        if category is not None:
            body['wallet_category'] = category
        return self._call('post', f'/api/v1/admin/users/{self.player.id}/wallet/adjust', body)

    def _balances(self):
        self.wallet.refresh_from_db()
        return self.wallet.main_balance, self.wallet.bonus_balance

    def _ledger(self, minutes_ago, tx_type, amount, payment_method=None, notes=None,
                status=Transaction.Status.COMPLETED, when=None):
        """A ledger row for the player, stamped ``minutes_ago`` (or ``when``) so
        order is fixed."""
        tx = Transaction.objects.create(
            user=self.player, type=tx_type, amount=Decimal(amount),
            status=status, payment_method=payment_method, notes=notes,
        )
        when = when or timezone.now() - timedelta(minutes=minutes_ago)
        Transaction.objects.filter(id=tx.id).update(created_at=when, updated_at=when)
        return tx


class AdjustTests(Base):
    def test_the_wallet_must_be_chosen(self):
        for body_category in (None, '', 'main', 'bonus', 'sports_bonus'):
            res = self._adjust(100, body_category)
            self.assertEqual(res.status_code, 400, body_category)
            self.assertIn('Real Money or Bonus Money', res.json()['error'])
        # The field the console used to send (and default to main) is not read.
        res = self._call('post', f'/api/v1/admin/users/{self.player.id}/wallet/adjust',
                         {'amount': 100, 'balance_type': 'main'})
        self.assertEqual(res.status_code, 400)
        self.assertEqual(self._balances(), (Decimal('1000.00'), Decimal('200.00')))
        self.assertFalse(Transaction.objects.filter(user=self.player).exists())

    def test_real_money_moves_only_the_main_balance(self):
        res = self._adjust(250, 'real_money', 'Goodwill credit')
        self.assertEqual(res.status_code, 200, res.content)
        body = res.json()
        self.assertEqual(body['category'], 'real_money')
        self.assertEqual(body['category_label'], 'Real Money')
        self.assertEqual(body['previous_balance'], 1000.0)
        self.assertEqual(body['new_balance'], 1250.0)
        self.assertEqual(self._balances(), (Decimal('1250.00'), Decimal('200.00')))
        tx = Transaction.objects.get(id=body['transaction_id'])
        self.assertEqual(tx.type, Transaction.TxType.ADJUSTMENT)
        self.assertEqual(tx.payment_method, 'manual_real_money')
        self.assertEqual(tx.amount, Decimal('250.00'))
        self.assertEqual(tx.notes, 'Goodwill credit')

    def test_bonus_money_moves_only_the_bonus_balance(self):
        self.assertEqual(self._adjust(100, 'bonus_money').status_code, 200)
        self.assertEqual(self._balances(), (Decimal('1000.00'), Decimal('300.00')))
        res = self._adjust(-50, 'bonus_money', 'Clawback')
        self.assertEqual(res.status_code, 200, res.content)
        self.assertEqual(self._balances(), (Decimal('1000.00'), Decimal('250.00')))
        rows = Transaction.objects.filter(user=self.player).order_by('id')
        self.assertEqual([(t.type, t.payment_method, t.amount) for t in rows], [
            ('bonus_credit', 'manual_bonus_money', Decimal('100.00')),
            ('bonus_credit', 'manual_bonus_money', Decimal('-50.00')),
        ])
        self.assertEqual(rows[0].notes, 'Manual Bonus Money adjustment: +100')

    def test_a_deduction_cannot_overdraw_the_chosen_wallet(self):
        # 1000 of real money does not cover a 300 bonus deduction.
        res = self._adjust(-300, 'bonus_money')
        self.assertEqual(res.status_code, 400)
        self.assertIn('Insufficient Bonus Money balance', res.json()['error'])
        res = self._adjust(-1000.01, 'real_money')
        self.assertEqual(res.status_code, 400)
        self.assertEqual(self._balances(), (Decimal('1000.00'), Decimal('200.00')))

    def test_amounts_are_whole_paise(self):
        self.assertEqual(self._adjust('10.005', 'real_money').status_code, 400)
        self.assertEqual(self._adjust(0, 'real_money').status_code, 400)
        self.assertEqual(self._balances(), (Decimal('1000.00'), Decimal('200.00')))

    def test_the_admin_is_audited(self):
        with mock.patch.object(admin_services.file_log_store, 'append') as append:
            self._adjust(75, 'bonus_money', 'Loyalty')
        table, record = append.call_args.args
        self.assertEqual(table, file_log_store.ADMIN_AUDIT)
        self.assertEqual(record['admin_id'], self.admin.id)
        self.assertEqual(record['action'], 'wallet.manual_adjustment')
        self.assertEqual(record['entity_id'], self.player.id)
        self.assertEqual(record['before_value'], {'wallet': 'Bonus Money', 'balance': '200.00'})
        self.assertEqual(record['after_value']['balance'], '275.00')

    def test_the_admin_is_recorded_beside_the_ledger_row(self):
        res = self._adjust(-30, 'real_money', 'Duplicate credit reversed')
        self.assertEqual(res.status_code, 200, res.content)
        rec = ManualWalletAdjustment.objects.get(transaction_id=res.json()['transaction_id'])
        self.assertEqual((rec.user_id, rec.wallet, rec.amount, rec.balance_before,
                          rec.balance_after, rec.admin_id, rec.admin_label, rec.source),
                         (self.player.id, 'real_money', Decimal('-30.00'), Decimal('1000.00'),
                          Decimal('970.00'), self.admin.id, 'adjust-owner', 'console'))
        self.assertTrue(rec.ip_address)

    def test_a_missing_record_table_does_not_block_the_adjustment(self):
        missing = ProgrammingError(1146, "Table 'manual_wallet_adjustments' doesn't exist")
        with mock.patch.object(ManualWalletAdjustment.objects, 'create', side_effect=missing):
            res = self._adjust(40, 'bonus_money')
        self.assertEqual(res.status_code, 200, res.content)
        self.assertEqual(self._balances(), (Decimal('1000.00'), Decimal('240.00')))
        # The ledger row is there; who made it is not, and the page says so.
        rows = admin_services.list_cashier_requests(
            Transaction.TxType.DEPOSIT, 'all', category='manual')
        mine = [r for r in rows if r['user_id'] == self.player.id]
        self.assertEqual([r['adjusted_by'] for r in mine], ['Not recorded'])

    def test_any_other_record_failure_undoes_the_adjustment(self):
        lost = OperationalError(2013, 'Lost connection to MySQL server during query')
        with mock.patch.object(ManualWalletAdjustment.objects, 'create', side_effect=lost):
            with self.assertRaises(OperationalError):
                admin_services.wallet_adjustment(self.player.id, 40, '', 'bonus_money')
        self.assertEqual(self._balances(), (Decimal('1000.00'), Decimal('200.00')))
        self.assertFalse(Transaction.objects.filter(user=self.player).exists())


class CategoryTests(Base):
    def test_markers_and_rows_written_before_the_category(self):
        cases = [
            (self._ledger(1, 'adjustment', '10', 'manual_real_money'), 'real_money'),
            (self._ledger(2, 'bonus_credit', '10', 'manual_bonus_money'), 'bonus_money'),
            # Before the marker: every adjustment was manual Real Money ...
            (self._ledger(3, 'adjustment', '-5'), 'real_money'),
            # ... and a bonus credit was manual when negative or default-noted.
            (self._ledger(4, 'bonus_credit', '-5'), 'bonus_money'),
            (self._ledger(5, 'bonus_credit', '8', notes='Admin bonus adjustment: +8'),
             'bonus_money'),
            # Promotions stay promotions.
            (self._ledger(6, 'bonus_credit', '50', notes='Welcome bonus'), None),
            (self._ledger(7, 'bonus_credit', '50'), None),
            (self._ledger(8, 'deposit', '500', 'upi'), None),
        ]
        mine = Transaction.objects.filter(user=self.player)
        for tx, expected in cases:
            self.assertEqual(wallet_adjustments.category_of(tx), expected, tx.notes)
            for category in wallet_adjustments.CATEGORIES:
                self.assertEqual(
                    mine.filter(wallet_adjustments.category_q(category), id=tx.id).exists(),
                    expected == category, (tx.type, tx.amount, tx.notes, category))

    def test_transactions_page_labels_and_filters(self):
        real = self._ledger(1, 'adjustment', '250', 'manual_real_money')
        bonus = self._ledger(2, 'bonus_credit', '-40', 'manual_bonus_money')
        promo = self._ledger(3, 'bonus_credit', '100', notes='Welcome bonus')
        bare_promo = self._ledger(4, 'bonus_credit', '20')

        def ids(tx_type):
            res = self._call(
                'get', f'/api/v1/admin/transactions?userId={self.player.id}&type={tx_type}')
            self.assertEqual(res.status_code, 200, res.content)
            return {row['id']: row for row in res.json()}

        self.assertEqual(set(ids('manual_real_money')), {real.id})
        self.assertEqual(set(ids('manual_bonus_money')), {bonus.id})
        self.assertEqual(set(ids('manual_adjustment')), {real.id, bonus.id})
        self.assertEqual(set(ids('bonus_credit')), {promo.id, bare_promo.id})
        rows = ids('manual_adjustment')
        self.assertEqual(rows[real.id]['adjustment_category_label'], 'Real Money')
        self.assertEqual(rows[bonus.id]['adjustment_category_label'], 'Bonus Money')
        self.assertIsNone(ids('bonus_credit')[promo.id]['adjustment_category'])


class ProfileAndReportTests(Base):
    def setUp(self):
        super().setUp()
        self.real_credit = self._ledger(30, 'adjustment', '250', 'manual_real_money')
        self.bonus_credit = self._ledger(20, 'bonus_credit', '100', 'manual_bonus_money')
        self.bonus_debit = self._ledger(10, 'bonus_credit', '-50', 'manual_bonus_money')
        self.promo = self._ledger(5, 'bonus_credit', '30', notes='Welcome bonus')

    def test_profile_history_and_cashier_tables(self):
        res = self._call('get', f'/api/v1/admin/users/{self.player.id}')
        self.assertEqual(res.status_code, 200, res.content)
        detail = res.json()
        history = {row['id']: row for row in detail['transaction_history']}
        self.assertEqual(history[self.real_credit.id]['adjustment_category_label'], 'Real Money')
        self.assertEqual(history[self.bonus_debit.id]['adjustment_category_label'], 'Bonus Money')
        self.assertIsNone(history[self.promo.id]['adjustment_category'])
        # Walking back from today's 1200 playable (1000 + 200): the bonus
        # deduction took 50 away, so the wallet stood 50 higher before it.
        self.assertEqual(history[self.bonus_debit.id]['wallet_balance'], 1170.0)
        self.assertEqual(history[self.bonus_debit.id]['balance_before'], 1220.0)
        # Like the Deposits page: every manual adjustment, tagged with its
        # category; promotions stay in the history; Withdraws is payouts only.
        deposits = {r['id']: r for r in detail['deposits']}
        self.assertEqual(set(deposits), {self.real_credit.id, self.bonus_credit.id,
                                         self.bonus_debit.id})
        self.assertEqual(deposits[self.real_credit.id]['cashier_category'],
                         'real_money_addition')
        self.assertEqual(deposits[self.bonus_debit.id]['cashier_category_label'],
                         'Manual Bonus deduction')
        self.assertEqual(deposits[self.bonus_debit.id]['amount'], -50.0)
        # Written straight to the ledger, so nobody is on record for them.
        self.assertEqual(deposits[self.bonus_debit.id]['adjusted_by'], 'Not recorded')
        self.assertEqual(detail['withdrawals'], [])
        # Manual adjustments are not deposits in the profile's money summary.
        self.assertEqual(detail['deposit_amount'], 0.0)

    def _report(self, kind):
        header, rows = admin_services.build_report(kind, member_id=self.player.username)
        return [dict(zip(header, row)) for row in rows]

    def test_manual_adjustments_report_splits_the_wallets(self):
        rows = {r['Transaction ID']: r for r in self._report('manual-adjustments')}
        self.assertEqual(set(rows), {self.real_credit.id, self.bonus_credit.id,
                                     self.bonus_debit.id})
        real = rows[self.real_credit.id]
        self.assertEqual((real['Wallet'], real['Direction'], real['Real Money'],
                          real['Bonus Money']), ('Real Money', 'Credit', 250.0, ''))
        self.assertEqual(real['Adjustment type'], 'Manual Real Money addition')
        debit = rows[self.bonus_debit.id]
        self.assertEqual((debit['Wallet'], debit['Direction'], debit['Real Money'],
                          debit['Bonus Money']), ('Bonus Money', 'Debit', '', -50.0))
        self.assertEqual(debit['Adjusted by'], 'Not recorded')

    def test_transactions_report_names_the_wallet(self):
        rows = {r['ID']: r for r in self._report('transactions')}
        self.assertEqual(rows[self.real_credit.id]['Adjustment Wallet'], 'Real Money')
        self.assertEqual(rows[self.real_credit.id]['Type'], 'Manual Adjustment')
        self.assertEqual(rows[self.real_credit.id]['Method'], 'Manual - Real Money')
        self.assertEqual(rows[self.real_credit.id]['Adjusted by'], 'Not recorded')
        self.assertEqual(rows[self.bonus_debit.id]['Adjustment Wallet'], 'Bonus Money')
        self.assertEqual(rows[self.promo.id]['Adjustment Wallet'], '')
        self.assertEqual(rows[self.promo.id]['Adjusted by'], '')
        self.assertEqual(rows[self.promo.id]['Type'], 'Bonus Credit')


# A day with nothing in the seeded snapshot, so page-wide totals are the test's.
DAY = date(2031, 1, 15)


def at(hour, minute=0):
    return datetime.combine(DAY, time(hour, minute), IST)


class DepositsPageTests(Base):
    """Regular deposits and the four manual kinds, listed together but never
    totalled together."""

    def setUp(self):
        super().setUp()
        self.deposit = self._ledger(0, 'deposit', '500', 'upi', when=at(9))
        self.pending = self._ledger(0, 'deposit', '200', 'upi', when=at(9, 30),
                                    status=Transaction.Status.PENDING)
        self.payout = self._ledger(0, 'withdrawal', '120', 'upi', when=at(9, 45))
        # Through the console, so each has its admin on record.
        self.kinds = {}
        for hour, (amount, category) in enumerate(
            (('250', 'real_money'), ('-30', 'real_money'),
             ('100', 'bonus_money'), ('-50', 'bonus_money')), start=10):
            res = self._adjust(amount, category)
            self.assertEqual(res.status_code, 200, res.content)
            tx_id = res.json()['transaction_id']
            Transaction.objects.filter(id=tx_id).update(created_at=at(hour), updated_at=at(hour))
            self.kinds[tx_id] = category

    def _list(self, tx_type='deposits', **params):
        query = '&'.join(f'{k}={v}' for k, v in
                         {'tab': 'all', 'dateFrom': DAY, 'dateTo': DAY, **params}.items())
        res = self._call('get', f'/api/v1/admin/{tx_type}/pending?{query}')
        self.assertEqual(res.status_code, 200, res.content)
        return {r['id']: r for r in res.json()}

    def test_one_list_with_every_kind_and_its_admin(self):
        rows = self._list()
        self.assertEqual(
            {r['cashier_category'] for r in rows.values()},
            {'deposit', 'real_money_addition', 'real_money_deduction',
             'bonus_money_addition', 'bonus_money_deduction'})
        self.assertEqual(len(rows), 6)  # two deposits, four adjustments
        self.assertIsNone(rows[self.deposit.id]['adjusted_by'])
        for tx_id in self.kinds:
            self.assertEqual(rows[tx_id]['adjusted_by'], 'adjust-owner')
            self.assertEqual(rows[tx_id]['adjusted_by_id'], self.admin.id)
        deduction = next(r for r in rows.values()
                         if r['cashier_category'] == 'bonus_money_deduction')
        self.assertEqual((deduction['amount'], deduction['signed_amount']), (50.0, -50.0))

    def test_category_filter(self):
        self.assertEqual(set(self._list(category='deposit')), {self.deposit.id, self.pending.id})
        self.assertEqual(set(self._list(category='manual')), set(self.kinds))
        only = self._list(category='real_money_deduction')
        self.assertEqual([r['cashier_category'] for r in only.values()],
                         ['real_money_deduction'])
        res = self._call('get', '/api/v1/admin/deposits/pending?tab=all&category=nope')
        self.assertEqual(res.status_code, 400)

    def test_withdrawals_list_payouts_only(self):
        rows = self._list('withdrawals')
        self.assertEqual(set(rows), {self.payout.id})

    def test_payment_and_manual_totals_stay_apart(self):
        res = self._call('get', f'/api/v1/admin/deposits/counts?dateFrom={DAY}&dateTo={DAY}')
        self.assertEqual(res.status_code, 200, res.content)
        body = res.json()
        # Badges count what each tab lists: the adjustments are completed.
        self.assertEqual((body['pending'], body['approved']), (1, 5))
        # Money totals are payments only.
        self.assertEqual(body['sums'], {'pending': 200.0, 'approved': 500.0,
                                        'rejected': 0.0, 'total': 700.0})
        self.assertEqual(body['payment_counts']['total'], 2)
        manual = body['manual']
        self.assertEqual({k: (manual[k]['count'], manual[k]['amount'])
                          for k in wallet_adjustments.MANUAL_KINDS}, {
            'real_money_addition': (1, 250.0), 'real_money_deduction': (1, -30.0),
            'bonus_money_addition': (1, 100.0), 'bonus_money_deduction': (1, -50.0)})
        self.assertEqual(manual['net'], {'real_money': 220.0, 'bonus_money': 50.0})
        # The category filter narrows the badges, never the money cards.
        res = self._call(
            'get', f'/api/v1/admin/deposits/counts?dateFrom={DAY}&dateTo={DAY}&category=deposit')
        self.assertEqual((res.json()['approved'], res.json()['sums']['total']), (1, 700.0))
        withdrawals = self._call(
            'get', f'/api/v1/admin/withdrawals/counts?dateFrom={DAY}&dateTo={DAY}').json()
        self.assertEqual((withdrawals['approved'], withdrawals['sums']['total']), (1, 120.0))
        self.assertNotIn('manual', withdrawals)

    def test_deposits_report_and_its_totals_sheet(self):
        sheets = admin_services.build_report_sheets('deposits', DAY, DAY,
                                                    member_id=self.player.username)
        self.assertEqual([name for name, _, _ in sheets], ['deposits', 'Totals'])
        _, header, rows = sheets[0]
        rows = {r['Transaction ID']: r for r in (dict(zip(header, row)) for row in rows)}
        self.assertEqual(rows[self.deposit.id]['Category'], 'Regular deposit')
        self.assertEqual(rows[self.deposit.id]['Adjusted by'], '')
        by_kind = {r['Category']: r for r in rows.values() if r['Adjusted by']}
        self.assertEqual(set(by_kind), {
            'Manual Real Money addition', 'Manual Real Money deduction',
            'Manual Bonus addition', 'Manual Bonus deduction'})
        self.assertEqual(by_kind['Manual Real Money deduction']['Amount'], -30.0)
        self.assertEqual(by_kind['Manual Bonus addition']['Adjusted by'], 'adjust-owner')
        self.assertNotIn(self.payout.id, rows)

        _, header, totals = sheets[1]
        totals = [dict(zip(header, row)) for row in totals]
        lines = {(t['Group'], t['Category'], t['Status']): (t['Count'], t['Amount'])
                 for t in totals}
        self.assertEqual(lines[('Payment deposits', 'Regular deposit', 'Approved')], (1, 500.0))
        self.assertEqual(lines[('Payment deposits', 'Regular deposit', 'Pending')], (1, 200.0))
        self.assertEqual(
            lines[('Manual adjustments', 'Manual Bonus deduction', 'Completed')], (1, -50.0))
        self.assertEqual(
            lines[('Manual adjustments', 'Net Real Money change', 'Completed')], (2, 220.0))

        manual_sheets = admin_services.build_report_sheets(
            'manual-adjustments', DAY, DAY, member_id=self.player.username)
        _, header, totals = manual_sheets[1]
        groups = {dict(zip(header, row))['Group'] for row in totals}
        self.assertEqual(groups, {'Manual adjustments'})

    def test_users_list_and_profile_count_payments_only(self):
        from core.services import _player_list_figures

        figures = _player_list_figures([self.player.id])[self.player.id]
        self.assertEqual((figures['deposits'], figures['withdrawals']), (500.0, 120.0))
        detail = self._call('get', f'/api/v1/admin/users/{self.player.id}').json()
        self.assertEqual((detail['deposit_amount'], detail['withdraw_amount']), (500.0, 120.0))

    def test_xlsx_export_carries_the_totals_sheet(self):
        res = self._call('get', f'/api/v1/admin/reports/deposits/export?from={DAY}&to={DAY}'
                                f'&memberId={self.player.username}')
        self.assertEqual(res.status_code, 200)
        from io import BytesIO
        from openpyxl import load_workbook

        book = load_workbook(BytesIO(res.content), read_only=True)
        self.assertEqual(book.sheetnames, ['deposits', 'Totals'])
