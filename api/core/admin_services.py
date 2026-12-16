"""Admin-only business logic for the management panel."""

import json
import logging
import re
import secrets
import uuid
from datetime import datetime, time, timedelta, timezone as dt_timezone
from decimal import Decimal

from django.core.files.storage import default_storage
from django.db.models import Count, F, Q, Sum
from django.db.models.functions import Abs, TruncDate
from django.db.utils import DataError
from django.utils import timezone

from core import file_log_store
from core.models import (
    Banner,
    Faq,
    Bonus,
    BonusProvider,
    Game,
    GameCallbackLog,
    GameCategory,
    GameProvider,
    GameRound,
    GameSession,
    ManualWalletAdjustment,
    PlatformSetting,
    CARD_LAYOUTS,
    PromotionPoster,
    Transaction,
    User,
    UserBonus,
    UserSetting,
    Wallet,
)
from core.backoffice_models import (
    PaymentProvider,
    StaffGroup,
    StaffGroupPermission,
)
from core.repositories import (
    GameRoundRepository,
    GameSessionRepository,
    WalletRepository,
    invalidate_category_cache,
    invalidate_provider_cache,
    sports_category_slugs,
)
from core import bonus_services, game_services, wallet_adjustments
from core.data_export import IST, fmt_when
from core.game_schemas import ManualResultRequest, provider_bet_id
from core.services import (
    end_admin_sessions,
    get_user_settings,
    hash_password,
    player_list_rows,
    start_admin_session,
)
from core.demo_environment import player_scope
from tenants.state import LIVE_DB_ALIAS, get_current_tenant_id, tenant_atomic

logger = logging.getLogger(__name__)

UPLOAD_ALLOWED_EXTENSIONS = {'png', 'jpg', 'jpeg', 'webp', 'gif', 'svg'}
UPLOAD_MAX_BYTES = 5 * 1024 * 1024


def upload_admin_image(file) -> str:
    """Save an admin-uploaded image (game thumbnail, provider logo) and return
    its storage path. Caller turns this into an absolute URL."""
    ext = file.name.rsplit('.', 1)[-1].lower() if '.' in file.name else ''
    if ext not in UPLOAD_ALLOWED_EXTENSIONS:
        raise ValueError(f'Unsupported file type: .{ext or "unknown"}')
    if file.size > UPLOAD_MAX_BYTES:
        raise ValueError('File too large (max 5MB)')

    tenant_key = get_current_tenant_id() or 'default'
    filename = f'{uuid.uuid4().hex}.{ext}'
    path = default_storage.save(f'uploads/{tenant_key}/{filename}', file)
    return default_storage.url(path)


def _referrer_username(referrer_id: int | None) -> str | None:
    """Username behind a `referred_by` id (a plain id column, not a relation)."""
    if not referrer_id:
        return None
    return (
        User.objects.filter(id=referrer_id)
        .values_list('username', flat=True)
        .first()
    )


def _serialize_user(u: User, wallet: Wallet | None = None, user_settings: UserSetting | None = None) -> dict:
    prefs = user_settings
    return {
        'id': u.id,
        'username': u.username,
        'full_name': u.full_name,
        'phone': u.phone,
        'country_code': u.country_code,
        'state': u.state,
        'signup_ip': u.signup_ip,
        'created_by': u.created_by,
        'currency': prefs.currency if prefs else 'INR',
        'account_status': u.account_status,
        'phone_verified': prefs.phone_verified if prefs else False,
        'fraud_score': prefs.fraud_score if prefs else 0,
        'risk_level': prefs.risk_level if prefs else None,
        'vip_level': prefs.vip_level if prefs else None,
        'gender': prefs.gender if prefs else None,
        'affiliate_id': prefs.affiliate_id if prefs else None,
        'agent_id': prefs.agent_id if prefs else None,
        # Referral trail. Registering with someone's code recorded referred_by
        # but nothing ever displayed it, so an operator could not tell who
        # brought a player in or how many a player has brought.
        'referral_code': prefs.referral_code if prefs else None,
        'referred_by': prefs.referred_by if prefs else None,
        'referred_by_username': _referrer_username(prefs.referred_by if prefs else None),
        'referred_count': (
            UserSetting.objects.filter(referred_by=u.id).count() if u.id else 0
        ),
        'marketing_opt_in': prefs.marketing_opt_in if prefs else False,
        'notifications_enabled': prefs.notifications_enabled if prefs else True,
        'is_demo': prefs.is_demo if prefs else False,
        'created_at': u.created_at.isoformat(),
        'last_login_at': u.last_login_at.isoformat() if u.last_login_at else None,
        'main_balance': float(wallet.main_balance) if wallet else 0,
        'bonus_balance': float(wallet.bonus_balance) if wallet else 0,
        'sports_bonus_balance': float(wallet.sports_bonus_balance) if wallet else 0,
        'exposure_balance': float(wallet.exposure_balance) if wallet else 0,
        'locked_balance': float(wallet.locked_balance) if wallet else 0,
        'wagering_balance': float(wallet.wagering_balance) if wallet else 0,
    }


def get_user_detail(user_id: int) -> dict:
    user = User.objects.select_related('wallet', 'usersetting').get(id=user_id)
    try:
        wallet = user.wallet
    except Wallet.DoesNotExist:
        wallet = None
    return _serialize_user(user, wallet, get_user_settings(user))


def update_user_admin(
    user_id: int,
    *,
    account_status: str | None = None,
    fraud_score: int | None = None,
    username: str | None = None,
    phone: str | None = None,
    full_name: str | None = None,
) -> dict:
    user_updates = {}
    settings_updates = {}
    if account_status is not None:
        user_updates['account_status'] = account_status
    if fraud_score is not None:
        settings_updates['fraud_score'] = fraud_score
    # Identity fields are editable from the admin "Edit user" form. Username and
    # phone are unique columns, so check for a clash (excluding this user) up
    # front and return a readable error instead of a bare IntegrityError.
    if username is not None:
        username = username.strip()
        if not username:
            raise ValueError('Username cannot be empty')
        if len(username) > 50:
            raise ValueError('Username must be 50 characters or fewer')
        if User.objects.filter(username=username).exclude(id=user_id).exists():
            raise ValueError('Username already taken')
        user_updates['username'] = username
    if phone is not None:
        phone = phone.strip()
        if not phone:
            raise ValueError('Phone number cannot be empty')
        if len(phone) > 20:
            raise ValueError('Phone number must be 20 characters or fewer')
        if User.objects.filter(phone=phone).exclude(id=user_id).exists():
            raise ValueError('Phone number already registered')
        user_updates['phone'] = phone
    if full_name is not None:
        full_name = full_name.strip()
        if not full_name:
            raise ValueError('Full name cannot be empty')
        user_updates['full_name'] = full_name
    if not user_updates and not settings_updates:
        raise ValueError('No fields to update')
    if user_updates:
        User.objects.filter(id=user_id).update(**user_updates)
    if settings_updates:
        UserSetting.objects.filter(user_id=user_id).update(**settings_updates)
    return get_user_detail(user_id)


def list_admin_transactions(
    tx_type: str | None = None,
    status: str | None = None,
    user_id: int | None = None,
    limit: int = 50,
    offset: int = 0,
    date_from=None,
    date_to=None,
) -> list[dict]:
    qs = Transaction.objects.select_related('user').order_by('-created_at')
    if tx_type:
        qs = qs.filter(_ledger_type_filter(tx_type))
    if status:
        qs = qs.filter(status=status)
    if user_id:
        qs = qs.filter(user_id=user_id)
    if date_from:
        qs = qs.filter(created_at__date__gte=date_from)
    if date_to:
        qs = qs.filter(created_at__date__lte=date_to)
    rows = list(qs[offset : offset + limit])
    # Manual adjustments name the admin who made them.
    return wallet_adjustments.attach(_one_row_per_bet(rows, _transaction_games(rows)))


# The Transactions page's Type filter: the ledger types, plus the two manual
# adjustment wallets. "Bonus credit" there means promotions, since a manual
# Bonus Money adjustment is listed under its own choice.
MANUAL_ADJUSTMENT_FILTERS = {
    'manual_adjustment': None,
    'manual_real_money': wallet_adjustments.REAL_MONEY,
    'manual_bonus_money': wallet_adjustments.BONUS_MONEY,
}


def _ledger_type_filter(tx_type: str) -> Q:
    if tx_type in MANUAL_ADJUSTMENT_FILTERS:
        category = MANUAL_ADJUSTMENT_FILTERS[tx_type]
        if category is None:
            return wallet_adjustments.manual_q()
        return wallet_adjustments.category_q(category)
    if tx_type == Transaction.TxType.BONUS_CREDIT:
        return Q(type=tx_type) & ~wallet_adjustments.category_q(
            wallet_adjustments.BONUS_MONEY
        )
    return Q(type=tx_type)


def _bet_description(newest_note: str | None, result: str | None) -> str | None:
    """Description for a bet's single row. A plain Win/Loss note only gives the
    direction of the ledger row it came from, so it follows the bet's result;
    a manual settlement's note is kept as written."""
    if result == 'pending':
        return 'Pending'
    if newest_note in ('Win', 'Loss') and result is not None:
        return 'Win' if result == 'won' else 'Loss'
    return newest_note


def _one_row_per_bet(rows: list[Transaction], games: dict) -> list[dict]:
    """Serialize a newest-first page of the ledger so it reads one row per bet.

    A bet whose payout came after its stake has a ledger row for each, under
    different serials of the same round. The page keeps the oldest of them
    (the stake, when it is on the page) and folds the rest into it, so the row
    reads Balance Before − Bet = Balance After, then Balance After plus the
    payout = Balance After Result. Other bets settled in between are left out,
    so every row adds up. The stored balance_after, notes and settled_at are
    left as they are for the transaction popup, which reads the same row.
    """
    def round_of(t):
        if t.type != Transaction.TxType.BET_SETTLEMENT:
            return None
        return games.get(t.reference_number or '', {}).get('round_pk')

    newest_note, bet_row = {}, {}
    for t in rows:
        pk = round_of(t)
        if pk is not None:
            newest_note.setdefault(pk, t.notes)
            bet_row[pk] = t.id

    out = []
    for t in rows:
        pk = round_of(t)
        if pk is not None and bet_row[pk] != t.id:
            continue
        row = _serialize_transaction(t, games=games)
        row['description'] = t.notes
        row['balance_after_stake'] = None
        row['balance_after_result'] = None
        if pk is not None:
            game = games[t.reference_number]
            before = game['balance_before']
            if before is not None:
                after_stake = Decimal(str(before)) - Decimal(str(game['bet_amount']))
                row['balance_after_stake'] = float(after_stake)
                if game['result'] != 'pending':
                    row['balance_after_result'] = float(
                        after_stake + Decimal(str(game['win_amount']))
                    )
            row['description'] = _bet_description(newest_note[pk], game['result'])
            if game['round_settled_at'] is not None:
                row['bet_settled_at'] = game['round_settled_at'].isoformat()
        out.append(row)
    return out


def _transaction_games(transactions: list[Transaction]) -> dict:
    """Map reference_number -> game + stake/balance detail for bet settlements.

    A settlement transaction records the round's serial number as its
    reference, so the game behind a transaction can be named in reports rather
    than leaving finance to match reference ids by hand. Also carries the
    round's balance-before / stake / balance-after / result so the transaction
    modal can show the wager path, not only the net settlement amount.
    Resolved in one query for the whole page instead of per row.
    """
    refs = [
        t.reference_number
        for t in transactions
        if t.type == Transaction.TxType.BET_SETTLEMENT and t.reference_number
    ]
    if not refs:
        return {}
    rounds = (
        GameRound.objects.select_related(
            'game__provider', 'session', 'session__game', 'session__game__provider',
        )
        .filter(Q(serial_number__in=refs) | Q(stake_serial__in=refs))
    )
    rounds = list(rounds)
    bet_ids = game_services.stake_bet_ids(
        [r.stake_serial or r.serial_number for r in rounds]
    )
    mapping = {}
    for r in rounds:
        net = r.win_amount - r.bet_amount
        is_pending = r.settle_status == GameRound.SettleStatus.PENDING
        game_name, category, provider = game_services.displayed_game(r)
        entry = {
            # The stake and payout serials both resolve here, so ledger rows
            # are grouped per bet by this, not by their reference.
            'round_pk': r.id,
            'round_settled_at': r.settled_at,
            # The sportsbook's bet id, which the panel shows in place of the
            # round reference; None for casino rounds.
            'bet_id': bet_ids.get(r.stake_serial or r.serial_number),
            'game_round': r.game_round,
            'game_name': game_name,
            'game_category': category,
            'game_provider': provider,
            'bet_amount': float(r.bet_amount),
            'win_amount': float(r.win_amount),
            'profit_loss': float(net),
            'balance_before': (
                float(r.balance_before) if r.balance_before is not None else None
            ),
            'balance_after': (
                float(r.balance_after) if r.balance_after is not None else None
            ),
            'result': (
                'pending' if is_pending else ('won' if net >= Decimal('0') else 'lost')
            ),
        }
        if r.serial_number:
            mapping[r.serial_number] = entry
        if r.stake_serial:
            mapping[r.stake_serial] = entry
    return mapping


def _serialize_transaction(t: Transaction, games: dict | None = None) -> dict:
    game = (games or {}).get(t.reference_number or '', {})
    return {
        'id': t.id,
        'user_id': t.user_id,
        'username': t.user.username,
        'full_name': t.user.full_name,
        'type': t.type,
        'amount': float(t.amount),
        'currency': t.currency,
        'status': t.status,
        'payment_method': t.payment_method,
        # Real Money / Bonus Money for a manual wallet adjustment, else None.
        **wallet_adjustments.describe(t),
        'reference_number': t.reference_number,
        # Sportsbook bet id for a bet settlement; the panel shows it in place
        # of the reference when there is one.
        'bet_id': game.get('bet_id'),
        # The provider's round number behind a bet settlement.
        'game_round': game.get('game_round'),
        # Player-uploaded screenshot backing a manual deposit, for admin review.
        'payment_proof_url': t.payment_proof_url,
        'notes': t.notes,
        # What was played, for a bet settlement — reports name the game and its
        # category instead of only an opaque reference number.
        'game_name': game.get('game_name'),
        'game_category': game.get('game_category'),
        # Game studio (not the PSP — that is payment_method).
        'game_provider': game.get('game_provider'),
        # Round wallet path for bet settlements (absent on deposits/withdrawals).
        'bet_amount': game.get('bet_amount'),
        'win_amount': game.get('win_amount'),
        'profit_loss': game.get('profit_loss'),
        'balance_before': game.get('balance_before'),
        'balance_after': game.get('balance_after'),
        'result': game.get('result'),
        'created_at': t.created_at.isoformat(),
        # When the row last changed: the moment a deposit/withdrawal was
        # approved or a bet settled, which reports show beside the created time.
        'settled_at': t.updated_at.isoformat() if t.updated_at else None,
    }


def get_transaction_by_reference(reference: str) -> dict | None:
    """Look up a single transaction by its reference number — used to open the
    settlement transaction behind a bet/round from its reference id."""
    if not reference:
        return None
    t = (
        Transaction.objects.select_related('user')
        .filter(reference_number=reference)
        .order_by('-created_at')
        .first()
    )
    if not t:
        return None
    return _serialize_transaction(t, games=_transaction_games([t]))


def list_pending_deposits(limit: int = 100) -> list[dict]:
    return list_cashier_requests(Transaction.TxType.DEPOSIT, 'pending', limit=limit)


# The console groups deposits and withdrawals into three review tabs. A tab is
# not one status: a payout can sit in `processing` while it is being paid out,
# and a request that failed or was cancelled is still "not approved" as far as
# an operator reviewing rejections is concerned. Mapping the tabs here keeps the
# console and any report agreeing on what each tab contains.
CASHIER_TABS = {
    'pending': (Transaction.Status.PENDING, Transaction.Status.PROCESSING),
    'approved': (Transaction.Status.COMPLETED,),
    'rejected': (
        Transaction.Status.REJECTED,
        Transaction.Status.FAILED,
        Transaction.Status.CANCELLED,
    ),
}


def _apply_cashier_date_range(qs, date_from=None, date_to=None):
    """Restrict cashier rows to an inclusive created_at range of IST days.

    The console shows every stamp in IST, so the dates it sends are IST calendar
    days and each bound is an IST midnight. The bounds are pinned to IST rather
    than settings.TIME_ZONE, so they stay right even if that setting changes
    (while it was UTC, ``created_at__date`` moved anything raised between 00:00
    and 05:30 IST onto the previous day).
    """
    if date_from:
        qs = qs.filter(created_at__gte=datetime.combine(date_from, time.min, IST))
    if date_to:
        qs = qs.filter(
            created_at__lt=datetime.combine(date_to + timedelta(days=1), time.min, IST)
        )
    return qs


def _cashier_type_filter(tx_type: str) -> Q:
    """The rows a Deposits or Withdrawals page and report list.

    Deposits list payment deposits and every manual wallet adjustment (Real
    Money and Bonus Money, additions and deductions), each row tagged with its
    category so none is mistaken for a payment (see
    wallet_adjustments.KIND_LABELS). Withdrawals list payout requests only.

    This is the listing, not a money total: payment totals are type=deposit /
    type=withdrawal alone, and manual adjustments are summed on their own.
    """
    if tx_type == Transaction.TxType.DEPOSIT:
        return Q(type=Transaction.TxType.DEPOSIT) | wallet_adjustments.manual_q()
    return Q(type=tx_type)


def _cashier_category_filter(tx_type: str, category: str | None) -> Q:
    """The Deposits page's Category filter. Withdrawals have no categories."""
    if not category or category == 'all':
        return Q()
    if tx_type != Transaction.TxType.DEPOSIT:
        raise ValueError('Only deposits have categories')
    return wallet_adjustments.kind_q(category)


def _apply_limit(qs, offset: int = 0, limit: int | None = None):
    """Window a queryset. ``limit is None`` returns every row from ``offset``."""
    start = max(0, int(offset or 0))
    if limit is None:
        return qs[start:]
    return qs[start : start + int(limit)]


def list_cashier_requests(
    tx_type: str,
    tab: str = 'pending',
    limit: int | None = None,
    offset: int = 0,
    date_from=None,
    date_to=None,
    pending_oldest_first: bool = True,
    category: str | None = None,
    user_id: int | None = None,
) -> list[dict]:
    """Deposits/withdrawals for one review tab, newest first.

    Pending is ordered oldest-first by default: that tab is a work queue, and
    the request that has waited longest is the one to action next. Pass
    ``pending_oldest_first=False`` to list it newest-first like the other tabs.
    ``category`` narrows deposits to regular deposits, all manual adjustments
    or one manual kind (see wallet_adjustments.kind_q). ``user_id`` narrows
    the list to one player.
    """
    # "all" is the Status filter's no-filter choice: every request across the
    # three review tabs in one list.
    if tab == 'all':
        statuses = tuple(s for group in CASHIER_TABS.values() for s in group)
    else:
        statuses = CASHIER_TABS.get(tab)
    if not statuses:
        raise ValueError(f'Unknown tab "{tab}"')

    qs = Transaction.objects.select_related('user', 'user__usersetting').filter(
        _cashier_type_filter(tx_type),
        _cashier_category_filter(tx_type, category),
        status__in=statuses,
    )
    qs = _apply_cashier_date_range(_for_player(qs, user_id), date_from, date_to)
    oldest_first = tab == 'pending' and pending_oldest_first
    qs = qs.order_by('created_at' if oldest_first else '-created_at')
    rows = list(_apply_limit(qs, offset, limit))

    # Resolve each player's affiliate in one query so the Affiliate column
    # costs a fixed number of queries regardless of page size.
    def _affiliate_id(t):
        prefs = get_user_settings(t.user) if t.user_id else None
        return prefs.affiliate_id if prefs else None

    affiliate_ids = {aid for aid in map(_affiliate_id, rows) if aid}
    affiliate_meta: dict = {}
    if affiliate_ids:
        from core.affiliate_models import Affiliate

        affiliate_meta = {
            a['id']: a
            for a in Affiliate.objects.filter(id__in=affiliate_ids).values('id', 'name', 'code')
        }

    # Adjustments are stored signed (debit negative); every other row here is
    # already a plain magnitude, so abs() is a no-op for them. signed_amount
    # keeps the direction for the page, which shows a deduction as one.
    out = []
    for t in rows:
        row = _serialize_transaction(t)
        row['signed_amount'] = row['amount']
        row['amount'] = abs(row['amount'])
        affiliate = affiliate_meta.get(_affiliate_id(t))
        row['affiliate_name'] = affiliate['name'] if affiliate else None
        row['affiliate_code'] = affiliate['code'] if affiliate else None
        out.append(row)
    return wallet_adjustments.attach(out)


