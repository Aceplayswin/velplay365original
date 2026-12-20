"""Affiliate managers: logins that look after a set of affiliates.

Two audiences, one section each below: the staff console (create logins, assign
affiliates) and the manager panel (read what was assigned).

Two rules keep a manager inside their assignment, and new panel code must follow
both:

* Every panel read starts from :func:`_assigned`. An affiliate that is not
  assigned answers exactly like one that does not exist, so the id space cannot
  be probed.
* Panel payloads are allow-lists (:func:`_pick`) over the console's serializers.
  A field added to a console serializer later stays out of the panel until it is
  added here on purpose. API keys, KYC files, payout account details, staff notes
  and the audit trail stay out for that reason.
"""

from __future__ import annotations

import base64
import logging
import re
import uuid
from datetime import timedelta
from decimal import Decimal, InvalidOperation

from django.core import signing
from django.db import IntegrityError
from django.db.models import Count, Q, Sum
from django.utils import timezone
from django.utils.crypto import constant_time_compare, salted_hmac

from core import affiliate_admin_services as admin_svc
from core.affiliate_manager_auth import ROLE
from core.affiliate_manager_models import (AffiliateManager,
                                           AffiliateManagerAssignment)
from core.affiliate_models import (Affiliate, AffiliateAuditLog, AffiliateClick,
                                   AffiliateCommissionLedger, AffiliatePayout,
                                   AffiliateReferral)
from core.affiliate_plus import (adjustment_credit_aggregates, round_aggregates,
                                 txn_aggregates)
from core.affiliate_services import (ZERO, _attach_player_identity, _dt_range, _iso,
                                     _range_bounds, affiliate_portal_url, audit, f,
                                     money, serialize_ledger_entry, serialize_payout,
                                     serialize_referral)
from core.auth_jwt import sign_token
from core.login_protection import verify_password
from core.models import Transaction
from core.services import _check_password, hash_password
from tenants.state import get_current_tenant_id, tenant_atomic

logger = logging.getLogger('affiliate')

LOGIN_ID_RE = re.compile(r'^[a-z0-9][a-z0-9._@+-]{2,99}$')
EMAIL_RE = re.compile(r'^[^\s@]+@[^\s@]+\.[^\s@]+$')
MIN_PASSWORD_LENGTH = 8
INVITE_CODE_RE = re.compile(r'^MGR-(\d{1,18})-[A-Z2-7]{8}$')

# Applicants are not partners yet. Same set the console's affiliate list hides.
_NOT_PARTNERS = (
    Affiliate.Status.PENDING,
    Affiliate.Status.REJECTED,
    Affiliate.Status.INFO_REQUESTED,
)

# What a manager may read. See the module docstring before adding to these.
_LIST_FIELDS = (
    'id', 'code', 'name', 'company', 'email', 'status', 'tier_label',
    'commission_type', 'commission_rate', 'cpa_amount', 'clicks', 'signups',
    'ftds', 'conversion_rate', 'active_players', 'total_deposits', 'total_bonus',
    'total_withdrawals', 'total_stake', 'total_win_loss', 'total_earnings',
    'pending_earnings', 'joined_at', 'last_active',
)
_DETAIL_FIELDS = (
    'id', 'code', 'name', 'company_name', 'email', 'phone', 'status', 'tier_label',
    'commission_tier', 'commission_type', 'commission_rate', 'cpa_amount',
    'override_rate', 'kyc_status', 'onboarding_complete', 'currency',
    'payout_threshold', 'min_deposit', 'min_redeposits',
    'qualification_period_days', 'settlement_cycle', 'joined_at', 'last_login_at',
    'stats',
)
_REFERRAL_FIELDS = (
    'id', 'player_ref', 'username', 'signed_up_at', 'ftd_at', 'ftd_amount',
    'deposit_count', 'lifetime_deposits', 'lifetime_ngr', 'lifetime_commission',
    'status', 'country_code', 'last_active_at',
)
_LEDGER_FIELDS = (
    'id', 'entry_type', 'base_label', 'rate', 'amount', 'currency', 'status',
    'period_start', 'period_end', 'created_at',
)
_PAYOUT_FIELDS = (
    'id', 'amount', 'currency', 'status', 'method_label', 'rejection_reason',
    'requested_at', 'processed_at',
)
_PERFORMANCE_TOTAL_FIELDS = (
    'clicks', 'signups', 'ftds', 'conversion_rate', 'deposits', 'bonus', 'withdrawals',
    'commission',
)
_PERFORMANCE_DAY_FIELDS = ('date', 'clicks', 'signups')


def _partner_assignments(manager: AffiliateManager):
    """Assignments that count. An applicant from an invite link holds a row
    before approval, and must not be counted, shown or dropped by the picker."""
    return manager.assignments.filter(
        affiliate_id__in=Affiliate.objects.exclude(status__in=_NOT_PARTNERS).values('id')
    )


def _pick(row: dict, fields: tuple) -> dict:
    return {key: row.get(key) for key in fields}


def _normalize_login(value) -> str:
    return str(value or '').strip().lower()


