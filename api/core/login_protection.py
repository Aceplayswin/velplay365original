"""Account-wide password checks shared by the five login APIs."""
import logging
import math
from datetime import timedelta
from functools import wraps
from secrets import randbelow

from django.conf import settings
from django.db import connections, transaction
from django.http import JsonResponse
from django.utils import timezone
from django.utils.crypto import salted_hmac
from django.utils.module_loading import import_string

from core import file_log_store
from core.ip_tracking import trusted_client_ip
from core.models import LoginAlert, LoginAttempt

logger = logging.getLogger('django.security.login')
RESET_AFTER = timedelta(days=1)


class LoginChallenge(Exception):
    def __init__(self, seconds=0):
        self.seconds = seconds


def login_challenges(view):
    @wraps(view)
    def wrapped(request, *args, **kwargs):
        try:
            return view(request, *args, **kwargs)
        except LoginChallenge as challenge:
            if challenge.seconds:
                return JsonResponse({'error': 'Too many failed attempts. Try again later.'},
                                    status=429, headers={'Retry-After': str(challenge.seconds)})
            return JsonResponse({'error': 'Complete the CAPTCHA to sign in.',
                                 'captchaRequired': True}, status=403)
    return wrapped


def verify_password(realm, identifier, account, password, request):
    from core.services import _check_password

    identity = (f'{account._state.db}:{account.pk}' if account is not None
                else 'unknown:' + str(identifier or '').strip().casefold())
    key = salted_hmac('login-attempt:' + realm, identity, algorithm='sha256').hexdigest()
    attempts = LoginAttempt.objects.using('default')
    # Reclaim abandoned counters in small batches, including unknown usernames.
    if randbelow(128) == 0:
        cutoff = timezone.now() - RESET_AFTER
        expired = list(attempts.filter(updated_at__lt=cutoff).order_by('updated_at')
                       .values_list('pk', flat=True)[:256])
        attempts.filter(pk__in=expired, updated_at__lt=cutoff).delete()

    ip = trusted_client_ip(request) if request is not None else None
    with transaction.atomic(using='default'):
        # InnoDB takes an exclusive row lock on both the insert and duplicate
        # paths, including simultaneous first attempts for the same account.
        with connections['default'].cursor() as cursor:
            cursor.execute('INSERT INTO login_attempts (account_key, failures, updated_at) '
                           'VALUES (%s, 0, NOW(6)) ON DUPLICATE KEY UPDATE failures = failures',
                           [key])
        row = attempts.get(pk=key)
        now = timezone.now()
        if row.blocked_until and row.blocked_until > now:
            raise LoginChallenge(math.ceil((row.blocked_until - now).total_seconds()))
        if now - row.updated_at >= RESET_AFTER:
            row.failures = 0
        if row.failures >= 3 and settings.LOGIN_CAPTCHA_VERIFIER:
            if request is None or not import_string(settings.LOGIN_CAPTCHA_VERIFIER)(request):
                raise LoginChallenge()
        if (account and account.password_hash and isinstance(password, str)
                and _check_password(password, account.password_hash)):
            row.delete(using='default')
            return True
        row.failures += 1
        failures = row.failures
        seconds = 0
        for threshold, duration in ((20, 1800), (10, 300), (5, 30)):
            if failures >= threshold:
                seconds = duration
                break
        row.blocked_until = now + timedelta(seconds=seconds) if seconds else None
        row.save(using='default')
        if failures == 20:
            LoginAlert.objects.using('default').create(
                realm=realm, account_id=account.pk if account else None, ip_address=ip)

    alert = failures == 20
    file_log_store.append(file_log_store.ADMIN_AUDIT, {
        'action': 'auth.brute_force_alert' if alert else 'auth.password_failure',
        'entity_type': realm, 'entity_id': account.pk if account else None,
        'ip_address': ip, 'after_value': {'account_key': key, 'failures': failures},
    }, database='default')
    if alert:
        logger.error('Login brute-force alert: realm=%s account_key=%s ip=%s', realm, key, ip)
    if seconds:
        raise LoginChallenge(seconds)
    return False
