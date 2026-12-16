"""Affiliate portal extensions.

Everything the portal gained after the original build — deal terms, a live
"since last settlement" estimate, round-level player activity, enriched
referrals, deeper reports, performance tiers — lives here rather than inside
:mod:`core.affiliate_services`, so the original endpoints keep returning exactly
what they always did.

Rules this module keeps:

* **Read-only towards money.** Nothing here writes a ledger row. The live
  estimate re-runs the engine's maths over "last settled day -> now" and says
  so; the commission engine remains the only writer. The two exceptions are
  explicit admin actions: :func:`recalculate_tiers` (only when an admin has
  switched the tier ladder on) and per-affiliate settings.
* **Fails soft.** Per-affiliate settings come from ``affiliate_extras``. If that
  table has not been created yet (``python manage.py ensure_affiliate_extras``)
  every reader falls back to today's defaults instead of erroring.
* **Programme switches win.** Each portal feature can be turned off from the
  admin Global Settings screen; a disabled feature returns ``enabled: False``.
"""

from __future__ import annotations

import logging
import secrets
from datetime import date, timedelta
from decimal import Decimal

from django.db import DatabaseError
from django.db.models import Count, F, Max, OuterRef, Q, Subquery, Sum
from django.db.models.functions import Coalesce
from django.utils import timezone

from core.affiliate_models import (Affiliate, AffiliateAuditLog, AffiliateClick,
                                   AffiliateCommissionLedger,
                                   AffiliateCommissionRun, AffiliateExtra,
                                   AffiliateLink, AffiliateReferral)
from core.affiliate_services import (DEFAULT_PROGRAM_SETTINGS, ZERO,
                                     _available_balance, _descendant_ids, _dt_range,
                                     _iso, _range_bounds, audit, commission_rate_for,
                                     cpa_amount_for, f, get_program_settings,
                                     get_reports, inr, min_deposit_for,
                                     min_redeposits_for, money, notify,
                                     override_rate_for, payout_threshold_for,
                                     qualification_period_for,
                                     qualification_required, serialize_ledger_entry,
                                     signed_up_between)
from core.models import GameRound, Transaction, User, UserBonus
from tenants.state import tenant_atomic

logger = logging.getLogger('affiliate')

SCHEMA_HINT = ('This feature needs a database update. Ask an administrator to run '
               '"python manage.py ensure_affiliate_extras".')

# The revenue-share base. 'ngr' is the programme standard and every affiliate's
# default: GGR - bonuses - provider fees - payment costs over the commission
# period (core.affiliate_ngr). 'ggr' (stakes - wins) and 'net_deposit' are
# older bases an admin can keep a partner on.
BASIS_LABELS = {
    'ngr': 'NGR (GGR - bonuses - provider fees - payment costs)',
    'ggr': 'GGR (stakes - wins), legacy',
    'net_deposit': 'Net deposits (deposits - withdrawals)',
}
BASIS_SENTENCES = {
    'ngr': ('net gaming revenue: gaming revenue (stakes minus winnings) minus the bonus '
            'money credited to the players, game provider fees and payment costs'),
    'ggr': 'gaming revenue (stakes minus wins{bonus})',
    'net_deposit': 'net deposits (deposits minus withdrawals)',
}
COMMISSION_TYPE_LABELS = {
    'revenue_share': 'Revenue share',
    'cpa': 'CPA',
    'hybrid': 'Hybrid (CPA + revenue share)',
}
CHUNK = 900  # keeps IN (...) lists well inside MySQL's comfortable range


# ---------------------------------------------------------------------------
# Per-affiliate settings (affiliate_extras)
# ---------------------------------------------------------------------------

EXTRA_DEFAULTS = {
    'revshare_basis': AffiliateExtra.RevshareBasis.NGR,
    'settlement_cycle': AffiliateExtra.SettlementCycle.DEFAULT,
    'settlement_days': None,
    'tier_locked': False,
    'website': None,
    'transactions_export': None,
}


# Columns added to affiliate_extras after it first shipped. A database that has
# the table but not these columns still reads every other setting correctly.
# Oldest first: a database missing only the newest column keeps the older ones.
LATE_EXTRA_COLUMNS = {'settlement_cycle': 'default', 'settlement_days': None,
                      'transactions_export': None}


def _read_extras(build):
    """Run ``build(queryset)`` against affiliate_extras, failing soft.

    Tries the full row first. If that fails (a later column not yet added),
    retries without the late columns and fills them with their defaults, so a
    missing settlement_cycle column can never silently reset, say, a
    net-deposit basis. Returns None when the table itself is missing.
    """
    try:
        return list(build(AffiliateExtra.objects.all()))
    except DatabaseError:
        pass
    late = list(LATE_EXTRA_COLUMNS)
    # Drop the newest columns first, so a saved settlement cycle still reads
    # while only the custom-dates column is missing.
    for count in range(1, len(late) + 1):
        missing = late[-count:]
        try:
            rows = list(build(AffiliateExtra.objects.defer(*missing)))
        except DatabaseError:
            continue
        logger.warning('affiliate_extras is missing %s; run ensure_affiliate_extras', missing)
        for row in rows:
            row.__dict__.update({name: LATE_EXTRA_COLUMNS[name] for name in missing})
        return rows
    logger.warning('affiliate_extras unavailable; using defaults')
    return None


def get_extra(affiliate_id: int) -> AffiliateExtra | None:
    """The settings row, or None when there is none (or no table yet)."""
    rows = _read_extras(lambda qs: qs.filter(affiliate_id=affiliate_id)[:1])
    return rows[0] if rows else None


def extra_values(affiliate_id: int) -> dict:
    row = get_extra(affiliate_id)
    values = dict(EXTRA_DEFAULTS)
    if row:
        for key in EXTRA_DEFAULTS:
            value = getattr(row, key)
            if value is not None:
                values[key] = value
    return values


def extras_by_affiliate(affiliate_ids=None) -> dict:
    """Bulk read for the commission engine. Never raises."""
    def build(qs):
        if affiliate_ids is not None:
            qs = qs.filter(affiliate_id__in=list(affiliate_ids))
        return qs
    return {row.affiliate_id: row for row in (_read_extras(build) or [])}


def save_extra(affiliate_id: int, **fields) -> AffiliateExtra:
    try:
        with tenant_atomic():
            row, _ = AffiliateExtra.objects.get_or_create(affiliate_id=affiliate_id)
            for key, value in fields.items():
                setattr(row, key, value)
            row.save()
        return row
    except DatabaseError as exc:
        logger.exception('affiliate_extras write failed')
        raise ValueError(SCHEMA_HINT) from exc


def transactions_export_allowed(affiliate_id: int, settings: dict | None = None) -> bool:
    """May the affiliate download their transaction report?

    The affiliate's own setting when the admin made one, otherwise the
    programme switch. Off unless an admin turns it on.
    """
    override = getattr(get_extra(affiliate_id), 'transactions_export', None)
    if override is not None:
        return bool(override)
    return _bool(settings or get_program_settings(), 'portal_transactions_export_enabled')


def revshare_basis_for(affiliate_id: int, extras: dict | None = None) -> str:
    row = extras.get(affiliate_id) if extras is not None else get_extra(affiliate_id)
    basis = getattr(row, 'revshare_basis', None) or AffiliateExtra.RevshareBasis.NGR
    return basis if basis in BASIS_LABELS else AffiliateExtra.RevshareBasis.NGR


SETTLEMENT_LABELS = {
    'default': 'Programme default',
    'daily': 'Daily',
    'weekly': 'Weekly (every Monday)',
    'monthly': 'Monthly (1st of the month)',
    'semi_monthly': 'Twice a month (1st & 16th)',
    'custom': 'Custom dates',
    'manual': 'Manual approval only',
}
# Cycles that settle on fixed days of the month. 'custom' days are per affiliate.
MONTH_DAY_CYCLES = {'monthly': [1], 'semi_monthly': [1, 16]}
MAX_CUSTOM_DAYS = 10


def parse_settlement_days(raw) -> list[int]:
    """Clean a list (or "5,20") of days of the month: unique, sorted, 1-31."""
    if raw is None:
        return []
    items = raw if isinstance(raw, (list, tuple)) else str(raw).split(',')
    days = set()
    for item in items:
        try:
            day = int(str(item).strip())
        except (TypeError, ValueError):
            continue
        if 1 <= day <= 31:
            days.add(day)
    return sorted(days)


def settlement_cycle_for(affiliate_id: int, extras: dict | None = None) -> str:
    row = extras.get(affiliate_id) if extras is not None else get_extra(affiliate_id)
    cycle = getattr(row, 'settlement_cycle', None) or 'default'
    return cycle if cycle in SETTLEMENT_LABELS else 'default'


def settlement_days_for(affiliate_id: int, extras: dict | None = None) -> list[int]:
    """Custom settlement days of the month (empty unless the cycle is custom)."""
    row = extras.get(affiliate_id) if extras is not None else get_extra(affiliate_id)
    return parse_settlement_days(getattr(row, 'settlement_days', None))


def cycle_month_days(cycle: str, days=None) -> list[int]:
    """Days of the month a cycle settles on ([] for non month-based cycles)."""
    if cycle == 'custom':
        return parse_settlement_days(days)
    return list(MONTH_DAY_CYCLES.get(cycle, []))


def _month_day(year: int, month: int, day: int):
    """That day of that month, or the month's last day if it is shorter."""
    import calendar
    from datetime import date as date_cls

    return date_cls(year, month, min(day, calendar.monthrange(year, month)[1]))


