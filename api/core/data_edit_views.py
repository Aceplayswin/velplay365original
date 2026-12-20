"""Admin endpoints behind System > Database's table editor (core/data_edit.py).

``GET  admin/data/table/<key>/grid`` — one page of raw rows plus column
metadata, and what this account may do (``canEdit``, ``canCreate``,
``canDelete``). ``?f.<column>=<value>`` shows only rows holding that value; the
editor opens a table that way to list the rows pointing at another row.
``GET  admin/data/table/<key>/references?pk=<id>`` — every table still pointing
at one row, how many rows, what deleting it would do to them, and whether that
blocks the delete.
``POST admin/data/table/<key>/save`` — ``{"changes": [{pk, column, old, value}],
"inserts": [{tempId, values}], "deletes": [pk]}``, saved all-or-nothing.
Changing cells needs the ``database`` module's ``edit`` grant, adding rows
``create`` and deleting rows ``delete`` (accounts with no role have all three).
Each saved, added or deleted row is written to the admin audit log with its
before and after values.

The Demo section's Database page reads the demo database; saving there is
refused by ``DemoEnvironmentMiddleware`` (demo catalog and settings are copies
of live), so every ``can*`` flag is false on demo.
"""

import json
import logging

from django.http import JsonResponse
from django.views.decorators.csrf import csrf_exempt
from django.views.decorators.http import require_http_methods

from core import data_edit, file_log_store
from core.admin_services import admin_has_grant
from core.middleware import require_auth

logger = logging.getLogger(__name__)

MODULE = 'database'
PAGE_DEFAULT = 100
PAGE_MAX = 1000

# What each grant lets an account do, as the view-only note says it.
_VERBS = {'edit': 'edit them', 'create': 'add rows', 'delete': 'delete rows'}


def _window(request):
    def num(name, default):
        try:
            return int(request.GET.get(name) or default)
        except ValueError:
            return default
    offset = max(0, num('offset', 0))
    limit = min(max(1, num('limit', PAGE_DEFAULT)), PAGE_MAX)
    return offset, limit


def _blocked(request, permission):
    """Why this account cannot do ``permission`` here, or ``None`` when it can."""
    if getattr(request, 'data_env', 'live') == 'demo':
        return 'Demo data is view-only here. Edit tables in the live console.'
    if not admin_has_grant(request.auth.sub, MODULE, permission):
        return f'Your role can view tables but not {_VERBS[permission]}.'
    return None


def _audit(request, action, table, pk, before, after):
    try:
        file_log_store.append(file_log_store.ADMIN_AUDIT, {
            'admin_id': request.auth.sub,
            'action': action,
            'entity_type': f'table:{table}',
            'entity_id': pk,
            'before_value': before,
            'after_value': after,
            'ip_address': request.META.get('REMOTE_ADDR'),
        })
    except Exception:  # pragma: no cover - auditing must never undo a save
        logger.exception('admin audit write failed: %s %s %s', action, table, pk)


@require_auth(['admin'])
@require_http_methods(['GET'])
def table_grid(request, key):
    offset, limit = _window(request)
    where = [(name[2:], value) for name, value in request.GET.items()
             if name.startswith('f.') and len(name) > 2]
    try:
        grid = data_edit.build_grid(key, offset=offset, limit=limit, where=where)
    except ValueError as exc:
        status = 404 if str(exc).startswith('Unknown table') else 400
        return JsonResponse({'error': str(exc)}, status=status)
    for permission, flag in (('edit', 'Edit'), ('create', 'Create'), ('delete', 'Delete')):
        blocked = _blocked(request, permission)
        grid[f'can{flag}'] = blocked is None
        grid[f'{permission}BlockedReason'] = blocked
    return JsonResponse(grid)


@require_auth(['admin'])
@require_http_methods(['GET'])
def table_references(request, key):
    pk = request.GET.get('pk')
    if pk in (None, ''):
        return JsonResponse({'error': 'Say which row: ?pk=<id>.'}, status=400)
    try:
        return JsonResponse(data_edit.row_references(key, pk))
    except LookupError as exc:
        return JsonResponse({'error': str(exc)}, status=404)
    except ValueError as exc:
        status = 404 if str(exc).startswith('Unknown table') else 400
        return JsonResponse({'error': str(exc)}, status=status)


@csrf_exempt
@require_auth(['admin'])
@require_http_methods(['POST'])
def table_save(request, key):
    try:
        body = json.loads(request.body or b'{}')
    except (TypeError, ValueError):
        return JsonResponse({'error': 'Invalid JSON body.'}, status=400)
    if not isinstance(body, dict):
        return JsonResponse({'error': 'Invalid JSON body.'}, status=400)

    for part, permission in (('changes', 'edit'), ('inserts', 'create'), ('deletes', 'delete')):
        if body.get(part):
            blocked = _blocked(request, permission)
            if blocked:
                return JsonResponse({'error': blocked}, status=403)

    try:
        result = data_edit.save_changes(
            key, body.get('changes'), body.get('inserts'), body.get('deletes'),
        )
    except data_edit.EditRejected as exc:
        return JsonResponse({'error': str(exc), 'cells': exc.cells, 'places': exc.places},
                            status=exc.status)
    except ValueError as exc:
        status = 404 if str(exc).startswith('Unknown table') else 400
        return JsonResponse({'error': str(exc)}, status=status)

    table = result['table']
    for row in result['rows']:
        _audit(request, 'database_edit', table, row['pk'], row['before'], row['after'])
    for row in result['inserted']:
        _audit(request, 'database_insert', table, row['pk'], None, row['after'])
    for row in result['deleted']:
        _audit(request, 'database_delete', table, row['pk'], row['before'],
               {'links': row['cleared']} if row['cleared'] else None)

    return JsonResponse({
        'saved': result['saved'],
        'rows': len(result['rows']),
        'added': [{'tempId': r['tempId'], 'pk': r['pk']} for r in result['inserted']],
        'deleted': len(result['deleted']),
        'needs': result['needs'],
    })
