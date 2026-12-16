"""The commission engine.

Runs once a day (or on demand from the admin console) and turns yesterday's
player activity into ledger entries. Three kinds of money come out of it:

* **revenue share** — a percentage of the net gaming revenue the affiliate's
  referred players generated over the commission period:
  NGR = GGR − Bonuses − Provider fees − Payment costs (``core.affiliate_ngr``);
* **CPA** — a one-off bounty when a referred player makes a qualifying first
  deposit;
* **override** — the parent (level 2) cut of a sub-affiliate's earnings. It is
  taken out of the level-1 amount, not paid on top:
  - rev-share: NGR ₹100 at 30% → ₹30; 5% override → parent ₹1.50 / child ₹28.50
  - CPA: first deposit only, fixed bounty ₹100; 5% override → parent ₹5 / child ₹95

Three decisions here matter more than the rest:

**NGR comes from ``game_rounds``, not ``bets``.** The ``bets`` table has a single
writer, the legacy ``services.place_bet``, and the live aggregator flow never
touches it. An engine reading ``bets`` computes zero forever while appearing to
work perfectly, which is the worst possible failure mode for money.

**Revenue share is worked out per commission period**, the affiliate's
settlement cycle (one day for daily and programme-default affiliates). Each run
recomputes the open period from its first day through the last complete day,
so a losing day nets against the rest of its period, and a period whose NGR is
not positive pays nothing. Every period starts from zero. The working is kept
in ``affiliate_commission_statements``.

**Nothing is paid twice.** Every entry carries a computed ``dedupe_key`` under a
unique constraint. A run rewrites the period's pending entries and never
touches anything approved, paid, rejected, clawed back or edited by staff:
those amounts are subtracted from the period's commission and only the rest is
posted. Pending entries the period no longer supports are removed.

**Staff can move a player between affiliates** (``core.affiliate_assignment``).
Commission then splits at the moment of the change: each affiliate is paid on
the part of the day it held the player, a re-run of an earlier day never pays
the new affiliate for it, and the CPA bounty goes to whoever held the player at
their first deposit.
"""

from __future__ import annotations

import logging
from dataclasses import dataclass
from datetime import date, timedelta
from decimal import Decimal
from types import SimpleNamespace

from django.db.models import Count, F, Q, Sum
from django.utils import timezone

from core import affiliate_ngr
from core.affiliate_assignment import (held_by, reassigned_among,
                                       snapshot_datetime, tenures_for_window)
from core.affiliate_models import (Affiliate, AffiliateClick,
                                   AffiliateCommissionLedger,
                                   AffiliateCommissionRun, AffiliateFraudFlag,
                                   AffiliateReferral)
from core.affiliate_ngr import allocate, day_start, pct, period_bounds
from core.affiliate_services import (ZERO, get_program_settings, money,
                                     commission_rate_for, cpa_amount_for,
                                     override_rate_for, notify, inr,
                                     qualification_required,
                                     ensure_referrals_qualified)
from tenants.state import tenant_atomic

logger = logging.getLogger('affiliate')

# Starts the notes of a ledger entry whose amount staff changed by hand
# (affiliate_plus_admin.edit_ledger_amount). Re-runs leave such entries alone.
EDITED_NOTE_PREFIX = 'Amount edited'


def _day_bounds(day: date):
    """Half-open datetime bounds for one calendar day."""
    tz = timezone.get_current_timezone()
    start = timezone.make_aware(
        timezone.datetime.combine(day, timezone.datetime.min.time()), tz
    )
    return start, start + timedelta(days=1)


def _dedupe_key(entry_type: str, period: date, referral_id=None,
                source_affiliate_id=None, pool: str | None = None) -> str:
    """The idempotency key.

    Deterministic from what the entry is *about*, so recomputing the same day
    produces the same key and lands on the existing row rather than a new one.

    ``pool`` separates a parent's rev-share override from their CPA override for
    the same sub on the same day. Omitted for rev-share so existing keys keep
    matching on re-runs.
    """
    key = (f'{entry_type}:{period:%Y%m%d}:{referral_id or 0}:'
           f'{source_affiliate_id or 0}')
    if pool:
        key = f'{key}:{pool}'
    return key


def _write_entry(*, affiliate_id, entry_type, base_kind, base_amount, rate, amount,
                 period, referral_id=None, source_affiliate_id=None, run_id=None,
                 currency='INR', dry_run=False, pool: str | None = None) -> str:
    """Insert or update one ledger entry. Returns 'written', 'skipped' or 'noop'.

    The three-way branch is the whole safety story:

    * no row yet          -> insert as pending;
    * row still pending   -> update it, so a corrected rate takes effect;
    * row approved/paid   -> leave it completely alone.

    That last case is what makes re-running safe on a live ledger: money that
    has already cleared review can never be silently rewritten underneath it.
    """
    amount = money(amount)
    if amount <= ZERO:
        return 'noop'

    key = _dedupe_key(entry_type, period, referral_id, source_affiliate_id, pool)
    if dry_run:
        return 'written'

    with tenant_atomic():
        existing = AffiliateCommissionLedger.objects.select_for_update().filter(
            affiliate_id=affiliate_id, dedupe_key=key
        ).first()

        if existing is None:
            AffiliateCommissionLedger.objects.create(
                affiliate_id=affiliate_id,
                referral_id=referral_id,
                source_affiliate_id=source_affiliate_id,
                entry_type=entry_type,
                base_kind=base_kind,
                base_amount=money(base_amount),
                rate=money(rate),
                amount=amount,
                currency=currency,
                status=AffiliateCommissionLedger.Status.PENDING,
                period_start=period,
                period_end=period,
                dedupe_key=key,
                run_id=run_id,
            )
            return 'written'

        # A pending entry staff have edited keeps their amount: a re-run must
        # not quietly put the calculated figure back.
        if (existing.status == AffiliateCommissionLedger.Status.PENDING
                and not (existing.notes or '').startswith(EDITED_NOTE_PREFIX)):
            existing.base_amount = money(base_amount)
            existing.rate = money(rate)
            existing.amount = amount
            existing.run_id = run_id
            existing.save(update_fields=['base_amount', 'rate', 'amount', 'run_id',
                                         'updated_at'])
            return 'written'

        return 'skipped'