def _shift_month(day, months: int):
    month = day.month - 1 + months
    return day.year + month // 12, month % 12 + 1


def last_settlement_day(day, month_days: list[int]):
    """Most recent settlement date on or before ``day`` (None if no days)."""
    if not month_days:
        return None
    candidates = []
    for shift in (0, -1):
        year, month = _shift_month(day, shift)
        candidates += [_month_day(year, month, d) for d in month_days]
    return max(c for c in candidates if c <= day)


def next_settlement_day(day, month_days: list[int]):
    """First settlement date after ``day`` (None if no days)."""
    if not month_days:
        return None
    candidates = []
    for shift in (0, 1):
        year, month = _shift_month(day, shift)
        candidates += [_month_day(year, month, d) for d in month_days]
    return min(c for c in candidates if c > day)


def _ordinal(n: int) -> str:
    suffix = 'th' if 10 <= n % 100 <= 20 else {1: 'st', 2: 'nd', 3: 'rd'}.get(n % 10, 'th')
    return f'{n}{suffix}'


def _days_text(month_days: list[int]) -> str:
    names = [_ordinal(d) for d in month_days]
    return names[0] if len(names) == 1 else ', '.join(names[:-1]) + ' and ' + names[-1]


def settlement_info(cycle: str, settings: dict | None = None, days=None) -> dict:
    """How and when this affiliate's commission becomes withdrawable."""
    settings = settings or get_program_settings()
    hold = int(settings.get('auto_approve_days') or 0)
    today = timezone.localtime(timezone.now()).date()
    next_at = None
    label = None
    month_days = cycle_month_days(cycle, days)
    if cycle == 'daily':
        next_at = today + timedelta(days=1)
        text = 'Commission is approved into your balance at each daily run.'
    elif cycle == 'weekly':
        next_at = today + timedelta(days=(7 - today.weekday()) % 7 or 7)
        text = ("Each Monday, the previous week's commission (Monday to Sunday) "
                'is approved into your balance.')
    elif cycle == 'monthly':
        next_at = next_settlement_day(today, month_days)
        text = "On the 1st, the previous month's commission is approved into your balance."
    elif cycle in ('semi_monthly', 'custom') and month_days:
        next_at = next_settlement_day(today, month_days)
        when = _days_text(month_days)
        label = f'On the {when} of each month'
        text = (f'On the {when} of each month, commission earned since the previous '
                'settlement date is approved into your balance.')
        if any(d > 28 for d in month_days):
            text += ' In shorter months, a date the month lacks falls on its last day.'
    elif cycle == 'custom':
        text = 'Settlement dates have not been set yet; commission is approved by the partner team.'
    elif cycle == 'manual':
        text = 'Every commission entry is reviewed and approved by the partner team.'
    elif hold > 0:
        text = f'Commission is approved into your balance {hold} days after it is calculated.'
    else:
        text = 'Commission is reviewed and approved by the partner team.'
    if label is None:
        label = (SETTLEMENT_LABELS[cycle] if cycle != 'default'
                 else (f'After {hold} days' if hold > 0 else 'Reviewed by the partner team'))
    return {
        'cycle': cycle,
        'days': month_days if cycle == 'custom' else [],
        'label': label,
        'description': text,
        'next_at': next_at.isoformat() if next_at else None,
    }



def _bool(settings: dict, key: str) -> bool:
    value = settings.get(key, DEFAULT_PROGRAM_SETTINGS.get(key))
    if isinstance(value, str):
        return value.strip().lower() in ('1', 'true', 'yes', 'on')
    return bool(value)


def _int(value, default: int, low: int, high: int) -> int:
    try:
        number = int(value)
    except (TypeError, ValueError):
        number = default
    return max(low, min(high, number))


def portal_features(settings: dict | None = None) -> dict:
    settings = settings or get_program_settings()
    return {
        'live_estimate': _bool(settings, 'portal_live_estimate_enabled'),
        'sub_affiliate_players': _bool(settings, 'portal_show_sub_affiliate_players'),
        'tier_ladder': _bool(settings, 'tier_ladder_public') or _bool(settings, 'tier_auto_enabled'),
        'refresh_seconds': _int(settings.get('portal_refresh_seconds'), 30, 10, 600),
    }


def tier_ladder(settings: dict | None = None) -> list[dict]:
    """The configured ladder, cleaned and sorted by FTD threshold.

    Stored as JSON the admin edits freely, so it is normalised on every read
    rather than trusted.
    """
    settings = settings or get_program_settings()
    raw = settings.get('tier_ladder')
    if not isinstance(raw, list) or not raw:
        raw = DEFAULT_PROGRAM_SETTINGS['tier_ladder']
    tiers = []
    for item in raw:
        if not isinstance(item, dict):
            continue
        name = str(item.get('name') or '').strip()[:20]
        if not name:
            continue
        try:
            revshare = max(0.0, min(100.0, float(item.get('revshare') or 0)))
            cpa = max(0.0, float(item.get('cpa') or 0))
        except (TypeError, ValueError):
            revshare, cpa = 0.0, 0.0
        tiers.append({
            'name': name,
            'min_ftds': _int(item.get('min_ftds'), 0, 0, 1_000_000),
            'revshare': round(revshare, 2),
            'cpa': round(cpa, 2),
            'perks': str(item.get('perks') or '').strip()[:200],
        })
    tiers.sort(key=lambda t: t['min_ftds'])
    return tiers



def _day_start(day):
    tz = timezone.get_current_timezone()
    return timezone.make_aware(timezone.datetime.combine(day, timezone.datetime.min.time()), tz)


def settlement_watermark() -> dict:
    """Where "settled" ends and the live estimate begins.

    The engine posts whole days, so everything up to the end of the last
    completed run's ``period_end`` is on the ledger. Today is never treated as
    settled — a run that covered today is re-run tomorrow and updates its
    pending rows — so the cycle starts no later than today's midnight. Capped at
    31 days back so a stalled scheduler cannot turn this into a huge scan.
    """
    now = timezone.now()
    today_start = _day_start(timezone.localtime(now).date())
    run = None
    try:
        run = AffiliateCommissionRun.objects.filter(
            status=AffiliateCommissionRun.Status.COMPLETED, period_end__isnull=False,
        ).order_by('-period_end', '-finished_at').first()
    except DatabaseError:
        run = None
    if run:
        start = _day_start(run.period_end + timedelta(days=1))
    else:
        start = today_start
    start = min(start, today_start)
    start = max(start, today_start - timedelta(days=31))
    return {
        'start': start,
        'last_settled_at': _iso(run.finished_at) if run else None,
        'settled_through': run.period_end.isoformat() if run else None,
    }


def _chunks(values):
    values = list(values)
    for i in range(0, len(values), CHUNK):
        yield values[i:i + CHUNK]


def _attributed_since():
    """When the row's player became their current affiliate's.

    The floor for every money total the portal shows about a player: an
    affiliate sees what a player did while the player was theirs, not what
    they did before staff assigned them. For a tracking-link signup this is
    the signup itself. ``affiliate_referrals.user_id`` is unique, so this is
    one index lookup per row.
    """
    return Subquery(
        AffiliateReferral.objects.filter(user_id=OuterRef('user_id'))
        .annotate(since=Coalesce('attributed_at', 'created_at')).values('since')[:1]
    )


def round_aggregates(user_ids, begin=None, finish=None, *,
                     since_attribution: bool = False) -> dict:
    """Settled stake / win / round count per player (the engine's NGR source).

    ``since_attribution`` drops rounds played before the player became their
    affiliate's (see ``_attributed_since``).
    """
    out = {}
    for chunk in _chunks(user_ids):
        qs = GameRound.objects.filter(
            user_id__in=chunk, settle_status=GameRound.SettleStatus.SETTLED,
        )
        if begin:
            qs = qs.filter(created_at__gte=begin)
        if finish:
            qs = qs.filter(created_at__lt=finish)
        if since_attribution:
            qs = qs.alias(since=_attributed_since()).filter(created_at__gte=F('since'))
        for row in qs.values('user_id').annotate(
            stake=Sum('bet_amount'), win=Sum('win_amount'), rounds=Count('id'),
            last=Max('created_at'),
        ):
            out[row['user_id']] = {
                'stake': money(row['stake'] or 0), 'win': money(row['win'] or 0),
                'rounds': row['rounds'] or 0, 'last': row['last'],
            }
    return out


def txn_aggregates(user_ids, begin=None, finish=None, *,
                   since_attribution: bool = False) -> dict:
    """Completed deposits and withdrawals per player.

    ``updated_at`` stands in for the completion time: a deposit is confirmed
    and a withdrawal approved by flipping ``status`` to completed, which is what
    stamps it. Manual wallet adjustments are ``adjustment`` / ``bonus_credit``
    rows, so they never count here. ``since_attribution`` drops transactions
    from before the player became their affiliate's.
    """
    out = {}
    for chunk in _chunks(user_ids):
        qs = Transaction.objects.filter(
            user_id__in=chunk, status=Transaction.Status.COMPLETED,
            type__in=[Transaction.TxType.DEPOSIT, Transaction.TxType.WITHDRAWAL],
        )
        if begin:
            qs = qs.filter(updated_at__gte=begin)
        if finish:
            qs = qs.filter(updated_at__lt=finish)
        if since_attribution:
            qs = qs.alias(since=_attributed_since()).filter(updated_at__gte=F('since'))
        for row in qs.values('user_id', 'type').annotate(total=Sum('amount'), n=Count('id')):
            bucket = out.setdefault(row['user_id'], {
                'deposits': ZERO, 'deposit_count': 0,
                'withdrawals': ZERO, 'withdrawal_count': 0,
            })
            if row['type'] == Transaction.TxType.DEPOSIT:
                bucket['deposits'] = money(row['total'] or 0)
                bucket['deposit_count'] = row['n'] or 0
            else:
                bucket['withdrawals'] = money(row['total'] or 0)
                bucket['withdrawal_count'] = row['n'] or 0
    return out


