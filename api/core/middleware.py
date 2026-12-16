from django.http import JsonResponse

from core.auth_jwt import AuthUser, decode_token
from core.models import User
from tenants.state import LIVE_DB_ALIAS

ADMIN_SESSION_ENDED = (
    'You have been signed out because this account signed in on another device '
    'or its password was changed. Please sign in again.'
)


def role_is_allowed(auth_role: str, allowed: list[str] | None) -> bool:
    # A product has two roles: 'user' (players) and 'admin' (console staff).
    if not allowed:
        return True
    return auth_role in allowed


def admin_session_is_current(auth: AuthUser) -> bool:
    """Whether a console token is the one session its account holds.

    Each admin login, and each password change, writes a new
    ``active_session_id``, so tokens from earlier sign-ins no longer match. A
    token without a session id was issued before this check existed, so it is
    refused too. Staff accounts exist only on live, so this always reads live,
    even while the console is working in the Demo section.
    """
    if not auth.sid:
        return False
    current = (
        User.objects.using(LIVE_DB_ALIAS)
        .filter(id=auth.sub, role=User.Role.ADMIN)
        .values_list('active_session_id', flat=True)
        .first()
    )
    return current is not None and current == auth.sid


class JWTAuthenticationMiddleware:
    """Attach JWT auth payload to request.auth (optional — views enforce roles)."""

    def __init__(self, get_response):
        self.get_response = get_response

    def __call__(self, request):
        request.auth = None
        request.session_revoked = False
        header = request.META.get('HTTP_AUTHORIZATION', '')
        if header.startswith('Bearer '):
            payload = decode_token(header[7:])
            # ``imp`` marked the panel sessions Super Admin used to open by
            # single sign-on. That sign-on is gone (Super Admin works on the
            # data directly), so any such session still in circulation is
            # refused rather than left to run out its 8 hours.
            if payload and payload.get('sub') and not payload.get('imp'):
                auth = AuthUser(
                    sub=payload['sub'],
                    role=payload.get('role', 'user'),
                    token_type=payload.get('type'),
                    sid=payload.get('sid'),
                )
                # Checked here rather than in require_auth so a superseded
                # console token is signed out everywhere it is read: REST,
                # GraphQL and the demo routing that runs after this.
                if auth.role == 'admin' and not admin_session_is_current(auth):
                    request.session_revoked = True
                else:
                    request.auth = auth
        return self.get_response(request)


def require_auth(roles: list[str] | None = None):
    def decorator(view_func):
        def wrapped(request, *args, **kwargs):
            if not request.auth:
                if getattr(request, 'session_revoked', False):
                    return JsonResponse(
                        {'error': ADMIN_SESSION_ENDED, 'code': 'SESSION_REVOKED'},
                        status=401,
                    )
                return JsonResponse({'error': 'Unauthorized'}, status=401)
            if roles and not role_is_allowed(request.auth.role, roles):
                return JsonResponse({'error': 'Forbidden'}, status=403)
            # Players get their single-session check here. Admin tokens were
            # already checked in JWTAuthenticationMiddleware.
            if request.auth.role == 'user':
                account = User.objects.filter(id=request.auth.sub).only(
                    'id', 'role', 'active_session_id'
                ).first()
                # A demo token is only ever read against the demo database
                # (core/demo_middleware.py). One that no longer resolves to a
                # player there — cleaned up, reset, or minted before demo play
                # had a database of its own — is a session that has ended.
                if getattr(request, 'data_env', 'live') == 'demo' and (
                    not account or account.role != User.Role.USER
                ):
                    return JsonResponse(
                        {
                            'error': 'Your demo session has ended. Start a new demo to keep playing.',
                            'code': 'SESSION_REVOKED',
                        },
                        status=401,
                    )
                if not account:
                    return JsonResponse(
                        {'error': 'User account not found. Please log in again.'},
                        status=401,
                    )
                # A newer login (any device) overwrites active_session_id, so a
                # token minted before that no longer matches and is rejected.
                if (
                    request.auth.sid
                    and account.active_session_id
                    and request.auth.sid != account.active_session_id
                ):
                    return JsonResponse(
                        {
                            'error': 'You have been logged out because this account was signed in on another device.',
                            'code': 'SESSION_REVOKED',
                        },
                        status=401,
                    )
            return view_func(request, *args, **kwargs)
        return wrapped
    return decorator
