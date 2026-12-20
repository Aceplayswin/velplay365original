"""HTTP layer for affiliate managers. Thin adapters, as in ``core/affiliate_views.py``.

Decorator order matches the rest of the codebase: ``@csrf_exempt``, the auth guard,
the method whitelist. Two guards appear below and are never mixed on one view:

* ``@require_affiliate_manager``  a manager's own panel session;
* ``@require_auth(['admin'])`` plus ``@require_grant``  the staff console.

The console views check the role grant on the server, not only in the UI, because
these endpoints create logins and decide who can read partner data.
"""

from __future__ import annotations

import json
from functools import wraps

from django.db import DatabaseError
from django.http import JsonResponse
from django.views.decorators.csrf import csrf_exempt

from core.login_protection import login_challenges
from django.views.decorators.http import require_http_methods

from core import affiliate_manager_services as svc
from core.admin_services import admin_has_grant
from core.affiliate_manager_auth import require_affiliate_manager
from core.ip_tracking import IpBlocked, enforce_ip
from core.middleware import require_auth
from core.schema_errors import (AFFILIATE_MANAGERS_SCHEMA_MESSAGE,
                                is_missing_column_error, schema_error_response)

MODULE = 'affiliate_managers'
MAX_PAGE_SIZE = 100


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


def _schema_guard(view):
    """Name the repair command when the tables have not been created yet.

    Only ``deploy.ps1`` creates them, so a server updated any other way can reach a
    database without them. Sits inside the guards, so it adds no way in, and it is
    only on console views: the public login must not hand out repair instructions.
    """

    @wraps(view)
    def wrapped(request, *args, **kwargs):
        try:
            return view(request, *args, **kwargs)
        except DatabaseError as exc:
            if is_missing_column_error(exc):
                return schema_error_response(message=AFFILIATE_MANAGERS_SCHEMA_MESSAGE)
            raise

    return wrapped


def require_grant(**by_method):
    """Require a role grant on this module, per HTTP method."""

    def decorator(view):
        @wraps(view)
        def wrapped(request, *args, **kwargs):
            permission = by_method[request.method]
            if not admin_has_grant(request.auth.sub, MODULE, permission):
                return JsonResponse(
                    {'error': 'Your role cannot do this on affiliate managers.'},
                    status=403,
                )
            return view(request, *args, **kwargs)

        return wrapped

    return decorator


# ---------------------------------------------------------------------------
# Manager panel
# ---------------------------------------------------------------------------

@csrf_exempt
@require_http_methods(['POST'])
@login_challenges
def login(request):
    try:
        ip = enforce_ip(request)
        body = _json_body(request)
        return JsonResponse(svc.login(body.get('loginId'), body.get('password'), ip=ip, request=request))
    except IpBlocked as exc:
        return _error(exc, 403)
    except json.JSONDecodeError as exc:
        return _error(exc)
    except ValueError as exc:
        return _error(exc, 401)


@require_affiliate_manager
@require_http_methods(['GET'])
def me(request):
    return JsonResponse(svc.serialize_self(request.manager))


@csrf_exempt
@require_affiliate_manager
@require_http_methods(['POST'])
def change_password(request):
    try:
        body = _json_body(request)
        return JsonResponse(svc.change_own_password(
            request.manager, body.get('currentPassword'), body.get('newPassword')
        ))
    except ValueError as exc:
        return _error(exc)


@require_affiliate_manager
@require_http_methods(['GET'])
def invite_link(request):
    return JsonResponse(svc.invite_link(request.manager))


@require_affiliate_manager
@require_http_methods(['GET'])
def dashboard(request):
    return JsonResponse(svc.dashboard(
        request.manager, date_from=request.GET.get('from'), date_to=request.GET.get('to'),
    ))


@require_affiliate_manager
@require_http_methods(['GET'])
def affiliates(request):
    limit = max(1, min(_int_param(request, 'limit', 25), MAX_PAGE_SIZE))
    return JsonResponse(svc.list_my_affiliates(
        request.manager,
        status=request.GET.get('status'),
        tier=request.GET.get('tier'),
        q=request.GET.get('q'),
        limit=limit,
        offset=max(0, _int_param(request, 'offset', 0)),
        date_from=request.GET.get('from'),
        date_to=request.GET.get('to'),
    ))


@require_affiliate_manager
@require_http_methods(['GET'])
def affiliate_detail(request, affiliate_id):
    try:
        return JsonResponse(svc.my_affiliate_detail(request.manager, affiliate_id))
    except ValueError as exc:
        return _error(exc, 404)


@require_affiliate_manager
@require_http_methods(['GET'])
def affiliate_performance(request, affiliate_id):
    try:
        return JsonResponse(svc.affiliate_performance(
            request.manager,
            affiliate_id,
            date_from=request.GET.get('from'),
            date_to=request.GET.get('to'),
            days=_int_param(request, 'days', 30),
        ))
    except ValueError as exc:
        return _error(exc, 404)


@require_affiliate_manager
@require_http_methods(['GET'])
def affiliate_activity(request, affiliate_id, kind):
    try:
        return JsonResponse(svc.affiliate_activity(
            request.manager, affiliate_id, kind,
            date_from=request.GET.get('from'), date_to=request.GET.get('to'),
        ))
    except LookupError as exc:
        return _error(exc, 400)
    except ValueError as exc:
        return _error(exc, 404)


# ---------------------------------------------------------------------------
# Staff console
# ---------------------------------------------------------------------------

@csrf_exempt
@require_auth(['admin'])
@require_http_methods(['GET', 'POST'])
@require_grant(GET='view', POST='create')
@_schema_guard
def admin_managers(request):
    if request.method == 'GET':
        return JsonResponse(svc.list_managers(
            date_from=request.GET.get('from'), date_to=request.GET.get('to'),
        ))
    try:
        return JsonResponse(
            svc.create_manager(_json_body(request), request.auth.sub), status=201
        )
    except ValueError as exc:
        return _error(exc)


@require_auth(['admin'])
@require_http_methods(['GET'])
@require_grant(GET='view')
@_schema_guard
def admin_assignable(request):
    return JsonResponse(svc.list_assignable())


@csrf_exempt
@require_auth(['admin'])
@require_http_methods(['GET', 'PATCH', 'DELETE'])
@require_grant(GET='view', PATCH='edit', DELETE='delete')
@_schema_guard
def admin_manager_detail(request, manager_id):
    try:
        if request.method == 'PATCH':
            return JsonResponse(svc.update_manager(
                manager_id, _json_body(request), request.auth.sub
            ))
        if request.method == 'DELETE':
            return JsonResponse(svc.delete_manager(manager_id, request.auth.sub))
        return JsonResponse(svc.get_manager(
            manager_id, date_from=request.GET.get('from'), date_to=request.GET.get('to'),
        ))
    except ValueError as exc:
        return _error(exc, 404 if request.method == 'GET' else 400)


@csrf_exempt
@require_auth(['admin'])
@require_http_methods(['POST'])
@require_grant(POST='edit')
@_schema_guard
def admin_manager_password(request, manager_id):
    try:
        return JsonResponse(svc.reset_manager_password(
            manager_id, _json_body(request).get('password'), request.auth.sub
        ))
    except ValueError as exc:
        return _error(exc)


@csrf_exempt
@require_auth(['admin'])
@require_http_methods(['PUT'])
@require_grant(PUT='edit')
@_schema_guard
def admin_manager_affiliates(request, manager_id):
    try:
        return JsonResponse(svc.set_assignments(
            manager_id, _json_body(request).get('affiliateIds'), request.auth.sub
        ))
    except ValueError as exc:
        return _error(exc)