def adjustment_credit_aggregates(user_ids, begin=None, finish=None) -> dict:
    """Bonus Money the console added to each player's wallet by hand (Users >
    Adjust > Bonus Money > Add).

    The affiliate and manager screens show it as "Bonus", beside deposits. Only
    additions count, so a deduction never appears there, and a manual Real
    Money addition is not a bonus. Adjustments are stored signed (see
    ``admin_services.wallet_adjustment``) and written already completed, so
    ``created_at`` is when the money moved.

    For display. Commission counts Bonus Money too, but as a cost: NGR deducts
    all bonus money credited, signed, so a deduction lowers it (see
    ``core.affiliate_ngr``).
    """
    from core.wallet_adjustments import BONUS_MONEY, category_q

    out = {}
    for chunk in _chunks(user_ids):
        qs = Transaction.objects.filter(
            category_q(BONUS_MONEY), user_id__in=chunk,
            status=Transaction.Status.COMPLETED, amount__gt=0,
        )
        if begin:
            qs = qs.filter(created_at__gte=begin)
        if finish:
            qs = qs.filter(created_at__lt=finish)
        for row in qs.values('user_id').annotate(total=Sum('amount')):
            out[row['user_id']] = money(row['total'] or 0)
    return out


def bonus_aggregates(user_ids, begin=None, finish=None) -> dict:
    out = {}
    for chunk in _chunks(user_ids):
        qs = UserBonus.objects.filter(user_id__in=chunk)
        if begin:
            qs = qs.filter(created_at__gte=begin)
        if finish:
            qs = qs.filter(created_at__lt=finish)
        for row in qs.values('user_id').annotate(total=Sum('amount')):
            out[row['user_id']] = money(row['total'] or 0)
    return out


def bonus_credit_aggregates(user_ids, begin=None, finish=None) -> dict:
    """Bonus money credited to each player, signed: promotions when awarded,
    manual Bonus Money additions less deductions. The bonus cost NGR deducts."""
    out = {}
    for chunk in _chunks(user_ids):
        qs = Transaction.objects.filter(
            user_id__in=chunk, status=Transaction.Status.COMPLETED,
            type=Transaction.TxType.BONUS_CREDIT,
        )
        if begin:
            qs = qs.filter(created_at__gte=begin)
        if finish:
            qs = qs.filter(created_at__lt=finish)
        for row in qs.values('user_id').annotate(total=Sum('amount')):
            out[row['user_id']] = money(row['total'] or 0)
    return out


def settlement_cycle_start(day, cycle: str, days=None):
    """First day of the settlement cycle that contains ``day``.

    Weekly cycles start on Monday; monthly, twice-a-month and custom-date
    cycles start on their most recent settlement date. Daily, manual and
    programme-default affiliates settle day by day, so every day is the start
    of its own cycle.
    """
    if cycle == 'weekly':
        return day - timedelta(days=day.weekday())
    month_days = cycle_month_days(cycle, days)
    if month_days:
        return last_settlement_day(day, month_days)
    return day


def revshare_bases(user_ids, begin, finish, basis: str, *, deduct_bonus=False) -> dict:
    """Per-player revenue-share base for ``basis``, as the engine computes it."""
    user_ids = list(user_ids)
    if not user_ids:
        return {}
    if basis == 'net_deposit':
        return {uid: t['deposits'] - t['withdrawals']
                for uid, t in txn_aggregates(user_ids, begin, finish).items()}
    if basis == 'ggr':
        rounds = round_aggregates(user_ids, begin, finish)
        bonuses = bonus_aggregates(user_ids, begin, finish) if deduct_bonus else {}
        return {uid: (rounds.get(uid, {}).get('stake', ZERO) - rounds.get(uid, {}).get('win', ZERO)
                      - bonuses.get(uid, ZERO))
                for uid in set(rounds) | set(bonuses)}
    from core.affiliate_ngr import calculate

    calc = calculate({uid: [(begin, finish)] for uid in user_ids}, get_program_settings())
    return {uid: row['ngr'] for uid, row in calc['players'].items()}


def player_net_deposit(user_id: int, start, end) -> Decimal:
    """Deposits minus withdrawals completed in [start, end). Used by the engine
    for affiliates on the net-deposit basis."""
    bucket = txn_aggregates([user_id], start, end).get(user_id)
    if not bucket:
        return ZERO
    return bucket['deposits'] - bucket['withdrawals']


def _eligible(referral, affiliate, settings, gated: bool, as_of) -> bool:
    if not gated:
        return True
    return bool(referral.qualified_at and referral.qualified_at < as_of)


# ---------------------------------------------------------------------------
# Deal terms, balances, tier
# ---------------------------------------------------------------------------

def _ftds_in_window(affiliate_id: int, days: int) -> int:
    since = timezone.now() - timedelta(days=days)
    return AffiliateReferral.objects.filter(
        affiliate_id=affiliate_id, first_deposit_at__gte=since,
    ).count()


def tier_status(affiliate: Affiliate, settings: dict | None = None) -> dict:
    settings = settings or get_program_settings()
    ladder = tier_ladder(settings)
    window = _int(settings.get('tier_window_days'), 30, 1, 365)
    ftds = _ftds_in_window(affiliate.id, window)
    current = None
    upcoming = None
    for tier in ladder:
        if ftds >= tier['min_ftds']:
            current = tier
        elif upcoming is None:
            upcoming = tier
    extra = extra_values(affiliate.id)
    return {
        'label': affiliate.tier_label,
        'auto': _bool(settings, 'tier_auto_enabled'),
        'locked': bool(extra.get('tier_locked')),
        'visible': portal_features(settings)['tier_ladder'],
        'window_days': window,
        'ftds_in_window': ftds,
        'qualifies_for': current['name'] if current else None,
        'next': ({
            'name': upcoming['name'], 'min_ftds': upcoming['min_ftds'],
            'remaining': max(upcoming['min_ftds'] - ftds, 0),
        } if upcoming else None),
        'ladder': ladder if portal_features(settings)['tier_ladder'] else [],
    }


def _rate_text(rate) -> str:
    return f'{float(rate or 0):g}%'


def _deal_terms_text(deal: dict) -> list[str]:
    """Plain-language terms, generated from the same numbers the engine uses."""
    lines = []
    ctype = deal['commission_type']
    if ctype in ('revenue_share', 'hybrid'):
        sentence = BASIS_SENTENCES[deal['basis']].format(
            bonus=', minus bonuses' if deal['deduct_bonus_from_ngr'] else '')
        lines.append(
            f"You earn {deal['revshare_rate']:g}% of {sentence}, generated by your "
            'referred players over each commission period.'
        )
        if deal['basis'] == 'ngr':
            costs = deal['ngr_costs']
            lines.append(
                f"Provider fees are {_rate_text(costs['provider_fee_default_rate'])} of "
                'gaming revenue unless a game provider has its own rate, and are charged '
                'only on a provider with positive gaming revenue in the period. Payment '
                f"costs are {_rate_text(costs['payment_cost_deposit_rate'])} of deposits and "
                f"{_rate_text(costs['payment_cost_withdrawal_rate'])} of withdrawals."
            )
        if deal.get('settlement_cycle') in ('weekly', 'monthly', 'semi_monthly', 'custom'):
            period = 'Your commission period is your settlement cycle'
        else:
            period = 'Your commission period is one day'
        lines.append(
            f'{period}. Revenue share is worked out on the whole period, updated after '
            'each day, so a losing day is netted against the rest of the period. A period '
            'whose net gaming revenue is zero or negative pays no revenue share, and the '
            'next period starts from zero.'
        )
    if ctype in ('cpa', 'hybrid'):
        floor = deal['cpa_min_first_deposit']
        text = f"You earn a one-off {inr(deal['cpa_amount'])} for each new depositing player"
        if floor > 0:
            text += f" whose first deposit is at least {inr(floor)}"
        if ctype == 'hybrid' and deal['hybrid_cpa_days']:
            text += f", if they first deposit within {deal['hybrid_cpa_days']} days of signing up"
        lines.append(text + '.')
    if deal['qualification_required']:
        limit = deal['min_redeposits']
        if deal['min_deposit'] > 0:
            rule = f"their deposits add up to at least {inr(deal['min_deposit'])}"
            if limit > 0:
                rule += f" within their first {limit} deposit{'' if limit == 1 else 's'}"
        else:
            rule = 'they make a deposit'
        window = (f", within {deal['qualification_period_days']} days of registering"
                  if deal['qualification_period_days'] else '')
        lines.append(
            'A player starts earning you commission only once ' + rule + window
            + '. A player who misses this never qualifies.'
        )
    lines.append(
        f"Commission is held as pending until it is settled. {deal['settlement_description']} "
        f"You can withdraw approved commission once it reaches {inr(deal['payout_threshold'])}."
    )
    if deal['override_rate'] and deal['has_parent']:
        lines.append(f"Your sponsor receives {deal['override_rate']:g}% of your commission "
                     'as an override; it comes out of your share, not on top.')
    return lines


