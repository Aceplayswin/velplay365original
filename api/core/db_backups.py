"""Data-only backups of the live database, kept on the server and restorable.

A backup is one gzip'd SQL file holding, for every table, ``DELETE FROM`` and
then ``INSERT`` statements with the table's rows. There is no ``CREATE TABLE``:
the schema comes from database/init.sql plus core/migrations, so a backup only
carries data. Its first line records the tables, columns and migrations it was
taken with, which is what lets a restore check that the data still fits.

The file is also an ordinary SQL script: ``gunzip -c FILE | mysql DATABASE``
replaces the rows of every table it lists, inside one transaction.

Where things live (``DB_BACKUP_DIR``, default ``api/backups``):

    <id>.sql.gz     the backup
    <id>.json       its summary, rebuilt from the file when missing
    config.json     schedule and retention, edited in the admin console
    state.json      what is running now and how the last runs ended

A backup downloaded earlier (say, from a server that is gone) is brought back
with the console's Upload button or ``db_backup restore FILE``. It is kept as
``<when it was made>-uploaded`` and checked line by line like a restore reads
it. Its retention counts from the upload, and it does not move the schedule.

Backups, restores and the schedule run in a separate process
(``manage.py db_backup``) holding a MySQL named lock, so only one runs at a time
and a crash never leaves the lock behind. See core/management/commands/db_backup.py.
"""

from __future__ import annotations

import gzip
import json
import logging
import os
import re
import shutil
import subprocess
import sys
import time
import zlib
from datetime import datetime, timedelta, timezone
from pathlib import Path

from django.conf import settings
from django.db import connections

logger = logging.getLogger('db_backups')

DB_ALIAS = 'default'
FORMAT = 1
HEADER_PREFIX = b'-- MW-BACKUP '
FOOTER_PREFIX = b'-- MW-BACKUP-END '
SUFFIX = '.sql.gz'
# Schema bookkeeping, not data: a restore must never rewind migration history.
EXCLUDED_TABLES = frozenset({'django_migrations'})
KINDS = ('scheduled', 'manual', 'pre-restore')
SAFE_ID = re.compile(r'^[A-Za-z0-9][A-Za-z0-9._-]{0,119}$')
# Backups brought from elsewhere are listed with kind "uploaded".
UPLOADED_ID = re.compile(r'-uploaded(?:-[0-9]+)?$')
# Matches client_max_body_size of the upload route in .github/deploy/nginx.
MAX_UPLOAD_BYTES = 1 << 30
# A backup has one statement per line, each about 1 MB. A line longer than
# this could not run anyway (MySQL's max_allowed_packet), so it is refused
# before it is read into memory.
MAX_LINE_BYTES = 64 << 20
GZIP_MAGIC = b'\x1f\x8b'

INTERVAL_CHOICES = (1, 2, 3, 4, 6, 8, 12, 24)
MAX_RETENTION_DAYS = 90
DEFAULT_CONFIG = {'enabled': True, 'intervalHours': 6, 'retentionDays': 7}
# Cron checks every 15 minutes; a run this close to due counts as due, so the
# schedule does not slide by a tick every time.
SCHEDULE_TOLERANCE = timedelta(minutes=10)
# A request the worker has not picked up after this long is treated as lost.
REQUEST_TIMEOUT = timedelta(minutes=2)
STATEMENT_BYTES = 1 << 20  # keep each INSERT well under max_allowed_packet
FETCH_ROWS = 2000

RESTORE_CONFIRMATION = 'RESTORE'

# Lines a backup file may contain besides comments, DELETE and INSERT. Anything
# else is refused, so a restore can never run DDL or touch another database
# (see _statements, which also checks every value of every INSERT).
_CONTROL_LINES = {
    b'SET NAMES utf8mb4;',
    b"SET time_zone = '+00:00';",
    b'SET FOREIGN_KEY_CHECKS = 0;',
    b'SET FOREIGN_KEY_CHECKS = 1;',
    b'START TRANSACTION;',
    b'COMMIT;',
}

_children: list[subprocess.Popen] = []


class BackupError(Exception):
    """A backup or restore that cannot go ahead, with a message for the console."""


# --------------------------------------------------------------------- storage

def backup_dir() -> Path:
    path = Path(getattr(settings, 'DB_BACKUP_DIR', '') or Path(settings.BASE_DIR) / 'backups')
    path.mkdir(parents=True, exist_ok=True)
    if os.name == 'posix':
        os.chmod(path, 0o700)  # player data and password hashes
    return path


