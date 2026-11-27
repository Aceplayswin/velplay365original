"""Send each request to the live database or the demo database.

Runs after ``JWTAuthenticationMiddleware`` so it can read the token. A request
is demo when it is one of:

* ``POST /api/v1/auth/demo`` — a visitor starting a guest demo session;
* made with a demo player's token (``type: demo``) — demo accounts only exist
  in the demo database, so their token is only ever read there;
* made by console staff with ``X-Data-Env: demo`` — the admin console's Demo
  section, which sends it from its ``/demo`` pages only.

Everything else is live, whatever headers it carries: a player cannot ask for
the other database, and no live token is ever resolved against demo data (or the
reverse). Aggregator callbacks carry no token; ``process_callback`` picks the
database from the agency account that sent them.

In the Demo section, staff may read anything but may only change demo players
and their money and play (``_DEMO_WRITES``). Catalog, content and settings are
copied from live and edited there.
"""

from __future__ import annotations

import logging
import re

from django.http import JsonResponse

from core import demo_environment as demo
from tenants.state import DEMO_DB_ALIAS, get_current_db, set_current_db, use_db

logger = logging.getLogger('demo_environment')

DEMO_SESSION_PATH = re.compile(r'^/api/v1/auth/demo/?$')
# The Demo section's own controls (status, setup, sync, reset). They work on
# both databases explicitly, so the request itself stays on live.
CONTROL_PATH = re.compile(r'^/api/v1/admin/demo(/|$)')

# Console changes allowed in the Demo section: demo players, their wallets,
# deposits, withdrawals, bonuses granted to them and their game rounds.
_DEMO_WRITES = tuple(re.compile(p) for p in (
    r'^/api/v1/admin/users/create/?$',
    r'^/api/v1/admin/users/\d+/status/?$',
    r'^/api/v1/admin/users/\d+/reset-password/?$',
    r'^/api/v1/admin/users/\d+/wallet/adjust/?$',
    r'^/api/v1/admin/deposits/\d+/(confirm|reject)/?$',
    r'^/api/v1/wallet/deposit/\d+/confirm/?$',
    r'^/api/v1/admin/withdrawals/\d+/(approve|reject)/?$',
    r'^/api/v1/admin/bonuses/\d+/grant/?$',
    r'^/api/v1/admin/bonuses/issued/\d+/revoke/?$',
    r'^/api/v1/admin/bet-history/rounds/\d+/result/?$',
    r'^/api/v1/admin/bet-history/settle-stale/?$',
))
_READ_METHODS = ('GET', 'HEAD', 'OPTIONS')


class _Refuse(Exception):
    def __init__(self, status: int, message: str, code: str):
        super().__init__(message)
        self.response = JsonResponse({'error': message, 'code': code}, status=status)


def _wants_demo(request) -> bool:
    return (request.META.get('HTTP_X_DATA_ENV') or '').strip().lower() == 'demo'


def _ready(*, refresh_catalog: bool = False) -> None:
    try:
        demo.ensure_ready(refresh_catalog=refresh_catalog)
    except demo.DemoUnavailable as exc:
        raise _Refuse(503, str(exc), exc.code) from exc


def _bound_to_demo(chunks):
    """Re-enter the demo database for each chunk of a streamed response.

    A streamed export is generated after the view (and this middleware) has
    returned, when the request's database has already been reset — without
    this it would quietly stream live rows on a demo page.
    """
    iterator = iter(chunks)
    while True:
        with use_db(DEMO_DB_ALIAS):
            try:
                chunk = next(iterator)
            except StopIteration:
                return
        yield chunk


class DemoEnvironmentMiddleware:
    def __init__(self, get_response):
        self.get_response = get_response

    def __call__(self, request):
        request.data_env = 'live'
        try:
            is_demo = self._is_demo(request)
        except _Refuse as refusal:
            return refusal.response
        if not is_demo:
            return self.get_response(request)

        previous = get_current_db()
        set_current_db(DEMO_DB_ALIAS)
        request.data_env = 'demo'
        try:
            response = self.get_response(request)
        finally:
            set_current_db(previous)
        if getattr(response, 'streaming', False) and not getattr(response, 'is_async', False):
            response.streaming_content = _bound_to_demo(response.streaming_content)
        response['X-Data-Env'] = 'demo'
        return response

    def _is_demo(self, request) -> bool:
        path = request.path_info
        auth = getattr(request, 'auth', None)

        if DEMO_SESSION_PATH.match(path) and request.method == 'POST':
            _ready(refresh_catalog=True)
            return True

        if auth is not None and auth.role == 'admin':
            if not _wants_demo(request) or CONTROL_PATH.match(path):
                return False
            from core.admin_services import admin_has_grant

            if not admin_has_grant(auth.sub, 'demo', 'view'):
                raise _Refuse(
                    403, "Your role doesn't include the Demo environment.", 'DEMO_FORBIDDEN',
                )
            if request.method not in _READ_METHODS and not any(
                p.match(path) for p in _DEMO_WRITES
            ):
                raise _Refuse(
                    403,
                    'Not available in the demo environment. Catalog, content and '
                    'settings are copied from the live console — change them there.',
                    'DEMO_READ_ONLY',
                )
            _ready()
            return True

        if auth is not None and auth.role == 'user' and auth.type == 'demo':
            _ready()
            return True

        return False
