"""Super Admin -> Product signed webhook (product side).

Super Admin never opens a MySQL connection into this product's database, and it
does not sign into the product's panels. It reads and changes the data itself by
sending signed HTTPS requests here::

    GET    /api/v1/webhooks/super-admin/data/summary                  counts + totals
    GET    /api/v1/webhooks/super-admin/data/<dataset>                one page of rows
    POST   /api/v1/webhooks/super-admin/data/<dataset>                create a record
    GET    /api/v1/webhooks/super-admin/data/<dataset>/<id>           one full record
    PATCH  /api/v1/webhooks/super-admin/data/<dataset>/<id>           change fields
    DELETE /api/v1/webhooks/super-admin/data/<dataset>/<id>           delete it
    POST   /api/v1/webhooks/super-admin/data/<dataset>/<id>/actions/<action>

Every request is verified against Super Admin's public key (RSA-PSS over the
method, path, query string, timestamp, nonce and a hash of the body) before
anything is read. A write is also checked against a nonce store, so a captured
request cannot be replayed inside the signature's time window.

What each dataset holds, how a write is validated and what each action does
lives in ``core/super_admin_data.py``.
"""

from __future__ import annotations

import json
import logging
import secrets
from datetime import timedelta

from django.core.cache import cache
from django.db import (DEFAULT_DB_ALIAS, DatabaseError, IntegrityError,
                       connections, transaction)
from django.db.models import Count, Sum
from django.http import JsonResponse
from django.utils import timezone
from django.views.decorators.csrf import csrf_exempt
from django.views.decorators.http import require_http_methods

from core import super_admin_data as data
from core.models import (Affiliate, Agent, SuperAdminWebhookNonce, Transaction,
                         User, Wallet)
from services.super_admin_keys import resolve_signing_key
from services.tenant_resolver import resolve_tenant
from services.webhook_verify import (HEADER_KEY_ID, HEADER_NONCE,
                                     SIGNATURE_MAX_SKEW_SECONDS, SignatureError,
                                     verify_incoming)
from tenants.state import use_tenant

logger = logging.getLogger('super_admin_data')


def _error(message: str, status: int):
    return JsonResponse({'error': message}, status=status)


def _json_body(request) -> dict:
    try:
        body = json.loads(request.body or b'{}')
    except (json.JSONDecodeError, UnicodeDecodeError):
        return {}
    return body if isinstance(body, dict) else {}


def _received_path(request) -> str:
    """The request path + query string exactly as received — the same string Super
    Admin signed. Built from the raw WSGI values to avoid any re-encoding."""
    qs = request.META.get('QUERY_STRING', '')
    return request.path + ('?' + qs if qs else '')


# ---------------------------------------------------------------------------
# Replay protection for writes
# ---------------------------------------------------------------------------

# 'table' once the nonce table has accepted a row, 'cache' if this database
# cannot hold one, None until the first write tells us which.
_nonce_store: str | None = None
# A nonce only has to be remembered while its signature could still verify.
_NONCE_TTL = timedelta(seconds=SIGNATURE_MAX_SKEW_SECONDS * 2)


def _record_nonce(key_id: str, nonce: str, alias) -> None:
    with transaction.atomic(using=alias or DEFAULT_DB_ALIAS):
        SuperAdminWebhookNonce.objects.create(key_id=key_id, nonce=nonce)


def _create_nonce_table(alias) -> None:
    """Databases created before the table existed get it on the first write."""
    try:
        with connections[alias or DEFAULT_DB_ALIAS].schema_editor() as editor:
            editor.create_model(SuperAdminWebhookNonce)
        logger.info('created table %s', SuperAdminWebhookNonce._meta.db_table)
    except DatabaseError:
        # Most likely another worker created it a moment ago; the retry in
        # consume_write_nonce finds out.
        pass


def _prune_nonces() -> None:
    try:
        SuperAdminWebhookNonce.objects.filter(
            created_at__lt=timezone.now() - _NONCE_TTL).delete()
    except DatabaseError:
        logger.warning('could not prune Super Admin webhook nonces', exc_info=True)


