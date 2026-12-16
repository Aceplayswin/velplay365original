"""Staff console for the affiliate portal extensions.

Sits beside :mod:`core.affiliate_admin_services` and reuses its single-entry
helpers (``approve_ledger_entry``, ``clawback_ledger_entry``) so a decision
taken here and one taken on the affiliate detail screen behave identically.
Every state change writes a staff audit row.
"""

from __future__ import annotations

import logging

from django.db.models import Q, Sum
from django.utils import timezone

from core import affiliate_admin_services as admin_svc
from core import affiliate_commission
from core import affiliate_plus as plus
from core.affiliate_models import (Affiliate, AffiliateCommissionLedger,
                                   AffiliateCommissionRun, AffiliatePayout,
                                   AffiliateReferral)
from core.affiliate_services import (ZERO, _iso, _range_bounds, f, money, notify,
                                     serialize_ledger_entry)
from core.models import User
from tenants.state import tenant_atomic

logger = logging.getLogger('affiliate')


# ---------------------------------------------------------------------------
# Commission approval queue
# ---------------------------------------------------------------------------

def _ledger_queryset(*, status=None, entry_type=None, q=None, affiliate_id=None,
                     date_from=None, date_to=None):
    qs = AffiliateCommissionLedger.objects.select_related('affiliate')
    if status and status != 'all':
        qs = qs.filter(status=status)
    if entry_type and entry_type != 'all':
        qs = qs.filter(entry_type=entry_type)
    if affiliate_id:
        qs = qs.filter(affiliate_id=int(affiliate_id))
    if date_from or date_to:
        start, end = _range_bounds(date_from, date_to, default_days=3650)
        qs = qs.filter(period_start__gte=start, period_start__lte=end)
    if q:
        term = str(q).strip()
        cond = (Q(affiliate__name__icontains=term) | Q(affiliate__code__icontains=term)
                | Q(affiliate__email__icontains=term))
        digits = ''.join(ch for ch in term if ch.isdigit())
        if digits and digits == term:
            cond |= Q(id=int(digits)) | Q(referral_id=int(digits))
        qs = qs.filter(cond)
    return qs


def list_ledger(*, status='pending', entry_type=None, q=None, affiliate_id=None,
                date_from=None, date_to=None, limit=None, offset=0) -> dict:
    qs = _ledger_queryset(status=status, entry_type=entry_type, q=q,
                          affiliate_id=affiliate_id, date_from=date_from, date_to=date_to)
    total = qs.count()
    filtered_amount = qs.aggregate(total=Sum('amount'))['total'] or ZERO
    rows = list(admin_svc._window(qs.order_by('-period_start', '-id'), offset, limit or 50))

    referral_ids = {r.referral_id for r in rows if r.referral_id}
    players = {}
    if referral_ids:
        ref_users = dict(AffiliateReferral.objects.filter(
            id__in=referral_ids).values_list('id', 'user_id'))
        names = dict(User.objects.filter(id__in=set(ref_users.values()))
                     .values_list('id', 'username'))
        players = {rid: names.get(uid) or f'P-{uid:05d}' for rid, uid in ref_users.items()}
    source_names = dict(Affiliate.objects.filter(
        id__in={r.source_affiliate_id for r in rows if r.source_affiliate_id}
    ).values_list('id', 'name'))

    records = []
    for entry in rows:
        row = serialize_ledger_entry(entry, source_names)
        row.update({
            'affiliate_id': entry.affiliate_id,
            'affiliate_name': entry.affiliate.name,
            'affiliate_code': entry.affiliate.code,
            'tier_label': entry.affiliate.tier_label,
            'player': players.get(entry.referral_id),
            'approved_at': _iso(entry.approved_at),
        })
        records.append(row)

    all_rows = AffiliateCommissionLedger.objects
    month_start = timezone.now().replace(day=1, hour=0, minute=0, second=0, microsecond=0)
    last_run = AffiliateCommissionRun.objects.order_by('-started_at').first()
    pending = all_rows.filter(status='pending')
    return {
        'records': records,
        'total': total,
        'limit': limit or 50,
        'offset': offset,
        'filtered_amount': f(filtered_amount),
        'summary': {
            'pending_count': pending.count(),
            'pending_amount': f(pending.aggregate(t=Sum('amount'))['t'] or 0),
            'pending_affiliates': pending.values('affiliate_id').distinct().count(),
            'approved_this_month': f(all_rows.filter(
                status__in=['approved', 'paid'], approved_at__gte=month_start,
            ).aggregate(t=Sum('amount'))['t'] or 0),
            'rejected_count': all_rows.filter(status='rejected').count(),
            'clawed_back_count': all_rows.filter(status='clawed_back').count(),
            'oldest_pending': (pending.order_by('period_start').values_list(
                'period_start', flat=True).first() or None),
            'last_run': ({
                'id': last_run.id, 'status': last_run.status,
                'period_start': last_run.period_start.isoformat() if last_run.period_start else None,
                'period_end': last_run.period_end.isoformat() if last_run.period_end else None,
                'started_at': _iso(last_run.started_at),
                'finished_at': _iso(last_run.finished_at),
                'entries_written': last_run.entries_written,
                'error': last_run.error,
            } if last_run else None),
            'auto_approve_days': int(plus.get_program_settings().get('auto_approve_days') or 0),
        },
    }


