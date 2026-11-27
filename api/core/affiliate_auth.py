"""Authentication for the third actor type: affiliates.

Two related things live here because they are both "how do we know this
request is really from this affiliate":

* :func:`require_affiliate` — the JWT-role decorator for portal endpoints;
* TOTP — real RFC 6238 two-factor, implemented on the standard library;

``core/middleware.py`` is deliberately untouched. ``require_auth(['affiliate'])``
would already pass its role check (that check is a plain membership test), but
its account-exists guard is hardcoded to ``role == 'user'``, so a deleted or
suspended affiliate would keep working until their token expired. Rather than
edit a decorator every player and admin endpoint depends on, affiliates get
their own — the player auth path then carries zero regression risk from this
feature.
"""

from __future__ import annotations

import base64
import hashlib
import hmac
import logging
import secrets
import struct
import time
from urllib.parse import quote

from django.http import JsonResponse

from core.affiliate_models import Affiliate

logger = logging.getLogger('affiliate')

TOTP_DIGITS = 6
TOTP_PERIOD = 30
# Accept the adjacent steps so a phone clock a few seconds off still works.
TOTP_WINDOW = 1


# ---------------------------------------------------------------------------
# JWT role guard
# ---------------------------------------------------------------------------

def require_affiliate(allow_pending: bool = False):
    """Guard a portal endpoint. Sets ``request.affiliate`` on success.

    ``allow_pending`` opens the endpoint to an affiliate who has been approved
    but has not finished onboarding — needed by the onboarding endpoints
    themselves, which would otherwise be unreachable by the only people who
    need them.
    """

    def decorator(view_func):
        def wrapped(request, *args, **kwargs):
            if not request.auth:
                return JsonResponse({'error': 'Unauthorized'}, status=401)
            if request.auth.role != 'affiliate':
                return JsonResponse({'error': 'Forbidden'}, status=403)

            affiliate = Affiliate.objects.filter(id=request.auth.sub).first()
            if not affiliate:
                return JsonResponse(
                    {'error': 'Affiliate account not found. Please log in again.'},
                    status=401,
                )
            # A newer login (any device) overwrites active_session_id, so a
            # token minted before that no longer matches and is rejected.
            if (
                request.auth.sid
                and affiliate.active_session_id
                and request.auth.sid != affiliate.active_session_id
            ):
                return JsonResponse(
                    {
                        'error': 'You have been logged out because this account was signed in on another device.',
                        'code': 'SESSION_REVOKED',
                    },
                    status=401,
                )
            if affiliate.status == Affiliate.Status.SUSPENDED or not affiliate.is_active:
                return JsonResponse(
                    {'error': 'Your affiliate account has been suspended.'}, status=403
                )
            if affiliate.status != Affiliate.Status.APPROVED:
                return JsonResponse(
                    {'error': 'Your application is still under review.'}, status=403
                )
            if not allow_pending and not affiliate.onboarding_complete:
                return JsonResponse(
                    {'error': 'Please finish onboarding first.', 'onboarding': True},
                    status=403,
                )

            request.affiliate = affiliate
            return view_func(request, *args, **kwargs)

        wrapped.__name__ = getattr(view_func, '__name__', 'wrapped')
        wrapped.__doc__ = view_func.__doc__
        return wrapped

    return decorator


# ---------------------------------------------------------------------------
# TOTP (RFC 6238), standard library only
# ---------------------------------------------------------------------------
#
# No new dependency: TOTP is HMAC-SHA1 over a counter plus the dynamic-truncation
# step below, all of which `hmac`/`struct`/`base64` already provide. Pulling in a
# library for ~20 lines would be a worse trade than owning them.

def new_totp_secret() -> str:
    """A fresh base32 secret, in the format authenticator apps expect."""
    return base64.b32encode(secrets.token_bytes(20)).decode().rstrip('=')


def totp_uri(secret: str, account: str, issuer: str = 'Dollara Affiliates') -> str:
    """The ``otpauth://`` URI an authenticator app scans.

    Rendered as a QR client-side rather than server-side: the secret then never
    has to survive a round trip through an image endpoint or a proxy log.
    """
    label = quote(f'{issuer}:{account}')
    return (
        f'otpauth://totp/{label}?secret={secret}'
        f'&issuer={quote(issuer)}&algorithm=SHA1&digits={TOTP_DIGITS}&period={TOTP_PERIOD}'
    )


def _totp_at(secret: str, counter: int) -> str:
    key = base64.b32decode(secret + '=' * (-len(secret) % 8), casefold=True)
    digest = hmac.new(key, struct.pack('>Q', counter), hashlib.sha1).digest()
    # Dynamic truncation: the low nibble of the last byte picks the 4-byte window.
    offset = digest[-1] & 0x0F
    code = struct.unpack('>I', digest[offset:offset + 4])[0] & 0x7FFFFFFF
    return str(code % (10 ** TOTP_DIGITS)).zfill(TOTP_DIGITS)


def verify_totp(secret: str, code: str, window: int = TOTP_WINDOW) -> bool:
    """Check a submitted code against the secret.

    Comparison is constant-time via :func:`hmac.compare_digest` — a timing leak
    on a six-digit code is small but entirely avoidable.
    """
    if not secret or not code:
        return False
    code = code.strip().replace(' ', '')
    if not code.isdigit() or len(code) != TOTP_DIGITS:
        return False
    counter = int(time.time()) // TOTP_PERIOD
    for drift in range(-window, window + 1):
        try:
            if hmac.compare_digest(_totp_at(secret, counter + drift), code):
                return True
        except Exception:
            # A malformed stored secret must read as "code rejected", never 500.
            logger.exception('TOTP verification failed to compute')
            return False
    return False