def _check_new_password(password, label: str = 'Password') -> str:
    if not isinstance(password, str) or len(password) < MIN_PASSWORD_LENGTH:
        raise ValueError(f'{label} must be at least {MIN_PASSWORD_LENGTH} characters')
    return password


def _serialize_manager(manager: AffiliateManager, assigned_count: int = 0) -> dict:
    return {
        'id': manager.id,
        'login_id': manager.login_id,
        'name': manager.name,
        'email': manager.email,
        'phone': manager.phone,
        'status': manager.status,
        'commission_model': manager.commission_model,
        'commission_rate': f(manager.commission_rate),
        'assigned_count': assigned_count,
        'last_login_at': _iso(manager.last_login_at),
        'created_at': _iso(manager.created_at),
    }


# ---------------------------------------------------------------------------
# Staff console: logins
# ---------------------------------------------------------------------------

def _get_manager(manager_id: int) -> AffiliateManager:
    manager = AffiliateManager.objects.filter(id=manager_id).first()
    if not manager:
        raise ValueError('Affiliate manager not found')
    return manager


def _profile_fields(payload: dict, *, partial: bool) -> dict:
    """Validated name, email and phone. ``partial`` skips what was not sent."""
    fields = {}
    if not partial or 'name' in payload:
        name = str(payload.get('name') or '').strip()
        if not name:
            raise ValueError("Enter the manager's name")
        if len(name) > 100:
            raise ValueError('Name must be 100 characters or fewer')
        fields['name'] = name
    if 'email' in payload:
        email = str(payload.get('email') or '').strip().lower() or None
        if email and (len(email) > 255 or not EMAIL_RE.match(email)):
            raise ValueError('Enter a valid email address')
        fields['email'] = email
    if 'phone' in payload:
        phone = str(payload.get('phone') or '').strip() or None
        if phone and len(phone) > 20:
            raise ValueError('Phone must be 20 characters or fewer')
        fields['phone'] = phone
    return fields


def _commission_fields(payload: dict, *, partial: bool) -> dict:
    """Validate manager-only commission terms supplied by the admin API."""
    fields = {}
    model_key = 'commissionModel'
    rate_key = 'commissionRate'
    if not partial or model_key in payload:
        model = payload.get(model_key, AffiliateManager.CommissionModel.NONE)
        if model not in AffiliateManager.CommissionModel.values:
            raise ValueError('Choose a valid affiliate manager commission model')
        fields['commission_model'] = model
    if not partial or rate_key in payload:
        try:
            rate = Decimal(str(payload.get(rate_key, 0)))
        except (InvalidOperation, TypeError, ValueError):
            raise ValueError('Manager commission rate must be a number') from None
        if not rate.is_finite() or rate < 0 or rate > 100:
            raise ValueError('Manager commission rate must be between 0 and 100')
        fields['commission_rate'] = money(rate)

    model = fields.get('commission_model')
    if model == AffiliateManager.CommissionModel.NONE:
        fields['commission_rate'] = ZERO
    return fields


def _manager_commission(manager: AffiliateManager, affiliate_commission) -> dict:
    """Manager earnings derived from, but never merged into, affiliate earnings."""
    base = money(affiliate_commission or 0)
    rate = money(manager.commission_rate or 0)
    amount = ZERO
    if manager.commission_model == AffiliateManager.CommissionModel.AFFILIATE_COMMISSION_PERCENTAGE:
        amount = money(base * rate / 100)
    return {
        'model': manager.commission_model,
        'rate': f(rate),
        'base_affiliate_commission': f(base),
        'amount': f(amount),
    }


_TOTAL_COUNTS = ('clicks', 'signups', 'ftds')
# "bonus" is Bonus Money added to players' wallets by hand. See adjustment_credit_aggregates.
# "stake" is settled stakes and "win_loss" stakes minus winnings (positive when
# players lost), from the game rounds the commission engine reads.
_TOTAL_AMOUNTS = ('deposits', 'bonus', 'withdrawals', 'stake', 'win_loss', 'commission')


def _empty_totals() -> dict:
    return {key: 0 for key in _TOTAL_COUNTS} | {key: ZERO for key in _TOTAL_AMOUNTS}