def reject_ledger_entry(entry_id: int, admin_id: int, reason: str) -> dict:
    """Turn down a *pending* entry. Approved money uses clawback instead, which
    leaves a compensating row; a pending entry never reached a balance, so it is
    simply marked rejected (and the engine never resurrects a non-pending row)."""
    reason = (reason or '').strip()
    if not reason:
        raise ValueError('Give a reason — the affiliate is shown this.')
    with tenant_atomic():
        entry = AffiliateCommissionLedger.objects.select_for_update().filter(
            id=entry_id).first()
        if not entry:
            raise ValueError('Ledger entry not found')
        if entry.status != AffiliateCommissionLedger.Status.PENDING:
            raise ValueError(f'Only pending entries can be rejected; this one is {entry.status}.'
                             ' Use clawback for approved commission.')
        entry.status = AffiliateCommissionLedger.Status.REJECTED
        entry.notes = reason[:255]
        entry.save(update_fields=['status', 'notes', 'updated_at'])

    affiliate_commission.refresh_commission_caches()
    admin_svc._staff_audit(entry.affiliate_id, admin_id, 'ledger.rejected',
                           target=f'entry:{entry.id}',
                           after={'amount': f(entry.amount), 'reason': reason})
    notify(entry.affiliate_id, 'commission', 'Commission not approved',
           f'{entry.get_entry_type_display()} of ₹{f(entry.amount):,.2f} for '
           f'{entry.period_start.isoformat()} was not approved. Reason: {reason}')
    return serialize_ledger_entry(entry)


def edit_ledger_amount(entry_id: int, admin_id: int, amount, reason: str) -> dict:
    """Change the amount of an entry that has not been paid out.

    Pending entries, and approved ones not yet in a payout request. Anything
    paid, in a payout, rejected or clawed back is history and stays as it is.
    The engine leaves an edited pending entry alone on later runs, recognising
    it by the EDITED_NOTE_PREFIX notes this writes.
    """
    reason = (reason or '').strip()
    if not reason:
        raise ValueError('Give a reason — the affiliate is shown this.')
    try:
        new_amount = money(amount)
    except (ArithmeticError, TypeError, ValueError):
        raise ValueError('Enter a valid amount.')
    if new_amount < 0:
        raise ValueError('The amount cannot be negative.')

    Status = AffiliateCommissionLedger.Status
    with tenant_atomic():
        entry = AffiliateCommissionLedger.objects.select_for_update().filter(
            id=entry_id).first()
        if not entry:
            raise ValueError('Ledger entry not found')
        if entry.entry_type == AffiliateCommissionLedger.EntryType.CLAWBACK:
            raise ValueError('Clawback entries cannot be edited.')
        if entry.status not in (Status.PENDING, Status.APPROVED):
            raise ValueError(f'Only pending or approved entries can be edited; this one is {entry.status}.')
        if entry.payout_id:
            raise ValueError('This entry is already in a payout request, so its amount is fixed.')
        old_amount = entry.amount
        if new_amount == old_amount:
            raise ValueError('That is already the amount.')
        entry.amount = new_amount
        entry.notes = (
            f'{affiliate_commission.EDITED_NOTE_PREFIX} from ₹{f(old_amount):,.2f}'
            f' to ₹{f(new_amount):,.2f}: {reason}'
        )[:255]
        entry.save(update_fields=['amount', 'notes', 'updated_at'])

    affiliate_commission.refresh_commission_caches()
    admin_svc._staff_audit(entry.affiliate_id, admin_id, 'ledger.amount_edited',
                           target=f'entry:{entry.id}',
                           before={'amount': f(old_amount)},
                           after={'amount': f(new_amount), 'reason': reason})
    notify(entry.affiliate_id, 'commission', 'Commission adjusted',
           f'{entry.get_entry_type_display()} for {entry.period_start.isoformat()} was '
           f'changed from ₹{f(old_amount):,.2f} to ₹{f(new_amount):,.2f}. Reason: {reason}')
    return serialize_ledger_entry(entry)


