"""The affiliate portal's transaction report: deposits and withdrawals of an
affiliate's own players, day by day.

    GET /api/v1/affiliate/transactions?from=&to=&player=          totals and days
    GET /api/v1/affiliate/transactions/day?date=&player=          one day, by player
    GET /api/v1/affiliate/transactions/export?from=&to=&player=&view=transactions|daily

Who is in it. The affiliate's direct players only (a sub-affiliate's players
are the sub-affiliate's), and only what a player requested while they were the
affiliate's: a player staff assigned last week brings no history with them.
Manual wallet adjustments are other transaction types and never appear.

What an affiliate sees. A player by username, as everywhere in the portal
(``affiliate_plus.portal_player``); a transaction as its type, amount, status
and when it was requested and completed. Never the payment method, gateway
ids, reference number, proof of payment, decline text or notes.

Which day. A transaction sits on the day it was requested (``created_at``),
like the admin Deposits and Withdrawals pages, and stays there when its status
changes. Totals count completed transactions only. Pending and processing ones
are in progress; failed, rejected and cancelled ones are listed and counted
but never added to a total.
"""

from datetime import date, timedelta

from django.db.models import Count, F, Sum
from django.db.models.functions import TruncDate
from django.utils import timezone

from core.affiliate_models import AffiliateReferral
from core.affiliate_plus import _attributed_since, transactions_export_allowed
from core.affiliate_services import ZERO, _dt_range, _iso, f, money
from core.models import Transaction, User

MAX_DAYS = 366
DEFAULT_DAYS = 30
# Rows in one day's detail, and in one export. Far above what one affiliate's
# players do; past it the answer says it was cut short.
DAY_LIMIT = 5000
EXPORT_LIMIT = 100_000

DEPOSIT = Transaction.TxType.DEPOSIT.value
WITHDRAWAL = Transaction.TxType.WITHDRAWAL.value
KINDS = {DEPOSIT: 'deposits', WITHDRAWAL: 'withdrawals'}
TYPE_LABELS = {DEPOSIT: 'Deposit', WITHDRAWAL: 'Withdrawal'}
STATUS_LABELS = dict(Transaction.Status.choices)

# Every status belongs to one group. Only `completed` is money that moved.
GROUPS = {
    'completed': ('completed',),
    'in_progress': ('pending', 'processing'),
    'unsuccessful': ('failed', 'rejected', 'cancelled'),
}
GROUP_OF = {status: group for group, statuses in GROUPS.items() for status in statuses}

EXPORT_VIEWS = ('transactions', 'daily')
EXPORT_BLOCKED = ('Downloading this report is not enabled for your account. '
                  'Ask your affiliate manager if you need it.')


class ReportError(ValueError):
    def __init__(self, message: str, status: int = 400):
        super().__init__(message)
        self.status = status


def _parse_day(value, name: str) -> date:
    try:
        return date.fromisoformat(str(value).strip())
    except (TypeError, ValueError):
        raise ReportError(f'{name} must be a date (YYYY-MM-DD).')


def _bounds(date_from, date_to) -> tuple[date, date]:
    end = _parse_day(date_to, 'To') if date_to else timezone.localdate()
    start = (_parse_day(date_from, 'From') if date_from
             else end - timedelta(days=DEFAULT_DAYS - 1))
    if start > end:
        raise ReportError('The start date is after the end date.')
    if (end - start).days + 1 > MAX_DAYS:
        raise ReportError(f'Choose a range of at most {MAX_DAYS} days.')
    return start, end


def _referral(affiliate, player):
    """The player filter: a referral id, and only one of the affiliate's own."""
    if player in (None, ''):
        return None
    try:
        referral_id = int(player)
    except (TypeError, ValueError):
        raise ReportError('Player not found.', 404)
    referral = AffiliateReferral.objects.filter(
        id=referral_id, affiliate_id=affiliate.id).first()
    if referral is None:
        raise ReportError('Player not found.', 404)
    return referral


