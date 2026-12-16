"""The Super Admin data console: every table readable and writable over the
signed webhook, nothing secret ever read back, and no panel sign-on.

    python manage.py test core.test_super_admin_data

On MySQL (the product's real database) the schema comes from
``database/init.sql``, exactly as ``core.test_affiliate_managers`` loads it, so
the tests run on the production columns, enums and foreign keys. On any other
backend the test runner creates the tables from the models.
"""

import json
import os
import secrets
import time
from decimal import Decimal
from types import SimpleNamespace
from unittest.mock import patch

from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric import rsa
from django.conf import settings
from django.db import DatabaseError, connection
from django.test import RequestFactory, TestCase

from core import super_admin_data as data
from core import webhook_views
from core.auth_jwt import sign_token
from core.middleware import JWTAuthenticationMiddleware
from core.models import (Affiliate, AffiliateManager, AffiliateManagerAssignment,
                         AffiliatePayout, Agent, AgentTransfer, Game, GameCategory,
                         GameProvider, PlatformSetting, SuperAdminWebhookNonce,
                         Transaction, User, UserSetting, Wallet, WithdrawalStage)
from core.services import _check_password, hash_password
from services.signing import build_signing_string, sign_message

ER_EMPTY_QUERY = 1065
BASE = '/api/v1/webhooks/super-admin'
KEY_ID = 'sak_console_test'
RESOLVED = SimpleNamespace(product_id=7, name='Test Product', status='active', db_alias='')


def _key_pair():
    key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    private_pem = key.private_bytes(
        serialization.Encoding.PEM, serialization.PrivateFormat.PKCS8,
        serialization.NoEncryption()).decode()
    public_pem = key.public_key().public_bytes(
        serialization.Encoding.PEM, serialization.PublicFormat.SubjectPublicKeyInfo).decode()
    return private_pem, public_pem


PRIVATE_PEM, PUBLIC_PEM = _key_pair()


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


class Base(TestCase):
    def setUp(self):
        webhook_views._nonce_store = None
        self.player = User.objects.create(username='sa-test-player', phone='9990001111',
                                          full_name='Ravi Player', role='user')
        self.wallet = Wallet.objects.create(user=self.player, main_balance=Decimal('1000.00'),
                                            locked_balance=Decimal('200.00'))
        UserSetting.objects.create(user=self.player, referral_code='SATEST1')
        self.staff = User.objects.create(username='sa-owner@example.com', role='admin',
                                         password_hash=hash_password('x' * 12))
        self.deposit = Transaction.objects.create(user=self.player, type='deposit',
                                                  amount=Decimal('500.00'), status='pending')
        self.withdrawal = Transaction.objects.create(user=self.player, type='withdrawal',
                                                     amount=Decimal('200.00'), status='pending')
        WithdrawalStage.objects.create(transaction=self.withdrawal, stage='final_approval')
        self.root_agent = Agent.objects.create(code='SAT1', username='sa-root', name='Root',
                                               level='admin', depth=1, balance=Decimal('5000'),
                                               status='active')
        self.root_agent.tree_path = f'/{self.root_agent.id}/'
        self.root_agent.save()
        self.application = Agent.objects.create(code='SAT2', username='sa-applicant',
                                                name='Applicant', status='pending',
                                                parent=self.root_agent)
        self.affiliate = Affiliate.objects.create(code='SATAFF1', name='Mine Media',
                                                  status='approved')
        self.pending_affiliate = Affiliate.objects.create(code='SATAFF2', name='New Media',
                                                          status='pending')
        self.manager = AffiliateManager.objects.create(login_id='sa-test-mgr', name='Ravi M',
                                                       password_hash=hash_password('y' * 12),
                                                       active_session_id='live-session')
        AffiliateManagerAssignment.objects.create(manager=self.manager,
                                                  affiliate_id=self.affiliate.id)
        self.provider = GameProvider.objects.create(name='SA Test Co', slug='sa-test-provider')
        self.cat_a = GameCategory.objects.create(name='SA Slots', slug='sa-test-slots')
        self.cat_b = GameCategory.objects.create(name='SA Live', slug='sa-test-live')
        self.game = Game.objects.create(provider=self.provider, name='SA Lucky 7',
                                        slug='sa-test-game', category_ref=self.cat_a,
                                        category='sa-test-slots')
        self.payout = AffiliatePayout.objects.create(affiliate=self.affiliate,
                                                     amount=Decimal('100'), status='requested')
        self.setting = PlatformSetting.objects.create(setting_key='SA_TEST_SETTING',
                                                      setting_value={'on': True})


