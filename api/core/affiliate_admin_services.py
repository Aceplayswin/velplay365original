"""Staff-facing logic for the affiliate program.

The console side of everything in :mod:`core.affiliate_services`: approving
applications, setting commission terms, reviewing KYC, releasing payouts, and
looking at fraud signals. Split from the portal module along the trust
boundary — nothing here is reachable with an affiliate token, and nothing in
the portal module can change a rate or a status.

Every state change appends an ``affiliate_audit.log`` record naming the staff
member, because these are decisions about other people's money.
"""

from __future__ import annotations

import logging
from datetime import timedelta

from django.db.models import Count, Q, Sum
from django.db.models.functions import TruncDate
from django.utils import timezone

from core import affiliate_commission, file_log_store
from core.affiliate_models import (Affiliate, AffiliateAuditLog,
                                   AffiliateClick, AffiliateCommissionLedger,
                                   AffiliateCommissionRun, AffiliateFraudFlag,
                                   AffiliateKycDocument, AffiliateLink,
                                   AffiliatePayout, AffiliatePayoutMethod,
                                   AffiliateReferral)
from core.affiliate_plus import (adjustment_credit_aggregates, round_aggregates,
                                 txn_aggregates)
from core.affiliate_services import (ZERO, _attach_player_identity, _dt_range, _iso,
                                     _range_bounds, audit,
                                     f, get_program_settings, inr, money,
                                     notify, save_program_settings,
                                     serialize_affiliate, serialize_kyc_document,
                                     serialize_ledger_entry, serialize_payout,
                                     serialize_payout_method, serialize_referral,
                                     commission_rate_for, cpa_amount_for,
                                     override_rate_for)
from core.models import User
from core.services import hash_password
from tenants.state import tenant_atomic

logger = logging.getLogger('affiliate')

MAX_PERFORMANCE_DAYS = 366


def _window(qs, offset, limit):
    """``limit is None`` returns every matching row from ``offset``."""
    start = max(0, int(offset or 0))
    if limit is None:
        return qs[start:]
    return qs[start:start + int(limit)]


def _actor_label(admin_id) -> str:
    if not admin_id:
        return 'system'
    row = User.objects.filter(id=admin_id).values('username', 'full_name').first()
    if not row:
        return f'admin:{admin_id}'
    return row['username'] or row['full_name'] or f'admin:{admin_id}'


def _staff_audit(affiliate_id, admin_id, action, **kwargs):
    audit(affiliate_id, AffiliateAuditLog.ActorType.STAFF, action,
          actor_id=admin_id, actor_label=_actor_label(admin_id), **kwargs)


# ---------------------------------------------------------------------------
# Applications
# ---------------------------------------------------------------------------

def _serialize_application(affiliate: Affiliate) -> dict:
    return {
        'id': affiliate.id,
        'code': affiliate.code,
        'name': affiliate.name,
        'email': affiliate.email,
        'phone': affiliate.phone,
        'company': affiliate.company_name or 'Individual',
        'traffic_source': affiliate.traffic_source,
        'expected_volume': affiliate.expected_volume,
        'payment_preference': affiliate.payment_preference,
        'notes': affiliate.application_notes,
        'status': affiliate.status,
        'rejection_reason': affiliate.rejection_reason,
        'parent_affiliate_id': affiliate.parent_id,
        'parent_name': affiliate.parent.name if affiliate.parent else None,
        'proposed_override_rate': f(affiliate.override_rate),
        'applied_at': _iso(affiliate.applied_at or affiliate.created_at),
    }


def list_applications(*, status=None, limit=None, offset=0) -> dict:
    qs = Affiliate.objects.select_related('parent')
    if status and status != 'all':
        qs = qs.filter(status=status)
    else:
        # The queue is about decisions still to be made; approved partners live
        # on the affiliate list instead.
        qs = qs.filter(status__in=[Affiliate.Status.PENDING,
                                   Affiliate.Status.INFO_REQUESTED,
                                   Affiliate.Status.REJECTED])
    total = qs.count()
    rows = _window(qs.order_by('-applied_at', '-created_at'), offset, limit)
    return {
        'records': [_serialize_application(a) for a in rows],
        'total': total,
        'limit': limit,
        'offset': offset,
        'summary': {
            'pending': Affiliate.objects.filter(status=Affiliate.Status.PENDING).count(),
            'info_requested': Affiliate.objects.filter(
                status=Affiliate.Status.INFO_REQUESTED).count(),
        },
    }


def _apply_qualification_terms(affiliate, payload: dict) -> None:
    """Store the three player-qualification terms. 0 still means inherit."""
    if payload.get('minDeposit') is not None:
        amount = money(payload['minDeposit'])
        if amount < ZERO:
            raise ValueError('Minimum deposit cannot be negative.')
        affiliate.min_deposit = amount
    if payload.get('minRedeposits') is not None:
        try:
            count = int(payload['minRedeposits'] or 0)
        except (TypeError, ValueError):
            raise ValueError('Deposit limit must be a whole number.')
        if count < 0:
            raise ValueError('Deposit limit cannot be negative.')
        affiliate.min_redeposits = count
    if payload.get('qualificationPeriodDays') is not None:
        try:
            days = int(payload['qualificationPeriodDays'] or 0)
        except (TypeError, ValueError):
            raise ValueError('Qualification period must be a whole number of days.')
        if days < 0:
            raise ValueError('Qualification period cannot be negative.')
        affiliate.qualification_period_days = days


def approve_application(affiliate_id: int, admin_id: int, payload: dict) -> dict:
    """Approve an application and set its commercial terms.

    Terms are set here rather than at apply time because this is the moment
    staff actually decide them; before approval an application carries only what
    the applicant proposed.
    """
    affiliate = Affiliate.objects.filter(id=affiliate_id).first()
    if not affiliate:
        raise ValueError('Affiliate not found')
    if affiliate.status == Affiliate.Status.APPROVED:
        raise ValueError('This affiliate is already approved.')

    settings = get_program_settings()
    before = {'status': affiliate.status}

    commission_type = payload.get('commissionType') or settings['default_commission_type']
    if commission_type not in dict(Affiliate.CommissionType.choices):
        raise ValueError('Choose a valid commission type.')

    with tenant_atomic():
        affiliate.status = Affiliate.Status.APPROVED
        affiliate.is_active = True
        affiliate.commission_type = commission_type
        if payload.get('commissionRate') is not None:
            affiliate.commission_rate = money(payload['commissionRate'])
        if payload.get('cpaAmount') is not None:
            affiliate.cpa_amount = money(payload['cpaAmount'])
        if payload.get('overrideRate') is not None:
            affiliate.override_rate = money(payload['overrideRate'])
        if payload.get('hybridCpaDays') is not None:
            affiliate.hybrid_cpa_days = int(payload['hybridCpaDays'] or 0)
        if payload.get('tierLabel'):
            affiliate.tier_label = str(payload['tierLabel'])[:20]
        if payload.get('payoutThreshold') is not None:
            affiliate.payout_threshold = money(payload['payoutThreshold'])
        _apply_qualification_terms(affiliate, payload)
        affiliate.approved_at = timezone.now()
        affiliate.approved_by = admin_id
        affiliate.rejection_reason = None
        affiliate.save()

    _staff_audit(affiliate.id, admin_id, 'application.approved',
                 target=f'affiliate:{affiliate.code}', before=before,
                 after={'commission_type': commission_type,
                        'commission_rate': f(affiliate.commission_rate)})
    notify(affiliate.id, 'account', 'Application approved',
           'Your affiliate account is live. Sign in to finish onboarding and get '
           'your tracking link.')
    return serialize_affiliate(affiliate, settings)


