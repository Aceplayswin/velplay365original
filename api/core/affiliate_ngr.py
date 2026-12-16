"""Net gaming revenue (NGR) for affiliate revenue share, and the statement that
records how each affiliate's commission was worked out for each period.

    NGR        = GGR - Bonuses - Provider fees - Payment costs
    Commission = NGR x the affiliate's revenue-share %   (nothing when NGR <= 0)

* **GGR**: stakes minus winnings on settled game rounds, dated by when the
  round settled. A round is counted once, in the period it became final, so a
  bet that settles after its period closed is picked up in the next one.
* **Bonuses**: bonus money credited to the player. That is promotional bonuses
  when awarded, plus manual Bonus Money additions less manual Bonus deductions
  (the signed ``bonus_credit`` ledger rows). Bets spend bonus money first, so a
  bonus a player loses in play is already inside GGR, and deducting what was
  credited cancels it out.
* **Provider fees**: a % of GGR per game provider (Affiliates > Settings),
  worked out on each provider's GGR across the affiliate's players for the
  period. A provider with negative GGR is charged nothing. Each player carries
  a share of a fee in proportion to their positive GGR on that provider.
* **Payment costs**: a % of completed deposits and a % of completed
  withdrawals. Manual wallet adjustments are not payments and never count.

Every rate defaults to 0, so until an admin sets them NGR is GGR - Bonuses.

The commission engine (:mod:`core.affiliate_commission`) calls
:func:`calculate` once per affiliate and commission period, and saves the
result with :func:`save_statement`. The statement table is created by
``python manage.py ensure_affiliate_commission_statements``. Without it the
engine still pays commission correctly; it only cannot keep the breakdown.
"""

from __future__ import annotations

import logging
from dataclasses import dataclass, field
from datetime import timedelta
from decimal import ROUND_DOWN, Decimal, InvalidOperation

from django.db import DatabaseError
from django.db.models import Count, Q, Sum
from django.db.models.functions import Coalesce, TruncDate
from django.utils import timezone

from core.affiliate_models import (AffiliateCommissionLedger,
                                   AffiliateCommissionStatement)
from core.affiliate_services import ZERO, f, money
from core.models import GameProvider, GameRound, Transaction, User
from core.schema_errors import is_missing_column_error
from tenants.state import tenant_atomic

logger = logging.getLogger('affiliate')

STATEMENTS_SCHEMA_HINT = (
    'Commission statements need a database update. Ask an administrator to run '
    '"python manage.py ensure_affiliate_commission_statements".'
)

FORMULA = 'NGR = GGR - Bonuses - Provider fees - Payment costs'

# Programme settings (affiliate_services.DEFAULT_PROGRAM_SETTINGS) that feed
# the deductions, with the label used in validation messages.
RATE_SETTINGS = {
    'provider_fee_default_rate': 'Default provider fee',
    'payment_cost_deposit_rate': 'Deposit payment cost',
    'payment_cost_withdrawal_rate': 'Withdrawal payment cost',
}
PROVIDER_RATES_SETTING = 'provider_fee_rates'

CHUNK = 900  # keeps IN (...) lists well inside MySQL's comfortable range
HUNDRED = Decimal('100')
CENT = Decimal('0.01')


# ---------------------------------------------------------------------------
# Rates
# ---------------------------------------------------------------------------

def _parse_rate(value, label: str) -> Decimal:
    if value is None or (isinstance(value, str) and not value.strip()):
        return ZERO
    if isinstance(value, bool):
        raise ValueError(f'{label} must be a number.')
    try:
        rate = Decimal(str(value).strip())
    except (InvalidOperation, ValueError):
        raise ValueError(f'{label} must be a number.')
    if not rate.is_finite() or rate < ZERO or rate > HUNDRED:
        raise ValueError(f'{label} must be between 0 and 100%.')
    if rate != rate.quantize(CENT):
        raise ValueError(f'{label} can have at most 2 decimal places.')
    return rate.quantize(CENT)