def _revshare_basis(affiliate_id: int) -> str:
    """'ngr' unless affiliate_extras says otherwise. Fails soft to 'ngr', so a
    database without that table computes exactly what it always did."""
    try:
        from core.affiliate_plus import revshare_basis_for

        return revshare_basis_for(affiliate_id)
    except Exception:
        logger.exception('revshare basis lookup failed for affiliate %s', affiliate_id)
        return 'ngr'


# ---------------------------------------------------------------------------
# Revenue share, per commission period
# ---------------------------------------------------------------------------

L = AffiliateCommissionLedger

# A period's entry for one player (or one parent's cut) lives under one key. If
# that entry is already settled, further commission for the same period goes to
# the next free slot (":2", ":3", ...), so settled money is never rewritten and
# new money still has somewhere to go.
MAX_SLOTS = 20


@dataclass(frozen=True)
class Period:
    start: date
    end: date
    through: date
    cycle: str

    @property
    def window(self):
        """Datetime bounds of the part of the period worked out so far."""
        return day_start(self.start), day_start(self.through + timedelta(days=1))


def _period_key(entry_type: str, period: Period, referral_id=None,
                source_affiliate_id=None) -> str:
    """The entry's key. A one-day period keeps the original daily key, so an
    affiliate settled daily lands on the same rows it always has."""
    key = _dedupe_key(entry_type, period.start, referral_id, source_affiliate_id)
    if period.end != period.start:
        key = f'{key}:p{period.end:%Y%m%d}'
    return key


def _slot_keys(base_key: str) -> list[str]:
    return [base_key] + [f'{base_key}:{n}' for n in range(2, MAX_SLOTS + 1)]


def _is_open(entry) -> bool:
    """A calculated entry the engine may still rewrite or remove."""
    return (entry.status == L.Status.PENDING
            and not (entry.notes or '').startswith(EDITED_NOTE_PREFIX))


def _free_slot(base_key: str, rows_by_key: dict) -> str | None:
    for key in _slot_keys(base_key):
        row = rows_by_key.get(key)
        if row is None or _is_open(row):
            return key
    return None


def _settled_label(entry) -> str:
    return 'edited' if entry.status == L.Status.PENDING else entry.status


def _override_chain(affiliate, settings) -> list:
    """``[(parent, rate)]`` up the sponsor chain. Each rate is the share of
    this affiliate's commission its level passes up, as the CPA split uses."""
    chain = []
    max_depth = int(settings.get('max_override_depth') or 3)
    visited = {affiliate.id}
    current = affiliate
    while current.parent_id and len(chain) < max_depth:
        if current.parent_id in visited:
            logger.warning('affiliate parent cycle detected at %s, stopping walk', current.id)
            break
        parent = Affiliate.objects.filter(
            id=current.parent_id, status=Affiliate.Status.APPROVED, is_active=True
        ).first()
        if not parent:
            break
        chain.append((parent, override_rate_for(current, settings)))
        visited.add(parent.id)
        current = parent
    return chain


def _from_qualification(spans, qualified_at) -> list:
    """The spans from the start of the day the player qualified. Activity
    before that day never earns commission, as when every day was its own
    period."""
    if not qualified_at:
        return []
    cut = day_start(timezone.localtime(qualified_at).date())
    return [(max(begin, cut), finish) for begin, finish in spans if max(begin, cut) < finish]


def _period_players(affiliate, referrals, period: Period, settings, dry_run,
                    windows: dict) -> list:
    """``[(referral, spans, own)]``: every player the affiliate held during
    the period so far, with the spans it held them and they were eligible.

    ``own`` is False for a player the affiliate held earlier in the period but
    no longer does. They are paid for their spans, but their referral row,
    which now belongs to someone else, is left alone. ``windows`` caches the
    staff reassignments per window across affiliates.
    """
    begin, finish = period.window
    if (begin, finish) not in windows:
        found = tenures_for_window(begin, finish)
        windows[(begin, finish)] = (found, _former_holdings(found))
    tenures, former = windows[(begin, finish)]

    held, spans = _held_today(affiliate.id, referrals, tenures)
    players = [(r, list(spans.get(r.id) or [(begin, finish)]), True) for r in held]
    players += [(r, list(s), False) for r, s in former.get(affiliate.id, [])]
    if qualification_required(affiliate, settings):
        ensure_referrals_qualified([r for r, _, own in players if own], affiliate,
                                   settings, dry_run=dry_run)
        players = [(r, _from_qualification(s, r.qualified_at), own) for r, s, own in players]
        players = [p for p in players if p[1]]
    return players


def _calculate(affiliate, players, period: Period, settings) -> tuple[str, dict]:
    basis = _revshare_basis(affiliate.id)
    whole = [period.window]
    user_spans = {r.user_id: spans for r, spans, _ in players}
    if basis == 'ngr':
        calc = affiliate_ngr.calculate(user_spans, settings)
    else:
        calc = affiliate_ngr.calculate_legacy(user_spans, basis, settings)
    referral_of = {r.user_id: r.id for r, _, _ in players}
    for user_id, row in calc['players'].items():
        row['referral_id'] = referral_of.get(user_id)
    calc['partial'] = {r.user_id for r, spans, _ in players if spans != whole}
    return basis, calc


def _adjust_lifetime(referral_id, commission_delta, ngr_delta, own_ids, dry_run) -> None:
    if dry_run or referral_id not in own_ids:
        return
    updates = {}
    if commission_delta:
        updates['lifetime_commission'] = F('lifetime_commission') + commission_delta
    if ngr_delta:
        updates['lifetime_ngr'] = F('lifetime_ngr') + ngr_delta
    if updates:
        AffiliateReferral.objects.filter(id=referral_id).update(**updates)