class RegistryTests(Base):
    def test_every_table_except_security_plumbing(self):
        keys = set(data.registry())
        for table in ('users', 'wallets', 'transactions', 'game_rounds', 'agents', 'affiliates',
                      'affiliate_managers', 'affiliate_manager_assignments', 'staff_groups',
                      'payment_methods', 'notifications'):
            self.assertIn(table, keys)
        for table in ('affiliate_login_challenges', 'super_admin_webhook_nonces',
                      'admin_audit_logs', 'affiliate_audit_logs', 'agent_audit_logs',
                      'game_callback_logs', 'login_history'):
            self.assertNotIn(table, keys)

    def test_secrets_are_write_only(self):
        users = data.get_dataset('users')
        self.assertNotIn('password_hash', users.plain)
        self.assertNotIn('active_session_id', users.by_name)
        self.assertEqual(users.by_name['password'].kind, 'password')
        self.assertEqual(data.get_dataset('game_providers').by_name['aes_secret_key'].kind, 'secret')
        self.assertEqual(data.get_dataset('agents').by_name['must_change_password'].kind, 'plain')

    def test_counts_match_the_tables(self):
        listing = {d['key']: d for d in data.dataset_list()}
        self.assertEqual(listing['users']['count'], User.objects.count())
        self.assertEqual(listing['transactions']['count'], Transaction.objects.count())
        self.assertNotIn('agent_audit_logs', listing)


class ReadTests(Base):
    def test_filter_sort_and_labels(self):
        page = data.list_rows('transactions', {'filter_user_id': str(self.player.id),
                                               'sort': 'amount', 'dir': 'asc'})
        self.assertEqual([r['amount'] for r in page['rows']], ['200.00', '500.00'])
        self.assertEqual(page['ref_labels']['user_id'][str(self.player.id)], 'sa-test-player')
        with self.assertRaises(data.DataError):
            data.list_rows('users', {'filter_password_hash': 'x'})

    def test_record_has_related_rows_and_actions(self):
        rec = data.get_record('users', self.player.id)
        self.assertNotIn('password_hash', rec['record'])
        self.assertEqual(rec['secrets'], {'password': False})
        related = {(r['dataset'], r['field']): r['count'] for r in rec['related']}
        self.assertEqual(related[('transactions', 'user_id')], 2)
        self.assertEqual({a['key'] for a in rec['actions']}, {'adjust_balance', 'sign_out'})
        dep = data.get_record('transactions', self.deposit.id)
        self.assertEqual({a['key'] for a in dep['actions']}, {'confirm_deposit', 'reject_deposit'})


class WriteTests(Base):
    def test_every_bad_value_is_reported(self):
        with self.assertRaises(data.DataError) as ctx:
            data.update_record('users', self.player.id, {
                'account_status': 'bogus', 'role': None, 'id': 5, 'country_code': 'TOOLONG'})
        self.assertEqual(set(ctx.exception.fields), {'account_status', 'role', 'id', 'country_code'})

    def test_reference_must_exist(self):
        with self.assertRaises(data.DataError) as ctx:
            data.update_record('wallets', self.wallet.id, {'user_id': 999999999})
        self.assertIn('user_id', ctx.exception.fields)

    def test_decimal_json_and_unique(self):
        rec = data.update_record('wallets', self.wallet.id, {'main_balance': '1234.56'})
        self.assertEqual(rec['record']['main_balance'], '1234.56')
        rec = data.update_record('platform_settings', self.setting.id,
                                 {'setting_value': {'on': False}})
        self.assertEqual(rec['record']['setting_value'], {'on': False})
        with self.assertRaises(data.DataError) as ctx:
            data.update_record('users', self.player.id, {'username': 'sa-owner@example.com'})
        self.assertEqual(ctx.exception.status, 409)

    def test_password_hashed_and_sessions_ended(self):
        data.update_record('affiliate_managers', self.manager.id, {'password': 'new-secret-1'})
        self.manager.refresh_from_db()
        self.assertTrue(_check_password('new-secret-1', self.manager.password_hash))
        self.assertNotEqual(self.manager.active_session_id, 'live-session')

    def test_invariants_follow_raw_edits(self):
        data.update_record('agents', self.root_agent.id, {'status': 'suspended'})
        self.root_agent.refresh_from_db()
        self.assertFalse(self.root_agent.is_active)
        data.update_record('games', self.game.id, {'category_ref_id': self.cat_b.id})
        self.game.refresh_from_db()
        self.assertEqual(self.game.category, 'sa-test-live')

    def test_agent_tree_and_loops(self):
        child = data.create_record('agents', {'code': 'SAT3', 'name': 'Child',
                                              'parent_id': self.root_agent.id})
        agent = Agent.objects.get(pk=child['id'])
        self.assertEqual(agent.tree_path, f'/{self.root_agent.id}/{agent.id}/')
        with self.assertRaises(data.DataError):
            data.update_record('agents', self.root_agent.id, {'parent_id': agent.id})

    def test_new_player_gets_wallet_and_settings(self):
        rec = data.create_record('users', {'phone': '9990002222', 'role': 'user',
                                           'full_name': 'New One'})
        self.assertTrue(Wallet.objects.filter(user_id=rec['id']).exists())
        self.assertTrue(UserSetting.objects.filter(user_id=rec['id']).exists())

    def test_file_audit_trails_are_not_database_datasets(self):
        with self.assertRaises(data.DataError) as ctx:
            data.update_record('agent_audit_logs', 1, {'action': 'x'})
        self.assertEqual(ctx.exception.status, 404)


