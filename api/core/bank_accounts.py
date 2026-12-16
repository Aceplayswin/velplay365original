"""Bank accounts a player saves for withdrawals.

The withdraw page used to make the player type their account holder name,
account number, IFSC and bank name on every request. Now they save an account
once, then pick it (or edit it, or add another) when they withdraw:

    GET    /api/v1/wallet/bank-accounts          list the player's accounts
    POST   /api/v1/wallet/bank-accounts          save a new one
    PATCH  /api/v1/wallet/bank-accounts/<id>     edit one
    DELETE /api/v1/wallet/bank-accounts/<id>     remove one

``POST /api/v1/wallet/withdraw`` takes ``bankAccountId`` in place of the typed
``destination``; ``services.create_withdrawal`` reads the details from here.
Typed details still work, for the themes that do not use saved accounts.

The table comes from ``python manage.py ensure_player_bank_accounts``.
"""

import re

from django.db import IntegrityError
from django.db.models import F
from django.utils import timezone

from core.models import PlayerBankAccount
from core.services import _require_player

# Enough for a player with a couple of banks and a joint account, without the
# withdraw page turning into a long list.
MAX_ACCOUNTS = 5

# RBI format: four letters for the bank, a zero, then six for the branch.
_IFSC_RE = re.compile(r'[A-Z]{4}0[A-Z0-9]{6}')
_ACCOUNT_NUMBER_RE = re.compile(r'[0-9]{6,20}')

_FIELD_LABELS = (
    ('accountName', 'account holder name'),
    ('accountNumber', 'account number'),
    ('ifsc', 'IFSC code'),
    ('bankName', 'bank name'),
)

DUPLICATE_MESSAGE = 'You have already saved this bank account.'


class BankAccountNotFound(ValueError):
    """The account does not exist, or belongs to another player."""

    def __init__(self):
        super().__init__('Bank account not found.')


def _clean(payload: dict) -> dict:
    """Validate the four fields and return them ready to store."""
    payload = payload or {}
    raw = {key: str(payload.get(key) or '') for key, _ in _FIELD_LABELS}
    missing = [label for key, label in _FIELD_LABELS if not raw[key].strip()]
    if missing:
        raise ValueError(f'Please provide your {", ".join(missing)}.')

    # Collapse runs of spaces in names; account numbers and IFSC codes are
    # often pasted with spaces in them.
    name = ' '.join(raw['accountName'].split())
    bank = ' '.join(raw['bankName'].split())
    number = ''.join(raw['accountNumber'].split())
    ifsc = ''.join(raw['ifsc'].split()).upper()

    if not _ACCOUNT_NUMBER_RE.fullmatch(number):
        raise ValueError('Account number must be 6 to 20 digits, with no letters or symbols.')
    if not _IFSC_RE.fullmatch(ifsc):
        raise ValueError('Enter a valid 11-character IFSC code (for example HDFC0001234).')
    if len(name) > 100:
        raise ValueError('Account holder name must be 100 characters or fewer.')
    if len(bank) > 100:
        raise ValueError('Bank name must be 100 characters or fewer.')
    return {
        'account_name': name,
        'account_number': number,
        'ifsc': ifsc,
        'bank_name': bank,
    }


def serialize(account: PlayerBankAccount) -> dict:
    # The full number goes back to its owner only, so the edit form can show
    # it; the masked one is what the account list displays.
    return {
        'id': account.id,
        'accountName': account.account_name,
        'accountNumber': account.account_number,
        'maskedAccountNumber': f'•••• {account.account_number[-4:]}',
        'ifsc': account.ifsc,
        'bankName': account.bank_name,
        'lastUsedAt': account.last_used_at.isoformat() if account.last_used_at else None,
        'createdAt': account.created_at.isoformat() if account.created_at else None,
    }


def _owned(user_id: int, account_id) -> PlayerBankAccount:
    try:
        account_id = int(account_id)
    except (TypeError, ValueError):
        raise BankAccountNotFound() from None
    account = PlayerBankAccount.objects.filter(id=account_id, user_id=user_id).first()
    if account is None:
        raise BankAccountNotFound()
    return account


def _is_duplicate(user_id: int, fields: dict, exclude_id=None) -> bool:
    rows = PlayerBankAccount.objects.filter(
        user_id=user_id,
        account_number=fields['account_number'],
        ifsc=fields['ifsc'],
    )
    if exclude_id is not None:
        rows = rows.exclude(id=exclude_id)
    return rows.exists()


def list_accounts(user_id: int) -> dict:
    """The player's accounts, most recently used first."""
    _require_player(user_id)
    rows = PlayerBankAccount.objects.filter(user_id=user_id).order_by(
        F('last_used_at').desc(nulls_last=True), '-id'
    )
    return {'accounts': [serialize(a) for a in rows], 'max': MAX_ACCOUNTS}


def create_account(user_id: int, payload: dict) -> dict:
    _require_player(user_id)
    fields = _clean(payload)
    if PlayerBankAccount.objects.filter(user_id=user_id).count() >= MAX_ACCOUNTS:
        raise ValueError(
            f'You can save up to {MAX_ACCOUNTS} bank accounts. '
            'Remove one before adding another.'
        )
    if _is_duplicate(user_id, fields):
        raise ValueError(DUPLICATE_MESSAGE)
    try:
        account = PlayerBankAccount.objects.create(user_id=user_id, **fields)
    except IntegrityError:
        # The same account saved twice at once: the unique key stops the second.
        raise ValueError(DUPLICATE_MESSAGE) from None
    return serialize(account)


def update_account(user_id: int, account_id, payload: dict) -> dict:
    """Replace an account's details.

    A withdrawal already raised to this account keeps the details it was
    raised with: they were copied onto the transaction at the time.
    """
    _require_player(user_id)
    account = _owned(user_id, account_id)
    fields = _clean(payload)
    if _is_duplicate(user_id, fields, exclude_id=account.id):
        raise ValueError(DUPLICATE_MESSAGE)
    for key, value in fields.items():
        setattr(account, key, value)
    try:
        account.save(update_fields=[*fields, 'updated_at'])
    except IntegrityError:
        raise ValueError(DUPLICATE_MESSAGE) from None
    return serialize(account)


def delete_account(user_id: int, account_id) -> dict:
    _require_player(user_id)
    account = _owned(user_id, account_id)
    deleted_id = account.id  # delete() clears the instance's pk
    account.delete()
    return {'deleted': True, 'id': deleted_id}


def withdrawal_destination(user_id: int, account_id) -> dict:
    """The saved account as the ``destination`` a bank withdrawal expects
    (``services.WITHDRAWAL_DESTINATION_FIELDS['bank_transfer']``)."""
    account = _owned(user_id, account_id)
    return {
        'accountName': account.account_name,
        'accountNumber': account.account_number,
        'ifsc': account.ifsc,
        'bankName': account.bank_name,
    }


def mark_used(user_id: int, account_id) -> None:
    PlayerBankAccount.objects.filter(id=account_id, user_id=user_id).update(
        last_used_at=timezone.now()
    )
