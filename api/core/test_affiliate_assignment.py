"""Staff assignment of players to affiliates, and how commission follows it.

    python manage.py test core.test_affiliate_assignment

Runs on MySQL with the real ``database/init.sql`` loaded, like
``core.test_affiliate_managers`` (whose schema loader this reuses). Engine
tests use a day in 2030 so the seeded snapshot has no activity on it.
"""

import json
from datetime import date, datetime, timedelta
from decimal import Decimal

from django.test import TestCase
from django.utils import timezone

from core import affiliate_commission
from core.affiliate_models import (Affiliate, AffiliateCommissionLedger,
                                   AffiliatePlayerAssignment, AffiliateReferral,
                                   Notification)
from core.affiliate_services import (attribute_signup, get_program_settings,
                                     record_deposit, save_program_settings)
from core.backoffice_models import StaffGroup, StaffGroupPermission
from core.models import GameRound, Transaction, User, UserSetting
from core.services import hash_password, start_admin_session
from core.test_affiliate_managers import setUpModule as _load_schema

API = '/api/v1/admin/affiliates/player-assignments'
DAY = date(2030, 1, 15)


def setUpModule():
    _load_schema()


def at(day: date, hour: int, minute: int = 0):
    return timezone.make_aware(datetime(day.year, day.month, day.day, hour, minute),
                               timezone.get_current_timezone())


class Base(TestCase):
    def setUp(self):
        self.admin = User.objects.create(
            username='assign-owner', role=User.Role.ADMIN,
            password_hash=hash_password('x' * 12),
        )
        self.token = start_admin_session(self.admin)
        self.alpha = self._affiliate('ZZALPHA', 'Alpha Media', Decimal('10'))
        self.beta = self._affiliate('ZZBETA', 'Beta Media', Decimal('20'))
        # Commission straight from the first deposit, every day settled on its own.
        save_program_settings({
            'default_min_deposit': 0, 'default_min_redeposits': 0,
            'default_qualification_period_days': 0, 'cpa_min_deposit': 0,
            'negative_ngr_carry_forward': False,
        })

    def _affiliate(self, code, name, rate, **fields):
        fields.setdefault('status', Affiliate.Status.APPROVED)
        return Affiliate.objects.create(code=code, name=name, commission_rate=rate,
                                        email=f'{code.lower()}@example.com', **fields)

    def _player(self, username, affiliate=None, **settings):
        user = User.objects.create(username=username, role=User.Role.USER,
                                   full_name=username.title())
        UserSetting.objects.create(user=user, affiliate_id=affiliate.id if affiliate else None,
                                   **settings)
        referral = None
        if affiliate:
            referral = AffiliateReferral.objects.create(
                affiliate=affiliate, user=user, attributed_at=at(DAY - timedelta(days=10), 9))
        return user, referral

    def _play(self, user, stake, when, win=0):
        """A settled round: the house keeps ``stake - win`` (GGR)."""
        self._rounds = getattr(self, '_rounds', 0) + 1
        row = GameRound.objects.create(
            user=user, game_uid='zz-assign', serial_number=f'zz-assign-{user.id}-{self._rounds}',
            bet_amount=Decimal(stake), win_amount=Decimal(win),
            settle_status=GameRound.SettleStatus.SETTLED, settled_at=when)
        GameRound.objects.filter(id=row.id).update(created_at=when)
        return row

    def _deposit(self, user, amount, when):
        tx = Transaction.objects.create(user=user, type=Transaction.TxType.DEPOSIT,
                                        amount=Decimal(amount),
                                        status=Transaction.Status.COMPLETED)
        Transaction.objects.filter(id=tx.id).update(created_at=when, updated_at=when)
        return tx

    def _call(self, method, path, body=None, token=None):
        return getattr(self.client, method)(
            path,
            data=json.dumps(body) if body is not None else None,
            content_type='application/json',
            HTTP_AUTHORIZATION=f'Bearer {token or self.token}',
        )

    def _assign(self, user, affiliate, reason='Moved at the partner\'s request', when=None):
        res = self._call('post', f'{API}/players/{user.id}', {
            'affiliateId': affiliate.id if affiliate else None, 'reason': reason,
        })
        self.assertEqual(res.status_code, 200, res.content)
        if when:
            # The change happened "at" a chosen moment of the test day.
            AffiliatePlayerAssignment.objects.filter(id=res.json()['assignment']['id']).update(
                assigned_at=when)
        return res.json()