def _ngr_costs(settings: dict) -> dict:
    from core.affiliate_ngr import fee_rates

    rates = fee_rates(settings)
    return {
        'provider_fee_default_rate': f(rates.provider_default),
        'provider_fee_varies': any(rate != rates.provider_default
                                   for rate in rates.by_provider.values()),
        'payment_cost_deposit_rate': f(rates.deposit),
        'payment_cost_withdrawal_rate': f(rates.withdrawal),
    }


def get_overview(affiliate: Affiliate) -> dict:
    """Deal terms, balances, tier and feature switches for the portal shell."""
    settings = get_program_settings()
    extra = extra_values(affiliate.id)
    basis = revshare_basis_for(affiliate.id, {affiliate.id: get_extra(affiliate.id)})

    by_status = {
        row['status']: money(row['total'] or 0)
        for row in AffiliateCommissionLedger.objects.filter(
            affiliate_id=affiliate.id
        ).values('status').annotate(total=Sum('amount'))
    }
    in_payout = AffiliateCommissionLedger.objects.filter(
        affiliate_id=affiliate.id, status=AffiliateCommissionLedger.Status.APPROVED,
        payout_id__isnull=False,
    ).aggregate(total=Sum('amount'))['total'] or ZERO
    available = _available_balance(affiliate.id)
    lifetime = (by_status.get('pending', ZERO) + by_status.get('approved', ZERO)
                + by_status.get('paid', ZERO))

    deal = {
        'commission_type': affiliate.commission_type,
        'commission_type_label': COMMISSION_TYPE_LABELS.get(affiliate.commission_type,
                                                             affiliate.commission_type),
        'revshare_rate': f(commission_rate_for(affiliate, settings)),
        'cpa_amount': f(cpa_amount_for(affiliate, settings)),
        'cpa_min_first_deposit': f(settings.get('cpa_min_deposit') or 0),
        'hybrid_cpa_days': int(affiliate.hybrid_cpa_days
                               or settings.get('default_hybrid_cpa_days') or 0),
        'basis': basis,
        'basis_label': BASIS_LABELS[basis],
        'qualification_required': qualification_required(affiliate, settings),
        'min_deposit': f(min_deposit_for(affiliate, settings)),
        'min_redeposits': min_redeposits_for(affiliate, settings),
        'qualification_period_days': qualification_period_for(affiliate, settings),
        'override_rate': f(override_rate_for(affiliate, settings)),
        'has_parent': bool(affiliate.parent_id),
        'payout_threshold': f(payout_threshold_for(affiliate, settings)),
        'payout_cycle': settings.get('payout_cycle'),
        'auto_approve_days': int(settings.get('auto_approve_days') or 0),
        # A losing day always nets against the rest of its commission period.
        'negative_carry_forward': True,
        'deduct_bonus_from_ngr': _bool(settings, 'deduct_bonus_from_ngr'),
        'ngr_costs': _ngr_costs(settings),
        'cookie_window_days': int(settings.get('cookie_window_days') or 30),
        'settlement': 'daily',
        'currency': affiliate.currency or settings.get('currency') or 'INR',
        'status': affiliate.status,
    }
    settlement = settlement_info(extra.get('settlement_cycle') or 'default', settings,
                                 extra.get('settlement_days'))
    deal.update({
        'settlement_cycle': settlement['cycle'],
        'settlement_label': settlement['label'],
        'settlement_days': settlement['days'],
        'settlement_description': settlement['description'],
        'next_settlement_at': settlement['next_at'],
    })
    deal['terms'] = _deal_terms_text(deal)

    return {
        'deal': deal,
        'balances': {
            'available': f(available),
            'pending': f(by_status.get('pending', ZERO)),
            'in_payout': f(in_payout),
            'paid': f(by_status.get('paid', ZERO)),
            'clawed_back': f(by_status.get('clawed_back', ZERO)),
            'lifetime': f(lifetime),
        },
        'tier': tier_status(affiliate, settings),
        'features': portal_features(settings),
        'profile': {'website': extra.get('website') or ''},
        'sponsor': ({
            'name': affiliate.parent.name, 'code': affiliate.parent.code,
        } if affiliate.parent_id and affiliate.parent else None),
    }


# ---------------------------------------------------------------------------
# Live cycle estimate
# ---------------------------------------------------------------------------

def _scope_referrals(affiliate: Affiliate, settings: dict, source: str = 'direct'):
    """Referrals the affiliate may see, with the owning affiliate for each.

    ``source`` is direct (default), sub or all. Sub-affiliate players are only
    included when the programme allows parents to see them.
    """
    allow_sub = _bool(settings, 'portal_show_sub_affiliate_players')
    owners = {affiliate.id: affiliate}
    ids = []
    if source in ('direct', 'all') or not allow_sub:
        ids.append(affiliate.id)
    if allow_sub and source in ('sub', 'all'):
        depth = _int(settings.get('max_override_depth'), 3, 1, 10)
        sub_ids = _descendant_ids(affiliate.id, max_depth=depth)
        for sub in Affiliate.objects.filter(id__in=sub_ids):
            owners[sub.id] = sub
        ids.extend(sub_ids)
    return AffiliateReferral.objects.filter(affiliate_id__in=ids), owners


def _period_ngr_so_far(affiliate_id: int, period_start, before_day) -> Decimal:
    """NGR the last run recorded for the period, when the period began before
    ``before_day``. Zero for a period that starts today, or without the
    statements table."""
    if period_start >= before_day:
        return ZERO
    from core.affiliate_models import AffiliateCommissionStatement

    try:
        row = AffiliateCommissionStatement.objects.filter(
            affiliate_id=affiliate_id, period_start=period_start,
        ).values_list('ngr', flat=True).first()
    except DatabaseError:
        return ZERO
    return money(row or 0)


def get_live(affiliate: Affiliate) -> dict:
    """What the affiliate has accrued since the last settled day.

    An estimate by construction: rounds still settling or a later clawback can
    move the final figure. Revenue share is paid on the whole commission
    period, so the estimate is how this activity changes the period's
    commission: rate x (max(0, NGR so far + new NGR) - max(0, NGR so far)).
    """
    from core.affiliate_ngr import calculate, pct, period_bounds

    settings = get_program_settings()
    features = portal_features(settings)
    if not features['live_estimate']:
        return {'enabled': False}

    wm = settlement_watermark()
    begin, now = wm['start'], timezone.now()
    referrals = list(
        AffiliateReferral.objects.filter(affiliate_id=affiliate.id)
        .exclude(status=AffiliateReferral.Status.BLOCKED)
    )
    user_ids = [r.user_id for r in referrals]
    gated = qualification_required(affiliate, settings)
    eligible = {r.user_id for r in referrals if _eligible(r, affiliate, settings, gated, now)}

    rounds = round_aggregates(user_ids, begin, now)
    txns = txn_aggregates(user_ids, begin, now)
    bonus = bonus_credit_aggregates(user_ids, begin, now)
    deduct = _bool(settings, 'deduct_bonus_from_ngr')
    basis = revshare_basis_for(affiliate.id)

    stake = sum((r['stake'] for r in rounds.values()), ZERO)
    win = sum((r['win'] for r in rounds.values()), ZERO)
    deposits = sum((t['deposits'] for t in txns.values()), ZERO)
    withdrawals = sum((t['withdrawals'] for t in txns.values()), ZERO)
    bonus_total = sum(bonus.values(), ZERO)

    # Same maths as the engine, over qualified players only.
    formula = None
    if basis == 'ngr':
        totals = calculate({uid: [(begin, now)] for uid in eligible}, settings)['totals']
        base_total = money(totals['ngr'])
        formula = {
            'ggr': f(totals['ggr']),
            'bonus': f(totals['bonus']),
            'provider_fees': f(totals['provider_fee']),
            'payment_costs': f(totals['payment_cost']),
        }
    else:
        bases = revshare_bases(eligible, begin, now, basis, deduct_bonus=deduct)
        base_total = money(sum(bases.values(), ZERO))

    # This activity lands in the affiliate's current commission period, whose
    # earlier days the last run already worked out.
    extra_row = get_extra(affiliate.id)
    cycle = settlement_cycle_for(affiliate.id, {affiliate.id: extra_row})
    cycle_days = settlement_days_for(affiliate.id, {affiliate.id: extra_row})
    begin_day = timezone.localtime(begin).date()
    period_start, period_end = period_bounds(begin_day, cycle, cycle_days)
    earlier = _period_ngr_so_far(affiliate.id, period_start, begin_day)

    revshare_on = affiliate.commission_type != Affiliate.CommissionType.CPA
    rate = commission_rate_for(affiliate, settings) if revshare_on else ZERO

    def share(ngr):
        return pct(ngr, rate) if ngr > ZERO else ZERO

    est_revshare = (share(earlier + base_total) - share(earlier)) if revshare_on else ZERO

    cpa_cycle = AffiliateCommissionLedger.objects.filter(
        affiliate_id=affiliate.id, entry_type=AffiliateCommissionLedger.EntryType.CPA,
        created_at__gte=begin,
    ).exclude(status__in=[AffiliateCommissionLedger.Status.CLAWED_BACK,
                          AffiliateCommissionLedger.Status.REJECTED]
              ).aggregate(total=Sum('amount'))['total'] or ZERO

    return {
        'enabled': True,
        'cycle': {
            'started_at': _iso(begin),
            'last_settled_at': wm['last_settled_at'],
            'settled_through': wm['settled_through'],
            'settlement': 'daily',
        },
        'period': {
            'start': period_start.isoformat(),
            'end': period_end.isoformat(),
            'cycle': cycle,
            'single_day': period_start == period_end,
        },
        'basis': basis,
        'basis_label': BASIS_LABELS[basis],
        'rate': f(rate),
        'commission_type': affiliate.commission_type,
        # The base broken into its parts, so the panel can show the sum.
        'formula': formula,
        'stats': {
            'deposits': f(deposits),
            'deposit_count': sum(t['deposit_count'] for t in txns.values()),
            'withdrawals': f(withdrawals),
            'withdrawal_count': sum(t['withdrawal_count'] for t in txns.values()),
            'net_deposit': f(deposits - withdrawals),
            'turnover': f(stake),
            'player_wins': f(win),
            'ggr': f(stake - win),
            'bonus': f(bonus_total),
            'rounds': sum(r['rounds'] for r in rounds.values()),
            'active_players': sum(1 for r in rounds.values() if r['rounds']),
            'eligible_players': len(eligible),
        },
        'estimate': {
            'base': f(base_total),
            # NGR of the period's earlier days, as the last run worked it out.
            'period_ngr_before': f(earlier),
            'period_ngr': f(earlier + base_total),
            # Kept for older clients: an earlier loss in the period nets first.
            'carry_forward': f(max(-earlier, ZERO)),
            'revshare': f(est_revshare),
            'cpa': f(cpa_cycle),
            'total': f(est_revshare + money(cpa_cycle)),
        },
        'refresh_seconds': features['refresh_seconds'],
    }


