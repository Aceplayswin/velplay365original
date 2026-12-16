"""One player's deposits and withdrawals over a date range on the admin
Deposits and Withdrawals pages, and the player's own bet history split into
casino and sports.

    python manage.py test core.test_player_reports

Runs on MySQL with the real ``database/init.sql`` loaded, like
``core.test_affiliate_managers`` (whose schema loader this reuses). The dates
are years past the seeded snapshot, so nothing seeded lands in the ranges.
"""

import json
from datetime import date, datetime, time, timedelta
from decimal import Decimal

from django.test import TestCase

from core import wallet_adjustments
from core.auth_jwt import sign_token
from core.data_export import IST
from core.models import (
    Game, GameCategory, GameRound, GameSession, Transaction, User, UserSetting, Wallet,
)
from core.services import hash_password, start_admin_session
from core.test_affiliate_managers import setUpModule as _load_schema

DAY1 = date(2031, 1, 1)
DAY3 = DAY1 + timedelta(days=2)
DEPOSIT = Transaction.TxType.DEPOSIT
WITHDRAWAL = Transaction.TxType.WITHDRAWAL
COMPLETED = Transaction.Status.COMPLETED
PENDING = Transaction.Status.PENDING
REJECTED = Transaction.Status.REJECTED


def setUpModule():
    _load_schema()


def _player(username):
    user = User.objects.create(username=username, role=User.Role.USER,
                               full_name=username.title())
    UserSetting.objects.create(user=user)
    Wallet.objects.create(user=user)
    return user


