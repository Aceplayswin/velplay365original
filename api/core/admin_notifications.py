"""Live notifications for the admin console, and its sidebar's pending counts.

The console asks for these itself while it is open. There is no push: no FCM,
no service worker, no queue of undelivered messages. Nothing is stored here
either. Each request reads the source rows directly:

* ``deposit`` / ``withdrawal``: a player's request, from
  :func:`core.services.create_deposit` / :func:`core.services.create_withdrawal`.
  Money staff move themselves is left out. Manual adjustments have their own
  ledger types, and an agent's credit transfer is written as a completed
  deposit or withdrawal with ``payment_method='agent_transfer'``.
* ``agent_application`` / ``affiliate_application``: a row the public apply
  form created. Those always carry ``applied_at``; accounts staff create
  directly leave it NULL.

An account sees only the kinds its role may view (the Deposits, Withdrawals,
Agent Applications and Affiliate Applications pages). Everything is read from
live, even while the console is on a Demo page: demo players are not real money.

The cursor is a server timestamp, not a row id. A row's ``created_at`` is
stamped before its transaction commits, so a row can become visible after a
poll has already passed its time (or, with ids, after a higher id has been
seen). Each poll therefore looks back ``OVERLAP`` before the cursor, and the
console drops any row it has already announced by its ``key``.
"""

from datetime import datetime, timedelta, timezone as dt_timezone

from django.utils import timezone

from core.admin_services import CASHIER_TABS, access_for_admin
from core.models import Agent, Affiliate, LoginAlert, Transaction
from tenants.state import LIVE_DB_ALIAS

# How far before the cursor each poll looks again for late-committed rows.
OVERLAP = timedelta(seconds=30)
# The "while you were away" summary counts back at most this far.
MAX_LOOKBACK = timedelta(days=30)
# Most rows of one kind returned by a single poll. A burst larger than this is
# still announced, as a count, from the rows that are returned.
ITEM_LIMIT = 50

AGENT_TRANSFER = 'agent_transfer'

# Notification kind -> the console page module whose view grant it needs.
KIND_MODULES = {
    'deposit': 'deposits',
    'withdrawal': 'withdrawals',
    'agent_application': 'agent_applications',
    'affiliate_application': 'affiliate_applications',
    'login_alert': 'blocked_ip',
}


def allowed_kinds(admin_id) -> list[str]:
    """The kinds this console account may be told about, in a fixed order."""
    access = access_for_admin(admin_id)
    if access['unrestricted']:
        return list(KIND_MODULES)
    viewable = {p['module'] for p in access['permissions'] if p['permission'] == 'view'}
    return [kind for kind, module in KIND_MODULES.items() if module in viewable]


# --- Sources ---------------------------------------------------------------
# Each returns the rows of one kind created at or after ``since``, newest first.

def _player_requests(tx_type, since):
    return (
        Transaction.objects.using(LIVE_DB_ALIAS)
        .filter(type=tx_type, created_at__gte=since)
        # exclude() keeps rows whose payment_method is NULL.
        .exclude(payment_method=AGENT_TRANSFER)
        .order_by('-created_at', '-id')
    )


def _agent_applications(since):
    return (
        Agent.objects.using(LIVE_DB_ALIAS)
        .filter(applied_at__gte=since)
        .order_by('-applied_at', '-id')
    )


def _affiliate_applications(since):
    return (
        Affiliate.objects.using(LIVE_DB_ALIAS)
        .filter(applied_at__gte=since)
        .order_by('-applied_at', '-id')
    )


SOURCES = {
    'login_alert': lambda since: LoginAlert.objects.using(LIVE_DB_ALIAS)
        .filter(created_at__gte=since).order_by('-created_at', '-id'),
    'deposit': lambda since: _player_requests(Transaction.TxType.DEPOSIT, since),
    'withdrawal': lambda since: _player_requests(Transaction.TxType.WITHDRAWAL, since),
    'agent_application': _agent_applications,
    'affiliate_application': _affiliate_applications,
}


# --- Pending counts --------------------------------------------------------
# What each page still has to decide, for the console's sidebar counters. Each
# matches the page's own figure: the Pending tab of Deposits and Withdrawals
# (CASHIER_TABS, so `processing` counts too), and the `pending` summary of the
# two application queues. Every date, not just the day a cashier page opens on.

def _pending_requests(tx_type):
    return (
        Transaction.objects.using(LIVE_DB_ALIAS)
        .filter(type=tx_type, status__in=CASHIER_TABS['pending'])
        .count()
    )


PENDING = {
    'deposit': lambda: _pending_requests(Transaction.TxType.DEPOSIT),
    'withdrawal': lambda: _pending_requests(Transaction.TxType.WITHDRAWAL),
    'agent_application': lambda: (
        Agent.objects.using(LIVE_DB_ALIAS).filter(status=Agent.Status.PENDING).count()
    ),
    'affiliate_application': lambda: (
        Affiliate.objects.using(LIVE_DB_ALIAS).filter(status=Affiliate.Status.PENDING).count()
    ),
}