def _for_player(qs, user_id: int | None):
    """The Deposits and Withdrawals pages' player filter."""
    return qs if user_id is None else qs.filter(user_id=user_id)


def count_cashier_requests(
    tx_type: str, date_from=None, date_to=None, category: str | None = None,
    user_id: int | None = None,
) -> dict:
    """Tab badge counts plus the totals on the cashier summary cards.

    The badges count the rows each tab lists, so on Deposits they include
    manual adjustments (narrowed by ``category``, like the list). ``sums`` and
    ``payment_counts`` are payments only, real deposits or payouts, so a manual
    adjustment is never added to a payment total. Deposits also get
    ``manual``: the count and signed amount of each manual kind, and the net
    change per wallet. Optional date_from/date_to limit everything to that
    created_at range, and ``user_id`` to one player.
    """
    listed = _apply_cashier_date_range(
        _for_player(Transaction.objects.filter(
            _cashier_type_filter(tx_type), _cashier_category_filter(tx_type, category)
        ), user_id),
        date_from, date_to,
    )
    listed_by_status = {
        row['status']: row['n'] for row in listed.values('status').annotate(n=Count('id'))
    }
    payments = _apply_cashier_date_range(
        _for_player(Transaction.objects.filter(type=tx_type), user_id), date_from, date_to
    )
    by_status = {
        row['status']: row
        for row in payments.values('status').annotate(
            n=Count('id'), amount=Sum(Abs('amount'))
        )
    }

    counts = {}
    payment_counts = {}
    tab_amounts = {}
    for tab, statuses in CASHIER_TABS.items():
        counts[tab] = sum(listed_by_status.get(s, 0) for s in statuses)
        payment_counts[tab] = sum(by_status.get(s, {}).get('n', 0) for s in statuses)
        tab_amounts[tab] = sum(
            (by_status.get(s, {}).get('amount') or Decimal('0')) for s in statuses
        )
    payment_counts['total'] = sum(payment_counts.values())

    sums = {tab: float(amt) for tab, amt in tab_amounts.items()}
    sums['total'] = float(sum(tab_amounts.values(), Decimal('0')))
    result = {**counts, 'sums': sums, 'payment_counts': payment_counts}
    if tx_type == Transaction.TxType.DEPOSIT:
        result['manual'] = _manual_adjustment_totals(
            _apply_cashier_date_range(
                _for_player(Transaction.objects.all(), user_id), date_from, date_to)
        )
    return result


def _manual_adjustment_totals(qs) -> dict:
    """Count and signed amount of each manual kind in ``qs``, in one query.

    Deductions are negative, so ``net`` per wallet is a plain sum: what the
    admins' adjustments did to that wallet over the period.
    """
    aggregates = {}
    for kind in wallet_adjustments.MANUAL_KINDS:
        match = wallet_adjustments.kind_q(kind)
        aggregates[f'{kind}_n'] = Count('id', filter=match)
        aggregates[f'{kind}_amount'] = Sum('amount', filter=match)
    row = qs.filter(
        wallet_adjustments.manual_q(), status=Transaction.Status.COMPLETED
    ).aggregate(**aggregates)
    out = {
        kind: {
            'label': wallet_adjustments.KIND_LABELS[kind],
            'count': row[f'{kind}_n'] or 0,
            'amount': float(row[f'{kind}_amount'] or 0),
        }
        for kind in wallet_adjustments.MANUAL_KINDS
    }
    out['net'] = {
        category: round(
            out[f'{category}_addition']['amount'] + out[f'{category}_deduction']['amount'], 2
        )
        for category in wallet_adjustments.CATEGORIES
    }
    out['count'] = sum(out[kind]['count'] for kind in wallet_adjustments.MANUAL_KINDS)
    return out


def _serialize_category(c: GameCategory) -> dict:
    return {
        'id': c.id,
        'name': c.name,
        'slug': c.slug,
        'icon_url': c.icon_url,
        'is_sports': c.is_sports,
        'is_delayed_settlement': c.is_delayed_settlement,
        'is_active': c.is_active,
        'sort_order': c.sort_order,
        'game_count': getattr(c, 'games_count', None),
        'created_at': c.created_at.isoformat() if c.created_at else None,
    }


def list_admin_categories() -> list[dict]:
    # Annotate the catalog size instead of counting per row (N+1).
    return [
        _serialize_category(c)
        for c in GameCategory.objects.annotate(games_count=Count('games')).order_by(
            'sort_order', 'name'
        )
    ]


def _clean_category_payload(data: dict) -> dict:
    updates: dict = {}
    for key in ('name', 'slug', 'icon_url'):
        if key in data:
            value = data[key]
            value = value.strip() if isinstance(value, str) else value
            updates[key] = value or None
    for key in ('is_sports', 'is_delayed_settlement', 'is_active'):
        if key in data:
            updates[key] = bool(data[key])
    if 'sort_order' in data:
        updates['sort_order'] = int(data['sort_order'] or 0)
    return updates


def create_category(data: dict) -> dict:
    payload = _clean_category_payload(data)
    if not payload.get('name') or not payload.get('slug'):
        raise ValueError('Category name and slug are required')
    slug = payload['slug']
    if GameCategory.objects.filter(slug=slug).exists():
        raise ValueError(f'A category with slug "{slug}" already exists')
    payload.setdefault('is_active', True)
    category = GameCategory.objects.create(**payload)
    invalidate_category_cache()
    return {'id': category.id}


def update_category(category_id: int, data: dict) -> dict:
    updates = _clean_category_payload(data)
    if not updates:
        return {'updated': True}
    category = GameCategory.objects.filter(id=category_id).first()
    if category is None:
        raise ValueError('Category not found')
    new_slug = updates.get('slug')
    if new_slug and new_slug != category.slug:
        if GameCategory.objects.filter(slug=new_slug).exclude(id=category_id).exists():
            raise ValueError(f'A category with slug "{new_slug}" already exists')
    with tenant_atomic():
        GameCategory.objects.filter(id=category_id).update(**updates)
        # `games.category` mirrors the slug for reports/exports that read it
        # directly, so a rename has to carry through in the same transaction.
        if new_slug and new_slug != category.slug:
            Game.objects.filter(category_ref_id=category_id).update(category=new_slug)
    invalidate_category_cache()
    return {'updated': True}


def delete_category(category_id: int) -> dict:
    """Remove a category. Refused while games still reference it, so a delete
    can never silently strip the vertical off a live catalog row."""
    category = GameCategory.objects.filter(id=category_id).first()
    if category is None:
        raise ValueError('Category not found')
    in_use = Game.objects.filter(category_ref_id=category_id).count()
    if in_use:
        raise ValueError(
            f'{in_use} game(s) still use this category — reassign them first'
        )
    category.delete()
    invalidate_category_cache()
    return {'deleted': True}


def _resolve_category(data: dict) -> dict:
    """Map an incoming `category` slug and/or `category_id` onto both columns.

    The panel may send either; whichever arrives, both the FK and the mirrored
    slug are written together so they can never drift apart.
    """
    raw_id = data.get('category_id')
    slug = data.get('category')
    category = None
    if raw_id not in (None, ''):
        category = GameCategory.objects.filter(id=int(raw_id)).first()
        if category is None:
            raise ValueError('Unknown category')
    elif slug:
        category = GameCategory.objects.filter(slug=slug).first()
        if category is None:
            raise ValueError(f'Unknown category "{slug}"')
    if category is None:
        return {}
    return {'category_ref_id': category.id, 'category': category.slug}


def list_admin_games(limit: int | None = None, offset: int = 0) -> list[dict]:
    qs = _apply_limit(
        Game.objects.select_related('provider', 'category_ref').order_by(
            'sort_order', 'name'
        ),
        offset,
        limit,
    )
    return [
        {
            'id': g.id,
            'name': g.name,
            'slug': g.slug,
            'category': g.category,
            'category_id': g.category_ref_id,
            'category_name': g.category_ref.name if g.category_ref else None,
            'game_uid': g.game_uid,
            'game_type': g.game_type,
            'provider_id': g.provider_id,
            'provider_name': g.provider.name if g.provider else None,
            'thumbnail_url': g.thumbnail_url,
            'rtp': float(g.rtp) if g.rtp else None,
            'min_bet': float(g.min_bet),
            'max_bet': float(g.max_bet),
            'is_featured': g.is_featured,
            'is_active_web': g.is_active_web,
            'is_active': g.is_active,
            'is_provably_fair': g.is_provably_fair,
            'sort_order': g.sort_order,
            'play_count': g.play_count,
        }
        for g in qs
    ]


def create_game(data: dict) -> dict:
    category = _resolve_category(data)
    if not category:
        raise ValueError('A category is required')
    game = Game.objects.create(
        provider_id=data.get('provider_id') or None,
        name=data['name'],
        slug=data['slug'],
        **category,
        game_uid=data.get('game_uid') or None,
        game_type=data.get('game_type') or None,
        thumbnail_url=data.get('thumbnail_url'),
        rtp=Decimal(str(data['rtp'])) if data.get('rtp') is not None else None,
        min_bet=Decimal(str(data.get('min_bet', 10))),
        max_bet=Decimal(str(data.get('max_bet', 100000))),
        is_featured=bool(data.get('is_featured', False)),
        is_active_web=bool(data.get('is_active_web', True)),
        is_active=bool(data.get('is_active', True)),
        is_provably_fair=bool(data.get('is_provably_fair', False)),
        sort_order=int(data.get('sort_order', 0)),
    )
    return {'id': game.id}


def update_game(game_id: int, data: dict) -> dict:
    allowed = {
        'name', 'slug', 'provider_id', 'thumbnail_url',
        'rtp', 'min_bet', 'max_bet', 'is_featured', 'is_active_web',
        'is_active', 'is_provably_fair', 'sort_order', 'game_uid', 'game_type',
    }
    updates = {k: v for k, v in data.items() if k in allowed}
    # `category`/`category_id` are handled together so the FK and the mirrored
    # slug always move as a pair.
    if 'category' in data or 'category_id' in data:
        updates.update(_resolve_category(data))
    if 'provider_id' in updates and updates['provider_id'] == '':
        updates['provider_id'] = None
    for key in ('rtp', 'min_bet', 'max_bet'):
        if key in updates and updates[key] is not None:
            updates[key] = Decimal(str(updates[key]))
    if updates:
        Game.objects.filter(id=game_id).update(**updates)
    return {'updated': True}


# Per-provider aggregator credential columns. A vendor integrated on its own
# agency account (a standalone lottery provider, a second aggregator) fills
# these in; blanks fall back to the platform-wide env config.
_PROVIDER_CREDENTIAL_FIELDS = (
    'agency_uid', 'aes_secret_key', 'server_url', 'launch_path',
    'player_prefix', 'callback_path', 'currency_code',
)


def _serialize_provider(p: GameProvider) -> dict:
    return {
        'id': p.id,
        'name': p.name,
        'slug': p.slug,
        'logo_url': p.logo_url,
        'is_active': p.is_active,
        'agency_uid': p.agency_uid,
        # The secret is write-only: the panel shows whether one is set, never
        # the value itself.
        'has_aes_secret_key': bool(p.aes_secret_key),
        'server_url': p.server_url,
        'launch_path': p.launch_path,
        'player_prefix': p.player_prefix,
        'callback_path': p.callback_path,
        'currency_code': p.currency_code,
        'delayed_settlement': p.delayed_settlement,
        'uses_own_account': p.has_custom_credentials,
        'game_count': getattr(p, 'games', None),
        'created_at': p.created_at.isoformat(),
    }


def list_admin_providers() -> list[dict]:
    # annotate the catalog size rather than counting per row (N+1).
    return [
        _serialize_provider(p)
        for p in GameProvider.objects.annotate(games=Count('game')).order_by('name')
    ]


def _clean_provider_payload(data: dict) -> dict:
    updates: dict = {}
    for key in ('name', 'slug', 'logo_url', *_PROVIDER_CREDENTIAL_FIELDS):
        if key in data:
            value = data[key]
            value = value.strip() if isinstance(value, str) else value
            updates[key] = value or None
    for key in ('is_active', 'delayed_settlement'):
        if key in data:
            updates[key] = bool(data[key])
    # Blanking the secret field in the form must not wipe a configured key —
    # only an explicit new value replaces it.
    if updates.get('aes_secret_key') is None:
        updates.pop('aes_secret_key', None)
    return updates


def create_provider(data: dict) -> dict:
    payload = _clean_provider_payload(data)
    if not payload.get('name') or not payload.get('slug'):
        raise ValueError('Provider name and slug are required')
    payload.setdefault('is_active', True)
    provider = GameProvider.objects.create(**payload)
    invalidate_provider_cache()
    return {'id': provider.id}


def update_provider(provider_id: int, data: dict) -> dict:
    updates = _clean_provider_payload(data)
    if updates:
        GameProvider.objects.filter(id=provider_id).update(**updates)
        # Callback decryption reads these keys from cache — refresh it now so a
        # credential change takes effect on the very next callback.
        invalidate_provider_cache()
    return {'updated': True}


def list_admin_bets(limit: int = 50, offset: int = 0, user_id: int | None = None) -> list[dict]:
    """Individual wagers across all players. These are ``GameRound`` rows — the
    real per-bet settlement events the aggregator reports (the same data the
    bet-history drill-down shows), not the legacy ``Bet`` table, which the live
    aggregator flow never populates."""
    qs = GameRound.objects.select_related(
        'user', 'game', 'game__provider', 'session', 'session__game', 'session__game__provider',
    ).order_by('-created_at')
    if user_id:
        qs = qs.filter(user_id=user_id)
    rows = []
    for r in qs[offset : offset + limit]:
        net = r.win_amount - r.bet_amount
        is_pending = r.settle_status == GameRound.SettleStatus.PENDING
        # For lobby games the settlement callback reports the inner game's uid,
        # which isn't a catalog entry, so the round's own game FK is empty.
        # displayed_game falls back to the launch session.
        game_name, game_category, _provider = game_services.displayed_game(r)
        rows.append({
            'id': r.id,
            'user_id': r.user_id,
            'username': r.user.username,
            'full_name': r.user.full_name,
            'game_id': r.game_id,
            'game_name': game_name,
            'game_category': game_category,
            # The round's unique id — this is what the bet-settlement transaction
            # stores as its reference_number, so the panel can open that record.
            'reference': r.serial_number,
            'bet_amount': float(r.bet_amount),
            'payout': float(r.win_amount),
            'profit_loss': float(net),
            # Wallet balance recorded right after this round settled — the total
            # the player had available at that point, so money can be tracked.
            'wallet_balance': float(r.balance_after) if r.balance_after is not None else None,
            # Delayed-settlement stakes read Pending until the result arrives,
            # instead of showing as a premature loss.
            'status': 'pending' if is_pending else ('won' if net >= 0 else 'lost'),
            'created_at': r.created_at.isoformat(),
        })
    return rows


# Every controllable field on a Bonus, split by how its value is coerced.
_BONUS_DECIMAL_FIELDS = (
    'value_amount', 'min_deposit', 'max_bonus_cap', 'referrer_reward',
    'wagering_multiplier', 'total_budget',
    # Reference Redemption tab.
    'redemption_amount', 'max_redeemable_value',
    # Claim conditions (blank = none); see bonus_services.claim_requirements.
    'claim_min_balance', 'claim_min_wagering', 'claim_min_deposit_total',
)
_BONUS_INT_FIELDS = (
    'per_user_limit', 'total_claims', 'bonus_validity_days', 'new_player_days',
    'target_user_id',
    # Reference General tab (priority, generated coupon length) and the
    # Abuse tab's three thresholds.
    'priority', 'coupon_length', 'affiliate_id', 'parent_bonus_id',
    'abuse_similarity_percent', 'abuse_deposited_days', 'abuse_played_days',
)
_BONUS_DATE_FIELDS = ('start_date', 'end_date')
_BONUS_TEXT_FIELDS = (
    'name', 'display_title', 'description', 'bonus_type', 'value_type',
    'credit_target', 'status', 'claim_method', 'scope',
    'redemption_type', 'payment_methods', 'comment',
)
_BONUS_BOOL_FIELDS = (
    'is_first_deposit', 'is_second_deposit', 'is_third_deposit', 'is_new_player_only',
    # Visibility toggles, separate from the `status` lifecycle.
    'is_published', 'is_public',
)


def _parse_dt(value):
    if not value:
        return None
    from django.utils.dateparse import parse_datetime
    dt = parse_datetime(value) if isinstance(value, str) else value
    if dt is not None and timezone.is_naive(dt):
        dt = timezone.make_aware(dt, timezone.get_current_timezone())
    return dt


def _normalise_promo(value):
    value = (value or '').strip().upper()
    return value or None


def _serialize_bonus(b: Bonus) -> dict:
    return {
        'id': b.id,
        'name': b.name,
        'display_title': b.display_title,
        'description': b.description,
        'bonus_type': b.bonus_type,
        'value_type': b.value_type,
        'value_amount': float(b.value_amount),
        'min_deposit': float(b.min_deposit),
        'max_bonus_cap': float(b.max_bonus_cap) if b.max_bonus_cap is not None else None,
        'referrer_reward': float(b.referrer_reward),
        'wagering_multiplier': float(b.wagering_multiplier),
        'credit_target': b.credit_target,
        'status': b.status,
        'claim_method': b.claim_method,
        'is_first_deposit': b.is_first_deposit,
        'is_second_deposit': b.is_second_deposit,
        'is_third_deposit': b.is_third_deposit,
        'is_new_player_only': b.is_new_player_only,
        'new_player_days': b.new_player_days,
        'scope': b.scope,
        'target_user_id': b.target_user_id,
        'provider_multipliers': [
            {
                'provider_id': r.provider_id,
                'provider': r.provider.name,
                'wagering_multiplier': float(r.wagering_multiplier),
            }
            for r in b.provider_rules.select_related('provider').all()
        ],
        'promo_code': b.promo_code,
        # Coupon redemption counters — how many players have used the code.
        'redeemed_count': (
            UserBonus.objects.filter(
                bonus_id=b.id, source=UserBonus.Source.PROMO
            ).exclude(status=UserBonus.Status.FORFEITED).count()
            if b.promo_code else 0
        ),
        'per_user_limit': b.per_user_limit,
        'total_budget': float(b.total_budget) if b.total_budget is not None else None,
        'total_awarded': float(b.total_awarded),
        'total_claims': b.total_claims,
        'bonus_validity_days': b.bonus_validity_days,
        'claim_min_balance': float(b.claim_min_balance) if b.claim_min_balance is not None else None,
        'claim_min_wagering': float(b.claim_min_wagering) if b.claim_min_wagering is not None else None,
        'claim_min_deposit_total': (
            float(b.claim_min_deposit_total) if b.claim_min_deposit_total is not None else None
        ),
        # Reference Create Bonus wizard fields.
        'priority': b.priority,
        'coupon_length': b.coupon_length,
        'is_published': b.is_published,
        'is_public': b.is_public,
        'affiliate_id': b.affiliate_id,
        'parent_bonus_id': b.parent_bonus_id,
        'comment': b.comment,
        'redemption_type': b.redemption_type,
        'redemption_amount': (
            float(b.redemption_amount) if b.redemption_amount is not None else None
        ),
        'max_redeemable_value': (
            float(b.max_redeemable_value) if b.max_redeemable_value is not None else None
        ),
        'payment_methods': b.payment_methods,
        'abuse_similarity_percent': b.abuse_similarity_percent,
        'abuse_deposited_days': b.abuse_deposited_days,
        'abuse_played_days': b.abuse_played_days,
        'budget_remaining': (
            float(b.total_budget - b.total_awarded) if b.total_budget is not None else None
        ),
        'start_date': b.start_date.isoformat() if b.start_date else None,
        'end_date': b.end_date.isoformat() if b.end_date else None,
        'created_at': b.created_at.isoformat(),
    }


