"""HTTP layer for the affiliate portal extensions.

Same conventions as :mod:`core.affiliate_views` (and reuses its helpers): thin
adapters, ``@csrf_exempt`` first, then exactly one auth guard, then the method
whitelist. Portal views take ``@require_affiliate``; console views take
``@require_auth(['admin'])``.
"""

from __future__ import annotations

import json

from django.http import JsonResponse
from django.views.decorators.csrf import csrf_exempt
from django.views.decorators.http import require_http_methods

from core import affiliate_manager_services as manager_svc
from core import affiliate_plus as plus
from core import affiliate_plus_admin as plus_admin
from core.affiliate_auth import require_affiliate
from core.affiliate_views import (_csv_response, _error_response, _int_param,
                                  _json_body, _optional_limit)
from core.middleware import require_auth


def _bets_filters(request) -> dict:
    return {
        'player': request.GET.get('player') or None,
        'period': request.GET.get('period', 'all'),
        'outcome': request.GET.get('outcome', 'all'),
        'q': request.GET.get('q') or None,
        'source': request.GET.get('source', 'direct'),
    }


def _referral_filters(request) -> dict:
    return {
        'status': request.GET.get('status') or None,
        'stage': request.GET.get('stage') or None,
        'source': request.GET.get('source', 'direct'),
        'q': request.GET.get('q') or None,
        'cycle': request.GET.get('cycle', 'all'),
        # Signup-date window from the portal's header date picker. Optional:
        # without it every player is returned, as before.
        'date_from': request.GET.get('from') or None,
        'date_to': request.GET.get('to') or None,
    }


# ---------------------------------------------------------------------------
# Public
# ---------------------------------------------------------------------------

@require_http_methods(['GET'])
def sponsor(request):
    code = request.GET.get('code', '')
    manager = manager_svc.manager_from_code(code)
    if manager:
        return JsonResponse({
            'valid': True, 'name': manager.name, 'code': manager_svc.invite_code(manager.id),
        })
    return JsonResponse(plus.sponsor_lookup(code))


@require_http_methods(['GET'])
def programme_extras(request):
    return JsonResponse(plus.public_programme_extras())


# ---------------------------------------------------------------------------
# Portal
# ---------------------------------------------------------------------------

@require_affiliate(allow_pending=True)
@require_http_methods(['GET'])
def overview(request):
    return JsonResponse(plus.get_overview(request.affiliate))


@require_affiliate()
@require_http_methods(['GET'])
def live(request):
    return JsonResponse(plus.get_live(request.affiliate))


@require_affiliate()
@require_http_methods(['GET'])
def player_bets(request):
    result = plus.list_player_bets(
        request.affiliate, limit=_int_param(request, 'limit', 25),
        offset=_int_param(request, 'offset', 0), **_bets_filters(request),
    )
    if not result.get('enabled'):
        return JsonResponse({'error': 'Player activity is turned off for this programme.',
                             'enabled': False}, status=403)
    return JsonResponse(result)


@require_affiliate()
@require_http_methods(['GET'])
def player_bets_export(request):
    rows = plus.player_bets_csv_rows(request.affiliate, **_bets_filters(request))
    return _csv_response(rows, f'player-activity-{request.affiliate.code}')


@require_affiliate()
@require_http_methods(['GET'])
def referrals_overview(request):
    return JsonResponse(plus.get_referrals_overview(
        request.affiliate, limit=_int_param(request, 'limit', 25),
        offset=_int_param(request, 'offset', 0), **_referral_filters(request),
    ))


@require_affiliate()
@require_http_methods(['GET'])
def referrals_export(request):
    rows = plus.referrals_csv_rows(request.affiliate, **_referral_filters(request))
    return _csv_response(rows, f'referrals-{request.affiliate.code}')


@require_affiliate()
@require_http_methods(['GET'])
def reports_insights(request):
    return JsonResponse(plus.get_report_insights(
        request.affiliate, breakdown=request.GET.get('breakdown', 'link'),
        date_from=request.GET.get('from'), date_to=request.GET.get('to'),
    ))


@require_affiliate()
@require_http_methods(['GET'])
def reports_insights_export(request):
    breakdown = request.GET.get('breakdown', 'link')
    rows = plus.report_insights_csv_rows(
        request.affiliate, breakdown=breakdown,
        date_from=request.GET.get('from'), date_to=request.GET.get('to'),
    )
    return _csv_response(rows, f'report-{breakdown}')


