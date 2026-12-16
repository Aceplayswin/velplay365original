"""Regression tests for the admin Users list and affiliate picker speed-ups.

    python manage.py test core.test_performance

What is protected:

* ``_player_list_figures`` returns exactly what it returned before the
  2026-12 rewrite (casino/sports split without catalog joins; deposits read
  through ``idx_tx_type_status``). The old implementation is kept below,
  verbatim, as the reference, and both run against the same rows: fixture
  players covering the edge cases, and every player seeded from init.sql.
* The Users list keeps a fixed number of queries however many rows it returns,
  so the ``.only()`` column list cannot quietly turn into a query per row.
* ``GET /admin/affiliates?view=options`` lists the same affiliates, in the
  same order, as the full list, without the per-player money aggregates.
* The dashboard's 7-day series puts every row on the same day as before, now
  from a fixed number of grouped queries.

Needs a MySQL user allowed to create the test database (see
core/test_affiliate_managers.py): the real ``database/init.sql`` is loaded
into Django's empty test database.
"""

from datetime import date, datetime, time, timedelta
from decimal import Decimal
from unittest import mock

from django.conf import settings
from django.db import DatabaseError, connection
from django.db.models import Q, Sum
from django.db.models.functions import Abs
from django.test import TestCase
from django.test.utils import CaptureQueriesContext
from django.utils import timezone

from core.admin_services import get_dashboard_charts
from core.affiliate_models import Affiliate
from core.auth_jwt import sign_token
from core.models import (
    Game,
    GameCategory,
    GameRound,
    GameSession,
    Transaction,
    User,
    UserBonus,
    UserSetting,
    Wallet,
)
from core.services import (
    _blank_player_figures,
    _money,
    _player_list_figures,
    list_users,
)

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


def _legacy_player_list_figures(user_ids: list[int]) -> dict[int, dict]:
    """``core.services._player_list_figures`` as it was before the rewrite.

    Copied verbatim (only renamed) as the reference the new code must match.
    Do not "fix" it: its job is to be the old behaviour.
    """
    figures = {uid: _blank_player_figures() for uid in user_ids}
    if not user_ids:
        return figures

    # The one deliberate change since: deposits and withdrawals are payments
    # only, so manual wallet adjustments no longer fold into either.
    deposit_q = Q(type=Transaction.TxType.DEPOSIT)
    withdraw_q = Q(type=Transaction.TxType.WITHDRAWAL)
    for row in (
        Transaction.objects.filter(
            user_id__in=user_ids, status=Transaction.Status.COMPLETED
        )
        .values('user_id')
        .annotate(
            deposits=Sum(Abs('amount'), filter=deposit_q),
            withdrawals=Sum(Abs('amount'), filter=withdraw_q),
        )
    ):
        bucket = figures[row['user_id']]
        bucket['deposits'] = _money(row['deposits'])
        bucket['withdrawals'] = _money(row['withdrawals'])

    for row in (
        UserBonus.objects.filter(user_id__in=user_ids)
        .values('user_id')
        .annotate(total=Sum('amount'))
    ):
        figures[row['user_id']]['bonus_given'] = _money(row['total'])

    from core.affiliate_models import AffiliateReferral

    for row in (
        AffiliateReferral.objects.filter(user_id__in=user_ids)
        .values('user_id')
        .annotate(earned=Sum('lifetime_commission'))
    ):
        figures[row['user_id']]['affiliate_earning'] = _money(row['earned'])

    from core.repositories import sports_category_slugs

    slugs = list(sports_category_slugs())
    sports_q = (
        Q(game__category__in=slugs)
        | Q(game__category_ref__is_sports=True)
        | (
            Q(game__isnull=True)
            & (
                Q(session__game__category__in=slugs)
                | Q(session__game__category_ref__is_sports=True)
            )
        )
    )
    settled = Q(settle_status=GameRound.SettleStatus.SETTLED)
    settled_bet = {}
    payout = {}
    for row in (
        GameRound.objects.filter(user_id__in=user_ids)
        .values('user_id')
        .annotate(
            casino_bet=Sum('bet_amount', filter=~sports_q),
            casino_settled_bet=Sum('bet_amount', filter=~sports_q & settled),
            casino_win=Sum('win_amount', filter=~sports_q & settled),
            sports_bet=Sum('bet_amount', filter=sports_q),
            sports_settled_bet=Sum('bet_amount', filter=sports_q & settled),
            sports_win=Sum('win_amount', filter=sports_q & settled),
        )
    ):
        bucket = figures[row['user_id']]
        casino_settled = _money(row['casino_settled_bet'])
        casino_win = _money(row['casino_win'])
        sports_settled = _money(row['sports_settled_bet'])
        sports_win = _money(row['sports_win'])
        bucket['casino_bet'] = _money(row['casino_bet'])
        bucket['casino_pl'] = _money(casino_win - casino_settled)
        bucket['sports_bet'] = _money(row['sports_bet'])
        bucket['sports_pl'] = _money(sports_win - sports_settled)
        settled_bet[row['user_id']] = casino_settled + sports_settled
        payout[row['user_id']] = casino_win + sports_win

    for uid, bucket in figures.items():
        won = _money(payout.get(uid, 0))
        staked = _money(settled_bet.get(uid, 0))
        bucket['winning'] = won
        bucket['loss'] = _money(staked - won) if staked > won else 0.0
        bucket['total_bet'] = _money(bucket['casino_bet'] + bucket['sports_bet'])
    return figures