def list_admin_bonuses() -> list[dict]:
    return [_serialize_bonus(b) for b in Bonus.objects.order_by('-created_at')]


def bonus_stats() -> dict:
    """Top-line numbers for the Bonuses page header."""
    active = Bonus.objects.filter(status=Bonus.Status.ACTIVE).count()
    awarded = Bonus.objects.aggregate(t=Sum('total_awarded'))['t'] or 0
    claims = Bonus.objects.aggregate(t=Sum('total_claims'))['t'] or 0
    return {
        'total': Bonus.objects.count(),
        'active': active,
        'total_awarded': float(awarded),
        'total_claims': int(claims),
    }


def _clean_bonus_payload(data: dict) -> dict:
    """Coerce an incoming bonus payload to typed model kwargs (create + update)."""
    updates: dict = {}
    for key in _BONUS_TEXT_FIELDS:
        if key in data:
            updates[key] = data[key] or None if key != 'name' else data[key]
    for key in _BONUS_DECIMAL_FIELDS:
        if key in data:
            updates[key] = Decimal(str(data[key])) if data[key] not in (None, '') else None
    for key in _BONUS_INT_FIELDS:
        if key in data:
            updates[key] = int(data[key]) if data[key] not in (None, '') else None
    # new_player_days is the "who counts as old" rule (0 = registered before
    # the bonus started, N = more than N days ago). It is non-nullable, so a
    # blank keeps the model default / current value rather than writing NULL.
    if 'new_player_days' in data:
        if updates['new_player_days'] is None:
            updates.pop('new_player_days')
        elif updates['new_player_days'] < 0:
            raise ValueError('Days since registration cannot be negative')
    for key in _BONUS_DATE_FIELDS:
        if key in data:
            updates[key] = _parse_dt(data[key])
    for key in _BONUS_BOOL_FIELDS:
        if key in data:
            updates[key] = bool(data[key])
    # A mass bonus must not keep a stale target pointing at one account.
    if updates.get('scope') == Bonus.Scope.MASS:
        updates['target_user_id'] = None
    if 'promo_code' in data:
        updates['promo_code'] = _normalise_promo(data['promo_code'])
    # How the bonus's affiliate list is read (see bonus_services.affiliate_rule_error).
    # Non-nullable, so a blank keeps the current value.
    if data.get('affiliate_rule'):
        rule = str(data['affiliate_rule']).strip().lower()
        if rule not in Bonus.AffiliateRule.values:
            raise ValueError('Affiliate rule must be "include" or "exclude"')
        updates['affiliate_rule'] = rule
    return updates


def create_bonus(data: dict) -> dict:
    payload = _clean_bonus_payload(data)
    # Required fields with sane fallbacks so a half-filled form still succeeds.
    payload.setdefault('bonus_type', 'manual')
    payload.setdefault('value_type', 'fixed')
    payload.setdefault('value_amount', Decimal('0'))
    payload.setdefault('status', 'draft')
    if not payload.get('name'):
        raise ValueError('Internal name is required')
    bonus = Bonus.objects.create(**payload)
    return {'id': bonus.id}


def update_bonus(bonus_id: int, data: dict) -> dict:
    updates = _clean_bonus_payload(data)
    # Counters are engine-owned; never let the panel overwrite them directly.
    updates.pop('total_awarded', None)
    if updates:
        Bonus.objects.filter(id=bonus_id).update(**updates, updated_at=timezone.now())
    return {'updated': True}


def delete_bonus(bonus_id: int) -> dict:
    """Remove a bonus definition. Awarded user_bonuses keep their history
    (bonus_id is set NULL by the FK), so player ledgers stay intact."""
    Bonus.objects.filter(id=bonus_id).delete()
    return {'deleted': True}


def duplicate_bonus(bonus_id: int) -> dict:
    """Clone a bonus as a fresh draft — the fast way to spin up a variant."""
    src = Bonus.objects.get(id=bonus_id)
    src.pk = None
    src.id = None
    src.name = f'{src.name}_copy'
    src.status = Bonus.Status.DRAFT
    src.promo_code = None
    src.total_awarded = Decimal('0')
    src.total_claims = 0
    src.save()
    return {'id': src.id}


def _resolve_player_id(member_or_id) -> int:
    """Resolve an admin-facing Member ID (username) or internal pk to a player id.

    The Users panel shows ``username`` as Member ID (e.g. 10000011). Admins paste
    that into grant forms; looking up only by pk would miss them. Prefer username,
    then fall back to the numeric primary key.
    """
    raw = str(member_or_id).strip()
    if not raw:
        raise ValueError('Player account not found')
    player = User.objects.filter(username=raw, role=User.Role.USER).only('id').first()
    if player:
        return player.id
    try:
        uid = int(raw)
    except (TypeError, ValueError) as exc:
        raise ValueError('Player account not found') from exc
    if User.objects.filter(id=uid, role=User.Role.USER).exists():
        return uid
    raise ValueError('Player account not found')


def grant_bonus_to_user(bonus_id: int, user_id, admin_id: int, amount=None, notes: str = '') -> dict:
    """Manual grant: issue a bonus to a player from the panel.

    Like every other award this lands as a pending reward carrying the bonus's
    wagering requirement — it reaches the player's withdrawable balance once
    they clear it, not on grant. ``amount`` overrides the configured value (for
    one-off goodwill credits). ``user_id`` accepts Member ID (username) or pk.
    """
    bonus = Bonus.objects.get(id=bonus_id)
    resolved_user_id = _resolve_player_id(user_id)
    credited = Decimal(str(amount)) if amount not in (None, '') else bonus.value_amount
    awarded = bonus_services._award_bonus(
        user_id=resolved_user_id,
        bonus=bonus,
        amount=credited,
        source=UserBonus.Source.MANUAL,
        granted_by=admin_id,
        notes=notes or f'Manual grant: {bonus.display_title or bonus.name}',
    )
    if not awarded:
        raise ValueError('Amount must be greater than zero')
    return {'granted': True, 'amount': float(awarded.amount), 'user_id': resolved_user_id}


def set_bonus_provider_multipliers(bonus_id: int, rules: list[dict]) -> dict:
    """Replace a bonus's per-provider wagering multipliers.

    ``rules`` is [{provider_id, wagering_multiplier}, ...]. Providers left out
    fall back to the bonus's flat ``wagering_multiplier``; passing an empty list
    clears all overrides. Existing pending bonuses pick the new rates up on
    their next bet — targets are evaluated per callback, not frozen at award.
    """
    bonus = Bonus.objects.get(id=bonus_id)
    cleaned = []
    for rule in rules or []:
        provider_id = int(rule['provider_id'])
        multiplier = Decimal(str(rule['wagering_multiplier']))
        if multiplier < 0:
            raise ValueError('Wagering multiplier cannot be negative')
        if not GameProvider.objects.filter(id=provider_id).exists():
            raise ValueError(f'Unknown provider {provider_id}')
        cleaned.append((provider_id, multiplier))

    with tenant_atomic():
        keep = [pid for pid, _ in cleaned]
        BonusProvider.objects.filter(bonus_id=bonus.id).exclude(provider_id__in=keep).delete()
        for provider_id, multiplier in cleaned:
            BonusProvider.objects.update_or_create(
                bonus_id=bonus.id,
                provider_id=provider_id,
                defaults={'wagering_multiplier': multiplier},
            )
    return {'bonus_id': bonus.id, 'rules': len(cleaned)}


def generate_coupon_code(length: int = 8, prefix: str = '') -> dict:
    """Mint an unused coupon code for the Add/Edit bonus form.

    Uses an unambiguous alphabet (no O/0, I/1) so a code read off a banner or
    told over the phone cannot be mistyped. Uniqueness is checked against
    existing campaigns, and the column carries a UNIQUE key as the real guard.
    """
    alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
    prefix = (prefix or '').strip().upper()
    length = max(4, min(int(length or 8), 20))
    for _ in range(20):
        code = prefix + ''.join(secrets.choice(alphabet) for _ in range(length))
        if not Bonus.objects.filter(promo_code=code).exists():
            return {'code': code}
    raise ValueError('Could not generate a free coupon code, try again')


def list_coupon_redemptions(bonus_id: int | None = None, limit: int | None = None) -> list[dict]:
    """Who redeemed a coupon code, when, and for how much.

    Drives the Bonuses page "Coupon redemptions" tab. Scoped to promo-sourced
    awards so manual grants and automatic joining bonuses stay out of it.
    """
    qs = (
        UserBonus.objects.filter(source=UserBonus.Source.PROMO)
        .select_related('user', 'bonus')
        .order_by('-created_at')
    )
    if bonus_id:
        qs = qs.filter(bonus_id=bonus_id)
    return [
        {
            'id': ub.id,
            'user_id': ub.user_id,
            'username': ub.user.username,
            'bonus': (ub.bonus.display_title or ub.bonus.name) if ub.bonus else '—',
            'code': ub.bonus.promo_code if ub.bonus else None,
            'amount': float(ub.amount),
            'status': ub.status,
            'wagering_required': float(ub.wagering_required),
            'wagering_completed': float(ub.wagering_completed),
            'redeemed_at': ub.created_at.isoformat(),
        }
        for ub in (qs if limit is None else qs[:limit])
    ]


def list_issued_bonuses(bonus_id: int | None = None, limit: int | None = None) -> list[dict]:
    """Awarded-bonus ledger for the panel — optionally filtered to one campaign."""
    qs = UserBonus.objects.select_related('user', 'bonus').order_by('-created_at')
    if bonus_id:
        qs = qs.filter(bonus_id=bonus_id)
    return [
        {
            'id': ub.id,
            'user_id': ub.user_id,
            'username': ub.user.username,
            'bonus': (ub.bonus.display_title or ub.bonus.name) if ub.bonus else (ub.notes or '—'),
            'amount': float(ub.amount),
            'source': ub.source,
            'status': ub.status,
            'credit_target': ub.credit_target,
            'wagering_required': float(ub.wagering_required),
            'wagering_completed': float(ub.wagering_completed),
            'created_at': ub.created_at.isoformat(),
        }
        for ub in (qs if limit is None else qs[:limit])
    ]


def revoke_user_bonus(user_bonus_id: int) -> dict:
    """Forfeit an awarded bonus that has not cleared its wagering yet.

    Bonuses are credited into ``bonus_balance`` the moment they are awarded, so
    revoking one has to claw that credit back — capped at whatever is actually
    left in the bucket, since a player who already staked part of it holds less
    than the face amount and the wallet must never go negative. Legacy 'locked'
    grants additionally carried a wallet-level wagering requirement, which is
    released with them. Completed grants have been converted into withdrawable
    money and are never touched."""
    with tenant_atomic():
        ub = UserBonus.objects.select_for_update().get(id=user_bonus_id)
        if ub.status not in (UserBonus.Status.PENDING, UserBonus.Status.ACTIVE):
            raise ValueError('Only bonuses that have not paid out can be revoked')
        if ub.credit_target == Bonus.CreditTarget.BONUS:
            wallet = Wallet.objects.select_for_update().filter(
                user_id=ub.user_id
            ).first()
            if wallet is not None:
                clawback = min(ub.amount, max(wallet.bonus_balance, Decimal('0')))
                wallet.bonus_balance -= clawback
                if ub.award_mode == UserBonus.AwardMode.LOCKED:
                    wallet.wagering_balance = max(
                        Decimal('0'), wallet.wagering_balance - ub.wagering_required
                    )
                wallet.save(update_fields=[
                    'bonus_balance', 'wagering_balance', 'updated_at',
                ])
        ub.status = UserBonus.Status.FORFEITED
        ub.save(update_fields=['status', 'updated_at'])
    return {'revoked': True}


# --- Home banners and promotion posters -------------------------------------
# Both are admin-managed image cards with the same fields: an image, optional
# link, and a layout (CARD_LAYOUTS) that either shows the image alone or splits
# the card, image one side and heading / description / button the other.

_CARD_FIELDS = {
    'title', 'image_url', 'link_url', 'layout', 'description', 'button_text',
    'sort_order', 'status',
}


def _card_layout(value) -> str:
    """Admin-chosen card layout; blank means the original full-width image."""
    layout = (value or 'poster').strip()
    if layout not in CARD_LAYOUTS:
        raise ValueError(
            f'Unknown layout "{layout}". Use one of: {", ".join(CARD_LAYOUTS)}'
        )
    return layout


def _serialize_card(c) -> dict:
    return {
        'id': c.id,
        'title': c.title,
        'image_url': c.image_url,
        'link_url': c.link_url,
        'layout': c.layout or 'poster',
        'description': c.description,
        'button_text': c.button_text,
        'sort_order': c.sort_order,
        'status': c.status,
        'created_at': c.created_at.isoformat() if c.created_at else None,
    }


def _card_create_fields(data: dict) -> dict:
    return {
        'title': (data.get('title') or None),
        'image_url': data['image_url'],
        'link_url': (data.get('link_url') or None),
        'layout': _card_layout(data.get('layout')),
        'description': ((data.get('description') or '').strip() or None),
        'button_text': ((data.get('button_text') or '').strip() or None),
        'sort_order': int(data.get('sort_order', 0) or 0),
        'status': data.get('status', 'draft'),
    }


def _card_updates(data: dict) -> dict:
    """The PATCH body's known fields, normalised: blank optional text becomes
    NULL, layout is validated, sort_order is an int. Fields the body leaves out
    are untouched (the list's ↑ ↓ arrows send only sort_order)."""
    updates = {k: v for k, v in data.items() if k in _CARD_FIELDS}
    for key in ('description', 'button_text'):
        if key in updates and isinstance(updates[key], str):
            updates[key] = updates[key].strip()
    for key in ('title', 'link_url', 'description', 'button_text'):
        if key in updates and not updates[key]:
            updates[key] = None
    if 'layout' in updates:
        updates['layout'] = _card_layout(updates['layout'])
    if 'sort_order' in updates:
        updates['sort_order'] = int(updates['sort_order'] or 0)
    return updates


def list_admin_banners() -> list[dict]:
    return [
        _serialize_card(b)
        for b in Banner.objects.order_by('sort_order', 'id')
    ]


def create_banner(data: dict) -> dict:
    banner = Banner.objects.create(**_card_create_fields(data))
    return {'id': banner.id}


def update_banner(banner_id: int, data: dict) -> dict:
    updates = _card_updates(data)
    if updates:
        Banner.objects.filter(id=banner_id).update(**updates)
    return {'updated': True}


def delete_banner(banner_id: int) -> dict:
    Banner.objects.filter(id=banner_id).delete()
    return {'deleted': True}


def list_admin_promotion_posters() -> list[dict]:
    return [
        _serialize_card(p)
        for p in PromotionPoster.objects.order_by('sort_order', 'id')
    ]


def create_promotion_poster(data: dict) -> dict:
    poster = PromotionPoster.objects.create(**_card_create_fields(data))
    return {'id': poster.id}


def update_promotion_poster(poster_id: int, data: dict) -> dict:
    updates = _card_updates(data)
    if updates:
        PromotionPoster.objects.filter(id=poster_id).update(**updates)
    return {'updated': True}


def delete_promotion_poster(poster_id: int) -> dict:
    PromotionPoster.objects.filter(id=poster_id).delete()
    return {'deleted': True}


def _serialize_faq(f: Faq) -> dict:
    return {
        'id': f.id,
        'question': f.question,
        'answer': f.answer,
        'sort_order': f.sort_order,
        'status': f.status,
        'created_at': f.created_at.isoformat() if f.created_at else None,
    }


def list_admin_faqs() -> list[dict]:
    return [
        _serialize_faq(f)
        for f in Faq.objects.order_by('sort_order', 'id')
    ]


def create_faq(data: dict) -> dict:
    question = (data.get('question') or '').strip()
    answer = (data.get('answer') or '').strip()
    if not question:
        raise ValueError('Question is required')
    if not answer:
        raise ValueError('Answer is required')
    faq = Faq.objects.create(
        question=question,
        answer=answer,
        sort_order=int(data.get('sort_order', 0) or 0),
        status=data.get('status', 'active'),
    )
    return {'id': faq.id}


def update_faq(faq_id: int, data: dict) -> dict:
    allowed = {'question', 'answer', 'sort_order', 'status'}
    updates = {k: v for k, v in data.items() if k in allowed}
    for key in ('question', 'answer'):
        if key in updates:
            value = (updates[key] or '').strip()
            if not value:
                raise ValueError(f'{key.capitalize()} cannot be empty')
            updates[key] = value
    if 'sort_order' in updates:
        updates['sort_order'] = int(updates['sort_order'] or 0)
    if updates:
        Faq.objects.filter(id=faq_id).update(**updates)
    return {'updated': True}


def delete_faq(faq_id: int) -> dict:
    Faq.objects.filter(id=faq_id).delete()
    return {'deleted': True}


def list_platform_settings() -> list[dict]:
    return [
        {
            'key': s.setting_key,
            'value': s.setting_value,
            'updated_at': s.updated_at.isoformat(),
        }
        for s in PlatformSetting.objects.order_by('setting_key')
    ]


def update_platform_setting(key: str, value) -> dict:
    PlatformSetting.objects.update_or_create(
        setting_key=key,
        defaults={'setting_value': value},
    )
    return {'updated': True}


def wallet_adjustment(
    user_id: int,
    amount,
    notes: str,
    category: str,
    admin_id: int | None = None,
    ip: str | None = None,
    source: str = ManualWalletAdjustment.Source.CONSOLE,
) -> dict:
    """Add to or deduct from one of a player's wallets by hand.

    ``category`` is mandatory and never defaulted. Real Money moves
    main_balance and Bonus Money moves bonus_balance; each is booked under its
    own ledger type and marker (see core.wallet_adjustments), so the two
    balances and every report built on them stay apart. The admin responsible
    is kept on a ``manual_wallet_adjustments`` row beside the ledger row.
    """
    category = wallet_adjustments.normalize_category(category)
    meta = wallet_adjustments.CATEGORIES[category]
    wallet_label = meta['label']
    try:
        delta = Decimal(str(amount))
    except (ArithmeticError, TypeError, ValueError) as exc:
        raise ValueError('Enter a valid amount') from exc
    if not delta.is_finite() or not delta:
        raise ValueError('Enter an amount greater than zero')
    if delta != delta.quantize(Decimal('0.01')):
        raise ValueError('Amounts have at most two decimal places')
    field = meta['field']
    with tenant_atomic():
        wallet = Wallet.objects.select_for_update().get(user_id=user_id)
        before = getattr(wallet, field)
        after = before + delta
        if after < 0:
            raise ValueError(
                f'Insufficient {wallet_label} balance: {before:,.2f} available'
            )
        setattr(wallet, field, after)
        wallet.save(update_fields=[field, 'updated_at'])
        # Signed on purpose: the profile's cashier tables show a credit under
        # Deposits and a debit under Withdraws, and the direction is only
        # recoverable from the amount now that it is no longer abs()'d.
        tx = Transaction.objects.create(
            user_id=user_id,
            type=meta['tx_type'],
            amount=delta,
            status=Transaction.Status.COMPLETED,
            payment_method=meta['marker'],
            notes=(notes or '').strip() or f'Manual {wallet_label} adjustment: {delta:+}',
        )
        wallet_adjustments.record(
            tx, category=category, before=before, after=after,
            admin_id=admin_id, source=source, ip=ip,
        )
    try:
        file_log_store.append(file_log_store.ADMIN_AUDIT, {
            'admin_id': admin_id,
            'action': 'wallet.manual_adjustment',
            'entity_type': 'user',
            'entity_id': user_id,
            'before_value': {'wallet': wallet_label, 'balance': str(before)},
            'after_value': {
                'wallet': wallet_label,
                'balance': str(after),
                'amount': str(delta),
                'transaction_id': tx.id,
                'notes': tx.notes,
            },
            'ip_address': ip,
        })
    except Exception:  # auditing must never undo a committed adjustment
        logger.exception('admin audit write failed for wallet adjustment %s', tx.id)
    return {
        'transaction_id': tx.id,
        'category': category,
        'category_label': wallet_label,
        # The key the console read before the category existed.
        'balance_type': 'bonus' if category == wallet_adjustments.BONUS_MONEY else 'main',
        'amount': float(delta),
        'previous_balance': float(before),
        'new_balance': float(after),
    }


