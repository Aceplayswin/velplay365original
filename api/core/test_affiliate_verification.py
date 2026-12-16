"""Admin -> Affiliates -> Commission Verification.

    python manage.py test core.test_affiliate_verification

Runs on MySQL with ``database/init.sql`` loaded, like the NGR tests whose
fixtures it reuses. The days are in 2031, so "today" is pinned to a date
after them.
"""

import io
import zipfile
from datetime import date, timedelta
from decimal import Decimal
from types import SimpleNamespace
from unittest import mock

from django.utils import timezone

from core import affiliate_commission, affiliate_ngr
from core import affiliate_verification as verification
from core.affiliate_models import Affiliate, AffiliateCommissionLedger, AffiliateReferral
from core.affiliate_ngr import day_start
from core.affiliate_services import get_program_settings, save_program_settings
from core.backoffice_models import StaffGroup, StaffGroupPermission
from core.models import Transaction, User
from core.services import start_admin_session
from core.test_affiliate_assignment import DAY
from core.test_affiliate_assignment import Base as AssignmentBase
from core.test_affiliate_managers import setUpModule as _load_schema
from core.test_affiliate_ngr import MONDAY, TUESDAY, WEDNESDAY, Base, at

L = AffiliateCommissionLedger
TODAY = date(2031, 2, 1)
SUNDAY = MONDAY + timedelta(days=6)


def setUpModule():
    _load_schema()


class VerifyBase(Base):
    def _verify(self, date_from=MONDAY, date_to=MONDAY, affiliate=None):
        return verification.verify((affiliate or self.affiliate).id, date_from, date_to,
                                   today=TODAY)

    def _example(self, username='zz-verify-example', affiliate=None, day=MONDAY):
        """The requirement's example: NGR 70,000, commission 24,500 at 35%."""
        save_program_settings({'provider_fee_rates': {str(self.provider.id): 15},
                               'payment_cost_deposit_rate': 5})
        player, referral = self._player(username, affiliate)
        self._tx(player, Transaction.TxType.DEPOSIT, 100000, at(day, 9))
        self._tx(player, Transaction.TxType.BONUS_CREDIT, 10000, at(day, 9, 5))
        self._play(player, 100000, at(day, 10))
        return player, referral


class CalculationTests(VerifyBase):
    def test_every_player_figure_and_the_breakdown(self):
        player, _ = self._example()
        self._tx(player, Transaction.TxType.WITHDRAWAL, 2000, at(MONDAY, 11))
        save_program_settings({'payment_cost_withdrawal_rate': 0})

        report = self._verify()

        [row] = report['players']
        self.assertEqual(row['user_id'], player.id)
        self.assertEqual(row['username'], 'zz-verify-example')
        self.assertTrue(row['signup_date'])
        self.assertTrue(row['counted'])
        self.assertEqual(
            {k: row[k] for k in ('deposits', 'withdrawals', 'stakes', 'wins', 'ggr', 'bonus',
                                 'provider_fee', 'payment_cost', 'ngr', 'commission')},
            {'deposits': 100000.0, 'withdrawals': 2000.0, 'stakes': 100000.0, 'wins': 0.0,
             'ggr': 100000.0, 'bonus': 10000.0, 'provider_fee': 15000.0,
             'payment_cost': 5000.0, 'ngr': 70000.0, 'commission': 24500.0})
        t = report['totals']
        self.assertEqual((t['players'], t['ngr'], t['commission']), (1, 70000.0, 24500.0))
        self.assertEqual(report['affiliate']['rate'], 35.0)
        self.assertEqual(report['commission']['calculated'], 24500.0)
        self.assertEqual([p['name'] for p in report['providers']], ['ZZ Slots'])
        self.assertEqual(report['providers'][0]['fee'], 15000.0)

    def test_before_generation_the_period_shows_as_not_generated(self):
        self._example()

        report = self._verify()

        [period] = report['periods']
        self.assertEqual((period['status'], period['calculated'], period['generated']),
                         ('not_generated', 24500.0, 0.0))
        self.assertIn('Run commissions', ' '.join(period['notes']))
        c = report['commission']
        self.assertEqual((c['difference'], c['mismatched_periods']), (-24500.0, 1))

    def test_after_generation_calculated_matches_generated(self):
        self._example()
        self._run()

        report = self._verify()

        [period] = report['periods']
        self.assertEqual(period['status'], 'match')
        c = report['commission']
        self.assertEqual((c['calculated_compared'], c['generated_compared'], c['difference']),
                         (24500.0, 24500.0, 0.0))
        self.assertEqual((c['pending'], c['matched_periods']), (24500.0, 1))

    def test_pending_approved_and_paid_are_kept_apart(self):
        player, _ = self._example()
        self._play(player, 1000, at(TUESDAY, 10))
        self._play(player, 2000, at(WEDNESDAY, 10))
        for day in (MONDAY, TUESDAY, WEDNESDAY):
            self._run(day)
        L.objects.filter(affiliate=self.affiliate, period_start=MONDAY).update(status='paid')
        L.objects.filter(affiliate=self.affiliate, period_start=TUESDAY).update(status='approved')

        c = self._verify(MONDAY, WEDNESDAY)['commission']

        # The 15% provider fee applies every day: (1,000 - 150) x 35% and (2,000 - 300) x 35%.
        self.assertEqual((c['paid'], c['approved'], c['pending']), (24500.0, 297.5, 595.0))
        self.assertEqual((c['generated_compared'], c['difference']), (25392.5, 0.0))

    def test_each_daily_period_is_netted_on_its_own(self):
        player, _ = self._player('zz-verify-netting')
        self._play(player, 1000, at(MONDAY, 10))            # +1,000
        self._play(player, 100, at(TUESDAY, 10), win=1100)  # -1,000
        self._run(MONDAY)
        self._run(TUESDAY)

        report = self._verify(MONDAY, TUESDAY)

        self.assertEqual(report['totals']['ngr'], 0.0)
        self.assertEqual(report['totals']['single_period_commission'], 0.0)
        self.assertEqual(report['commission']['calculated'], 350.0)
        self.assertEqual([p['status'] for p in report['periods']], ['match', 'nothing_due'])