def reject_application(affiliate_id: int, admin_id: int, reason: str) -> dict:
    affiliate = Affiliate.objects.filter(id=affiliate_id).first()
    if not affiliate:
        raise ValueError('Affiliate not found')
    reason = (reason or '').strip()
    if not reason:
        raise ValueError('Give a reason — the applicant is shown this.')

    before = {'status': affiliate.status}
    affiliate.status = Affiliate.Status.REJECTED
    affiliate.rejection_reason = reason[:500]
    affiliate.save(update_fields=['status', 'rejection_reason', 'updated_at'])

    _staff_audit(affiliate.id, admin_id, 'application.rejected',
                 target=f'affiliate:{affiliate.code}', before=before,
                 after={'reason': reason})
    notify(affiliate.id, 'account', 'Application not approved', reason)
    return _serialize_application(affiliate)


def request_application_info(affiliate_id: int, admin_id: int, message: str) -> dict:
    affiliate = Affiliate.objects.filter(id=affiliate_id).first()
    if not affiliate:
        raise ValueError('Affiliate not found')
    message = (message or '').strip()
    if not message:
        raise ValueError('Say what information is needed.')

    affiliate.status = Affiliate.Status.INFO_REQUESTED
    affiliate.rejection_reason = message[:500]
    affiliate.save(update_fields=['status', 'rejection_reason', 'updated_at'])

    _staff_audit(affiliate.id, admin_id, 'application.info_requested',
                 target=f'affiliate:{affiliate.code}', after={'message': message})
    notify(affiliate.id, 'account', 'More information needed', message)
    return _serialize_application(affiliate)


# ---------------------------------------------------------------------------
# Affiliate list and detail
# ---------------------------------------------------------------------------

def _listed_affiliates(*, status=None, tier=None, commission_type=None, q=None,
                       scope_ids=None):
    """The affiliates the admin list shows (applications excluded), filtered."""
    qs = Affiliate.objects.exclude(
        status__in=[Affiliate.Status.PENDING, Affiliate.Status.REJECTED,
                    Affiliate.Status.INFO_REQUESTED]
    )
    if scope_ids is not None:
        qs = qs.filter(id__in=scope_ids)
    if status and status != 'all':
        qs = qs.filter(status=status)
    if tier:
        qs = qs.filter(tier_label=tier)
    if commission_type:
        qs = qs.filter(commission_type=commission_type)
    if q:
        qs = qs.filter(
            Q(name__icontains=q) | Q(email__icontains=q)
            | Q(company_name__icontains=q) | Q(code__icontains=q)
        )
    return qs


def list_affiliate_options(*, status=None, tier=None, commission_type=None, q=None,
                           limit=None, offset=0) -> dict:
    """The same affiliates as :func:`list_affiliates`, in the same order, with
    only what a picker needs: no per-player money figures and no summary.

    The console's affiliate dropdowns used to call the full list, which sums
    the lifetime deposits, withdrawals and rounds of every referred player just
    to show a name.
    """
    qs = _listed_affiliates(status=status, tier=tier,
                            commission_type=commission_type, q=q)
    rows = _window(
        qs.order_by('-created_at').values('id', 'code', 'name', 'email', 'status'),
        offset, limit,
    )
    return {
        'records': list(rows),
        'total': qs.count(),
        'limit': limit,
        'offset': offset,
    }


def list_affiliates(*, status=None, tier=None, commission_type=None, q=None,
                    limit=None, offset=0, scope_ids=None) -> dict:
    """``scope_ids`` limits the records to those ids, and an empty list means
    none. ``summary`` always covers the whole programme, so a scoped caller must
    not pass it on."""
    qs = _listed_affiliates(
        status=status, tier=tier, commission_type=commission_type, q=q,
        scope_ids=scope_ids,
    ).select_related('parent')

    total = qs.count()
    rows = list(_window(qs.order_by('-created_at'), offset, limit))
    ids = [a.id for a in rows]

    referral_stats = {
        r['affiliate_id']: r
        for r in AffiliateReferral.objects.filter(affiliate_id__in=ids)
        .values('affiliate_id').annotate(
            total_players=Count('id'),
            active_players=Count('id', filter=Q(status=AffiliateReferral.Status.ACTIVE)),
            ftds=Count('id', filter=Q(first_deposit_at__isnull=False)),
            total_deposits=Sum('lifetime_deposits'),
        )
    } if ids else {}
    click_counts = {
        r['affiliate_id']: r['clicks']
        for r in AffiliateClick.objects.filter(affiliate_id__in=ids)
        .values('affiliate_id').annotate(clicks=Count('id'))
    } if ids else {}

    # Lifetime completed withdrawals by the players each affiliate referred, the
    # Bonus Money added to those players' wallets by hand (the Bonus column), and their
    # settled stakes and winnings (the commission engine's NGR source).
    withdrawal_totals = {}
    bonus_totals = {}
    stake_totals = {}
    win_totals = {}
    if ids:
        player_owner = dict(
            AffiliateReferral.objects.filter(affiliate_id__in=ids)
            .values_list('user_id', 'affiliate_id')
        )
        for user_id, t in txn_aggregates(list(player_owner)).items():
            owner = player_owner.get(user_id)
            withdrawal_totals[owner] = withdrawal_totals.get(owner, ZERO) + t['withdrawals']
        for user_id, amount in adjustment_credit_aggregates(list(player_owner)).items():
            owner = player_owner.get(user_id)
            bonus_totals[owner] = bonus_totals.get(owner, ZERO) + amount
        for user_id, t in round_aggregates(list(player_owner)).items():
            owner = player_owner.get(user_id)
            stake_totals[owner] = stake_totals.get(owner, ZERO) + t['stake']
            win_totals[owner] = win_totals.get(owner, ZERO) + t['win']

    settings = get_program_settings()
    records = []
    for affiliate in rows:
        stats = referral_stats.get(affiliate.id, {})
        signups = stats.get('total_players', 0) or 0
        ftds = stats.get('ftds', 0) or 0
        clicks = click_counts.get(affiliate.id, 0) or 0
        records.append({
            'id': affiliate.id,
            'code': affiliate.code,
            'name': affiliate.name,
            'company': affiliate.company_name,
            'email': affiliate.email,
            'status': affiliate.status,
            'tier_label': affiliate.tier_label,
            'commission_tier': affiliate.commission_tier,
            'commission_type': affiliate.commission_type,
            'commission_rate': f(commission_rate_for(affiliate, settings)),
            'cpa_amount': f(cpa_amount_for(affiliate, settings)),
            'override_rate': f(override_rate_for(affiliate, settings)),
            'parent_affiliate_id': affiliate.parent_id,
            'parent_name': affiliate.parent.name if affiliate.parent else None,
            'clicks': clicks,
            'signups': signups,
            'ftds': ftds,
            'conversion_rate': round((ftds / clicks) * 100, 1) if clicks else 0.0,
            'total_players': signups,
            'active_players': stats.get('active_players', 0),
            'total_deposits': f(stats.get('total_deposits') or 0),
            'total_bonus': f(bonus_totals.get(affiliate.id, ZERO)),
            'total_withdrawals': f(withdrawal_totals.get(affiliate.id, ZERO)),
            'total_stake': f(stake_totals.get(affiliate.id, ZERO)),
            # Stake minus winnings, the house's side: positive when players lost.
            'total_win_loss': f(stake_totals.get(affiliate.id, ZERO)
                                - win_totals.get(affiliate.id, ZERO)),
            'total_earnings': f(affiliate.total_commission),
            'pending_earnings': f(affiliate.pending_commission),
            'joined_at': _iso(affiliate.created_at),
            'last_active': _iso(affiliate.last_login_at),
        })

    return {
        'records': records,
        'total': total,
        'limit': limit,
        'offset': offset,
        'summary': {
            'active': Affiliate.objects.filter(status=Affiliate.Status.APPROVED).count(),
            'suspended': Affiliate.objects.filter(
                status=Affiliate.Status.SUSPENDED).count(),
            'total_earnings': f(
                Affiliate.objects.aggregate(t=Sum('total_commission'))['t'] or 0
            ),
        },
    }


