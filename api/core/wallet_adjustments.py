"""Manual wallet adjustments: which wallet an admin's add/deduct moved.

An admin who adds or deducts money by hand must pick the wallet category:

* Real Money  -> ``wallets.main_balance``,  ledger type ``adjustment``
* Bonus Money -> ``wallets.bonus_balance``, ledger type ``bonus_credit``

Each category keeps the ledger type its balance already used. Every
real-money total (Deposits/Withdrawals pages, dashboard, player list) folds in
``adjustment`` rows only, so a Bonus Money adjustment can never inflate real
money. The type alone cannot say that a ``bonus_credit`` row was booked by
hand rather than by a promotion, so every manual row also carries its
category in ``payment_method``, a column the table already has (no schema
change):

    manual_real_money / manual_bonus_money

Rows written before the category existed have no marker. ``wallet_adjustment``
was the only writer of ``adjustment`` rows, so every unmarked ``adjustment``
row is a manual Real Money adjustment. An unmarked ``bonus_credit`` row was
manual when it is negative (a promotion never takes money away) or carries the
note the console wrote by default. ``category_of`` and ``category_q`` read
those rows the same way. A positive legacy bonus adjustment with a custom note
cannot be told apart from a promotion, so it stays a plain bonus credit.
"""

import logging
from decimal import Decimal

from django.db import DatabaseError
from django.db.models import Q

from core.models import ManualWalletAdjustment, Transaction, User
from core.schema_errors import is_missing_column_error
from tenants.state import tenant_atomic

logger = logging.getLogger(__name__)

REAL_MONEY = 'real_money'
BONUS_MONEY = 'bonus_money'

CATEGORIES = {
    REAL_MONEY: {
        'label': 'Real Money',
        'marker': 'manual_real_money',
        'field': 'main_balance',
        'tx_type': Transaction.TxType.ADJUSTMENT,
    },
    BONUS_MONEY: {
        'label': 'Bonus Money',
        'marker': 'manual_bonus_money',
        'field': 'bonus_balance',
        'tx_type': Transaction.TxType.BONUS_CREDIT,
    },
}

_BY_MARKER = {meta['marker']: key for key, meta in CATEGORIES.items()}

# The note wallet_adjustment() wrote on a bonus adjustment when the admin left
# the notes empty, before the category was recorded.
_LEGACY_BONUS_NOTE = 'Admin bonus adjustment'

CATEGORY_REQUIRED_MESSAGE = (
    'Choose the wallet for this adjustment: Real Money or Bonus Money.'
)


def normalize_category(value) -> str:
    """The category key for an admin's choice. Never defaults: no choice is an error."""
    key = str(value or '').strip().lower()
    if key not in CATEGORIES:
        raise ValueError(CATEGORY_REQUIRED_MESSAGE)
    return key


def label(category) -> str | None:
    meta = CATEGORIES.get(category)
    return meta['label'] if meta else None


def marker(category) -> str:
    return CATEGORIES[category]['marker']


def category_of(t: Transaction) -> str | None:
    """REAL_MONEY / BONUS_MONEY for a manual adjustment row, else None."""
    if t.payment_method is not None:
        return _BY_MARKER.get(t.payment_method)
    if t.type == Transaction.TxType.ADJUSTMENT:
        return REAL_MONEY
    if t.type == Transaction.TxType.BONUS_CREDIT and (
        Decimal(t.amount) < 0 or (t.notes or '').startswith(_LEGACY_BONUS_NOTE)
    ):
        return BONUS_MONEY
    return None


def category_q(category: str) -> Q:
    """Rows ``category_of`` files under ``category``, as a queryset filter."""
    meta = CATEGORIES[category]
    legacy = Q(payment_method__isnull=True, type=meta['tx_type'])
    if category == BONUS_MONEY:
        legacy &= Q(amount__lt=0) | Q(notes__startswith=_LEGACY_BONUS_NOTE)
    return Q(payment_method=meta['marker']) | legacy


def manual_q() -> Q:
    """Every manual adjustment, either category."""
    return category_q(REAL_MONEY) | category_q(BONUS_MONEY)


def describe(t: Transaction) -> dict:
    """The category fields every serialized ledger row carries."""
    category = category_of(t)
    kind = kind_of(t)
    return {
        'adjustment_category': category,
        'adjustment_category_label': label(category),
        # Regular deposit, or which of the four manual kinds; None otherwise.
        'cashier_category': kind,
        'cashier_category_label': KIND_LABELS.get(kind),
    }


def method_label(t: Transaction) -> str:
    """A Method cell: the wallet for a manual adjustment, else the stored method."""
    category = category_of(t)
    if category:
        return f'Manual - {label(category)}'
    return t.payment_method or ''