@require_affiliate()
@require_http_methods(['GET'])
def payouts_export(request):
    rows = plus.payouts_csv_rows(request.affiliate, request.GET.get('status'))
    return _csv_response(rows, f'payouts-{request.affiliate.code}')


@csrf_exempt
@require_affiliate(allow_pending=True)
@require_http_methods(['PUT'])
def profile_extra(request):
    try:
        return JsonResponse(plus.update_profile_extra(request.affiliate, _json_body(request)))
    except (json.JSONDecodeError, ValueError) as e:
        return _error_response(e)







def _ledger_filters(request) -> dict:
    return {
        'status': request.GET.get('status', 'pending'),
        'entry_type': request.GET.get('type') or None,
        'q': request.GET.get('q') or None,
        'affiliate_id': request.GET.get('affiliateId') or None,
        'date_from': request.GET.get('from') or None,
        'date_to': request.GET.get('to') or None,
    }


@require_auth(['admin'])
@require_http_methods(['GET'])
def admin_ledger(request):
    return JsonResponse(plus_admin.list_ledger(
        limit=_optional_limit(request), offset=_int_param(request, 'offset', 0),
        **_ledger_filters(request),
    ))


@require_auth(['admin'])
@require_http_methods(['GET'])
def admin_ledger_export(request):
    return _csv_response(plus_admin.ledger_csv_rows(**_ledger_filters(request)),
                         'affiliate-commission-ledger')


@csrf_exempt
@require_auth(['admin'])
@require_http_methods(['POST'])
def admin_ledger_reject(request, entry_id):
    try:
        return JsonResponse(plus_admin.reject_ledger_entry(
            entry_id, request.auth.sub, _json_body(request).get('reason', '')))
    except (json.JSONDecodeError, ValueError) as e:
        return _error_response(e)


@csrf_exempt
@require_auth(['admin'])
@require_http_methods(['POST'])
def admin_ledger_edit(request, entry_id):
    try:
        body = _json_body(request)
        return JsonResponse(plus_admin.edit_ledger_amount(
            entry_id, request.auth.sub, body.get('amount'), body.get('reason', '')))
    except (json.JSONDecodeError, ValueError) as e:
        return _error_response(e)


@csrf_exempt
@require_auth(['admin'])
@require_http_methods(['POST'])
def admin_ledger_bulk(request):
    try:
        body = _json_body(request)
        filters = body.get('filters') or {}
        return JsonResponse(plus_admin.bulk_ledger_action(
            request.auth.sub, action=body.get('action', ''), ids=body.get('ids'),
            reason=body.get('reason'), scope=body.get('scope'),
            filters={
                'entry_type': filters.get('type') or None,
                'q': filters.get('q') or None,
                'affiliate_id': filters.get('affiliateId') or None,
                'date_from': filters.get('from') or None,
                'date_to': filters.get('to') or None,
            },
        ))
    except (json.JSONDecodeError, ValueError) as e:
        return _error_response(e)








@csrf_exempt
@require_auth(['admin'])
@require_http_methods(['GET', 'PUT'])
def admin_affiliate_controls(request, affiliate_id):
    try:
        if request.method == 'PUT':
            return JsonResponse(plus_admin.update_affiliate_controls(
                affiliate_id, request.auth.sub, _json_body(request)))
        return JsonResponse(plus_admin.get_affiliate_controls(affiliate_id))
    except json.JSONDecodeError as e:
        return _error_response(e)
    except ValueError as e:
        return _error_response(e, 404 if request.method == 'GET' else 400)


@csrf_exempt
@require_auth(['admin'])
@require_http_methods(['POST'])
def admin_tiers_recalculate(request):
    try:
        return JsonResponse(plus_admin.recalculate_tiers(
            request.auth.sub, dry_run=bool(_json_body(request).get('dryRun'))))
    except (json.JSONDecodeError, ValueError) as e:
        return _error_response(e)


@require_auth(['admin'])
@require_http_methods(['GET'])
def admin_payouts_export(request):
    return _csv_response(plus_admin.payouts_csv_rows(request.GET.get('status')),
                         'affiliate-payouts')