def _now() -> datetime:
    return datetime.now(timezone.utc)


def _iso(value: datetime | None) -> str | None:
    return value.astimezone(timezone.utc).isoformat().replace('+00:00', 'Z') if value else None


def _parse_iso(value) -> datetime | None:
    if not value:
        return None
    try:
        return datetime.fromisoformat(str(value).replace('Z', '+00:00'))
    except ValueError:
        return None


def _read_json(path: Path, default):
    try:
        return json.loads(path.read_text(encoding='utf-8'))
    except (OSError, ValueError):
        return default


def _write_json(path: Path, data) -> None:
    tmp = path.with_name(f'{path.name}.{os.getpid()}.tmp')
    tmp.write_text(json.dumps(data, indent=2, sort_keys=True), encoding='utf-8')
    os.replace(tmp, path)


def _private_file(path: Path):
    """Open a new file readable by this account only."""
    fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_TRUNC | getattr(os, 'O_BINARY', 0), 0o600)
    return os.fdopen(fd, 'wb')


# ---------------------------------------------------------------------- config

def load_config() -> dict:
    stored = _read_json(backup_dir() / 'config.json', {})
    config = {**DEFAULT_CONFIG, **{k: stored[k] for k in DEFAULT_CONFIG if k in stored}}
    return validate_config(config)


def validate_config(data: dict) -> dict:
    enabled = data.get('enabled', DEFAULT_CONFIG['enabled'])
    if not isinstance(enabled, bool):
        raise BackupError('enabled must be true or false.')
    try:
        interval = int(data.get('intervalHours', DEFAULT_CONFIG['intervalHours']))
        retention = int(data.get('retentionDays', DEFAULT_CONFIG['retentionDays']))
    except (TypeError, ValueError):
        raise BackupError('Interval and retention must be whole numbers.') from None
    if interval not in INTERVAL_CHOICES:
        raise BackupError(f'Back up every {", ".join(map(str, INTERVAL_CHOICES))} hours.')
    if not 1 <= retention <= MAX_RETENTION_DAYS:
        raise BackupError(f'Keep backups for 1 to {MAX_RETENTION_DAYS} days.')
    return {'enabled': enabled, 'intervalHours': interval, 'retentionDays': retention}


def save_config(data: dict) -> dict:
    config = validate_config({**load_config(), **data})
    _write_json(backup_dir() / 'config.json', config)
    return config


# ----------------------------------------------------------------------- state

def load_state() -> dict:
    return _read_json(backup_dir() / 'state.json', {})


def update_state(**changes) -> dict:
    state = load_state()
    for key, value in changes.items():
        if value is None:
            state.pop(key, None)
        else:
            state[key] = value
    _write_json(backup_dir() / 'state.json', state)
    return state


# ------------------------------------------------------------------------ lock

def _lock_name() -> str:
    return f"mw_db_backup:{settings.DATABASES[DB_ALIAS]['NAME']}"[:64]


def acquire_lock() -> bool:
    with connections[DB_ALIAS].cursor() as cursor:
        cursor.execute('SELECT GET_LOCK(%s, 0)', [_lock_name()])
        return cursor.fetchone()[0] == 1


def release_lock() -> None:
    with connections[DB_ALIAS].cursor() as cursor:
        cursor.execute('SELECT RELEASE_LOCK(%s)', [_lock_name()])


def lock_held_elsewhere() -> bool:
    with connections[DB_ALIAS].cursor() as cursor:
        cursor.execute('SELECT IS_USED_LOCK(%s)', [_lock_name()])
        return cursor.fetchone()[0] is not None


def current_operation() -> dict | None:
    """The backup or restore running or about to start, if any."""
    current = load_state().get('current')
    if lock_held_elsewhere():
        return current or {'action': 'unknown', 'status': 'running'}
    if current and current.get('status') == 'requested':
        requested = _parse_iso(current.get('requestedAt'))
        if requested and _now() - requested < REQUEST_TIMEOUT:
            return current
    return None


# ------------------------------------------------------------------- inventory

def _new_id(kind: str, at: datetime | None = None) -> str:
    stamp = (at or _now()).astimezone(timezone.utc).strftime('%Y%m%dT%H%M%SZ')
    candidate, n = f'{stamp}-{kind}', 1
    while (backup_dir() / f'{candidate}{SUFFIX}').exists():
        n += 1
        candidate = f'{stamp}-{kind}-{n}'
    return candidate