# ---------------------------------------------------------------------------
# Referrals overview (enriched list)
# ---------------------------------------------------------------------------

STAGES = ('all', 'signup', 'ftd', 'qualifying', 'qualified', 'expired', 'active',
          'dormant', 'blocked')


def qualification_progress(referral, owner: Affiliate, settings, now) -> dict:
    """Where a player stands against the commission qualification rules."""
    gated = qualification_required(owner, settings)
    deposited = money(referral.lifetime_deposits)
    count = int(referral.deposit_count or 0)
    start = referral.attributed_at or referral.created_at

    if not gated:
        floor = money(settings.get('cpa_min_deposit') or 0)
        first = money(referral.first_deposit_amount)
        if referral.first_deposit_at:
            status = 'qualified' if (owner.commission_type == Affiliate.CommissionType.REVENUE_SHARE
                                     or first >= floor) else 'below_minimum'
        else:
            status = 'awaiting_deposit'
        pct = 100 if referral.first_deposit_at else 0
        return {
            'gated': False, 'status': status, 'progress_pct': pct,
            'target_amount': f(floor), 'deposited': f(deposited),
            'remaining_amount': f(max(floor - deposited, ZERO)),
            'deposit_limit': 0, 'deposit_count': count,
            'remaining_deposits': None,
            'period_days': 0, 'days_left': None, 'deadline': None,
            'qualified_at': _iso(referral.first_deposit_at),
            'cpa_paid': bool(referral.cpa_paid),
        }

    target = min_deposit_for(owner, settings)
    limit = min_redeposits_for(owner, settings)
    period = qualification_period_for(owner, settings)
    deadline = start + timedelta(days=period) if (start and period) else None
    # The deposit limit is a ceiling, not a goal, so progress is the amount.
    if target > ZERO:
        pct = round(float(min(deposited / target, 1) * 100), 1)
    else:
        pct = 100.0 if count else 0.0
    used_up = limit > 0 and count >= limit

    if referral.qualified_at:
        status = 'qualified'
        pct = 100.0
    elif used_up or (deadline and now > deadline):
        status = 'expired'
    elif deposited > ZERO or count:
        status = 'in_progress'
    else:
        status = 'not_started'
    days_left = None
    if deadline and status in ('in_progress', 'not_started'):
        days_left = max((deadline - now).days, 0)
    return {
        'gated': True, 'status': status, 'progress_pct': pct,
        'target_amount': f(target), 'deposited': f(deposited),
        'remaining_amount': f(max(target - deposited, ZERO)),
        'deposit_limit': limit, 'deposit_count': count,
        'remaining_deposits': max(limit - count, 0) if limit else None,
        'period_days': period, 'days_left': days_left, 'deadline': _iso(deadline),
        'qualified_at': _iso(referral.qualified_at), 'cpa_paid': bool(referral.cpa_paid),
    }


def _apply_stage(qs, stage: str, affiliate: Affiliate, settings, now):
    if stage == 'signup':
        return qs.filter(first_deposit_at__isnull=True)
    if stage == 'ftd':
        return qs.filter(first_deposit_at__isnull=False)
    if stage in ('dormant', 'blocked'):
        return qs.filter(status=stage)
    if stage == 'active':
        since = now - timedelta(days=7)
        recent = GameRound.objects.filter(created_at__gte=since).values('user_id')
        return qs.filter(user_id__in=recent)
    gated = qualification_required(affiliate, settings)
    period = qualification_period_for(affiliate, settings)
    limit = min_redeposits_for(affiliate, settings)
    if stage == 'qualified':
        return (qs.filter(qualified_at__isnull=False) if gated
                else qs.filter(first_deposit_at__isnull=False))
    if stage == 'qualifying':
        if not gated:
            return qs.filter(first_deposit_at__isnull=True)
        qs = qs.filter(qualified_at__isnull=True)
        if period:
            qs = qs.filter(attributed_at__gte=now - timedelta(days=period))
        if limit:
            qs = qs.filter(deposit_count__lt=limit)
        return qs
    if stage == 'expired':
        # Out of window, or out of deposits, without having qualified.
        missed = Q()
        if period:
            missed |= Q(attributed_at__lt=now - timedelta(days=period))
        if limit:
            missed |= Q(deposit_count__gte=limit)
        if not gated or not missed:
            return qs.none()
        return qs.filter(missed, qualified_at__isnull=True)
    return qs


def _lifecycle(referral, last_bet, qual_status, now) -> str:
    if referral.status == AffiliateReferral.Status.BLOCKED:
        return 'blocked'
    if referral.status == AffiliateReferral.Status.DORMANT:
        return 'dormant'
    if last_bet and last_bet >= now - timedelta(days=7):
        return 'active'
    if qual_status == 'qualified':
        return 'qualified'
    if referral.first_deposit_at:
        return 'ftd'
    return 'signup'


def _signup_window(qs, date_from=None, date_to=None):
    """Limit referrals to players new to the affiliate inside the portal's
    date range: registered in it, or assigned to the affiliate in it.

    A player staff assign today registered long ago; they still belong under
    today, and their row shows both dates. Only applied when the caller sends
    a range, so API partners hitting the endpoint without one still get every
    player. Older rows without ``attributed_at`` fall back to ``created_at``.
    """
    if not date_from and not date_to:
        return qs
    begin, finish = _dt_range(*_range_bounds(date_from, date_to))
    return qs.filter(
        signed_up_between(begin, finish)
        | Q(attributed_at__gte=begin, attributed_at__lt=finish)
        | Q(attributed_at__isnull=True, created_at__gte=begin, created_at__lt=finish)
    )


def _referral_filters(affiliate, settings, *, status=None, stage=None, source='direct',
                      q=None, now=None, date_from=None, date_to=None):
    qs, owners = _scope_referrals(affiliate, settings, source)
    qs = _signup_window(qs, date_from, date_to)
    if status and status not in ('all', ''):
        qs = qs.filter(status=status)
    if stage and stage in STAGES and stage != 'all':
        qs = _apply_stage(qs, stage, affiliate, settings, now or timezone.now())
    if q:
        # Username only: the portal shows no names or ids, so it must not be
        # able to look players up by them either.
        term = str(q).strip()
        matched = User.objects.filter(username__icontains=term)
        sub_match = [aid for aid, a in owners.items()
                     if aid != affiliate.id and (term.lower() in (a.name or '').lower()
                                                 or term.lower() in (a.code or '').lower())]
        qs = qs.filter(Q(user_id__in=matched.values('id')) | Q(affiliate_id__in=sub_match))
    return qs, owners


def _player_identities(user_ids) -> dict:
    """Username and registration time: all the portal says about who a player is."""
    user_ids = list(user_ids)
    if not user_ids:
        return {}
    return {
        row['id']: row
        for row in User.objects.filter(id__in=user_ids).values('id', 'username', 'created_at')
    }


def portal_player(referral, identity, *, link_names) -> dict:
    """A referred player as their affiliate may see them.

    Username and signup date identify the player; nothing else does. No name,
    user id, country, contact, wallet balance, bonus or manual adjustment, or
    payment detail: an affiliate tracks performance, not the account.
    ``serialize_referral`` stays the console's fuller view of the same row.
    """
    identity = identity or {}
    attributed = referral.attributed_at or referral.created_at
    return {
        'id': referral.id,
        'username': identity.get('username') or f'Player #{referral.id}',
        # Registration on the site; ``attributed_at`` is when the player
        # became this affiliate's (later, when staff assigned them).
        'signed_up_at': _iso(identity.get('created_at') or attributed),
        'attributed_at': _iso(attributed),
        'ftd_at': _iso(referral.first_deposit_at),
        'status': referral.status,
        'source_link_name': link_names.get(referral.link_id),
    }