def _affiliate_totals(ids, start=None, end=None) -> dict[int, dict]:
    """Each affiliate's results, keyed by affiliate id. Affiliates with no
    activity are left out.

    With ``start``/``end`` (dates, inclusive) only activity inside the range
    counts, by the same rules as ``affiliate_admin_services.affiliate_performance``:
    clicks by click time, signups by attribution, FTDs by first deposit,
    completed deposits and withdrawals by completion, bonus (Bonus Money
    added by hand) by when it was added, stake and win/loss by round time (as
    the engine counts them), commission by ledger period. Without
    them, everything to date.
    """
    ids = list(ids)
    if not ids:
        return {}
    begin, finish = _dt_range(start, end) if start else (None, None)

    def within(qs, column):
        if begin is None:
            return qs
        return qs.filter(**{f'{column}__gte': begin, f'{column}__lt': finish})

    def per_affiliate(qs, column):
        return within(qs, column).values('affiliate_id').annotate(n=Count('id'))

    referrals = AffiliateReferral.objects.filter(affiliate_id__in=ids)
    totals: dict[int, dict] = {}

    def add(affiliate_id, key, value):
        bucket = totals.setdefault(affiliate_id, _empty_totals())
        bucket[key] += value or 0

    for row in per_affiliate(AffiliateClick.objects.filter(affiliate_id__in=ids), 'created_at'):
        add(row['affiliate_id'], 'clicks', row['n'])
    for row in per_affiliate(referrals, 'attributed_at'):
        add(row['affiliate_id'], 'signups', row['n'])
    for row in per_affiliate(referrals.filter(first_deposit_at__isnull=False), 'first_deposit_at'):
        add(row['affiliate_id'], 'ftds', row['n'])

    player_owner = dict(referrals.values_list('user_id', 'affiliate_id'))
    for user_id, t in txn_aggregates(list(player_owner), begin, finish).items():
        add(player_owner[user_id], 'deposits', t['deposits'])
        add(player_owner[user_id], 'withdrawals', t['withdrawals'])
    for user_id, amount in adjustment_credit_aggregates(list(player_owner), begin, finish).items():
        add(player_owner[user_id], 'bonus', amount)
    for user_id, t in round_aggregates(list(player_owner), begin, finish).items():
        add(player_owner[user_id], 'stake', t['stake'])
        add(player_owner[user_id], 'win_loss', t['stake'] - t['win'])

    ledger = AffiliateCommissionLedger.objects.filter(affiliate_id__in=ids).exclude(
        status=AffiliateCommissionLedger.Status.CLAWED_BACK
    )
    if start:
        ledger = ledger.filter(period_start__gte=start, period_start__lte=end)
    for row in ledger.values('affiliate_id').annotate(total=Sum('amount')):
        add(row['affiliate_id'], 'commission', row['total'])

    return totals


def _manager_totals(start=None, end=None) -> dict[int, dict]:
    """Each manager's assigned partners added up, keyed by manager id."""
    owner = dict(
        AffiliateManagerAssignment.objects.filter(
            affiliate_id__in=Affiliate.objects.exclude(status__in=_NOT_PARTNERS).values('id')
        ).values_list('affiliate_id', 'manager_id')
    )
    totals: dict[int, dict] = {}
    for affiliate_id, row in _affiliate_totals(owner, start, end).items():
        bucket = totals.setdefault(owner[affiliate_id], _empty_totals())
        for key, value in row.items():
            bucket[key] += value
    return totals


def _requested_range(date_from, date_to):
    """Dates for ``YYYY-MM-DD`` strings, or (None, None) for everything to date.
    A missing end means today and a missing start means the end day."""
    if date_from or date_to:
        return _range_bounds(date_from, date_to, default_days=1)
    return None, None


def _use_range_figures(records: list[dict], start, end) -> None:
    """Swap the lifetime figures on ``list_affiliates`` rows for the range's."""
    in_range = _affiliate_totals([r['id'] for r in records], start, end)
    for r in records:
        t = _serialize_totals(in_range.get(r['id']))
        r.update({
            'clicks': t['clicks'],
            'signups': t['signups'],
            'total_players': t['signups'],
            'ftds': t['ftds'],
            'conversion_rate': (
                round((t['ftds'] / t['clicks']) * 100, 1) if t['clicks'] else 0.0
            ),
            'total_deposits': t['deposits'],
            'total_bonus': t['bonus'],
            'total_withdrawals': t['withdrawals'],
            'total_stake': t['stake'],
            'total_win_loss': t['win_loss'],
            'total_earnings': t['commission'],
            # A running balance, not something that happens on a date.
            'pending_earnings': None,
        })


def _serialize_totals(totals: dict | None) -> dict:
    totals = totals or _empty_totals()
    return {key: (f(value) if key in _TOTAL_AMOUNTS else value) for key, value in totals.items()}


def list_managers(date_from=None, date_to=None) -> dict:
    """``date_from``/``date_to`` (YYYY-MM-DD) limit the totals to that range."""
    start, end = _requested_range(date_from, date_to)

    managers = AffiliateManager.objects.annotate(
        assigned=Count('assignments', filter=Q(
            assignments__affiliate_id__in=Affiliate.objects.exclude(
                status__in=_NOT_PARTNERS
            ).values('id')
        ))
    ).order_by('-created_at', '-id')
    totals = _manager_totals(start, end)
    return {
        'range': {'from': start.isoformat(), 'to': end.isoformat()} if start else None,
        'records': [_manager_list_row(m, totals.get(m.id)) for m in managers],
        'unassigned_affiliates': (
            Affiliate.objects.exclude(status__in=_NOT_PARTNERS).exclude(
                id__in=AffiliateManagerAssignment.objects.values('affiliate_id')
            ).count()
        ),
    }


def _manager_list_row(manager, totals):
    serialized = _serialize_totals(totals)
    affiliate_commission = serialized.pop('commission')
    return {
        **_serialize_manager(manager, manager.assigned),
        'totals': {
            **serialized,
            'affiliate_commission': affiliate_commission,
            'manager_commission': _manager_commission(manager, affiliate_commission)['amount'],
        },
    }