def consume_write_nonce(key_id: str, nonce: str, alias=None) -> bool:
    """Remember a write's nonce. ``False`` if this signed request was seen before.

    Falls back to the per-process cache only when the database cannot hold the
    nonce table at all, and says so in the log: that check misses a replay that
    lands on a different worker.
    """
    global _nonce_store
    if _nonce_store != 'cache':
        try:
            _record_nonce(key_id, nonce, alias)
        except IntegrityError:
            return False
        except DatabaseError:
            if _nonce_store == 'table':
                raise
            _create_nonce_table(alias)
            try:
                _record_nonce(key_id, nonce, alias)
            except IntegrityError:
                return False
            except DatabaseError:
                _nonce_store = 'cache'
                logger.warning(
                    'table %s is unavailable; Super Admin write replay protection '
                    'is per-process only', SuperAdminWebhookNonce._meta.db_table,
                    exc_info=True)
        if _nonce_store != 'cache':
            _nonce_store = 'table'
            # Writes are rare and human-driven, so an occasional sweep keeps the
            # table to a few rows without a scheduled job.
            if secrets.randbelow(50) == 0:
                _prune_nonces()
            return True
    return cache.add(f'sa-webhook-nonce:{key_id}:{nonce}', 1,
                     timeout=int(_NONCE_TTL.total_seconds()))


# ---------------------------------------------------------------------------
# Authentication
# ---------------------------------------------------------------------------

def _authenticate_super_admin(request, *, write: bool = False):
    """Verify a signed Super Admin request and resolve this product.

    Returns ``(resolved, alias, None)`` on success, or ``(None, None, response)``
    with the error response to send.
    """
    # 1. Identify the signing key from the request and look up its public half.
    key_id = request.headers.get(HEADER_KEY_ID, '')
    if not key_id:
        return None, None, _error('Missing X-SA-Key-Id', 401)
    key = resolve_signing_key(key_id)
    if not key:
        return None, None, _error('Unknown signing key', 401)

    # 2. Verify the signature (replay window + RSA-PSS over the canonical string).
    try:
        verify_incoming(
            public_pem=key.public_pem,
            method=request.method,
            path=_received_path(request),
            headers=request.headers,
            body=request.body or b'',
        )
    except SignatureError as e:
        return None, None, _error(str(e), 401)

    # 3. Resolve THIS product from its control-plane config (key-oriented). The
    #    verified signature already proves the request targets this product — the
    #    key_id was matched against this product's own credential set — so no slug
    #    needs to be exchanged or cross-checked.
    resolved = resolve_tenant()
    if not resolved:
        return None, None, _error('Product not resolved; control-plane config unavailable', 503)
    # Feature data lives on the ``default`` connection (this instance serves one
    # product); ``None`` lets the router target it.
    alias = resolved.db_alias or None

    # 4. A write must be new. Reads are safe to repeat and skip this.
    if write:
        try:
            fresh = consume_write_nonce(key_id, request.headers.get(HEADER_NONCE, ''), alias)
        except DatabaseError:
            logger.exception('could not record a Super Admin write nonce')
            return None, None, _error('Could not record the request for replay '
                                      'protection; nothing was changed.', 503)
        if not fresh:
            return None, None, _error('This signed request was already used. Send it '
                                      'again from Super Admin to retry.', 409)
    return resolved, alias, None


def _run(resolved, alias, fn, *args):
    """Run one console operation against this product's own database."""
    tenant_key = str(resolved.product_id) if resolved.product_id is not None else None
    try:
        with use_tenant(tenant_key, alias):
            return JsonResponse(fn(*args))
    except data.DataError as e:
        body = {'error': str(e)}
        if e.fields:
            body['fields'] = e.fields
        return JsonResponse(body, status=e.status)
    except Exception as e:  # noqa: BLE001 — reported to the console, logged here
        logger.exception('super admin data request failed')
        return _error(f'Could not complete the request on the product database: {e}', 502)