def pending_counts(kinds) -> dict:
    return {kind: PENDING[kind]() for kind in kinds if kind in PENDING}


# --- Serialization ---------------------------------------------------------

def _iso(value):
    return value.isoformat() if value else None


def _cashier_item(kind, tx: Transaction) -> dict:
    player = tx.user
    return {
        'key': f'{kind}:{tx.id}',
        'kind': kind,
        'id': tx.id,
        'at': _iso(tx.created_at),
        'amount': float(tx.amount),
        'currency': tx.currency,
        'method': tx.payment_method,
        'status': tx.status,
        'player': {
            'id': player.id,
            'username': player.username,
            'fullName': player.full_name,
        },
    }


def _agent_item(agent: Agent) -> dict:
    return {
        'key': f'agent_application:{agent.id}',
        'kind': 'agent_application',
        'id': agent.id,
        'at': _iso(agent.applied_at),
        'name': agent.name,
        'username': agent.username,
        'company': agent.company_name,
        'email': agent.contact_email,
        'status': agent.status,
    }


def _affiliate_item(affiliate: Affiliate) -> dict:
    return {
        'key': f'affiliate_application:{affiliate.id}',
        'kind': 'affiliate_application',
        'id': affiliate.id,
        'at': _iso(affiliate.applied_at),
        'name': affiliate.name,
        'company': affiliate.company_name,
        'email': affiliate.email,
        'status': affiliate.status,
    }


def _items(kind, since) -> list[dict]:
    rows = SOURCES[kind](since)
    if kind == 'login_alert':
        return [{'key': f'login_alert:{row.id}', 'kind': kind, 'id': row.id,
                 'realm': row.realm, 'accountId': row.account_id, 'ip': row.ip_address,
                 'at': _iso(row.created_at)} for row in rows[:ITEM_LIMIT]]
    if kind in ('deposit', 'withdrawal'):
        return [_cashier_item(kind, tx) for tx in rows.select_related('user')[:ITEM_LIMIT]]
    if kind == 'agent_application':
        return [_agent_item(agent) for agent in rows[:ITEM_LIMIT]]
    return [_affiliate_item(affiliate) for affiliate in rows[:ITEM_LIMIT]]


def _keys(kind, since) -> list[str]:
    ids = SOURCES[kind](since).values_list('id', flat=True)[:ITEM_LIMIT]
    return [f'{kind}:{pk}' for pk in ids]


# --- Cursor ----------------------------------------------------------------

def to_ms(value: datetime) -> int:
    return int(value.timestamp() * 1000)


def parse_cursor(raw) -> datetime | None:
    """The ``after`` query value (epoch milliseconds) as an aware datetime."""
    if raw in (None, ''):
        return None
    try:
        ms = int(raw)
    except (TypeError, ValueError):
        raise ValueError('after must be a timestamp in milliseconds') from None
    try:
        return datetime.fromtimestamp(ms / 1000, tz=dt_timezone.utc)
    except (OverflowError, OSError, ValueError):
        raise ValueError('after is out of range') from None


# --- Feed ------------------------------------------------------------------

def feed(admin_id, *, after: datetime | None = None, summary: bool = False) -> dict:
    """What the console should announce since ``after``.

    Three ways to call it:

    * no ``after``: the console just opened and has nothing to compare
      against. Returns no items, only a cursor;
    * ``after`` with ``summary``: the console opened after being closed since
      ``after``. Returns a count per kind for one "while you were away" summary;
    * ``after`` alone: a regular poll. Returns every row since ``after``, less
      ``OVERLAP``. Rows announced before are dropped by the console.

    The first two also return ``seen``: the rows the next poll's look-back will
    return again, so the console does not announce what it just summarised.
    Every call returns ``pending``, the sidebar counters. Pass the returned
    ``now`` as the next ``after``.
    """
    now = timezone.now()
    kinds = allowed_kinds(admin_id)
    result = {
        'now': to_ms(now),
        'kinds': kinds,
        'items': [],
        'pending': pending_counts(kinds),
    }

    if after is not None:
        # A clock that ran ahead, or a very old cursor, is pulled into range.
        after = min(max(after, now - MAX_LOOKBACK), now)

    if after is None or summary:
        if summary and after is not None:
            result['summary'] = {kind: SOURCES[kind](after).count() for kind in kinds}
        tail = now - OVERLAP
        result['seen'] = [key for kind in kinds for key in _keys(kind, tail)]
        return result

    since = after - OVERLAP
    items = [item for kind in kinds for item in _items(kind, since)]
    # Every source filters on its timestamp, so `at` is never empty here.
    items.sort(key=lambda item: datetime.fromisoformat(item['at']), reverse=True)
    result['items'] = items
    return result