def _enrich(rows, affiliate, owners, settings, *, begin, now) -> list:
    """Portal rows for a page of referrals.

    Money totals count from when each player became their affiliate's, or
    from ``begin`` (the current cycle) when that is later. Deposits and
    withdrawals are completed ones only, so manual adjustments never appear.
    """
    user_ids = [r.user_id for r in rows]
    identities = _player_identities(user_ids)
    rounds = round_aggregates(user_ids, begin, None, since_attribution=True)
    last_bets = round_aggregates(user_ids, now - timedelta(days=7), None) if begin else rounds
    txns = txn_aggregates(user_ids, begin, None, since_attribution=True)
    ledger = {}
    direct_ids = [r.id for r in rows if r.affiliate_id == affiliate.id]
    if direct_ids:
        lq = AffiliateCommissionLedger.objects.filter(
            affiliate_id=affiliate.id, referral_id__in=direct_ids,
        )
        if begin:
            lq = lq.filter(created_at__gte=begin)
        for row in lq.values('referral_id', 'status').annotate(total=Sum('amount')):
            bucket = ledger.setdefault(row['referral_id'], {'earned': ZERO, 'pending': ZERO})
            if row['status'] in ('approved', 'paid'):
                bucket['earned'] += money(row['total'] or 0)
            elif row['status'] == 'pending':
                bucket['pending'] += money(row['total'] or 0)

    link_names = dict(
        AffiliateLink.objects.filter(affiliate_id__in=list(owners)).values_list('id', 'name')
    )
    out = []
    for r in rows:
        owner = owners.get(r.affiliate_id, affiliate)
        payload = portal_player(r, identities.get(r.user_id), link_names=link_names)
        rd = rounds.get(r.user_id) or {'stake': ZERO, 'win': ZERO, 'last': None}
        tx = txns.get(r.user_id) or {'deposits': ZERO, 'withdrawals': ZERO}
        qual = qualification_progress(r, owner, settings, now)
        last_bet = (last_bets.get(r.user_id) or {}).get('last') or rd.get('last')
        led = ledger.get(r.id)
        is_direct = r.affiliate_id == affiliate.id
        payload.update({
            'source': {
                'type': 'direct' if is_direct else 'sub',
                'affiliate_name': None if is_direct else owner.name,
                'affiliate_code': None if is_direct else owner.code,
            },
            'totals': {
                'deposits': f(tx['deposits']),
                'withdrawals': f(tx['withdrawals']),
                'stakes': f(rd['stake']),
                'wins': f(rd['win']),
            },
            # The affiliate's own commission. A sub-affiliate's player earns
            # the sub-affiliate commission, which the parent does not see.
            'lifetime_commission': f(r.lifetime_commission) if is_direct else None,
            'earned': f(led['earned']) if (is_direct and led) else (0.0 if is_direct else None),
            'pending': f(led['pending']) if (is_direct and led) else (0.0 if is_direct else None),
            'qualification': qual,
            'lifecycle': _lifecycle(r, last_bet, qual['status'], now),
        })
        out.append(payload)
    return out


def get_referrals_overview(affiliate: Affiliate, *, status=None, stage=None,
                           source='direct', q=None, cycle='all', limit=25,
                           offset=0, date_from=None, date_to=None) -> dict:
    settings = get_program_settings()
    now = timezone.now()
    limit = _int(limit, 25, 1, 200)
    offset = max(int(offset or 0), 0)
    wm = settlement_watermark()
    begin = wm['start'] if cycle == 'current' else None

    qs, owners = _referral_filters(affiliate, settings, status=status, stage=stage,
                                   source=source, q=q, now=now,
                                   date_from=date_from, date_to=date_to)
    total = qs.count()
    rows = list(qs.order_by('-attributed_at', '-id')[offset:offset + limit])
    records = _enrich(rows, affiliate, owners, settings, begin=begin, now=now)

    # Summary cards describe the whole scope (the players who signed up in the
    # selected range), not the visible page.
    scope_qs, _ = _scope_referrals(affiliate, settings, source)
    scope_qs = _signup_window(scope_qs, date_from, date_to)
    scope_users = list(scope_qs.values_list('user_id', flat=True))
    rounds = round_aggregates(scope_users, begin, None, since_attribution=True)
    txns = txn_aggregates(scope_users, begin, None, since_attribution=True)
    stake = sum((r['stake'] for r in rounds.values()), ZERO)
    win = sum((r['win'] for r in rounds.values()), ZERO)
    deposits = sum((t['deposits'] for t in txns.values()), ZERO)
    withdrawals = sum((t['withdrawals'] for t in txns.values()), ZERO)

    if cycle == 'current':
        live = get_live(affiliate) if portal_features(settings)['live_estimate'] else {}
        commission = (live.get('estimate') or {}).get('total', 0.0)
        commission_label = 'Estimated, not yet settled'
    else:
        # Same definition the original /referrals summary card used, so the
        # card keeps its meaning: commission attributed to these players.
        # Direct players only: a sub-affiliate's player earned the
        # sub-affiliate's commission, which stays hidden from the parent.
        commission = f(scope_qs.filter(affiliate_id=affiliate.id)
                       .aggregate(total=Sum('lifetime_commission'))['total'] or 0)
        commission_label = 'Lifetime commission from these players'

    stage_counts = {}
    for stage_key in STAGES:
        stage_qs, _ = _referral_filters(affiliate, settings, stage=stage_key, source=source,
                                        now=now, date_from=date_from, date_to=date_to)
        stage_counts[stage_key] = stage_qs.count()
    status_counts = {'all': scope_qs.count()}
    for row in scope_qs.values('status').annotate(n=Count('id')):
        status_counts[row['status']] = row['n']
    ftd_count = scope_qs.filter(first_deposit_at__isnull=False).count()

    return {
        'records': records,
        'total': total,
        'limit': limit,
        'offset': offset,
        'cycle': {
            'mode': 'current' if begin else 'all',
            'started_at': _iso(wm['start']),
            'last_settled_at': wm['last_settled_at'],
            'settled_through': wm['settled_through'],
        },
        'summary': {
            'players': len(scope_users),
            'deposits': f(deposits),
            'withdrawals': f(withdrawals),
            'stakes': f(stake),
            'wins': f(win),
            'commission': commission,
            'commission_label': commission_label,
            'stage_counts': stage_counts,
            'status_counts': {key: status_counts.get(key, 0)
                              for key in ('all', 'active', 'dormant', 'blocked')},
            'ftd_count': ftd_count,
            'ftd_rate': round(ftd_count / status_counts['all'] * 100, 1)
            if status_counts['all'] else 0,
        },
        'features': {
            'sub_affiliate_players': _bool(settings, 'portal_show_sub_affiliate_players'),
        },
        'qualification_required': qualification_required(affiliate, settings),
    }


def referrals_csv_rows(affiliate: Affiliate, **filters):
    settings = get_program_settings()
    now = timezone.now()
    cycle = filters.pop('cycle', 'all')
    begin = settlement_watermark()['start'] if cycle == 'current' else None
    qs, owners = _referral_filters(affiliate, settings, now=now, **filters)
    # The same restricted view as the page: username, dates, the player's
    # money totals while the affiliate's, and the affiliate's own figures.
    yield ['Username', 'Signed up', 'Your player since', 'Source', 'First deposit',
           'Deposits', 'Withdrawals', 'Stakes', 'Winnings', 'Earned', 'Pending',
           'Qualification', 'Progress %', 'Deposits needed', 'Days left', 'Lifecycle']
    rows = list(qs.order_by('-attributed_at', '-id')[:20000])
    for start in range(0, len(rows), 500):
        for r in _enrich(rows[start:start + 500], affiliate, owners, settings,
                         begin=begin, now=now):
            q = r['qualification']
            totals = r['totals']
            yield [
                r['username'], r['signed_up_at'] or '', r['attributed_at'] or '',
                r['source']['affiliate_name'] or 'Direct', r['ftd_at'] or '',
                totals['deposits'], totals['withdrawals'], totals['stakes'], totals['wins'],
                '' if r['earned'] is None else r['earned'],
                '' if r['pending'] is None else r['pending'],
                q['status'], q['progress_pct'], q['remaining_amount'],
                '' if q['days_left'] is None else q['days_left'], r['lifecycle'],
            ]


def list_referrals(affiliate: Affiliate, *, status=None, q=None, date_from=None,
                   date_to=None, limit=50, offset=0) -> dict:
    """``/affiliate/referrals``: the affiliate's own players, newest first.

    The original list, kept for API partners. Rows are the same restricted
    rows the portal's overview returns.
    """
    settings = get_program_settings()
    now = timezone.now()
    limit = _int(limit, 50, 1, 200)
    offset = max(int(offset or 0), 0)
    qs, owners = _referral_filters(affiliate, settings, status=status, q=q, now=now,
                                   date_from=date_from, date_to=date_to)
    total = qs.count()
    rows = list(qs.order_by('-attributed_at', '-id')[offset:offset + limit])

    all_qs = AffiliateReferral.objects.filter(affiliate_id=affiliate.id)
    by_status = dict(all_qs.values('status').annotate(n=Count('id')).values_list('status', 'n'))
    counts = {'all': sum(by_status.values())}
    counts.update({key: by_status.get(key, 0) for key in ('active', 'dormant', 'blocked')})
    ftd_count = all_qs.filter(first_deposit_at__isnull=False).count()
    commission = all_qs.aggregate(total=Sum('lifetime_commission'))['total'] or 0
    txns = txn_aggregates(list(all_qs.values_list('user_id', flat=True)),
                          since_attribution=True)
    return {
        'records': _enrich(rows, affiliate, owners, settings, begin=None, now=now),
        'total': total,
        'limit': limit,
        'offset': offset,
        'summary': {
            'counts': counts,
            'total_players': counts['all'],
            'ftd_count': ftd_count,
            'ftd_rate': round(ftd_count / counts['all'] * 100, 1) if counts['all'] else 0,
            'total_commission': f(commission),
            'total_deposits': f(sum((t['deposits'] for t in txns.values()), ZERO)),
        },
    }