def create_manager(payload: dict, admin_id: int) -> dict:
    login_id = _normalize_login(payload.get('loginId'))
    if not LOGIN_ID_RE.match(login_id):
        raise ValueError(
            'Login ID must be 3 to 100 characters, using letters, numbers and . _ @ + -'
        )
    password = _check_new_password(payload.get('password'))
    fields = _profile_fields(payload, partial=False)
    fields.update(_commission_fields(payload, partial=False))
    try:
        with tenant_atomic():
            manager = AffiliateManager.objects.create(
                login_id=login_id,
                password_hash=hash_password(password),
                created_by=admin_id,
                **fields,
            )
    except IntegrityError:
        raise ValueError('That login ID is already taken') from None

    admin_svc._staff_audit(None, admin_id, 'affiliate_manager.created',
                           target=f'manager:{manager.login_id}',
                           after={'id': manager.id, 'name': manager.name})
    return _serialize_manager(manager)


def get_manager(manager_id: int, date_from=None, date_to=None) -> dict:
    """The manager and their affiliates. With ``date_from``/``date_to`` each
    affiliate's figures, and the summary, cover only that range."""
    manager = _get_manager(manager_id)
    start, end = _requested_range(date_from, date_to)
    ids = list(_partner_assignments(manager).values_list('affiliate_id', flat=True))
    records = admin_svc.list_affiliates(scope_ids=ids)['records']

    if start:
        _use_range_figures(records, start, end)

    # The list's own `summary` covers the whole programme, so totals are made here.
    affiliate_commission = sum(r['total_earnings'] or 0 for r in records)
    return {
        **_serialize_manager(manager, len(ids)),
        'range': {'from': start.isoformat(), 'to': end.isoformat()} if start else None,
        'affiliate_ids': ids,
        'affiliates': records,
        'summary': {
            'active': sum(r['status'] == Affiliate.Status.APPROVED for r in records),
            'clicks': sum(r['clicks'] or 0 for r in records),
            'signups': sum(r['signups'] or 0 for r in records),
            'ftds': sum(r['ftds'] or 0 for r in records),
            'deposits': round(sum(r['total_deposits'] or 0 for r in records), 2),
            'bonus': round(sum(r['total_bonus'] or 0 for r in records), 2),
            'withdrawals': round(sum(r['total_withdrawals'] or 0 for r in records), 2),
            'stake': round(sum(r['total_stake'] or 0 for r in records), 2),
            'win_loss': round(sum(r['total_win_loss'] or 0 for r in records), 2),
            'affiliate_commission': round(affiliate_commission, 2),
            'manager_commission': _manager_commission(manager, affiliate_commission)['amount'],
            # Owed right now, whatever the range.
            'pending_earnings': f(
                Affiliate.objects.filter(id__in=ids).aggregate(t=Sum('pending_commission'))['t']
                or 0
            ),
        },
    }


def update_manager(manager_id: int, payload: dict, admin_id: int) -> dict:
    """Name, contact details and status. The login ID is the identity, so it is
    not editable: a new ID is a new account."""
    manager = _get_manager(manager_id)
    fields = _profile_fields(payload, partial=True)
    fields.update(_commission_fields(payload, partial=True))
    if 'status' in payload:
        if payload['status'] not in AffiliateManager.Status.values:
            raise ValueError('Choose a valid status')
        fields['status'] = payload['status']

    changed = {k: v for k, v in fields.items() if getattr(manager, k) != v}
    if changed:
        before = {k: getattr(manager, k) for k in changed}
        for key, value in changed.items():
            setattr(manager, key, value)
        update_fields = [*changed, 'updated_at']
        if changed.get('status') == AffiliateManager.Status.SUSPENDED:
            manager.active_session_id = None
            update_fields.append('active_session_id')
        manager.save(update_fields=update_fields)
        admin_svc._staff_audit(None, admin_id, 'affiliate_manager.updated',
                               target=f'manager:{manager.login_id}',
                               before=before, after=changed)
    return _serialize_manager(manager, _partner_assignments(manager).count())


def reset_manager_password(manager_id: int, password, admin_id: int) -> dict:
    """Set a new password and end the session the old one opened."""
    manager = _get_manager(manager_id)
    password = _check_new_password(password)
    manager.password_hash = hash_password(password)
    manager.active_session_id = None
    manager.save(update_fields=['password_hash', 'active_session_id', 'updated_at'])
    admin_svc._staff_audit(None, admin_id, 'affiliate_manager.password_reset',
                           target=f'manager:{manager.login_id}')
    return {'id': manager.id, 'ok': True}


def delete_manager(manager_id: int, admin_id: int) -> dict:
    """Remove the login. Their affiliates stay and simply become unassigned."""
    manager = _get_manager(manager_id)
    unassigned = _partner_assignments(manager).count()
    login_id = manager.login_id
    admin_svc._staff_audit(None, admin_id, 'affiliate_manager.deleted',
                           target=f'manager:{login_id}',
                           before={'id': manager.id, 'name': manager.name,
                                   'assigned_count': unassigned})
    manager.delete()
    return {'deleted': True, 'unassigned': unassigned}