def get_affiliate_detail(affiliate_id: int) -> dict:
    """Everything the detail screen's tabs need, in one response."""
    affiliate = Affiliate.objects.select_related('parent').filter(id=affiliate_id).first()
    if not affiliate:
        raise ValueError('Affiliate not found')

    settings = get_program_settings()
    detail = serialize_affiliate(affiliate, settings)
    detail.update(_serialize_application(affiliate))
    detail['id'] = affiliate.id
    detail.update(_settlement_fields(affiliate.id, settings))
    detail['eligibility'] = commission_eligibility(affiliate, settings)

    referrals = AffiliateReferral.objects.filter(affiliate_id=affiliate.id)
    clicks = AffiliateClick.objects.filter(affiliate_id=affiliate.id).count()
    agg = referrals.aggregate(
        signups=Count('id'),
        ftds=Count('id', filter=Q(first_deposit_at__isnull=False)),
        deposits=Sum('lifetime_deposits'),
        ngr=Sum('lifetime_ngr'),
    )
    signups = agg['signups'] or 0
    ftds = agg['ftds'] or 0
    # Shown as "Bonus" beside deposits. See adjustment_credit_aggregates.
    bonus = adjustment_credit_aggregates(list(referrals.values_list('user_id', flat=True)))
    detail['stats'] = {
        'clicks': clicks,
        'signups': signups,
        'ftds': ftds,
        'conversion_rate': round((ftds / clicks) * 100, 1) if clicks else 0.0,
        'total_deposits': f(agg['deposits'] or 0),
        'total_bonus': f(sum(bonus.values(), ZERO)),
        'total_ngr': f(agg['ngr'] or 0),
        'total_earnings': f(affiliate.total_commission),
        'pending_earnings': f(affiliate.pending_commission),
        'approved_earnings': f(affiliate.approved_commission),
        'paid_earnings': f(affiliate.paid_commission),
        'links': AffiliateLink.objects.filter(affiliate_id=affiliate.id).count(),
    }

    # A list, not the singular object the mock console assumed: an affiliate can
    # register several payout methods.
    detail['payout_methods'] = [
        serialize_payout_method(m)
        for m in AffiliatePayoutMethod.objects.filter(
            affiliate_id=affiliate.id).order_by('-is_primary', 'id')
    ]
    detail['kyc_documents'] = [
        serialize_kyc_document(d)
        for d in AffiliateKycDocument.objects.filter(
            affiliate_id=affiliate.id).order_by('-created_at')
    ]

    recent = list(referrals.order_by('-attributed_at')[:100])
    _attach_player_identity(recent)
    detail['referred_users'] = [
        {**serialize_referral(r), 'bonus': f(bonus.get(r.user_id, ZERO))} for r in recent
    ]

    ledger = AffiliateCommissionLedger.objects.filter(
        affiliate_id=affiliate.id).order_by('-period_start', '-id')[:100]
    source_names = dict(
        Affiliate.objects.filter(
            id__in={e.source_affiliate_id for e in ledger if e.source_affiliate_id}
        ).values_list('id', 'name')
    )
    detail['commission_ledger'] = [
        serialize_ledger_entry(e, source_names) for e in ledger
    ]

    payouts = AffiliatePayout.objects.filter(
        affiliate_id=affiliate.id).order_by('-created_at')[:50]
    detail['payout_history'] = [serialize_payout(p) for p in payouts]

    activity_rows = file_log_store.records(
        file_log_store.AFFILIATE_AUDIT,
        predicate=lambda row: row.get('affiliate_id') == affiliate.id,
        newest_first=True,
    )[:100]
    detail['activity_log'] = [
        {
            'id': row.get('id'), 'actor_type': row.get('actor_type'),
            'actor_label': row.get('actor_label'), 'action': row.get('action'),
            'target': row.get('target'), 'ip': row.get('ip_address'),
            'created_at': row.get('created_at'),
        }
        for row in activity_rows
    ]
    return detail


def _count_by_day(queryset, column: str) -> dict:
    return dict(
        queryset.order_by().annotate(day=TruncDate(column))
        .values_list('day').annotate(n=Count('id'))
    )


def affiliate_performance(affiliate_id: int, *, date_from=None, date_to=None, days=30) -> dict:
    """One affiliate's results over a date range, with clicks and registrations
    per day.

    Days are IST days (settings.TIME_ZONE), the same as the affiliate portal's charts, so the
    two agree. A range longer than MAX_PERFORMANCE_DAYS keeps its most recent days.
    """
    if not Affiliate.objects.filter(id=affiliate_id).exists():
        raise ValueError('Affiliate not found')

    days = max(1, min(days, MAX_PERFORMANCE_DAYS))
    start, end = _range_bounds(date_from, date_to, default_days=days)
    start = max(start, end - timedelta(days=MAX_PERFORMANCE_DAYS - 1))
    begin, finish = _dt_range(start, end)

    referrals = AffiliateReferral.objects.filter(affiliate_id=affiliate_id)
    day_clicks = _count_by_day(
        AffiliateClick.objects.filter(
            affiliate_id=affiliate_id, created_at__gte=begin, created_at__lt=finish
        ),
        'created_at',
    )
    day_signups = _count_by_day(
        referrals.filter(attributed_at__gte=begin, attributed_at__lt=finish), 'attributed_at'
    )
    clicks = sum(day_clicks.values())
    ftds = referrals.filter(first_deposit_at__gte=begin, first_deposit_at__lt=finish).count()

    user_ids = list(referrals.values_list('user_id', flat=True))
    txns = txn_aggregates(user_ids, begin, finish)
    bonus = adjustment_credit_aggregates(user_ids, begin, finish)
    commission = AffiliateCommissionLedger.objects.filter(
        affiliate_id=affiliate_id, period_start__gte=start, period_start__lte=end,
    ).exclude(status=AffiliateCommissionLedger.Status.CLAWED_BACK).aggregate(
        total=Sum('amount')
    )['total']

    return {
        'from': start.isoformat(),
        'to': end.isoformat(),
        'totals': {
            'clicks': clicks,
            'signups': sum(day_signups.values()),
            'ftds': ftds,
            'conversion_rate': round((ftds / clicks) * 100, 1) if clicks else 0.0,
            'deposits': f(sum((t['deposits'] for t in txns.values()), ZERO)),
            'bonus': f(sum(bonus.values(), ZERO)),
            'withdrawals': f(sum((t['withdrawals'] for t in txns.values()), ZERO)),
            'commission': f(commission or 0),
        },
        'daily': [
            {
                'date': d.isoformat(),
                'clicks': day_clicks.get(d, 0),
                'signups': day_signups.get(d, 0),
            }
            for d in (end - timedelta(days=i) for i in range((end - start).days + 1))
        ],
    }


