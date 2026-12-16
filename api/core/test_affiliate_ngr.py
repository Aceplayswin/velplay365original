"""Affiliate commission on NGR = GGR - Bonuses - Provider fees - Payment costs,
worked out per commission period, with a statement for each period.

    python manage.py test core.test_affiliate_ngr

Runs on MySQL with the real ``database/init.sql`` loaded, like
``core.test_affiliate_managers`` (whose schema loader this reuses). The days
used are in 2031 so the seeded snapshot has no activity on them.
"""

import json
from datetime import date, datetime, timedelta
from decimal import Decimal

from django.test import TestCase
from django.utils import timezone

from core import affiliate_commission, affiliate_plus
from core.affiliate_models import (Affiliate, AffiliateCommissionLedger,
                                   AffiliateCommissionStatement, AffiliateExtra,
                                   AffiliateReferral)
from core.affiliate_ngr import allocate, clean_fee_settings, period_bounds
from core.affiliate_services import get_program_settings, save_program_settings
from core.auth_jwt import sign_token
from core.models import Game, GameProvider, GameRound, Transaction, User
from core.services import hash_password, start_admin_session
from core.test_affiliate_managers import setUpModule as _load_schema

L = AffiliateCommissionLedger
MONDAY = date(2031, 1, 13)
TUESDAY = MONDAY + timedelta(days=1)
WEDNESDAY = MONDAY + timedelta(days=2)


def setUpModule():
    _load_schema()


def at(day: date, hour: int, minute: int = 0):
    return timezone.make_aware(datetime(day.year, day.month, day.day, hour, minute),
                               timezone.get_current_timezone())


class Base(TestCase):
    def setUp(self):
        self.assertEqual(MONDAY.weekday(), 0)
        self.admin = User.objects.create(
            username='ngr-owner', role=User.Role.ADMIN,
            password_hash=hash_password('x' * 12),
        )
        self.token = start_admin_session(self.admin)
        self.provider = GameProvider.objects.create(name='ZZ Slots', slug='zz-slots')
        self.game = Game.objects.create(provider=self.provider, name='ZZ Slot',
                                        slug='zz-slot', category='slots')
        self.affiliate = self._affiliate('ZZNGR', 'Ngr Media', Decimal('35'))
        self._rounds = 0
        save_program_settings({
            'default_min_deposit': 0, 'default_min_redeposits': 0,
            'default_qualification_period_days': 0, 'cpa_min_deposit': 0,
            'provider_fee_default_rate': 0, 'provider_fee_rates': {},
            'payment_cost_deposit_rate': 0, 'payment_cost_withdrawal_rate': 0,
        })

    def _affiliate(self, code, name, rate, **fields):
        fields.setdefault('status', Affiliate.Status.APPROVED)
        return Affiliate.objects.create(code=code, name=name, commission_rate=rate,
                                        email=f'{code.lower()}@example.com', **fields)

    def _weekly(self, affiliate=None):
        AffiliateExtra.objects.create(affiliate_id=(affiliate or self.affiliate).id,
                                      settlement_cycle='weekly')

    def _player(self, username, affiliate=None):
        user = User.objects.create(username=username, role=User.Role.USER,
                                   full_name=username.title())
        referral = AffiliateReferral.objects.create(
            affiliate=affiliate or self.affiliate, user=user,
            attributed_at=at(MONDAY - timedelta(days=30), 9))
        return user, referral

    def _play(self, user, stake, when, win=0, game='default', settled_at='same'):
        self._rounds += 1
        row = GameRound.objects.create(
            user=user, game=self.game if game == 'default' else game,
            game_uid='zz-ngr', serial_number=f'zz-ngr-{user.id}-{self._rounds}',
            bet_amount=Decimal(stake), win_amount=Decimal(win),
            settle_status=GameRound.SettleStatus.SETTLED,
            settled_at=when if settled_at == 'same' else settled_at)
        GameRound.objects.filter(id=row.id).update(created_at=when)
        return row

    def _tx(self, user, tx_type, amount, when, **fields):
        tx = Transaction.objects.create(user=user, type=tx_type, amount=Decimal(amount),
                                        status=Transaction.Status.COMPLETED, **fields)
        Transaction.objects.filter(id=tx.id).update(created_at=when, updated_at=when)
        return tx

    def _run(self, day=MONDAY):
        return affiliate_commission.run_for_day(day, get_program_settings())

    def _rows(self, affiliate=None, entry_type=L.EntryType.REVENUE_SHARE):
        return list(L.objects.filter(affiliate=affiliate or self.affiliate,
                                     entry_type=entry_type).order_by('id'))

    def _amounts(self, affiliate=None):
        return [row.amount for row in self._rows(affiliate)]

    def _statement(self, period_start=MONDAY, affiliate=None):
        return AffiliateCommissionStatement.objects.get(
            affiliate_id=(affiliate or self.affiliate).id, period_start=period_start)

    def _call(self, method, path, body=None, token=None):
        return getattr(self.client, method)(
            path,
            data=json.dumps(body) if body is not None else None,
            content_type='application/json',
            HTTP_AUTHORIZATION=f'Bearer {token or self.token}',
        )