def _write_period_row(row, *, create: dict, update: dict, dry_run: bool):
    """Update ``row`` with ``update`` or, when there is none, create one."""
    if dry_run:
        return row
    if row is not None:
        for name, value in update.items():
            setattr(row, name, value)
        row.save(update_fields=[*update, 'updated_at'])
        return row
    return L.objects.create(status=L.Status.PENDING, **create, **update)


def _post_parent_cuts(affiliate, period: Period, cuts: list, remaining, run_id,
                      dry_run) -> tuple[list, set, Decimal, int]:
    """Write each parent's cut of ``remaining``. Returns the cuts posted, the
    ids of the rows they live on, the amount none could take, and how many
    rows were written."""
    posted, kept, unposted, written = [], set(), ZERO, 0
    base_key = _period_key(L.EntryType.OVERRIDE, period, None, affiliate.id)
    for parent, rate, amount in cuts:
        if amount <= ZERO:
            continue
        rows = {
            r.dedupe_key: r for r in L.objects.select_for_update().filter(
                affiliate_id=parent.id, dedupe_key__in=_slot_keys(base_key))
        } if not dry_run else {}
        key = _free_slot(base_key, rows)
        if key is None:
            logger.warning('affiliate %s: no free override slot for %s, period %s',
                           parent.id, affiliate.id, period.start)
            unposted += amount
            continue
        row = _write_period_row(rows.get(key), dry_run=dry_run, create={
            'affiliate_id': parent.id, 'source_affiliate_id': affiliate.id,
            'entry_type': L.EntryType.OVERRIDE, 'currency': parent.currency or 'INR',
            'period_start': period.start, 'dedupe_key': key,
        }, update={
            'base_kind': L.BaseKind.NETWORK_COMMISSION, 'base_amount': money(remaining),
            'rate': money(rate), 'amount': money(amount), 'period_end': period.end,
            'run_id': run_id,
        })
        if row is not None:
            kept.add(row.id)
        written += 1
        posted.append({'affiliate_id': parent.id, 'name': parent.name,
                       'rate': rate, 'amount': money(amount)})
    return posted, kept, unposted, written


def _process_revenue_share(affiliate, players, period: Period, settings, run_id,
                           dry_run) -> tuple[int, int, Decimal]:
    """Revenue share for one affiliate over one commission period.

    commission = max(0, NGR of the period) x rate. What of it is already
    settled (approved, paid, rejected, clawed back or edited by staff, for the
    affiliate or as a parent's cut) is never paid again: only the rest is
    posted, split up the sponsor chain and then across the players in
    proportion to their positive NGR. Pending entries the period no longer
    supports are removed. Returns ``(written, settled entries, amount
    posted)``.
    """
    if affiliate.commission_type == Affiliate.CommissionType.CPA:
        # Pure-CPA affiliates earn per acquisition only.
        return 0, 0, ZERO
    if money(affiliate.ngr_carry_forward) and not dry_run:
        # Periods replaced the day-to-day carry; nothing reads it any more.
        Affiliate.objects.filter(id=affiliate.id).update(ngr_carry_forward=ZERO)

    basis, calc = _calculate(affiliate, players, period, settings)
    rate = commission_rate_for(affiliate, settings)
    ngr = money(calc['totals']['ngr'])
    commission = pct(ngr, rate) if ngr > ZERO and rate > ZERO else ZERO
    positive = {row['referral_id']: row['ngr'] for row in calc['players'].values()
                if row['ngr'] > ZERO and row['referral_id'] is not None}
    shares = allocate(commission, positive)
    own_from_players = {r.id for r, _, own in players if own}
    base_kind = L.BaseKind.NET_DEPOSIT if basis == 'net_deposit' else L.BaseKind.NGR

    written = 0
    with tenant_atomic():
        queryset = L.objects if dry_run else L.objects.select_for_update()
        rows = list(queryset.filter(
            affiliate_id=affiliate.id, entry_type=L.EntryType.REVENUE_SHARE,
            period_start__gte=period.start, period_start__lte=period.end,
        ).order_by('id'))
        cut_rows = list(L.objects.filter(
            source_affiliate_id=affiliate.id, entry_type=L.EntryType.OVERRIDE,
            period_start__gte=period.start, period_start__lte=period.end,
        ).exclude(dedupe_key__endswith=':cpa'))

        settled, settled_by_referral = {}, {}
        for row in rows + cut_rows:
            if _is_open(row):
                continue
            label = _settled_label(row)
            settled[label] = settled.get(label, ZERO) + money(row.amount)
            if row.entry_type == L.EntryType.REVENUE_SHARE:
                settled_by_referral[row.referral_id] = (
                    settled_by_referral.get(row.referral_id, ZERO) + money(row.amount))
        remaining = max(ZERO, commission - sum(settled.values(), ZERO))

        # The sponsor chain's cut comes out of the remaining commission.
        cuts, transferred = [], ZERO
        for parent, override_rate in (_override_chain(affiliate, settings)
                                      if affiliate.parent_id else []):
            amount = min(pct(remaining, override_rate), remaining - transferred)
            cuts.append((parent, override_rate, amount))
            transferred += amount
        overrides, kept_cuts, unposted, w = _post_parent_cuts(
            affiliate, period, cuts, remaining, run_id, dry_run)
        written += w
        child_total = remaining - transferred + unposted

        # Each player's part: their share of the period's commission, less what
        # of it was already settled. Falls back to plain NGR weights when the
        # settled entries belong to players whose NGR has since dropped.
        weights = {rid: max(ZERO, share - settled_by_referral.get(rid, ZERO))
                   for rid, share in shares.items()}
        if not any(weights.values()):
            weights = positive
        gross = allocate(remaining, weights)
        net = allocate(child_total, gross)

        # Lifetime totals live on the referral row, so they only move for
        # players whose row is still this affiliate's.
        own_ids = set(AffiliateReferral.objects.filter(
            affiliate_id=affiliate.id,
            id__in=list(own_from_players | {r.referral_id for r in rows if r.referral_id}),
        ).values_list('id', flat=True))
        rows_by_key = {row.dedupe_key: row for row in rows}
        kept = set()
        for referral_id, amount in sorted(net.items()):
            if amount <= ZERO:
                continue
            base = money(gross[referral_id] * 100 / rate) if rate else ZERO
            key = _free_slot(_period_key(L.EntryType.REVENUE_SHARE, period, referral_id),
                             rows_by_key)
            if key is None:
                logger.warning('affiliate %s: no free revenue-share slot for referral %s, '
                               'period %s', affiliate.id, referral_id, period.start)
                continue
            existing = rows_by_key.get(key)
            old_amount = money(existing.amount) if existing else ZERO
            old_base = money(existing.base_amount) if existing else ZERO
            row = _write_period_row(existing, dry_run=dry_run, create={
                'affiliate_id': affiliate.id, 'referral_id': referral_id,
                'entry_type': L.EntryType.REVENUE_SHARE,
                'currency': affiliate.currency or 'INR',
                'period_start': period.start, 'dedupe_key': key,
            }, update={
                'base_kind': base_kind, 'base_amount': base, 'rate': money(rate),
                'amount': amount, 'period_end': period.end, 'run_id': run_id,
            })
            if row is not None:
                kept.add(row.id)
            written += 1
            _adjust_lifetime(referral_id, amount - old_amount,
                             (base - old_base) if base_kind == L.BaseKind.NGR else ZERO,
                             own_ids, dry_run)

        # What the period no longer supports: earlier daily entries now inside
        # a longer period, players whose NGR went negative, removed players.
        for row in rows:
            if _is_open(row) and row.id not in kept:
                _adjust_lifetime(row.referral_id, -money(row.amount),
                                 -money(row.base_amount) if row.base_kind == L.BaseKind.NGR
                                 else ZERO, own_ids, dry_run)
                if not dry_run:
                    row.delete()
        for row in cut_rows:
            if _is_open(row) and row.id not in kept_cuts and not dry_run:
                row.delete()

    if not dry_run:
        affiliate_ngr.save_statement(
            affiliate=affiliate, period_start=period.start, period_end=period.end,
            through=period.through, cycle=period.cycle, basis=basis, calc=calc,
            rate=rate, commission=commission, settled=settled, posted=remaining,
            overrides=overrides,
            shares={user_id: shares.get(row['referral_id'], ZERO)
                    for user_id, row in calc['players'].items()},
            partial=calc['partial'], run_id=run_id,
        )
    settled_entries = sum(1 for row in rows + cut_rows if not _is_open(row))
    return written, settled_entries, remaining