# --------------------------------------------------------------------------- #
# Manage Admin — staff accounts
# --------------------------------------------------------------------------- #


# Console users sign in with an email stored on `username`. The seeded owner
# account keeps its short username; a value without "@" is only accepted when
# it is that existing login left unchanged.
_EMAIL_RE = re.compile(r'^[^@\s]+@[^@\s]+\.[^@\s]+$')
_LOGIN_MAX = 255


def _role_names(staff_rows) -> dict:
    ids = [a.staff_group_id for a in staff_rows if a.staff_group_id]
    if not ids:
        return {}
    return dict(StaffGroup.objects.filter(id__in=ids).values_list('id', 'name'))


def _serialize_staff(a: User, role_names: dict | None = None) -> dict:
    role_name = None
    if a.staff_group_id:
        if role_names is not None:
            role_name = role_names.get(a.staff_group_id)
        else:
            role_name = (
                StaffGroup.objects.filter(id=a.staff_group_id)
                .values_list('name', flat=True)
                .first()
            )
        if not role_name:
            role_name = 'Unknown role'
    return {
        'id': a.id,
        'username': a.username,
        # The settings screen labels this Email. It is the login identity.
        'email': a.username,
        'full_name': a.full_name,
        'phone': a.phone,
        'role': a.role,
        'staff_group_id': a.staff_group_id,
        'role_name': role_name,
        'account_status': a.account_status,
        'is_active': a.account_status == User.AccountStatus.ACTIVE,
        'last_login_at': a.last_login_at.isoformat() if a.last_login_at else None,
        'created_at': a.created_at.isoformat(),
    }


def list_admin_users_list() -> list[dict]:
    staff = list(
        User.objects.filter(role=User.Role.ADMIN).order_by('full_name', 'username')
    )
    names = _role_names(staff)
    return [_serialize_staff(a, names) for a in staff]


def _get_staff(staff_id: int) -> User:
    staff = User.objects.filter(id=staff_id, role=User.Role.ADMIN).first()
    if not staff:
        raise ValueError('Admin account not found')
    return staff


def _check_role(role: str | None) -> None:
    """A product has one kind of console account, so 'admin' is the only role.

    What the account is allowed to do is the staff group assigned separately,
    not this column.
    """
    if role and role != User.Role.ADMIN:
        raise ValueError('Role must be admin')


def _clean_status(value: str) -> str:
    allowed = {choice.value for choice in User.AccountStatus}
    if value not in allowed:
        raise ValueError('Choose a valid status')
    return value


def _login_identity(data: dict, *, previous: str | None = None):
    """The sign-in value from a create/edit payload.

    Returns None when the caller did not send one (leave the current login).
    Settings sends `email`. Manage Admin still sends `username`.
    """
    if 'email' in data:
        login = str(data.get('email') or '').strip()
        missing = 'Email is required'
        email_mode = True
    elif 'username' in data:
        login = str(data.get('username') or '').strip()
        missing = 'Username is required'
        email_mode = False
    else:
        return None
    if not login:
        raise ValueError(missing)
    unchanged_legacy = bool(
        email_mode and previous and login == previous and '@' not in previous
    )
    if not unchanged_legacy and (email_mode or '@' in login):
        if '@' not in login:
            raise ValueError('A valid email address is required')
        login = login.lower()
        if not _EMAIL_RE.match(login):
            raise ValueError('A valid email address is required')
    if len(login) > _LOGIN_MAX:
        raise ValueError('Email must be 255 characters or fewer')
    return login


def _apply_name(staff: User, data: dict, *, email_mode: bool) -> None:
    if 'full_name' not in data and 'name' not in data:
        return
    raw = data.get('full_name') if 'full_name' in data else data.get('name')
    name = str(raw or '').strip()
    if email_mode and not name:
        raise ValueError('Name is required')
    staff.full_name = name or None


def _apply_group(staff: User, data: dict) -> None:
    """Assign the permission role. Omitted key leaves the current group."""
    if 'staff_group_id' not in data:
        return
    raw = data.get('staff_group_id')
    if raw in (None, '', 0, '0'):
        staff.staff_group_id = None
        return
    try:
        group_id = int(raw)
    except (TypeError, ValueError):
        raise ValueError('Choose a role')
    if not StaffGroup.objects.filter(id=group_id).exists():
        raise ValueError('That role no longer exists')
    staff.staff_group_id = group_id


def _save_staff(staff: User) -> None:
    try:
        staff.save()
    except DataError as exc:
        # 1406 = data too long. Happens when this build expects a wider
        # username column than the live table has.
        code = exc.args[0] if exc.args and isinstance(exc.args[0], int) else None
        if code == 1406 or 'Data too long' in str(exc):
            raise ValueError(
                'That email is longer than the login column allows. '
                'Run: python manage.py ensure_staff_login_column'
            ) from exc
        raise


def _taken_message(login: str) -> str:
    if '@' in login:
        return 'That email is already in use'
    return 'That username is already taken'


def create_staff(data: dict) -> dict:
    """Create an admin account. Every admin can manage the console accounts."""
    email_mode = 'email' in data
    login = _login_identity(data)
    if not login:
        raise ValueError('Email is required' if email_mode else 'Username is required')
    password = data.get('password') or ''
    if len(password) < 8:
        raise ValueError('Password must be at least 8 characters')
    _check_role(data.get('role'))
    if User.objects.filter(username__iexact=login).exists():
        raise ValueError(_taken_message(login))
    status = User.AccountStatus.ACTIVE
    if data.get('account_status'):
        status = _clean_status(data['account_status'])
    staff = User(
        username=login,
        role=User.Role.ADMIN,
        account_status=status,
        password_hash=hash_password(password),
    )
    _apply_name(staff, data, email_mode=email_mode)
    _apply_group(staff, data)
    _save_staff(staff)
    return _serialize_staff(staff)


def update_staff(staff_id: int, data: dict, actor_id: int) -> dict:
    """Change an admin's status, role, email, or password."""
    staff = _get_staff(staff_id)

    _check_role(data.get('role'))
    if 'account_status' in data and data['account_status']:
        status = _clean_status(data['account_status'])
        if staff.id == actor_id and status != User.AccountStatus.ACTIVE:
            raise ValueError('You cannot deactivate your own account')
        staff.account_status = status
    login = _login_identity(data, previous=staff.username)
    if login is not None and login != staff.username:
        if User.objects.filter(username__iexact=login).exclude(id=staff.id).exists():
            raise ValueError(_taken_message(login))
        staff.username = login
    _apply_name(staff, data, email_mode='email' in data)
    _apply_group(staff, data)
    password_changed = bool(data.get('password'))
    if password_changed:
        if len(data['password']) < 8:
            raise ValueError('Password must be at least 8 characters')
        staff.password_hash = hash_password(data['password'])

    _assert_admin_remains(staff)
    _assert_actor_keeps_access(staff, actor_id)
    token = None
    with tenant_atomic():
        _save_staff(staff)
        if password_changed:
            # A new password signs the account out of every device. Someone
            # changing their own stays signed in here: the console swaps in
            # this token for the one that just stopped working.
            if _is_actor(staff, actor_id):
                token = start_admin_session(staff)
            else:
                end_admin_sessions(staff)
    result = _serialize_staff(staff)
    if token:
        result['token'] = token
    return result


def _is_actor(staff: User, actor_id) -> bool:
    try:
        return int(actor_id) == staff.id
    except (TypeError, ValueError):
        return False


def _assert_actor_keeps_access(staff: User, actor_id: int) -> None:
    """The person saving must not take Users & Roles away from themselves."""
    if not _is_actor(staff, actor_id) or not staff.staff_group_id:
        return
    keeps = StaffGroupPermission.objects.filter(
        group_id=staff.staff_group_id, module='access', permission='view',
    ).exists()
    if not keeps:
        raise ValueError('Keep Users & Roles on your own role, or choose Full access')


def access_for_admin(admin_id) -> dict:
    """What the signed-in console account is allowed to open.

    No role means full access — that is the seeded owner, and any account
    created before roles existed. An inactive role grants nothing.

    Always read from live: console staff and roles only exist there, including
    while the console is working in the Demo section's database.
    """
    staff = User.objects.using(LIVE_DB_ALIAS).filter(id=admin_id, role=User.Role.ADMIN).first()
    if not staff or not staff.staff_group_id:
        return {'unrestricted': True, 'role': None, 'permissions': []}
    group = StaffGroup.objects.using(LIVE_DB_ALIAS).filter(id=staff.staff_group_id).first()
    if not group or not group.is_active:
        return {
            'unrestricted': False,
            'role': group.name if group else None,
            'permissions': [],
        }
    return {
        'unrestricted': False,
        'role': group.name,
        'permissions': [
            {'module': p.module, 'permission': p.permission}
            for p in StaffGroupPermission.objects.using(LIVE_DB_ALIAS).filter(group_id=group.id)
        ],
    }


def admin_has_grant(admin_id, module: str, permission: str) -> bool:
    """Whether the console account may do ``permission`` on ``module``.

    Same rules as :func:`access_for_admin`: no role is full access, an
    inactive role grants nothing.
    """
    access = access_for_admin(admin_id)
    return access['unrestricted'] or any(
        p['module'] == module and p['permission'] == permission
        for p in access['permissions']
    )


def delete_staff(staff_id: int, actor_id: int) -> dict:
    if staff_id == actor_id:
        raise ValueError('You cannot delete your own account')
    staff = _get_staff(staff_id)
    if _active_admins().count() <= 1:
        raise ValueError('The last admin cannot be removed')
    staff.delete()
    return {'deleted': True}


def _active_admins():
    return User.objects.filter(
        role=User.Role.ADMIN, account_status=User.AccountStatus.ACTIVE
    )


def _assert_admin_remains(staff: User) -> None:
    """Refuse an edit that would leave the product with no active admin."""
    if staff.account_status != User.AccountStatus.ACTIVE and (
        not _active_admins().exclude(id=staff.id).exists()
    ):
        raise ValueError('At least one active admin must remain')


def get_dashboard_charts(days: int = 7) -> dict:
    """Time-series + breakdowns to power the dashboard visualisations."""
    today = timezone.localdate()
    first_day = today - timedelta(days=days - 1)
    # The window as datetimes, so the database can range-scan the indexed
    # column. One grouped query per figure for the whole window, rather than
    # four DATE(column) = day scans for every day.
    tz = timezone.get_current_timezone()
    window = (
        timezone.make_aware(datetime.combine(first_day, time.min), tz),
        timezone.make_aware(datetime.combine(today + timedelta(days=1), time.min), tz),
    )

    def completed_per_day(kind):
        return {
            row['day']: row['total']
            for row in (
                Transaction.objects.filter(
                    created_at__gte=window[0],
                    created_at__lt=window[1],
                    type=kind,
                    status=Transaction.Status.COMPLETED,
                )
                .annotate(day=TruncDate('created_at'))
                .values('day')
                .annotate(total=Sum('amount'))
                .order_by()
            )
        }

    def players_per_day(column):
        return {
            row['day']: row['n']
            for row in (
                User.objects.filter(
                    role=User.Role.USER,
                    **player_scope(),
                    **{f'{column}__gte': window[0], f'{column}__lt': window[1]},
                )
                .annotate(day=TruncDate(column))
                .values('day')
                .annotate(n=Count('id'))
                .order_by()
            )
        }

    deposits = completed_per_day(Transaction.TxType.DEPOSIT)
    withdrawals = completed_per_day(Transaction.TxType.WITHDRAWAL)
    signups = players_per_day('created_at')
    # Players seen that day, keyed off their last login timestamp.
    active_players = players_per_day('last_login_at')

    series = []
    for offset in range(days - 1, -1, -1):
        day = today - timedelta(days=offset)
        series.append({
            'date': day.isoformat(),
            'label': day.strftime('%a'),
            'deposits': float(deposits.get(day) or 0),
            'withdrawals': float(withdrawals.get(day) or 0),
            'signups': signups.get(day, 0),
            'activePlayers': active_players.get(day, 0),
        })

    # Bet volume by category comes from the real wager rounds (GameRound), not
    # the legacy Bet table the live aggregator flow never writes to.
    category_rows = (
        GameRound.objects.values('game__category')
        .annotate(count=Count('id'), volume=Sum('bet_amount'))
        .order_by('-count')
    )
    categories = [
        {
            'category': row['game__category'] or 'unknown',
            'count': row['count'],
            'volume': float(row['volume'] or 0),
        }
        for row in category_rows
        if row['game__category']
    ]

    status_rows = (
        User.objects.filter(role=User.Role.USER, **player_scope())
        .values('account_status')
        .annotate(count=Count('id'))
    )
    user_status = {row['account_status']: row['count'] for row in status_rows}

    return {
        'series': series,
        'categories': categories,
        'userStatus': user_status,
        'pendingWithdrawals': Transaction.objects.filter(
            type=Transaction.TxType.WITHDRAWAL,
            status__in=[Transaction.Status.PENDING, Transaction.Status.PROCESSING],
        ).count(),
        'pendingDeposits': Transaction.objects.filter(
            type=Transaction.TxType.DEPOSIT,
            status=Transaction.Status.PENDING,
        ).count(),
    }


def get_recent_activity(limit: int = 12) -> list[dict]:
    txs = (
        Transaction.objects.select_related('user')
        .order_by('-created_at')[:limit]
    )
    return [
        {
            'id': t.id,
            'type': t.type,
            'amount': float(t.amount),
            'status': t.status,
            'username': t.user.username,
            'full_name': t.user.full_name,
            'created_at': t.created_at.isoformat(),
        }
        for t in txs
    ]


# --------------------------------------------------------------------------- #
# Bet history (admin view)
# --------------------------------------------------------------------------- #

def list_bet_history(
    limit: int = 50,
    offset: int = 0,
    user_id: int | None = None,
    status: str | None = None,
    game_uid: str | None = None,
    date_from=None,
    date_to=None,
    search: str | None = None,
    game_type: str | None = None,
) -> dict:
    """Every player's play sessions, with the same pending-aware result the
    player sees. Launch-only sessions are excluded — they are not bets."""
    qs = GameSessionRepository.admin_queryset(
        user_id, status, game_uid, date_from, date_to, search, game_type
    )
    total = qs.count()
    sessions = GameSessionRepository.page(qs, limit, offset)
    # Opening balances for the whole page in one query — the session row only
    # stores the balance after its latest round.
    session_ids = [s.id for s in sessions]
    first_balances = GameSessionRepository.first_balances(session_ids)
    # Legacy split rounds are shown paired in the drill-down, so the Rounds
    # column has to count wagers rather than callbacks to match.
    double_counted = GameSessionRepository.payout_only_counts(session_ids)
    # Each player's current playable balance, one query for the page.
    wallets = {
        w.user_id: w
        for w in Wallet.objects.filter(user_id__in={s.user_id for s in sessions})
    }
    records = []
    for s in sessions:
        row = game_services.serialize_session(s, first_balances.get(s.id))
        extra = double_counted.get(s.id, 0)
        if extra:
            row['rounds'] = max(0, row['rounds'] - extra)
        row['user_id'] = s.user_id
        row['username'] = s.user.username
        row['full_name'] = s.user.full_name
        row['phone'] = s.user.phone
        wallet = wallets.get(s.user_id)
        row['wallet_balance'] = (
            float(WalletRepository.playable(wallet)) if wallet else None
        )
        records.append(row)

    # Summarise the SAME filtered set, so the headline figures describe the
    # rows on screen rather than the platform's all-time totals.
    totals = qs.aggregate(
        bet=Sum('total_bet'), win=Sum('total_win'), net=Sum('profit_loss')
    )
    return {
        'records': records,
        'total': total,
        'limit': limit,
        'offset': offset,
        'summary': {
            'total_bet': float(totals['bet'] or 0),
            'total_win': float(totals['win'] or 0),
            # Positive = the house is up (players' net P&L inverted).
            'gross_gaming_revenue': -float(totals['net'] or 0),
        },
    }


def _pair_legacy_split_rounds(rounds: list[dict]) -> list[dict]:
    """Fold a legacy stake row and its payout row into one wager.

    Settlement now merges a payout onto the stake it belongs to, so one wager is
    one row (see ``game_services._settle``). Rounds recorded before that landed
    are still stored as a pair sharing one ``game_round``: the stake
    (bet N / win 0, shown as a loss) and, seconds later, the payout
    (bet 0 / win M, shown as a pure win). Displayed as-is they read as two
    separate bets, neither showing what the wager actually did.

    Pairing them here keeps the fix to presentation — the stored rows are left
    untouched — and yields the same shape settlement produces today: the stake's
    amount and opening balance, the payout's closing balance and timestamp, and
    the real net. A stake with no payout (a plain loss) and a payout with no
    stake are both passed through unchanged.
    """
    by_round: dict[str, list[dict]] = {}
    for r in rounds:
        if r.get('game_round'):
            by_round.setdefault(r['game_round'], []).append(r)

    merged_ids: set = set()
    paired: dict[int, dict] = {}
    for group in by_round.values():
        if len(group) < 2:
            continue
        # Oldest first, so a stake is matched with the payout that followed it.
        ordered = sorted(group, key=lambda r: (r['created_at'], r['id']))
        stakes = [r for r in ordered if r['bet_amount'] > 0 and r['win_amount'] <= 0]
        payouts = [r for r in ordered if r['bet_amount'] <= 0 and r['win_amount'] > 0]
        for stake, payout in zip(stakes, payouts):
            combined = {
                **stake,
                'win_amount': payout['win_amount'],
                'profit_loss': payout['win_amount'] - stake['bet_amount'],
                # End state of the whole wager: where the payout left the wallet.
                'balance_after': payout['balance_after'],
                'settled_at': payout['settled_at'] or stake['settled_at'],
                'settle_status': payout['settle_status'],
                'result': (
                    'won'
                    if payout['win_amount'] - stake['bet_amount'] >= 0
                    else 'lost'
                ),
            }
            paired[stake['id']] = combined
            merged_ids.add(payout['id'])

    return [
        paired.get(r['id'], r) for r in rounds if r['id'] not in merged_ids
    ]