def clean_fee_settings(values: dict) -> dict:
    """Validated deduction rates from a settings payload.

    Only keys present in ``values`` are returned. Raises ValueError with a
    message fit for the console when a rate is not a percentage. A provider
    left blank is dropped from the map, so it falls back to the default rate.
    """
    out = {}
    for key, label in RATE_SETTINGS.items():
        if key in values and values[key] is not None:
            out[key] = float(_parse_rate(values[key], label))
    raw = values.get(PROVIDER_RATES_SETTING)
    if raw is not None:
        if not isinstance(raw, dict):
            raise ValueError('Provider fees must be a rate for each provider.')
        rates = {}
        for provider_id, value in raw.items():
            try:
                provider_id = int(provider_id)
            except (TypeError, ValueError):
                raise ValueError('Provider fees must be keyed by provider id.')
            if value is None or (isinstance(value, str) and not value.strip()):
                continue
            rates[str(provider_id)] = float(
                _parse_rate(value, f'Provider fee for provider #{provider_id}'))
        out[PROVIDER_RATES_SETTING] = rates
    return out


def _lenient_rate(value) -> Decimal:
    """A stored rate, read without ever raising: anything unusable is 0."""
    try:
        return _parse_rate(value, 'rate')
    except ValueError:
        logger.warning('ignoring an invalid affiliate fee rate %r', value)
        return ZERO


@dataclass(frozen=True)
class FeeRates:
    provider_default: Decimal = ZERO
    by_provider: dict = field(default_factory=dict)
    deposit: Decimal = ZERO
    withdrawal: Decimal = ZERO

    def provider(self, provider_id) -> Decimal:
        if provider_id is None:
            return self.provider_default
        return self.by_provider.get(int(provider_id), self.provider_default)

    def as_dict(self) -> dict:
        return {
            'provider_default': f(self.provider_default),
            'by_provider': {str(k): f(v) for k, v in sorted(self.by_provider.items())},
            'deposit': f(self.deposit),
            'withdrawal': f(self.withdrawal),
        }


def fee_rates(settings: dict) -> FeeRates:
    by_provider = {}
    raw = settings.get(PROVIDER_RATES_SETTING) or {}
    if isinstance(raw, dict):
        for provider_id, value in raw.items():
            try:
                by_provider[int(provider_id)] = _lenient_rate(value)
            except (TypeError, ValueError):
                continue
    return FeeRates(
        provider_default=_lenient_rate(settings.get('provider_fee_default_rate')),
        by_provider=by_provider,
        deposit=_lenient_rate(settings.get('payment_cost_deposit_rate')),
        withdrawal=_lenient_rate(settings.get('payment_cost_withdrawal_rate')),
    )


# ---------------------------------------------------------------------------
# Money helpers
# ---------------------------------------------------------------------------

def _floor(value: Decimal) -> Decimal:
    return Decimal(value).quantize(CENT, rounding=ROUND_DOWN)


def allocate(total: Decimal, weights: dict) -> dict:
    """Split ``total`` across ``weights`` so the parts add up to it exactly.

    Every part but the last is rounded down, and the last takes what is left,
    so no part is ever negative. Ordered by key, so the same inputs always give
    the same split. Weights that are not positive get nothing.
    """
    total = money(total)
    positive = {key: Decimal(w) for key, w in weights.items() if w and Decimal(w) > 0}
    if total <= ZERO or not positive:
        return {}
    whole = sum(positive.values(), ZERO)
    keys = sorted(positive, key=lambda k: (str(type(k)), k))
    out = {}
    given = ZERO
    for key in keys[:-1]:
        part = _floor(total * positive[key] / whole)
        out[key] = part
        given += part
    out[keys[-1]] = money(total - given)
    return out


def pct(amount: Decimal, rate: Decimal) -> Decimal:
    return money(Decimal(amount) * Decimal(rate) / HUNDRED)


# ---------------------------------------------------------------------------
# Periods
# ---------------------------------------------------------------------------

def period_bounds(day, cycle: str, days=None):
    """First and last day of the commission period that contains ``day``.

    The period is the affiliate's settlement cycle: Monday to Sunday for
    weekly, settlement date to the day before the next one for monthly, twice
    a month and custom dates. Daily, manual and programme-default affiliates
    settle every day on its own, so their period is that one day.
    """
    from core.affiliate_plus import (cycle_month_days, next_settlement_day,
                                     settlement_cycle_start)

    start = settlement_cycle_start(day, cycle, days)
    if cycle == 'weekly':
        return start, start + timedelta(days=6)
    month_days = cycle_month_days(cycle, days)
    if month_days:
        return start, next_settlement_day(start, month_days) - timedelta(days=1)
    return day, day


