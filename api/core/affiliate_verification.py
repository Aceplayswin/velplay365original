"""Commission verification: one affiliate's commission worked out again from
the raw activity, set beside what the commission engine generated.

Admin -> Affiliates -> Commission Verification. For any date range it lists
every player the affiliate held, with their deposits, withdrawals, stakes,
winnings, GGR, bonuses, provider fees, payment costs, NGR and the share of the
commission each one produced, then the totals and the NGR working.

The commission is recalculated period by period, the way the engine pays:
NGR = GGR - Bonuses - Provider fees - Payment costs over each commission
period (the affiliate's settlement cycle), times the revenue-share rate, and
a period at or below zero pays nothing. Each period is then compared with the
ledger: what was generated, and how much of it is pending, approved or paid.

The recalculation reads game rounds and transactions directly, never the
ledger or the stored statements, so a difference shows commission that no
longer matches the activity: a run that has not happened yet, rounds settled
after the run, a rate changed since, or an amount staff edited. Who counts
uses the engine's own rules (assignment history, qualification, blocked
players), on purpose: a difference is then about money, not eligibility.

A period only partly inside the range is recalculated for the part inside it
and marked partial. Its generated commission covers the whole period, so it
is left out of the comparison; ``whole_periods`` gives the range that takes
it in.
"""

from __future__ import annotations

from bisect import bisect_right
from datetime import date, timedelta
from decimal import Decimal

from django.utils import timezone

from core import affiliate_ngr
from core.affiliate_assignment import tenures_for_window
from core.affiliate_commission import (EDITED_NOTE_PREFIX, Period, _former_holdings,
                                       _held_today, _period_players)
from core.affiliate_models import (Affiliate, AffiliateCommissionLedger,
                                   AffiliateReferral)
from core.affiliate_ngr import (BASIS_NAMES, CYCLE_LABELS, FORMULA, allocate,
                                day_start, fee_rates, pct, period_bounds)
from core.affiliate_plus import (COMMISSION_TYPE_LABELS, revshare_basis_for,
                                 settlement_cycle_for, settlement_days_for)
from core.affiliate_services import (ZERO, commission_rate_for, f,
                                     get_program_settings, money,
                                     qualification_required)
from core.models import GameProvider, User

L = AffiliateCommissionLedger

# A year and a day: enough for a financial year, and a daily-cycle affiliate
# is recalculated one day at a time, so the range bounds the work.
MAX_DAYS = 366

STATUSES = ('pending', 'approved', 'paid', 'rejected', 'clawed_back')
ENTRY_LABELS = {
    'revenue_share': 'Revenue share',
    'cpa': 'CPA',
    'override': 'Overrides earned from sub-affiliates',
    'adjustment': 'Adjustments',
    'clawback': 'Clawbacks',
}
PLAYER_FIELDS = ('stakes', 'wins', 'ggr', 'bonus', 'provider_fee', 'payment_cost',
                 'deposits', 'withdrawals', 'ngr', 'base', 'commission')

NOT_COUNTED_BLOCKED = 'Blocked: earns no commission'
NOT_COUNTED_UNQUALIFIED = 'Not qualified in the range: earns no commission'


class VerificationError(ValueError):
    """A request the page should answer with a message, not a 500."""


def _today() -> date:
    return timezone.localdate()


def _cents(value) -> bool:
    """Whether an amount is at least a paisa away from zero."""
    return abs(money(value)) >= Decimal('0.01')


def _blank_player() -> dict:
    row = {key: ZERO for key in PLAYER_FIELDS}
    row.update({'rounds': 0, 'deposit_count': 0, 'withdrawal_count': 0})
    return row


def _slices(date_from: date, date_to: date, cycle: str, cycle_days):
    """``(period_start, period_end, from, to)`` for every commission period
    that overlaps the range, with the part of it inside the range."""
    day = date_from
    while day <= date_to:
        start, end = period_bounds(day, cycle, cycle_days)
        end = max(end, day)  # never loop on a bad cycle definition
        yield start, end, day, min(end, date_to)
        day = end + timedelta(days=1)