def get_bet_history_rounds(session_uid: str) -> dict:
    """Round-by-round drill-down for one session, for the admin panel."""
    session = GameSession.objects.select_related('game', 'user').filter(
        session_uid=session_uid
    ).first()
    if not session:
        raise ValueError('Session not found')
    raw_rounds = GameRoundRepository.list_for_session(session.id, limit=None)
    # Match, selection and odds live on the stake callback, not on the round.
    # The settlement report in bet history reads them from here.
    payload_by_serial, _remarks = _callback_maps_for_rounds(raw_rounds)
    rounds = []
    for r in raw_rounds:
        stake_serial = r.stake_serial or r.serial_number
        row = game_services.serialize_round(
            r, provider_bet_id(payload_by_serial.get(stake_serial))
        )
        detail = _aggregator_sports_detail(payload_by_serial.get(stake_serial))
        runs = detail.get('runs') if detail.get('runs') is not None else detail.get('line')
        if r.settle_status == GameRound.SettleStatus.PENDING:
            status = 'pending'
        elif r.win_amount > r.bet_amount:
            status = 'won'
        elif r.win_amount < r.bet_amount:
            status = 'lost'
        else:
            status = 'settled'
        row.update({
            'selection_name': detail.get('selection_name') or (f"Runs: {runs}" if runs is not None else None),
            'line': runs,
            'runs': runs,
            'event_name': detail.get('event_name'),
            'event_key': detail.get('event_key'),
            'sport': detail.get('sport'),
            'home': detail.get('home'),
            'away': detail.get('away'),
            'league': detail.get('league'),
            'market_name': detail.get('market_name'),
            'odds': detail.get('odds'),
            'side': detail.get('side'),
            'placed_at': detail.get('placed_at'),
            'winner': _aggregator_winner(status, detail, row.get('game_name')),
        })
        rounds.append(row)
    first_balance = GameSessionRepository.first_balances([session.id]).get(session.id)
    detail = game_services.serialize_session(session, first_balance)
    extra = GameSessionRepository.payout_only_counts([session.id]).get(session.id, 0)
    if extra:
        detail['rounds'] = max(0, detail['rounds'] - extra)
    detail['user_id'] = session.user_id
    detail['username'] = session.user.username
    detail['full_name'] = session.user.full_name
    detail['phone'] = session.user.phone
    # What the player holds now, so a manual result can preview where it
    # leaves the wallet. Changes land on the real balance.
    wallet = WalletRepository.get(session.user_id)
    detail['wallet_balance'] = float(WalletRepository.playable(wallet))
    detail['main_balance'] = float(wallet.main_balance) if wallet else None

    # A result can be set by hand on any stake, except one whose payout sits on
    # a separate legacy row (the same rule set_round_result enforces).
    split_payouts = {
        r['game_round'] for r in rounds
        if r['game_round'] and r['bet_amount'] <= 0 and r['win_amount'] > 0
    }
    paired = _pair_legacy_split_rounds(rounds)
    for r in paired:
        r['editable'] = r['bet_amount'] > 0 and r['game_round'] not in split_payouts
    return {'session': detail, 'rounds': paired}


def set_round_result(round_id: int, body: dict, admin_id) -> dict:
    """Set one round's result by hand from the bet-history drill-down.

    Returns the session's refreshed drill-down, plus what the change did to the
    player's wallet, so the console can redraw without a second request.
    """
    request = ManualResultRequest.parse(body)
    admin = (
        User.objects.filter(id=admin_id).values_list('username', flat=True).first()
        or f'admin #{admin_id}'
    )
    outcome = game_services.set_round_result(round_id, request, admin=admin)
    payload = (
        get_bet_history_rounds(outcome['session_uid'])
        if outcome['session_uid']
        else {'session': None, 'rounds': [outcome['round']]}
    )
    payload['applied'] = {
        'round_id': round_id,
        'wallet_change': outcome['wallet_change'],
        'balance': outcome['balance'],
    }
    return payload


# --------------------------------------------------------------------------- #
# Report export (CSV)
# --------------------------------------------------------------------------- #

def _d(value) -> str:
    return fmt_when(value) if value else ''


def resolve_player_ids(term: str) -> list[int]:
    """Resolve a free-text search term to the player ids it identifies.

    The reports filter used to match `username` exactly, so anything else an
    operator had to hand — a numeric id, a phone number — silently
    exported nothing. This accepts any of them:

      * the numeric player id
      * username (exact first, then partial)
      * phone (partial)
      * full name (partial)

    An exact id, username or phone wins on its own so a precise search
    never drags in look-alikes; only when nothing matches exactly does it fall
    back to a partial sweep. Returns [] when the term matches nobody, which
    callers must treat as "no rows" rather than "no filter".
    """
    term = (term or '').strip()
    if not term:
        return []

    players = User.objects.filter(role=User.Role.USER)

    # Exact identifiers first — these are unambiguous by definition.
    exact = Q(username=term) | Q(phone=term)
    if term.isdigit():
        exact |= Q(id=int(term))
    ids = list(players.filter(exact).values_list('id', flat=True))
    if ids:
        return ids

    # Nothing matched exactly, so widen to a partial sweep.
    partial = (
        Q(username__icontains=term)
        | Q(phone__icontains=term)
        | Q(full_name__icontains=term)
    )
    return list(players.filter(partial).values_list('id', flat=True))


def _apply_member_filter(qs, member_id, field='user_id'):
    """Narrow `qs` to the players `member_id` identifies.

    A term that matches nobody filters everything out — exporting the whole
    table because a search found nothing would be worse than an empty file.
    """
    if not member_id:
        return qs
    ids = resolve_player_ids(member_id)
    return qs.filter(**{f'{field}__in': ids})


class _PlayerIpLookup:
    """Most recent known IP per player, loaded once per export.

    Only sign-up and sign-in capture an address (``users.signup_ip`` and
    ``login_history.log``); money and play rows carry none of their own. So the
    IP column on every report is the player's latest login IP, falling back
    to the sign-up IP for a player who has not signed in since tracking
    began. One pass over the cached JSON-lines records keeps large exports from
    rescanning the file for every player.
    """

    def __init__(self):
        self._latest: dict | None = None

    def _load(self):
        latest = {}
        for row in file_log_store.records(
            file_log_store.LOGIN_HISTORY, newest_first=True,
        ):
            user_id = row.get('user_id')
            if user_id is not None and row.get('ip_address') and user_id not in latest:
                latest[user_id] = row.get('ip_address')
        self._latest = latest

    def __call__(self, user_id, signup_ip=None) -> str:
        if user_id is None:
            return ''
        if self._latest is None:
            self._load()
        return self._latest.get(user_id) or (signup_ip or '')


# Every report leads with the columns of the console page it mirrors, in that
# page's order and under its labels, so the download reads like the screen. A
# cell the page stacks two values in (name over username, game over category)
# becomes two columns, since a spreadsheet wants one value per cell. Columns
# only the report carries (ids, IP) follow after. Every time is IST, the zone
# the database stores (settings.TIME_ZONE), so each needs only one column.

def _shown(value) -> str:
    """An enum value the way the console prints it: bet_settlement -> Bet Settlement."""
    return str(value).replace('_', ' ').title() if value else ''


def _result_cells(pending: bool, profit_loss) -> tuple:
    """A console Result column as two cells: the player's signed P/L, then
    Win / Loss / Pending. The amount stays blank while pending, as the page
    shows no figure there, so summing the column counts settled play only."""
    if pending:
        return '', 'Pending'
    if profit_loss is None:
        return '', ''
    return profit_loss, 'Win' if profit_loss >= 0 else 'Loss'


def _transaction_result(row: dict) -> tuple:
    """The Transactions page's Result column, worked out the way the page does.

    Only a bet settlement (or a row noted "win" / "loss") has one. The round's
    own P/L wins when the settlement names its round; otherwise it is pieced
    together from the stake and the settled amount.
    """
    note = (row.get('notes') or '').strip().lower()
    if row['type'] != Transaction.TxType.BET_SETTLEMENT and note not in ('win', 'loss'):
        return '', ''
    pl = row.get('profit_loss')
    bet, win, amount = row.get('bet_amount'), row.get('win_amount'), row.get('amount')
    if pl is None:
        if win is not None and bet is not None:
            pl = win - bet
        elif bet is not None and amount is not None:
            if note == 'win':
                pl = amount - bet if amount > bet else amount
            else:
                pl = -bet
        elif amount is not None:
            pl = amount if note == 'win' else -amount
    elif note == 'loss' and pl > 0:
        pl = -pl
    if pl is None:
        return '', ''
    won = note != 'loss' and (note == 'win' or pl >= 0)
    return (abs(pl) if won else -abs(pl)), ('Win' if won else 'Loss')


def _runs_cell(runs):
    """A sports stake's runs line as one cell: a number where it is one, the
    lines joined when a multi-bet slip carries several, blank when none."""
    if runs is None or runs == '':
        return ''
    if isinstance(runs, (list, tuple)):
        return ', '.join(str(r) for r in runs)
    return _as_float(runs, str(runs))


def _parse_when(value):
    """A provider's timestamp string as a datetime, or None if it won't parse."""
    if not value:
        return None
    if isinstance(value, datetime):
        return value
    try:
        return datetime.fromisoformat(str(value).replace('Z', '+00:00'))
    except ValueError:
        return None


def _report_users(date_from, date_to, member_id=None):
    qs = User.objects.filter(role=User.Role.USER).select_related(
        'wallet', 'usersetting'
    ).order_by('-created_at')
    if member_id:
        qs = qs.filter(id__in=resolve_player_ids(member_id))
    if date_from:
        qs = qs.filter(created_at__date__gte=date_from)
    if date_to:
        qs = qs.filter(created_at__date__lte=date_to)
    header = [
        # Users page
        'Full name', 'Username', 'Mobile', 'Affiliate', 'Affiliate code',
        'Balance', 'Deposits', 'Bonus', 'W/D', 'Bet', 'Win', 'Loss',
        'Aff. earn', 'Casino', 'Cas. P/L', 'Sports', 'Sp. P/L',
        'Created', 'IP',
        # Report only
        'ID', 'Status', 'Bonus balance', 'Last login', 'Last login IP',
    ]
    ip_for = _PlayerIpLookup()

    def rows():
        # The page's own row builder, a chunk at a time — it totals deposits,
        # bets and P/L with one aggregate query per source for the users it is
        # handed, so the figures here are the ones on screen.
        for chunk in _iter_query_chunks(qs, 500):
            for u, p in zip(chunk, player_list_rows(chunk)):
                yield [
                    u.full_name, u.username, u.phone,
                    p['affiliate_name'] or p['agent_name'] or '',
                    (p['affiliate_code'] or '') if p['affiliate_name'] else '',
                    p['main_balance'], p['deposits'], p['bonus_given'],
                    p['withdrawals'], p['total_bet'], p['winning'], p['loss'],
                    p['affiliate_earning'], p['casino_bet'], p['casino_pl'],
                    p['sports_bet'], p['sports_pl'],
                    _d(u.created_at), u.signup_ip or '',
                    u.id, _shown(u.account_status), p['bonus_balance'],
                    _d(u.last_login_at), ip_for(u.id, u.signup_ip),
                ]

    return header, rows()


def _report_transactions(date_from, date_to, member_id=None):
    qs = Transaction.objects.select_related('user').order_by('-created_at')
    qs = _apply_member_filter(qs, member_id)
    if date_from:
        qs = qs.filter(created_at__date__gte=date_from)
    if date_to:
        qs = qs.filter(created_at__date__lte=date_to)
    header = [
        # Transactions page
        'Full name', 'Username', 'Bet Id', 'Provider', 'Game Name',
        'Category', 'Type', 'Adjustment Wallet', 'Adjusted by', 'Balance Before',
        'Bet Amount', 'Balance After', 'Result', 'Outcome', 'Description', 'Status',
        'Created', 'Settled',
        # Report only
        'ID', 'User ID', 'IP address', 'Amount', 'Currency', 'Method',
        'Reference',
    ]
    ip_for = _PlayerIpLookup()

    def rows():
        for chunk in _iter_query_chunks(qs, 500):
            # Game, stake and balances behind the chunk's settlements in one
            # query — the lookup that fills those columns on the page.
            games = _transaction_games(chunk)
            admins = wallet_adjustments.adjusted_by(
                t.id for t in chunk if wallet_adjustments.category_of(t)
            )
            for t in chunk:
                row = _serialize_transaction(t, games=games)
                result, outcome = _transaction_result(row)
                admin = admins.get(t.id)
                adjusted_by = ''
                if row['adjustment_category']:
                    adjusted_by = admin['label'] if admin else wallet_adjustments.NOT_RECORDED
                yield [
                    # The page shows the sportsbook's bet id, else the reference.
                    t.user.full_name, t.user.username,
                    row['bet_id'] or t.reference_number or '',
                    row['game_provider'] or '', row['game_name'] or '',
                    _shown(row['game_category']), _ledger_type_shown(t),
                    row['adjustment_category_label'] or '', adjusted_by,
                    row['balance_before'],
                    # The page falls back to the amount when there is no stake.
                    row['bet_amount'] if row['bet_amount'] is not None else row['amount'],
                    row['balance_after'], result, outcome,
                    (t.notes or '').replace('\n', ' '), _shown(t.status),
                    _d(t.created_at), _d(t.updated_at),
                    t.id, t.user_id, ip_for(t.user_id, t.user.signup_ip),
                    float(t.amount), t.currency, wallet_adjustments.method_label(t),
                    t.reference_number or '',
                ]

    return header, rows()


def _ledger_type_shown(t: Transaction) -> str:
    """A Type cell. A manual adjustment reads as one whichever wallet it moved;
    its wallet has a column of its own."""
    if wallet_adjustments.category_of(t):
        return 'Manual Adjustment'
    return _shown(t.type)


def _report_manual_adjustments(date_from, date_to, member_id=None):
    """Every manual wallet adjustment, Real Money and Bonus Money apart.

    For reconciliation against the wallets: a Real Money row moved
    main_balance and a Bonus Money row bonus_balance, never both. The two
    signed amount columns let each wallet be summed on its own.
    """
    qs = _report_window(
        Transaction.objects.select_related('user').filter(wallet_adjustments.manual_q()),
        date_from, date_to, member_id,
    ).order_by('-created_at')
    header = [
        'Created', 'Transaction ID', 'User ID', 'Full name', 'Username',
        'Adjustment type', 'Wallet', 'Direction', 'Amount', 'Real Money',
        'Bonus Money', 'Adjusted by', 'Balance before', 'Balance after',
        'Currency', 'Status', 'Reason',
    ]

    def rows():
        for chunk in _iter_query_chunks(qs, 500):
            records = wallet_adjustments.adjusted_by(t.id for t in chunk)
            for t in chunk:
                category = wallet_adjustments.category_of(t)
                amount = float(t.amount)
                real = category == wallet_adjustments.REAL_MONEY
                rec = records.get(t.id) or {}
                yield [
                    _d(t.created_at), t.id, t.user_id,
                    t.user.full_name or '', t.user.username or '',
                    wallet_adjustments.KIND_LABELS[wallet_adjustments.kind_of(t)],
                    wallet_adjustments.label(category),
                    'Credit' if amount >= 0 else 'Debit', amount,
                    amount if real else '', '' if real else amount,
                    rec.get('label') or wallet_adjustments.NOT_RECORDED,
                    _as_report_money(rec.get('balance_before')),
                    _as_report_money(rec.get('balance_after')),
                    t.currency, _shown(t.status),
                    (t.notes or '').replace('\n', ' '),
                ]

    return header, rows()


def _as_report_money(value):
    return float(value) if value is not None else ''


def _report_window(qs, date_from, date_to, member_id=None):
    """A report's player and created-date filters, the same on every sheet."""
    qs = _apply_member_filter(qs, member_id)
    if date_from:
        qs = qs.filter(created_at__date__gte=date_from)
    if date_to:
        qs = qs.filter(created_at__date__lte=date_to)
    return qs


def _deposit_totals_sheet(date_from, date_to, member_id=None, *, payments=True):
    """The Totals sheet: payment deposits and manual adjustments, never mixed.

    Payment deposits are totalled by review status; each manual kind is
    totalled on its own (always completed), then the net change per wallet.
    Deductions are negative.
    """
    header = ['Group', 'Category', 'Status', 'Count', 'Amount']
    base = _report_window(Transaction.objects.all(), date_from, date_to, member_id)

    def rows():
        if payments:
            by_status = {
                row['status']: row
                for row in base.filter(type=Transaction.TxType.DEPOSIT)
                .values('status').annotate(n=Count('id'), amount=Sum('amount'))
            }
            for tab, statuses in CASHIER_TABS.items():
                yield [
                    'Payment deposits', wallet_adjustments.KIND_LABELS['deposit'],
                    tab.title(),
                    sum(by_status.get(s, {}).get('n', 0) for s in statuses),
                    float(sum((by_status.get(s, {}).get('amount') or Decimal('0'))
                              for s in statuses)),
                ]
        manual = _manual_adjustment_totals(base)
        for kind in wallet_adjustments.MANUAL_KINDS:
            yield ['Manual adjustments', manual[kind]['label'], 'Completed',
                   manual[kind]['count'], manual[kind]['amount']]
        for category, meta in wallet_adjustments.CATEGORIES.items():
            yield [
                'Manual adjustments', f'Net {meta["label"]} change', 'Completed',
                manual[f'{category}_addition']['count']
                + manual[f'{category}_deduction']['count'],
                manual['net'][category],
            ]

    return header, rows()


# How the Withdrawals page labels a payout method.
WITHDRAWAL_METHOD_LABELS = {
    'bank_transfer': 'Bank Transfer',
    'upi': 'UPI',
    'crypto': 'Crypto',
}


def _report_cashier(date_from, date_to, tx_type, member_id=None):
    """The Deposits or Withdrawals page as a download.

    Deposits hold payment deposits and every manual wallet adjustment, with a
    Category column telling the five kinds apart and the admin behind each
    adjustment; a deduction's amount is negative. The xlsx adds a Totals sheet
    (see _deposit_totals_sheet) so payment and manual totals are never summed
    together. Withdrawals hold payout requests only.
    """
    qs = _report_window(
        Transaction.objects.select_related('user').filter(_cashier_type_filter(tx_type)),
        date_from, date_to, member_id,
    ).order_by('-created_at')
    ip_for = _PlayerIpLookup()

    if tx_type == Transaction.TxType.DEPOSIT:
        header = [
            # Deposits page
            'Created', 'Settled', 'Transaction ID', 'Full name', 'Username',
            'Category', 'Amount', 'Method', 'UTR', 'Proof', 'Status', 'Reason',
            'Adjusted by',
            # Report only
            'User ID', 'IP address', 'Currency',
        ]

        def deposit_rows():
            for chunk in _iter_query_chunks(qs, 500):
                admins = wallet_adjustments.adjusted_by(t.id for t in chunk)
                for t in chunk:
                    kind = wallet_adjustments.kind_of(t)
                    manual = kind != wallet_adjustments.REGULAR_DEPOSIT
                    admin = admins.get(t.id)
                    yield [
                        _d(t.created_at), _d(t.updated_at), t.id,
                        t.user.full_name or t.user.username, t.user.username,
                        wallet_adjustments.KIND_LABELS[kind],
                        # Signed: a manual deduction reads negative.
                        float(t.amount), wallet_adjustments.method_label(t),
                        t.reference_number or '', t.payment_proof_url or '',
                        _shown(t.status), (t.notes or '').replace('\n', ' '),
                        (admin['label'] if admin else wallet_adjustments.NOT_RECORDED)
                        if manual else '',
                        t.user_id, ip_for(t.user_id, t.user.signup_ip), t.currency,
                    ]

        return header, deposit_rows()

    header = [
        # Withdrawals page: where the money is to be paid.
        'Created', 'Settled', 'Full name',
        'Username', 'Amount', 'Method', 'Payout details',
        'Status', 'Reason',
        # Report only
        'ID', 'User ID', 'IP address', 'Type', 'Currency',
    ]

    def rows():
        for t in qs.iterator():
            method = t.payment_method or ''
            yield [
                _d(t.created_at), _d(t.updated_at),
                t.user.full_name or t.user.username, t.user.username,
                float(abs(t.amount)), WITHDRAWAL_METHOD_LABELS.get(method, method),
                t.reference_number or '', _shown(t.status),
                (t.notes or '').replace('\n', ' '),
                t.id, t.user_id, ip_for(t.user_id, t.user.signup_ip),
                _shown(t.type), t.currency,
            ]

    return header, rows()