def _process_cpa(affiliate, referrals, period, start, end, settings, run_id,
                 dry_run) -> tuple[int, int, Decimal]:
    """Fixed bounty on a referred player's *first* deposit only.

    Subsequent deposits never earn another CPA — ``cpa_paid`` and the dedupe
    key both refuse a second write. Parent override (if any) is applied later
    by ``_process_overrides`` / ``award_cpa_for_deposit`` and is taken out of
    this bounty, not paid on top.

    When the affiliate has a minimum deposit / deposit limit / qualification
    window, the bounty is written on the day those are met rather than on the
    first-deposit day. The amount, the first-deposit floor, and the hybrid
    window are unchanged. The ledger period stays the qualification day so a
    later run cannot create a second bounty.
    """
    written = skipped = 0
    total = ZERO

    if affiliate.commission_type == Affiliate.CommissionType.REVENUE_SHARE:
        return written, skipped, total

    min_deposit = money(settings.get('cpa_min_deposit') or 0)
    bounty = cpa_amount_for(affiliate, settings)
    hybrid_days = int(affiliate.hybrid_cpa_days
                      or settings.get('default_hybrid_cpa_days') or 0)
    gated = qualification_required(affiliate, settings)
    # Qualification days that are not the day this run is posting. The parent
    # cut for those rows is applied here; same-day rows are left to
    # ``_process_overrides`` so they are not split twice in one pass.
    backfill_days = set()
    # Players staff have moved between affiliates. Read once, lazily: most
    # days no referral gets past the checks below, and then this costs nothing.
    moved = None

    for referral in referrals:
        if referral.cpa_paid or not referral.first_deposit_at:
            continue
        if gated:
            if not referral.qualified_at or not (referral.qualified_at < end):
                continue
            entry_period = timezone.localtime(referral.qualified_at).date()
        else:
            if not (start <= referral.first_deposit_at < end):
                continue
            entry_period = period
        if money(referral.first_deposit_amount) < min_deposit:
            continue
        # Hybrid bounds how *late* a first deposit can still earn the bounty;
        # revenue share continues regardless.
        if (affiliate.commission_type == Affiliate.CommissionType.HYBRID
                and hybrid_days and referral.attributed_at):
            age = (referral.first_deposit_at - referral.attributed_at).days
            if age > hybrid_days:
                continue
        # The bounty is for the affiliate that held the player at their first
        # deposit (and, with qualification terms, when they qualified). A
        # player who deposited before staff moved them here never earns it.
        if moved is None:
            moved = reassigned_among({r.user_id for r in referrals})
        if referral.user_id in moved and not (
            held_by(referral.user_id, referral.first_deposit_at, affiliate.id)
            and (not gated or held_by(referral.user_id, referral.qualified_at, affiliate.id))
        ):
            continue

        result = _write_entry(
            affiliate_id=affiliate.id,
            entry_type=AffiliateCommissionLedger.EntryType.CPA,
            base_kind=AffiliateCommissionLedger.BaseKind.FTD,
            base_amount=referral.first_deposit_amount, rate=ZERO, amount=bounty,
            period=entry_period, referral_id=referral.id, run_id=run_id,
            currency=affiliate.currency or 'INR', dry_run=dry_run,
        )
        if result == 'written':
            written += 1
            total += bounty
            if entry_period != period:
                backfill_days.add(entry_period)
            if not dry_run:
                # Belt and braces with the dedupe key: even a changed key
                # (different period after a backfill) cannot pay twice.
                AffiliateReferral.objects.filter(id=referral.id).update(
                    cpa_paid=True,
                    lifetime_commission=F('lifetime_commission') + bounty,
                )
        elif result == 'skipped':
            skipped += 1
            if entry_period != period:
                backfill_days.add(entry_period)

    for backfill_day in backfill_days:
        if affiliate.parent_id:
            _process_override_pool(
                affiliate, backfill_day, settings, run_id, dry_run,
                entry_type=AffiliateCommissionLedger.EntryType.CPA,
                pool='cpa',
                override_base_kind=AffiliateCommissionLedger.BaseKind.FTD,
                include_existing_overrides=True,
            )
    return written, skipped, total