def check_range(date_from, date_to, today=None) -> tuple[date, date]:
    today = today or _today()
    if not date_from or not date_to:
        raise VerificationError('Choose a start and an end date.')
    if date_from > date_to:
        raise VerificationError('The start date must be on or before the end date.')
    if date_to > today:
        raise VerificationError('The end date cannot be after today.')
    if (date_to - date_from).days + 1 > MAX_DAYS:
        raise VerificationError(f'Choose at most {MAX_DAYS} days at a time.')
    return date_from, date_to


# ---------------------------------------------------------------------------
# The ledger side
# ---------------------------------------------------------------------------

def _ledger_rows(affiliate_id: int, first: date, last: date) -> tuple[list, list]:
    """Revenue-share rows and the sponsor cuts taken from them, for every
    period that touches the range."""
    own = list(L.objects.filter(
        affiliate_id=affiliate_id, entry_type=L.EntryType.REVENUE_SHARE,
        period_start__gte=first, period_start__lte=last,
    ).order_by('period_start', 'id'))
    cuts = list(L.objects.filter(
        source_affiliate_id=affiliate_id, entry_type=L.EntryType.OVERRIDE,
        period_start__gte=first, period_start__lte=last,
    ).exclude(dedupe_key__endswith=':cpa').order_by('period_start', 'id'))
    return own, cuts


def _by_period(rows, slices) -> dict:
    """{index of the period in ``slices``: [rows dated in it]}."""
    starts = [item[0] for item in slices]
    out = {}
    for row in rows:
        i = bisect_right(starts, row.period_start) - 1
        if i >= 0 and row.period_start <= slices[i][1]:
            out.setdefault(i, []).append(row)
    return out


def _status_split(rows) -> dict:
    split = {status: ZERO for status in STATUSES}
    for row in rows:
        split[row.status] = split.get(row.status, ZERO) + money(row.amount)
    split['generated'] = sum((split[s] for s in STATUSES), ZERO)
    return split


def _other_entries(affiliate_id: int, date_from: date, date_to: date) -> list:
    """CPA, overrides earned, adjustments and clawbacks dated in the range.
    Listed, not recalculated: none of them comes from NGR."""
    rows = L.objects.filter(
        affiliate_id=affiliate_id, period_start__gte=date_from, period_start__lte=date_to,
    ).exclude(entry_type=L.EntryType.REVENUE_SHARE)
    grouped = {}
    for row in rows:
        grouped.setdefault(row.entry_type, []).append(row)
    out = []
    for entry_type in ('cpa', 'override', 'adjustment', 'clawback'):
        if entry_type not in grouped:
            continue
        split = _status_split(grouped[entry_type])
        out.append({'entry_type': entry_type, 'label': ENTRY_LABELS[entry_type],
                    'entries': len(grouped[entry_type]),
                    **{key: f(value) for key, value in split.items()}})
    return out


def _period_status(*, partial, open_, has_rows, calculated, generated) -> str:
    if partial:
        return 'partial'
    if not has_rows and not _cents(calculated):
        return 'nothing_due'
    if not _cents(generated - calculated):
        return 'match'
    if open_:
        return 'open'
    if not has_rows:
        return 'not_generated'
    return 'difference'


def _period_notes(status, *, rate, rows, calculated, settled, engine_active):
    notes = []
    if status == 'open':
        notes.append('The period is still running: the engine works it out after each day ends.')
    elif status == 'not_generated':
        notes.append('No commission was generated for this period. '
                     'Run commissions for these dates on Commission Approvals.'
                     if engine_active else
                     'The engine only generates commission for approved, active affiliates.')
    elif status == 'difference':
        rates = sorted({money(r.rate) for r in rows if _cents(r.amount)})
        if rates and any(r != money(rate) for r in rates):
            shown = ', '.join(f'{r.normalize():f}%' for r in rates)
            notes.append(f'Generated at {shown}; the rate now is {money(rate).normalize():f}%.')
        if any((r.notes or '').startswith(EDITED_NOTE_PREFIX) for r in rows):
            notes.append('Includes an amount edited by staff.')
        if settled > calculated:
            notes.append('More was approved or paid than the period now supports. '
                         'Settled amounts are never reduced automatically.')
        if not notes:
            notes.append('The activity changed after the last run (rounds settled late, '
                         'a reassignment or a new qualification). Running commissions for '
                         'these dates again brings the pending part in line.')
    return notes