def day_start(day):
    tz = timezone.get_current_timezone()
    return timezone.make_aware(timezone.datetime.combine(day, timezone.datetime.min.time()), tz)


# ---------------------------------------------------------------------------
# The calculation
# ---------------------------------------------------------------------------

def _chunks(values):
    values = list(values)
    for i in range(0, len(values), CHUNK):
        yield values[i:i + CHUNK]


def _settled_within(spans) -> Q:
    """Rounds that became final inside the spans. ``settled_at`` is stamped
    when a round settles; rounds written before it existed fall back to when
    they were created, which for an instant game is the same moment."""
    q = Q()
    for begin, finish in spans:
        q |= (Q(settled_at__gte=begin, settled_at__lt=finish)
              | Q(settled_at__isnull=True, created_at__gte=begin, created_at__lt=finish))
    return q


def _within(field_name: str, spans) -> Q:
    q = Q()
    for begin, finish in spans:
        q |= Q(**{f'{field_name}__gte': begin, f'{field_name}__lt': finish})
    return q


def _group_by_spans(user_spans: dict) -> dict:
    """{spans: [user_id]}. Most players share the whole period; only players
    moved between affiliates or qualifying part-way through have their own."""
    groups = {}
    for user_id, spans in user_spans.items():
        spans = tuple(sorted((b, e) for b, e in spans if b < e))
        if spans:
            groups.setdefault(spans, []).append(user_id)
    return groups


def _blank_player() -> dict:
    return {
        'stakes': ZERO, 'wins': ZERO, 'rounds': 0, 'by_provider': {},
        'bonus': ZERO, 'deposits': ZERO, 'deposit_count': 0,
        'withdrawals': ZERO, 'withdrawal_count': 0,
    }


def _collect(user_spans: dict) -> dict:
    """Raw activity per player inside their own spans."""
    raw = {}
    for spans, user_ids in _group_by_spans(user_spans).items():
        for chunk in _chunks(user_ids):
            rounds = (
                GameRound.objects.filter(
                    user_id__in=chunk, settle_status=GameRound.SettleStatus.SETTLED)
                .filter(_settled_within(spans))
                .values('user_id', 'game__provider_id')
                .annotate(stake=Sum('bet_amount'), win=Sum('win_amount'), n=Count('id'))
            )
            for row in rounds:
                bucket = raw.setdefault(row['user_id'], _blank_player())
                stake, win = money(row['stake'] or 0), money(row['win'] or 0)
                bucket['stakes'] += stake
                bucket['wins'] += win
                bucket['rounds'] += row['n'] or 0
                provider_id = row['game__provider_id']
                bucket['by_provider'][provider_id] = (
                    bucket['by_provider'].get(provider_id, ZERO) + stake - win)

            # Payments only: a deposit is confirmed and a withdrawal approved by
            # flipping it to completed, which stamps updated_at, and neither
            # changes again after that.
            payments = (
                Transaction.objects.filter(
                    user_id__in=chunk, status=Transaction.Status.COMPLETED,
                    type__in=[Transaction.TxType.DEPOSIT, Transaction.TxType.WITHDRAWAL])
                .filter(_within('updated_at', spans))
                .values('user_id', 'type').annotate(total=Sum('amount'), n=Count('id'))
            )
            for row in payments:
                bucket = raw.setdefault(row['user_id'], _blank_player())
                total = abs(money(row['total'] or 0))
                if row['type'] == Transaction.TxType.DEPOSIT:
                    bucket['deposits'] += total
                    bucket['deposit_count'] += row['n'] or 0
                else:
                    bucket['withdrawals'] += total
                    bucket['withdrawal_count'] += row['n'] or 0

            # Promotions are written completed when awarded; manual Bonus
            # Money is signed, so a deduction lowers the cost.
            bonuses = (
                Transaction.objects.filter(
                    user_id__in=chunk, status=Transaction.Status.COMPLETED,
                    type=Transaction.TxType.BONUS_CREDIT)
                .filter(_within('created_at', spans))
                .values('user_id').annotate(total=Sum('amount'))
            )
            for row in bonuses:
                bucket = raw.setdefault(row['user_id'], _blank_player())
                bucket['bonus'] += money(row['total'] or 0)
    return raw