def backup_path(backup_id: str) -> Path:
    if not SAFE_ID.match(backup_id or ''):
        raise BackupError('Unknown backup.')
    path = backup_dir() / f'{backup_id}{SUFFIX}'
    if not path.is_file():
        raise BackupError('That backup no longer exists.')
    return path


def _lines(handle):
    """(line number, line) of a backup file, refusing a line too long to run."""
    number = 0
    while True:
        line = handle.readline(MAX_LINE_BYTES)
        if not line:
            return
        number += 1
        if len(line) == MAX_LINE_BYTES and not line.endswith(b'\n'):
            raise BackupError(f'Line {number} of the backup is longer than {MAX_LINE_BYTES >> 20} MB.')
        yield number, line


def _read_header_footer(path: Path, name: str) -> tuple[dict, dict]:
    header = footer = None
    try:
        with gzip.open(path, 'rb') as handle:
            first = handle.readline(MAX_LINE_BYTES)
            if first.startswith(HEADER_PREFIX):
                header = json.loads(first[len(HEADER_PREFIX):])
            for _, line in _lines(handle):
                if line.startswith(FOOTER_PREFIX):
                    footer = json.loads(line[len(FOOTER_PREFIX):])
    except (OSError, EOFError, ValueError, zlib.error) as exc:
        raise BackupError(f'{name} is not a readable backup: {exc}') from None
    if not isinstance(header, dict) or header.get('format') != FORMAT:
        raise BackupError(f'{name} is not a backup made by this console.')
    if not isinstance(footer, dict):
        raise BackupError(f'{name} is incomplete: the backup did not finish.')
    tables, rows, migrations = header.get('tables'), footer.get('rows'), header.get('migrations', [])
    if not (
        isinstance(tables, dict) and tables
        and all(isinstance(cols, list) and cols and all(isinstance(c, str) for c in cols) for cols in tables.values())
        and isinstance(rows, dict) and all(isinstance(n, int) for n in rows.values())
        and isinstance(migrations, list) and all(isinstance(m, str) for m in migrations)
    ):
        raise BackupError(f'{name} is damaged: its list of tables is not valid.')
    return header, footer


def read_file_meta(path: Path, backup_id: str | None = None) -> dict:
    """Summary of a backup read from the file itself (header and footer lines)."""
    header, footer = _read_header_footer(path, path.name)
    return _summary(backup_id or path.name[:-len(SUFFIX)], path, header, footer)


def _summary(backup_id: str, path: Path, header: dict, footer: dict) -> dict:
    rows = footer.get('rows', {})
    kind = header.get('kind') if header.get('kind') in KINDS else 'manual'
    summary = {
        'id': backup_id,
        'kind': kind,
        'database': header.get('database'),
        'createdAt': header.get('createdAt'),
        'finishedAt': footer.get('finishedAt'),
        'createdBy': header.get('createdBy'),
        'migrations': header.get('migrations', []),
        'columns': header.get('tables', {}),
        'rows': rows,
        'tables': len(header.get('tables', {})),
        'totalRows': sum(rows.values()),
        'sizeBytes': path.stat().st_size,
    }
    if UPLOADED_ID.search(backup_id):
        # The file is written once, by the upload, so its time is the upload's.
        summary.update(kind='uploaded', originalKind=kind,
                       uploadedAt=_iso(datetime.fromtimestamp(path.stat().st_mtime, timezone.utc)))
    return summary


def get_backup(backup_id: str) -> dict:
    path = backup_path(backup_id)
    sidecar = path.with_name(f'{backup_id}.json')
    meta = _read_json(sidecar, None)
    if not meta or meta.get('id') != backup_id:
        meta = read_file_meta(path)
        _write_json(sidecar, meta)
    meta['sizeBytes'] = path.stat().st_size
    return meta


def list_backups() -> list[dict]:
    """Every finished backup in the folder, newest first."""
    items = []
    for path in backup_dir().glob(f'*{SUFFIX}'):
        backup_id = path.name[:-len(SUFFIX)]
        if not SAFE_ID.match(backup_id):
            continue
        try:
            items.append(get_backup(backup_id))
        except BackupError as exc:
            logger.warning('skipping %s: %s', path.name, exc)
    items.sort(key=lambda b: b.get('createdAt') or '', reverse=True)
    return items