class CashierPlayerFilterTests(TestCase):
    def setUp(self):
        admin = User.objects.create(username='zz-report-admin', role=User.Role.ADMIN,
                                    password_hash=hash_password('x' * 12))
        self.token = start_admin_session(admin)
        self.ravi = _player('zz-ravi')
        self.sita = _player('zz-sita')

    def _tx(self, user, tx_type, amount, day_offset, status=COMPLETED, **fields):
        tx = Transaction.objects.create(user=user, type=tx_type, amount=Decimal(amount),
                                        status=status, **fields)
        when = datetime.combine(DAY1 + timedelta(days=day_offset), time(12), IST)
        Transaction.objects.filter(id=tx.id).update(created_at=when, updated_at=when)
        return tx.id

    def _get(self, path):
        return self.client.get(path, HTTP_AUTHORIZATION=f'Bearer {self.token}')

    def _json(self, path):
        res = self._get(path)
        self.assertEqual(res.status_code, 200, res.content)
        return res.json()

    def _query(self, user=None):
        query = f'dateFrom={DAY1}&dateTo={DAY3}'
        return f'{query}&userId={user.id}' if user else query

    def test_deposits_for_one_player_over_the_range(self):
        ids = {
            self._tx(self.ravi, DEPOSIT, '10000', 0),
            self._tx(self.ravi, DEPOSIT, '5000', 1),
            self._tx(self.ravi, DEPOSIT, '15000', 2),
            self._tx(self.ravi, DEPOSIT, '700', 1, PENDING),
            self._tx(self.ravi, DEPOSIT, '400', 2, REJECTED),
        }
        real = wallet_adjustments.REAL_MONEY
        manual = self._tx(
            self.ravi, wallet_adjustments.CATEGORIES[real]['tx_type'], '300', 1,
            payment_method=wallet_adjustments.marker(real))
        self._tx(self.ravi, DEPOSIT, '9999', 4)            # after the range
        self._tx(self.sita, DEPOSIT, '8888', 1)            # another player

        rows = self._json(f'/api/v1/admin/deposits/pending?tab=all&{self._query(self.ravi)}')
        self.assertEqual({r['id'] for r in rows}, ids | {manual})
        self.assertEqual({r['username'] for r in rows}, {'zz-ravi'})

        counts = self._json(f'/api/v1/admin/deposits/counts?{self._query(self.ravi)}')
        self.assertEqual(counts['sums']['approved'], 30000)
        self.assertEqual(counts['payment_counts']['approved'], 3)
        self.assertEqual((counts['sums']['pending'], counts['payment_counts']['pending']),
                         (700, 1))
        self.assertEqual((counts['sums']['rejected'], counts['payment_counts']['rejected']),
                         (400, 1))
        self.assertEqual(counts['payment_counts']['total'], 5)
        # The adjustment is listed and badged, never added to a payment total.
        self.assertEqual(counts['approved'], 4)
        self.assertEqual(counts['manual'][f'{real}_addition'],
                         {'label': wallet_adjustments.KIND_LABELS[f'{real}_addition'],
                          'count': 1, 'amount': 300.0})

        # Without a player the other player's deposit is in the total.
        everyone = self._json(f'/api/v1/admin/deposits/counts?{self._query()}')
        self.assertGreaterEqual(everyone['sums']['approved'], 38888)

    def test_withdrawals_for_one_player_over_the_range(self):
        ids = {
            self._tx(self.ravi, WITHDRAWAL, '2000', 0),
            self._tx(self.ravi, WITHDRAWAL, '3000', 2),
            self._tx(self.ravi, WITHDRAWAL, '500', 1, PENDING),
        }
        self._tx(self.ravi, WITHDRAWAL, '6000', -1)        # before the range
        self._tx(self.sita, WITHDRAWAL, '777', 1)

        rows = self._json(f'/api/v1/admin/withdrawals/pending?tab=all&{self._query(self.ravi)}')
        self.assertEqual({r['id'] for r in rows}, ids)

        approved = self._json(
            f'/api/v1/admin/withdrawals/pending?tab=approved&{self._query(self.ravi)}')
        self.assertEqual(sorted(r['amount'] for r in approved), [2000, 3000])

        counts = self._json(f'/api/v1/admin/withdrawals/counts?{self._query(self.ravi)}')
        self.assertEqual((counts['sums']['approved'], counts['payment_counts']['approved']),
                         (5000, 2))
        self.assertEqual((counts['sums']['pending'], counts['payment_counts']['pending']),
                         (500, 1))
        self.assertNotIn('manual', counts)

    def test_a_player_with_nothing_in_the_range_has_zero_totals(self):
        self._tx(self.sita, DEPOSIT, '8888', 1)
        rows = self._json(f'/api/v1/admin/deposits/pending?tab=all&{self._query(self.ravi)}')
        self.assertEqual(rows, [])
        counts = self._json(f'/api/v1/admin/deposits/counts?{self._query(self.ravi)}')
        self.assertEqual(counts['sums']['total'], 0)
        self.assertEqual(counts['payment_counts']['total'], 0)

    def test_the_player_must_be_an_id(self):
        for path in ('deposits/pending?tab=all&', 'deposits/counts?',
                     'withdrawals/pending?tab=all&', 'withdrawals/counts?'):
            res = self._get(f'/api/v1/admin/{path}userId=ravi')
            self.assertEqual(res.status_code, 400, path)