# ---------------------------------------------------------------------------
# The calculation side
# ---------------------------------------------------------------------------

def _held_in_range(affiliate, referrals, begin, finish) -> tuple[dict, dict]:
    """``({user_id: (referral, spans, current)}, tenures)`` for everyone the
    affiliate held at any moment of the range, blocked and unqualified players
    included, and the staff reassignments in the range."""
    tenures = tenures_for_window(begin, finish)
    held, spans = _held_today(affiliate.id, referrals, tenures)
    out = {r.user_id: (r, list(spans.get(r.id) or [(begin, finish)]), True) for r in held}
    for referral, former_spans in _former_holdings(tenures).get(affiliate.id, []):
        out.setdefault(referral.user_id, (referral, list(former_spans), False))
    return out, tenures


# About a month of days per batch: daily figures are read in a few queries
# and only one batch is held in memory at a time.
BATCH_DAYS = 31


def _batches(slices):
    batch, days = [], 0
    for item in slices:
        length = (item[3] - item[2]).days + 1
        if batch and days + length > BATCH_DAYS:
            yield batch
            batch, days = [], 0
        batch.append(item)
        days += length
    if batch:
        yield batch


def _is_midnight(moment, tz) -> bool:
    local = moment.astimezone(tz)
    return (local.hour, local.minute, local.second, local.microsecond) == (0, 0, 0, 0)


def _days_between(begin, finish, tz) -> list:
    day, last = begin.astimezone(tz).date(), finish.astimezone(tz).date()
    days = []
    while day < last:
        days.append(day)
        day += timedelta(days=1)
    return days


def _split_spans(held, window, tz) -> tuple[dict, dict]:
    """``({user_id: [days]}, {user_id: spans})``: the players held for whole
    days, with those days, and the ones held part of a day (a staff
    reassignment in the middle of it), with their spans."""
    whole, part = {}, {}
    window_days = None
    for referral, spans, _ in held:
        if spans == [window]:
            if window_days is None:
                window_days = _days_between(*window, tz)
            whole[referral.user_id] = window_days
        elif all(_is_midnight(b, tz) and _is_midnight(e, tz) for b, e in spans):
            whole[referral.user_id] = [d for b, e in spans for d in _days_between(b, e, tz)]
        else:
            part[referral.user_id] = spans
    return whole, part


def _period_activity(whole: dict, part: dict, daily: dict) -> dict:
    """Raw activity per player for one period: the sum of their days for a
    player held whole days, read directly for one held part of a day."""
    raw = {}
    for user_id, days in whole.items():
        for day in days:
            row = daily.get(day, {}).get(user_id)
            if row is not None:
                affiliate_ngr.merge_raw(raw.setdefault(user_id, affiliate_ngr.blank_raw()), row)
    if part:
        raw.update(affiliate_ngr._collect(part))
    return raw


def _worked_periods(affiliate, eligible_refs, slices, cycle, basis, settings, windows):
    """``(slice, held, calc, activity)`` per period, a batch at a time.

    ``held`` is who the engine counts in the period and for how long, by its
    own rules. ``calc`` is the commission base the engine would compute for
    them, ``activity`` the formula's figures (the same as ``calc`` unless the
    affiliate is on a legacy basis).
    """
    tz = timezone.get_current_timezone()
    names = dict(GameProvider.objects.values_list('id', 'name'))
    for batch in _batches(slices):
        periods = [Period(slice_from, slice_to, slice_to, cycle)
                   for _, _, slice_from, slice_to in batch]
        helds = [_period_players(affiliate, eligible_refs, period, settings, True, windows)
                 for period in periods]
        splits = [_split_spans(held, period.window, tz) for held, period in zip(helds, periods)]
        whole_day_users = {user_id for whole, _ in splits for user_id in whole}
        daily = affiliate_ngr.collect_daily(
            whole_day_users, periods[0].window[0], periods[-1].window[1],
        ) if whole_day_users else {}
        for item, held, (whole, part) in zip(batch, helds, splits):
            user_spans = {r.user_id: spans for r, spans, _ in held}
            activity = affiliate_ngr.calculate(user_spans, settings,
                                               raw=_period_activity(whole, part, daily),
                                               provider_names=names)
            calc = (activity if basis == 'ngr'
                    else affiliate_ngr.calculate_legacy(user_spans, basis, settings))
            referral_of = {r.user_id: r.id for r, _, _ in held}
            for user_id, row in calc['players'].items():
                row['referral_id'] = referral_of.get(user_id)
            yield item, held, calc, activity