SETTLED = GameRound.SettleStatus.SETTLED
PENDING = GameRound.SettleStatus.PENDING


class Fixtures:
    """Players whose rounds and cashier rows hit every classification branch."""

    _serial = 0

    @classmethod
    def player(cls, name, *, demo=False, **prefs):
        cls._serial += 1
        user = User.objects.create(
            username=f'perf-{name}', role=User.Role.USER, full_name=f'Perf {name}',
            phone=f'+9199{cls._serial:08d}',
        )
        UserSetting.objects.create(user=user, is_demo=demo, **prefs)
        Wallet.objects.create(user=user, main_balance=Decimal('10.50'))
        return user

    @classmethod
    def game(cls, slug, category, category_ref=None):
        return Game.objects.create(
            name=slug, slug=f'perf-{slug}', category=category, category_ref=category_ref,
        )

    @classmethod
    def session(cls, user, game):
        cls._serial += 1
        return GameSession.objects.create(
            session_uid=f'perf-session-{cls._serial}', user=user, game=game,
            game_uid='perf', game_name='perf', member_account='perf',
        )

    @classmethod
    def round(cls, user, bet, win='0', *, game=None, session=None, status=SETTLED):
        cls._serial += 1
        return GameRound.objects.create(
            user=user, game=game, session=session, game_uid='perf',
            serial_number=f'perf-round-{cls._serial}', settle_status=status,
            bet_amount=Decimal(bet), win_amount=Decimal(win),
        )

    @staticmethod
    def tx(user, kind, amount, status=Transaction.Status.COMPLETED):
        return Transaction.objects.create(
            user=user, type=kind, amount=Decimal(amount), status=status,
        )