class ActionTests(Base):
    def test_adjust_balance_writes_the_ledger(self):
        data.run_action('users', self.player.id, 'adjust_balance',
                        {'wallet': 'real_money', 'amount': '250.50'})
        self.wallet.refresh_from_db()
        self.assertEqual(self.wallet.main_balance, Decimal('1250.50'))
        self.assertTrue(Transaction.objects.filter(
            user=self.player, type='adjustment', amount=Decimal('250.50'),
            payment_method='manual_real_money').exists())

    def test_adjust_balance_needs_a_wallet(self):
        with self.assertRaises(data.DataError) as ctx:
            data.run_action('users', self.player.id, 'adjust_balance', {'amount': '10'})
        self.assertEqual(ctx.exception.status, 400)
        self.assertIn('wallet', ctx.exception.fields)
        self.wallet.refresh_from_db()
        self.assertEqual(self.wallet.main_balance, Decimal('1000.00'))

    def test_adjust_balance_can_move_bonus_money(self):
        data.run_action('users', self.player.id, 'adjust_balance',
                        {'wallet': 'bonus_money', 'amount': '40'})
        self.wallet.refresh_from_db()
        self.assertEqual(self.wallet.main_balance, Decimal('1000.00'))
        self.assertEqual(self.wallet.bonus_balance, Decimal('40.00'))
        self.assertTrue(Transaction.objects.filter(
            user=self.player, type='bonus_credit', amount=Decimal('40'),
            payment_method='manual_bonus_money').exists())

    def test_deposit_then_withdrawal(self):
        data.run_action('transactions', self.deposit.id, 'confirm_deposit', {})
        data.run_action('transactions', self.withdrawal.id, 'approve_withdrawal', {})
        self.wallet.refresh_from_db()
        self.assertEqual(self.wallet.main_balance, Decimal('1300.00'))
        self.assertEqual(self.wallet.locked_balance, Decimal('0.00'))
        with self.assertRaises(data.DataError) as ctx:
            data.run_action('transactions', self.deposit.id, 'confirm_deposit', {})
        self.assertEqual(ctx.exception.status, 409)

    def test_agent_application_and_credit(self):
        data.run_action('agents', self.application.id, 'approve_application', {'level': 'master'})
        self.application.refresh_from_db()
        self.assertEqual(self.application.status, 'active')
        actor = User.objects.get(username=data.PLATFORM_USERNAME)
        self.assertEqual(self.application.approved_by, actor.id)
        self.assertIsNone(actor.password_hash)
        self.assertEqual(actor.account_status, 'inactive')
        data.run_action('agents', self.root_agent.id, 'adjust_credit', {'amount': '-500'})
        self.assertTrue(AgentTransfer.objects.filter(agent_id=self.root_agent.id).exists())

    def test_payout_lifecycle(self):
        data.run_action('affiliate_payouts', self.payout.id, 'approve_payout', {})
        data.run_action('affiliate_payouts', self.payout.id, 'mark_paid', {'reference': 'UTR1'})
        self.payout.refresh_from_db()
        self.assertEqual(self.payout.status, 'paid')