def verify(affiliate_id: int, date_from: date, date_to: date, *, today=None) -> dict:
    """The whole verification for one affiliate over ``[date_from, date_to]``."""
    today = today or _today()
    date_from, date_to = check_range(date_from, date_to, today)
    affiliate = Affiliate.objects.filter(id=affiliate_id).first()
    if affiliate is None:
        raise LookupError('Affiliate not found.')

    settings = get_program_settings()
    revshare = affiliate.commission_type != Affiliate.CommissionType.CPA
    rate = money(commission_rate_for(affiliate, settings)) if revshare else ZERO
    basis = revshare_basis_for(affiliate.id)
    cycle = settlement_cycle_for(affiliate.id)
    cycle_days = settlement_days_for(affiliate.id)
    gated = qualification_required(affiliate, settings)
    engine_active = (affiliate.status == Affiliate.Status.APPROVED
                     and bool(affiliate.is_active))

    referrals = list(AffiliateReferral.objects.filter(affiliate_id=affiliate.id))
    eligible_refs = [r for r in referrals if r.status != AffiliateReferral.Status.BLOCKED]

    slices = list(_slices(date_from, date_to, cycle, cycle_days))
    own_rows, cut_rows = _ledger_rows(affiliate.id, slices[0][0], slices[-1][1])

    begin, finish = day_start(date_from), day_start(date_to + timedelta(days=1))
    held_range, range_tenures = _held_in_range(affiliate, referrals, begin, finish)
    windows = {}
    if not range_tenures:
        # Nobody was reassigned in the range, so no part of it reads any.
        for _, _, slice_from, slice_to in slices:
            windows[Period(slice_from, slice_to, slice_to, cycle).window] = ({}, {})

    players, providers, periods = {}, {}, []
    counted_users = set()
    worked = _worked_periods(affiliate, eligible_refs, slices, cycle, basis, settings, windows)
    own_by_period, cuts_by_period = _by_period(own_rows, slices), _by_period(cut_rows, slices)
    for index, (item, held, calc, activity) in enumerate(worked):
        period_start, period_end, slice_from, slice_to = item
        counted_users.update(r.user_id for r, _, _ in held)

        ngr = money(calc['totals']['ngr'])
        commission = pct(ngr, rate) if revshare and ngr > ZERO and rate > ZERO else ZERO
        positive = {row['referral_id']: row['ngr'] for row in calc['players'].values()
                    if row['ngr'] > ZERO and row['referral_id'] is not None}
        shares = allocate(commission, positive)

        for user_id, row in activity['players'].items():
            bucket = players.setdefault(user_id, _blank_player())
            for key in ('stakes', 'wins', 'ggr', 'bonus', 'provider_fee', 'payment_cost',
                        'deposits', 'withdrawals', 'ngr'):
                bucket[key] += row[key]
            for key in ('rounds', 'deposit_count', 'withdrawal_count'):
                bucket[key] += row[key]
        for user_id, row in calc['players'].items():
            bucket = players.setdefault(user_id, _blank_player())
            bucket['base'] += row['ngr']
            bucket['commission'] += shares.get(row['referral_id'], ZERO)
        for p in activity['providers']:
            entry = providers.setdefault(p['provider_id'], {
                'provider_id': p['provider_id'], 'name': p['name'], 'rate': p['rate'],
                'ggr': ZERO, 'fee': ZERO})
            entry['ggr'] += p['ggr']
            entry['fee'] += p['fee']

        in_period = own_by_period.get(index, [])
        cuts = cuts_by_period.get(index, [])
        split = _status_split(in_period)
        cut_total = sum((money(r.amount) for r in cuts), ZERO)
        generated = split['generated'] + cut_total
        settled = generated - split['pending'] - sum(
            (money(r.amount) for r in cuts if r.status == L.Status.PENDING), ZERO)
        partial = (slice_from, slice_to) != (period_start, period_end)
        open_ = period_end >= today
        status = _period_status(partial=partial, open_=open_, has_rows=bool(in_period or cuts),
                                calculated=commission, generated=generated)
        totals = activity['totals']
        periods.append({
            'period_start': period_start.isoformat(), 'period_end': period_end.isoformat(),
            'from': slice_from.isoformat(), 'to': slice_to.isoformat(),
            'partial': partial, 'open': open_,
            'players': sum(1 for row in activity['players'].values() if row['rounds']
                           or row['deposits'] or row['withdrawals'] or row['bonus']),
            'stakes': f(totals['stakes']), 'wins': f(totals['wins']), 'ggr': f(totals['ggr']),
            'bonus': f(totals['bonus']), 'provider_fees': f(totals['provider_fee']),
            'payment_costs': f(totals['payment_cost']), 'ngr': f(totals['ngr']),
            'base': f(ngr), 'rate': f(rate), 'calculated': f(commission),
            'generated': f(generated), 'sponsor_cuts': f(cut_total),
            **{status_key: f(split[status_key]) for status_key in STATUSES},
            'entries': len(in_period) + len(cuts),
            'rates_generated': sorted({f(r.rate) for r in in_period if _cents(r.amount)}),
            'edited': any((r.notes or '').startswith(EDITED_NOTE_PREFIX) for r in in_period),
            'difference': f(generated - commission),
            'status': status,
            'notes': _period_notes(status, rate=rate, rows=in_period,
                                   calculated=commission, settled=settled,
                                   engine_active=engine_active),
        })

    player_rows = _player_rows(held_range, begin, finish, players, counted_users,
                               gated, settings)
    compared = [p for p in periods if not p['partial']]

    def total(rows, key):
        return money(sum((Decimal(str(row[key])) for row in rows), ZERO))

    counted = [p for p in player_rows if p['counted']]
    sums = {key: total(counted, key) for key in PLAYER_FIELDS}
    whole_ngr = sums['base']
    calculated_compared = total(compared, 'calculated')
    generated_compared = total(compared, 'generated')
    partial_periods = [p for p in periods if p['partial']]

    return {
        'affiliate': {
            'id': affiliate.id, 'name': affiliate.name, 'code': affiliate.code,
            'status': affiliate.status, 'is_active': bool(affiliate.is_active),
            'commission_type': affiliate.commission_type,
            'commission_type_label': COMMISSION_TYPE_LABELS.get(affiliate.commission_type,
                                                                affiliate.commission_type),
            'cycle': cycle, 'cycle_label': CYCLE_LABELS.get(cycle, cycle),
            'basis': basis, 'basis_label': BASIS_NAMES.get(basis, basis),
            'rate': f(rate), 'qualification_required': gated,
            'has_parent': bool(affiliate.parent_id),
            'engine_active': engine_active,
        },
        'range': {'from': date_from.isoformat(), 'to': date_to.isoformat(),
                  'days': (date_to - date_from).days + 1},
        'whole_periods': {
            'from': slices[0][0].isoformat(),
            'to': min(slices[-1][1], today).isoformat(),
        } if partial_periods else None,
        'formula': FORMULA,
        'fee_rates': fee_rates(settings).as_dict(),
        'revshare': revshare,
        'totals': {
            **{key: f(value) for key, value in sums.items()},
            'rounds': sum(p['rounds'] for p in counted),
            'players': len(counted),
            'active_players': sum(1 for p in counted if p['active']),
            'not_counted': len(player_rows) - len(counted),
            # The whole range as a single period, to show what netting per
            # period changes. Never what is paid.
            'single_period_commission': f(pct(whole_ngr, rate)
                                          if revshare and whole_ngr > ZERO else ZERO),
        },
        'commission': {
            'calculated': f(total(periods, 'calculated')),
            'calculated_compared': f(calculated_compared),
            'generated_compared': f(generated_compared),
            'difference': f(generated_compared - calculated_compared),
            'sponsor_cuts': f(total(compared, 'sponsor_cuts')),
            **{key: f(total(compared, key)) for key in STATUSES},
            'periods': len(periods),
            'compared_periods': len(compared),
            'partial_periods': len(partial_periods),
            'matched_periods': sum(1 for p in compared
                                   if p['status'] in ('match', 'nothing_due')),
            'mismatched_periods': sum(1 for p in compared
                                      if p['status'] in ('difference', 'not_generated')),
            'open_periods': sum(1 for p in compared if p['status'] == 'open'),
        },
        'periods': periods,
        'players': player_rows,
        'providers': [{**p, 'ggr': f(p['ggr']), 'fee': f(p['fee']), 'rate': f(p['rate'])}
                      for p in sorted(providers.values(),
                                      key=lambda p: (-p['ggr'], str(p['name'])))],
        'other_entries': _other_entries(affiliate.id, date_from, date_to),
    }