class FormulaTests(Base):
    def test_the_requirement_example(self):
        # GGR 100,000 - bonus 10,000 - provider fees 15,000 - payment costs
        # 5,000 = NGR 70,000, and 35% of it is 24,500.
        save_program_settings({'provider_fee_rates': {str(self.provider.id): 15},
                               'payment_cost_deposit_rate': 5})
        player, referral = self._player('zz-ngr-example')
        self._tx(player, Transaction.TxType.DEPOSIT, 100000, at(MONDAY, 9))
        self._tx(player, Transaction.TxType.BONUS_CREDIT, 10000, at(MONDAY, 9, 5))
        self._play(player, 100000, at(MONDAY, 10))

        self._run()

        [row] = self._rows()
        self.assertEqual((row.amount, row.base_amount, row.rate),
                         (Decimal('24500.00'), Decimal('70000.00'), Decimal('35.00')))
        self.assertEqual(row.dedupe_key, f'revenue_share:20310113:{referral.id}:0')
        s = self._statement()
        self.assertEqual(
            (s.ggr, s.bonus_cost, s.provider_fees, s.payment_costs, s.ngr, s.commission),
            (Decimal('100000.00'), Decimal('10000.00'), Decimal('15000.00'),
             Decimal('5000.00'), Decimal('70000.00'), Decimal('24500.00')))
        self.assertEqual(s.details['providers'][0]['fee'], 15000)
        [line] = s.details['players']
        self.assertEqual((line['user_id'], line['ngr'], line['commission']),
                         (player.id, 70000, 24500))
        referral.refresh_from_db()
        self.assertEqual(referral.lifetime_commission, Decimal('24500.00'))

    def test_negative_ngr_pays_nothing(self):
        player, _ = self._player('zz-ngr-negative')
        self._play(player, 1000, at(MONDAY, 10))
        self._tx(player, Transaction.TxType.BONUS_CREDIT, 2000, at(MONDAY, 11))

        self._run()

        self.assertEqual(self._rows(), [])
        s = self._statement()
        self.assertEqual((s.ngr, s.commission), (Decimal('-1000.00'), Decimal('0.00')))

    def test_a_losing_player_nets_against_the_winners(self):
        # Previously each positive player was paid in full.
        winner_for_house, ref_a = self._player('zz-ngr-a')
        lucky, ref_b = self._player('zz-ngr-b')
        self._play(winner_for_house, 1000, at(MONDAY, 10))
        self._play(lucky, 100, at(MONDAY, 11), win=500)

        self._run()

        self.assertEqual([(r.referral_id, r.amount) for r in self._rows()],
                         [(ref_a.id, Decimal('210.00'))])  # 35% of 600

    def test_provider_fees_per_provider_and_none_on_negative_ggr(self):
        other = GameProvider.objects.create(name='ZZ Live', slug='zz-live')
        live = Game.objects.create(provider=other, name='ZZ Table', slug='zz-table',
                                   category='live_casino')
        save_program_settings({'provider_fee_default_rate': 5,
                               'provider_fee_rates': {str(self.provider.id): 10,
                                                      str(other.id): 20}})
        player, _ = self._player('zz-ngr-providers')
        self._play(player, 1000, at(MONDAY, 10))                 # slots: GGR +1000
        self._play(player, 100, at(MONDAY, 11), win=600, game=live)  # live: GGR -500
        self._play(player, 200, at(MONDAY, 12), game=None)       # no game: default 5%

        self._run()

        s = self._statement()
        fees = {p['name']: (p['ggr'], p['fee']) for p in s.details['providers']}
        self.assertEqual(fees, {'ZZ Slots': (1000, 100), 'ZZ Live': (-500, 0),
                                'Unknown provider': (200, 10)})
        self.assertEqual((s.ggr, s.provider_fees, s.ngr),
                         (Decimal('700.00'), Decimal('110.00'), Decimal('590.00')))

    def test_payment_costs_count_payments_only(self):
        save_program_settings({'payment_cost_deposit_rate': 2,
                               'payment_cost_withdrawal_rate': 1})
        player, _ = self._player('zz-ngr-payments')
        self._play(player, 1000, at(MONDAY, 10))
        self._tx(player, Transaction.TxType.DEPOSIT, 5000, at(MONDAY, 9))
        self._tx(player, Transaction.TxType.WITHDRAWAL, 2000, at(MONDAY, 18))
        # Manual Real Money is not a payment and costs nothing.
        self._tx(player, Transaction.TxType.ADJUSTMENT, 9000, at(MONDAY, 12),
                 payment_method='manual_real_money')
        pending = Transaction.objects.create(user=player, type=Transaction.TxType.DEPOSIT,
                                             amount=Decimal('7000'),
                                             status=Transaction.Status.PENDING)
        Transaction.objects.filter(id=pending.id).update(updated_at=at(MONDAY, 13))

        self._run()

        s = self._statement()
        self.assertEqual((s.deposits, s.withdrawals, s.payment_costs, s.ngr),
                         (Decimal('5000.00'), Decimal('2000.00'), Decimal('120.00'),
                          Decimal('880.00')))

    def test_manual_bonus_deductions_lower_the_bonus_cost(self):
        player, _ = self._player('zz-ngr-bonus')
        self._play(player, 2000, at(MONDAY, 10))
        self._tx(player, Transaction.TxType.BONUS_CREDIT, 1000, at(MONDAY, 9),
                 payment_method='manual_bonus_money')
        self._tx(player, Transaction.TxType.BONUS_CREDIT, -400, at(MONDAY, 12),
                 payment_method='manual_bonus_money')

        self._run()

        self.assertEqual((self._statement().bonus_cost, self._statement().ngr),
                         (Decimal('600.00'), Decimal('1400.00')))

    def test_a_round_counts_in_the_period_it_settled(self):
        player, _ = self._player('zz-ngr-late')
        late = self._play(player, 1000, at(MONDAY, 23), settled_at=at(WEDNESDAY, 1))

        self._run(MONDAY)
        self._run(TUESDAY)
        self.assertEqual(self._rows(), [])

        self._run(WEDNESDAY)
        self.assertEqual([(r.period_start, r.amount) for r in self._rows()],
                         [(WEDNESDAY, Decimal('350.00'))])
        GameRound.objects.filter(id=late.id).update(settled_at=None)
        # A round with no settlement time falls back to when it was created.
        self._run(MONDAY)
        self.assertEqual(self._statement(MONDAY).ggr, Decimal('1000.00'))


