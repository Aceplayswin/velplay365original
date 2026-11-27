from django.http import JsonResponse

from core.auth_jwt import AuthUser, decode_token
from core.models import User


def role_is_allowed(auth_role: str, allowed: list[str] | None) -> bool:
    # A product has two roles: 'user' (players) and 'admin' (console staff).
    if not allowed:
        return True
    return auth_role in allowed


class JWTAuthenticationMiddleware:
    """Attach JWT auth payload to request.auth (optional — views enforce roles)."""

    def __init__(self, get_response):
        self.get_response = get_response

    def __call__(self, request):
        request.auth = None
        header = request.META.get('HTTP_AUTHORIZATION', '')
        if header.startswith('Bearer '):
            payload = decode_token(header[7:])
            # ``imp`` marked the panel sessions Super Admin used to open by
            # single sign-on. That sign-on is gone (Super Admin works on the
            # data directly), so any such session still in circulation is
            # refused rather than left to run out its 8 hours.
            if payload and payload.get('sub') and not payload.get('imp'):
                request.auth = AuthUser(
                    sub=payload['sub'],
                    role=payload.get('role', 'user'),
                    token_type=payload.get('type'),
                    sid=payload.get('sid'),
                )
        return self.get_response(request)


def require_auth(roles: list[str] | None = None):
    def decorator(view_func):
        def wrapped(request, *args, **kwargs):
            if not request.auth:
                return JsonResponse({'error': 'Unauthorized'}, status=401)
            if roles and not role_is_allowed(request.auth.role, roles):
                return JsonResponse({'error': 'Forbidden'}, status=403)
            # Single-session enforcement applies to players only; admins may
            # stay signed in on multiple devices at once (see login_admin).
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