def _player_rows(held, begin, finish, players, counted_users, gated, settings) -> list:
    """Every player held in the range: the counted ones with their figures,
    then the blocked and unqualified ones with their activity for reference."""

    # Activity of the players the engine leaves out, over their time here.
    left_out = {uid: spans for uid, (_, spans, _) in held.items() if uid not in counted_users}
    if left_out:
        for user_id, row in affiliate_ngr.calculate(left_out, settings)['players'].items():
            bucket = players.setdefault(user_id, _blank_player())
            for key in ('stakes', 'wins', 'ggr', 'bonus', 'provider_fee', 'payment_cost',
                        'deposits', 'withdrawals', 'ngr'):
                bucket[key] = row[key]
            for key in ('rounds', 'deposit_count', 'withdrawal_count'):
                bucket[key] = row[key]

    user_ids = set(held) | set(players)
    users = {u.id: u for u in User.objects.filter(id__in=list(user_ids)).only(
        'id', 'username', 'full_name', 'created_at')}

    out = []
    for user_id in user_ids:
        referral, spans, current = held.get(user_id, (None, [], False))
        row = players.get(user_id) or _blank_player()
        user = users.get(user_id)
        counted = user_id in counted_users
        status = getattr(referral, 'status', None)
        qualified_at = getattr(referral, 'qualified_at', None)
        if counted:
            note = ''
            if gated and qualified_at and qualified_at > begin:
                note = f'Counted from {timezone.localtime(qualified_at).date().isoformat()}, ' \
                       'the day the player qualified'
        elif status == AffiliateReferral.Status.BLOCKED:
            note = NOT_COUNTED_BLOCKED
        else:
            note = NOT_COUNTED_UNQUALIFIED
        whole = [(begin, finish)]
        out.append({
            'user_id': user_id,
            'username': (user.username if user else '') or '',
            'full_name': (user.full_name if user else '') or '',
            'signup_date': user.created_at.isoformat() if user and user.created_at else None,
            'attributed_at': _iso(getattr(referral, 'attributed_at', None)
                                  or getattr(referral, 'created_at', None)),
            'qualified_at': _iso(qualified_at),
            'referral_status': status or '',
            'current': current,
            'partial': bool(spans) and spans != whole,
            'counted': counted,
            'note': note,
            'active': bool(row['rounds'] or row['deposits'] or row['withdrawals']
                           or row['bonus']),
            'rounds': row['rounds'],
            'deposit_count': row['deposit_count'],
            'withdrawal_count': row['withdrawal_count'],
            **{key: f(row[key] if counted or key not in ('base', 'commission') else ZERO)
               for key in PLAYER_FIELDS},
        })
    out.sort(key=lambda p: (not p['counted'], -p['ngr'], p['user_id']))
    return out