# ---------------------------------------------------------------------------
# Staff console: assignment
# ---------------------------------------------------------------------------

def list_assignable() -> dict:
    """Every partner, with who holds them now, for the assignment picker."""
    holders = {
        row.affiliate_id: row.manager
        for row in AffiliateManagerAssignment.objects.select_related('manager')
    }
    records = []
    for affiliate in Affiliate.objects.exclude(status__in=_NOT_PARTNERS).order_by('name', 'id'):
        holder = holders.get(affiliate.id)
        records.append({
            'id': affiliate.id,
            'code': affiliate.code,
            'name': affiliate.name,
            'company': affiliate.company_name,
            'status': affiliate.status,
            'tier_label': affiliate.tier_label,
            'manager_id': holder.id if holder else None,
            'manager_name': holder.name if holder else None,
        })
    return {'records': records}


def _clean_ids(values) -> set[int]:
    if not isinstance(values, list):
        raise ValueError('affiliateIds must be a list')
    ids = set()
    for value in values:
        # bool is an int in Python, and `true` is not an id.
        if isinstance(value, bool) or not isinstance(value, int):
            raise ValueError('affiliateIds must be a list of ids')
        ids.add(value)
    return ids


def set_assignments(manager_id: int, affiliate_ids, admin_id: int) -> dict:
    """Make ``affiliate_ids`` exactly what this manager holds.

    An affiliate held by another manager moves here, because the picker shows
    who holds each one and offers the move. Anything this manager held that is
    not in the list becomes unassigned.
    """
    manager = _get_manager(manager_id)
    wanted = _clean_ids(affiliate_ids)

    known = set(
        Affiliate.objects.filter(id__in=wanted).exclude(status__in=_NOT_PARTNERS)
        .values_list('id', flat=True)
    )
    if wanted - known:
        raise ValueError(
            'Some of those affiliates no longer exist or are not approved partners. '
            'Reload and try again.'
        )

    now = timezone.now()
    rows = AffiliateManagerAssignment.objects
    try:
        with tenant_atomic():
            held = set(_partner_assignments(manager).values_list('affiliate_id', flat=True))
            removed = held - wanted
            moved = dict(
                rows.filter(affiliate_id__in=wanted).exclude(manager_id=manager.id)
                .values_list('affiliate_id', 'manager_id')
            )
            added = wanted - held - set(moved)

            rows.filter(manager_id=manager.id, affiliate_id__in=removed).delete()
            rows.filter(affiliate_id__in=moved).update(
                manager_id=manager.id, assigned_by=admin_id, assigned_at=now
            )
            rows.bulk_create([
                AffiliateManagerAssignment(
                    manager_id=manager.id, affiliate_id=affiliate_id,
                    assigned_by=admin_id, assigned_at=now,
                )
                for affiliate_id in added
            ])
    except IntegrityError:
        # Another admin assigned one of these in the same moment.
        raise ValueError('Those assignments just changed. Reload and try again.') from None

    _audit_assignment_changes(manager, admin_id, added=added, moved=moved, removed=removed)
    return {
        'assigned_count': len(wanted),
        'added': len(added),
        'moved': len(moved),
        'removed': len(removed),
    }


def _audit_assignment_changes(manager, admin_id, *, added, moved, removed) -> None:
    """One row per affiliate, so it shows in that affiliate's activity log.

    Written in one insert because the picker's "select all" can change hundreds.
    Never raises, for the same reason as ``affiliate_services.audit``.
    """
    label = admin_svc._actor_label(admin_id)[:80]
    target = f'manager:{manager.login_id}'
    staff = AffiliateAuditLog.ActorType.STAFF

    for affiliate_id in added:
        audit(affiliate_id, staff, 'affiliate.manager_assigned', actor_id=admin_id,
              actor_label=label, target=target)
    for affiliate_id, from_id in moved.items():
        audit(affiliate_id, staff, 'affiliate.manager_assigned', actor_id=admin_id,
              actor_label=label, target=target, before={'manager_id': from_id})
    for affiliate_id in removed:
        audit(affiliate_id, staff, 'affiliate.manager_unassigned', actor_id=admin_id,
              actor_label=label, target=target)


# ---------------------------------------------------------------------------
# Invite codes: an application using one is assigned to that manager
# ---------------------------------------------------------------------------

def invite_code(manager_id) -> str:
    # Derived rather than stored, so it needs no new column and never changes. The
    # tenant in the salt stops a code crossing products. Short enough to read out.
    digest = salted_hmac(
        f'affiliate-manager-invite:{get_current_tenant_id()}', str(manager_id),
        algorithm='sha256',
    ).digest()
    return f'MGR-{manager_id}-{base64.b32encode(digest).decode()[:8]}'


def invite_link(manager: AffiliateManager) -> dict:
    code = invite_code(manager.id)
    return {'code': code, 'url': f'{affiliate_portal_url()}/apply?ref={code}'}