def award_cpa_for_deposit(referral_id: int) -> bool:
    """Write the CPA row as soon as the player qualifies for it.

    With no qualification terms, that moment is still the first deposit. With
    a minimum deposit, deposit limit, and window, it is the deposit that
    meets those rules. Same pending ledger and dedupe key as the nightly run,
    so that run skips this referral. The bounty still waits for approval.

    If the affiliate has a parent, the override slice is applied immediately so
    level 1 / level 2 balances are correct without waiting for the daily run.
    """
    referral = AffiliateReferral.objects.filter(id=referral_id).first()
    if not referral or referral.cpa_paid or not referral.first_deposit_at:
        return False
    affiliate = Affiliate.objects.filter(id=referral.affiliate_id).first()
    if not affiliate or affiliate.status != Affiliate.Status.APPROVED:
        return False

    settings = get_program_settings()
    if qualification_required(affiliate, settings):
        if not referral.qualified_at:
            return False
        moment = referral.qualified_at
    else:
        moment = referral.first_deposit_at
    period = timezone.localtime(moment).date()
    start, end = _day_bounds(period)
    written, _, _ = _process_cpa(
        affiliate, [referral], period, start, end, settings, None, False
    )
    if written:
        if affiliate.parent_id:
            _process_override_pool(
                affiliate, period, settings, None, False,
                entry_type=AffiliateCommissionLedger.EntryType.CPA,
                pool='cpa',
                override_base_kind=AffiliateCommissionLedger.BaseKind.FTD,
                include_existing_overrides=True,
            )
        refresh_commission_caches()
    return written > 0


def _pool_amount(affiliate_id: int, period: date, entry_type: str) -> Decimal:
    """Sum of one entry type for an affiliate on one day (not clawed back)."""
    total = AffiliateCommissionLedger.objects.filter(
        affiliate_id=affiliate_id,
        period_start=period,
        entry_type=entry_type,
    ).exclude(
        status=AffiliateCommissionLedger.Status.CLAWED_BACK
    ).aggregate(total=Sum('amount'))['total'] or ZERO
    return money(total)


def _existing_override_amount(source_affiliate_id: int, period: date,
                              pool: str | None) -> Decimal:
    """Parent cuts already on the ledger for this child's pool today."""
    qs = AffiliateCommissionLedger.objects.filter(
        source_affiliate_id=source_affiliate_id,
        period_start=period,
        entry_type=AffiliateCommissionLedger.EntryType.OVERRIDE,
    ).exclude(status=AffiliateCommissionLedger.Status.CLAWED_BACK)
    if pool:
        qs = qs.filter(dedupe_key__endswith=f':{pool}')
    else:
        qs = qs.exclude(dedupe_key__endswith=':cpa')
    total = qs.aggregate(total=Sum('amount'))['total'] or ZERO
    return money(total)


def _set_pending_pool_total(affiliate_id: int, period: date, entry_type: str,
                            target_total: Decimal, dry_run: bool = False) -> None:
    """Rescale pending rows of ``entry_type`` so they sum to ``target_total``.

    Used after computing parent overrides so a re-run is idempotent: we set the
    child's net to ``gross - transferred`` rather than subtracting again from an
    already-netted balance (important for CPA, which is not rewritten daily).
    """
    target_total = money(target_total)
    if target_total < ZERO:
        target_total = ZERO
    if dry_run:
        return

    with tenant_atomic():
        entries = list(
            AffiliateCommissionLedger.objects.select_for_update().filter(
                affiliate_id=affiliate_id,
                period_start=period,
                entry_type=entry_type,
                status=AffiliateCommissionLedger.Status.PENDING,
            ).order_by('id')
        )
        if not entries:
            return

        current = money(sum((entry.amount for entry in entries), ZERO))
        if current <= ZERO or current == target_total:
            return

        allocated = ZERO
        for index, entry in enumerate(entries):
            if index == len(entries) - 1:
                new_amount = money(target_total - allocated)
            else:
                new_amount = money(target_total * entry.amount / current)
                allocated += new_amount

            diff = money(new_amount - entry.amount)
            if diff == ZERO:
                continue
            entry.amount = new_amount
            entry.save(update_fields=['amount', 'updated_at'])
            if entry.referral_id:
                AffiliateReferral.objects.filter(id=entry.referral_id).update(
                    lifetime_commission=F('lifetime_commission') + diff,
                )