def _report_bet_history(date_from, date_to, member_id=None):
    qs = GameSession.objects.select_related(
        'user', 'game', 'game__provider', 'game__category_ref',
    ).filter(
        Q(rounds_count__gt=0) | Q(total_bet__gt=0)
    ).order_by('-updated_at')
    qs = _apply_member_filter(qs, member_id)
    if date_from:
        qs = qs.filter(created_at__date__gte=date_from)
    if date_to:
        qs = qs.filter(created_at__date__lte=date_to)
    header = [
        # Bet History page
        'Full name', 'Username', 'Phone', 'Current Balance', 'Game', 'Type',
        'Category', 'Rounds', 'Open rounds', 'Balance Before', 'Bet Amount',
        'Balance After', 'Result', 'Outcome', 'Date',
        # Report only
        'Session', 'User ID', 'IP address', 'Provider', 'Won',
        'Started',
    ]
    ip_for = _PlayerIpLookup()

    def rows():
        for chunk in _iter_query_chunks(qs, 500):
            # What the page looks up per page, here per chunk: each session's
            # opening balance, the legacy payout rows its Rounds count leaves
            # out, and every player's wallet as it stands now.
            ids = [s.id for s in chunk]
            first_balances = GameSessionRepository.first_balances(ids)
            double_counted = GameSessionRepository.payout_only_counts(ids)
            wallets = {
                w.user_id: w
                for w in Wallet.objects.filter(user_id__in={s.user_id for s in chunk})
            }
            for s in chunk:
                data = game_services.serialize_session(s, first_balances.get(s.id))
                wallet = wallets.get(s.user_id)
                provider = s.game.provider if s.game_id and s.game.provider_id else None
                result, outcome = _result_cells(
                    data['result'] == 'pending', data['profit_loss'],
                )
                played = s.last_played_at or s.created_at
                yield [
                    s.user.full_name, s.user.username, s.user.phone,
                    float(WalletRepository.playable(wallet)) if wallet else None,
                    s.game_name or '', 'Sports' if data['is_sports'] else 'Casino',
                    _shown(data['category']),
                    max(0, data['rounds'] - double_counted.get(s.id, 0)),
                    data['pending_rounds'], data['first_balance'],
                    data['total_bet'], data['last_balance'], result, outcome,
                    _d(played),
                    s.session_uid, s.user_id, ip_for(s.user_id, s.user.signup_ip),
                    provider.name if provider else '', data['total_win'],
                    _d(s.created_at),
                ]

    return header, rows()


# The Bet History round drill-down's columns, in its order, with the player in
# front — the drill-down sits under one player's session, these reports span
# every player.
ROUND_VIEW_HEADER = [
    'Full name', 'Username', 'Bet Id', 'Game', 'Provider',
    'Category', 'Balance before', 'Bet amount', 'Balance after', 'Result',
    'Outcome', 'Created', 'Settled',
]


def _round_view_cells(r: GameRound, bet_id: str | None = None) -> list:
    """One round under ROUND_VIEW_HEADER, from the drill-down's own serializer.

    ``bet_id`` is the sportsbook's id for the bet (game_services.stake_bet_ids);
    without one the round's reference stands in, as on the page.
    """
    data = game_services.serialize_round(r, bet_id)
    result, outcome = _result_cells(data['result'] == 'pending', data['profit_loss'])
    return [
        r.user.full_name, r.user.username,
        bet_id or r.serial_number or r.game_round or '',
        data['game_name'] or '', data['provider'] or '', _shown(data['category']),
        data['balance_before'], data['bet_amount'], data['balance_after'],
        result, outcome,
        _d(r.created_at), _d(r.settled_at),
    ]


def _report_rounds(date_from, date_to, member_id=None):
    qs = GameRound.objects.select_related(
        'user', 'game', 'game__provider', 'session', 'session__game', 'session__game__provider',
    ).order_by('-created_at')
    qs = _apply_member_filter(qs, member_id)
    if date_from:
        qs = qs.filter(created_at__date__gte=date_from)
    if date_to:
        qs = qs.filter(created_at__date__lte=date_to)
    header = [
        *ROUND_VIEW_HEADER,
        # Report only
        'ID', 'Round', 'Reference', 'User ID', 'IP address', 'Win', 'Settlement',
    ]
    ip_for = _PlayerIpLookup()

    def rows():
        for chunk in _iter_query_chunks(qs, 500):
            # Bet ids for the chunk's sportsbook rounds in one lookup.
            bet_ids = game_services.stake_bet_ids(
                [r.stake_serial or r.serial_number for r in chunk]
            )
            for r in chunk:
                yield [
                    *_round_view_cells(r, bet_ids.get(r.stake_serial or r.serial_number)),
                    r.id, r.game_round or '', r.serial_number or '', r.user_id,
                    ip_for(r.user_id, r.user.signup_ip),
                    float(r.win_amount), _shown(r.settle_status),
                ]

    return header, rows()


def _sports_rounds_q() -> Q:
    """Rounds that belong on the sports side of casino/sports reports.

    Live sportsbook play is stored as ``game_rounds`` on a sports-category
    game. The denormalized slug and the ``is_sports`` flag are both accepted
    so a stale slug still files correctly after an admin retags the vertical.
    Rounds whose catalog FK was cleared still follow the launch session.
    """
    slugs = sports_category_slugs()
    tagged = Q(game__category__in=slugs) | Q(game__category_ref__is_sports=True)
    via_session = Q(game__isnull=True) & (
        Q(session__game__category__in=slugs)
        | Q(session__game__category_ref__is_sports=True)
    )
    return tagged | via_session


def _callback_maps_for_rounds(rounds) -> tuple[dict, dict]:
    """Stake payload and settlement remark, keyed by callback serial number.

    Match/market/odds for an aggregator sports round live in the stake
    callback, not on ``GameRound``. One lookup covers a whole export chunk.
    """
    lookup_serials = {
        s for r in rounds for s in (r.stake_serial, r.serial_number) if s
    }
    payload_by_serial: dict = {}
    remark_by_serial: dict = {}
    if not lookup_serials:
        return payload_by_serial, remark_by_serial
    logs = file_log_store.records(
        file_log_store.GAME_CALLBACK,
        predicate=lambda row: row.get('serial_number') in lookup_serials,
    )
    for row in logs:
        serial = row.get('serial_number')
        payload = row.get('decrypted_payload')
        result = row.get('result')
        message = row.get('message')
        payload_by_serial.setdefault(serial, payload)
        if result == GameCallbackLog.Result.SETTLED:
            remark_by_serial[serial] = message
    return payload_by_serial, remark_by_serial


def _iter_query_chunks(qs, size=500):
    batch = []
    for obj in qs.iterator(chunk_size=size):
        batch.append(obj)
        if len(batch) >= size:
            yield batch
            batch = []
    if batch:
        yield batch


def _as_float(value, default=0.0):
    if value is None or value == '':
        return default
    try:
        return float(value)
    except (TypeError, ValueError):
        return default


def _round_sports_status(r: GameRound) -> str:
    if r.settle_status == GameRound.SettleStatus.PENDING:
        return 'pending'
    if r.win_amount > r.bet_amount:
        return 'won'
    if r.win_amount < r.bet_amount:
        return 'lost'
    return 'settled'


def _report_casino(date_from, date_to, member_id=None):
    """Casino rounds only — every vertical except the sports ones.

    The sports/casino split is admin-managed data (``game_categories.is_sports``),
    so it is read through the same helper the settlement path uses rather than
    hardcoded here.
    """
    qs = GameRound.objects.select_related(
        'user', 'game', 'game__provider', 'session', 'session__game', 'session__game__provider',
    ).exclude(
        game__category__in=sports_category_slugs()
    ).order_by('-created_at')
    qs = _apply_member_filter(qs, member_id)
    if date_from:
        qs = qs.filter(created_at__date__gte=date_from)
    if date_to:
        qs = qs.filter(created_at__date__lte=date_to)
    header = [
        *ROUND_VIEW_HEADER,
        # Report only
        'ID', 'Round', 'User ID', 'IP address', 'Win', 'Currency', 'Settlement',
    ]
    ip_for = _PlayerIpLookup()

    def rows():
        for r in qs.iterator():
            yield [
                *_round_view_cells(r),
                r.id, r.game_round or '', r.user_id,
                ip_for(r.user_id, r.user.signup_ip),
                float(r.win_amount), r.currency, _shown(r.settle_status),
            ]

    return header, rows()


def _report_sports(date_from, date_to, member_id=None):
    """Sportsbook stakes from aggregator sports-category game rounds."""
    rounds = (
        GameRound.objects.select_related(
            'user', 'game', 'game__provider', 'session', 'session__game',
            'session__game__provider',
        )
        .filter(_sports_rounds_q())
        .order_by('-created_at')
    )
    rounds = _apply_member_filter(rounds, member_id)
    if date_from:
        rounds = rounds.filter(created_at__date__gte=date_from)
    if date_to:
        rounds = rounds.filter(created_at__date__lte=date_to)
    header = [
        # The player profile's Sports tab, with the player in front — the tab
        # sits under one player, this report spans every player.
        # Runs is the line shown in the bet's detail (Round Details > Runs).
        'Full name', 'Username', 'ID', 'Bet ID', 'Match ID', 'Sports Type',
        'League Name', 'Home Name', 'Away Name', 'Runs', 'Odds',
        'Balance Before', 'Bet Amount', 'Balance After', 'Result', 'Outcome',
        'Status', 'Bet Placed At', 'Settled At', 'Remark',
        # Report only
        'User ID', 'IP address', 'Event', 'Market', 'Market type', 'Selection',
        'Side', 'Liability', 'Exposure', 'Commission', 'Source', 'Provider',
    ]
    ip_for = _PlayerIpLookup()

    def round_rows():
        for chunk in _iter_query_chunks(rounds, 500):
            payload_by_serial, remark_by_serial = _callback_maps_for_rounds(chunk)
            for r in chunk:
                game_name, category, provider = game_services.displayed_game(r)
                stake_serial = r.stake_serial or r.serial_number
                detail = _aggregator_sports_detail(payload_by_serial.get(stake_serial))
                runs = detail.get('runs') if detail.get('runs') is not None else detail.get('line')
                remarks = [
                    remark_by_serial.get(s)
                    for s in dict.fromkeys((stake_serial, r.serial_number))
                ]
                pending = r.settle_status == GameRound.SettleStatus.PENDING
                result, outcome = _result_cells(pending, float(r.win_amount - r.bet_amount))
                # Placement time when the aggregator sent one, as on the profile.
                placed = _parse_when(detail.get('placed_at')) or r.created_at
                yield r.created_at, [
                    r.user.full_name, r.user.username, r.serial_number or r.id,
                    provider_bet_id(payload_by_serial.get(stake_serial)) or '',
                    detail.get('event_key') or '',
                    detail.get('sport') or category or '',
                    detail.get('league') or '',
                    detail.get('home') or '', detail.get('away') or '',
                    _runs_cell(runs),
                    _as_float(detail.get('odds'), detail.get('odds') or ''),
                    float(r.balance_before) if r.balance_before is not None else None,
                    float(r.bet_amount),
                    float(r.balance_after) if r.balance_after is not None else None,
                    result, outcome, _shown(_round_sports_status(r)),
                    _d(placed),
                    # Blank while the bet is open, as on the profile.
                    None if pending else _d(r.settled_at),
                    ' | '.join(m for m in remarks if m),
                    r.user_id, ip_for(r.user_id, r.user.signup_ip),
                    detail.get('event_name') or game_name or '',
                    detail.get('market_name') or '',
                    '',
                    detail.get('selection_name') or (f"Runs: {runs}" if runs is not None else game_name) or '',
                    detail.get('side') or '',
                    float(r.bet_amount), 0, 0,
                    'Sportsbook', provider or '',
                ]

    def rows():
        for _created, row in round_rows():
            yield row

    return header, rows()


def _report_bonuses(date_from, date_to, member_id=None):
    """Issued-bonus ledger: each award joined to the player and campaign."""
    qs = UserBonus.objects.select_related('user', 'bonus').order_by('-created_at')
    qs = _apply_member_filter(qs, member_id)
    if date_from:
        qs = qs.filter(created_at__date__gte=date_from)
    if date_to:
        qs = qs.filter(created_at__date__lte=date_to)
    header = [
        # Bonuses page, Issued tab: Player is the username over the player id,
        # Wagering is done over required.
        'Player', 'Player ID', 'Bonus', 'Source', 'Amount', 'Wagering done',
        'Wagering required', 'Status', 'Granted',
        # Report only
        'ID', 'IP address', 'Type', 'Promo code', 'Expires',
    ]
    ip_for = _PlayerIpLookup()

    def rows():
        for ub in qs.iterator(chunk_size=2000):
            bonus = ub.bonus
            yield [
                ub.user.username, ub.user_id,
                (bonus.display_title or bonus.name) if bonus else (ub.notes or ''),
                _shown(ub.source), float(ub.amount),
                float(ub.wagering_completed), float(ub.wagering_required),
                _shown(ub.status), _d(ub.created_at),
                ub.id, ip_for(ub.user_id, ub.user.signup_ip),
                bonus.bonus_type if bonus else '',
                bonus.promo_code if bonus else '',
                _d(ub.expires_at),
            ]

    return header, rows()


def _catalog_for_round(r: GameRound):
    """Game and provider behind a round, using the same fallback as history.

    A lobby callback can land with no catalog game of its own; the launch
    session still names the provider the stake was placed with.
    """
    game = r.game
    if game is None and r.session_id and r.session is not None:
        game = r.session.game
    name, category, provider_name = game_services.displayed_game(r)
    provider = game.provider if game is not None and game.provider_id else None
    return game, provider, name or '', category or '', provider_name or ''


def _provider_result(rounds: int, pending: int, net: Decimal) -> str:
    if rounds == 0:
        return 'No play'
    if rounds == pending:
        return 'Pending'
    if net > 0:
        return 'Win'
    if net < 0:
        return 'Loss'
    return 'Even'


def _report_providers(date_from, date_to, member_id=None):
    """Provider and game totals an operator can download and check.

    Every row keeps the provider id, name, slug and status next to the bet,
    the payout (Win) and the player's win or loss. Win/Loss is the settled
    payout minus the settled stake, so a positive figure is a player win and
    a negative one is a player loss. Open stakes sit in Pending bet and are
    not treated as losses. Providers with no play in the range still appear,
    unless the export is narrowed to one player.
    """
    qs = GameRound.objects.select_related(
        'game', 'game__provider', 'session', 'session__game', 'session__game__provider',
    ).order_by('id')
    qs = _apply_member_filter(qs, member_id)
    if date_from:
        qs = qs.filter(created_at__date__gte=date_from)
    if date_to:
        qs = qs.filter(created_at__date__lte=date_to)

    buckets: dict = {}
    for r in qs.iterator(chunk_size=2000):
        game, provider, game_name, category, provider_name = _catalog_for_round(r)
        provider_id = provider.id if provider else 0
        game_id = game.id if game is not None else 0
        key = (provider_id, game_id, game_name)
        bucket = buckets.get(key)
        if bucket is None:
            bucket = {
                'provider_id': provider.id if provider else '',
                'provider': provider.name if provider else (provider_name or 'Unassigned'),
                'slug': provider.slug if provider else '',
                'status': (
                    'Active' if provider.is_active else 'Inactive'
                ) if provider else '',
                'game_id': game.id if game is not None else '',
                'game': game_name or (game.name if game is not None else ''),
                'category': category or (game.category if game is not None else ''),
                'rounds': 0,
                'pending': 0,
                'bet': Decimal(0),
                'pending_bet': Decimal(0),
                'win': Decimal(0),
            }
            buckets[key] = bucket
        pending = r.settle_status == GameRound.SettleStatus.PENDING
        bucket['rounds'] += 1
        if pending:
            bucket['pending'] += 1
            bucket['pending_bet'] += r.bet_amount or 0
        else:
            bucket['bet'] += r.bet_amount or 0
            bucket['win'] += r.win_amount or 0

    # Catalogue size, integration and date added, as the Providers page lists them.
    providers = {
        p.id: p for p in GameProvider.objects.annotate(games=Count('game'))
    }

    if not member_id:
        played = {b['provider_id'] for b in buckets.values() if b['provider_id'] != ''}
        for p in providers.values():
            if p.id in played:
                continue
            buckets[(p.id, 0, '')] = {
                'provider_id': p.id,
                'provider': p.name,
                'slug': p.slug,
                'status': 'Active' if p.is_active else 'Inactive',
                'game_id': '',
                'game': '',
                'category': '',
                'rounds': 0,
                'pending': 0,
                'bet': Decimal(0),
                'pending_bet': Decimal(0),
                'win': Decimal(0),
            }

    ordered = sorted(
        buckets.values(),
        key=lambda b: ((b['provider'] or '').lower(), (b['game'] or '').lower()),
    )
    header = [
        # Providers page
        'Provider', 'Slug', 'Games', 'Integration', 'Status', 'Added',
        # Report only: play per game under the provider
        'Game ID', 'Game', 'Category', 'Rounds', 'Pending', 'Bet',
        'Pending bet', 'Win', 'Win/Loss', 'Result', 'Provider ID',
    ]

    def rows():
        for b in ordered:
            net = b['win'] - b['bet']
            p = providers.get(b['provider_id'])
            yield [
                b['provider'], b['slug'], p.games if p else '',
                _provider_integration(p) if p else '', b['status'],
                _d(p.created_at) if p else '',
                b['game_id'], b['game'], b['category'],
                b['rounds'], b['pending'],
                float(b['bet']), float(b['pending_bet']), float(b['win']),
                float(net),
                _provider_result(b['rounds'], b['pending'], net),
                b['provider_id'],
            ]

    return header, rows()


def _report_affiliates(date_from, date_to, member_id=None):
    """Affiliate accounts and their current commission balances."""
    from core.affiliate_models import Affiliate

    qs = Affiliate.objects.order_by('-created_at')
    if date_from:
        qs = qs.filter(created_at__date__gte=date_from)
    if date_to:
        qs = qs.filter(created_at__date__lte=date_to)
    if member_id:
        term = str(member_id).strip()
        match = (
            Q(name__icontains=term)
            | Q(code__icontains=term)
            | Q(email__icontains=term)
            | Q(phone__icontains=term)
        )
        if term.isdigit():
            match |= Q(id=int(term))
        qs = qs.filter(match)

    header = [
        'Affiliate ID', 'Code', 'Name', 'Email', 'Phone', 'Status',
        'Commission type', 'Commission rate', 'Referrals', 'Pending commission',
        'Approved commission', 'Paid commission', 'Total commission',
        'Payout threshold', 'Currency', 'Parent affiliate ID', 'Created',
    ]

    def rows():
        for affiliate in qs.iterator(chunk_size=1000):
            yield [
                affiliate.id, affiliate.code, affiliate.name, affiliate.email or '',
                affiliate.phone or '', _shown(affiliate.status),
                _shown(affiliate.commission_type), float(affiliate.commission_rate),
                affiliate.total_referrals, float(affiliate.pending_commission),
                float(affiliate.approved_commission), float(affiliate.paid_commission),
                float(affiliate.total_commission), float(affiliate.payout_threshold),
                affiliate.currency, affiliate.parent_id or '', _d(affiliate.created_at),
            ]

    return header, rows()