class AssignmentTests(Base):
    def test_assign_a_player_without_affiliate(self):
        player, _ = self._player('zz-assign-none')
        first = self._deposit(player, 700, at(DAY, 8))

        body = self._assign(player, self.beta)

        referral = AffiliateReferral.objects.get(user_id=player.id)
        self.assertEqual(referral.affiliate_id, self.beta.id)
        # The real first deposit is copied in: the next one is not a "first".
        self.assertEqual(referral.first_deposit_tx_id, first.id)
        self.assertEqual(referral.deposit_count, 0)
        self.assertEqual(UserSetting.objects.get(user=player).affiliate_id, self.beta.id)
        self.beta.refresh_from_db()
        self.assertEqual(self.beta.total_referrals, 1)

        row = AffiliatePlayerAssignment.objects.get(user_id=player.id)
        self.assertIsNone(row.from_affiliate_id)
        self.assertEqual(row.to_affiliate_id, self.beta.id)
        self.assertEqual(row.assigned_by, self.admin.id)
        self.assertEqual(row.assigned_by_label, 'assign-owner')
        self.assertEqual(body['assignment']['action'], 'assigned')
        self.assertEqual(body['player']['affiliate']['code'], 'ZZBETA')
        self.assertEqual(body['attribution']['source'], 'admin')

    def test_change_moves_the_referral_and_keeps_the_history(self):
        player, referral = self._player('zz-assign-change', self.alpha)
        AffiliateReferral.objects.filter(id=referral.id).update(
            lifetime_commission=Decimal('55'), lifetime_ngr=Decimal('550'))
        Affiliate.objects.filter(id=self.alpha.id).update(total_referrals=1)

        body = self._assign(player, self.beta, reason='Wrong link used at signup')

        self.assertEqual(body['assignment']['action'], 'changed')
        referral.refresh_from_db()
        self.assertEqual(referral.affiliate_id, self.beta.id)
        # The old affiliate's earnings from the player do not follow them.
        self.assertEqual(referral.lifetime_commission, 0)
        row = AffiliatePlayerAssignment.objects.get(user_id=player.id)
        self.assertEqual(row.referral_id, referral.id)
        self.assertEqual((row.from_affiliate_id, row.to_affiliate_id),
                         (self.alpha.id, self.beta.id))
        self.assertEqual(row.snapshot['lifetime_commission'], '55.00')
        self.assertEqual(row.reason, 'Wrong link used at signup')
        self.alpha.refresh_from_db()
        self.assertEqual(self.alpha.total_referrals, 0)
        self.assertTrue(Notification.objects.filter(affiliate_id=self.alpha.id,
                                                    title='Player moved').exists())
        self.assertTrue(Notification.objects.filter(affiliate_id=self.beta.id,
                                                    title='Player assigned').exists())

        detail = self._call('get', f'{API}/players/{player.id}').json()
        self.assertEqual([h['action'] for h in detail['history']], ['changed'])
        self.assertEqual(detail['history'][0]['from_affiliate']['name'], 'Alpha Media')

    def test_remove_deletes_the_referral_and_tracking_cannot_reattach(self):
        player, _ = self._player('zz-assign-remove', self.alpha)

        body = self._assign(player, None, reason='Fraudulent attribution')

        self.assertEqual(body['assignment']['action'], 'removed')
        self.assertFalse(AffiliateReferral.objects.filter(user_id=player.id).exists())
        self.assertIsNone(UserSetting.objects.get(user=player).affiliate_id)
        # A ?ref= still in the player's browser must not undo the decision.
        self.assertFalse(attribute_signup(player.id, 'ZZALPHA'))
        self.assertFalse(AffiliateReferral.objects.filter(user_id=player.id).exists())

    def test_refused_changes(self):
        player, _ = self._player('zz-assign-refuse', self.alpha)
        agent_player, _ = self._player('zz-assign-agent', agent_id=424242)
        pending = self._affiliate('ZZPEND', 'Pending Media', Decimal('5'),
                                  status=Affiliate.Status.PENDING)
        url = f'{API}/players/{player.id}'
        cases = [
            (url, {'affiliateId': self.alpha.id, 'reason': 'again'}, 400, 'already assigned'),
            (url, {'affiliateId': pending.id, 'reason': 'try it'}, 400, 'approved, active'),
            (url, {'affiliateId': self.beta.id, 'reason': ''}, 400, 'reason'),
            (url, {'reason': 'no id'}, 400, 'affiliateId is required'),
            (url, {'affiliateId': 99999999, 'reason': 'ghost'}, 404, 'not found'),
            (f'{API}/players/{agent_player.id}', {'affiliateId': self.beta.id, 'reason': 'x' * 5},
             400, 'agent'),
            (f'{API}/players/{self.admin.id}', {'affiliateId': self.beta.id, 'reason': 'staff'},
             404, 'Player not found'),
        ]
        for path, body, status, message in cases:
            with self.subTest(body=body):
                res = self._call('post', path, body)
                self.assertEqual(res.status_code, status, res.content)
                self.assertIn(message.lower(), res.json()['error'].lower())
        self.assertEqual(AffiliateReferral.objects.get(user_id=player.id).affiliate_id,
                         self.alpha.id)
        self.assertFalse(AffiliatePlayerAssignment.objects.filter(
            user_id__in=[player.id, agent_player.id]).exists())

        lonely, _ = self._player('zz-assign-lonely')
        res = self._call('post', f'{API}/players/{lonely.id}',
                         {'affiliateId': None, 'reason': 'nothing'})
        self.assertEqual(res.status_code, 400)
        self.assertIn('no affiliate to remove', res.json()['error'])

    def test_search_by_user_id_or_username(self):
        player, _ = self._player('zz-assign-findme', self.alpha)
        self._player('zz-assign-findme-too')

        by_id = self._call('get', f'{API}/search?q={player.id}').json()['records']
        self.assertEqual(by_id[0]['id'], player.id)
        self.assertEqual(by_id[0]['affiliate']['code'], 'ZZALPHA')

        by_name = self._call('get', f'{API}/search?q=zz-assign-findme').json()['records']
        self.assertEqual([r['username'] for r in by_name][0], 'zz-assign-findme')
        self.assertEqual(len(by_name), 2)
        self.assertEqual(self._call('get', f'{API}/search?q=').json()['records'], [])

    def test_history_log_filters_by_affiliate(self):
        one, _ = self._player('zz-assign-log-1', self.alpha)
        two, _ = self._player('zz-assign-log-2')
        self._assign(one, self.beta)
        self._assign(two, self.alpha)

        log = self._call('get', f'{API}?affiliateId={self.beta.id}').json()
        self.assertEqual(log['total'], 1)
        self.assertEqual(log['records'][0]['user_id'], one.id)
        everything = self._call('get', f'{API}?q=zz-assign-log').json()
        self.assertEqual({r['user_id'] for r in everything['records']}, {one.id, two.id})

    def test_role_grants_are_enforced_by_the_api(self):
        player, _ = self._player('zz-assign-grant', self.alpha)
        group = StaffGroup.objects.create(name='Assignment desk')
        staff = User.objects.create(username='assign-desk', role=User.Role.ADMIN,
                                    staff_group_id=group.id)
        token = start_admin_session(staff)
        detail = f'{API}/players/{player.id}'
        change = {'affiliateId': self.beta.id, 'reason': 'by the desk'}

        self.assertEqual(self._call('get', detail, token=token).status_code, 403)
        StaffGroupPermission.objects.create(group_id=group.id,
                                            module='affiliate_player_assignment',
                                            permission='view')
        self.assertEqual(self._call('get', detail, token=token).status_code, 200)
        self.assertEqual(self._call('post', detail, change, token=token).status_code, 403)
        StaffGroupPermission.objects.create(group_id=group.id,
                                            module='affiliate_player_assignment',
                                            permission='edit')
        self.assertEqual(self._call('post', detail, change, token=token).status_code, 200)
        self.assertEqual(AffiliatePlayerAssignment.objects.get(user_id=player.id)
                         .assigned_by_label, 'assign-desk')