def _process_override_pool(affiliate, period, settings, run_id, dry_run, *,
                           entry_type: str, pool: str | None,
                           override_base_kind: str,
                           include_existing_overrides: bool) -> tuple[int, int]:
    """Split one earnings pool (rev-share or CPA) up the parent chain.

    Returns ``(written, skipped)`` parent rows. Net-new money is always zero —
    the parent cut is taken out of the child's pool.
    """
    if not affiliate.parent_id:
        return 0, 0

    child_amount = _pool_amount(affiliate.id, period, entry_type)
    if include_existing_overrides:
        # CPA rows stay at their net amount after the first split; add back any
        # parent cuts already written so a re-run recomputes from the gross bounty.
        base = money(child_amount + _existing_override_amount(affiliate.id, period, pool))
    else:
        # Rev-share is rewritten to the full day's gross before overrides run.
        base = child_amount

    if base <= ZERO:
        return 0, 0

    written = skipped = 0
    max_depth = int(settings.get('max_override_depth') or 3)
    visited = {affiliate.id}
    current = affiliate
    depth = 0
    transferred = ZERO

    while current.parent_id and depth < max_depth:
        if current.parent_id in visited:
            logger.warning('affiliate parent cycle detected at %s, stopping walk',
                           current.id)
            break
        parent = Affiliate.objects.filter(
            id=current.parent_id, status=Affiliate.Status.APPROVED, is_active=True
        ).first()
        if not parent:
            break

        rate = override_rate_for(current, settings)
        amount = money(base * rate / 100)
        if transferred + amount > base:
            amount = money(base - transferred)

        if amount > ZERO:
            result = _write_entry(
                affiliate_id=parent.id,
                entry_type=AffiliateCommissionLedger.EntryType.OVERRIDE,
                base_kind=override_base_kind,
                base_amount=base, rate=rate, amount=amount, period=period,
                source_affiliate_id=affiliate.id, run_id=run_id,
                currency=parent.currency or 'INR', dry_run=dry_run,
                pool=pool,
            )
            if result == 'written':
                written += 1
                # Debit the child even when the parent row is already
                # approved/paid — a re-run that restored the child's pending
                # pool must net it down again or both sides stay at full.
                transferred += amount
            elif result == 'skipped':
                skipped += 1
                transferred += amount

        visited.add(parent.id)
        current = parent
        depth += 1

    if transferred > ZERO or include_existing_overrides:
        _set_pending_pool_total(
            affiliate.id, period, entry_type, money(base - transferred),
            dry_run=dry_run,
        )

    return written, skipped


def _process_overrides(period, settings, run_id, dry_run) -> tuple[int, int, Decimal]:
    """Parent (level 2+) cuts of each sub-affiliate's CPA pool for one day.

    Taken *out of* level 1: first deposit only, fixed ₹100 bounty; 5% override
    → ₹5 / ₹95. The revenue-share cut is worked out with the revenue share
    itself, per commission period (``_process_revenue_share``).

    Overrides are never calculated on other overrides, so a deep chain cannot
    compound. Net-new money from this step is zero (redistribution only).
    """
    written = skipped = 0
    total = ZERO

    earners = list(
        Affiliate.objects.filter(
            parent_id__isnull=False, status=Affiliate.Status.APPROVED
        ).order_by('-commission_tier')
    )

    for affiliate in earners:
        w, s = _process_override_pool(
            affiliate, period, settings, run_id, dry_run,
            entry_type=AffiliateCommissionLedger.EntryType.CPA,
            pool='cpa',
            override_base_kind=AffiliateCommissionLedger.BaseKind.FTD,
            include_existing_overrides=True,
        )
        written += w
        skipped += s

    return written, skipped, total


def _settlement_cycles() -> dict:
    """{affiliate_id: (cycle, custom_days)} for affiliates with a cycle set.

    Fails soft to {} — every affiliate then follows the programme rule, which
    is exactly the behaviour before cycles existed.
    """
    try:
        from core.affiliate_plus import (SETTLEMENT_LABELS, extras_by_affiliate,
                                         parse_settlement_days)

        return {
            aid: (row.settlement_cycle,
                  tuple(parse_settlement_days(getattr(row, 'settlement_days', None))))
            for aid, row in extras_by_affiliate().items()
            if getattr(row, 'settlement_cycle', 'default') in SETTLEMENT_LABELS
        }
    except Exception:
        logger.exception('settlement cycle lookup failed; using the programme rule')
        return {}


def auto_approve(settings: dict | None = None, dry_run: bool = False) -> int:
    """Promote aged pending entries to approved.

    Gated on the referral having no open fraud flag. Without that gate, the
    delay would auto-approve exactly the commission a human was meant to look
    at — which would make the fraud flags decorative.
    """
    settings = settings or get_program_settings()
    days = int(settings.get('auto_approve_days') or 0)
    today = timezone.localdate()

    # Per-affiliate settlement cycles (affiliate_extras). Affiliates left on
    # 'default' — everyone, until an admin picks a cycle — go through exactly
    # the original rule below.
    from core.affiliate_plus import cycle_month_days, settlement_cycle_start

    cycles = _settlement_cycles()
    custom_ids = [aid for aid, (cycle, _) in cycles.items() if cycle != 'default']

    # Settle every entry whose period closed before the start of the current
    # cycle: Monday for weekly, the latest settlement date for month-day cycles
    # (monthly, twice a month, custom dates), today for daily.
    groups = {}
    for aid, (cycle, cycle_days) in cycles.items():
        if cycle == 'daily':
            boundary = today
        elif cycle == 'weekly' or cycle_month_days(cycle, cycle_days):
            boundary = settlement_cycle_start(today, cycle, cycle_days)
        else:
            # 'manual', and 'custom' with no dates chosen: nothing auto-approves.
            continue
        groups.setdefault(boundary, []).append(aid)

    rule = None
    if days > 0:
        rule = Q(period_end__lte=today - timedelta(days=days))
        if custom_ids:
            rule &= ~Q(affiliate_id__in=custom_ids)
    for boundary, ids in groups.items():
        part = Q(affiliate_id__in=ids, period_end__lt=boundary)
        rule = part if rule is None else rule | part
    if rule is None:
        return 0

    candidates = AffiliateCommissionLedger.objects.filter(
        status=AffiliateCommissionLedger.Status.PENDING,
    ).filter(rule)

    flagged_referrals = set(
        AffiliateFraudFlag.objects.filter(
            status=AffiliateFraudFlag.Status.OPEN, referral_id__isnull=False
        ).values_list('referral_id', flat=True)
    )
    flagged_affiliates = set(
        AffiliateFraudFlag.objects.filter(
            status=AffiliateFraudFlag.Status.OPEN,
            risk_level__in=[AffiliateFraudFlag.RiskLevel.HIGH,
                            AffiliateFraudFlag.RiskLevel.CRITICAL],
        ).values_list('affiliate_id', flat=True)
    )

    approvable = [
        entry.id for entry in candidates
        if entry.referral_id not in flagged_referrals
        and entry.affiliate_id not in flagged_affiliates
    ]
    if not approvable or dry_run:
        return len(approvable)

    now = timezone.now()
    updated = 0
    # Chunked so a large backlog does not build one enormous IN clause.
    for i in range(0, len(approvable), 500):
        chunk = approvable[i:i + 500]
        updated += AffiliateCommissionLedger.objects.filter(
            id__in=chunk, status=AffiliateCommissionLedger.Status.PENDING
        ).update(status=AffiliateCommissionLedger.Status.APPROVED, approved_at=now)
    return updated