def public(meta: dict) -> dict:
    """A backup as the console lists it (without the per-table column lists)."""
    return {k: v for k, v in meta.items() if k != 'columns'}


def delete_backup(backup_id: str) -> None:
    path = backup_path(backup_id)
    path.unlink()
    path.with_name(f'{backup_id}.json').unlink(missing_ok=True)


# ---------------------------------------------------------------------- schema

def _current_columns(cursor) -> dict[str, dict[str, dict]]:
    """Insertable columns of every data table: name -> {nullable, default, auto}."""
    cursor.execute(
        "SELECT c.table_name, c.column_name, c.is_nullable, c.column_default, c.extra "
        "FROM information_schema.columns c JOIN information_schema.tables t "
        "  ON t.table_schema = c.table_schema AND t.table_name = c.table_name "
        "WHERE c.table_schema = DATABASE() AND t.table_type = 'BASE TABLE' "
        "ORDER BY c.table_name, c.ordinal_position"
    )
    tables: dict[str, dict[str, dict]] = {}
    for table, column, nullable, default, extra in cursor.fetchall():
        extra = (extra or '').lower()
        # Computed columns cannot be inserted. (DEFAULT_GENERATED only marks a
        # CURRENT_TIMESTAMP default and is an ordinary column.)
        computed = 'virtual generated' in extra or 'stored generated' in extra
        if table in EXCLUDED_TABLES or table.startswith('_') or computed:
            continue
        tables.setdefault(table, {})[column] = {
            'nullable': nullable == 'YES',
            'default': default is not None or 'default_generated' in extra,
            'auto': 'auto_increment' in extra,
        }
    return tables


def _applied_migrations(cursor) -> list[str]:
    try:
        cursor.execute("SELECT name FROM django_migrations WHERE app = 'core' ORDER BY id")
        return [row[0] for row in cursor.fetchall()]
    except Exception:  # no migrations table yet
        return []


def check_compatibility(meta: dict) -> dict:
    """Whether a backup's rows fit the tables as they are now.

    Problems block the restore (a table or column the data needs is gone, or a
    new required column the old rows cannot fill). Warnings do not.
    """
    with connections[DB_ALIAS].cursor() as cursor:
        current = _current_columns(cursor)
        migrations = _applied_migrations(cursor)
    problems, warnings = [], []
    for table, columns in sorted(meta.get('columns', {}).items()):
        if table not in current:
            problems.append(f'Table {table} no longer exists.')
            continue
        missing = [c for c in columns if c not in current[table]]
        if missing:
            problems.append(f'{table}: column(s) {", ".join(missing)} no longer exist.')
        for column, info in current[table].items():
            if column in columns:
                continue
            if info['nullable'] or info['default'] or info['auto']:
                warnings.append(f'{table}.{column} is newer than the backup; restored rows get its default.')
            else:
                problems.append(f'{table}.{column} is a new required column the backup has no values for.')
    for table in sorted(set(current) - set(meta.get('columns', {}))):
        warnings.append(f'Table {table} is newer than the backup and is left as it is.')
    backup_migrations = meta.get('migrations', [])
    if backup_migrations and backup_migrations != migrations:
        warnings.append(
            'The schema has changed since this backup '
            f'(backup at {backup_migrations[-1]}, database at {migrations[-1] if migrations else "none"}).'
        )
    return {'ok': not problems, 'problems': problems, 'warnings': warnings}


# ---------------------------------------------------------------------- backup

def _quote(name: str) -> bytes:
    return b'`' + name.replace('`', '``').encode('utf-8') + b'`'