def bulk_ledger_action(admin_id: int, *, action: str, ids=None, reason=None,
                       scope=None, filters=None) -> dict:
    """Approve or reject many entries.

    ``scope='filtered'`` acts on every pending entry matching ``filters`` (capped
    at 5,000) instead of an explicit id list. Each entry is handled on its own,
    so one failure does not void the batch.
    """
    if action not in ('approve', 'reject', 'clawback'):
        raise ValueError('Choose approve, reject or clawback.')
    if scope == 'filtered':
        filters = dict(filters or {})
        filters['status'] = 'pending' if action != 'clawback' else 'approved'
        ids = list(_ledger_queryset(**filters).values_list('id', flat=True)[:5000])
    ids = [int(i) for i in (ids or [])]
    if not ids:
        raise ValueError('No entries selected.')

    if action in ('approve', 'reject'):
        return _bulk_status_change(admin_id, ids, action, reason)

    succeeded, failed = [], []
    for entry_id in ids:
        try:
            admin_svc.clawback_ledger_entry(entry_id, admin_id, reason)
            succeeded.append(entry_id)
        except (ValueError, TypeError) as exc:
            failed.append({'id': entry_id, 'error': str(exc)})
    return {'action': action, 'succeeded_count': len(succeeded),
            'failed_count': len(failed), 'succeeded': succeeded[:200], 'failed': failed[:50]}


def _bulk_status_change(admin_id: int, ids: list, action: str, reason=None) -> dict:
    """Approve or reject many pending entries in one transaction.

    One cache refresh and one audit row per affiliate, rather than per entry —
    the single-entry helpers rebuild every affiliate's totals each time, which
    is fine for one click and far too slow for a queue of thousands.
    """
    reason = (reason or '').strip()
    if action == 'reject' and not reason:
        raise ValueError('Give a reason — the affiliate is shown this.')
    now = timezone.now()
    with tenant_atomic():
        entries = list(AffiliateCommissionLedger.objects.select_for_update().filter(
            id__in=ids, status=AffiliateCommissionLedger.Status.PENDING))
        done_ids = [e.id for e in entries]
        if action == 'approve':
            AffiliateCommissionLedger.objects.filter(id__in=done_ids).update(
                status=AffiliateCommissionLedger.Status.APPROVED,
                approved_at=now,
                updated_at=now,
            )
        else:
            AffiliateCommissionLedger.objects.filter(id__in=done_ids).update(
                status=AffiliateCommissionLedger.Status.REJECTED,
                notes=reason[:255],
                updated_at=now,
            )

    done = set(done_ids)
    failed = [{'id': i, 'error': 'Not pending (already decided)'} for i in ids if i not in done]
    if done_ids:
        affiliate_commission.refresh_commission_caches()
        by_affiliate = {}
        for entry in entries:
            by_affiliate.setdefault(entry.affiliate_id, []).append(entry)
        for affiliate_id, rows in by_affiliate.items():
            total = sum(f(e.amount) for e in rows)
            admin_svc._staff_audit(
                affiliate_id, admin_id, f'ledger.bulk_{"approved" if action == "approve" else "rejected"}',
                target=f'entries:{len(rows)}',
                after={'entry_ids': [e.id for e in rows][:500], 'amount': round(total, 2),
                       **({'reason': reason} if reason else {})},
            )
            if action == 'reject':
                notify(affiliate_id, 'commission', 'Commission not approved',
                       f'{len(rows)} commission entr{"y" if len(rows) == 1 else "ies"} totalling '
                       f'₹{total:,.2f} were not approved. Reason: {reason}')
    return {'action': action, 'succeeded_count': len(done_ids), 'failed_count': len(failed),
            'succeeded': done_ids[:200], 'failed': failed[:50]}










# The admin's choice for one affiliate's transaction-report downloads, and the
# value stored for it: None follows the programme switch.
EXPORT_CHOICES = {'default': None, 'allow': True, 'block': False}


def _export_choice(value) -> str:
    if value is None:
        return 'default'
    return 'allow' if value else 'block'