def refresh_commission_caches() -> None:
    """Recompute the per-affiliate display totals from the ledger.

    Derived values, rebuilt rather than incremented, so a clawback or a manual
    correction cannot leave the dashboard disagreeing with the ledger.
    """
    # ``approved_commission`` is the withdrawable cache, so entries already
    # reserved by an open payout must not remain in it. Keep a separate total
    # of all approved entries for lifetime commission while that payout waits.
    totals = AffiliateCommissionLedger.objects.values('affiliate_id').annotate(
        pending=Sum('amount', filter=Q(status=AffiliateCommissionLedger.Status.PENDING)),
        approved=Sum(
            'amount',
            filter=Q(
                status=AffiliateCommissionLedger.Status.APPROVED,
                payout_id__isnull=True,
            ),
        ),
        approved_all=Sum(
            'amount', filter=Q(status=AffiliateCommissionLedger.Status.APPROVED)
        ),
        paid=Sum('amount', filter=Q(status=AffiliateCommissionLedger.Status.PAID)),
    )

    seen = []
    for row in totals:
        pending = money(row['pending'] or 0)
        approved = money(row['approved'] or 0)
        approved_all = money(row['approved_all'] or 0)
        paid = money(row['paid'] or 0)
        seen.append(row['affiliate_id'])
        Affiliate.objects.filter(id=row['affiliate_id']).update(
            pending_commission=pending,
            approved_commission=approved,
            paid_commission=paid,
            total_commission=pending + approved_all + paid,
        )
    # Affiliates whose final ledger row was deleted/corrected must not keep a
    # stale cached balance.
    Affiliate.objects.exclude(id__in=seen).update(
        pending_commission=ZERO,
        approved_commission=ZERO,
        paid_commission=ZERO,
        total_commission=ZERO,
    )




def _held_today(affiliate_id: int, referrals, tenures: dict):
    """Split one affiliate's current referrals by staff reassignments.

    Returns the referrals it held for at least part of the day, and a
    ``{referral_id: spans}`` map for those it held only part of it.
    """
    kept = []
    windows = {}
    for referral in referrals:
        if referral.user_id not in tenures:
            kept.append(referral)
            continue
        spans = [(t.start, t.end) for t in tenures[referral.user_id]
                 if t.affiliate_id == affiliate_id]
        if spans:
            kept.append(referral)
            windows[referral.id] = spans
    return kept, windows


def _former_holdings(tenures: dict) -> dict:
    """Players each affiliate held for part of the day but no longer holds.

    ``{affiliate_id: [(referral, spans)]}``. The referral is a stand-in built
    from the snapshot taken when the affiliate lost the player, because the
    real row now belongs to someone else or has been deleted. It carries the
    id the ledger keys on and the status and qualification the affiliate's
    rules read.
    """
    if not tenures:
        return {}
    holders = dict(
        AffiliateReferral.objects.filter(user_id__in=list(tenures))
        .values_list('user_id', 'affiliate_id')
    )
    grouped = {}
    for user_id, user_tenures in tenures.items():
        for tenure in user_tenures:
            if tenure.affiliate_id == holders.get(user_id) or tenure.referral_id is None:
                continue
            key = (tenure.affiliate_id, user_id)
            entry = grouped.setdefault(key, {'tenure': tenure, 'spans': []})
            entry['tenure'] = tenure
            entry['spans'].append((tenure.start, tenure.end))

    out = {}
    for (affiliate_id, user_id), entry in grouped.items():
        tenure = entry['tenure']
        snapshot = tenure.snapshot or {}
        if snapshot.get('status') == AffiliateReferral.Status.BLOCKED:
            continue
        referral = SimpleNamespace(
            id=tenure.referral_id,
            user_id=user_id,
            qualified_at=snapshot_datetime(snapshot, 'qualified_at'),
        )
        out.setdefault(affiliate_id, []).append((referral, entry['spans']))
    return out