def _local_day(moment):
    return timezone.localtime(moment).date() if moment else None


def referral_detail(affiliate: Affiliate, referral_id: int) -> dict:
    """One of the affiliate's own players: their list row, six months of
    deposits and a short timeline, under the same restrictions as the list."""
    referral = AffiliateReferral.objects.filter(
        id=referral_id, affiliate_id=affiliate.id
    ).first()
    if not referral:
        raise ValueError('Referral not found')
    settings = get_program_settings()
    now = timezone.now()
    owners = {affiliate.id: affiliate}
    player = _enrich([referral], affiliate, owners, settings, begin=None, now=now)[0]

    # Completed deposits per calendar month, counted from when the player
    # became the affiliate's. Labels come from the server, which knows what
    # the last six months were.
    this_month = timezone.localdate().replace(day=1)
    months = []
    for back in range(5, -1, -1):
        year, month = this_month.year, this_month.month - back
        while month <= 0:
            month += 12
            year -= 1
        months.append(date(year, month, 1))
    attributed = referral.attributed_at or referral.created_at
    since = max(_day_start(months[0]), attributed) if attributed else _day_start(months[0])
    by_month = dict.fromkeys(months, ZERO)
    for moment, amount in Transaction.objects.filter(
        user_id=referral.user_id, type=Transaction.TxType.DEPOSIT,
        status=Transaction.Status.COMPLETED, updated_at__gte=since,
    ).values_list('updated_at', 'amount'):
        key = _local_day(moment).replace(day=1)
        if key in by_month:
            by_month[key] += money(amount)

    entries = list(AffiliateCommissionLedger.objects.filter(
        affiliate_id=affiliate.id, referral_id=referral.id
    ).order_by('-period_start', '-id')[:20])

    registered = (_player_identities([referral.user_id]).get(referral.user_id) or {}).get(
        'created_at')
    activity = []
    if registered:
        activity.append({'type': 'signup', 'text': 'Signed up', 'at': _iso(registered)})
    if attributed and _local_day(attributed) != _local_day(registered):
        activity.append({'type': 'assigned', 'text': 'Became your player',
                         'at': _iso(attributed)})
    # A first deposit from before the player was the affiliate's is not theirs.
    if referral.first_deposit_at and (not attributed or referral.first_deposit_at >= attributed):
        activity.append({'type': 'deposit', 'text': 'Made a first deposit',
                         'at': _iso(referral.first_deposit_at)})
    for entry in entries[:5]:
        activity.append({
            'type': 'commission',
            'text': f'{entry.get_entry_type_display()} of {inr(entry.amount)}',
            'at': _iso(entry.created_at),
        })
    activity.sort(key=lambda e: e['at'] or '', reverse=True)

    return {
        'referral': player,
        'monthly_deposits': {
            'labels': [m.strftime('%b') for m in months],
            'values': [f(by_month[m]) for m in months],
        },
        'activity': activity,
        'ledger': [serialize_ledger_entry(e) for e in entries],
    }


def get_player_stats(affiliate: Affiliate) -> dict:
    """The dashboard's player figures, from the affiliate's own players only.

    Overall: every player attributed to the affiliate, and how many of them
    have made a first deposit. Today (the platform's day): players who
    registered today, and the completed deposits and withdrawals made today
    by players while they were the affiliate's. A sub-affiliate's players are
    the sub-affiliate's and do not count.
    """
    today = timezone.localdate()
    begin, finish = _day_start(today), _day_start(today + timedelta(days=1))
    players = AffiliateReferral.objects.filter(affiliate_id=affiliate.id)
    counts = players.aggregate(
        total=Count('id'),
        ftds=Count('id', filter=Q(first_deposit_at__isnull=False)),
        signups=Count('id', filter=signed_up_between(begin, finish)),
    )
    deposits = {'total': ZERO, 'n': 0}
    withdrawals = {'total': ZERO, 'n': 0}
    for row in (
        Transaction.objects.filter(
            user_id__in=players.values('user_id'),
            status=Transaction.Status.COMPLETED,
            type__in=[Transaction.TxType.DEPOSIT, Transaction.TxType.WITHDRAWAL],
            updated_at__gte=begin, updated_at__lt=finish,
        )
        .alias(since=_attributed_since()).filter(updated_at__gte=F('since'))
        .values('type').annotate(total=Sum('amount'), n=Count('id'))
    ):
        bucket = deposits if row['type'] == Transaction.TxType.DEPOSIT else withdrawals
        bucket['total'] = money(row['total'] or 0)
        bucket['n'] = row['n'] or 0
    return {
        'date': today.isoformat(),
        'overall': {
            'players': counts['total'] or 0,
            'ftds': counts['ftds'] or 0,
        },
        'today': {
            'signups': counts['signups'] or 0,
            'deposits': f(deposits['total']),
            'deposit_count': deposits['n'],
            'withdrawals': f(withdrawals['total']),
            'withdrawal_count': withdrawals['n'],
        },
    }


# ---------------------------------------------------------------------------
# Report insights
# ---------------------------------------------------------------------------

def _ledger_split(qs) -> dict:
    """Group ledger rows into cpa / revshare / override totals."""
    split = {'cpa': ZERO, 'revshare': ZERO, 'override': ZERO, 'other': ZERO}
    for row in qs.values('entry_type').annotate(total=Sum('amount')):
        key = {'cpa': 'cpa', 'revenue_share': 'revshare',
               'override': 'override'}.get(row['entry_type'], 'other')
        split[key] += money(row['total'] or 0)
    return split


def get_report_insights(affiliate: Affiliate, *, breakdown='link', date_from=None,
                        date_to=None) -> dict:
    """The Reports page: the original breakdowns plus GGR, CPA vs revenue-share
    split and conversion, and a day-by-day timeline."""
    start, end = _range_bounds(date_from, date_to, default_days=30)
    begin, finish = _dt_range(start, end)
    ledger_qs = AffiliateCommissionLedger.objects.filter(
        affiliate_id=affiliate.id, period_start__gte=start, period_start__lte=end,
    ).exclude(status__in=['clawed_back', 'rejected'])

    if breakdown == 'day':
        if (end - start).days > 92:
            start = end - timedelta(days=92)
            begin, finish = _dt_range(start, end)
            ledger_qs = ledger_qs.filter(period_start__gte=start)
        user_ids = list(AffiliateReferral.objects.filter(
            affiliate_id=affiliate.id).values_list('user_id', flat=True))
        records = []
        day = end
        while day >= start:
            d_begin, d_finish = _dt_range(day, day)
            clicks = AffiliateClick.objects.filter(
                affiliate_id=affiliate.id, created_at__gte=d_begin, created_at__lt=d_finish,
            ).count()
            refs = AffiliateReferral.objects.filter(affiliate_id=affiliate.id)
            signups = refs.filter(signed_up_between(d_begin, d_finish)).count()
            ftds = refs.filter(first_deposit_at__gte=d_begin,
                               first_deposit_at__lt=d_finish).count()
            rounds = round_aggregates(user_ids, d_begin, d_finish)
            ggr = sum((r['stake'] - r['win'] for r in rounds.values()), ZERO)
            split = _ledger_split(ledger_qs.filter(period_start=day))
            records.append({
                'label': day.strftime('%a %d %b %Y'), 'sub_label': day.isoformat(),
                'clicks': clicks, 'signups': signups, 'ftds': ftds,
                'ggr': f(ggr), 'cpa': f(split['cpa']), 'revshare': f(split['revshare']),
                'override': f(split['override']),
                'commission': f(split['cpa'] + split['revshare'] + split['override']
                                + split['other']),
            })
            day -= timedelta(days=1)
    else:
        base = get_reports(affiliate, breakdown=breakdown, date_from=start.isoformat(),
                           date_to=end.isoformat())
        records = base['records']
        for row in records:
            row.setdefault('ggr', 0.0)
            row.setdefault('cpa', 0.0)
            row.setdefault('revshare', 0.0)
            row.setdefault('override', 0.0)

        if breakdown == 'sub_affiliate':
            children = {c.code: c.id for c in Affiliate.objects.filter(parent_id=affiliate.id)}
            for row in records:
                child_id = children.get(row.get('sub_label'))
                if not child_id:
                    continue
                users = list(AffiliateReferral.objects.filter(
                    affiliate_id=child_id).values_list('user_id', flat=True))
                rounds = round_aggregates(users, begin, finish)
                row['ggr'] = f(sum((r['stake'] - r['win'] for r in rounds.values()), ZERO))
                pools = {'cpa': ZERO, 'revshare': ZERO}
                for entry in ledger_qs.filter(
                    entry_type=AffiliateCommissionLedger.EntryType.OVERRIDE,
                    source_affiliate_id=child_id,
                ).values('base_kind').annotate(total=Sum('amount')):
                    key = 'cpa' if entry['base_kind'] == 'ftd' else 'revshare'
                    pools[key] += money(entry['total'] or 0)
                row['cpa'] = f(pools['cpa'])
                row['revshare'] = f(pools['revshare'])
                row['override'] = f(pools['cpa'] + pools['revshare'])
        else:
            referrals = list(AffiliateReferral.objects.filter(affiliate_id=affiliate.id)
                             .values('id', 'user_id', 'link_id'))
            if breakdown == 'country':
                countries = dict(User.objects.filter(
                    id__in=[r['user_id'] for r in referrals]
                ).values_list('id', 'country_code'))
                group_of = {r['id']: (countries.get(r['user_id']) or 'Unknown')
                            for r in referrals}
                user_group = {r['user_id']: (countries.get(r['user_id']) or 'Unknown')
                              for r in referrals}
                key_of_row = lambda row: row['label']  # noqa: E731
            else:
                group_of = {r['id']: r['link_id'] for r in referrals}
                user_group = {r['user_id']: r['link_id'] for r in referrals}
                # get_reports labels a link row by name and sub-id/code; map
                # that pair back to the link id the referrals carry.
                ref_to_link = {
                    (link.sub_id or link.code, link.name): link.id
                    for link in AffiliateLink.objects.filter(affiliate_id=affiliate.id)
                }
                key_of_row = lambda row: ref_to_link.get(  # noqa: E731
                    (row.get('sub_label'), row['label']))

            rounds = round_aggregates(list(user_group), begin, finish)
            ggr_by = {}
            for user_id, agg in rounds.items():
                key = user_group.get(user_id)
                ggr_by[key] = ggr_by.get(key, ZERO) + agg['stake'] - agg['win']
            split_by = {}
            for entry in ledger_qs.exclude(referral_id__isnull=True).values(
                'referral_id', 'entry_type'
            ).annotate(total=Sum('amount')):
                key = group_of.get(entry['referral_id'])
                bucket = split_by.setdefault(key, {'cpa': ZERO, 'revshare': ZERO})
                if entry['entry_type'] == 'cpa':
                    bucket['cpa'] += money(entry['total'] or 0)
                elif entry['entry_type'] == 'revenue_share':
                    bucket['revshare'] += money(entry['total'] or 0)
            for row in records:
                key = key_of_row(row)
                row['ggr'] = f(ggr_by.get(key, ZERO))
                split = split_by.get(key, {'cpa': ZERO, 'revshare': ZERO})
                row['cpa'] = f(split['cpa'])
                row['revshare'] = f(split['revshare'])

    for row in records:
        clicks = row.get('clicks') or 0
        row['conversion_pct'] = round(row['ftds'] / clicks * 100, 1) if clicks else 0.0
        row['signup_pct'] = round(row['signups'] / clicks * 100, 1) if clicks else 0.0

    totals = {key: sum(r.get(key) or 0 for r in records)
              for key in ('clicks', 'signups', 'ftds')}
    money_totals = {key: round(sum(r.get(key) or 0 for r in records), 2)
                    for key in ('commission', 'ggr', 'cpa', 'revshare', 'override')}
    totals.update(money_totals)
    totals['conversion_pct'] = (round(totals['ftds'] / totals['clicks'] * 100, 1)
                                if totals['clicks'] else 0.0)
    return {
        'records': records,
        'total': len(records),
        'breakdown': breakdown,
        'range': {'from': start.isoformat(), 'to': end.isoformat()},
        'summary': totals,
    }


