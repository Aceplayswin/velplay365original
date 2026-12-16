"""What an affiliate's portal shows about the players attributed to them.

    python manage.py test core.test_affiliate_portal_players

A player appears by username and signup date, with their deposits,
withdrawals, stakes and winnings while they were the affiliate's, beside the
affiliate's own commission figures. Never a real name, user id, country,
wallet balance, manual adjustment, payment detail or round-by-round play.

Runs on MySQL with the real ``database/init.sql`` loaded, like
``core.test_affiliate_managers`` (whose schema loader this reuses). The
dashboard's daily figures are about the real today, so every moment here is
relative to it.
"""

import csv
import io
import json
from datetime import datetime, timedelta
from decimal import Decimal

from django.test import TestCase
from django.utils import timezone

from core.affiliate_models import Affiliate, AffiliateReferral
from core.affiliate_services import save_program_settings
from core.auth_jwt import sign_token
from core.models import Game, GameProvider, GameRound, Transaction, User
from core.test_affiliate_managers import setUpModule as _load_schema

PORTAL = '/api/v1/affiliate'
COMPLETED = Transaction.Status.COMPLETED
DEPOSIT, WITHDRAWAL = Transaction.TxType.DEPOSIT, Transaction.TxType.WITHDRAWAL

# Every key a player row may carry. A new key has to be added here on purpose.
ROW_KEYS = {
    'id', 'username', 'signed_up_at', 'attributed_at', 'ftd_at', 'status',
    'source_link_name', 'source', 'totals', 'lifetime_commission', 'earned',
    'pending', 'qualification', 'lifecycle',
}
CSV_HEADER = [
    'Username', 'Signed up', 'Your player since', 'Source', 'First deposit',
    'Deposits', 'Withdrawals', 'Stakes', 'Winnings', 'Earned', 'Pending',
    'Qualification', 'Progress %', 'Deposits needed', 'Days left', 'Lifecycle',
]


def setUpModule():
    _load_schema()


class Base(TestCase):
    def setUp(self):
        self.today = timezone.localdate()
        self.provider = GameProvider.objects.create(name='ZZ Portal Slots',
                                                    slug='zz-portal-slots')
        self.game = Game.objects.create(provider=self.provider, name='ZZ Portal Slot',
                                        slug='zz-portal-slot', category='slots')
        self.affiliate = self._affiliate('ZZPORTAL', 'Portal Media')
        self.token = sign_token({'sub': self.affiliate.id, 'role': 'affiliate'})
        self._rounds = 0
        save_program_settings({
            'default_min_deposit': 0, 'default_min_redeposits': 0,
            'default_qualification_period_days': 0, 'cpa_min_deposit': 0,
            'portal_live_estimate_enabled': True,
        })

    def _affiliate(self, code, name, **fields):
        fields.setdefault('status', Affiliate.Status.APPROVED)
        fields.setdefault('onboarding_complete', True)
        return Affiliate.objects.create(code=code, name=name, commission_rate=Decimal('30'),
                                        email=f'{code.lower()}@example.com', **fields)

    def at(self, days_ago, hour=12, minute=0):
        day = self.today - timedelta(days=days_ago)
        return timezone.make_aware(datetime(day.year, day.month, day.day, hour, minute),
                                   timezone.get_current_timezone())

    def _player(self, username, *, registered, attributed=None, affiliate=None, **fields):
        user = User.objects.create(username=username, role=User.Role.USER,
                                   full_name=f'Real Name {username}', country_code='IN')
        User.objects.filter(id=user.id).update(created_at=registered)
        referral = AffiliateReferral.objects.create(
            affiliate=affiliate or self.affiliate, user=user,
            attributed_at=attributed or registered, **fields)
        return user, referral

    def _tx(self, user, tx_type, amount, when, status=COMPLETED, **fields):
        tx = Transaction.objects.create(user=user, type=tx_type, amount=Decimal(amount),
                                        status=status, **fields)
        Transaction.objects.filter(id=tx.id).update(created_at=when, updated_at=when)

    def _play(self, user, stake, win, when):
        self._rounds += 1
        row = GameRound.objects.create(
            user=user, game=self.game, game_uid='zz-portal',
            serial_number=f'zz-portal-{user.id}-{self._rounds}',
            bet_amount=Decimal(stake), win_amount=Decimal(win),
            settle_status=GameRound.SettleStatus.SETTLED, settled_at=when)
        GameRound.objects.filter(id=row.id).update(created_at=when)

    def _adjust(self, user, amount, when, real_money=True):
        """A console wallet adjustment, Real Money or Bonus Money."""
        self._tx(user, Transaction.TxType.ADJUSTMENT if real_money
                 else Transaction.TxType.BONUS_CREDIT, amount, when,
                 payment_method='manual_real_money' if real_money else 'manual_bonus_money')

    def _get(self, path, token=None):
        return self.client.get(path, HTTP_AUTHORIZATION=f'Bearer {token or self.token}')

    def _json(self, path):
        res = self._get(path)
        self.assertEqual(res.status_code, 200, res.content)
        return res.json()