def _iso(value):
    return value.isoformat() if value else None


# ---------------------------------------------------------------------------
# Export
# ---------------------------------------------------------------------------

PLAYER_HEADER = [
    'User ID', 'Username', 'Full name', 'Signup date', 'Counted', 'Note',
    'Deposits', 'Withdrawals', 'Stakes', 'Winnings', 'GGR', 'Bonuses', 'Provider fees',
    'Payment costs', 'NGR', 'Commission base', 'Commission contribution',
    'Rounds', 'Deposit count', 'Withdrawal count', 'Assigned for part of the range',
]


def _player_line(p) -> list:
    return [
        p['user_id'], p['username'], p['full_name'], (p['signup_date'] or '')[:10],
        'Yes' if p['counted'] else 'No', p['note'],
        p['deposits'], p['withdrawals'], p['stakes'], p['wins'], p['ggr'], p['bonus'],
        p['provider_fee'], p['payment_cost'], p['ngr'], p['base'], p['commission'],
        p['rounds'], p['deposit_count'], p['withdrawal_count'], 'Yes' if p['partial'] else 'No',
    ]


def player_table(report: dict) -> tuple[list, list]:
    """The players sheet, with a totals line for the counted players."""
    t = report['totals']
    rows = [_player_line(p) for p in report['players']]
    rows.append([
        'Total', f"{t['players']} counted players", '', '', '', '',
        t['deposits'], t['withdrawals'], t['stakes'], t['wins'], t['ggr'], t['bonus'],
        t['provider_fee'], t['payment_cost'], t['ngr'], t['base'], t['commission'],
        t['rounds'], '', '', '',
    ])
    return PLAYER_HEADER, rows