class DifferenceTests(VerifyBase):
    def test_activity_after_the_run_shows_a_difference(self):
        player, _ = self._player('zz-verify-late')
        self._play(player, 1000, at(MONDAY, 10))
        self._run()
        # A round settled on Monday that arrived after Monday's run.
        self._play(player, 1000, at(MONDAY, 22))

        [period] = self._verify()['periods']

        self.assertEqual((period['status'], period['calculated'], period['generated']),
                         ('difference', 700.0, 350.0))
        self.assertIn('activity changed after the last run', ' '.join(period['notes']))

    def test_a_rate_changed_since_the_run_is_named(self):
        player, _ = self._player('zz-verify-rate')
        self._play(player, 1000, at(MONDAY, 10))
        self._run()
        Affiliate.objects.filter(id=self.affiliate.id).update(commission_rate=Decimal('40'))

        [period] = self._verify()['periods']

        self.assertEqual((period['calculated'], period['generated']), (400.0, 350.0))
        self.assertIn('Generated at 35%; the rate now is 40%.', period['notes'])

    def test_the_sponsor_cut_counts_as_generated(self):
        parent = self._affiliate('ZZVERP', 'Verify Parent', Decimal('30'))
        child = self._affiliate('ZZVERC', 'Verify Child', Decimal('20'),
                                parent=parent, override_rate=Decimal('10'))
        player, _ = self._player('zz-verify-child', child)
        self._play(player, 1000, at(MONDAY, 10))
        self._run()

        report = self._verify(affiliate=child)

        [period] = report['periods']
        self.assertEqual((period['status'], period['generated'], period['sponsor_cuts']),
                         ('match', 200.0, 20.0))
        self.assertEqual(report['commission']['pending'], 180.0)

    def test_a_period_partly_outside_the_range_is_not_compared(self):
        self._weekly()
        player, _ = self._player('zz-verify-weekly')
        self._play(player, 1000, at(MONDAY, 10))
        self._play(player, 1000, at(WEDNESDAY, 10))
        self._run(WEDNESDAY)

        report = self._verify(WEDNESDAY, WEDNESDAY)

        [period] = report['periods']
        self.assertEqual((period['period_start'], period['period_end'], period['status']),
                         (MONDAY.isoformat(), SUNDAY.isoformat(), 'partial'))
        self.assertEqual(period['calculated'], 350.0)  # Wednesday only
        self.assertEqual(report['commission']['compared_periods'], 0)
        self.assertEqual(report['whole_periods'],
                         {'from': MONDAY.isoformat(), 'to': SUNDAY.isoformat()})

        whole = self._verify(MONDAY, SUNDAY)
        self.assertEqual(whole['periods'][0]['status'], 'match')
        self.assertIsNone(whole['whole_periods'])