class PeriodTests(Base):
    def test_period_bounds(self):
        self.assertEqual(period_bounds(WEDNESDAY, 'weekly'), (MONDAY, MONDAY + timedelta(days=6)))
        self.assertEqual(period_bounds(date(2031, 2, 10), 'monthly'),
                         (date(2031, 2, 1), date(2031, 2, 28)))
        self.assertEqual(period_bounds(date(2031, 2, 20), 'semi_monthly'),
                         (date(2031, 2, 16), date(2031, 2, 28)))
        self.assertEqual(period_bounds(date(2031, 2, 3), 'custom', [5, 20]),
                         (date(2031, 1, 20), date(2031, 2, 4)))
        for cycle in ('default', 'daily', 'manual'):
            self.assertEqual(period_bounds(WEDNESDAY, cycle), (WEDNESDAY, WEDNESDAY))

    def test_a_losing_day_nets_against_the_rest_of_the_period(self):
        self._weekly()
        player, referral = self._player('zz-ngr-week')
        self._play(player, 1000, at(MONDAY, 10))
        self._run(MONDAY)
        self.assertEqual(self._amounts(), [Decimal('350.00')])

        self._play(player, 100, at(TUESDAY, 10), win=1600)     # player wins 1500
        self._run(TUESDAY)
        self.assertEqual(self._amounts(), [])                  # period NGR -500
        s = self._statement()
        self.assertEqual((s.through_date, s.ngr, s.commission),
                         (TUESDAY, Decimal('-500.00'), Decimal('0.00')))
        referral.refresh_from_db()
        self.assertEqual(referral.lifetime_commission, Decimal('0.00'))

        self._play(player, 2000, at(WEDNESDAY, 10))
        self._run(WEDNESDAY)
        [row] = self._rows()
        self.assertEqual((row.amount, row.period_start, row.period_end),
                         (Decimal('525.00'), MONDAY, MONDAY + timedelta(days=6)))
        self.assertEqual(row.dedupe_key, f'revenue_share:20310113:{referral.id}:0:p20310119')
        referral.refresh_from_db()
        self.assertEqual(referral.lifetime_commission, Decimal('525.00'))

    def test_rerunning_is_idempotent(self):
        player, referral = self._player('zz-ngr-rerun')
        self._play(player, 1000, at(MONDAY, 10))

        self._run()
        self._run()
        affiliate_commission.run_commissions(MONDAY, MONDAY, skip_approve=True)

        self.assertEqual(self._amounts(), [Decimal('350.00')])
        referral.refresh_from_db()
        self.assertEqual((referral.lifetime_commission, referral.lifetime_ngr),
                         (Decimal('350.00'), Decimal('1000.00')))
        self.assertEqual(AffiliateCommissionStatement.objects.filter(
            affiliate_id=self.affiliate.id).count(), 1)

    def test_settled_commission_is_never_paid_twice(self):
        self._weekly()
        player, referral = self._player('zz-ngr-settled')
        self._play(player, 1000, at(MONDAY, 10))
        self._run(MONDAY)
        L.objects.filter(affiliate=self.affiliate).update(status=L.Status.APPROVED)

        self._play(player, 500, at(TUESDAY, 10))
        self._run(TUESDAY)
        self._run(TUESDAY)

        rows = self._rows()
        self.assertEqual([(r.status, r.amount) for r in rows],
                         [(L.Status.APPROVED, Decimal('350.00')),
                          (L.Status.PENDING, Decimal('175.00'))])
        self.assertTrue(rows[1].dedupe_key.endswith(':p20310119:2'))
        s = self._statement()
        self.assertEqual((s.commission, s.settled_amount, s.posted_amount),
                         (Decimal('525.00'), Decimal('350.00'), Decimal('175.00')))

        # The player then wins it back: the approved part stands, nothing
        # more is posted, and nothing negative is written.
        self._play(player, 100, at(WEDNESDAY, 10), win=1100)
        self._run(WEDNESDAY)
        self.assertEqual([(r.status, r.amount) for r in self._rows()],
                         [(L.Status.APPROVED, Decimal('350.00'))])

    def test_rejected_commission_is_not_posted_again(self):
        player, _ = self._player('zz-ngr-rejected')
        self._play(player, 1000, at(MONDAY, 10))
        self._run()
        L.objects.filter(affiliate=self.affiliate).update(status=L.Status.REJECTED)

        self._run()

        self.assertEqual([(r.status, r.amount) for r in self._rows()],
                         [(L.Status.REJECTED, Decimal('350.00'))])

    def test_daily_entries_inside_a_longer_period_are_replaced(self):
        # Entries written day by day before the affiliate moved to weekly.
        player, referral = self._player('zz-ngr-switch')
        self._play(player, 1000, at(MONDAY, 10))
        self._play(player, 1000, at(TUESDAY, 10))
        self._run(MONDAY)
        self._run(TUESDAY)
        self.assertEqual(self._amounts(), [Decimal('350.00'), Decimal('350.00')])

        self._weekly()
        self._run(TUESDAY)

        [row] = self._rows()
        self.assertEqual((row.period_start, row.amount), (MONDAY, Decimal('700.00')))
        referral.refresh_from_db()
        self.assertEqual(referral.lifetime_commission, Decimal('700.00'))

    def test_the_sponsor_cut_comes_out_of_the_period_commission(self):
        parent = self._affiliate('ZZNGRP', 'Parent Media', Decimal('30'))
        child = self._affiliate('ZZNGRC', 'Child Media', Decimal('20'),
                                parent=parent, override_rate=Decimal('10'))
        player, _ = self._player('zz-ngr-child', child)
        self._play(player, 1000, at(MONDAY, 10))

        self._run()
        self._run()

        self.assertEqual(self._amounts(child), [Decimal('180.00')])
        [cut] = self._rows(parent, L.EntryType.OVERRIDE)
        self.assertEqual((cut.amount, cut.base_amount, cut.source_affiliate_id),
                         (Decimal('20.00'), Decimal('200.00'), child.id))
        s = self._statement(affiliate=child)
        self.assertEqual((s.commission, s.override_amount), (Decimal('200.00'), Decimal('20.00')))

        # A losing day later removes the pending cut along with the commission.
        self._play(player, 100, at(MONDAY, 20), win=1500)
        self._run()
        self.assertEqual(self._rows(parent, L.EntryType.OVERRIDE), [])
        self.assertEqual(self._amounts(child), [])

    def test_qualification_counts_from_the_day_the_player_qualified(self):
        self._weekly()
        player, referral = self._player('zz-ngr-qualify')
        Affiliate.objects.filter(id=self.affiliate.id).update(min_deposit=Decimal('1000'))
        self.affiliate.refresh_from_db()
        self._play(player, 1000, at(MONDAY, 10))
        AffiliateReferral.objects.filter(id=referral.id).update(
            qualified_at=at(TUESDAY, 15), first_deposit_at=at(TUESDAY, 15),
            lifetime_deposits=Decimal('1000'))
        self._play(player, 400, at(TUESDAY, 9))

        self._run(TUESDAY)

        s = self._statement()
        self.assertEqual(s.ggr, Decimal('400.00'))  # Monday's play is before qualifying
        self.assertEqual(self._amounts(), [Decimal('140.00')])