class PlayerListTests(Base):
    def setUp(self):
        super().setUp()
        # Signed up through a link five days ago.
        self.linked, self.linked_ref = self._player(
            'zz-linked', registered=self.at(5, 9), first_deposit_at=self.at(4),
            lifetime_commission=Decimal('12'))
        self._tx(self.linked, DEPOSIT, 1000, self.at(4))
        self._tx(self.linked, WITHDRAWAL, 300, self.at(3))
        self._tx(self.linked, WITHDRAWAL, 50, self.at(3), status=Transaction.Status.PENDING)
        self._play(self.linked, 200, 50, self.at(3))
        # Money staff moved by hand is never a deposit or a withdrawal.
        self._adjust(self.linked, 500, self.at(2))
        self._adjust(self.linked, 250, self.at(2), real_money=False)

        # Registered sixty days ago, assigned by staff two days ago. What they
        # did before then was not this affiliate's.
        self.assigned, self.assigned_ref = self._player(
            'zz-assigned', registered=self.at(60, 9), attributed=self.at(2, 9),
            first_deposit_at=self.at(40))
        self._tx(self.assigned, DEPOSIT, 700, self.at(40))
        self._play(self.assigned, 100, 0, self.at(40))
        self._tx(self.assigned, DEPOSIT, 400, self.at(1))
        self._play(self.assigned, 80, 20, self.at(1))

    def _rows(self, query=''):
        body = self._json(f'{PORTAL}/referrals/overview{query}')
        return body, {r['username']: r for r in body['records']}

    def test_rows_carry_only_what_an_affiliate_may_see(self):
        body, rows = self._rows()
        self.assertEqual(set(rows), {'zz-linked', 'zz-assigned'})
        for row in rows.values():
            self.assertEqual(set(row), ROW_KEYS)
            self.assertEqual(set(row['totals']), {'deposits', 'withdrawals', 'stakes', 'wins'})
        self.assertNotIn('bonus', body['summary'])
        self.assertNotIn('ggr', body['summary'])
        text = json.dumps(body)
        self.assertNotIn('Real Name', text)
        self.assertNotIn('"IN"', text)
        self.assertNotIn(f'"user_id": {self.linked.id}', text)

    def test_totals_count_from_when_the_player_became_the_affiliates(self):
        body, rows = self._rows()
        self.assertEqual(rows['zz-linked']['totals'],
                         {'deposits': 1000, 'withdrawals': 300, 'stakes': 200, 'wins': 50})
        self.assertEqual(rows['zz-assigned']['totals'],
                         {'deposits': 400, 'withdrawals': 0, 'stakes': 80, 'wins': 20})
        self.assertEqual({k: body['summary'][k] for k in ('deposits', 'withdrawals',
                                                          'stakes', 'wins')},
                         {'deposits': 1400, 'withdrawals': 300, 'stakes': 280, 'wins': 70})
        self.assertEqual(rows['zz-linked']['lifetime_commission'], 12)

    def test_signup_date_is_the_registration(self):
        _, rows = self._rows()
        assigned = rows['zz-assigned']
        self.assertEqual(assigned['signed_up_at'][:10], self.at(60).date().isoformat())
        self.assertEqual(assigned['attributed_at'][:10], self.at(2).date().isoformat())
        linked = rows['zz-linked']
        self.assertEqual(linked['signed_up_at'], linked['attributed_at'])

    def test_the_date_range_finds_new_and_newly_assigned_players(self):
        def names(days_from, days_to):
            span = (f'?from={(self.today - timedelta(days=days_from)).isoformat()}'
                    f'&to={(self.today - timedelta(days=days_to)).isoformat()}')
            return set(self._rows(span)[1])

        self.assertEqual(names(2, 0), {'zz-assigned'})
        self.assertEqual(names(6, 0), {'zz-linked', 'zz-assigned'})
        self.assertEqual(names(61, 59), {'zz-assigned'})
        self.assertEqual(names(30, 20), set())

    def test_search_is_by_username_only(self):
        self.assertEqual(set(self._rows('?q=assigned')[1]), {'zz-assigned'})
        self.assertEqual(self._rows('?q=Real%20Name')[1], {})
        self.assertEqual(self._rows(f'?q={self.assigned.id}')[1], {})

    def test_the_export_has_the_same_restricted_columns(self):
        res = self._get(f'{PORTAL}/referrals/export')
        self.assertEqual(res.status_code, 200)
        text = b''.join(res.streaming_content).decode()
        self.assertNotIn('Real Name', text)
        lines = list(csv.reader(io.StringIO(text)))
        header_at = next(i for i, row in enumerate(lines) if row[:1] == ['Username'])
        self.assertEqual(lines[header_at], CSV_HEADER)
        rows = {r[0]: dict(zip(CSV_HEADER, r)) for r in lines[header_at + 1:] if r}
        self.assertEqual(
            {name: (float(r['Deposits']), float(r['Withdrawals']), float(r['Stakes']),
                    float(r['Winnings'])) for name, r in rows.items()},
            {'zz-linked': (1000, 300, 200, 50), 'zz-assigned': (400, 0, 80, 20)})

    def test_the_partner_list_is_restricted(self):
        body = self._json(f'{PORTAL}/referrals')
        self.assertEqual({r['username'] for r in body['records']}, {'zz-linked', 'zz-assigned'})
        for row in body['records']:
            self.assertEqual(set(row), ROW_KEYS)
        self.assertEqual(body['summary']['total_players'], 2)
        self.assertEqual(body['summary']['total_deposits'], 1400)
        self.assertNotIn('Real Name', json.dumps(body))

    def test_the_player_detail_is_restricted(self):
        body = self._json(f'{PORTAL}/referrals/{self.assigned_ref.id}')
        self.assertEqual(set(body['referral']), ROW_KEYS)
        self.assertNotIn('Real Name', json.dumps(body))
        # The deposit made before the assignment is left out of the chart.
        self.assertEqual(sum(body['monthly_deposits']['values']), 400)
        texts = [e['text'] for e in body['activity']]
        self.assertIn('Became your player', texts)
        self.assertNotIn('Made a first deposit', texts)

        other = self._affiliate('ZZPRYING', 'Prying Media')
        res = self._get(f'{PORTAL}/referrals/{self.assigned_ref.id}',
                        token=sign_token({'sub': other.id, 'role': 'affiliate'}))
        self.assertEqual(res.status_code, 404)


