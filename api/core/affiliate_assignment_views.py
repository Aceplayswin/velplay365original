"""HTTP layer for staff assignment of players to affiliates.

Thin adapters over ``core.affiliate_assignment``. Every view is console-only
(``@require_auth(['admin'])``) and checks the role grant on the server, not
only in the UI: moving a player moves who earns commission on them.

Grants live on the ``affiliate_player_assignment`` module: ``view`` to search
players and read history, ``edit`` to assign, change, or remove.
"""

from __future__ import annotations

import json
from functools import wraps

from django.db import DatabaseError
from django.http import JsonResponse
from django.views.decorators.csrf import csrf_exempt
from django.views.decorators.http import require_http_methods

from core import affiliate_assignment as svc
from core.admin_services import admin_has_grant
from core.ip_tracking import get_client_ip
from core.middleware import require_auth
from core.schema_errors import (AFFILIATE_ASSIGNMENTS_SCHEMA_MESSAGE,
                                is_missing_column_error, schema_error_response)

MODULE = 'affiliate_player_assignment'


def _json_body(request) -> dict:
    if not request.body:
        return {}
    body = json.loads(request.body)
    if not isinstance(body, dict):
        raise ValueError('Expected a JSON object')
    return body


def _error(exc: Exception, status: int = 400):
    return JsonResponse({'error': str(exc)}, status=status)


def _int_param(request, name, default):
    try:
        return int(request.GET.get(name, default))
    except (TypeError, ValueError):
        return default


def _guarded(**by_method):
    """Role grant per HTTP method, then the error mapping every view shares.

    Sits inside ``require_auth``, so it adds no way in. A missing table names
    the repair command instead of answering a bare 500.
    """

    def decorator(view):
        @wraps(view)
        def wrapped(request, *args, **kwargs):
            permission = by_method[request.method]
            if not admin_has_grant(request.auth.sub, MODULE, permission):
                return JsonResponse(
                    {'error': 'Your role cannot do this on player affiliate assignment.'},
                    status=403,
                )
            try:
                return view(request, *args, **kwargs)
            except svc.AssignmentError as exc:
                return _error(exc, exc.status)
            except (json.JSONDecodeError, ValueError) as exc:
                return _error(exc)
            except DatabaseError as exc:
                if is_missing_column_error(exc):
                    return schema_error_response(
                        status=503, message=AFFILIATE_ASSIGNMENTS_SCHEMA_MESSAGE)
                raise

        return wrapped

    return decorator


@require_auth(['admin'])
@require_http_methods(['GET'])
@_guarded(GET='view')
def search(request):
    """Players by User ID or username: ``?q=``."""
    return JsonResponse({'records': svc.search_players(
        request.GET.get('q'), _int_param(request, 'limit', svc.SEARCH_LIMIT),
    )})


@require_auth(['admin'])
@require_http_methods(['GET'])
@_guarded(GET='view')
def history(request):
    """Every change across all players. Filters: ``q``, ``affiliateId``,
    ``from`` / ``to`` (YYYY-MM-DD), ``limit``, ``offset``."""
    return JsonResponse(svc.list_history(
        q=request.GET.get('q'),
        affiliate_id=request.GET.get('affiliateId'),
        date_from=request.GET.get('from'),
        date_to=request.GET.get('to'),
        limit=_int_param(request, 'limit', 50),
        offset=_int_param(request, 'offset', 0),
    ))


@csrf_exempt
@require_auth(['admin'])
@require_http_methods(['GET', 'POST'])
@_guarded(GET='view', POST='edit')
def player(request, user_id):
    """GET: the player's affiliate and its history.

    POST ``{"affiliateId": <id> | null, "reason": "..."}``: assign or change
    the affiliate, or remove it with null.
    """
    if request.method == 'POST':
        body = _json_body(request)
        if 'affiliateId' not in body:
            raise ValueError('affiliateId is required (null removes the affiliate)')
        return JsonResponse(svc.assign_affiliate(
            user_id, body.get('affiliateId'),
            admin_id=request.auth.sub,
            reason=body.get('reason'),
            ip=get_client_ip(request),
        ))
    return JsonResponse(svc.get_player_assignment(user_id))
