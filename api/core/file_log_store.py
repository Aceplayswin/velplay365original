"""Structured, queryable file logs used instead of database log tables.

Each line is one JSON object.  The active files rotate through Django's logging
configuration; database exports live under ``logs/archive`` and use the same
wire format, so admin/report code can read old and new records uniformly.
"""

from __future__ import annotations

import json
import logging
import threading
import time
from datetime import date, datetime
from pathlib import Path
from types import SimpleNamespace
from typing import Callable, Iterable

from django.conf import settings
from django.core.serializers.json import DjangoJSONEncoder
from django.utils import timezone
from django.utils.dateparse import parse_datetime

from tenants.state import get_current_db

ADMIN_AUDIT = 'admin_audit_logs'
AFFILIATE_AUDIT = 'affiliate_audit_logs'
AGENT_AUDIT = 'agent_audit_logs'
GAME_CALLBACK = 'game_callback_logs'
LOGIN_HISTORY = 'login_history'

FILE_NAMES = {
    ADMIN_AUDIT: 'admin_audit.log',
    AFFILIATE_AUDIT: 'affiliate_audit.log',
    AGENT_AUDIT: 'agent_audit.log',
    GAME_CALLBACK: 'game_callbacks.log',
    LOGIN_HISTORY: 'login_history.log',
}

_CACHE_LOCK = threading.RLock()
# path -> (device/inode, observed mtime, observed size, parsed byte offset, rows)
_FILE_CACHE: dict[Path, tuple[tuple[int, int], int, int, int, list[dict]]] = {}


def _alias(value=None) -> str:
    return value or get_current_db() or 'default'


def _record_id() -> int:
    # Nanoseconds fit in BIGINT and remain naturally sortable without a shared
    # counter or database sequence.
    return time.time_ns()


def append(table: str, values: dict, *, database: str | None = None) -> dict:
    """Append a structured record and return the exact object written."""
    if table not in FILE_NAMES:
        raise ValueError(f'Unsupported file log: {table}')
    record = dict(values)
    record.update({
        'log_type': table,
        'database': _alias(database),
        'id': values.get('id') or _record_id(),
        'created_at': values.get('created_at') or timezone.now().isoformat(),
    })
    logging.getLogger(f'structured.{table}').info(
        json.dumps(record, cls=DjangoJSONEncoder, ensure_ascii=False,
                   separators=(',', ':'))
    )
    return record


def append_many(table: str, rows: Iterable[dict], *, database: str | None = None) -> None:
    for row in rows:
        append(table, row, database=database)


def _rotation_number(path: Path) -> int:
    try:
        return int(path.name.rsplit('.', 1)[1])
    except (IndexError, ValueError):
        return 0


def paths(table: str) -> list[Path]:
    """Oldest-to-newest files for one logical log."""
    filename = FILE_NAMES[table]
    root = Path(settings.LOG_DIR)
    active = root / filename
    rotated = sorted(root.glob(f'{filename}.*'), key=_rotation_number, reverse=True)
    archived = sorted((root / 'archive').glob(f'*-{table}-*.log'))
    return [*archived, *rotated, *([active] if active.exists() else [])]


def _datetime(value) -> datetime | None:
    if isinstance(value, datetime):
        return value
    if not value:
        return None
    parsed = parse_datetime(str(value))
    if parsed is not None and timezone.is_naive(parsed):
        parsed = timezone.make_aware(parsed, timezone.get_current_timezone())
    return parsed


def _rows_from_file(path: Path) -> list[dict]:
    """Read a JSON-lines file, incrementally when it has only grown."""
    stat = path.stat()
    identity = (stat.st_dev, stat.st_ino)
    with _CACHE_LOCK:
        cached = _FILE_CACHE.get(path)

    if cached:
        old_identity, old_mtime, old_size, offset, old_rows = cached
        if identity == old_identity and stat.st_mtime_ns == old_mtime and stat.st_size == old_size:
            return old_rows
        if identity == old_identity and stat.st_size > old_size:
            rows = list(old_rows)
        else:
            offset = 0
            rows = []
    else:
        offset = 0
        rows = []

    parsed_offset = offset
    with path.open('rb') as stream:
        stream.seek(offset)
        for line in stream:
            # A concurrent writer may be between bytes. Do not advance beyond a
            # partial line; the next read will retry it from the same offset.
            if not line.endswith(b'\n'):
                break
            parsed_offset += len(line)
            try:
                row = json.loads(line.decode('utf-8'))
                if isinstance(row, dict):
                    rows.append(row)
            except (TypeError, ValueError, UnicodeDecodeError):
                continue

    with _CACHE_LOCK:
        _FILE_CACHE[path] = (
            identity, stat.st_mtime_ns, stat.st_size, parsed_offset, rows,
        )
    return rows


def records(
    table: str,
    *,
    database: str | None = None,
    predicate: Callable[[dict], bool] | None = None,
    newest_first: bool = False,
) -> list[dict]:
    """Read one logical log, ignoring malformed/partial lines and duplicates."""
    wanted_db = _alias(database)
    found: list[dict] = []
    seen: set[tuple] = set()
    for path in paths(table):
        try:
            for row in _rows_from_file(path):
                if row.get('log_type', table) != table:
                    continue
                if row.get('database', 'default') != wanted_db:
                    continue
                key = (wanted_db, row.get('id'))
                if row.get('id') is not None and key in seen:
                    continue
                if predicate is not None and not predicate(row):
                    continue
                seen.add(key)
                found.append(row)
        except OSError:
            logging.getLogger(__name__).exception('could not read structured log %s', path)
    found.sort(
        key=lambda row: (_datetime(row.get('created_at')) or datetime.min.replace(
            tzinfo=timezone.get_current_timezone()), row.get('id') or 0),
        reverse=newest_first,
    )
    return found


def in_range(row: dict, start=None, end=None) -> bool:
    created = _datetime(row.get('created_at'))
    if created is None:
        return start is None and end is None

    def boundary(value, *, finish=False):
        if value is None:
            return None
        if isinstance(value, datetime):
            result = value
        elif isinstance(value, date):
            result = datetime.combine(value, datetime.max.time() if finish else datetime.min.time())
        else:
            text = str(value)
            result = None if len(text) == 10 else parse_datetime(text)
            if result is None:
                try:
                    parsed_date = date.fromisoformat(text[:10])
                    result = datetime.combine(
                        parsed_date, datetime.max.time() if finish else datetime.min.time()
                    )
                except ValueError:
                    return None
        if timezone.is_naive(result):
            result = timezone.make_aware(result, timezone.get_current_timezone())
        return result

    lower = boundary(start)
    upper = boundary(end, finish=True)
    return (lower is None or created >= lower) and (upper is None or created <= upper)


def window(rows: list[dict], offset=0, limit=None) -> list[dict]:
    offset = max(0, int(offset or 0))
    if limit is None:
        return rows[offset:]
    return rows[offset:offset + max(0, int(limit))]


def as_namespace(row: dict) -> SimpleNamespace:
    values = dict(row)
    values['created_at'] = _datetime(values.get('created_at'))
    return SimpleNamespace(**values)