class BetHistoryGameTypeTests(TestCase):
    """A player's bet history and P&L by game type. Sports is any vertical
    flagged as sports; a session whose catalog game is gone files by the uid
    it launched."""

    _serial = 0

    def setUp(self):
        self.player = _player('zz-bettor')
        self.other = _player('zz-other-bettor')
        self.token = sign_token({'sub': self.player.id, 'role': 'user'})
        casino_cat = GameCategory.objects.create(name='ZZ Slots', slug='zz-slots')
        sports_cat = GameCategory.objects.create(name='ZZ Cricket', slug='zz-cricket',
                                                 is_sports=True)
        self.slot = Game.objects.create(name='ZZ Slot', slug='zz-slot', game_uid='zz-slot',
                                        category='slots', category_ref=casino_cat)
        self.match = Game.objects.create(name='ZZ Match', slug='zz-match', game_uid='zz-match',
                                         category='zz-cricket', category_ref=sports_cat)

        self.casino = self._session(self.player, self.slot, 'zz-slot', bet='100', win='50')
        self._round(self.player, self.casino, self.slot, bet='100', win='50')
        self.sports = self._session(self.player, self.match, 'zz-match', bet='200')
        self._round(self.player, self.sports, self.match, bet='200',
                    status=GameRound.SettleStatus.PENDING)
        # Its catalog game was deleted; the uid still says sports.
        self.orphan = self._session(self.player, None, 'zz-match', bet='30', win='60')
        self._round(self.player, self.orphan, None, bet='30', win='60', uid='zz-match')
        # Someone else's bet never shows.
        other = self._session(self.other, self.match, 'zz-match', bet='999')
        self._round(self.other, other, self.match, bet='999')

    def _session(self, user, game, uid, bet, win='0'):
        BetHistoryGameTypeTests._serial += 1
        return GameSession.objects.create(
            session_uid=f'zz-report-session-{self._serial}', user=user, game=game,
            game_uid=uid, game_name=uid, member_account='zz', rounds_count=1,
            total_bet=Decimal(bet), total_win=Decimal(win),
            profit_loss=Decimal(win) - Decimal(bet),
        )

    def _round(self, user, session, game, bet, win='0', uid=None,
               status=GameRound.SettleStatus.SETTLED):
        BetHistoryGameTypeTests._serial += 1
        return GameRound.objects.create(
            user=user, game=game, session=session, game_uid=uid or game.game_uid,
            serial_number=f'zz-report-round-{self._serial}', settle_status=status,
            bet_amount=Decimal(bet), win_amount=Decimal(win),
        )

    def _get(self, path):
        return self.client.get(path, HTTP_AUTHORIZATION=f'Bearer {self.token}')

    def _history(self, query=''):
        res = self._get(f'/api/v1/games/history{query}')
        self.assertEqual(res.status_code, 200, res.content)
        body = res.json()
        self.assertEqual(body['total'], len(body['records']))
        return {r['session_uid'] for r in body['records']}

    def _pnl(self, query=''):
        res = self._get(f'/api/v1/games/pnl{query}')
        self.assertEqual(res.status_code, 200, res.content)
        body = res.json()
        return (body['total_bet'], body['total_win'], body['profit_loss'],
                body['pending_amount'], body['pending_rounds'])

    def test_history_by_game_type(self):
        everything = {self.casino.session_uid, self.sports.session_uid,
                      self.orphan.session_uid}
        self.assertEqual(self._history(), everything)
        self.assertEqual(self._history('?type=all'), everything)
        self.assertEqual(self._history('?type=casino'), {self.casino.session_uid})
        self.assertEqual(self._history('?type=Sports'),
                         {self.sports.session_uid, self.orphan.session_uid})

    def test_pnl_by_game_type(self):
        self.assertEqual(self._pnl(), (330, 110, -220, 200, 1))
        self.assertEqual(self._pnl('?type=casino'), (100, 50, -50, 0, 0))
        self.assertEqual(self._pnl('?type=sports'), (230, 60, -170, 200, 1))

    def test_an_unknown_game_type_is_refused(self):
        for path in ('history', 'pnl'):
            res = self._get(f'/api/v1/games/{path}?type=poker')
            self.assertEqual(res.status_code, 400, path)

    def test_admin_bet_history_keeps_its_game_type_filter(self):
        admin = User.objects.create(username='zz-report-admin-2', role=User.Role.ADMIN,
                                    password_hash=hash_password('x' * 12))
        res = self.client.get(
            f'/api/v1/admin/bet-history?userId={self.player.id}&gameType=sports',
            HTTP_AUTHORIZATION=f'Bearer {start_admin_session(admin)}')
        self.assertEqual(res.status_code, 200, res.content)
        self.assertEqual({r['session_uid'] for r in res.json()['records']},
                         {self.sports.session_uid, self.orphan.session_uid})