def _transactions(affiliate, begin, finish, referral=None):
    """Deposits and withdrawals the affiliate's players requested in
    [begin, finish), each while the player was the affiliate's."""
    qs = Transaction.objects.filter(
        user_id__in=AffiliateReferral.objects.filter(
            affiliate_id=affiliate.id).values('user_id'),
        type__in=list(KINDS), created_at__gte=begin, created_at__lt=finish,
    ).alias(since=_attributed_since()).filter(created_at__gte=F('since'))
    if referral is not None:
        qs = qs.filter(user_id=referral.user_id)
    return qs


def _blank() -> dict:
    return {kind: {group: {'amount': ZERO, 'count': 0} for group in GROUPS}
            for kind in KINDS.values()}


def _add(bucket: dict, tx_type: str, status: str, amount, count: int = 1) -> None:
    cell = bucket[KINDS[tx_type]][GROUP_OF.get(status, 'unsuccessful')]
    cell['amount'] += money(amount or 0)
    cell['count'] += count


def _money(bucket: dict) -> dict:
    return {kind: {group: {'amount': f(cell['amount']), 'count': cell['count']}
                   for group, cell in groups.items()}
            for kind, groups in bucket.items()}


def _players(affiliate, user_ids) -> dict:
    """{user_id: {'id': referral id, 'username'}}: how the portal names a player."""
    user_ids = list(user_ids)
    if not user_ids:
        return {}
    referrals = dict(AffiliateReferral.objects.filter(
        affiliate_id=affiliate.id, user_id__in=user_ids).values_list('user_id', 'id'))
    names = dict(User.objects.filter(id__in=user_ids).values_list('id', 'username'))
    return {
        uid: {'id': referrals.get(uid),
              'username': names.get(uid) or f'Player #{referrals.get(uid)}'}
        for uid in user_ids
    }


def _by_day(qs):
    return qs.annotate(day=TruncDate('created_at'))


def report(affiliate, date_from=None, date_to=None, player=None) -> dict:
    """Totals for the range, one row per day with transactions (newest
    first), and the players to filter by: everyone with a transaction in the
    range."""
    start, end = _bounds(date_from, date_to)
    begin, finish = _dt_range(start, end)
    referral = _referral(affiliate, player)
    everyone = _transactions(affiliate, begin, finish)
    qs = everyone if referral is None else everyone.filter(user_id=referral.user_id)

    totals, days = _blank(), {}
    for row in (_by_day(qs).values('day', 'type', 'status')
                .annotate(total=Sum('amount'), n=Count('id')).order_by()):
        _add(totals, row['type'], row['status'], row['total'], row['n'])
        _add(days.setdefault(row['day'], _blank()), row['type'], row['status'],
             row['total'], row['n'])
    counts = {
        row['day']: row for row in _by_day(qs).values('day').annotate(
            players=Count('user_id', distinct=True), n=Count('id')).order_by()
    }

    options = _players(affiliate, everyone.values_list('user_id', flat=True)
                       .order_by().distinct())
    chosen = None
    if referral is not None:
        chosen = (_players(affiliate, [referral.user_id]).get(referral.user_id)
                  or {'id': referral.id, 'username': f'Player #{referral.id}'})

    return {
        'range': {'from': start.isoformat(), 'to': end.isoformat()},
        'max_days': MAX_DAYS,
        'player': chosen,
        'can_export': transactions_export_allowed(affiliate.id),
        'totals': {
            **_money(totals),
            'transactions': sum(row['n'] for row in counts.values()),
            'players': qs.values('user_id').order_by().distinct().count(),
        },
        'days': [
            {'date': day.isoformat(), **_money(days[day]),
             'transactions': counts[day]['n'], 'players': counts[day]['players']}
            for day in sorted(days, reverse=True)
        ],
        'players': sorted((p for p in options.values() if p['id']),
                          key=lambda p: p['username'].lower()),
    }


def _transaction(row) -> dict:
    completed = row['status'] == Transaction.Status.COMPLETED
    return {
        'type': row['type'],
        'amount': f(row['amount']),
        'status': row['status'],
        'status_label': STATUS_LABELS.get(row['status'], row['status']),
        'requested_at': _iso(row['created_at']),
        # Completion stamps updated_at; any other status has no completion.
        'completed_at': _iso(row['updated_at']) if completed else None,
    }