class AllocateTests(TestCase):
    def test_parts_add_up_and_are_never_negative(self):
        parts = allocate(Decimal('0.03'), {i: 1 for i in range(5)})
        self.assertEqual(sum(parts.values()), Decimal('0.03'))
        self.assertTrue(all(p >= 0 for p in parts.values()))
        self.assertEqual(allocate(Decimal('100'), {1: 0, 2: -5}), {})


class SettingsTests(Base):
    def test_rates_are_validated(self):
        with self.assertRaises(ValueError):
            clean_fee_settings({'payment_cost_deposit_rate': 150})
        with self.assertRaises(ValueError):
            clean_fee_settings({'provider_fee_rates': {'1': 'abc'}})
        with self.assertRaises(ValueError):
            clean_fee_settings({'provider_fee_default_rate': 2.555})
        self.assertEqual(clean_fee_settings({'provider_fee_rates': {'7': '', '8': '12.5'}}),
                         {'provider_fee_rates': {'8': 12.5}})

    def test_the_console_saves_and_rejects_rates(self):
        path = '/api/v1/admin/affiliates/settings'
        res = self._call('put', path, {'payment_cost_withdrawal_rate': -1})
        self.assertEqual(res.status_code, 400)
        res = self._call('put', path, {'provider_fee_default_rate': '7.5',
                                       'provider_fee_rates': {str(self.provider.id): 12}})
        self.assertEqual(res.status_code, 200, res.content)
        saved = get_program_settings()
        self.assertEqual((saved['provider_fee_default_rate'], saved['provider_fee_rates']),
                         (7.5, {str(self.provider.id): 12.0}))