def collect_daily(user_ids, begin, finish) -> dict:
    """``{day: {user_id: raw}}``: what :func:`_collect` finds, per day, for
    players held for whole days of ``[begin, finish)``.

    The same rows and timestamps as :func:`_collect`, grouped by day in one
    pass, so a long stretch of one-day or one-week periods costs a few
    queries instead of a few per period. Summing a player's days gives exactly
    what :func:`_collect` returns for spans made of those whole days.
    """
    out = {}

    def bucket(day, user_id):
        return out.setdefault(day, {}).setdefault(user_id, _blank_player())

    whole = [(begin, finish)]
    for chunk in _chunks(user_ids):
        rounds = (
            GameRound.objects.filter(
                user_id__in=chunk, settle_status=GameRound.SettleStatus.SETTLED)
            .filter(_settled_within(whole))
            .annotate(day=TruncDate(Coalesce('settled_at', 'created_at')))
            .values('user_id', 'day', 'game__provider_id')
            .annotate(stake=Sum('bet_amount'), win=Sum('win_amount'), n=Count('id'))
            .order_by()
        )
        for row in rounds:
            b = bucket(row['day'], row['user_id'])
            stake, win = money(row['stake'] or 0), money(row['win'] or 0)
            b['stakes'] += stake
            b['wins'] += win
            b['rounds'] += row['n'] or 0
            provider_id = row['game__provider_id']
            b['by_provider'][provider_id] = b['by_provider'].get(provider_id, ZERO) + stake - win

        payments = (
            Transaction.objects.filter(
                user_id__in=chunk, status=Transaction.Status.COMPLETED,
                type__in=[Transaction.TxType.DEPOSIT, Transaction.TxType.WITHDRAWAL])
            .filter(_within('updated_at', whole))
            .annotate(day=TruncDate('updated_at'))
            .values('user_id', 'day', 'type').annotate(total=Sum('amount'), n=Count('id'))
            .order_by()
        )
        for row in payments:
            b = bucket(row['day'], row['user_id'])
            total = abs(money(row['total'] or 0))
            if row['type'] == Transaction.TxType.DEPOSIT:
                b['deposits'] += total
                b['deposit_count'] += row['n'] or 0
            else:
                b['withdrawals'] += total
                b['withdrawal_count'] += row['n'] or 0

        bonuses = (
            Transaction.objects.filter(
                user_id__in=chunk, status=Transaction.Status.COMPLETED,
                type=Transaction.TxType.BONUS_CREDIT)
            .filter(_within('created_at', whole))
            .annotate(day=TruncDate('created_at'))
            .values('user_id', 'day').annotate(total=Sum('amount'))
            .order_by()
        )
        for row in bonuses:
            bucket(row['day'], row['user_id'])['bonus'] += money(row['total'] or 0)
    return out


def merge_raw(into: dict, row: dict) -> None:
    """Add one raw activity row (``_collect`` shape) to another."""
    for key in ('stakes', 'wins', 'bonus', 'deposits', 'withdrawals'):
        into[key] += row[key]
    for key in ('rounds', 'deposit_count', 'withdrawal_count'):
        into[key] += row[key]
    for provider_id, ggr in row['by_provider'].items():
        into['by_provider'][provider_id] = into['by_provider'].get(provider_id, ZERO) + ggr


def blank_raw() -> dict:
    return _blank_player()


def _provider_names(ids) -> dict:
    ids = [i for i in ids if i is not None]
    if not ids:
        return {}
    return dict(GameProvider.objects.filter(id__in=ids).values_list('id', 'name'))


def _totals(players: dict) -> dict:
    keys = ('stakes', 'wins', 'ggr', 'bonus', 'provider_fee', 'payment_cost',
            'deposits', 'withdrawals', 'ngr')
    totals = {key: sum((p[key] for p in players.values()), ZERO) for key in keys}
    totals['rounds'] = sum(p['rounds'] for p in players.values())
    totals['players'] = len(players)
    return totals