class PlayerFiguresTests(TestCase):
    @classmethod
    def setUpTestData(cls):
        f = Fixtures
        casino_cat = GameCategory.objects.create(name='Perf casino', slug='perf-casino')
        flagged = GameCategory.objects.create(
            name='Perf flagged', slug='perf-flagged', is_sports=True,
        )
        slots = f.game('slots', 'slots', casino_cat)
        sports = f.game('sports', 'sports')
        # Same slug in another case: MySQL's case-insensitive collation counts
        # it as sports, and so must the rewrite.
        sports_upper = f.game('sports-upper', 'Sports')
        virtual = f.game('virtual', 'virtual_sports')
        # Sports only through the category row's flag, not its slug.
        flagged_game = f.game('flagged', 'fantasy', flagged)
        uncategorised = f.game('loose', 'lottery')

        cls.mixed = f.player('mixed')
        cls.idle = f.player('idle')
        cls.only_bets = f.player('only-bets')
        cls.no_game = f.player('no-game')
        cls.adjusted = f.player('adjusted')
        cls.cents = f.player('cents')
        cls.upper = f.player('upper')

        m = cls.mixed
        sports_session = f.session(m, sports)
        casino_session = f.session(m, slots)
        orphan_session = f.session(m, None)
        f.round(m, '100.00', '150.00', game=slots, session=casino_session)
        f.round(m, '40.00', game=slots, status=PENDING)
        f.round(m, '25.50', '0.00', game=sports, session=sports_session)
        f.round(m, '7.25', '7.25', game=virtual)
        f.round(m, '12.00', '5.00', game=flagged_game)
        f.round(m, '3.00', '0.00', game=uncategorised)
        f.round(m, '0.00', '0.00', game=slots)
        # No game on the round: classified by the session's game.
        f.round(m, '50.00', '20.00', session=sports_session)
        f.round(m, '60.00', '0.00', session=casino_session, status=PENDING)
        f.round(m, '8.00', '1.00', session=casino_session)
        # No game anywhere: casino.
        f.round(m, '9.99', '0.00', session=orphan_session)
        f.round(m, '4.01', '2.00')
        f.tx(m, 'deposit', '1000.00')
        f.tx(m, 'deposit', '500.00', Transaction.Status.PENDING)
        f.tx(m, 'withdrawal', '-300.00')
        f.tx(m, 'withdrawal', '-200.00', Transaction.Status.REJECTED)
        f.tx(m, 'adjustment', '50.25')
        f.tx(m, 'adjustment', '-20.10')
        f.tx(m, 'bet_settlement', '-75.00')
        f.tx(m, 'refund', '12.00')
        f.tx(m, 'bonus_credit', '100.00')
        UserBonus.objects.create(user=m, amount=Decimal('33.33'))

        # The case-variant slug is its own player: whether 'Sports' matches
        # 'sports' is the database collation's call (yes on MySQL), so it is
        # only compared against the old code, never against fixed numbers.
        u = cls.upper
        upper_session = f.session(u, sports_upper)
        f.round(u, '10.00', '30.00', game=sports_upper)
        f.round(u, '6.00', '1.00', session=upper_session)

        ob = cls.only_bets
        f.tx(ob, 'bet_settlement', '-10.00')
        f.tx(ob, 'bet_settlement', '25.00')
        f.round(ob, '15.00', status=PENDING, game=sports)

        ng = cls.no_game
        ng_session = f.session(ng, flagged_game)
        f.round(ng, '18.00', '36.00', session=ng_session)
        f.round(ng, '2.00', session=ng_session, status=PENDING)

        a = cls.adjusted
        f.tx(a, 'adjustment', '0.00')
        f.tx(a, 'adjustment', '-0.01')
        f.tx(a, 'adjustment', '999999.99')
        f.tx(a, 'withdrawal', '-0.01')

        c = cls.cents
        for _ in range(37):
            f.round(c, '0.01', '0.03', game=slots)
            f.round(c, '0.07', '0.00', game=sports)
        for _ in range(11):
            f.tx(c, 'deposit', '0.10')

        cls.ids = [p.id for p in (cls.mixed, cls.idle, cls.only_bets, cls.no_game,
                                  cls.adjusted, cls.cents, cls.upper)]

    def test_matches_the_old_implementation_for_every_edge_case(self):
        self.assertEqual(_player_list_figures(self.ids), _legacy_player_list_figures(self.ids))

    def test_matches_the_old_implementation_for_every_seeded_player(self):
        ids = list(User.objects.filter(role=User.Role.USER).values_list('id', flat=True))
        self.assertEqual(_player_list_figures(ids), _legacy_player_list_figures(ids))

    def test_known_figures(self):
        mixed = _player_list_figures([self.mixed.id])[self.mixed.id]
        # Payments only: the 50.25 and -20.10 manual adjustments are neither.
        self.assertEqual(mixed['deposits'], 1000.00)
        self.assertEqual(mixed['withdrawals'], 300.00)
        self.assertEqual(mixed['bonus_given'], 33.33)
        # Casino stake: 100 + 40 + 3 + 0 + 60 + 8 + 9.99 + 4.01 (pending included).
        self.assertEqual(mixed['casino_bet'], 225.00)
        # Sports stake: 25.50 + 7.25 + 12 + 50 (no-game round in a sports session).
        self.assertEqual(mixed['sports_bet'], 94.75)
        # Settled casino: stake 100 + 3 + 0 + 8 + 9.99 + 4.01 = 125,
        # paid back 150 + 1 + 2 = 153 -> +28.
        self.assertEqual(mixed['casino_pl'], 28.00)
        # Settled sports: stake 94.75, paid back 7.25 + 5 + 20 = 32.25 -> -62.50.
        self.assertEqual(mixed['sports_pl'], -62.50)
        self.assertEqual(mixed['winning'], 185.25)
        self.assertEqual(mixed['loss'], 34.50)
        self.assertEqual(mixed['total_bet'], 319.75)

        no_game = _player_list_figures([self.no_game.id])[self.no_game.id]
        self.assertEqual(no_game['sports_bet'], 20.00)
        self.assertEqual(no_game['casino_bet'], 0.0)
        self.assertEqual(no_game['sports_pl'], 18.00)

        cents = _player_list_figures([self.cents.id])[self.cents.id]
        self.assertEqual(cents['casino_bet'], 0.37)
        self.assertEqual(cents['sports_bet'], 2.59)
        self.assertEqual(cents['deposits'], 1.10)

    def test_players_without_history_get_zeroes(self):
        figures = _player_list_figures([self.idle.id, self.only_bets.id])
        self.assertEqual(figures[self.idle.id], _blank_player_figures())
        only_bets = figures[self.only_bets.id]
        self.assertEqual(only_bets['deposits'], 0.0)
        self.assertEqual(only_bets['withdrawals'], 0.0)
        self.assertEqual(only_bets['sports_bet'], 15.00)
        self.assertEqual(only_bets['sports_pl'], 0.0)

    def test_query_count_does_not_grow_with_players(self):
        with CaptureQueriesContext(connection) as one:
            _player_list_figures([self.mixed.id])
        with CaptureQueriesContext(connection) as many:
            _player_list_figures(self.ids)
        self.assertEqual(len(one), len(many))