STATUS_LABELS = {
    'match': 'Matches', 'nothing_due': 'Nothing due', 'difference': 'Difference',
    'not_generated': 'Not generated', 'open': 'Period still running',
    'partial': 'Partly outside the range (not compared)',
}


def export_sheets(report: dict) -> list:
    from core.data_export import generated_on

    a, r, t, c = report['affiliate'], report['range'], report['totals'], report['commission']
    rates = report['fee_rates']
    summary = [
        ['Affiliate', f"{a['name']} ({a['code']})"],
        ['Affiliate ID', a['id']],
        ['Date range', f"{r['from']} to {r['to']} ({r['days']} days)"],
        ['Commission type', a['commission_type_label']],
        ['Commission period', a['cycle_label']],
        ['Revenue-share basis', a['basis_label']],
        ['Formula', report['formula']],
        ['Commission percentage applied', a['rate']],
        ['Provider fee (default %)', rates.get('provider_default')],
        ['Payment cost on deposits (%)', rates.get('deposit')],
        ['Payment cost on withdrawals (%)', rates.get('withdrawal')],
        ['', ''],
        ['Counted players', t['players']],
        ['Players not counted', t['not_counted']],
        ['Total deposits', t['deposits']],
        ['Total withdrawals', t['withdrawals']],
        ['Total stakes', t['stakes']],
        ['Total winnings', t['wins']],
        ['GGR (stakes - winnings)', t['ggr']],
        ['- Bonuses', t['bonus']],
        ['- Provider fees', t['provider_fee']],
        ['- Payment costs', t['payment_cost']],
        ['= NGR', t['ngr']],
        ['Commission base', t['base']],
        ['', ''],
        ['Calculated commission, period by period', c['calculated']],
        ['Whole range as one period (for reference)', t['single_period_commission']],
        ['', ''],
        ['Compared periods', f"{c['compared_periods']} of {c['periods']}"],
        ['Calculated (compared periods)', c['calculated_compared']],
        ['Generated (compared periods)', c['generated_compared']],
        ['  of which pending', c['pending']],
        ['  of which approved', c['approved']],
        ['  of which paid', c['paid']],
        ['  of which rejected', c['rejected']],
        ['  of which clawed back', c['clawed_back']],
        ['  of which sponsor cuts', c['sponsor_cuts']],
        ['Difference (generated - calculated)', c['difference']],
        ['Periods matching', c['matched_periods']],
        ['Periods with a difference', c['mismatched_periods']],
        ['', ''],
        ['Generated on', generated_on()],
    ]

    period_header = [
        'Period start', 'Period end', 'Range part from', 'Range part to', 'Status',
        'Active players', 'Stakes', 'Winnings', 'GGR', 'Bonuses', 'Provider fees',
        'Payment costs', 'NGR', 'Commission base', 'Rate %', 'Calculated commission',
        'Generated', 'Pending', 'Approved', 'Paid', 'Rejected', 'Clawed back',
        'Sponsor cuts', 'Difference', 'Notes',
    ]
    period_rows = [[
        p['period_start'], p['period_end'], p['from'], p['to'],
        STATUS_LABELS.get(p['status'], p['status']), p['players'],
        p['stakes'], p['wins'], p['ggr'], p['bonus'], p['provider_fees'], p['payment_costs'],
        p['ngr'], p['base'], p['rate'], p['calculated'], p['generated'],
        p['pending'], p['approved'], p['paid'], p['rejected'], p['clawed_back'],
        p['sponsor_cuts'], p['difference'], ' '.join(p['notes']),
    ] for p in report['periods']]

    provider_rows = [[p['name'], p['ggr'], p['rate'], p['fee']] for p in report['providers']]

    other_header = ['Entry type', 'Entries', 'Generated', 'Pending', 'Approved', 'Paid',
                    'Rejected', 'Clawed back']
    other_rows = [[o['label'], o['entries'], o['generated'], o['pending'], o['approved'],
                   o['paid'], o['rejected'], o['clawed_back']] for o in report['other_entries']]

    header, players = player_table(report)
    return [
        ('Summary', ['Item', 'Value'], summary),
        ('Players', header, players),
        ('Periods', period_header, period_rows),
        ('Provider fees', ['Provider', 'GGR', 'Fee rate %', 'Fee'], provider_rows),
        ('Ledger entries', *ledger_entries(report)),
        ('Other commission', other_header, other_rows),
    ]


