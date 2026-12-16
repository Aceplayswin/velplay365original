"""Saved withdrawal bank accounts: save, edit, delete, and withdraw to one.

    python manage.py test core.test_bank_accounts

Runs on MySQL with the real ``database/init.sql`` loaded, like
``core.test_affiliate_managers`` (whose schema loader this reuses), so the
table's unique key and ON DELETE CASCADE are the real ones.
"""

import json
from decimal import Decimal

from django.test import TestCase

from core import bank_accounts
from core.models import PlayerBankAccount, Transaction, User, UserSetting, Wallet
from core.services import hash_password, login_user
from core.test_affiliate_managers import setUpModule as _load_schema

ACCOUNTS = '/api/v1/wallet/bank-accounts'
WITHDRAW = '/api/v1/wallet/withdraw'
PASSWORD = 'bank-test-pass-1'

HDFC = {
    'accountName': 'Asha  Rao',
    'accountNumber': '5010 0123 4567',
    'ifsc': 'hdfc0001234',
    'bankName': 'HDFC Bank',
}
SBI = {
    'accountName': 'Asha Rao',
    'accountNumber': '30123456789',
    'ifsc': 'SBIN0004321',
    'bankName': 'State Bank of India',
}


def setUpModule():
    _load_schema()


class Base(TestCase):
    def setUp(self):
        self.player, self.token = self._player('9990001101')
        self.other, self.other_token = self._player('9990001102')

    def _player(self, phone):
        user = User.objects.create(
            phone=phone, role=User.Role.USER, full_name='Asha Rao',
            password_hash=hash_password(PASSWORD),
        )
        UserSetting.objects.create(user=user)
        Wallet.objects.create(user=user, main_balance=Decimal('5000.00'))
        return user, login_user(phone, PASSWORD)['token']

    def _call(self, method, path, body=None, token=None):
        return getattr(self.client, method)(
            path,
            data=json.dumps(body) if body is not None else None,
            content_type='application/json',
            HTTP_AUTHORIZATION=f'Bearer {token or self.token}',
        )

    def _save(self, details, token=None):
        return self._call('post', ACCOUNTS, details, token)


class SaveAndListTests(Base):
    def test_saved_account_is_cleaned_and_listed_masked(self):
        res = self._save(HDFC)
        self.assertEqual(res.status_code, 201, res.content)
        saved = res.json()
        self.assertEqual(saved['accountName'], 'Asha Rao')
        self.assertEqual(saved['accountNumber'], '501001234567')
        self.assertEqual(saved['maskedAccountNumber'], '•••• 4567')
        self.assertEqual(saved['ifsc'], 'HDFC0001234')

        listed = self._call('get', ACCOUNTS).json()
        self.assertEqual([a['id'] for a in listed['accounts']], [saved['id']])
        self.assertEqual(listed['max'], bank_accounts.MAX_ACCOUNTS)

    def test_players_only_see_their_own_accounts(self):
        self._save(HDFC)
        self.assertEqual(self._call('get', ACCOUNTS, token=self.other_token).json()['accounts'], [])

    def test_invalid_details_are_refused(self):
        cases = (
            ({**HDFC, 'accountName': '  '}, 'account holder name'),
            ({**HDFC, 'accountNumber': '12AB5678'}, 'digits'),
            ({**HDFC, 'accountNumber': '12345'}, 'digits'),
            ({**HDFC, 'ifsc': 'HDFC1001234'}, 'IFSC'),
            ({**HDFC, 'ifsc': 'HDFC000123'}, 'IFSC'),
        )
        for body, message in cases:
            res = self._save(body)
            self.assertEqual(res.status_code, 400, body)
            self.assertIn(message, res.json()['error'])
        self.assertFalse(PlayerBankAccount.objects.filter(user_id=self.player.id).exists())

    def test_the_same_account_cannot_be_saved_twice(self):
        self.assertEqual(self._save(HDFC).status_code, 201)
        res = self._save({**HDFC, 'accountNumber': '501001234567', 'ifsc': 'HDFC0001234'})
        self.assertEqual(res.status_code, 400)
        self.assertEqual(res.json()['error'], bank_accounts.DUPLICATE_MESSAGE)
        # Another player may save the same account (a joint account, say).
        self.assertEqual(self._save(HDFC, self.other_token).status_code, 201)

    def test_number_of_saved_accounts_is_capped(self):
        for i in range(bank_accounts.MAX_ACCOUNTS):
            self.assertEqual(self._save({**SBI, 'accountNumber': f'3012345678{i}'}).status_code, 201)
        res = self._save(HDFC)
        self.assertEqual(res.status_code, 400)
        self.assertIn(f'up to {bank_accounts.MAX_ACCOUNTS}', res.json()['error'])