def report_insights_csv_rows(affiliate: Affiliate, **kwargs):
    data = get_report_insights(affiliate, **kwargs)
    label = {'link': 'Link', 'sub_affiliate': 'Sub-affiliate', 'country': 'Country',
             'day': 'Day'}.get(data['breakdown'], 'Label')
    yield [label, 'Reference', 'Clicks', 'Signups', 'First deposits', 'Conversion %',
           'GGR', 'CPA', 'Revenue share', 'Override', 'Commission']
    for row in data['records']:
        yield [row['label'], row.get('sub_label', ''), row['clicks'], row['signups'],
               row['ftds'], row['conversion_pct'], row.get('ggr', 0), row.get('cpa', 0),
               row.get('revshare', 0), row.get('override', 0), row['commission']]


# ---------------------------------------------------------------------------
# Payout and link exports
# ---------------------------------------------------------------------------

def payouts_csv_rows(affiliate: Affiliate, status=None):
    from core.affiliate_models import AffiliatePayout

    qs = AffiliatePayout.objects.filter(affiliate_id=affiliate.id)
    if status and status != 'all':
        qs = qs.filter(status=status)
    yield ['Request ID', 'Requested', 'Amount', 'Currency', 'Method', 'Account',
           'Status', 'Reference', 'Processed', 'Rejection reason']
    for p in qs.order_by('-created_at')[:20000]:
        yield [p.id, _iso(p.requested_at or p.created_at), f(p.amount), p.currency,
               p.method_label or '', p.method_details or '', p.status, p.reference or '',
               _iso(p.processed_at) or '', p.rejection_reason or '']


# ---------------------------------------------------------------------------
# Profile extras and public helpers
# ---------------------------------------------------------------------------

def update_profile_extra(affiliate: Affiliate, payload: dict) -> dict:
    website = str(payload.get('website') or '').strip()
    if website and not website.startswith(('http://', 'https://')):
        website = 'https://' + website
    if len(website) > 255:
        raise ValueError('Website URL is too long.')
    save_extra(affiliate.id, website=website or None)
    audit(affiliate.id, AffiliateAuditLog.ActorType.AFFILIATE, 'profile.website_updated',
          actor_id=affiliate.id, after={'website': website})
    return {'website': website}


def sponsor_lookup(code: str) -> dict:
    """Confirm a sponsor code typed on the application form."""
    code = (code or '').strip()
    if not code:
        return {'valid': False}
    sponsor = Affiliate.objects.filter(
        code__iexact=code, status=Affiliate.Status.APPROVED, is_active=True,
    ).only('name', 'code').first()
    if not sponsor:
        return {'valid': False}
    return {'valid': True, 'name': sponsor.name, 'code': sponsor.code}


def public_programme_extras() -> dict:
    """Extra public data for the landing page's optional tier ladder."""
    settings = get_program_settings()
    features = portal_features(settings)
    return {
        'tier_ladder': tier_ladder(settings) if features['tier_ladder'] else [],
        'tier_window_days': _int(settings.get('tier_window_days'), 30, 1, 365),
    }


# ---------------------------------------------------------------------------
# Performance tiers
# ---------------------------------------------------------------------------

def recalculate_tiers(*, admin_id=None, actor_label='system', dry_run=False,
                      force=False) -> dict:
    """Move affiliates to the tier their recent FTD count earns.

    Runs only when the programme has switched the ladder on (or an admin forces
    a preview). A tier with a rate or CPA of 0 changes the label only. Locked
    affiliates are never moved.
    """
    settings = get_program_settings()
    if not force and not _bool(settings, 'tier_auto_enabled'):
        return {'enabled': False, 'checked': 0, 'changed': []}
    ladder = tier_ladder(settings)
    if not ladder:
        return {'enabled': True, 'checked': 0, 'changed': []}
    window = _int(settings.get('tier_window_days'), 30, 1, 365)
    since = timezone.now() - timedelta(days=window)
    ftd_counts = dict(
        AffiliateReferral.objects.filter(first_deposit_at__gte=since)
        .values('affiliate_id').annotate(n=Count('id')).values_list('affiliate_id', 'n')
    )
    extras = extras_by_affiliate()
    locked = {aid for aid, row in extras.items() if row.tier_locked}

    changed = []
    affiliates = Affiliate.objects.filter(status=Affiliate.Status.APPROVED, is_active=True)
    checked = 0
    for affiliate in affiliates:
        checked += 1
        if affiliate.id in locked:
            continue
        ftds = ftd_counts.get(affiliate.id, 0)
        target = None
        for tier in ladder:
            if ftds >= tier['min_ftds']:
                target = tier
        if not target:
            continue
        updates = {}
        if affiliate.tier_label != target['name']:
            updates['tier_label'] = target['name']
        if target['revshare'] > 0 and money(affiliate.commission_rate) != money(target['revshare']):
            updates['commission_rate'] = money(target['revshare'])
        if target['cpa'] > 0 and money(affiliate.cpa_amount) != money(target['cpa']):
            updates['cpa_amount'] = money(target['cpa'])
        if not updates:
            continue
        before = {'tier_label': affiliate.tier_label,
                  'commission_rate': f(affiliate.commission_rate),
                  'cpa_amount': f(affiliate.cpa_amount)}
        change = {'affiliate_id': affiliate.id, 'code': affiliate.code, 'name': affiliate.name,
                  'ftds': ftds, 'from': affiliate.tier_label, 'to': target['name'],
                  'updates': {k: (f(v) if isinstance(v, Decimal) else v)
                              for k, v in updates.items()}}
        changed.append(change)
        if dry_run:
            continue
        Affiliate.objects.filter(id=affiliate.id).update(**updates)
        audit(affiliate.id, AffiliateAuditLog.ActorType.STAFF if admin_id
              else AffiliateAuditLog.ActorType.SYSTEM, 'tier.changed',
              actor_id=admin_id, actor_label=actor_label, target=f'affiliate:{affiliate.code}',
              before=before, after=change['updates'])
        if 'tier_label' in updates:
            moved_up = ([t['name'] for t in ladder].index(target['name'])
                        > next((i for i, t in enumerate(ladder)
                                if t['name'] == affiliate.tier_label), -1))
            notify(affiliate.id, 'tier', f"You're now {target['name']}",
                   (f"Congratulations — {ftds} new depositing players in {window} days "
                    f"moved you up to the {target['name']} tier." if moved_up else
                    f"Your tier is now {target['name']}, based on {ftds} new depositing "
                    f"players in the last {window} days."))
    return {'enabled': True, 'checked': checked, 'changed': changed, 'dry_run': dry_run}