# --------------------------------------------------------------------------- #
# Deposit report categories
# --------------------------------------------------------------------------- #
# The Deposits page and report list payment deposits and every manual
# adjustment, and tell these five apart. Only REGULAR_DEPOSIT is money that
# came in through a payment method; the four manual kinds are never counted
# as deposits (or withdrawals) anywhere.
REGULAR_DEPOSIT = 'deposit'
MANUAL_KINDS = (
    'real_money_addition',
    'real_money_deduction',
    'bonus_money_addition',
    'bonus_money_deduction',
)
KIND_LABELS = {
    REGULAR_DEPOSIT: 'Regular deposit',
    'real_money_addition': 'Manual Real Money addition',
    'real_money_deduction': 'Manual Real Money deduction',
    'bonus_money_addition': 'Manual Bonus addition',
    'bonus_money_deduction': 'Manual Bonus deduction',
}
# What the Deposits page's Category filter accepts besides a single kind.
ALL_MANUAL = 'manual'


def kind_of(t: Transaction) -> str | None:
    category = category_of(t)
    if category:
        direction = 'deduction' if Decimal(t.amount) < 0 else 'addition'
        return f'{category}_{direction}'
    if t.type == Transaction.TxType.DEPOSIT:
        return REGULAR_DEPOSIT
    return None


def kind_q(kind: str) -> Q:
    """Rows ``kind_of`` files under ``kind`` (or every manual kind for ALL_MANUAL)."""
    if kind == REGULAR_DEPOSIT:
        return Q(type=Transaction.TxType.DEPOSIT)
    if kind == ALL_MANUAL:
        return manual_q()
    if kind not in MANUAL_KINDS:
        raise ValueError(f'Unknown category "{kind}"')
    category, direction = kind.rsplit('_', 1)
    sign = Q(amount__lt=0) if direction == 'deduction' else Q(amount__gte=0)
    return category_q(category) & sign


# --------------------------------------------------------------------------- #
# Who made each adjustment
# --------------------------------------------------------------------------- #
NOT_RECORDED = 'Not recorded'


def admin_label(admin_id) -> str | None:
    """The staff member's username as it is now, kept on the record."""
    if not admin_id:
        return None
    row = User.objects.filter(id=admin_id).values('username', 'full_name').first()
    if not row:
        return f'admin:{admin_id}'
    return row['username'] or row['full_name'] or f'admin:{admin_id}'


def record(tx: Transaction, *, category: str, before, after, admin_id=None,
           source=ManualWalletAdjustment.Source.CONSOLE, ip=None) -> None:
    """Write who made ``tx`` and what it did to the wallet.

    Called inside the adjustment's own database transaction. A database
    without the table yet (``ensure_manual_wallet_adjustments`` not run) still
    lets the adjustment through: the admin is in the admin audit log, and the
    reports say "Not recorded". Any other database error fails the adjustment.
    """
    try:
        with tenant_atomic():  # a savepoint: a missing table must not doom the outer block
            ManualWalletAdjustment.objects.create(
                transaction_id=tx.id,
                user_id=tx.user_id,
                wallet=category,
                amount=tx.amount,
                balance_before=before,
                balance_after=after,
                admin_id=admin_id,
                admin_label=admin_label(admin_id),
                source=source,
                ip_address=(ip or '')[:45] or None,
            )
    except DatabaseError as exc:
        if not is_missing_column_error(exc):
            raise
        logger.warning('manual_wallet_adjustments is missing; run '
                       'ensure_manual_wallet_adjustments (transaction %s)', tx.id)


def adjusted_by(transaction_ids) -> dict:
    """transaction id -> the admin ({'id', 'label', 'source'}) and the wallet's
    balance before and after, for adjustments that have a record."""
    ids = sorted({i for i in transaction_ids if i})
    if not ids:
        return {}
    out = {}
    try:
        with tenant_atomic():
            for start in range(0, len(ids), 1000):
                for row in ManualWalletAdjustment.objects.filter(
                    transaction_id__in=ids[start:start + 1000]
                ).values('transaction_id', 'admin_id', 'admin_label', 'source',
                         'balance_before', 'balance_after'):
                    label_text = row['admin_label'] or (
                        f'admin:{row["admin_id"]}' if row['admin_id'] else None
                    )
                    if row['source'] == ManualWalletAdjustment.Source.SUPER_ADMIN:
                        label_text = 'Super Admin'
                    out[row['transaction_id']] = {
                        'id': row['admin_id'],
                        'label': label_text or NOT_RECORDED,
                        'source': row['source'],
                        'balance_before': row['balance_before'],
                        'balance_after': row['balance_after'],
                    }
    except DatabaseError as exc:
        if not is_missing_column_error(exc):
            raise
        return {}
    return out


def attach(rows: list[dict], *, id_key: str = 'id') -> list[dict]:
    """Add ``adjusted_by`` (the admin's name) and ``adjusted_by_id`` to serialized rows.

    ``rows`` must already carry ``adjustment_category`` (see ``describe``).
    One query for the whole list, whatever its length.
    """
    admins = adjusted_by(r[id_key] for r in rows if r.get('adjustment_category'))
    for row in rows:
        admin = admins.get(row[id_key])
        if row.get('adjustment_category'):
            row['adjusted_by'] = admin['label'] if admin else NOT_RECORDED
            row['adjusted_by_id'] = admin['id'] if admin else None
        else:
            row['adjusted_by'] = None
            row['adjusted_by_id'] = None
    return rows
