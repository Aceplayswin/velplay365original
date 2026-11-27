"""Admin endpoints behind the console's Demo section home page.

These manage the demo database itself — its state, the copy of live's catalog,
and clearing out demo play. They read and write both databases explicitly, so
``core/demo_middleware.py`` leaves these requests on live whatever header the
console sends. Everything the Demo section shows about demo *players* comes from
the ordinary admin endpoints, answered from the demo database.

Permissions: ``demo`` + ``view`` to see the page, ``demo`` + ``manage`` to sync,
clean up or reset. Accounts with no role have both.
"""

import json
import logging

from django.db import DatabaseError
from django.http import JsonResponse
from django.views.decorators.csrf import csrf_exempt
from django.views.decorators.http import require_http_methods

from core import demo_environment as demo
from core.admin_services import admin_has_grant
from core.middleware import require_auth

logger = logging.getLogger('demo_environment')

RESET_CONFIRMATION = 'RESET'


def _body(request) -> dict:
    try:
        return json.loads(request.body or b'{}') or {}
    except (TypeError, ValueError):
        return {}


def _forbidden(action: str):
    return JsonResponse(
        {'error': f"Your role isn't allowed to {action} the demo environment.",
         'code': 'DEMO_FORBIDDEN'},
        status=403,
    )


def _run(action):
    """Run a demo maintenance call, mapping its failures to JSON."""
    try:
        return JsonResponse(action())
    except demo.DemoUnavailable as exc:
        status = 409 if exc.code in ('DEMO_NOT_ISOLATED', 'DEMO_NOT_SET_UP') else 503
        return JsonResponse({'error': str(exc), 'code': exc.code}, status=status)
    except DatabaseError as exc:
        logger.exception('demo maintenance failed')
        return JsonResponse({'error': f'Database error: {exc}'}, status=500)


@require_auth(['admin'])
@require_http_methods(['GET'])
def demo_status(request):
    if not admin_has_grant(request.auth.sub, 'demo', 'view'):
        return _forbidden('view')
    payload = demo.status()
    payload['canManage'] = admin_has_grant(request.auth.sub, 'demo', 'manage')
    return JsonResponse(payload)


@csrf_exempt
@require_auth(['admin'])
@require_http_methods(['POST'])
def demo_setup(request):
    if not admin_has_grant(request.auth.sub, 'demo', 'manage'):
        return _forbidden('set up')
    return _run(demo.setup)


@csrf_exempt
@require_auth(['admin'])
@require_http_methods(['POST'])
def demo_sync(request):
    if not admin_has_grant(request.auth.sub, 'demo', 'manage'):
        return _forbidden('sync')
    return _run(demo.sync)


@csrf_exempt
@require_auth(['admin'])
@require_http_methods(['POST'])
def demo_cleanup(request):
    if not admin_has_grant(request.auth.sub, 'demo', 'manage'):
        return _forbidden('clean up')
    body = _body(request)
    try:
        hours = max(0, int(body.get('olderThanHours', 24)))
    except (TypeError, ValueError):
        return JsonResponse({'error': 'olderThanHours must be a whole number'}, status=400)
    dry_run = bool(body.get('dryRun'))
    return _run(lambda: demo.cleanup_expired_guests(hours, dry_run=dry_run))


@csrf_exempt
@require_auth(['admin'])
@require_http_methods(['POST'])
def demo_reset(request):
    if not admin_has_grant(request.auth.sub, 'demo', 'manage'):
        return _forbidden('reset')
    if (_body(request).get('confirm') or '').strip().upper() != RESET_CONFIRMATION:
        return JsonResponse(
            {'error': f'Type {RESET_CONFIRMATION} to confirm the reset.'}, status=400,
        )
    logger.warning('demo reset requested by admin %s', request.auth.sub)
    return _run(demo.reset)