class PlayerListTests(VerifyBase):
    def test_blocked_unqualified_and_idle_players_are_listed(self):
        Affiliate.objects.filter(id=self.affiliate.id).update(min_deposit=Decimal('1000'))
        self.affiliate.refresh_from_db()
        counted, counted_ref = self._player('zz-verify-counted')
        AffiliateReferral.objects.filter(id=counted_ref.id).update(
            qualified_at=at(MONDAY - timedelta(days=5), 9))
        self._play(counted, 1000, at(MONDAY, 10))
        blocked, blocked_ref = self._player('zz-verify-blocked')
        AffiliateReferral.objects.filter(id=blocked_ref.id).update(
            status=AffiliateReferral.Status.BLOCKED, qualified_at=at(MONDAY - timedelta(days=5), 9))
        self._play(blocked, 500, at(MONDAY, 10))
        unqualified, _ = self._player('zz-verify-unqualified')
        self._play(unqualified, 300, at(MONDAY, 10))
        idle, idle_ref = self._player('zz-verify-idle')
        AffiliateReferral.objects.filter(id=idle_ref.id).update(
            qualified_at=at(MONDAY - timedelta(days=5), 9))

        report = self._verify()

        rows = {p['username']: p for p in report['players']}
        self.assertEqual(set(rows), {'zz-verify-counted', 'zz-verify-blocked',
                                     'zz-verify-unqualified', 'zz-verify-idle'})
        self.assertTrue(rows['zz-verify-counted']['counted'])
        self.assertEqual(rows['zz-verify-counted']['commission'], 350.0)
        self.assertTrue(rows['zz-verify-idle']['counted'])
        self.assertEqual(rows['zz-verify-idle']['ngr'], 0.0)
        self.assertEqual((rows['zz-verify-blocked']['counted'], rows['zz-verify-blocked']['note']),
                         (False, verification.NOT_COUNTED_BLOCKED))
        self.assertEqual(rows['zz-verify-blocked']['ggr'], 500.0)  # shown, not counted
        self.assertEqual(rows['zz-verify-blocked']['commission'], 0.0)
        self.assertEqual(rows['zz-verify-unqualified']['note'], verification.NOT_COUNTED_UNQUALIFIED)
        t = report['totals']
        self.assertEqual((t['players'], t['not_counted'], t['ggr']), (2, 2, 1000.0))

    def test_other_commission_is_listed_by_type(self):
        L.objects.create(affiliate=self.affiliate, entry_type=L.EntryType.CPA,
                         base_kind=L.BaseKind.FTD, amount=Decimal('500'), status='paid',
                         period_start=MONDAY, period_end=MONDAY, dedupe_key='zz-verify-cpa')

        [entry] = self._verify()['other_entries']

        self.assertEqual((entry['entry_type'], entry['generated'], entry['paid']),
                         ('cpa', 500.0, 500.0))


class DailyFiguresTests(VerifyBase):
    """The page sums daily figures; the engine collects per period. Both
    must give the same numbers."""

    def test_days_add_up_to_what_the_formula_collects(self):
        save_program_settings({'provider_fee_default_rate': 10, 'payment_cost_deposit_rate': 2,
                               'payment_cost_withdrawal_rate': 1})
        a, _ = self._player('zz-verify-days-a')
        b, _ = self._player('zz-verify-days-b')
        self._play(a, 1000, at(MONDAY, 0, 0))                     # on the stroke of midnight
        self._play(a, 300, at(MONDAY, 23, 59), win=50)
        self._play(a, 200, at(TUESDAY, 1), settled_at=None)       # dated by created_at
        self._play(b, 700, at(MONDAY, 22), win=900, settled_at=at(WEDNESDAY, 3))
        self._play(b, 50, at(WEDNESDAY + timedelta(days=1), 0, 0))  # just outside
        self._tx(a, Transaction.TxType.DEPOSIT, 5000, at(MONDAY, 8))
        self._tx(b, Transaction.TxType.WITHDRAWAL, 1200, at(TUESDAY, 9))
        self._tx(a, Transaction.TxType.BONUS_CREDIT, 100, at(WEDNESDAY, 10))
        self._tx(b, Transaction.TxType.BONUS_CREDIT, -40, at(TUESDAY, 11))
        begin, finish = day_start(MONDAY), day_start(WEDNESDAY + timedelta(days=1))
        spans = {a.id: [(begin, finish)], b.id: [(day_start(TUESDAY), finish)]}
        held = [(SimpleNamespace(id=n, user_id=uid), s, True)
                for n, (uid, s) in enumerate(spans.items(), 1)]
        settings = get_program_settings()

        direct = affiliate_ngr.calculate(spans, settings)
        daily = affiliate_ngr.collect_daily(list(spans), begin, finish)
        whole, part = verification._split_spans(held, (begin, finish),
                                                timezone.get_current_timezone())
        via_days = affiliate_ngr.calculate(
            spans, settings, raw=verification._period_activity(whole, part, daily))

        self.assertEqual(via_days['players'], direct['players'])
        self.assertEqual(via_days['providers'], direct['providers'])
        self.assertEqual(via_days['totals'], direct['totals'])
        self.assertEqual(direct['totals']['ggr'], Decimal('1250.00'))