class UsersListTests(TestCase):
    ROW_KEYS = {
        'id', 'username', 'full_name', 'phone', 'country_code', 'state', 'ip',
        'created_by', 'created_by_type', 'affiliate_id', 'agent_id', 'agent_name',
        'affiliate_name', 'affiliate_code', 'account_status', 'created_at',
        'last_login_at', 'main_balance', 'bonus_balance', *_blank_player_figures(),
    }

    @classmethod
    def setUpTestData(cls):
        # Agent and affiliate ids on every player, so one row and every row
        # both run the agent/affiliate name lookups and the counts compare.
        cls.players = [
            Fixtures.player(f'list-{i}', agent_id=990001, affiliate_id=990002)
            for i in range(6)
        ]
        Fixtures.player('list-demo', demo=True)

    def test_rows_keep_their_shape(self):
        rows = list_users(limit=None)
        self.assertTrue(rows)
        for row in rows:
            self.assertEqual(set(row), self.ROW_KEYS)

    def test_a_full_listing_costs_the_same_queries_as_one_row(self):
        with CaptureQueriesContext(connection) as one:
            list_users(limit=1)
        with CaptureQueriesContext(connection) as everyone:
            rows = list_users(limit=None)
        self.assertGreaterEqual(len(rows), len(self.players))
        self.assertEqual(len(one), len(everyone))

    def test_listing_does_not_read_secrets(self):
        with CaptureQueriesContext(connection) as ctx:
            list_users(limit=None)
        sql = ' '.join(q['sql'] for q in ctx.captured_queries)
        for column in ('password_hash', 'two_factor_secret', 'active_session_id'):
            self.assertNotIn(column, sql)

    def test_demo_players_stay_out(self):
        usernames = {row['username'] for row in list_users(limit=None)}
        self.assertNotIn('perf-list-demo', usernames)
        self.assertIn('perf-list-0', usernames)

    def test_endpoint_still_requires_an_admin(self):
        self.assertEqual(self.client.get('/api/v1/admin/users').status_code, 401)