def _settlement_fields(affiliate_id: int, settings: dict) -> dict:
    """Settlement cycle for the Commission tab (stored in affiliate_extras)."""
    from core import affiliate_plus as plus

    cycle = plus.settlement_cycle_for(affiliate_id)
    days = plus.settlement_days_for(affiliate_id)
    return {
        'settlement_cycle': cycle,
        'settlement_days': days,
        'settlement_options': [
            {'value': key, 'label': (label if key != 'default'
                                     else f"Programme default ({plus.settlement_info('default', settings)['label']})")}
            for key, label in plus.SETTLEMENT_LABELS.items()
        ],
        'settlement_next_at': plus.settlement_info(cycle, settings, days)['next_at'],
    }


def commission_eligibility(affiliate: Affiliate, settings: dict) -> dict:
    """Why this affiliate's commission is or isn't withdrawable yet.

    Mirrors the gates the engine applies, in order: player qualification
    (``run_for_day``), the settlement hold and fraud gate (``auto_approve``),
    then the payout threshold and method (``request_payout``). Read-only.
    """
    from core import affiliate_plus as plus
    from core.affiliate_services import (min_deposit_for, min_redeposits_for,
                                         payout_threshold_for,
                                         qualification_deadline,
                                         qualification_required)

    L = AffiliateCommissionLedger
    today = timezone.localtime(timezone.now()).date()
    now = timezone.now()
    hold = int(settings.get('auto_approve_days') or 0)
    cycle = plus.settlement_cycle_for(affiliate.id)
    next_at = plus.settlement_info(cycle, settings, plus.settlement_days_for(affiliate.id))['next_at']

    # --- Players -----------------------------------------------------------
    gated = qualification_required(affiliate, settings)
    min_dep = min_deposit_for(affiliate, settings)
    limit = min_redeposits_for(affiliate, settings)
    referrals = list(AffiliateReferral.objects.filter(affiliate_id=affiliate.id))
    qualified = [r for r in referrals if not gated or r.qualified_at]
    # A player can no longer qualify once their window has closed, or once
    # they have used up the deposit limit without reaching the amount.
    in_progress, expired = [], 0
    for r in referrals:
        if r in qualified:
            continue
        deadline = qualification_deadline(r, affiliate, settings)
        used_up = limit > 0 and int(r.deposit_count or 0) >= limit
        if used_up or (deadline and deadline < now):
            expired += 1
            continue
        in_progress.append((r, deadline))
    in_progress.sort(key=lambda x: (-(money(x[0].lifetime_deposits)), x[0].id))
    shown = in_progress[:10]
    _attach_player_identity([r for r, _ in shown])
    progress = [{
        'player_ref': (getattr(r, '_full_name', '') or getattr(r, '_username', '')
                       or f'P-{r.user_id:05d}'),
        'deposits': f(r.lifetime_deposits),
        'deposits_needed': f(max(min_dep - money(r.lifetime_deposits), ZERO)),
        'deposit_count': int(r.deposit_count or 0),
        'deposits_left': max(limit - int(r.deposit_count or 0), 0) if limit else None,
        'deadline': _iso(d) if d else None,
        'days_left': max((d - now).days, 0) if d else None,
        'hours_left': max(int((d - now).total_seconds() // 3600), 0) if d else None,
    } for r, d in shown]

    # --- Ledger ------------------------------------------------------------
    flagged_refs = set(AffiliateFraudFlag.objects.filter(
        affiliate_id=affiliate.id, status=AffiliateFraudFlag.Status.OPEN,
        referral_id__isnull=False).values_list('referral_id', flat=True))
    affiliate_flagged = AffiliateFraudFlag.objects.filter(
        affiliate_id=affiliate.id, status=AffiliateFraudFlag.Status.OPEN,
        risk_level__in=[AffiliateFraudFlag.RiskLevel.HIGH,
                        AffiliateFraudFlag.RiskLevel.CRITICAL]).exists()

    waiting, overdue, blocked = ZERO, ZERO, ZERO
    schedule = {}
    for e in L.objects.filter(affiliate_id=affiliate.id, status=L.Status.PENDING):
        amount = money(e.amount)
        if affiliate_flagged or (e.referral_id and e.referral_id in flagged_refs):
            blocked += amount
            continue
        if cycle == 'default':
            release = e.period_end + timedelta(days=hold) if hold > 0 else None
        elif cycle == 'manual' or not next_at:
            release = None
        else:
            release = next_at  # next settlement run (ISO string)
        if release is None:
            schedule.setdefault('manual', ZERO)
            schedule['manual'] += amount
            waiting += amount
            continue
        release_iso = release if isinstance(release, str) else release.isoformat()
        if release_iso <= today.isoformat():
            overdue += amount  # due now; approved at the next daily run
        else:
            waiting += amount
            schedule[release_iso] = schedule.get(release_iso, ZERO) + amount

    available = money(L.objects.filter(
        affiliate_id=affiliate.id, status=L.Status.APPROVED, payout_id__isnull=True,
    ).aggregate(t=Sum('amount'))['t'] or 0)
    paid = money(L.objects.filter(affiliate_id=affiliate.id, status=L.Status.PAID)
                 .aggregate(t=Sum('amount'))['t'] or 0)
    earned = waiting + overdue + blocked + available + paid
    threshold = payout_threshold_for(affiliate, settings)
    has_method = AffiliatePayoutMethod.objects.filter(affiliate_id=affiliate.id).exists()
    open_payout = AffiliatePayout.objects.filter(
        affiliate_id=affiliate.id,
        status__in=[AffiliatePayout.Status.REQUESTED, AffiliatePayout.Status.APPROVED],
    ).exists()
    active = affiliate.status == Affiliate.Status.APPROVED and affiliate.is_active

    def qual_text():
        if not gated:
            return 'No qualification rule — every player counts.'
        return (f'{len(qualified)} of {len(referrals)} players qualified'
                f' · {len(in_progress)} in progress · {expired} can no longer qualify')

    checks = [
        {'key': 'active', 'label': 'Account approved and active', 'ok': active,
         'detail': 'Commission only runs for approved, active affiliates.'
                   if not active else 'Commission runs daily for this affiliate.'},
        {'key': 'players', 'label': 'Players qualified', 'ok': len(qualified) > 0,
         'detail': qual_text()},
        {'key': 'earned', 'label': 'Commission earned', 'ok': earned > 0,
         'detail': f'{inr(earned)} earned in total.' if earned > 0
                   else 'No commission has been calculated yet.'},
        {'key': 'fraud', 'label': 'No open fraud flags', 'ok': blocked == 0 and not affiliate_flagged,
         'detail': (
             f'Open high-risk flag on this affiliate — all pending commission'
             f'{f" ({inr(blocked)})" if blocked else ""} is held until it is cleared in Fraud/Audit.'
             if affiliate_flagged else
             f'{inr(blocked)} held until the player flags are cleared in Fraud/Audit.'
             if blocked > 0 else 'Nothing is held for review.')},
        {'key': 'hold', 'label': 'Settlement period passed', 'ok': available + paid > 0 or overdue > 0,
         'detail': (
             'Nothing to settle yet.' if earned == 0 else
             ' '.join(filter(None, [
                 f'{inr(available + paid)} has cleared.' if available + paid else '',
                 f'{inr(overdue)} is due and is approved at the next daily run.' if overdue else '',
                 f'{inr(waiting)} still inside the settlement period.' if waiting else '',
             ])))},
        {'key': 'threshold', 'label': f'Payout threshold reached ({inr(threshold)})',
         'ok': available >= threshold and available > 0,
         'detail': (f'{inr(available)} available — {inr(max(threshold - available, ZERO))} short.'
                    if available < threshold else f'{inr(available)} available to withdraw.')},
        {'key': 'method', 'label': 'Payout method registered', 'ok': has_method,
         'detail': 'The affiliate must add a payout method.' if not has_method
                   else ('A payout is already in progress.' if open_payout else 'Ready.')},
    ]

    if not active:
        verdict, headline = 'blocked', 'Not eligible — account is not active'
    elif available >= threshold and available > 0 and has_method:
        verdict, headline = 'eligible', f'Eligible — {inr(available)} can be withdrawn now'
    elif earned == 0:
        verdict, headline = 'not_yet', ('Not eligible yet — no player has qualified'
                                        if gated and not qualified
                                        else 'Not eligible yet — no commission earned')
    else:
        verdict = 'pending'
        headline = f'Not eligible yet — {inr(waiting + overdue + blocked)} pending'

    return {
        'verdict': verdict,
        'headline': headline,
        'checks': checks,
        'amounts': {
            'earned': f(earned), 'waiting': f(waiting), 'due_now': f(overdue),
            'blocked': f(blocked), 'available': f(available), 'paid': f(paid),
            'threshold': f(threshold),
            'short_of_threshold': f(max(threshold - available, ZERO)),
        },
        'release_schedule': [
            {'date': None if k == 'manual' else k, 'amount': f(v)}
            for k, v in sorted(schedule.items(), key=lambda kv: (kv[0] == 'manual', kv[0]))
        ][:8],
        'players': {
            'total': len(referrals), 'qualified': len(qualified),
            'in_progress': len(in_progress), 'expired': expired, 'gated': gated,
            'deposit_limit': limit, 'progress': progress,
        },
    }


def _would_create_cycle(affiliate_id: int, new_parent_id: int) -> bool:
    """Walk up from the proposed parent looking for this affiliate.

    ``parent_affiliate_id`` has no foreign key and no cycle constraint, so this
    check is the only thing standing between a mis-click and a commission run
    that walks a loop forever.
    """
    seen = set()
    current = new_parent_id
    while current and current not in seen:
        if current == affiliate_id:
            return True
        seen.add(current)
        current = Affiliate.objects.filter(id=current).values_list(
            'parent_id', flat=True).first()
    return False


def update_affiliate(affiliate_id: int, admin_id: int, payload: dict) -> dict:
    """Change an affiliate's commercial terms."""
    affiliate = Affiliate.objects.filter(id=affiliate_id).first()
    if not affiliate:
        raise ValueError('Affiliate not found')

    before = {
        'commission_type': affiliate.commission_type,
        'commission_rate': f(affiliate.commission_rate),
        'cpa_amount': f(affiliate.cpa_amount),
        'override_rate': f(affiliate.override_rate),
        'parent_affiliate_id': affiliate.parent_id,
        'tier_label': affiliate.tier_label,
        'min_deposit': f(affiliate.min_deposit),
        'min_redeposits': affiliate.min_redeposits,
        'qualification_period_days': affiliate.qualification_period_days,
    }

    if payload.get('commissionType'):
        if payload['commissionType'] not in dict(Affiliate.CommissionType.choices):
            raise ValueError('Choose a valid commission type.')
        affiliate.commission_type = payload['commissionType']
    if payload.get('commissionRate') is not None:
        rate = money(payload['commissionRate'])
        if rate < ZERO or rate > 100:
            raise ValueError('Commission rate must be between 0 and 100.')
        affiliate.commission_rate = rate
    if payload.get('cpaAmount') is not None:
        affiliate.cpa_amount = money(payload['cpaAmount'])
    if payload.get('overrideRate') is not None:
        rate = money(payload['overrideRate'])
        if rate < ZERO or rate > 100:
            raise ValueError('Override rate must be between 0 and 100.')
        affiliate.override_rate = rate
    if payload.get('hybridCpaDays') is not None:
        affiliate.hybrid_cpa_days = int(payload['hybridCpaDays'] or 0)
    if payload.get('tierLabel'):
        affiliate.tier_label = str(payload['tierLabel'])[:20]
    if payload.get('payoutThreshold') is not None:
        affiliate.payout_threshold = money(payload['payoutThreshold'])
    _apply_qualification_terms(affiliate, payload)

    # Saved first: it lives in affiliate_extras, and if that table is missing
    # the whole update is refused before any term changes.
    settlement_before = None
    if payload.get('settlementCycle'):
        from core import affiliate_plus as plus

        cycle = payload['settlementCycle']
        if cycle not in plus.SETTLEMENT_LABELS:
            raise ValueError('Choose a valid settlement cycle.')
        days = []
        if cycle == 'custom':
            days = plus.parse_settlement_days(payload.get('settlementDays'))
            if not days:
                raise ValueError('Pick at least one settlement date for a custom cycle.')
            if len(days) > plus.MAX_CUSTOM_DAYS:
                raise ValueError(f'Pick at most {plus.MAX_CUSTOM_DAYS} settlement dates.')
        settlement_before = plus.settlement_cycle_for(affiliate.id)
        days_before = plus.settlement_days_for(affiliate.id)
        if cycle != settlement_before or days != days_before:
            plus.save_extra(affiliate.id, settlement_cycle=cycle,
                            settlement_days=','.join(str(d) for d in days) or None)
            before['settlement_cycle'] = settlement_before
            before['settlement_days'] = days_before
            notify(affiliate.id, 'deal', 'Settlement cycle updated',
                   plus.settlement_info(cycle, days=days)['description'])

    if 'parentAffiliateId' in payload:
        new_parent_id = payload['parentAffiliateId'] or None
        if new_parent_id:
            new_parent_id = int(new_parent_id)
            if new_parent_id == affiliate.id:
                raise ValueError('An affiliate cannot be their own parent.')
            parent = Affiliate.objects.filter(id=new_parent_id).first()
            if not parent:
                raise ValueError('Parent affiliate not found.')
            if _would_create_cycle(affiliate.id, new_parent_id):
                raise ValueError(
                    'That would create a loop in the network — the chosen parent '
                    'already sits below this affiliate.'
                )
            affiliate.parent_id = new_parent_id
            affiliate.commission_tier = parent.commission_tier + 1
        else:
            affiliate.parent_id = None
            affiliate.commission_tier = 1

    affiliate.save()
    _staff_audit(affiliate.id, admin_id, 'affiliate.updated',
                 target=f'affiliate:{affiliate.code}', before=before, after=payload)
    return get_affiliate_detail(affiliate.id)


def set_affiliate_status(affiliate_id: int, admin_id: int, status: str) -> dict:
    affiliate = Affiliate.objects.filter(id=affiliate_id).first()
    if not affiliate:
        raise ValueError('Affiliate not found')
    if status not in dict(Affiliate.Status.choices):
        raise ValueError('Choose a valid status.')

    before = {'status': affiliate.status, 'is_active': affiliate.is_active}
    affiliate.status = status
    affiliate.is_active = status == Affiliate.Status.APPROVED
    affiliate.save(update_fields=['status', 'is_active', 'updated_at'])

    _staff_audit(affiliate.id, admin_id, f'affiliate.{status}',
                 target=f'affiliate:{affiliate.code}', before=before,
                 after={'status': status})
    if status == Affiliate.Status.SUSPENDED:
        notify(affiliate.id, 'account', 'Account suspended',
               'Your affiliate account has been suspended. Contact support for details.')
    elif status == Affiliate.Status.APPROVED:
        notify(affiliate.id, 'account', 'Account reactivated',
               'Your affiliate account is active again.')
    return {'id': affiliate.id, 'status': affiliate.status}


def reset_password(affiliate_id: int, admin_id: int, password: str) -> dict:
    """Set a new password for an affiliate from the staff console.

    Same length rule as the portal's own change-password path so an admin
    cannot create a password the affiliate could never have chosen themselves.
    """
    affiliate = Affiliate.objects.filter(id=affiliate_id).first()
    if not affiliate:
        raise ValueError('Affiliate not found')
    if not password or len(password) < 8:
        raise ValueError('Password must be at least 8 characters')

    affiliate.password_hash = hash_password(password)
    affiliate.save(update_fields=['password_hash', 'updated_at'])

    _staff_audit(affiliate.id, admin_id, 'affiliate.password_reset',
                 target=f'affiliate:{affiliate.code}')
    notify(affiliate.id, 'account', 'Password updated',
           'Your affiliate password was reset by support. Use the new password to sign in.')
    return {'id': affiliate.id, 'ok': True}


def delete_affiliate(affiliate_id: int, admin_id: int) -> dict:
    """Remove an affiliate.

    Refuses while money is outstanding. Deleting cascades the ledger away, and
    an affiliate owed commission must be paid or have it explicitly written off
    before their record can disappear.
    """
    affiliate = Affiliate.objects.filter(id=affiliate_id).first()
    if not affiliate:
        raise ValueError('Affiliate not found')

    outstanding = AffiliateCommissionLedger.objects.filter(
        affiliate_id=affiliate.id,
        status__in=[AffiliateCommissionLedger.Status.PENDING,
                    AffiliateCommissionLedger.Status.APPROVED],
    ).aggregate(total=Sum('amount'))['total'] or ZERO
    if outstanding > ZERO:
        raise ValueError(
            f'This affiliate still has {inr(outstanding)} of unpaid commission. '
            'Pay it out or claw it back before deleting.'
        )
    if Affiliate.objects.filter(parent_id=affiliate.id).exists():
        raise ValueError('Reassign this affiliate\'s sub-affiliates first.')

    code = affiliate.code
    _staff_audit(None, admin_id, 'affiliate.deleted', target=f'affiliate:{code}',
                 before={'id': affiliate.id, 'code': code, 'name': affiliate.name})
    affiliate.delete()
    return {'deleted': True, 'code': code}


def review_kyc_document(affiliate_id: int, doc_id: int, admin_id: int, *, status,
                        reason=None) -> dict:
    doc = AffiliateKycDocument.objects.filter(
        id=doc_id, affiliate_id=affiliate_id
    ).first()
    if not doc:
        raise ValueError('Document not found')
    if status not in dict(AffiliateKycDocument.Status.choices):
        raise ValueError('Choose a valid review outcome.')
    if status == AffiliateKycDocument.Status.REJECTED and not (reason or '').strip():
        raise ValueError('Give a reason when rejecting a document.')

    doc.status = status
    doc.rejection_reason = (reason or '').strip() or None
    doc.reviewed_by = admin_id
    doc.reviewed_at = timezone.now()
    doc.save(update_fields=['status', 'rejection_reason', 'reviewed_by', 'reviewed_at'])

    # The affiliate's KYC state is derived: verified only when nothing is
    # outstanding and nothing was refused.
    docs = AffiliateKycDocument.objects.filter(affiliate_id=affiliate_id)
    affiliate = Affiliate.objects.filter(id=affiliate_id).first()
    if docs.filter(status=AffiliateKycDocument.Status.REJECTED).exists():
        affiliate.kyc_status = Affiliate.KycStatus.REJECTED
    elif docs.filter(status=AffiliateKycDocument.Status.PENDING).exists():
        affiliate.kyc_status = Affiliate.KycStatus.PENDING
    elif docs.exists():
        affiliate.kyc_status = Affiliate.KycStatus.VERIFIED
    affiliate.save(update_fields=['kyc_status', 'updated_at'])

    _staff_audit(affiliate_id, admin_id, f'kyc.{status}', target=f'document:{doc_id}',
                 after={'status': status, 'reason': reason})
    notify(affiliate_id, 'account', f'KYC document {status}',
           reason or f'Your {doc.get_document_type_display()} was {status}.')
    return serialize_kyc_document(doc)



# The payout method fields staff need to send the money, in display order.
# Keys are the ones the portal's method form writes, with older spellings after.
_METHOD_FIELDS = {
    'bank': (
        ('Account holder', ('accountName', 'account_name')),
        ('Bank', ('bankName', 'bank_name')),
        ('Account number', ('accountNumber', 'account_number')),
        ('IFSC / SWIFT', ('ifsc', 'ifscCode', 'swift')),
    ),
    'upi': (('UPI ID', ('upiId', 'upi_id')),),
    'crypto': (
        ('Network', ('network',)),
        ('Wallet address', ('address', 'cryptoAddress')),
    ),
}


def _payout_account(method: AffiliatePayoutMethod | None) -> dict | None:
    """The full account a payout goes to, for the console only. The payout
    itself keeps just a masked snapshot, so this reads the method on file."""
    if method is None:
        return None
    details = method.details or {}
    fields = []
    for label, keys in _METHOD_FIELDS.get(method.method_type, ()):
        value = next((str(details[k]).strip() for k in keys if details.get(k)), '')
        if value:
            fields.append({'label': label, 'value': value})
    return {
        'method_type': method.method_type,
        'label': method.label or method.get_method_type_display(),
        'fields': fields,
    }


def list_payout_requests(*, status=None, limit=None, offset=0) -> dict:
    qs = AffiliatePayout.objects.select_related('affiliate')
    if status and status != 'all':
        qs = qs.filter(status=status)
    total = qs.count()
    rows = list(_window(qs.order_by('-requested_at', '-created_at'), offset, limit))
    entry_counts = dict(
        AffiliateCommissionLedger.objects.filter(payout_id__in=[p.id for p in rows])
        .values('payout_id').annotate(n=Count('id')).values_list('payout_id', 'n')
    ) if rows else {}
    methods = {
        m.id: m for m in AffiliatePayoutMethod.objects.filter(
            id__in={p.method_id for p in rows if p.method_id})
    } if rows else {}

    records = []
    for payout in rows:
        row = serialize_payout(payout, entry_counts.get(payout.id, 0))
        method = methods.get(payout.method_id)
        row.update({
            # None when the affiliate has since deleted the method.
            'account': _payout_account(
                method if method and method.affiliate_id == payout.affiliate_id else None),
            'affiliate_id': payout.affiliate_id,
            'affiliate_name': payout.affiliate.name,
            'affiliate_code': payout.affiliate.code,
            'tier_label': payout.affiliate.tier_label,
        })
        records.append(row)

    pending_total = AffiliatePayout.objects.filter(
        status=AffiliatePayout.Status.REQUESTED
    ).aggregate(total=Sum('amount'))['total'] or ZERO
    return {
        'records': records,
        'total': total,
        'limit': limit,
        'offset': offset,
        'summary': {
            'pending_count': AffiliatePayout.objects.filter(
                status=AffiliatePayout.Status.REQUESTED).count(),
            'pending_amount': f(pending_total),
            'paid_this_month': f(
                AffiliatePayout.objects.filter(
                    status=AffiliatePayout.Status.PAID,
                    processed_at__gte=timezone.localtime().replace(
                        day=1, hour=0, minute=0, second=0, microsecond=0),
                ).aggregate(total=Sum('amount'))['total'] or 0
            ),
        },
    }


def approve_payout(payout_id: int, admin_id: int) -> dict:
    """Sign off a payout. Money has not moved yet — that is the `pay` step."""
    with tenant_atomic():
        payout = AffiliatePayout.objects.select_for_update().filter(
            id=payout_id).first()
        if not payout:
            raise ValueError('Payout not found')
        if payout.status != AffiliatePayout.Status.REQUESTED:
            raise ValueError(f'This payout is already {payout.status}.')
        payout.status = AffiliatePayout.Status.APPROVED
        payout.processed_by = admin_id
        payout.save(update_fields=['status', 'processed_by', 'updated_at'])

    _staff_audit(payout.affiliate_id, admin_id, 'payout.approved',
                 target=f'payout:{payout.id}', after={'amount': f(payout.amount)})
    notify(payout.affiliate_id, 'payout', 'Payout approved',
           f'Your payout of {inr(payout.amount)} has been approved and is being sent.')
    return serialize_payout(payout)


def mark_payout_paid(payout_id: int, admin_id: int, reference: str) -> dict:
    """Record that the transfer actually happened.

    Flips the claimed ledger rows to `paid` in the same transaction, so the
    ledger can never say "paid" for a payout that is not, or the reverse.
    """
    reference = (reference or '').strip()
    if not reference:
        raise ValueError('Enter the bank or transfer reference.')

    with tenant_atomic():
        payout = AffiliatePayout.objects.select_for_update().filter(
            id=payout_id).first()
        if not payout:
            raise ValueError('Payout not found')
        if payout.status == AffiliatePayout.Status.PAID:
            raise ValueError('This payout is already marked paid.')
        if payout.status not in (AffiliatePayout.Status.REQUESTED,
                                 AffiliatePayout.Status.APPROVED):
            raise ValueError(f'This payout is {payout.status} and cannot be paid.')

        now = timezone.now()
        payout.status = AffiliatePayout.Status.PAID
        payout.reference = reference[:120]
        payout.processed_at = now
        payout.processed_by = admin_id
        payout.save(update_fields=['status', 'reference', 'processed_at',
                                   'processed_by', 'updated_at'])
        AffiliateCommissionLedger.objects.filter(payout_id=payout.id).update(
            status=AffiliateCommissionLedger.Status.PAID, paid_at=now
        )

    affiliate_commission.refresh_commission_caches()
    _staff_audit(payout.affiliate_id, admin_id, 'payout.paid',
                 target=f'payout:{payout.id}',
                 after={'amount': f(payout.amount), 'reference': reference})
    notify(payout.affiliate_id, 'payout', 'Payout sent',
           f'{inr(payout.amount)} has been sent. Reference: {reference}.')
    return serialize_payout(payout)


def reject_payout(payout_id: int, admin_id: int, reason: str) -> dict:
    """Turn down a payout and release its commission.

    Releasing the claim matters: without clearing ``payout_id`` the entries
    would stay attached to a dead payout and the affiliate could never withdraw
    that money again.
    """
    reason = (reason or '').strip()
    if not reason:
        raise ValueError('Give a reason — the affiliate is shown this.')

    with tenant_atomic():
        payout = AffiliatePayout.objects.select_for_update().filter(
            id=payout_id).first()
        if not payout:
            raise ValueError('Payout not found')
        if payout.status == AffiliatePayout.Status.PAID:
            raise ValueError('This payout has already been paid.')

        payout.status = AffiliatePayout.Status.REJECTED
        payout.rejection_reason = reason[:500]
        payout.processed_at = timezone.now()
        payout.processed_by = admin_id
        payout.save(update_fields=['status', 'rejection_reason', 'processed_at',
                                   'processed_by', 'updated_at'])
        AffiliateCommissionLedger.objects.filter(payout_id=payout.id).update(
            payout_id=None
        )

    _staff_audit(payout.affiliate_id, admin_id, 'payout.rejected',
                 target=f'payout:{payout.id}', after={'reason': reason})
    notify(payout.affiliate_id, 'payout', 'Payout rejected', reason)
    return serialize_payout(payout)


def bulk_payout_action(ids: list, admin_id: int, action: str, *, reference=None,
                       reason=None) -> dict:
    """Apply one action across several payouts.

    Each is handled independently: one failure reports itself and the rest still
    go through, rather than a single bad row voiding the whole batch.
    """
    if not ids:
        raise ValueError('Select at least one payout.')
    handlers = {
        'approve': lambda pid: approve_payout(pid, admin_id),
        'pay': lambda pid: mark_payout_paid(pid, admin_id, reference),
        'reject': lambda pid: reject_payout(pid, admin_id, reason),
    }
    if action not in handlers:
        raise ValueError('Choose approve, pay or reject.')

    succeeded, failed = [], []
    for payout_id in ids:
        try:
            handlers[action](int(payout_id))
            succeeded.append(int(payout_id))
        except (ValueError, TypeError) as exc:
            failed.append({'id': payout_id, 'error': str(exc)})
    return {'action': action, 'succeeded': succeeded, 'failed': failed,
            'succeeded_count': len(succeeded), 'failed_count': len(failed)}


# ---------------------------------------------------------------------------
# Ledger corrections
# ---------------------------------------------------------------------------

def approve_ledger_entry(entry_id: int, admin_id: int) -> dict:
    with tenant_atomic():
        entry = AffiliateCommissionLedger.objects.select_for_update().filter(
            id=entry_id).first()
        if not entry:
            raise ValueError('Ledger entry not found')
        if entry.status != AffiliateCommissionLedger.Status.PENDING:
            raise ValueError(f'This entry is already {entry.status}.')
        entry.status = AffiliateCommissionLedger.Status.APPROVED
        entry.approved_at = timezone.now()
        entry.save(update_fields=['status', 'approved_at', 'updated_at'])

    affiliate_commission.refresh_commission_caches()
    _staff_audit(entry.affiliate_id, admin_id, 'ledger.approved',
                 target=f'entry:{entry.id}', after={'amount': f(entry.amount)})
    return serialize_ledger_entry(entry)




def clawback_ledger_entry(entry_id: int, admin_id: int, reason: str) -> dict:
    """Reverse commission that should not have been earned.

    Writes a compensating negative entry rather than editing the original: the
    ledger is a record of what happened, and rewriting it would destroy the
    evidence of the mistake.
    """
    reason = (reason or '').strip()
    if not reason:
        raise ValueError('Give a reason for the clawback.')

    with tenant_atomic():
        entry = AffiliateCommissionLedger.objects.select_for_update().filter(
            id=entry_id).first()
        if not entry:
            raise ValueError('Ledger entry not found')
        if entry.status == AffiliateCommissionLedger.Status.CLAWED_BACK:
            raise ValueError('This entry has already been clawed back.')

        entry.status = AffiliateCommissionLedger.Status.CLAWED_BACK
        entry.notes = reason[:255]
        entry.save(update_fields=['status', 'notes', 'updated_at'])

        AffiliateCommissionLedger.objects.create(
            affiliate_id=entry.affiliate_id,
            referral_id=entry.referral_id,
            source_affiliate_id=entry.source_affiliate_id,
            entry_type=AffiliateCommissionLedger.EntryType.CLAWBACK,
            base_kind=AffiliateCommissionLedger.BaseKind.MANUAL,
            base_amount=entry.amount,
            rate=ZERO,
            amount=-entry.amount,
            currency=entry.currency,
            status=AffiliateCommissionLedger.Status.APPROVED,
            period_start=entry.period_start,
            period_end=entry.period_end,
            dedupe_key=f'clawback:{entry.id}',
            notes=reason[:255],
            approved_at=timezone.now(),
        )

    affiliate_commission.refresh_commission_caches()
    _staff_audit(entry.affiliate_id, admin_id, 'ledger.clawed_back',
                 target=f'entry:{entry.id}',
                 after={'amount': f(entry.amount), 'reason': reason})
    notify(entry.affiliate_id, 'commission', 'Commission reversed',
           f'{inr(entry.amount)} was reversed. Reason: {reason}')
    return serialize_ledger_entry(entry)


# ---------------------------------------------------------------------------
# Fraud, audit and settings
# ---------------------------------------------------------------------------

def list_fraud_flags(*, status=None, risk_level=None, limit=None, offset=0) -> dict:
    qs = AffiliateFraudFlag.objects.select_related('affiliate')
    if status and status != 'all':
        qs = qs.filter(status=status)
    if risk_level:
        qs = qs.filter(risk_level=risk_level)
    total = qs.count()
    return {
        'records': [
            {
                'id': row.id,
                'affiliate_id': row.affiliate_id,
                'affiliate_name': row.affiliate.name,
                'affiliate_code': row.affiliate.code,
                'referral_id': row.referral_id,
                'reason': row.reason,
                'rule_key': row.rule_key,
                'risk_level': row.risk_level,
                'status': row.status,
                'metadata': row.metadata or {},
                'created_at': _iso(row.created_at),
                'resolved_at': _iso(row.resolved_at),
            }
            for row in _window(qs.order_by('-created_at'), offset, limit)
        ],
        'total': total,
        'limit': limit,
        'offset': offset,
        'summary': {
            'open': AffiliateFraudFlag.objects.filter(
                status=AffiliateFraudFlag.Status.OPEN).count(),
            'critical': AffiliateFraudFlag.objects.filter(
                status=AffiliateFraudFlag.Status.OPEN,
                risk_level=AffiliateFraudFlag.RiskLevel.CRITICAL).count(),
        },
    }


def resolve_fraud_flag(flag_id: int, admin_id: int, *, status, note=None) -> dict:
    flag = AffiliateFraudFlag.objects.filter(id=flag_id).first()
    if not flag:
        raise ValueError('Flag not found')
    if status not in (AffiliateFraudFlag.Status.DISMISSED,
                      AffiliateFraudFlag.Status.ACTIONED):
        raise ValueError('Choose dismissed or actioned.')

    flag.status = status
    flag.resolved_by = admin_id
    flag.resolved_at = timezone.now()
    if note:
        metadata = dict(flag.metadata or {})
        metadata['resolution_note'] = note
        flag.metadata = metadata
    flag.save(update_fields=['status', 'resolved_by', 'resolved_at', 'metadata'])

    _staff_audit(flag.affiliate_id, admin_id, f'fraud.{status}',
                 target=f'flag:{flag.id}', after={'note': note})
    return {'id': flag.id, 'status': flag.status}


def list_audit_log(*, affiliate_id=None, date_from=None, date_to=None,
                   limit=None, offset=0) -> dict:
    if affiliate_id not in (None, ''):
        affiliate_id = int(affiliate_id)
    rows = file_log_store.records(
        file_log_store.AFFILIATE_AUDIT,
        predicate=lambda row: (
            (not affiliate_id or row.get('affiliate_id') == affiliate_id)
            and file_log_store.in_range(row, date_from, date_to)
        ),
        newest_first=True,
    )
    total = len(rows)
    selected = file_log_store.window(rows, offset, limit)
    names = dict(Affiliate.objects.filter(
        id__in={row.get('affiliate_id') for row in selected if row.get('affiliate_id')}
    ).values_list('id', 'name'))
    return {
        'records': [
            {
                'id': row.get('id'),
                'affiliate_id': row.get('affiliate_id'),
                'affiliate_name': names.get(row.get('affiliate_id')),
                'actor_type': row.get('actor_type'),
                'actor_id': row.get('actor_id'),
                'actor_label': row.get('actor_label'),
                'action': row.get('action'),
                'target': row.get('target'),
                'before_value': row.get('before_value'),
                'after_value': row.get('after_value'),
                'ip': row.get('ip_address'),
                'created_at': row.get('created_at'),
            }
            for row in selected
        ],
        'total': total,
        'limit': limit,
        'offset': offset,
    }


def get_settings() -> dict:
    return get_program_settings()


def update_settings(payload: dict, admin_id: int) -> dict:
    before = get_program_settings()
    updated = save_program_settings(payload or {})
    _staff_audit(None, admin_id, 'settings.updated', target='affiliate_program',
                 before=before, after=updated)
    return updated


# ---------------------------------------------------------------------------
# Commission runs
# ---------------------------------------------------------------------------

def trigger_commission_run(admin_id: int, *, date_from=None, date_to=None,
                           dry_run=False) -> dict:
    """The console's "Run now" button.

    Calls exactly the same entry point as the scheduled command, so a manual run
    and a nightly run can never diverge in behaviour.
    """
    from datetime import date as date_cls

    def parse(value, label):
        if not value:
            return None
        try:
            return date_cls.fromisoformat(str(value)[:10])
        except ValueError:
            raise ValueError(f'{label} must be a date in YYYY-MM-DD format.')

    result = affiliate_commission.run_commissions(
        period_start=parse(date_from, 'Start date'),
        period_end=parse(date_to, 'End date'),
        trigger_source='admin',
        triggered_by=admin_id,
        dry_run=bool(dry_run),
    )
    if not dry_run:
        _staff_audit(None, admin_id, 'commissions.run', target=f'run:{result["id"]}',
                     after=result)
    return result


def list_commission_runs(limit: int = 25, offset: int = 0) -> dict:
    qs = AffiliateCommissionRun.objects.order_by('-started_at')
    total = qs.count()
    return {
        'records': [
            {
                'id': row.id,
                'period_start': row.period_start.isoformat() if row.period_start else None,
                'period_end': row.period_end.isoformat() if row.period_end else None,
                'status': row.status,
                'trigger_source': row.trigger_source,
                'triggered_by': row.triggered_by,
                'triggered_by_label': _actor_label(row.triggered_by)
                if row.triggered_by else 'scheduler',
                'entries_written': row.entries_written,
                'entries_skipped': row.entries_skipped,
                'entries_approved': row.entries_approved,
                'total_amount': f(row.total_amount),
                'error': row.error,
                'started_at': _iso(row.started_at),
                'finished_at': _iso(row.finished_at),
            }
            for row in qs[offset:offset + limit]
        ],
        'total': total,
        'limit': limit,
        'offset': offset,
    }
