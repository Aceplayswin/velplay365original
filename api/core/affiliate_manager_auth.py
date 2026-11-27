"""Authentication for affiliate managers.

Mirrors :mod:`core.agent_auth` in shape and for the same reason: the account-exists
guard in ``require_auth`` is hardcoded to ``role == 'user'``, so
``require_auth(['affiliate_manager'])`` would let a suspended manager keep working
until their token expired.
"""

from __future__ import annotations

from functools import wraps

from django.http import JsonResponse

from core.affiliate_manager_models import AffiliateManager

ROLE = 'affiliate_manager'


def require_affiliate_manager(view_func):
    """Guard a panel endpoint. Sets ``request.manager`` on success.

    A suspended account answers 401, not 403: the panel signs out on a 401 and
    shows this message on the login form, which is what suspension should do.
    """

    @wraps(view_func)
    def wrapped(request, *args, **kwargs):
        if not request.auth:
            return JsonResponse({'error': 'Unauthorized'}, status=401)
        if request.auth.role != ROLE:
            return JsonResponse({'error': 'Forbidden'}, status=403)

        manager = AffiliateManager.objects.filter(id=request.auth.sub).first()
        if not manager:
            return JsonResponse(
                {'error': 'This account no longer exists.'}, status=401
            )
        if manager.status != AffiliateManager.Status.ACTIVE:
            return JsonResponse(
                {'error': 'Your account has been suspended. Contact your administrator.'},
                status=401,
            )
        # Stricter than the agent and affiliate guards, which let a NULL column
        # through. Here NULL means "no live session", set on suspension and on a
        # password reset, so the token has to match exactly.
        if not request.auth.sid or request.auth.sid != manager.active_session_id:
            return JsonResponse(
                {
                    'error': 'Your session has ended. Please sign in again.',
                    'code': 'SESSION_REVOKED',
                },
                status=401,
            )

        request.manager = manager
        return view_func(request, *args, **kwargs)

    return wrapped