def _report_affiliate_commissions(date_from, date_to, member_id=None):
    """Complete affiliate commission ledger, including manual decisions."""
    from core.affiliate_models import AffiliateCommissionLedger

    qs = AffiliateCommissionLedger.objects.select_related('affiliate').order_by('-id')
    if date_from:
        qs = qs.filter(period_start__gte=date_from)
    if date_to:
        qs = qs.filter(period_end__lte=date_to)
    if member_id:
        term = str(member_id).strip()
        match = (
            Q(affiliate__name__icontains=term)
            | Q(affiliate__code__icontains=term)
            | Q(affiliate__email__icontains=term)
        )
        if term.isdigit():
            match |= Q(affiliate_id=int(term))
        qs = qs.filter(match)

    header = [
        'Entry ID', 'Affiliate ID', 'Affiliate', 'Code', 'Type', 'Base',
        'Base amount', 'Rate %', 'Commission amount', 'Currency', 'Status',
        'Period start', 'Period end', 'Referral ID', 'Source affiliate ID',
        'Payout ID', 'Approved at', 'Paid at', 'Notes', 'Created',
    ]

    def rows():
        for entry in qs.iterator(chunk_size=2000):
            yield [
                entry.id, entry.affiliate_id, entry.affiliate.name,
                entry.affiliate.code, _shown(entry.entry_type),
                _shown(entry.base_kind), float(entry.base_amount), float(entry.rate),
                float(entry.amount), entry.currency, _shown(entry.status),
                entry.period_start.isoformat(), entry.period_end.isoformat(),
                entry.referral_id or '', entry.source_affiliate_id or '',
                entry.payout_id or '', _d(entry.approved_at), _d(entry.paid_at),
                entry.notes or '', _d(entry.created_at),
            ]

    return header, rows()


def _provider_integration(p: GameProvider) -> str:
    """The Providers page's Integration badges, as text."""
    label = 'Own account' if p.has_custom_credentials else 'Platform account'
    return f'{label}, Settles later' if p.delayed_settlement else label


# Report kind -> (label, builder). Each builder returns (header, row iterator)
# so exports stream instead of materialising the whole table in memory.
REPORT_KINDS = {
    'users': ('Users', lambda f, t, m: _report_users(f, t, m)),
    'transactions': ('Transactions', lambda f, t, m: _report_transactions(f, t, m)),
    'deposits': (
        'Deposits',
        lambda f, t, m: _report_cashier(f, t, Transaction.TxType.DEPOSIT, m),
    ),
    'withdrawals': (
        'Withdrawals',
        lambda f, t, m: _report_cashier(f, t, Transaction.TxType.WITHDRAWAL, m),
    ),
    'manual-adjustments': (
        'Manual wallet adjustments',
        lambda f, t, m: _report_manual_adjustments(f, t, m),
    ),
    'bet-history': ('Bet history', lambda f, t, m: _report_bet_history(f, t, m)),
    'rounds': ('Game rounds', lambda f, t, m: _report_rounds(f, t, m)),
    'casino': ('Casino', lambda f, t, m: _report_casino(f, t, m)),
    'providers': ('Providers', lambda f, t, m: _report_providers(f, t, m)),
    'sports': ('Sports', lambda f, t, m: _report_sports(f, t, m)),
    'bonuses': ('Issued bonuses', lambda f, t, m: _report_bonuses(f, t, m)),
    'affiliates': ('Affiliates', lambda f, t, m: _report_affiliates(f, t, m)),
    'affiliate-commissions': (
        'Affiliate commissions',
        lambda f, t, m: _report_affiliate_commissions(f, t, m),
    ),
}


def list_report_kinds() -> list[dict]:
    return [{'kind': kind, 'label': label} for kind, (label, _) in REPORT_KINDS.items()]


def build_report(kind: str, date_from=None, date_to=None, member_id=None):
    """Resolve a report kind to ``(header, rows)`` for CSV streaming."""
    entry = REPORT_KINDS.get(kind)
    if not entry:
        raise ValueError(f'Unknown report: {kind}')
    return entry[1](date_from, date_to, member_id)


# Extra sheets an Excel download carries after the report's own rows. CSV and
# the on-screen preview hold one table, so they have the rows only.
REPORT_EXTRA_SHEETS = {
    'deposits': (('Totals', lambda f, t, m: _deposit_totals_sheet(f, t, m)),),
    'manual-adjustments': (
        ('Totals', lambda f, t, m: _deposit_totals_sheet(f, t, m, payments=False)),
    ),
}


def build_report_sheets(kind: str, date_from=None, date_to=None, member_id=None):
    """Every sheet of a report's Excel download as ``(name, header, rows)``."""
    header, rows = build_report(kind, date_from, date_to, member_id)
    sheets = [(kind, header, rows)]
    for name, builder in REPORT_EXTRA_SHEETS.get(kind, ()):
        sheets.append((name, *builder(date_from, date_to, member_id)))
    return sheets


def _is_aura_gaming(provider_name, provider_slug, game_type) -> bool:
    """Aura catalog rows may sit under the Aura provider or still carry
    ``game_type='Aura Gaming'`` while the FK points at a generic vertical."""
    if provider_slug == 'aura-gaming':
        return True
    if (provider_name or '').strip().lower() == 'aura gaming':
        return True
    return (game_type or '').strip().lower() == 'aura gaming'


def _game_statistics(user_id: int) -> tuple[list[dict], list[dict]]:
    """Per-game rollups since forever, split the way the reference splits them:
    real-money rounds carry stake/win, for-fun sessions only count launches.

    "For fun" here is a session that never produced a settled round — the
    platform has no demo-mode flag on GameSession, so a launch with no wager
    is the only thing that distinguishes the two.

    ``amount`` is what the provider paid back (for Aura Gaming that is the
    final return value). ``result`` is the player's net: amount − bet, so a
    bet of 300 with amount 200 is result −100.
    """
    real_rows = (
        GameRound.objects.filter(user_id=user_id)
        .values(
            'game_id',
            'game_uid',
            'game_name',
            'game__provider__name',
            'game__provider__slug',
            'game__game_type',
        )
        .annotate(
            plays=Count('id'),
            bet=Sum('bet_amount'),
            amount=Sum('win_amount'),
        )
        .order_by('-plays')
    )
    real = []
    for r in real_rows:
        bet = float(r['bet'] or 0)
        amount = float(r['amount'] or 0)
        provider = r['game__provider__name']
        if _is_aura_gaming(provider, r['game__provider__slug'], r['game__game_type']):
            if (provider or '').strip().lower() != 'aura gaming':
                provider = 'Aura Gaming'
        real.append(
            {
                'game_id': r['game_id'] or r['game_uid'],
                'game_name': r['game_name'],
                'provider': provider,
                'plays': r['plays'],
                'bet': bet,
                'amount': amount,
                'result': amount - bet,
            }
        )

    fun_rows = (
        GameSession.objects.filter(user_id=user_id, rounds_count=0)
        .values('game_id', 'game_uid', 'game_name')
        .annotate(launches=Count('id'))
        .order_by('-launches')
    )
    fun = [
        {
            'game_id': r['game_id'] or r['game_uid'],
            'game_name': r['game_name'],
            'launches': r['launches'],
        }
        for r in fun_rows
    ]
    return real, fun


def _received_bonuses(user_id: int) -> list[dict]:
    rows = (
        UserBonus.objects.select_related('bonus')
        .filter(user_id=user_id)
        .order_by('-created_at')[:50]
    )
    return [
        {
            'id': b.id,
            'requested_at': b.created_at.isoformat(),
            'expires_at': b.expires_at.isoformat() if b.expires_at else None,
            'bonus_code': b.bonus.promo_code if b.bonus else None,
            'bonus_name': b.bonus.name if b.bonus else None,
            'amount': float(b.amount),
            # A pending-mode award is auto-credited once wagering clears; a
            # legacy locked one was credited up front.
            'auto_redeem': b.award_mode == UserBonus.AwardMode.PENDING,
            'charged': float(b.wagering_completed),
            'state': b.status,
            'comments': b.notes,
            'given_by': b.granted_by,
        }
        for b in rows
    ]


def _tx_playable_delta(t: Transaction) -> Decimal | None:
    """Signed change this ledger row made to the player's playable wallet.

    Returns ``None`` when the row did not move playable balance (pending
    deposits, rejected withdrawals after the hold was released, etc.). Used to
    reconstruct the post-transaction wallet total for the profile history.
    """
    amount = Decimal(t.amount)
    if t.type == Transaction.TxType.DEPOSIT:
        if t.status != Transaction.Status.COMPLETED:
            return None
        return amount
    if t.type == Transaction.TxType.WITHDRAWAL:
        # Playable drops when the hold is placed and stays down through
        # approval. A rejection releases the hold, so the row nets to zero.
        if t.status in (
            Transaction.Status.PENDING,
            Transaction.Status.PROCESSING,
            Transaction.Status.COMPLETED,
        ):
            return -abs(amount)
        return None
    if t.type == Transaction.TxType.ADJUSTMENT:
        if t.status != Transaction.Status.COMPLETED:
            return None
        # Adjustments are stored signed (credit positive, debit negative).
        return amount
    if t.type == Transaction.TxType.BONUS_CREDIT:
        if t.status != Transaction.Status.COMPLETED:
            return None
        # A promotion is always positive; a manual Bonus Money deduction is
        # stored negative and takes bonus balance away.
        return amount
    if t.type == Transaction.TxType.REFUND:
        if t.status != Transaction.Status.COMPLETED:
            return None
        return abs(amount)
    if t.type == Transaction.TxType.BET_SETTLEMENT:
        if t.status != Transaction.Status.COMPLETED:
            return None
        # Amount is abs(net); direction lives in the notes ('Win' / 'Loss').
        notes = (t.notes or '').strip().lower()
        if notes.startswith('win'):
            return abs(amount)
        if notes.startswith('loss'):
            return -abs(amount)
        return None
    return None


def _cashier_rows(user_id: int) -> tuple[list[dict], list[dict], list[dict]]:
    """Deposits, withdrawals and the full transaction ledger for the profile.

    All three read the same Transaction table, so they are built in one pass
    rather than three queries over the same rows.
    """
    txs = list(
        Transaction.objects.filter(user_id=user_id).order_by('-created_at')
    )
    provider_names = _payment_provider_names(
        {t.provider_id for t in txs if t.provider_id}
    )
    game_info = _round_game_info({t.reference_number for t in txs if t.reference_number})

    # Walk newest → oldest from the current playable balance so each history
    # row can show the wallet total available after that credit/debit. Known
    # GameRound.balance_after values re-anchor the walk when present.
    running = WalletRepository.playable(
        Wallet.objects.filter(user_id=user_id).first()
    )
    wallet_after: dict[int, float | None] = {}
    wallet_before: dict[int, float | None] = {}
    # Per round: the note on its newest row (how the bet ended) and its oldest
    # row (the one that placed the bet), which the history keeps as the bet.
    latest_note: dict = {}
    bet_row: dict = {}
    for t in txs:
        # Only bet settlements are keyed to a GameRound serial; other types may
        # reuse reference_number for payment refs and must not pick up a round.
        # A round's balance_after is where its latest settlement left the
        # wallet, so only the newest row of a round anchors there — the stake
        # before it is walked like the rest. A paid sports bet books its stake
        # and payout under different serials of the same round, so rows are
        # matched by round, not by reference.
        delta = _tx_playable_delta(t)
        round_after = None
        if t.type == Transaction.TxType.BET_SETTLEMENT:
            info = game_info.get(t.reference_number, {})
            round_pk = info.get('round_pk')
            if round_pk is not None:
                if round_pk not in latest_note:
                    latest_note[round_pk] = t.notes
                    round_after = info.get('balance_after')
                bet_row[round_pk] = t.id
        if round_after is not None:
            running = Decimal(str(round_after))
        wallet_after[t.id] = float(running)
        if delta is not None:
            running -= delta
        # After stepping back over this row, ``running`` is the balance it
        # started from.
        wallet_before[t.id] = float(running)

    deposits, withdrawals, history = [], [], []
    for t in txs:
        category = wallet_adjustments.describe(t)
        round_info = game_info.get(t.reference_number, {})
        balance_after = wallet_after.get(t.id)
        after_result = None
        description = t.notes
        folded = False
        if t.type == Transaction.TxType.BET_SETTLEMENT:
            round_pk = round_info.get('round_pk')
            bet = round_info.get('bet_amount')
            pending = round_info.get('pending')
            # One row per bet: a payout (or manual correction) booked after the
            # stake folds into the row that placed the bet, so the row reads
            # Before − Bet = After, then After + payout = After Result. Other
            # bets settled in between are left out, so every row adds up.
            folded = round_pk is not None and bet_row[round_pk] != t.id
            if round_pk is not None and bet is not None:
                after_stake = Decimal(str(wallet_before[t.id])) - Decimal(str(bet))
                balance_after = float(after_stake)
                if not pending:
                    win = Decimal(str(round_info.get('win_amount') or 0))
                    after_result = float(after_stake + win)
                description = _bet_description(
                    latest_note[round_pk],
                    'pending' if pending
                    else ('won' if round_info['profit_loss'] >= 0 else 'lost'),
                )
            elif not pending:
                after_result = balance_after
        pl = round_info.get('profit_loss')
        if pl is None and t.type == Transaction.TxType.BET_SETTLEMENT:
            if t.notes == 'Win':
                bet_amt = round_info.get('bet_amount')
                if bet_amt is not None and float(t.amount) > bet_amt:
                    pl = float(t.amount) - bet_amt
                else:
                    pl = float(t.amount)
            elif t.notes == 'Loss':
                pl = -float(t.amount)
        history.append(
            {
                'id': t.id,
                'round_id': t.reference_number,
                'bet_id': round_info.get('bet_id'),
                'provider': round_info.get('provider'),
                'game_name': round_info.get('game_name'),
                'created_at': t.created_at.isoformat(),
                'settled_at': _tx_settled_at(t, game_info),
                'description': description,
                'type': t.type,
                **category,
                'amount': float(t.amount),
                'bet_amount': round_info.get('bet_amount'),
                'win_amount': round_info.get('win_amount'),
                'profit_loss': pl,
                'pending': bool(round_info.get('pending')),
                # Folded into its bet's row; left out of the profile history.
                'folded': folded,
                # Playable wallet balance after this credit/debit — for a bet,
                # after its stake was taken. Not the movement size (``amount``).
                'wallet_balance': balance_after,
                'balance_before': wallet_before.get(t.id),
                'balance_after_result': after_result,
                'status': t.status,
                'currency': t.currency,
            }
        )
        # The cashier tables follow the Deposits/Withdrawals pages: Deposits
        # lists payment deposits and every manual wallet adjustment (either
        # wallet, either direction, tagged with its category), Withdraws lists
        # payouts. A refund moves real balance too and is filed by its sign.
        # Every status is included — pending, rejected and failed rows matter
        # to whoever reads the profile.
        amount = float(t.amount)
        if t.type == Transaction.TxType.DEPOSIT or category['adjustment_category']:
            money_in = True
        elif t.type == Transaction.TxType.WITHDRAWAL:
            money_in = False
        elif t.type == Transaction.TxType.REFUND:
            money_in = amount >= 0
        else:
            # Promotional bonus credits and bet settlements are gameplay
            # ledger rows; they stay in the transaction history only.
            continue

        if money_in:
            deposits.append(
                {
                    'id': t.id,
                    'updated_at': t.updated_at.isoformat(),
                    'created_at': t.created_at.isoformat(),
                    'type': t.type,
                    **category,
                    'payment_method': t.payment_method,
                    'provider_id': t.provider_id,
                    'provider_name': provider_names.get(t.provider_id),
                    'provider_payment_id': t.provider_payment_id,
                    'description': t.notes,
                    'amount': amount,
                    'status': t.status,
                    'currency': t.currency,
                    'error_message': t.error_message,
                }
            )
        else:
            withdrawals.append(
                {
                    'id': t.id,
                    'updated_at': t.updated_at.isoformat(),
                    'created_at': t.created_at.isoformat(),
                    'type': t.type,
                    **category,
                    'payment_method': t.payment_method,
                    'provider_name': provider_names.get(t.provider_id),
                    'description': t.notes,
                    # Debits are stored signed; the table shows the magnitude.
                    'amount': abs(amount),
                    'status': t.status,
                    'currency': t.currency,
                }
            )
    wallet_adjustments.attach(deposits)
    wallet_adjustments.attach(history)
    return deposits, withdrawals, history


def _tx_settled_at(t, game_info: dict) -> str | None:
    """When a ledger row was resolved: the round's settle time for a bet
    settlement, otherwise the row's last update once it left ``pending``."""
    if t.type == Transaction.TxType.BET_SETTLEMENT:
        settled = game_info.get(t.reference_number, {}).get('settled_at')
        if settled is not None:
            return settled.isoformat()
    if t.status == 'pending':
        return None
    return t.updated_at.isoformat()


def _round_game_info(serials: set) -> dict:
    """Map a transaction's ``reference_number`` to the game it was played on.

    A ``bet_settlement`` transaction stores the aggregator's round serial as its
    reference, so the round row carries both the game name and the game provider
    the ledger line belongs to. Rounds that predate a game link, or references
    that are not round serials at all (admin adjustments, deposits), simply do
    not appear in the result.
    """
    if not serials:
        return {}
    rows = (
        GameRound.objects.filter(Q(serial_number__in=serials) | Q(stake_serial__in=serials))
        .values_list(
            'id',
            'serial_number',
            'stake_serial',
            'game_name',
            'game__name',
            'game__provider__name',
            'session__game_name',
            'session__game__name',
            'session__game__provider__name',
            'balance_after',
            'settled_at',
            'bet_amount',
            'win_amount',
            'settle_status',
        )
    )
    # Only sportsbook rounds have a bet id. The profile reads every round the
    # player ever had, so casino rounds' callbacks are not fetched for nothing.
    sports = (
        GameRound.objects.filter(Q(serial_number__in=serials) | Q(stake_serial__in=serials))
        .filter(_sports_rounds_q())
        .values_list('serial_number', 'stake_serial')
    )
    bet_ids = game_services.stake_bet_ids([stake or serial for serial, stake in sports])
    mapping = {}
    for (
        round_pk, serial_number, stake_serial, round_game_name, catalog_name,
        provider_name, session_game_name, session_catalog_name,
        session_provider_name, balance_after, settled_at, bet_amount, win_amount,
        settle_status,
    ) in rows:
        bet = float(bet_amount) if bet_amount is not None else 0.0
        win = float(win_amount) if win_amount is not None else 0.0
        info = {
            # The stake and payout serials both resolve here, so ledger rows
            # are grouped per round by this, not by their reference.
            'round_pk': round_pk,
            'pending': settle_status == GameRound.SettleStatus.PENDING,
            'bet_id': bet_ids.get(stake_serial or serial_number),
            # The round records the table actually played when the callback UID
            # is in the catalog. A live-table callback that is not in the
            # catalog keeps the launch session's name instead.
            'game_name': (
                round_game_name or catalog_name or session_game_name or session_catalog_name
            ),
            'provider': provider_name or session_provider_name,
            # Wallet total recorded when the round settled — authoritative
            # post-transaction balance for bet_settlement ledger rows.
            'balance_after': (
                float(balance_after) if balance_after is not None else None
            ),
            'settled_at': settled_at,
            'bet_amount': float(bet_amount) if bet_amount is not None else None,
            'win_amount': float(win_amount) if win_amount is not None else None,
            'profit_loss': float(win - bet),
        }
        if serial_number:
            mapping[serial_number] = info
        if stake_serial:
            mapping[stake_serial] = info
    return mapping


def _payment_provider_names(provider_ids: set) -> dict:
    """Resolve PSP ids to names. The cashier tables arrived in migration 009 and
    may not exist on a database that has not been migrated, so a failure here
    degrades to unnamed providers rather than breaking the profile."""
    if not provider_ids:
        return {}
    try:
        return dict(
            PaymentProvider.objects.filter(id__in=provider_ids).values_list('id', 'name')
        )
    except Exception:
        return {}