def create_backup(kind: str = 'manual', *, admin_id=None, progress=None) -> dict:
    """Write a consistent data-only snapshot of every table. Call with the lock held."""
    if kind not in KINDS:
        raise BackupError(f'Unknown backup kind {kind}.')
    connection = connections[DB_ALIAS]
    connection.ensure_connection()
    raw = connection.connection
    folder = backup_dir()
    backup_id = _new_id(kind)
    final = folder / f'{backup_id}{SUFFIX}'
    partial = folder / f'{backup_id}{SUFFIX}.partial'
    started = time.monotonic()

    with connection.cursor() as cursor:
        columns = {t: list(c) for t, c in _current_columns(cursor).items()}
        migrations = _applied_migrations(cursor)
    header = {
        'format': FORMAT,
        'kind': kind,
        'database': settings.DATABASES[DB_ALIAS]['NAME'],
        'createdAt': _iso(_now()),
        'createdBy': admin_id,
        'migrations': migrations,
        'tables': columns,
    }
    rows: dict[str, int] = {}
    cursor = raw.cursor()
    sql_mode = None
    try:
        cursor.execute("SET time_zone = '+00:00'")
        sql_mode = _use_backslash_escapes(cursor)
        # For the next transaction only: the snapshot below.
        cursor.execute("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ")
        cursor.execute("START TRANSACTION WITH CONSISTENT SNAPSHOT, READ ONLY")
        with _private_file(partial) as raw_file, gzip.GzipFile(fileobj=raw_file, mode='wb', compresslevel=6) as out:
            out.write(HEADER_PREFIX + json.dumps(header, separators=(',', ':')).encode('utf-8') + b'\n')
            out.write(b'-- Data only (no CREATE TABLE). Restore into the same schema with\n'
                      b'--   gunzip -c FILE | mysql DATABASE\n'
                      b'-- which replaces the rows of every table below, all or nothing.\n')
            out.write(b"SET NAMES utf8mb4;\nSET time_zone = '+00:00';\n"
                      b'SET FOREIGN_KEY_CHECKS = 0;\nSTART TRANSACTION;\n')
            for index, (table, cols) in enumerate(sorted(columns.items()), start=1):
                if progress:
                    progress(table=table, done=index - 1, total=len(columns))
                rows[table] = _dump_table(raw, out, table, cols)
            out.write(b'COMMIT;\nSET FOREIGN_KEY_CHECKS = 1;\n')
            footer = {'rows': rows, 'finishedAt': _iso(_now()),
                      'seconds': round(time.monotonic() - started, 1)}
            out.write(FOOTER_PREFIX + json.dumps(footer, separators=(',', ':')).encode('utf-8') + b'\n')
            out.flush()
            raw_file.flush()
            os.fsync(raw_file.fileno())
        os.replace(partial, final)
    except BaseException:
        partial.unlink(missing_ok=True)
        raise
    finally:
        try:
            cursor.execute('COMMIT')
            cursor.execute("SET time_zone = %s", [_session_time_zone()])
            if sql_mode is not None:
                cursor.execute('SET SESSION sql_mode = %s', [sql_mode])
        finally:
            cursor.close()

    meta = _summary(backup_id, final, header, footer)
    _write_json(folder / f'{backup_id}.json', meta)
    logger.info('backup %s written: %s rows in %s tables, %s bytes',
                backup_id, meta['totalRows'], meta['tables'], meta['sizeBytes'])
    return meta


def _use_backslash_escapes(cursor) -> str | None:
    """Make backslash the escape character in string literals for this session.

    It is by default. Backups are written and checked on that assumption, so a
    server set to NO_BACKSLASH_ESCAPES must not change how a line is read.
    Returns the sql_mode to put back afterwards, or None if nothing changed.
    """
    cursor.execute('SELECT @@SESSION.sql_mode')
    mode = cursor.fetchone()[0] or ''
    if isinstance(mode, bytes):
        mode = mode.decode()
    parts = [p for p in mode.split(',') if p]
    if 'NO_BACKSLASH_ESCAPES' not in parts:
        return None
    cursor.execute('SET SESSION sql_mode = %s', [','.join(p for p in parts if p != 'NO_BACKSLASH_ESCAPES')])
    return mode


def _session_time_zone() -> str:
    init = (settings.DATABASES[DB_ALIAS].get('OPTIONS') or {}).get('init_command', '')
    match = re.search(r"time_zone\s*=\s*'([^']+)'", init)
    return match.group(1) if match else 'SYSTEM'


def _dump_table(raw, out, table: str, cols: list[str]) -> int:
    import MySQLdb.cursors

    name = _quote(table)
    column_list = b'(' + b','.join(_quote(c) for c in cols) + b')'
    prefix = b'INSERT INTO ' + name + b' ' + column_list + b' VALUES '
    out.write(b'DELETE FROM ' + name + b';\n')
    literal = raw.literal
    count = 0
    batch, size = [], 0
    stream = raw.cursor(MySQLdb.cursors.SSCursor)
    try:
        stream.execute(b'SELECT ' + b','.join(_quote(c) for c in cols) + b' FROM ' + name)
        while True:
            chunk = stream.fetchmany(FETCH_ROWS)
            if not chunk:
                break
            for row in chunk:
                value = b'(' + b','.join(literal(v) for v in row) + b')'
                batch.append(value)
                size += len(value) + 1
                count += 1
                if size >= STATEMENT_BYTES:
                    out.write(prefix + b','.join(batch) + b';\n')
                    batch, size = [], 0
    finally:
        stream.close()
    if batch:
        out.write(prefix + b','.join(batch) + b';\n')
    return count