def _manager_id_from_code(code) -> int | None:
    code = str(code or '').strip()
    # Links shared before codes existed carry a signed id: /apply?manager=<id>.<sig>
    try:
        return int(signing.Signer(
            salt=f'affiliate-manager-invite:{get_current_tenant_id()}', sep='.'
        ).unsign(code))
    except (signing.BadSignature, ValueError):
        pass
    code = code.upper()
    match = INVITE_CODE_RE.match(code)
    if match and constant_time_compare(code, invite_code(int(match.group(1)))):
        return int(match.group(1))
    return None


def manager_from_code(code) -> AffiliateManager | None:
    """The active manager a code belongs to, in any letter case. None otherwise,
    and a code that fails the check never reaches the database."""
    manager_id = _manager_id_from_code(code)
    if manager_id is None:
        return None
    return AffiliateManager.objects.filter(
        id=manager_id, status=AffiliateManager.Status.ACTIVE
    ).first()


def assign_from_invite(affiliate_id: int, manager: AffiliateManager, *, ip=None) -> bool:
    """Put a new application under the manager whose code it used.

    Never raises: the application is already saved and the applicant did nothing
    wrong. It stays out of the manager's panel until approved, because _assigned()
    hides applicants.
    """
    try:
        AffiliateManagerAssignment.objects.create(manager=manager, affiliate_id=affiliate_id)
    except Exception:
        logger.exception('apply: could not assign affiliate %s from invite', affiliate_id)
        return False
    audit(affiliate_id, AffiliateAuditLog.ActorType.AFFILIATE, 'affiliate.manager_assigned',
          actor_id=affiliate_id, target=f'manager:{manager.login_id}',
          after={'source': 'invite_code'}, ip=ip)
    return True


# ---------------------------------------------------------------------------
# Manager panel: session
# ---------------------------------------------------------------------------

def _start_session(manager: AffiliateManager, *extra_fields) -> str:
    """Open a new session, which ends any other. Returns its token."""
    session_id = uuid.uuid4().hex
    manager.active_session_id = session_id
    manager.save(update_fields=['active_session_id', 'updated_at', *extra_fields])
    return sign_token({'sub': manager.id, 'role': ROLE, 'sid': session_id},
                      tenant=get_current_tenant_id())


def login(login_id, password, *, ip=None, request=None) -> dict:
    manager = AffiliateManager.objects.filter(login_id=_normalize_login(login_id)).first()
    if not verify_password('affiliate_manager', login_id, manager, password, request):
        raise ValueError('Invalid login ID or password')
    # After the password check, so a wrong password and a suspended account look
    # the same to someone probing login IDs.
    if manager.status != AffiliateManager.Status.ACTIVE:
        raise ValueError('Your account has been suspended. Contact your administrator.')

    manager.last_login_at = timezone.now()
    token = _start_session(manager, 'last_login_at')
    audit(None, AffiliateAuditLog.ActorType.STAFF, 'affiliate_manager.login',
          actor_label=f'manager:{manager.login_id}'[:80], ip=ip)
    return {'token': token, 'role': ROLE, 'manager': serialize_self(manager)}


def serialize_self(manager: AffiliateManager) -> dict:
    return _serialize_manager(manager, _assigned(manager).count())


def change_own_password(manager: AffiliateManager, current, new) -> dict:
    """Also replaces the session, so a stolen token stops working. The caller's
    own session continues on the token returned here."""
    if not _check_password(str(current or ''), manager.password_hash):
        raise ValueError('Your current password is incorrect.')
    new = _check_new_password(new, 'New password')
    if current == new:
        raise ValueError('Choose a password different from your current one.')

    manager.password_hash = hash_password(new)
    token = _start_session(manager, 'password_hash')
    audit(None, AffiliateAuditLog.ActorType.STAFF, 'affiliate_manager.password_changed',
          actor_label=f'manager:{manager.login_id}'[:80])
    return {'changed': True, 'token': token}


# ---------------------------------------------------------------------------
# Manager panel: reads. Everything below starts from _assigned().
# ---------------------------------------------------------------------------

def _assigned(manager: AffiliateManager):
    """The affiliates this manager may see."""
    return Affiliate.objects.filter(
        id__in=AffiliateManagerAssignment.objects.filter(
            manager_id=manager.id
        ).values('affiliate_id')
    ).exclude(status__in=_NOT_PARTNERS)