# ---------------------------------------------------------------------------
# Summary
# ---------------------------------------------------------------------------

def _summary_payload(resolved, alias) -> dict:
    wallet_totals = Wallet.objects.aggregate(
        main=Sum('main_balance'), bonus=Sum('bonus_balance'),
        locked=Sum('locked_balance'),
    )
    aggregates = {
        'total_main_balance': float(wallet_totals['main'] or 0),
        'total_bonus_balance': float(wallet_totals['bonus'] or 0),
        'total_locked_balance': float(wallet_totals['locked'] or 0),
        'users_by_status': {
            row['account_status']: row['n']
            for row in User.objects.values('account_status').annotate(n=Count('id'))
        },
        'transactions_by_status': {
            row['status']: {'count': row['n'], 'amount': float(row['total'] or 0)}
            for row in Transaction.objects.values('status').annotate(
                n=Count('id'), total=Sum('amount'))
        },
    }
    # Partner money. Agent applications have no credit yet, so only live
    # accounts count toward the agent balance.
    agent_totals = data._safe(
        lambda: Agent.objects.exclude(status__in=Agent.APPLICATION_STATUSES)
        .aggregate(balance=Sum('balance'), exposure=Sum('exposure')),
        {},
    )
    affiliate_totals = data._safe(
        lambda: Affiliate.objects.aggregate(
            pending=Sum('pending_commission'), paid=Sum('paid_commission')),
        {},
    )
    aggregates.update({
        'total_agent_balance': float(agent_totals.get('balance') or 0),
        'total_agent_exposure': float(agent_totals.get('exposure') or 0),
        'total_affiliate_pending_commission': float(affiliate_totals.get('pending') or 0),
        'total_affiliate_paid_commission': float(affiliate_totals.get('paid') or 0),
    })
    return {
        'id': resolved.product_id,
        'name': resolved.name,
        'status': resolved.status,
        'groups': [{'key': k, 'label': label} for k, label in data.GROUPS],
        'datasets': data.dataset_list(alias),
        'aggregates': aggregates,
        # Tells the console this product accepts writes over the webhook.
        'writable': True,
    }


# ---------------------------------------------------------------------------
# Endpoints
# ---------------------------------------------------------------------------

@csrf_exempt
@require_http_methods(['GET', 'POST'])
def super_admin_data_webhook(request, resource):
    """``summary``, one page of a dataset (GET), or a new record (POST)."""
    write = request.method == 'POST'
    if resource == 'summary' and write:
        return _error('The summary is read-only.', 405)
    resolved, alias, failure = _authenticate_super_admin(request, write=write)
    if failure:
        return failure
    if resource == 'summary':
        return _run(resolved, alias, _summary_payload, resolved, alias)
    if write:
        return _run(resolved, alias, data.create_record, resource,
                    _json_body(request).get('values'))
    return _run(resolved, alias, data.list_rows, resource, request.GET)


@csrf_exempt
@require_http_methods(['GET', 'PATCH', 'DELETE'])
def super_admin_record_webhook(request, dataset, pk):
    """One record: read it (GET), change it (PATCH ``{changes}``) or delete it."""
    resolved, alias, failure = _authenticate_super_admin(
        request, write=request.method != 'GET')
    if failure:
        return failure
    if request.method == 'PATCH':
        return _run(resolved, alias, data.update_record, dataset, pk,
                    _json_body(request).get('changes'))
    if request.method == 'DELETE':
        return _run(resolved, alias, data.delete_record, dataset, pk)
    return _run(resolved, alias, data.get_record, dataset, pk)


@csrf_exempt
@require_http_methods(['POST'])
def super_admin_action_webhook(request, dataset, pk, action):
    """Run a record action (``{values}`` holds its inputs)."""
    resolved, alias, failure = _authenticate_super_admin(request, write=True)
    if failure:
        return failure
    return _run(resolved, alias, data.run_action, dataset, pk, action,
                _json_body(request).get('values'))
