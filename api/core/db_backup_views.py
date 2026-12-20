"""Admin endpoints behind System > Backups (see core/db_backups.py).

Permissions, module ``backups``: ``view`` to see the page, ``create`` to back
up now, ``edit`` to change the schedule, ``delete`` to delete a backup,
``download`` to download one, and ``restore`` to restore one. Accounts with no
role have all of them.

Backups and restores run in a background process; the console polls
``GET admin/backups`` for progress. A restore needs ``confirm: "RESTORE"``.
Uploading a backup file (to restore it, say on a new server) needs ``restore``.
"""

import json
import logging

from django.http import FileResponse, JsonResponse
from django.views.decorators.csrf import csrf_exempt
from django.views.decorators.http import require_http_methods

from core import db_backups as backups
from core import file_log_store
from core.admin_services import admin_has_grant
from core.middleware import require_auth

logger = logging.getLogger('db_backups')

MODULE = 'backups'
PERMISSIONS = ('create', 'edit', 'delete', 'download', 'restore')
_VERBS = {
    'view': 'view backups', 'create': 'create backups', 'edit': 'change the backup schedule',
    'delete': 'delete backups', 'download': 'download backups', 'restore': 'restore backups',
}


def _body(request) -> dict:
    try:
        body = json.loads(request.body or b'{}')
    except (TypeError, ValueError):
        return {}
    return body if isinstance(body, dict) else {}


def _denied(request, permission):
    if admin_has_grant(request.auth.sub, MODULE, permission):
        return None
    return JsonResponse({'error': f"Your role isn't allowed to {_VERBS[permission]}."}, status=403)


def _error(exc, status=400):
    return JsonResponse({'error': str(exc)}, status=status)


def _audit(request, action, backup_id=None, after=None):
    try:
        file_log_store.append(file_log_store.ADMIN_AUDIT, {
            'admin_id': request.auth.sub,
            'action': action,
            'entity_type': 'database_backup',
            'entity_id': backup_id,
            'before_value': None,
            'after_value': after,
            'ip_address': request.META.get('REMOTE_ADDR'),
        })
    except Exception:  # pragma: no cover - auditing must never block the action
        logger.exception('admin audit write failed: %s', action)


@require_auth(['admin'])
@require_http_methods(['GET'])
def backups_overview(request):
    if (denied := _denied(request, 'view')):
        return denied
    payload = backups.overview()
    payload['can'] = {p: admin_has_grant(request.auth.sub, MODULE, p) for p in PERMISSIONS}
    return JsonResponse(payload)


@csrf_exempt
@require_auth(['admin'])
@require_http_methods(['POST'])
def backups_create(request):
    if (denied := _denied(request, 'create')):
        return denied
    try:
        backups.start_worker(['create'], action='create', admin_id=request.auth.sub)
    except backups.BackupError as exc:
        return _error(exc, 409)
    _audit(request, 'backup.create')
    return JsonResponse({'started': True}, status=202)


@csrf_exempt
@require_auth(['admin'])
@require_http_methods(['PUT'])
def backups_settings(request):
    if (denied := _denied(request, 'edit')):
        return denied
    body = _body(request)
    try:
        config = backups.save_config({k: body[k] for k in backups.DEFAULT_CONFIG if k in body})
    except backups.BackupError as exc:
        return _error(exc)
    _audit(request, 'backup.settings', after=config)
    return JsonResponse(config)


@csrf_exempt
@require_auth(['admin'])
@require_http_methods(['POST'])
def backups_upload(request):
    """Keep a backup file sent as multipart ``file`` (.sql.gz, or the .sql inside)."""
    if (denied := _denied(request, 'restore')):
        return denied
    upload = request.FILES.get('file')
    if not upload:
        return _error('Choose a backup file to upload.')
    if upload.size > backups.MAX_UPLOAD_BYTES:
        return _error(f'The file is larger than {backups.MAX_UPLOAD_BYTES >> 20} MB.', 413)
    try:
        meta, already_there = backups.store_upload(upload.chunks(), admin_id=request.auth.sub)
    except backups.BackupError as exc:
        return _error(exc)
    if not already_there:
        _audit(request, 'backup.upload', meta['id'], after={
            'file': (upload.name or '')[:200], 'createdAt': meta['createdAt'], 'rows': meta['totalRows'],
        })
    return JsonResponse({'backup': backups.public(meta), 'alreadyThere': already_there},
                        status=200 if already_there else 201)


@require_auth(['admin'])
@require_http_methods(['GET'])
def backups_check(request, backup_id):
    if (denied := _denied(request, 'restore')):
        return denied
    try:
        meta = backups.get_backup(backup_id)
    except backups.BackupError as exc:
        return _error(exc, 404)
    return JsonResponse({'backup': backups.public(meta), **backups.check_compatibility(meta)})


@csrf_exempt
@require_auth(['admin'])
@require_http_methods(['POST'])
def backups_restore(request, backup_id):
    if (denied := _denied(request, 'restore')):
        return denied
    if (_body(request).get('confirm') or '').strip().upper() != backups.RESTORE_CONFIRMATION:
        return _error(f'Type {backups.RESTORE_CONFIRMATION} to confirm the restore.')
    try:
        meta = backups.get_backup(backup_id)
        check = backups.check_compatibility(meta)
        if not check['ok']:
            return JsonResponse({'error': 'This backup does not fit the current tables.',
                                 'problems': check['problems']}, status=409)
        backups.start_worker(['restore', backup_id], action='restore',
                             admin_id=request.auth.sub, backup_id=backup_id)
    except backups.BackupError as exc:
        return _error(exc, 409)
    _audit(request, 'backup.restore', backup_id)
    logger.warning('restore of %s requested by admin %s', backup_id, request.auth.sub)
    return JsonResponse({'started': True}, status=202)


@csrf_exempt
@require_auth(['admin'])
@require_http_methods(['POST', 'DELETE'])
def backups_delete(request, backup_id):
    if (denied := _denied(request, 'delete')):
        return denied
    current = backups.current_operation()
    if current and current.get('backupId') == backup_id:
        return _error('That backup is being restored right now.', 409)
    try:
        backups.delete_backup(backup_id)
    except backups.BackupError as exc:
        return _error(exc, 404)
    _audit(request, 'backup.delete', backup_id)
    return JsonResponse({'deleted': backup_id})


@require_auth(['admin'])
@require_http_methods(['GET'])
def backups_download(request, backup_id):
    if (denied := _denied(request, 'download')):
        return denied
    try:
        path = backups.backup_path(backup_id)
    except backups.BackupError as exc:
        return _error(exc, 404)
    _audit(request, 'backup.download', backup_id)
    return FileResponse(path.open('rb'), as_attachment=True, filename=path.name,
                        content_type='application/gzip')