def dashboard(manager: AffiliateManager, date_from=None, date_to=None) -> dict:
    """Lifetime figures, plus ``in_range`` totals when a date range is given."""
    affiliates = _assigned(manager)
    ids = list(affiliates.values_list('id', flat=True))
    start, end = _requested_range(date_from, date_to)
    in_range = None
    if start:
        summed = _empty_totals()
        for row in _affiliate_totals(ids, start, end).values():
            for key, value in row.items():
                summed[key] += value
        in_range = _serialize_totals(summed)
        in_range['conversion_rate'] = (
            round((summed['ftds'] / summed['clicks']) * 100, 1) if summed['clicks'] else 0.0
        )
        in_range_affiliate_commission = in_range.pop('commission')
        in_range['affiliate_commission'] = in_range_affiliate_commission
        in_range['manager_commission'] = _manager_commission(
            manager, in_range_affiliate_commission
        )['amount']
    referrals = AffiliateReferral.objects.filter(affiliate_id__in=ids)
    since = timezone.now() - timedelta(days=30)

    accounts = affiliates.aggregate(
        total=Count('id'),
        active=Count('id', filter=Q(status=Affiliate.Status.APPROVED)),
        suspended=Count('id', filter=Q(status=Affiliate.Status.SUSPENDED)),
        commission_total=Sum('total_commission'),
        commission_pending=Sum('pending_commission'),
        commission_approved=Sum('approved_commission'),
        commission_paid=Sum('paid_commission'),
    )
    players = referrals.aggregate(
        signups=Count('id'),
        active_players=Count('id', filter=Q(status=AffiliateReferral.Status.ACTIVE)),
        ftds=Count('id', filter=Q(first_deposit_at__isnull=False)),
        deposits=Sum('lifetime_deposits'),
        ngr=Sum('lifetime_ngr'),
        signups_30d=Count('id', filter=Q(attributed_at__gte=since)),
        ftds_30d=Count('id', filter=Q(first_deposit_at__gte=since)),
    )

    # Completed only, the same definition the affiliate portal reports.
    withdrawals = Transaction.objects.filter(
        user_id__in=referrals.values('user_id'),
        type=Transaction.TxType.WITHDRAWAL,
        status=Transaction.Status.COMPLETED,
    ).aggregate(
        total=Sum('amount'),
        last_30d=Sum('amount', filter=Q(updated_at__gte=since)),
    )
    bonus = adjustment_credit_aggregates(list(referrals.values_list('user_id', flat=True)))

    names = dict(affiliates.values_list('id', 'name'))
    recent = list(referrals.order_by('-attributed_at', '-id')[:8])
    _attach_player_identity(recent)

    return {
        'range': {'from': start.isoformat(), 'to': end.isoformat()} if start else None,
        'in_range': in_range,
        'affiliates': {
            'total': accounts['total'],
            'active': accounts['active'],
            'suspended': accounts['suspended'],
        },
        'players': {
            'clicks': AffiliateClick.objects.filter(affiliate_id__in=ids).count(),
            'signups': players['signups'],
            'active_players': players['active_players'],
            'ftds': players['ftds'],
            'signups_30d': players['signups_30d'],
            'ftds_30d': players['ftds_30d'],
            'total_deposits': f(players['deposits'] or 0),
            'total_bonus': f(sum(bonus.values(), ZERO)),
            'total_withdrawals': f(withdrawals['total'] or 0),
            'withdrawals_30d': f(withdrawals['last_30d'] or 0),
            'total_ngr': f(players['ngr'] or 0),
        },
        'affiliate_commission': {
            'total': f(accounts['commission_total'] or 0),
            'pending': f(accounts['commission_pending'] or 0),
            'approved': f(accounts['commission_approved'] or 0),
            'paid': f(accounts['commission_paid'] or 0),
        },
        'manager_commission': _manager_commission(
            manager, accounts['commission_total'] or 0
        ),
        'top_affiliates': [
            {
                'id': a.id,
                'code': a.code,
                'name': a.name,
                'status': a.status,
                'tier_label': a.tier_label,
                'total_earnings': f(a.total_commission),
                'pending_earnings': f(a.pending_commission),
            }
            for a in affiliates.order_by('-total_commission', 'name')[:5]
        ],
        'recent_signups': [
            {
                **_pick(serialize_referral(r), _REFERRAL_FIELDS),
                'affiliate_id': r.affiliate_id,
                'affiliate_name': names.get(r.affiliate_id),
            }
            for r in recent
        ],
    }


def affiliate_performance(manager: AffiliateManager, affiliate_id: int, *, date_from=None,
                          date_to=None, days=30) -> dict:
    """One assigned affiliate's results over a date range. See
    :func:`affiliate_admin_services.affiliate_performance`."""
    if not _assigned(manager).filter(id=affiliate_id).exists():
        raise ValueError('Affiliate not found')

    report = admin_svc.affiliate_performance(
        affiliate_id, date_from=date_from, date_to=date_to, days=days
    )
    return {
        'from': report['from'],
        'to': report['to'],
        'totals': _pick(report['totals'], _PERFORMANCE_TOTAL_FIELDS),
        'daily': [_pick(d, _PERFORMANCE_DAY_FIELDS) for d in report['daily']],
    }


ACTIVITY_KINDS = ('players', 'deposits', 'commission', 'payouts')
ACTIVITY_LIMIT = 200
_DEPOSIT_FIELDS = ('id', 'player_ref', 'amount', 'created_at', 'completed_at')