def calculate(user_spans: dict, settings: dict, *, raw: dict | None = None,
              provider_names: dict | None = None) -> dict:
    """NGR for a set of players, each counted only inside their own spans.

    ``user_spans`` maps a user id to the ``(start, end)`` datetimes in which
    the affiliate held that player and the player was eligible. Returns::

        {'players': {user_id: {...components, 'ngr'}},
         'providers': [{'provider_id', 'name', 'ggr', 'rate', 'fee'}],
         'totals': {...the same components summed}, 'rates': FeeRates}
    """
    rates = fee_rates(settings)
    # ``raw`` is the activity already collected (see collect_daily) and
    # ``provider_names`` the providers already read, for a caller working out
    # many periods at once. The commission engine leaves both out.
    raw = _collect(user_spans) if raw is None else raw

    provider_ggr = {}
    provider_positive = {}
    for user_id, row in raw.items():
        for provider_id, ggr in row['by_provider'].items():
            provider_ggr[provider_id] = provider_ggr.get(provider_id, ZERO) + ggr
            if ggr > ZERO:
                provider_positive.setdefault(provider_id, {})[user_id] = ggr

    names = (provider_names if provider_names is not None
             else _provider_names(provider_ggr))
    providers = []
    fee_by_user = {}
    for provider_id in sorted(provider_ggr, key=lambda p: (p is None, p or 0)):
        ggr = provider_ggr[provider_id]
        rate = rates.provider(provider_id)
        fee = pct(ggr, rate) if ggr > ZERO else ZERO
        providers.append({
            'provider_id': provider_id,
            'name': names.get(provider_id) or ('Unknown provider' if provider_id is None
                                               else f'Provider #{provider_id}'),
            'ggr': ggr, 'rate': rate, 'fee': fee,
        })
        for user_id, share in allocate(fee, provider_positive.get(provider_id, {})).items():
            fee_by_user[user_id] = fee_by_user.get(user_id, ZERO) + share

    players = {}
    for user_id, row in raw.items():
        ggr = row['stakes'] - row['wins']
        payment_cost = pct(row['deposits'], rates.deposit) + pct(row['withdrawals'], rates.withdrawal)
        provider_fee = fee_by_user.get(user_id, ZERO)
        players[user_id] = {
            'stakes': row['stakes'], 'wins': row['wins'], 'rounds': row['rounds'],
            'ggr': ggr, 'bonus': row['bonus'], 'provider_fee': provider_fee,
            'deposits': row['deposits'], 'deposit_count': row['deposit_count'],
            'withdrawals': row['withdrawals'], 'withdrawal_count': row['withdrawal_count'],
            'payment_cost': payment_cost,
            'ngr': ggr - row['bonus'] - provider_fee - payment_cost,
        }
    return {'players': players, 'providers': providers, 'totals': _totals(players),
            'rates': rates}


def calculate_legacy(user_spans: dict, basis: str, settings: dict) -> dict:
    """The base for an affiliate an admin kept on an older basis ('ggr', stakes
    minus wins, or 'net_deposit', deposits minus withdrawals), in the same shape
    as :func:`calculate` with only ``ngr`` filled in."""
    from core.affiliate_plus import revshare_bases

    deduct = bool(settings.get('deduct_bonus_from_ngr'))
    base = {}
    for spans, user_ids in _group_by_spans(user_spans).items():
        for begin, finish in spans:
            for user_id, value in revshare_bases(user_ids, begin, finish, basis,
                                                 deduct_bonus=deduct).items():
                base[user_id] = base.get(user_id, ZERO) + money(value)
    players = {}
    for user_id, value in base.items():
        if not value:
            continue
        row = _blank_player()
        row.pop('by_provider')
        row.update({'ggr': ZERO, 'provider_fee': ZERO, 'payment_cost': ZERO, 'ngr': value})
        players[user_id] = row
    return {'players': players, 'providers': [], 'totals': _totals(players),
            'rates': FeeRates()}


# ---------------------------------------------------------------------------
# Statements
# ---------------------------------------------------------------------------