# --------------------------------------------------------------------- restore

def restore_backup(backup_id: str, *, admin_id=None, safety_backup: bool = True, progress=None) -> dict:
    """Replace the data of every table in the backup, in one transaction.

    Call with the lock held. Unless ``safety_backup`` is False, the current data
    is backed up first (kind ``pre-restore``) so the restore can be undone.
    """
    meta = get_backup(backup_id)
    path = backup_path(backup_id)
    check = check_compatibility(meta)
    if not check['ok']:
        raise BackupError('This backup does not fit the current tables: ' + ' '.join(check['problems']))

    safety = None
    if safety_backup:
        if progress:
            progress(phase='safety-backup')
        safety = create_backup('pre-restore', admin_id=admin_id,
                               progress=(lambda **kw: progress(phase='safety-backup', **kw)) if progress else None)

    total = len(meta['columns'])
    started = time.monotonic()
    connection = connections[DB_ALIAS]
    connection.ensure_connection()
    raw = connection.connection
    cursor = raw.cursor()
    done: list[str] = []
    sql_mode = None
    try:
        cursor.execute("SET time_zone = '+00:00'")
        sql_mode = _use_backslash_escapes(cursor)
        cursor.execute('SET FOREIGN_KEY_CHECKS = 0')
        cursor.execute('START TRANSACTION')
        for table, is_delete, statement in _statements(path, meta['columns']):
            if is_delete:
                done.append(table)
                if progress:
                    progress(phase='restoring', table=table, done=len(done) - 1, total=total)
            cursor.execute(statement)
        cursor.execute('COMMIT')
    except BaseException:
        try:
            cursor.execute('ROLLBACK')
        except Exception:  # connection gone: MySQL rolls back on its own
            logger.exception('rollback after a failed restore failed')
        raise
    finally:
        try:
            cursor.execute('SET FOREIGN_KEY_CHECKS = 1')
            cursor.execute("SET time_zone = %s", [_session_time_zone()])
            if sql_mode is not None:
                cursor.execute('SET SESSION sql_mode = %s', [sql_mode])
        except Exception:
            logger.exception('could not reset the session after a restore')
        finally:
            cursor.close()

    result = {
        'restored': backup_id,
        'safetyBackup': safety['id'] if safety else None,
        'tables': len(done),
        'rows': meta['totalRows'],
        'seconds': round(time.monotonic() - started, 1),
        'warnings': check['warnings'],
    }
    logger.warning('backup %s restored by admin %s (safety backup %s)', backup_id, admin_id, result['safetyBackup'])
    return result


_STATEMENT = re.compile(rb'^(?:DELETE FROM|INSERT INTO) `((?:[^`]|``)+)`(?:;$| \()')

# A value in an INSERT, as MySQLdb's literal() writes it: NULL, a number, or a
# quoted string with backslash escapes. Nothing else may appear between the
# values, so a line can hold no second statement, function call or subquery.
# (The string part is written so that a line that does not match fails fast.)
_VALUE = rb"(?:NULL|-?[0-9]+(?:\.[0-9]+)?(?:[eE][-+]?[0-9]+)?|(?:_binary)?'[^'\\]*(?:\\.[^'\\]*)*')"
_ROW = rb'\(' + _VALUE + rb'(?:,' + _VALUE + rb')*\)'
_ROWS = re.compile(_ROW + rb'(?:,' + _ROW + rb')*;')


def _statement_table(statement: bytes) -> str | None:
    match = _STATEMENT.match(statement)
    return match.group(1).replace(b'``', b'`').decode('utf-8', 'replace') if match else None