def get_affiliate_controls(affiliate_id: int) -> dict:
    affiliate = Affiliate.objects.select_related('parent').filter(id=affiliate_id).first()
    if not affiliate:
        raise ValueError('Affiliate not found')
    extra = plus.extra_values(affiliate.id)
    settings = plus.get_program_settings()
    try:
        live = plus.get_live(affiliate)
    except Exception:
        logger.exception('live estimate failed for affiliate %s', affiliate.id)
        live = {'enabled': False}
    return {
        'affiliate_id': affiliate.id,
        'schema_ready': _extras_table_ready(),
        'revshare_basis': plus.revshare_basis_for(affiliate.id),
        'basis_options': [{'value': k, 'label': v} for k, v in plus.BASIS_LABELS.items()],
        'tier_locked': bool(extra.get('tier_locked')),
        'website': extra.get('website') or '',
        'transactions_export': _export_choice(extra.get('transactions_export')),
        'transactions_export_default': plus._bool(settings,
                                                  'portal_transactions_export_enabled'),
        'tier': plus.tier_status(affiliate, settings),
        'live': live,
        'overview': plus.get_overview(affiliate)['deal'],
    }


def _extras_table_ready() -> bool:
    from django.db import DatabaseError

    from core.affiliate_models import AffiliateExtra
    try:
        AffiliateExtra.objects.exists()
        return True
    except DatabaseError:
        return False


def update_affiliate_controls(affiliate_id: int, admin_id: int, payload: dict) -> dict:
    affiliate = Affiliate.objects.filter(id=affiliate_id).first()
    if not affiliate:
        raise ValueError('Affiliate not found')
    before = plus.extra_values(affiliate.id)
    fields = {}
    if 'revshareBasis' in payload:
        basis = payload['revshareBasis']
        if basis not in plus.BASIS_LABELS:
            raise ValueError('Choose a valid revenue-share basis.')
        fields['revshare_basis'] = basis
    if 'tierLocked' in payload:
        fields['tier_locked'] = bool(payload['tierLocked'])
    if 'website' in payload:
        fields['website'] = (str(payload['website'] or '').strip()[:255]) or None
    if 'transactionsExport' in payload:
        choice = payload['transactionsExport']
        if choice not in EXPORT_CHOICES:
            raise ValueError('Choose whether this affiliate may download transaction '
                             'reports: default, allow or block.')
        fields['transactions_export'] = EXPORT_CHOICES[choice]
    if fields:
        plus.save_extra(affiliate.id, **fields)
        admin_svc._staff_audit(
            affiliate.id, admin_id, 'affiliate.controls_updated',
            target=f'affiliate:{affiliate.code}',
            before={k: before.get(k) for k in fields},
            after=fields,
        )
        if 'revshare_basis' in fields and fields['revshare_basis'] != before.get('revshare_basis'):
            notify(affiliate.id, 'deal', 'Commission basis updated',
                   f"Your revenue share is now calculated on "
                   f"{plus.BASIS_LABELS[fields['revshare_basis']].lower()}, "
                   'starting with the next daily commission run.')
    return get_affiliate_controls(affiliate.id)


def recalculate_tiers(admin_id: int, *, dry_run=False) -> dict:
    result = plus.recalculate_tiers(admin_id=admin_id, actor_label=admin_svc._actor_label(admin_id),
                                    dry_run=dry_run, force=True)
    if not dry_run:
        admin_svc._staff_audit(None, admin_id, 'tiers.recalculated', target='affiliate_program',
                               after={'changed': len(result.get('changed', []))})
    return result


# ---------------------------------------------------------------------------
# Exports
# ---------------------------------------------------------------------------

def payouts_csv_rows(status=None):
    qs = AffiliatePayout.objects.select_related('affiliate')
    if status and status != 'all':
        qs = qs.filter(status=status)
    yield ['Request ID', 'Affiliate', 'Code', 'Requested', 'Amount', 'Currency', 'Method',
           'Account', 'Status', 'Reference', 'Processed', 'Rejection reason']
    for p in qs.order_by('-requested_at', '-created_at')[:50000]:
        yield [p.id, p.affiliate.name, p.affiliate.code, _iso(p.requested_at or p.created_at),
               f(p.amount), p.currency, p.method_label or '', p.method_details or '',
               p.status, p.reference or '', _iso(p.processed_at) or '',
               p.rejection_reason or '']


def ledger_csv_rows(**filters):
    qs = _ledger_queryset(**filters).order_by('-period_start', '-id')[:50000]
    yield ['Entry ID', 'Affiliate', 'Code', 'Type', 'Period', 'Base', 'Base amount',
           'Rate %', 'Amount', 'Status', 'Referral', 'Notes']
    for e in qs:
        yield [e.id, e.affiliate.name, e.affiliate.code, e.entry_type,
               e.period_start.isoformat() if e.period_start else '', e.base_kind,
               f(e.base_amount), f(e.rate), f(e.amount), e.status, e.referral_id or '',
               e.notes or '']