class EditAndDeleteTests(Base):
    def setUp(self):
        super().setUp()
        self.account = self._save(HDFC).json()

    def test_edit_replaces_the_details(self):
        res = self._call('patch', f'{ACCOUNTS}/{self.account["id"]}', SBI)
        self.assertEqual(res.status_code, 200, res.content)
        row = PlayerBankAccount.objects.get(id=self.account['id'])
        self.assertEqual((row.account_number, row.ifsc, row.bank_name),
                         ('30123456789', 'SBIN0004321', 'State Bank of India'))

    def test_edit_cannot_turn_one_account_into_a_copy_of_another(self):
        self._save(SBI)
        res = self._call('patch', f'{ACCOUNTS}/{self.account["id"]}', SBI)
        self.assertEqual(res.status_code, 400)
        self.assertEqual(res.json()['error'], bank_accounts.DUPLICATE_MESSAGE)

    def test_delete_removes_the_account(self):
        res = self._call('delete', f'{ACCOUNTS}/{self.account["id"]}')
        self.assertEqual(res.status_code, 200, res.content)
        self.assertEqual(res.json(), {'deleted': True, 'id': self.account['id']})
        self.assertFalse(PlayerBankAccount.objects.filter(id=self.account['id']).exists())

    def test_another_players_account_cannot_be_edited_or_deleted(self):
        path = f'{ACCOUNTS}/{self.account["id"]}'
        self.assertEqual(self._call('patch', path, SBI, self.other_token).status_code, 404)
        self.assertEqual(self._call('delete', path, token=self.other_token).status_code, 404)
        self.assertEqual(PlayerBankAccount.objects.get(id=self.account['id']).bank_name,
                         'HDFC Bank')

    def test_deleting_the_player_removes_their_accounts(self):
        self.player.delete()
        self.assertFalse(PlayerBankAccount.objects.filter(id=self.account['id']).exists())


class WithdrawToSavedAccountTests(Base):
    def setUp(self):
        super().setUp()
        self.hdfc = self._save(HDFC).json()
        self.sbi = self._save(SBI).json()

    def _withdraw(self, **body):
        return self._call('post', WITHDRAW, {
            'amount': 1000, 'paymentMethod': 'bank_transfer', **body,
        })

    def test_withdrawal_carries_the_saved_details_and_marks_the_account_used(self):
        res = self._withdraw(bankAccountId=self.hdfc['id'])
        self.assertEqual(res.status_code, 201, res.content)
        tx = Transaction.objects.get(id=res.json()['transactionId'])
        self.assertEqual(
            tx.reference_number,
            'Name: Asha Rao | A/C: 501001234567 | IFSC: HDFC0001234 | Bank: HDFC Bank',
        )
        # The account just used now heads the list, ahead of the newer one.
        listed = self._call('get', ACCOUNTS).json()['accounts']
        self.assertEqual([a['id'] for a in listed], [self.hdfc['id'], self.sbi['id']])
        self.assertIsNotNone(listed[0]['lastUsedAt'])

    def test_editing_the_account_later_leaves_the_request_unchanged(self):
        tx_id = self._withdraw(bankAccountId=self.hdfc['id']).json()['transactionId']
        before = Transaction.objects.get(id=tx_id).reference_number
        edited = {**HDFC, 'accountNumber': '999988887777'}
        self.assertEqual(
            self._call('patch', f'{ACCOUNTS}/{self.hdfc["id"]}', edited).status_code, 200
        )
        self.assertEqual(Transaction.objects.get(id=tx_id).reference_number, before)

    def test_another_players_account_cannot_be_withdrawn_to(self):
        res = self._call('post', WITHDRAW, {
            'amount': 1000, 'paymentMethod': 'bank_transfer', 'bankAccountId': self.hdfc['id'],
        }, token=self.other_token)
        self.assertEqual(res.status_code, 404)
        self.assertFalse(Transaction.objects.filter(user_id=self.other.id).exists())

    def test_a_saved_account_is_only_for_bank_transfers(self):
        res = self._call('post', WITHDRAW, {
            'amount': 1000, 'paymentMethod': 'upi', 'bankAccountId': self.hdfc['id'],
        })
        self.assertEqual(res.status_code, 400)
        self.assertFalse(Transaction.objects.filter(user_id=self.player.id).exists())

    def test_typed_details_still_work(self):
        res = self._withdraw(destination={
            'accountName': 'Asha Rao', 'accountNumber': '11112222',
            'ifsc': 'ICIC0000001', 'bankName': 'ICICI Bank',
        })
        self.assertEqual(res.status_code, 201, res.content)