class CommissionSplitTests(Base):
    """Commission follows the player at the moment of the change."""

    def _run(self, day=DAY):
        affiliate_commission.run_for_day(day, get_program_settings())

    def _revshare(self, affiliate, referral, day=DAY):
        return [
            e.amount for e in AffiliateCommissionLedger.objects.filter(
                affiliate=affiliate, referral_id=referral.id, period_start=day,
                entry_type=AffiliateCommissionLedger.EntryType.REVENUE_SHARE)
        ]

    def test_the_day_of_a_change_is_split_at_the_change(self):
        player, referral = self._player('zz-split-day', self.alpha)
        self._play(player, 1000, at(DAY, 10))
        self._play(player, 400, at(DAY, 15))
        self._assign(player, self.beta, when=at(DAY, 12))

        self._run()

        self.assertEqual(self._revshare(self.alpha, referral), [Decimal('100.00')])  # 10% of 1000
        self.assertEqual(self._revshare(self.beta, referral), [Decimal('80.00')])    # 20% of 400
        referral.refresh_from_db()
        # The row is Beta's now; Alpha's share is not added to it.
        self.assertEqual(referral.lifetime_commission, Decimal('80.00'))

    def test_a_change_after_the_day_leaves_the_whole_day_with_the_old_affiliate(self):
        # The nightly run settles yesterday after midnight. A change made in
        # between must not take yesterday away from the old affiliate.
        player, referral = self._player('zz-split-cron', self.alpha)
        self._play(player, 1000, at(DAY, 10))
        self._play(player, 400, at(DAY, 15))
        self._assign(player, self.beta, when=at(DAY + timedelta(days=1), 0, 30))

        self._run()

        self.assertEqual(self._revshare(self.alpha, referral), [Decimal('140.00')])
        self.assertEqual(self._revshare(self.beta, referral), [])

    def test_rerunning_an_earlier_day_never_pays_the_new_affiliate(self):
        player, referral = self._player('zz-split-rerun', self.alpha)
        earlier = DAY - timedelta(days=1)
        self._play(player, 500, at(earlier, 13))
        self._assign(player, self.beta, when=at(DAY, 12))

        self._run(earlier)
        self._run(earlier)

        self.assertEqual(self._revshare(self.alpha, referral, earlier), [Decimal('50.00')])
        self.assertEqual(self._revshare(self.beta, referral, earlier), [])

    def test_a_removal_still_settles_the_old_affiliates_hours(self):
        player, referral = self._player('zz-split-remove', self.alpha)
        self._play(player, 1000, at(DAY, 10))
        self._play(player, 400, at(DAY, 15))
        self._assign(player, None, when=at(DAY, 12))

        self._run()

        self.assertEqual(self._revshare(self.alpha, referral), [Decimal('100.00')])
        self.assertFalse(AffiliateCommissionLedger.objects.filter(
            referral_id=referral.id).exclude(affiliate=self.alpha).exists())

    def test_cpa_stays_with_whoever_held_the_first_deposit(self):
        cpa = self._affiliate('ZZCPA', 'Bounty Media', Decimal('0'),
                              commission_type=Affiliate.CommissionType.CPA,
                              cpa_amount=Decimal('300'))
        # Deposited first under Alpha, then moved to a CPA affiliate that day.
        moved, moved_ref = self._player('zz-cpa-moved', self.alpha)
        AffiliateReferral.objects.filter(id=moved_ref.id).update(
            first_deposit_at=at(DAY, 10), first_deposit_amount=Decimal('1000'))
        self._assign(moved, cpa, when=at(DAY, 12))
        # Had no affiliate and no deposit, then was assigned: their first
        # deposit is the CPA affiliate's acquisition.
        fresh, _ = self._player('zz-cpa-fresh')
        self._assign(fresh, cpa)

        self._run()
        tx = self._deposit(fresh, 1000, timezone.now())
        record_deposit(fresh.id, Decimal('1000'), tx.id)

        bounties = AffiliateCommissionLedger.objects.filter(
            affiliate=cpa, entry_type=AffiliateCommissionLedger.EntryType.CPA)
        fresh_ref = AffiliateReferral.objects.get(user_id=fresh.id)
        self.assertEqual(list(bounties.values_list('referral_id', 'amount')),
                         [(fresh_ref.id, Decimal('300.00'))])

    def test_no_cpa_for_a_player_who_deposited_before_being_assigned(self):
        cpa = self._affiliate('ZZCPA2', 'Bounty Two', Decimal('0'),
                              commission_type=Affiliate.CommissionType.CPA,
                              cpa_amount=Decimal('300'))
        player, _ = self._player('zz-cpa-late')
        self._deposit(player, 900, at(DAY - timedelta(days=3), 11))
        self._assign(player, cpa)

        tx = self._deposit(player, 1000, timezone.now())
        record_deposit(player.id, Decimal('1000'), tx.id)

        self.assertFalse(AffiliateCommissionLedger.objects.filter(
            affiliate=cpa, entry_type=AffiliateCommissionLedger.EntryType.CPA).exists())