@patch.dict(os.environ, {'SUPER_ADMIN_WEBHOOK_KEY_ID': KEY_ID,
                         'SUPER_ADMIN_WEBHOOK_PUBLIC_KEY': PUBLIC_PEM})
@patch('core.webhook_views.resolve_tenant', lambda: RESOLVED)
class SignedWebhookTests(Base):
    def _send(self, method, path, body=None, *, nonce=None, timestamp=None):
        raw = json.dumps(body).encode() if body is not None else b''
        nonce = nonce or secrets.token_hex(16)
        timestamp = timestamp or str(int(time.time()))
        signature = sign_message(private_pem=PRIVATE_PEM, message=build_signing_string(
            method=method, path=path, key_id=KEY_ID, timestamp=timestamp, nonce=nonce,
            body=raw))
        headers = {'HTTP_X_SA_KEY_ID': KEY_ID, 'HTTP_X_SA_TIMESTAMP': timestamp,
                   'HTTP_X_SA_NONCE': nonce, 'HTTP_X_SA_SIGNATURE': signature}
        if method == 'GET':
            return self.client.get(path, **headers)
        # data='' rather than None: the test client would send None as b'None'.
        return getattr(self.client, method.lower())(
            path, data=raw or '', content_type='application/json', **headers)

    def test_reads(self):
        r = self._send('GET', f'{BASE}/data/summary')
        self.assertEqual(r.status_code, 200, r.content)
        self.assertTrue(r.json()['writable'])
        r = self._send('GET', f'{BASE}/data/users/{self.player.id}')
        self.assertEqual(r.json()['record']['full_name'], 'Ravi Player')

    def test_writes_and_replay(self):
        path = f'{BASE}/data/users/{self.player.id}'
        nonce, ts = secrets.token_hex(16), str(int(time.time()))
        body = {'changes': {'full_name': 'Renamed'}}
        self.assertEqual(self._send('PATCH', path, body, nonce=nonce, timestamp=ts).status_code, 200)
        self.assertEqual(self._send('PATCH', path, body, nonce=nonce, timestamp=ts).status_code, 409)
        self.assertEqual(SuperAdminWebhookNonce.objects.count(), 1)
        r = self._send('PATCH', path, {'changes': {'account_status': 'nope'}})
        self.assertEqual(r.status_code, 400)
        self.assertIn('account_status', r.json()['fields'])
        r = self._send('POST', f'{BASE}/data/faqs', {'values': {'question': 'Q?', 'answer': 'A.'}})
        self.assertEqual(r.status_code, 200, r.content)
        r = self._send('DELETE', f'{BASE}/data/faqs/{r.json()["id"]}')
        self.assertTrue(r.json()['deleted'])
        r = self._send('POST', f'{BASE}/data/wallets/{self.wallet.id}/actions/adjust_balance',
                       {'values': {'wallet': 'real_money', 'amount': '10'}})
        self.assertTrue(r.json()['ok'])

    def test_tampered_body_is_refused(self):
        path = f'{BASE}/data/users/{self.player.id}'
        nonce, ts = secrets.token_hex(16), str(int(time.time()))
        signed = json.dumps({'changes': {'full_name': 'A'}}).encode()
        signature = sign_message(private_pem=PRIVATE_PEM, message=build_signing_string(
            method='PATCH', path=path, key_id=KEY_ID, timestamp=ts, nonce=nonce, body=signed))
        r = self.client.patch(path, data=json.dumps({'changes': {'full_name': 'B'}}),
                              content_type='application/json', HTTP_X_SA_KEY_ID=KEY_ID,
                              HTTP_X_SA_TIMESTAMP=ts, HTTP_X_SA_NONCE=nonce,
                              HTTP_X_SA_SIGNATURE=signature)
        self.assertEqual(r.status_code, 401)
        self.player.refresh_from_db()
        self.assertEqual(self.player.full_name, 'Ravi Player')


class NoPanelSignOnTests(TestCase):
    def test_impersonation_tokens_are_refused(self):
        def auth_for(claims):
            request = RequestFactory().get('/', HTTP_AUTHORIZATION=f'Bearer {sign_token(claims)}')
            JWTAuthenticationMiddleware(lambda req: None)(request)
            return request.auth

        self.assertIsNone(auth_for({'sub': 1, 'role': 'agent', 'imp': 'super_admin'}))
        self.assertIsNotNone(auth_for({'sub': 1, 'role': 'agent'}))