def _player_details(players: dict, shares: dict, partial: set) -> list:
    out = []
    for user_id, p in players.items():
        out.append({
            'user_id': user_id,
            'referral_id': p.get('referral_id'),
            'stakes': f(p['stakes']), 'wins': f(p['wins']), 'rounds': p['rounds'],
            'ggr': f(p['ggr']), 'bonus': f(p['bonus']),
            'provider_fee': f(p['provider_fee']), 'payment_cost': f(p['payment_cost']),
            'deposits': f(p['deposits']), 'withdrawals': f(p['withdrawals']),
            'ngr': f(p['ngr']),
            'commission': f(shares.get(user_id, ZERO)),
            'partial': user_id in partial,
        })
    out.sort(key=lambda row: (-row['ngr'], row['user_id']))
    return out


def save_statement(*, affiliate, period_start, period_end, through, cycle: str,
                   basis: str, calc: dict, rate: Decimal, commission: Decimal,
                   settled: dict, posted: Decimal, overrides: list, shares: dict,
                   partial: set, run_id=None) -> None:
    """Record the period's working. Never fails the commission run: without
    the table the commission is still right, only the breakdown is missing."""
    totals = calc['totals']
    has_activity = bool(calc['players'])
    settled_total = money(sum(settled.values(), ZERO))
    values = {
        'period_end': period_end,
        'through_date': through,
        'cycle': cycle[:20],
        'basis': basis[:20],
        'players': totals['players'],
        'stakes': money(totals['stakes']),
        'wins': money(totals['wins']),
        'ggr': money(totals['ggr']),
        'bonus_cost': money(totals['bonus']),
        'provider_fees': money(totals['provider_fee']),
        'payment_costs': money(totals['payment_cost']),
        'deposits': money(totals['deposits']),
        'withdrawals': money(totals['withdrawals']),
        'ngr': money(totals['ngr']),
        'rate': money(rate),
        'commission': money(commission),
        'settled_amount': settled_total,
        'posted_amount': money(posted),
        'override_amount': money(sum((o['amount'] for o in overrides), ZERO)),
        'details': {
            'version': 1,
            'formula': FORMULA if basis == 'ngr' else basis,
            'rates': calc['rates'].as_dict(),
            'providers': [{
                'provider_id': p['provider_id'], 'name': p['name'],
                'ggr': f(p['ggr']), 'rate': f(p['rate']), 'fee': f(p['fee']),
            } for p in calc['providers']],
            'players': _player_details(calc['players'], shares, partial),
            'settled': {key: f(value) for key, value in settled.items() if value},
            'overrides': [{
                'affiliate_id': o['affiliate_id'], 'name': o['name'],
                'rate': f(o['rate']), 'amount': f(o['amount']),
            } for o in overrides],
            'rounds': totals['rounds'],
        },
        'run_id': run_id,
    }
    try:
        with tenant_atomic():
            qs = AffiliateCommissionStatement.objects.filter(
                affiliate_id=affiliate.id, period_start=period_start)
            if not has_activity and not settled_total and not posted and not qs.exists():
                return  # nothing happened in this period: no empty statement
            if not qs.update(**values):
                AffiliateCommissionStatement.objects.create(
                    affiliate_id=affiliate.id, period_start=period_start, **values)
    except DatabaseError as exc:
        if not is_missing_column_error(exc):
            raise
        logger.warning('affiliate_commission_statements is missing; run '
                       'ensure_affiliate_commission_statements')


CYCLE_LABELS = {
    'default': 'Daily (programme default)',
    'daily': 'Daily',
    'weekly': 'Weekly',
    'monthly': 'Monthly',
    'semi_monthly': 'Twice a month',
    'custom': 'Custom dates',
    'manual': 'Daily (manual approval)',
}
BASIS_NAMES = {'ngr': 'NGR', 'ggr': 'GGR (legacy)', 'net_deposit': 'Net deposits'}


def _ledger_status(affiliate_id: int, statements) -> dict:
    """{period_start: {status: amount}} from the revenue-share rows of each
    statement's period, so a statement says whether its money is still
    pending, approved or paid."""
    statements = list(statements)
    if not statements:
        return {}
    L = AffiliateCommissionLedger
    first = min(s.period_start for s in statements)
    last = max(s.period_end for s in statements)
    rows = L.objects.filter(
        affiliate_id=affiliate_id, entry_type=L.EntryType.REVENUE_SHARE,
        period_start__gte=first, period_start__lte=last,
    ).values('period_start', 'status').annotate(total=Sum('amount'))
    out = {}
    for s in statements:
        out[s.period_start] = {}
    for row in rows:
        for s in statements:
            if s.period_start <= row['period_start'] <= s.period_end:
                bucket = out[s.period_start]
                bucket[row['status']] = bucket.get(row['status'], ZERO) + money(row['total'] or 0)
                break
    return out