class ReassignmentTests(AssignmentBase):
    def test_a_player_moved_mid_day_is_split_like_the_engine(self):
        player, _ = self._player('zz-verify-split', self.alpha)
        self._play(player, 1000, at(DAY, 10))
        self._play(player, 400, at(DAY, 15))
        self._assign(player, self.beta, when=at(DAY, 12))
        affiliate_commission.run_for_day(DAY, get_program_settings())

        alpha = verification.verify(self.alpha.id, DAY, DAY, today=TODAY)
        beta = verification.verify(self.beta.id, DAY, DAY, today=TODAY)

        [old] = alpha['players']
        [new] = beta['players']
        self.assertEqual((old['ggr'], old['commission'], old['current'], old['partial']),
                         (1000.0, 100.0, False, True))  # 10% of the morning
        self.assertEqual((new['ggr'], new['commission'], new['current'], new['partial']),
                         (400.0, 80.0, True, True))     # 20% of the afternoon
        self.assertEqual(alpha['periods'][0]['status'], 'match')
        self.assertEqual(beta['periods'][0]['status'], 'match')


class RangeTests(VerifyBase):
    def test_the_range_is_checked(self):
        for date_from, date_to, message in [
            (TUESDAY, MONDAY, 'on or before'),
            (MONDAY, TODAY + timedelta(days=1), 'after today'),
            (TODAY - timedelta(days=400), TODAY, 'at most 366 days'),
            (None, MONDAY, 'start and an end'),
        ]:
            with self.assertRaisesRegex(verification.VerificationError, message):
                self._verify(date_from, date_to)
        with self.assertRaises(LookupError):
            verification.verify(10 ** 9, MONDAY, MONDAY, today=TODAY)


@mock.patch('core.affiliate_verification._today', return_value=TODAY)
class ApiTests(VerifyBase):
    def _url(self, suffix='', affiliate_id=None, **params):
        query = {'from': MONDAY.isoformat(), 'to': MONDAY.isoformat(), **params}
        qs = '&'.join(f'{k}={v}' for k, v in query.items())
        return (f'/api/v1/admin/affiliates/{affiliate_id or self.affiliate.id}'
                f'/verification{suffix}?{qs}')

    def test_report_and_errors(self, _today):
        self._example()
        response = self._call('get', self._url())
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()['totals']['commission'], 24500.0)
        self.assertEqual(self._call('get', self._url(to='2031-01-01')).status_code, 400)
        self.assertEqual(self._call('get', self._url(to='nope')).status_code, 400)
        self.assertEqual(self._call('get', self._url(affiliate_id=10 ** 9)).status_code, 404)

    def test_exports(self, _today):
        self._example()
        self._run()

        xlsx = self._call('get', self._url('/export'))
        self.assertEqual(xlsx.status_code, 200)
        self.assertIn('spreadsheetml', xlsx['Content-Type'])
        self.assertIn('commission-verification-ZZNGR-2031-01-13-to-2031-01-13.xlsx',
                      xlsx['Content-Disposition'])
        names = zipfile.ZipFile(io.BytesIO(xlsx.content)).namelist()
        self.assertTrue(any('sheet6' in n for n in names))  # six sheets

        csv = self._call('get', self._url('/export', format='csv'))
        text = b''.join(csv.streaming_content).decode()
        lines = text.strip().splitlines()
        self.assertTrue(lines[0].startswith('User ID,Username'))
        self.assertIn('zz-verify-example', lines[1])
        self.assertTrue(lines[-1].startswith('Total,'))

    def test_role_grants_are_enforced(self, _today):
        group = StaffGroup.objects.create(name='Verification desk')
        staff = User.objects.create(username='verify-desk', role=User.Role.ADMIN,
                                    staff_group_id=group.id)
        token = start_admin_session(staff)

        self.assertEqual(self._call('get', self._url(), token=token).status_code, 403)
        StaffGroupPermission.objects.create(group_id=group.id, permission='view',
                                            module='affiliate_commission_verification')
        self.assertEqual(self._call('get', self._url(), token=token).status_code, 200)
        self.assertEqual(self._call('get', self._url('/export'), token=token).status_code, 403)
        StaffGroupPermission.objects.create(group_id=group.id, permission='export',
                                            module='affiliate_commission_verification')
        self.assertEqual(self._call('get', self._url('/export'), token=token).status_code, 200)