def _aggregator_sports_detail(payload: dict | None) -> dict:
    """The real match/market a sportsbook-style aggregator round was placed on.

    SABA Sports (and other sportsbook products behind the same generic
    game-callback wire protocol) embed it as a JSON-*encoded string* in the
    stake callback's ``data`` key — never in ``GameRound`` itself, which only
    ever gets bet/win totals. Every other aggregator game (slots, live casino)
    has no such key, so this returns ``{}`` for those, which callers fall back
    from cleanly.
    """
    raw = (payload or {}).get('data')
    if not raw:
        return {}
    try:
        inner = json.loads(raw) if isinstance(raw, str) else raw
    except (TypeError, ValueError):
        return {}
    if not isinstance(inner, dict):
        return {}
    if isinstance(inner.get('betslip'), dict):
        return _betslip_sports_detail(inner)
    home = (inner.get('homeName_en') or inner.get('homeName') or '').strip()
    away = (inner.get('awayName_en') or inner.get('awayName') or '').strip()
    selection = (inner.get('betChoice_en') or inner.get('betChoice') or '').strip()
    line = inner.get('line') or inner.get('hdp')
    return {
        'event_name': f'{home} v {away}' if home and away else None,
        'event_key': inner.get('matchId'),
        'sport': inner.get('sportTypeName_en') or inner.get('sportTypeName'),
        'market_name': inner.get('betTypeName_en') or inner.get('betTypeName'),
        'selection_name': selection or (f"Runs: {line}" if line is not None else None),
        # Shown as Home/Away, and used by _aggregator_winner() below — the
        # aggregator never sends an explicit result/winner field, so a two-way
        # market (both sides named at placement, no draw) is the only case a
        # winner can be inferred safely, by elimination from the settled outcome.
        'home': home or None,
        'away': away or None,
        'league': inner.get('leagueName_en') or inner.get('leagueName'),
        'odds': inner.get('odds'),
        'placed_at': inner.get('betTime'),
        'line': line,
        'runs': line,
    }


def _betslip_sports_detail(inner: dict) -> dict:
    """Match/market detail from an exchange-style sportsbook (Uni247) stake.

    These send ``{"betslip": {"bets": [...], "k": ...}, "transaction": {...}}``
    where each bet names its own event, so a multi-selection slip has no single
    home/away/match — only a single-bet slip fills those columns.
    """
    slip = inner['betslip']
    bets = [b for b in slip.get('bets') or [] if isinstance(b, dict)]
    txn = inner.get('transaction') if isinstance(inner.get('transaction'), dict) else {}

    placed_at = None
    stamp = txn.get('timestamp') or slip.get('timestamp')
    try:
        if stamp and float(stamp) > 0:
            placed_at = datetime.fromtimestamp(
                float(stamp) / 1000, tz=dt_timezone.utc
            ).isoformat()
    except (TypeError, ValueError, OverflowError, OSError):
        placed_at = None

    def text(value):
        value = str(value).strip() if value is not None else ''
        return value or None

    sports = {text(b.get('sport_name')) for b in bets} - {None}
    leagues = {text(b.get('tournament_name')) for b in bets} - {None}
    detail = {
        'sport': sports.pop() if len(sports) == 1 else None,
        'league': leagues.pop() if len(leagues) == 1 else None,
        'odds': text(slip.get('k')),
        'placed_at': placed_at,
    }
    if len(bets) != 1:
        selections = [
            text(b.get('outcome_name')) or (f"Runs: {b.get('line')}" if b.get('line') is not None else None)
            for b in bets
        ]
        detail['selection_name'] = ', '.join(s for s in selections if s) or None
        lines = [b.get('line') for b in bets if b.get('line') is not None]
        if lines:
            detail['line'] = lines[0] if len(lines) == 1 else lines
            detail['runs'] = detail['line']
        return detail

    bet = bets[0]
    backlay = (text(bet.get('backlay')) or '').lower()
    sides = [text(c) for c in bet.get('competitor_name') or []]
    home, away = (sides[0], sides[1]) if len(sides) == 2 else (None, None)
    line = bet.get('line') if bet.get('line') is not None else inner.get('line')
    outcome_name = text(bet.get('outcome_name'))
    selection_name = outcome_name
    if not selection_name and line is not None:
        selection_name = f"Runs: {line}"

    detail.update({
        'event_name': f'{home} v {away}' if home and away else None,
        'event_key': text(bet.get('event_id')),
        'market_name': text(bet.get('market_name')),
        'selection_name': selection_name,
        'line': line,
        'runs': line,
        'home': home,
        'away': away,
        'odds': text(bet.get('odds')) or detail['odds'],
        'side': {'b': 'back', 'back': 'back', 'l': 'lay', 'lay': 'lay'}.get(backlay),
    })
    return detail


def _aggregator_winner(status: str, detail: dict, fallback_selection) -> str | None:
    """The winning side, only where it can be said with certainty.

    Won: the side the player backed *is* the winner. Lost: only inferable by
    elimination, and only for a genuine two-way match (both sides named, the
    bet was on one of exactly those two) — anything else (3-way, handicap,
    totals, props) is left blank rather than guessed, since a wrong name here
    is worse than none on a betting ledger.

    A lay bet wins when its selection loses, so the two cases swap for it.
    """
    selection = detail.get('selection_name') or fallback_selection
    if status not in ('won', 'lost'):
        return None
    selection_won = (status == 'won') != (detail.get('side') == 'lay')
    if selection_won:
        return selection
    home, away = detail.get('home'), detail.get('away')
    sel = (selection or '').strip().lower()
    if not (home and away and sel):
        return None
    if sel == home.strip().lower():
        return away
    if sel == away.strip().lower():
        return home
    return None


def _sports_round_rows(user_id: int) -> list[dict]:
    """Sports stakes for the player profile panel.

    Sports play is recorded as aggregator ``game_rounds`` on sports-category
    games, including the original stake callback and its settlement callback.
    """
    merged: list[dict] = []

    rounds = list(
        GameRound.objects.select_related(
            'game', 'game__provider', 'session', 'session__game',
            'session__game__provider',
        )
        .filter(user_id=user_id)
        .filter(_sports_rounds_q())
        .order_by('-created_at')[:50]
    )
    if rounds:
        # The match/market a round was actually placed on lives in the *stake*
        # callback's raw payload (see _aggregator_sports_detail), keyed by
        # whichever serial number was the placement's — stake_serial once a
        # result callback has taken over serial_number, else serial_number
        # itself for a round still pending. The result callback (serial_number
        # once a payout has been folded in) is fetched too, for its remark.
        payload_by_serial, remark_by_serial = _callback_maps_for_rounds(rounds)
        split_payouts = GameRoundRepository.with_separate_payout(rounds)
        for r in rounds:
            pending = r.settle_status == GameRound.SettleStatus.PENDING
            name = r.game_name or (r.game.name if r.game else None)
            stake_serial = r.stake_serial or r.serial_number
            detail = _aggregator_sports_detail(payload_by_serial.get(stake_serial))
            runs = detail.get('runs') if detail.get('runs') is not None else detail.get('line')
            # Stake first, then the payout if it came as its own callback.
            remarks = [
                remark_by_serial.get(s)
                for s in dict.fromkeys((stake_serial, r.serial_number))
            ]
            status = 'pending' if pending else (
                'won' if r.win_amount > r.bet_amount
                else ('lost' if r.win_amount < r.bet_amount else 'settled')
            )
            merged.append({
                # serial_number identifies the provider's stake in the profile
                # table and remains stable when a settlement callback arrives.
                'id': r.serial_number or r.id,
                'bet_id': provider_bet_id(payload_by_serial.get(stake_serial)),
                'selection_name': detail.get('selection_name') or (f"Runs: {runs}" if runs is not None else name),
                'line': runs,
                'runs': runs,
                'event_name': detail.get('event_name') or name,
                'event_key': detail.get('event_key'),
                'sport': detail.get('sport') or (r.game.category if r.game else None),
                'home': detail.get('home'),
                'away': detail.get('away'),
                'league': detail.get('league'),
                'market_name': detail.get('market_name') or (r.game.category if r.game else None),
                'winner': _aggregator_winner(status, detail, name),
                'side': detail.get('side'),
                'odds': detail.get('odds'),
                'stake': float(r.bet_amount),
                'bet_amount': float(r.bet_amount),
                'win_amount': float(r.win_amount),
                'balance_before': (
                    float(r.balance_before) if r.balance_before is not None else None
                ),
                'balance_after': (
                    float(r.balance_after) if r.balance_after is not None else None
                ),
                'profit_loss': (
                    None if pending else float(r.win_amount - r.bet_amount)
                ),
                'status': status,
                'remark': ' | '.join(m for m in remarks if m) or None,
                'placed_at': detail.get('placed_at') or r.created_at.isoformat(),
                'settled_at': r.settled_at.isoformat() if r.settled_at else None,
                'created_at': r.created_at.isoformat(),
                # The round as bet history serializes it, so its result can be
                # set by hand here with the same dialog and the same rule.
                'round': {
                    **game_services.serialize_round(r),
                    'editable': r.bet_amount > 0 and r.id not in split_payouts,
                },
                '_sort': r.created_at,
            })

    merged.sort(key=lambda row: row['_sort'], reverse=True)
    for row in merged:
        del row['_sort']
    return merged[:50]


def _player_financials(user_id: int) -> dict:
    """The money summary in the profile header.

    Deposits and withdrawals count completed payments only: a manual wallet
    adjustment is never a deposit or a withdrawal, matching the payment totals
    on the Deposits/Withdrawals pages and the dashboard. Gross profit is
    the player's casino + sportsbook result; net profit is that less what they
    were given in bonuses, which is what the reference's Net Profit column means.
    """
    money = Transaction.objects.filter(
        user_id=user_id, status=Transaction.Status.COMPLETED
    ).aggregate(
        deposits=Sum(Abs('amount'), filter=Q(type=Transaction.TxType.DEPOSIT)),
        withdrawals=Sum(Abs('amount'), filter=Q(type=Transaction.TxType.WITHDRAWAL)),
    )

    rounds = GameRound.objects.filter(user_id=user_id).aggregate(
        plays=Count('id'),
        bet=Sum('bet_amount'),
        won=Sum('win_amount'),
    )
    play_pl = float((rounds['won'] or 0) - (rounds['bet'] or 0))

    bonus_given = float(
        UserBonus.objects.filter(user_id=user_id).aggregate(t=Sum('amount'))['t'] or 0
    )
    gross_profit = play_pl
    login_rows = file_log_store.records(
        file_log_store.LOGIN_HISTORY,
        predicate=lambda row: row.get('user_id') == user_id,
        newest_first=True,
    )

    return {
        'deposit_amount': float(money['deposits'] or 0),
        'withdraw_amount': float(money['withdrawals'] or 0),
        'gross_profit': gross_profit,
        'net_profit': gross_profit - bonus_given,
        'bonus_given': bonus_given,
        'total_plays': rounds['plays'] or 0,
        'total_bet': float(rounds['bet'] or 0),
        'total_won': float(rounds['won'] or 0),
        'games_played_with_real_money': (
            GameRound.objects.filter(user_id=user_id, bet_amount__gt=0)
            .values('game_uid')
            .distinct()
            .count()
        ),
        'visits': len(login_rows),
        'last_logged_ip': login_rows[0].get('ip_address') if login_rows else None,
    }


def get_user_full_detail(user_id: int) -> dict:
    """Everything the player profile popup renders: the identity/money header,
    game statistics, bonuses, the cashier tables and the sportsbook bet history."""
    detail = get_user_detail(user_id)
    detail.update(_player_financials(user_id))
    # Real + bonus less holds — the balance bet history shows, which a manual
    # round result's preview counts from.
    detail['wallet_balance'] = float(
        WalletRepository.playable(WalletRepository.get(user_id))
    )

    real_stats, fun_stats = _game_statistics(user_id)
    detail['game_stats_real'] = real_stats
    detail['game_stats_fun'] = fun_stats

    detail['received_bonuses'] = _received_bonuses(user_id)

    deposits, withdrawals, history = _cashier_rows(user_id)
    detail['deposits'] = deposits
    detail['withdrawals'] = withdrawals
    detail['transaction_history'] = [r for r in history if not r['folded']]

    detail['sports_bets'] = _sports_round_rows(user_id)

    # Kept for callers that already read these two keys (the older popup and
    # the agent panel), so widening the payload stays backwards compatible.
    detail['transactions'] = [
        {
            'id': t['id'],
            'type': t['type'],
            'amount': t['amount'],
            'status': t['status'],
            'payment_method': t['provider'],
            'created_at': t['created_at'],
        }
        for t in history[:20]
    ]
    bets = (
        GameRound.objects.select_related(
            'game', 'game__provider', 'session', 'session__game', 'session__game__provider',
        )
        .filter(user_id=user_id)
        .order_by('-created_at')[:20]
    )
    detail['bets'] = [
        {
            'id': b.id,
            'game_name': game_services.displayed_game(b)[0],
            'bet_amount': float(b.bet_amount),
            'payout': float(b.win_amount),
            'status': (
                'pending' if b.settle_status == GameRound.SettleStatus.PENDING
                else ('won' if b.win_amount - b.bet_amount >= 0 else 'lost')
            ),
            'created_at': b.created_at.isoformat(),
        }
        for b in bets
    ]
    return detail


def reset_user_password(user_id: int, new_password: str) -> dict:
    """Set a player's password from the profile popup's Reset Password action."""
    if not new_password or len(new_password) < 6:
        raise ValueError('Password must be at least 6 characters')
    user = User.objects.get(id=user_id)
    user.password_hash = hash_password(new_password)
    user.save(update_fields=['password_hash', 'updated_at'])
    return {'updated': True, 'user_id': user_id}


def find_duplicate_accounts(user_id: int) -> list[dict]:
    """Other accounts that share an identifying trace with this one.

    The reference's Duplicate Accounts action looks for the signals a multi-
    accounting player leaves behind: the same signup IP, a login from the same
    IP, or a shared phone. Each match says which signal matched so an
    operator can judge how strong it is.
    """
    user = User.objects.get(id=user_id)

    ips = set()
    if user.signup_ip:
        ips.add(user.signup_ip)
    login_rows = file_log_store.records(
        file_log_store.LOGIN_HISTORY,
        predicate=lambda row: row.get('user_id') == user_id and bool(row.get('ip_address')),
        newest_first=True,
    )
    ips.update(row.get('ip_address') for row in login_rows[:20])

    matched: dict[int, set] = {}

    def _mark(uid, reason):
        if uid and uid != user_id:
            matched.setdefault(uid, set()).add(reason)

    if ips:
        for uid in (
            User.objects.filter(signup_ip__in=ips)
            .exclude(id=user_id)
            .values_list('id', flat=True)
        ):
            _mark(uid, 'signup IP')
        for uid in {
            row.get('user_id') for row in file_log_store.records(
                file_log_store.LOGIN_HISTORY,
                predicate=lambda row: (
                    row.get('ip_address') in ips and row.get('user_id') != user_id
                ),
            ) if row.get('user_id')
        }:
            _mark(uid, 'login IP')

    if user.phone:
        for uid in (
            User.objects.filter(phone=user.phone)
            .exclude(id=user_id)
            .values_list('id', flat=True)
        ):
            _mark(uid, 'phone')

    if not matched:
        return []

    rows = User.objects.select_related('wallet').filter(id__in=matched.keys())
    out = []
    for u in rows:
        try:
            balance = float(u.wallet.main_balance)
            bonus_balance = float(u.wallet.bonus_balance)
        except Wallet.DoesNotExist:
            balance = 0.0
            bonus_balance = 0.0
        out.append(
            {
                'id': u.id,
                'username': u.username,
                'full_name': u.full_name,
                'phone': u.phone,
                'signup_ip': u.signup_ip,
                'account_status': u.account_status,
                'created_at': u.created_at.isoformat(),
                'main_balance': balance,
                'bonus_balance': bonus_balance,
                'matched_on': sorted(matched[u.id]),
            }
        )
    out.sort(key=lambda r: r['created_at'], reverse=True)
    return out


def get_dashboard_tables(days: int = 7, top_n: int = 10) -> dict:
    """The six breakdown tables on the dashboard: daily deposit/withdrawal/
    signup rollups for the last `days`, plus today's top-`top_n` player leaderboards."""
    now = timezone.now()
    today = timezone.localdate(now)
    since = today - timedelta(days=days - 1)

    def _daily_money(tx_type):
        rows = (
            Transaction.objects.filter(
                type=tx_type,
                status=Transaction.Status.COMPLETED,
                created_at__date__gte=since,
            )
            .annotate(day=TruncDate('created_at'))
            .values('day')
            .annotate(amount=Sum('amount'), count=Count('id'))
            .order_by('-day')
        )
        return [
            {
                'date': r['day'].isoformat(),
                'amount': float(r['amount'] or 0),
                'count': r['count'],
                'average': float(r['amount'] or 0) / r['count'] if r['count'] else 0.0,
            }
            for r in rows
        ]

    # Registered members per day, with how many of them went on to deposit.
    # Pulled in one pass: bucket each new user by signup day, then check
    # membership against the set of users who have ever deposited.
    depositor_ids = set(
        Transaction.objects.filter(
            type=Transaction.TxType.DEPOSIT,
            status=Transaction.Status.COMPLETED,
        )
        .values_list('user_id', flat=True)
        .distinct()
    )
    signup_rows = (
        User.objects.filter(
            role=User.Role.USER,
            **player_scope(),
            created_at__date__gte=since,
        )
        .annotate(day=TruncDate('created_at'))
        .values_list('day', 'id')
    )
    by_day: dict = {}
    for day, uid in signup_rows:
        bucket = by_day.setdefault(day, {'count': 0, 'hadDeposit': 0})
        bucket['count'] += 1
        if uid in depositor_ids:
            bucket['hadDeposit'] += 1
    registered = [
        {
            'date': day.isoformat(),
            'count': b['count'],
            'hadDeposit': b['hadDeposit'],
            'conversionRate': (b['hadDeposit'] / b['count'] * 100) if b['count'] else 0.0,
        }
        for day, b in sorted(by_day.items(), reverse=True)
    ]

    def _top_by(tx_type, order_field):
        """Top players today by transaction count or total amount."""
        rows = (
            Transaction.objects.filter(
                type=tx_type,
                status=Transaction.Status.COMPLETED,
                created_at__date=today,
            )
            .values('user_id', 'user__username', 'user__full_name')
            .annotate(count=Count('id'), total=Sum('amount'))
            .order_by(order_field)[:top_n]
        )
        return [
            {
                'userId': r['user_id'],
                'player': r['user__full_name'] or r['user__username'],
                'count': r['count'],
                'total': float(r['total'] or 0),
            }
            for r in rows
        ]

    # Single largest deposits today, one row per transaction.
    max_rows = (
        Transaction.objects.filter(
            type=Transaction.TxType.DEPOSIT,
            status=Transaction.Status.COMPLETED,
            created_at__date=today,
        )
        .select_related('user')
        .order_by('-amount')[:top_n]
    )
    deposit_max = [
        {
            'userId': t.user_id,
            'player': t.user.full_name or t.user.username,
            'amount': float(t.amount),
            'time': t.created_at.isoformat(),
            'method': t.payment_method or '—',
        }
        for t in max_rows
    ]

    return {
        'deposits': _daily_money(Transaction.TxType.DEPOSIT),
        'withdrawals': _daily_money(Transaction.TxType.WITHDRAWAL),
        'registered': registered,
        'depositCountTop': _top_by(Transaction.TxType.DEPOSIT, '-count'),
        'depositMaxTop': deposit_max,
        'withdrawCountTop': _top_by(Transaction.TxType.WITHDRAWAL, '-count'),
    }