def _statements(path: Path, columns: dict[str, list[str]]):
    """Yield (table, is_delete, statement) for each statement in a backup file.

    Every line must be exactly what create_backup writes: a control line, a
    ``DELETE FROM`` of a listed table, or an ``INSERT`` into it with the listed
    columns and plain values, after that table's DELETE. Anything else raises
    BackupError, and so does a listed table the file never empties.
    """
    deletes = {b'DELETE FROM ' + _quote(t) + b';': t for t in columns}
    inserts = {t: b'INSERT INTO ' + _quote(t) + b' (' + b','.join(_quote(c) for c in cols) + b') VALUES '
               for t, cols in columns.items()}
    emptied: set[str] = set()
    with gzip.open(path, 'rb') as handle:
        for number, line in _lines(handle):
            statement = line.rstrip(b'\r\n')
            if not statement or statement.startswith(b'--') or statement in _CONTROL_LINES:
                continue
            if statement in deletes:
                emptied.add(deletes[statement])
                yield deletes[statement], True, statement
                continue
            table = _statement_table(statement)
            prefix = inserts.get(table)
            if not (prefix and table in emptied and statement.startswith(prefix)
                    and _ROWS.fullmatch(statement, len(prefix))):
                raise BackupError(f'Line {number} of the backup is not a DELETE or INSERT of the data it lists.')
            yield table, False, statement
    missing = sorted(set(columns) - emptied)
    if missing:
        raise BackupError(f'The backup is incomplete: it has no data for {", ".join(missing[:5])}'
                          f'{" and more" if len(missing) > 5 else ""}.')


def _check_statements(path: Path, columns: dict[str, list[str]]) -> None:
    try:
        for _ in _statements(path, columns):
            pass
    except (OSError, EOFError, zlib.error) as exc:
        raise BackupError(f'The file is damaged: {exc}') from None


def _write_upload(chunks, target: Path, max_bytes: int | None) -> None:
    """Save an uploaded file gzip'd: as it is if it already is, else compressed."""
    total = 0
    with _private_file(target) as raw_file:
        out = None
        for chunk in chunks:
            if not chunk:
                continue
            total += len(chunk)
            if max_bytes is not None and total > max_bytes:
                raise BackupError(f'The file is larger than {max_bytes >> 20} MB.')
            if out is None:
                if chunk.startswith(GZIP_MAGIC):
                    out = raw_file
                elif chunk.startswith(HEADER_PREFIX):  # unpacked to plain SQL after download
                    out = gzip.GzipFile(fileobj=raw_file, mode='wb', compresslevel=6)
                else:
                    raise BackupError('This is not a backup file from this console. Upload a .sql.gz '
                                      'downloaded from the Backups page.')
            out.write(chunk)
        if out is None:
            raise BackupError('The file is empty.')
        if out is not raw_file:
            out.close()  # writes the gzip trailer; raw_file stays open
        raw_file.flush()
        os.fsync(raw_file.fileno())


def store_upload(chunks, *, admin_id=None, max_bytes: int | None = MAX_UPLOAD_BYTES) -> tuple[dict, bool]:
    """Keep a backup file brought from elsewhere: a download, another server.

    ``chunks`` yields the file's bytes, gzip'd as downloaded or unpacked to
    plain SQL. The whole file is checked the way a restore reads it before it
    is kept, so a damaged or altered file is refused here, not at restore time.
    Returns its summary and whether that backup was already here (then nothing
    is added).
    """
    folder = backup_dir()
    partial = folder / f'upload-{os.getpid()}-{time.monotonic_ns()}{SUFFIX}.partial'
    try:
        _write_upload(chunks, partial, max_bytes)
        header, footer = _read_header_footer(partial, 'The file')
        _check_statements(partial, header['tables'])
        identity = (header.get('database'), header.get('createdAt'), footer.get('finishedAt'))
        for existing in list_backups():
            if (existing.get('database'), existing.get('createdAt'), existing.get('finishedAt')) == identity:
                return existing, True
        backup_id = _new_id('uploaded', _parse_iso(header.get('createdAt')))
        final = folder / f'{backup_id}{SUFFIX}'
        os.replace(partial, final)
    except OSError as exc:
        raise BackupError(f'Could not save the file: {exc.strerror or exc}') from None
    finally:
        partial.unlink(missing_ok=True)
    meta = _summary(backup_id, final, header, footer)
    meta['uploadedBy'] = admin_id
    _write_json(folder / f'{backup_id}.json', meta)
    logger.info('backup %s uploaded by admin %s: %s rows from %s',
                backup_id, admin_id, meta['totalRows'], meta['createdAt'])
    return meta, False