class StatementApiTests(Base):
    def setUp(self):
        super().setUp()
        self.player, _ = self._player('zz-ngr-api')
        self._play(self.player, 1000, at(MONDAY, 10))
        self._run()
        self.statement = self._statement()

    def test_admin_list_and_detail(self):
        base = f'/api/v1/admin/affiliates/{self.affiliate.id}/statements'
        body = self._call('get', base).json()
        self.assertTrue(body['available'])
        [row] = body['statements']
        self.assertEqual((row['period_start'], row['status'], row['ngr'], row['commission'],
                          row['ledger']), ('2031-01-13', 'closed', 1000, 350, {'pending': 350}))

        detail = self._call('get', f'{base}/{self.statement.id}').json()
        [line] = detail['players']
        self.assertEqual((line['username'], line['user_id']), ('zz-ngr-api', self.player.id))
        other = self._affiliate('ZZNGRX', 'Other Media', Decimal('10'))
        res = self._call('get', f'/api/v1/admin/affiliates/{other.id}/statements/'
                                f'{self.statement.id}')
        self.assertEqual(res.status_code, 404)

    def test_the_portal_sees_its_own_statements_without_player_ids(self):
        Affiliate.objects.filter(id=self.affiliate.id).update(onboarding_complete=True)
        token = sign_token({'sub': self.affiliate.id, 'role': 'affiliate'})
        [row] = self._call('get', '/api/v1/affiliate/statements', token=token).json()['statements']
        detail = self._call('get', f'/api/v1/affiliate/statements/{row["id"]}',
                            token=token).json()
        [line] = detail['players']
        # Username, not the real name the player signed up with.
        self.assertEqual(line['player_ref'], 'zz-ngr-api')
        self.assertNotIn('user_id', line)
        self.assertNotIn('full_name', line)
        self.assertEqual(detail['overrides'], [])

        other = self._affiliate('ZZNGRY', 'Prying Media', Decimal('10'),
                                onboarding_complete=True)
        res = self._call('get', f'/api/v1/affiliate/statements/{row["id"]}',
                         token=sign_token({'sub': other.id, 'role': 'affiliate'}))
        self.assertEqual(res.status_code, 404)

    def test_live_estimate_uses_the_new_formula(self):
        live = affiliate_plus.get_live(self.affiliate)
        self.assertEqual(set(live['formula']),
                         {'ggr', 'bonus', 'provider_fees', 'payment_costs'})
        self.assertIn('period_ngr_before', live['estimate'])