def affiliate_activity(manager: AffiliateManager, affiliate_id: int, kind: str, *,
                       date_from=None, date_to=None) -> dict:
    """One tab of an assigned affiliate's detail page, limited to a date range.

    players: signed up in the range. deposits: completed in the range.
    commission: ledger period starts in the range. payouts: requested in the range.
    No dates means everything. The newest ACTIVITY_LIMIT rows come back.
    """
    if not _assigned(manager).filter(id=affiliate_id).exists():
        raise ValueError('Affiliate not found')
    if kind not in ACTIVITY_KINDS:
        raise LookupError(f"kind must be one of {', '.join(ACTIVITY_KINDS)}")

    start, end = _requested_range(date_from, date_to)
    begin, finish = _dt_range(start, end) if start else (None, None)

    def within(qs, column):
        if begin is None:
            return qs
        return qs.filter(**{f'{column}__gte': begin, f'{column}__lt': finish})

    referrals = AffiliateReferral.objects.filter(affiliate_id=affiliate_id)
    if kind == 'players':
        rows = list(within(referrals, 'attributed_at').order_by('-attributed_at', '-id')[:ACTIVITY_LIMIT])
        _attach_player_identity(rows)
        # Completed deposits and withdrawals in the same range, as on the admin list.
        user_ids = [r.user_id for r in rows]
        money = txn_aggregates(user_ids, begin, finish)
        bonus = adjustment_credit_aggregates(user_ids, begin, finish)
        records = []
        for r in rows:
            t = money.get(r.user_id, {})
            records.append({
                **_pick(serialize_referral(r), _REFERRAL_FIELDS),
                'deposits': f(t.get('deposits', ZERO)),
                'bonus': f(bonus.get(r.user_id, ZERO)),
                'withdrawals': f(t.get('withdrawals', ZERO)),
            })
    elif kind == 'deposits':
        txns = list(within(Transaction.objects.filter(
            user_id__in=referrals.values('user_id'),
            type=Transaction.TxType.DEPOSIT,
            status=Transaction.Status.COMPLETED,
        ), 'updated_at').order_by('-updated_at', '-id')[:ACTIVITY_LIMIT])
        # Player names come from the referral rows, as on the Players tab.
        players = list(referrals.filter(user_id__in={t.user_id for t in txns}))
        _attach_player_identity(players)
        names = {p.user_id: serialize_referral(p)['player_ref'] for p in players}
        records = [
            {
                'id': t.id,
                'player_ref': names.get(t.user_id, f'P-{t.user_id:05d}'),
                'amount': f(t.amount),
                'created_at': _iso(t.created_at),
                # updated_at is stamped when the deposit is confirmed.
                'completed_at': _iso(t.updated_at),
            }
            for t in txns
        ]
    elif kind == 'commission':
        ledger = AffiliateCommissionLedger.objects.filter(affiliate_id=affiliate_id)
        if start:
            ledger = ledger.filter(period_start__gte=start, period_start__lte=end)
        entries = list(ledger.order_by('-period_start', '-id')[:ACTIVITY_LIMIT])
        source_names = dict(Affiliate.objects.filter(
            id__in={e.source_affiliate_id for e in entries if e.source_affiliate_id}
        ).values_list('id', 'name'))
        records = [_pick(serialize_ledger_entry(e, source_names), _LEDGER_FIELDS) for e in entries]
    else:
        payouts = within(AffiliatePayout.objects.filter(affiliate_id=affiliate_id), 'created_at')
        records = [_pick(serialize_payout(p), _PAYOUT_FIELDS)
                   for p in payouts.order_by('-created_at', '-id')[:ACTIVITY_LIMIT]]

    return {
        'kind': kind,
        'range': {'from': start.isoformat(), 'to': end.isoformat()} if start else None,
        'records': records,
        'limit': ACTIVITY_LIMIT,
    }


def list_my_affiliates(manager: AffiliateManager, *, status=None, tier=None, q=None,
                       limit=25, offset=0, date_from=None, date_to=None) -> dict:
    """With ``date_from``/``date_to`` each row's figures cover only that range."""
    start, end = _requested_range(date_from, date_to)
    result = admin_svc.list_affiliates(
        status=status, tier=tier, q=q, limit=limit, offset=offset,
        scope_ids=list(_assigned(manager).values_list('id', flat=True)),
    )
    if start:
        _use_range_figures(result['records'], start, end)
    # The console's `summary` covers the whole programme, so it is not passed on.
    return {
        'range': {'from': start.isoformat(), 'to': end.isoformat()} if start else None,
        'records': [_pick(row, _LIST_FIELDS) for row in result['records']],
        'total': result['total'],
        'limit': result['limit'],
        'offset': result['offset'],
    }


def my_affiliate_detail(manager: AffiliateManager, affiliate_id: int) -> dict:
    assigned = set(_assigned(manager).values_list('id', flat=True))
    if affiliate_id not in assigned:
        raise ValueError('Affiliate not found')

    detail = admin_svc.get_affiliate_detail(affiliate_id)
    parent_id = detail.get('parent_affiliate_id')
    return {
        **_pick(detail, _DETAIL_FIELDS),
        # Named only when it is theirs too. Otherwise it would reveal an
        # affiliate outside the assignment.
        'parent': (
            {'id': parent_id, 'name': detail.get('parent_name')}
            if parent_id in assigned else None
        ),
        'referred_users': [_pick(r, _REFERRAL_FIELDS) for r in detail['referred_users']],
        'commission_ledger': [_pick(e, _LEDGER_FIELDS) for e in detail['commission_ledger']],
        'payout_history': [_pick(p, _PAYOUT_FIELDS) for p in detail['payout_history']],
    }