def ledger_entries(report: dict) -> tuple[list, list]:
    """Every ledger row behind the comparison, one line each, for accounting."""
    a = report['affiliate']
    first = min((date.fromisoformat(p['period_start']) for p in report['periods']),
                default=None)
    last = max((date.fromisoformat(p['period_end']) for p in report['periods']),
               default=None)
    header = ['Entry ID', 'Type', 'Status', 'Period start', 'Period end', 'User ID',
              'Username', 'Paid to', 'Commission base', 'Rate %', 'Amount', 'Notes',
              'Created', 'Approved', 'Paid']
    if first is None:
        return header, []
    own, cuts = _ledger_rows(a['id'], first, last)
    rows = own + cuts
    referral_users = dict(AffiliateReferral.objects.filter(
        id__in={r.referral_id for r in rows if r.referral_id}).values_list('id', 'user_id'))
    names = dict(User.objects.filter(id__in=set(referral_users.values()))
                 .values_list('id', 'username'))
    parents = dict(Affiliate.objects.filter(id__in={r.affiliate_id for r in cuts})
                   .values_list('id', 'name'))

    def when(value):
        return timezone.localtime(value).strftime('%Y-%m-%d %H:%M:%S') if value else ''

    out = []
    for row in rows:
        user_id = referral_users.get(row.referral_id)
        cut = row.entry_type == L.EntryType.OVERRIDE
        out.append([
            row.id, 'Sponsor cut' if cut else 'Revenue share', row.status,
            row.period_start.isoformat(), row.period_end.isoformat(),
            user_id or '', names.get(user_id, '') if user_id else '',
            parents.get(row.affiliate_id, row.affiliate_id) if cut else a['name'],
            float(money(row.base_amount)), float(money(row.rate)), float(money(row.amount)),
            row.notes or '', when(row.created_at), when(row.approved_at), when(row.paid_at),
        ])
    return header, out