def day_detail(affiliate, day, player=None) -> dict:
    """One day's transactions, grouped by player, each player with their
    totals for the day and every transaction in the order requested."""
    when = _parse_day(day, 'Date')
    begin, finish = _dt_range(when, when)
    referral = _referral(affiliate, player)
    rows = list(
        _transactions(affiliate, begin, finish, referral).order_by('created_at', 'id')
        .values('user_id', 'type', 'amount', 'status', 'created_at', 'updated_at')
        [:DAY_LIMIT + 1]
    )
    truncated = len(rows) > DAY_LIMIT
    rows = rows[:DAY_LIMIT]
    names = _players(affiliate, {row['user_id'] for row in rows})

    grouped = {}
    for row in rows:
        entry = grouped.get(row['user_id'])
        if entry is None:
            entry = grouped[row['user_id']] = {
                **names[row['user_id']], 'money': _blank(), 'transactions': []}
        _add(entry['money'], row['type'], row['status'], row['amount'])
        entry['transactions'].append(_transaction(row))
    players = []
    for entry in grouped.values():
        bucket = entry.pop('money')
        players.append({**entry, **_money(bucket)})
    players.sort(key=lambda p: p['username'].lower())
    return {'date': when.isoformat(), 'players': players, 'truncated': truncated}


def _transaction_rows(affiliate, qs):
    yield ['Requested on', 'Requested at', 'Username', 'Type', 'Amount', 'Status',
           'Completed at']
    names = _players(affiliate, qs.values_list('user_id', flat=True).order_by().distinct())
    for row in (qs.order_by('created_at', 'id')
                .values('user_id', 'type', 'amount', 'status', 'created_at', 'updated_at')
                [:EXPORT_LIMIT].iterator()):
        local = timezone.localtime(row['created_at'])
        tx = _transaction(row)
        yield [local.date().isoformat(), local.strftime('%H:%M:%S'),
               names[row['user_id']]['username'], TYPE_LABELS[row['type']], tx['amount'],
               tx['status_label'], tx['completed_at'] or '']


def _daily_rows(affiliate, qs):
    """One line per player per day: what they moved that day, in total."""
    yield ['Date', 'Username', 'Deposits', 'Deposit count', 'Withdrawals',
           'Withdrawal count', 'Deposits in progress', 'Withdrawals in progress',
           'Unsuccessful']
    cells = {}
    for row in (_by_day(qs).values('day', 'user_id', 'type', 'status')
                .annotate(total=Sum('amount'), n=Count('id')).order_by()):
        _add(cells.setdefault((row['day'], row['user_id']), _blank()),
             row['type'], row['status'], row['total'], row['n'])
    names = _players(affiliate, {uid for _, uid in cells})
    for day, uid in sorted(cells, key=lambda k: (k[0], names[k[1]]['username'].lower())):
        m = _money(cells[(day, uid)])
        dep, wd = m['deposits'], m['withdrawals']
        yield [day.isoformat(), names[uid]['username'],
               dep['completed']['amount'], dep['completed']['count'],
               wd['completed']['amount'], wd['completed']['count'],
               dep['in_progress']['amount'], wd['in_progress']['amount'],
               dep['unsuccessful']['count'] + wd['unsuccessful']['count']]


def export(affiliate, date_from=None, date_to=None, player=None,
           view='transactions'):
    """CSV rows and a file name for the report, checked before anything is
    streamed: an error after the first row could not be reported."""
    if not transactions_export_allowed(affiliate.id):
        raise ReportError(EXPORT_BLOCKED, 403)
    if view not in EXPORT_VIEWS:
        raise ReportError('Choose an export: transactions or daily.')
    start, end = _bounds(date_from, date_to)
    begin, finish = _dt_range(start, end)
    qs = _transactions(affiliate, begin, finish, _referral(affiliate, player))
    rows = _daily_rows(affiliate, qs) if view == 'daily' else _transaction_rows(affiliate, qs)
    suffix = '-daily' if view == 'daily' else ''
    return rows, f'transactions{suffix}-{affiliate.code}-{start}-to-{end}'