def run_for_day(day: date, settings: dict, run_id=None, dry_run: bool = False,
                done: set | None = None, latest: date | None = None) -> dict:
    """Compute every affiliate's commission for one day.

    CPA is decided per day. Revenue share is worked out for the commission
    period that contains the day, from its first day through the last complete
    day, or through ``latest`` (the last day the run covers, ``day`` by
    default) if that is later. ``done`` holds the ``(affiliate, period)``
    pairs a multi-day run has already worked out, so each is computed once.
    """
    start, end = _day_bounds(day)
    last_day = max(day, latest or day, timezone.localdate() - timedelta(days=1))
    done = set() if done is None else done
    written = skipped = 0
    total = ZERO

    # Players staff moved between affiliates on or after this day. Everyone
    # else was held all day by the affiliate on their referral row.
    tenures = tenures_for_window(start, end)
    windows = {}

    affiliates = Affiliate.objects.filter(
        status=Affiliate.Status.APPROVED, is_active=True
    )
    cycles = _settlement_cycles()
    for affiliate in affiliates:
        cycle, cycle_days = cycles.get(affiliate.id, ('default', ()))
        referrals = list(
            AffiliateReferral.objects.filter(affiliate_id=affiliate.id)
            .exclude(status=AffiliateReferral.Status.BLOCKED)
        )

        period_start, period_end = period_bounds(day, cycle, cycle_days)
        if (affiliate.commission_type != Affiliate.CommissionType.CPA
                and (affiliate.id, period_start) not in done):
            done.add((affiliate.id, period_start))
            period = Period(period_start, period_end, min(period_end, last_day), cycle)
            players = _period_players(affiliate, referrals, period, settings, dry_run,
                                      windows)
            if players or referrals:
                w, s, amount = _process_revenue_share(affiliate, players, period,
                                                      settings, run_id, dry_run)
                written += w
                skipped += s
                total += amount

        # CPA: qualification is a gate in front of the bounty, so a player
        # counts once their deposits reach the amount within the deposit limit
        # and the window.
        held, _ = _held_today(affiliate.id, referrals, tenures)
        if qualification_required(affiliate, settings):
            ensure_referrals_qualified(held, affiliate, settings, dry_run=dry_run)
            held = [r for r in held if r.qualified_at and r.qualified_at < end]
        if not held:
            continue
        w, s, amount = _process_cpa(affiliate, held, day, start, end, settings,
                                    run_id, dry_run)
        written += w
        skipped += s
        total += amount

    # Overrides last: they read the CPA entries written above.
    w, s, amount = _process_overrides(day, settings, run_id, dry_run)
    written += w
    skipped += s
    total += amount

    return {'written': written, 'skipped': skipped, 'total': total}


def run_commissions(period_start: date | None = None, period_end: date | None = None,
                    *, trigger_source='cron', triggered_by=None, dry_run=False,
                    skip_approve=False) -> dict:
    """Run the engine over a date range, one day at a time.

    Each day is committed before the next begins, so a failure partway through a
    backfill leaves the earlier days correct rather than rolling everything back.
    Revenue share is worked out once per commission period the range touches.
    """
    settings = get_program_settings()
    today = timezone.localdate()
    start = period_start or (today - timedelta(days=1))
    end = period_end or start
    if start > end:
        start, end = end, start

    run = None
    if not dry_run:
        run = AffiliateCommissionRun.objects.create(
            period_start=start, period_end=end,
            status=AffiliateCommissionRun.Status.RUNNING,
            trigger_source=trigger_source, triggered_by=triggered_by,
        )

    written = skipped = approved = 0
    total = ZERO
    done = set()  # (affiliate, period) pairs already worked out by this run
    try:
        day = start
        while day <= end:
            result = run_for_day(day, settings, run_id=run.id if run else None,
                                 dry_run=dry_run, done=done, latest=end)
            written += result['written']
            skipped += result['skipped']
            total += result['total']
            logger.info('affiliate commissions %s: %s written, %s skipped, %s',
                        day, result['written'], result['skipped'], result['total'])
            day += timedelta(days=1)

        if not skip_approve:
            approved = auto_approve(settings, dry_run=dry_run)
        if not dry_run:
            refresh_commission_caches()
            _notify_new_commission(start, end, run.id if run else None)
            _apply_tier_ladder()
    except Exception as exc:
        if run:
            run.status = AffiliateCommissionRun.Status.FAILED
            run.error = str(exc)[:2000]
            run.finished_at = timezone.now()
            run.save(update_fields=['status', 'error', 'finished_at'])
        logger.exception('affiliate commission run failed')
        raise

    if run:
        run.status = AffiliateCommissionRun.Status.COMPLETED
        run.entries_written = written
        run.entries_skipped = skipped
        run.entries_approved = approved
        run.total_amount = total
        run.finished_at = timezone.now()
        run.save(update_fields=['status', 'entries_written', 'entries_skipped',
                                'entries_approved', 'total_amount', 'finished_at'])

    return {
        'id': run.id if run else None,
        'period_start': start.isoformat(),
        'period_end': end.isoformat(),
        'entries_written': written,
        'entries_skipped': skipped,
        'entries_approved': approved,
        'total_amount': float(total),
        'dry_run': dry_run,
        'status': 'completed',
    }


def _apply_tier_ladder() -> None:
    """Move affiliates between performance tiers after a run.

    A no-op unless an admin has switched the ladder on, and never allowed to
    fail the run: the commission it just wrote is already correct.
    """
    try:
        from core.affiliate_plus import recalculate_tiers

        result = recalculate_tiers()
        if result.get('changed'):
            logger.info('affiliate tiers: %s change(s)', len(result['changed']))
    except Exception:
        logger.exception('affiliate tier recalculation failed')


def _notify_new_commission(start: date, end: date, run_id) -> None:
    """One summary notification per affiliate, not one per ledger row.

    A run rewrites the entries of each open period with the period so far, so
    the total is the running figure, not money added since the last run.
    """
    if not run_id:
        return
    rows = AffiliateCommissionLedger.objects.filter(run_id=run_id).values(
        'affiliate_id'
    ).annotate(total=Sum('amount'), n=Count('id'))
    for row in rows:
        if not row['total']:
            continue
        notify(row['affiliate_id'], 'commission', 'Commission calculated',
               f'{row["n"]} entries totalling {inr(row["total"])}, worked out through '
               f'{end.isoformat()}. An open period shows its total so far.',
               {'run_id': run_id, 'amount': float(row['total'])})


def purge_old_rows(settings: dict | None = None) -> dict:
    """Housekeeping.

    Clicks are the highest-volume table in the program and would become the
    largest in the database inside a year without this.
    """
    settings = settings or get_program_settings()
    retention = int(settings.get('click_retention_days') or 180)
    click_cutoff = timezone.now() - timedelta(days=retention)
    # Converted clicks are evidence for an attribution and are kept regardless.
    clicks_deleted, _ = AffiliateClick.objects.filter(
        created_at__lt=click_cutoff, converted=False
    ).delete()

    return {'clicks_deleted': clicks_deleted}