def _summary(s: AffiliateCommissionStatement, ledger: dict | None = None) -> dict:
    ledger = ledger or {}
    is_open = s.through_date < s.period_end
    return {
        'id': s.id,
        'period_start': s.period_start.isoformat(),
        'period_end': s.period_end.isoformat(),
        'through_date': s.through_date.isoformat(),
        'status': 'open' if is_open else 'closed',
        'cycle': s.cycle,
        'cycle_label': CYCLE_LABELS.get(s.cycle, s.cycle),
        'basis': s.basis,
        'basis_label': BASIS_NAMES.get(s.basis, s.basis),
        'players': s.players,
        'stakes': f(s.stakes),
        'wins': f(s.wins),
        'ggr': f(s.ggr),
        'bonus_cost': f(s.bonus_cost),
        'provider_fees': f(s.provider_fees),
        'payment_costs': f(s.payment_costs),
        'deposits': f(s.deposits),
        'withdrawals': f(s.withdrawals),
        'ngr': f(s.ngr),
        'rate': f(s.rate),
        'commission': f(s.commission),
        'settled_amount': f(s.settled_amount),
        'posted_amount': f(s.posted_amount),
        'override_amount': f(s.override_amount),
        'ledger': {key: f(value) for key, value in ledger.items() if value},
        'computed_at': s.updated_at.isoformat() if s.updated_at else None,
    }


def list_statements(affiliate_id: int, limit: int = 24) -> dict:
    limit = max(1, min(int(limit or 24), 120))
    try:
        rows = list(AffiliateCommissionStatement.objects.filter(affiliate_id=affiliate_id)
                    .defer('details').order_by('-period_start')[:limit])
    except DatabaseError as exc:
        if not is_missing_column_error(exc):
            raise
        return {'statements': [], 'available': False, 'hint': STATEMENTS_SCHEMA_HINT,
                'formula': FORMULA}
    ledger = _ledger_status(affiliate_id, rows)
    return {
        'statements': [_summary(s, ledger.get(s.period_start)) for s in rows],
        'available': True,
        'formula': FORMULA,
    }


def _player_labels(user_ids, *, audience: str) -> dict:
    users = {
        u.id: u for u in User.objects.filter(id__in=list(user_ids)).only(
            'id', 'username', 'full_name')
    }
    out = {}
    for user_id in user_ids:
        user = users.get(user_id)
        username = (user.username if user else '') or ''
        full_name = (user.full_name if user else '') or ''
        if audience == 'admin':
            out[user_id] = {'username': username, 'full_name': full_name}
        else:
            # The portal names a referred player by username only, never by
            # their real name or user id (affiliate_plus.portal_player).
            out[user_id] = {'player_ref': username or 'Unnamed player'}
    return out


def statement_detail(affiliate_id: int, statement_id: int, *, audience: str = 'admin') -> dict:
    try:
        s = AffiliateCommissionStatement.objects.filter(
            affiliate_id=affiliate_id, id=statement_id).first()
    except DatabaseError as exc:
        if not is_missing_column_error(exc):
            raise
        raise ValueError(STATEMENTS_SCHEMA_HINT)
    if s is None:
        raise LookupError('Statement not found.')
    ledger = _ledger_status(affiliate_id, [s]).get(s.period_start)
    details = s.details or {}
    players = list(details.get('players') or [])
    labels = _player_labels([p['user_id'] for p in players], audience=audience)
    for p in players:
        p.update(labels.get(p['user_id'], {}))
        if audience != 'admin':
            p.pop('user_id', None)
            p.pop('referral_id', None)
    out = _summary(s, ledger)
    out.update({
        'formula': details.get('formula') or FORMULA,
        'rates': details.get('rates') or {},
        'providers': details.get('providers') or [],
        'players': players,
        'settled': details.get('settled') or {},
        'overrides': details.get('overrides') if audience == 'admin' else [],
        'rounds': details.get('rounds', 0),
    })
    return out