class DashboardChartsTests(TestCase):
    """The 7-day series now comes from grouped range queries, not per-day
    DATE() scans. Day edges must land exactly where they did."""

    TODAY = date(2031, 3, 10)  # far from any seeded row

    @classmethod
    def setUpTestData(cls):
        tz = timezone.get_current_timezone()

        def at(day, clock):
            return timezone.make_aware(datetime.combine(day, clock), tz)

        first = cls.TODAY - timedelta(days=6)
        before = first - timedelta(days=1)
        p = Fixtures.player('charts')
        rows = [
            ('deposit', '100.00', Transaction.Status.COMPLETED, at(first, time(0, 0, 0))),
            ('deposit', '7.00', Transaction.Status.COMPLETED, at(before, time(23, 59, 59))),
            ('deposit', '5.50', Transaction.Status.COMPLETED, at(cls.TODAY, time(23, 59, 59))),
            ('deposit', '40.00', Transaction.Status.PENDING, at(cls.TODAY, time(12))),
            ('withdrawal', '-30.00', Transaction.Status.COMPLETED, at(cls.TODAY, time(0, 0, 0))),
            ('adjustment', '9.00', Transaction.Status.COMPLETED, at(cls.TODAY, time(9))),
        ]
        for kind, amount, status, when in rows:
            tx = Fixtures.tx(p, kind, amount, status)
            Transaction.objects.filter(id=tx.id).update(created_at=when)

        joined = Fixtures.player('charts-joined')
        User.objects.filter(id=joined.id).update(
            created_at=at(first, time(0, 0, 0)), last_login_at=at(cls.TODAY, time(23, 59, 59)),
        )
        early = Fixtures.player('charts-early')
        User.objects.filter(id=early.id).update(created_at=at(before, time(23, 59, 59)))
        demo = Fixtures.player('charts-demo', demo=True)
        User.objects.filter(id=demo.id).update(created_at=at(cls.TODAY, time(10)))

    def test_series_day_edges(self):
        with mock.patch('django.utils.timezone.localdate', return_value=self.TODAY):
            series = get_dashboard_charts()['series']
        self.assertEqual(len(series), 7)
        first, last = series[0], series[-1]
        self.assertEqual(first['date'], (self.TODAY - timedelta(days=6)).isoformat())
        self.assertEqual(last['date'], self.TODAY.isoformat())
        self.assertEqual(first['deposits'], 100.0)
        self.assertEqual(first['signups'], 1)
        self.assertEqual(last['deposits'], 5.5)
        self.assertEqual(last['withdrawals'], -30.0)
        self.assertEqual(last['signups'], 0)  # the demo player is not counted
        self.assertEqual(last['activePlayers'], 1)
        for middle in series[1:-1]:
            self.assertEqual(
                (middle['deposits'], middle['withdrawals'], middle['signups'],
                 middle['activePlayers']),
                (0.0, 0.0, 0, 0),
            )

    def test_series_costs_a_fixed_number_of_queries(self):
        with mock.patch('django.utils.timezone.localdate', return_value=self.TODAY):
            with CaptureQueriesContext(connection) as week:
                get_dashboard_charts(days=7)
            with CaptureQueriesContext(connection) as month:
                get_dashboard_charts(days=30)
        self.assertEqual(len(week), len(month))


class AffiliateOptionsTests(TestCase):
    PATH = '/api/v1/admin/affiliates'

    @classmethod
    def setUpTestData(cls):
        cls.admin = User.objects.create(
            username='perf-admin@example.com', role=User.Role.ADMIN,
            active_session_id='perf-session',
        )
        for i, status in enumerate((
            Affiliate.Status.APPROVED, Affiliate.Status.SUSPENDED,
            Affiliate.Status.PENDING, Affiliate.Status.REJECTED,
            Affiliate.Status.INFO_REQUESTED, Affiliate.Status.APPROVED,
        )):
            Affiliate.objects.create(code=f'PERF{i}', name=f'Perf {i}', status=status)

    def _get(self, query=''):
        token = sign_token({'sub': self.admin.id, 'role': 'admin', 'sid': 'perf-session'})
        return self.client.get(f'{self.PATH}{query}', HTTP_AUTHORIZATION=f'Bearer {token}')

    def test_options_list_the_same_affiliates_in_the_same_order(self):
        full = self._get('?limit=1000').json()
        options = self._get('?limit=1000&view=options').json()
        self.assertEqual(
            [r['id'] for r in options['records']], [r['id'] for r in full['records']],
        )
        self.assertEqual(options['total'], full['total'])
        codes = {r['code'] for r in options['records']}
        self.assertIn('PERF0', codes)
        self.assertNotIn('PERF2', codes)  # applications are not listed

    def test_options_carry_only_picker_fields(self):
        records = self._get('?view=options').json()['records']
        self.assertTrue(records)
        for record in records:
            self.assertEqual(set(record), {'id', 'code', 'name', 'email', 'status'})

    def test_options_skip_the_player_money_aggregates(self):
        with CaptureQueriesContext(connection) as ctx:
            self.assertEqual(self._get('?limit=1000&view=options').status_code, 200)
        sql = ' '.join(q['sql'] for q in ctx.captured_queries)
        for table in ('game_rounds', 'transactions', 'affiliate_referrals'):
            self.assertNotIn(table, sql)

    def test_options_still_require_an_admin(self):
        self.assertEqual(self.client.get(f'{self.PATH}?view=options').status_code, 401)
        player = Fixtures.player('picker')
        token = sign_token({'sub': player.id, 'role': 'user'})
        r = self.client.get(f'{self.PATH}?view=options', HTTP_AUTHORIZATION=f'Bearer {token}')
        self.assertEqual(r.status_code, 403)