class SubAffiliateTests(Base):
    def test_a_sub_affiliates_commission_stays_hidden(self):
        save_program_settings({'portal_show_sub_affiliate_players': True})
        child = self._affiliate('ZZCHILD', 'Child Media', parent=self.affiliate)
        self._player('zz-own', registered=self.at(3), lifetime_commission=Decimal('5'))
        self._player('zz-sub', registered=self.at(3), affiliate=child,
                     lifetime_commission=Decimal('99'))

        body = self._json(f'{PORTAL}/referrals/overview?source=all')
        rows = {r['username']: r for r in body['records']}
        self.assertEqual(set(rows), {'zz-own', 'zz-sub'})
        self.assertEqual(rows['zz-sub']['source']['type'], 'sub')
        self.assertIsNone(rows['zz-sub']['lifetime_commission'])
        self.assertIsNone(rows['zz-sub']['earned'])
        self.assertEqual(rows['zz-own']['lifetime_commission'], 5)
        self.assertEqual(body['summary']['commission'], 5)


class DashboardTests(Base):
    def setUp(self):
        super().setUp()
        # Registered today through a link.
        new, _ = self._player('zz-today', registered=self.at(0, 0, 5),
                              first_deposit_at=self.at(0, 0, 20))
        self._tx(new, DEPOSIT, 500, self.at(0, 0, 20))
        self._tx(new, DEPOSIT, 70, self.at(0, 0, 25), status=Transaction.Status.PENDING)
        self._tx(new, WITHDRAWAL, 200, self.at(0, 0, 40))
        # A month-old player.
        old, _ = self._player('zz-old', registered=self.at(30), first_deposit_at=self.at(29))
        self._tx(old, DEPOSIT, 300, self.at(0, 0, 15))
        self._tx(old, WITHDRAWAL, 100, self.at(1))
        self._adjust(old, 1000, self.at(0, 0, 15))
        # Registered long ago, assigned today: not a signup, and only what
        # they did after the assignment counts.
        moved, _ = self._player('zz-moved-in', registered=self.at(90),
                                attributed=self.at(0, 0, 30))
        self._tx(moved, DEPOSIT, 40, self.at(0, 0, 10))
        self._tx(moved, DEPOSIT, 60, self.at(0, 0, 45))
        # Someone else's players, and a sub-affiliate's.
        stranger, _ = self._player('zz-stranger', registered=self.at(0, 0, 5),
                                   affiliate=self._affiliate('ZZELSE', 'Else Media'))
        self._tx(stranger, DEPOSIT, 9999, self.at(0, 0, 15))
        child = self._affiliate('ZZKID', 'Kid Media', parent=self.affiliate)
        sub, _ = self._player('zz-sub-today', registered=self.at(0, 0, 5), affiliate=child)
        self._tx(sub, DEPOSIT, 8888, self.at(0, 0, 15))

    def test_overall_and_todays_figures_come_from_own_players(self):
        body = self._json(f'{PORTAL}/dashboard/players')
        self.assertEqual(body['date'], self.today.isoformat())
        self.assertEqual(body['overall'], {'players': 3, 'ftds': 2})
        self.assertEqual(body['today'], {
            'signups': 1,
            'deposits': 860, 'deposit_count': 3,
            'withdrawals': 200, 'withdrawal_count': 1,
        })

    def test_range_signups_count_registrations(self):
        day = self.today.isoformat()
        body = self._json(f'{PORTAL}/dashboard?from={day}&to={day}')
        self.assertEqual(body['stats']['signups'], 1)
        chart = self._json(f'{PORTAL}/dashboard/chart?from={day}&to={day}&metric=signups')
        self.assertEqual(sum(p['value'] for p in chart['points']), 1)

    def test_activity_names_players_by_username(self):
        body = self._json(f'{PORTAL}/activity?limit=12')
        texts = [e['text'] for e in body['records']]
        self.assertIn('New player signed up (zz-today)', texts)
        self.assertIn('zz-moved-in became your player', texts)
        self.assertIn('zz-today made a first deposit', texts)
        joined = ' '.join(texts)
        self.assertNotIn('Real Name', joined)
        self.assertNotIn('P-0', joined)
        # No payouts here, so no amounts at all: a first deposit shows no sum.
        self.assertNotIn('₹', joined)


class RemovedFeatureTests(Base):
    def test_round_by_round_play_is_not_served(self):
        user, _ = self._player('zz-player', registered=self.at(3))
        self._play(user, 100, 0, self.at(1))
        self.assertEqual(self._get(f'{PORTAL}/player-bets').status_code, 404)
        self.assertEqual(self._get(f'{PORTAL}/player-bets/export').status_code, 404)
        live = self._json(f'{PORTAL}/live')
        self.assertTrue(live['enabled'])
        self.assertNotIn('recent_rounds', live)
        overview = self._json(f'{PORTAL}/overview')
        self.assertNotIn('player_bets', overview['features'])