def import_file(source: Path) -> str:
    """Keep a backup file from this machine's disk (``db_backup restore FILE``)."""
    try:
        with source.open('rb') as handle:
            meta, _ = store_upload(iter(lambda: handle.read(1 << 20), b''), max_bytes=None)
    except OSError as exc:
        raise BackupError(f'Cannot read {source}: {exc.strerror or exc}') from None
    return meta['id']


# ------------------------------------------------------------------- retention

def prune(retention_days: int | None = None) -> list[str]:
    """Delete backups older than the retention period. The newest one always stays.

    An uploaded backup's age counts from the upload, so one made long ago is
    not deleted before there was a chance to restore it.
    """
    days = retention_days or load_config()['retentionDays']
    cutoff = _now() - timedelta(days=days)
    backups = list_backups()
    deleted = []
    for meta in backups[1:]:
        created = _parse_iso(meta.get('uploadedAt') or meta.get('createdAt'))
        if created and created < cutoff:
            delete_backup(meta['id'])
            deleted.append(meta['id'])
    # Leftovers of a backup that was interrupted.
    for leftover in backup_dir().glob('*.partial'):
        if time.time() - leftover.stat().st_mtime > 86400:
            leftover.unlink(missing_ok=True)
    if deleted:
        logger.info('retention (%s days) deleted %s', days, ', '.join(deleted))
    return deleted


def last_scheduled(backups: list[dict]) -> datetime | None:
    for meta in backups:  # newest first
        if meta['kind'] == 'scheduled':
            return _parse_iso(meta.get('createdAt'))
    return None


def next_due(config: dict, backups: list[dict]) -> datetime | None:
    if not config['enabled']:
        return None
    last = last_scheduled(backups)
    return last + timedelta(hours=config['intervalHours']) if last else _now()


def is_due(config: dict, backups: list[dict]) -> bool:
    due = next_due(config, backups)
    return due is not None and _now() >= due - SCHEDULE_TOLERANCE


# -------------------------------------------------------------------- overview

def overview() -> dict:
    config = load_config()
    backups = list_backups()
    folder = backup_dir()
    usage = shutil.disk_usage(folder)
    due = next_due(config, backups)
    return {
        'database': settings.DATABASES[DB_ALIAS]['NAME'],
        'config': config,
        'intervalChoices': list(INTERVAL_CHOICES),
        'maxRetentionDays': MAX_RETENTION_DAYS,
        'maxUploadBytes': MAX_UPLOAD_BYTES,
        'current': current_operation(),
        'state': {k: v for k, v in load_state().items() if k != 'current'},
        'nextScheduledAt': _iso(due),
        'lastScheduledAt': _iso(last_scheduled(backups)),
        'backups': [public(b) for b in backups],
        'storage': {
            'count': len(backups),
            'bytes': sum(b['sizeBytes'] for b in backups),
            'diskFreeBytes': usage.free,
            'diskTotalBytes': usage.total,
        },
    }


# ---------------------------------------------------------------------- worker

def start_worker(args: list[str], *, action: str, admin_id=None, backup_id=None) -> None:
    """Run ``manage.py db_backup <args>`` in the background and return at once."""
    if current_operation():
        raise BackupError('A backup or restore is already running. Wait for it to finish.')
    update_state(current={
        'action': action,
        'status': 'requested',
        'requestedAt': _iso(_now()),
        'by': admin_id,
        'backupId': backup_id,
    })
    log_dir = Path(getattr(settings, 'LOG_DIR', Path(settings.BASE_DIR) / 'logs'))
    log_dir.mkdir(parents=True, exist_ok=True)
    command = [sys.executable, str(Path(settings.BASE_DIR) / 'manage.py'), 'db_backup', *args]
    if admin_id is not None:
        command += ['--admin-id', str(admin_id)]
    options = {'cwd': str(settings.BASE_DIR), 'stdin': subprocess.DEVNULL}
    if os.name == 'nt':
        options['creationflags'] = subprocess.CREATE_NEW_PROCESS_GROUP | subprocess.DETACHED_PROCESS
    else:
        options['start_new_session'] = True
    _children[:] = [child for child in _children if child.poll() is None]  # reap finished ones
    with open(log_dir / 'db_backups_worker.log', 'ab') as log:
        _children.append(subprocess.Popen(command, stdout=log, stderr=subprocess.STDOUT, **options))
