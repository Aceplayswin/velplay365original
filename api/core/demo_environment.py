"""The demo environment: a database of its own for demo play.

Demo players used to live in the live ``users`` table behind a ``UserSetting.
is_demo`` flag. Every report, dashboard, export and bonus budget then had to
remember to filter them out, and the ones that forgot counted demo money as
real. Now a demo player — and every wallet, transaction, game session, round,
bonus and log row they produce — is stored in a separate MySQL database with the
same schema. Nothing in the live database knows demo play exists.

How a request ends up there (``core/demo_middleware.py``):

* a demo player's token (``type: demo``) and ``POST /api/v1/auth/demo``;
* the admin console's Demo section, which sends ``X-Data-Env: demo``;
* an aggregator callback from the demo agency account
  (``core/game_services.process_callback``).

Everything else stays on live. The router (``middleware/db_router.py``) and
``tenant_atomic`` follow the per-request alias, so feature code needs no changes
beyond the few places that filtered on ``is_demo`` (``player_scope``).

What is in the demo database:

* **Player data** — owned by demo, never copied anywhere. New rows start at
  ``DEMO_ID_OFFSET`` so a demo id never matches a live one.
* **Catalog and settings** (``MIRROR_TABLES``) — copied from live, so demo
  players see the real site: games, providers, bonuses, banners, payment
  methods, platform settings. Read-only from the console's Demo section; the
  copy is refreshed on a schedule, on demand, and when a new demo session
  starts with a stale copy.
* ``demo_meta`` — bookkeeping, including the marker that identifies the
  database as a demo database. Nothing destructive runs without it.

Not in the demo database: ``EXCLUDED_TABLES`` (affiliate and agent programs,
staff roles, IP rules, notifications, webhook nonces). They are live-only.

The schema is cloned from live with ``SHOW CREATE TABLE`` and kept in step with
it (``sync_schema``), so a column added to live reaches demo on the next sync.

Operator entry points: ``python manage.py demo_db …`` and the admin endpoints
in ``core/demo_views.py``.
"""

from __future__ import annotations

import logging
import re
import threading
import time
from contextlib import contextmanager
from datetime import datetime, timedelta
from decimal import Decimal

from django.conf import settings
from django.db import DatabaseError, connections, transaction
from django.db.models import Count, F, Sum
from django.utils import timezone

from tenants.state import DEMO_DB_ALIAS, LIVE_DB_ALIAS, is_demo_db, use_db

logger = logging.getLogger('demo_environment')

DEMO = DEMO_DB_ALIAS
LIVE = LIVE_DB_ALIAS

# Catalog, content and configuration — copied from live into demo so a demo
# player sees the same site a real one does. Listed parents first. Everything
# not listed here (players, wallets, money, play, partner programs) is
# demo-owned and is never copied in either direction.
MIRROR_TABLES = (
    'game_providers',
    'game_categories',
    'games',
    'bonuses',
    'bonus_providers',
    'bonus_translations',
    'bonus_excluded_affiliates',
    'platform_settings',
    'banners',
    'promotion_posters',
    'faqs',
    'payment_methods',
    'payment_providers',
    'payment_bin_rules',
    'payment_frontend_rules',
)

# Live tables the demo database does not have. The Demo section only covers
# demo players and their money and play; these hold partner programs, staff
# roles and other live-only data, so in demo they would only ever sit empty.
# ``sync_schema`` never creates them. ``affiliate_referrals`` is NOT listed:
# the players list and the ORM's cascade on a player delete both query it.
EXCLUDED_TABLES = frozenset({
    'django_migrations',
    # affiliate program
    'affiliates',
    'affiliate_clicks',
    'affiliate_commission_ledger',
    'affiliate_commission_runs',
    'affiliate_commission_statements',
    'affiliate_creatives',
    'affiliate_extras',
    'affiliate_fraud_flags',
    'affiliate_kyc_documents',
    'affiliate_links',
    'affiliate_login_challenges',
    'affiliate_manager_assignments',
    'affiliate_managers',
    'affiliate_payout_methods',
    'affiliate_payouts',
    'affiliate_player_assignments',
    # agent program
    'agents',
    'agent_settlements',
    'agent_transfers',
    # staff roles (permissions are always read from live)
    'staff_groups',
    'staff_group_permissions',
    # other live-only data
    'blocked_ips',                 # IP rules are read from live
    'notifications',               # affiliate portal feed
    'super_admin_webhook_nonces',  # Super Admin webhooks only reach live
})

# Live columns that are not copied: demo play never needs them. Provider keys
# decrypt real-money callbacks, and those are only ever handled on live.
REDACTED_COLUMNS = {
    'game_providers': ('aes_secret_key',),
}

# Foreign keys from a demo table to a *staff* account. Console staff exist only
# in the live database, so in demo these columns hold a live id with nothing to
# point at; the constraint is dropped from the demo copy of the table.
STAFF_FOREIGN_KEYS = ()

# Foreign keys from a kept demo table to an ``EXCLUDED_TABLES`` table, dropped
# from the demo copy for the same reason: the parent table does not exist.
EXCLUDED_FOREIGN_KEYS = (
    ('affiliate_referrals', 'affiliate_id'),
)

META_TABLE = 'demo_meta'
_MARKER_KEY = 'environment'
_MARKER_VALUE = 'demo'

# MySQL error codes this module reacts to.
_ER_DBACCESS_DENIED = 1044  # Access denied for user to database
_ER_BAD_DB = 1049           # Unknown database
_ER_NO_SUCH_TABLE = 1146    # Table doesn't exist

_NAME_RE = re.compile(r'^[A-Za-z0-9_$-]{1,64}$')


class DemoUnavailable(Exception):
    """Demo play cannot be served right now. ``code`` is machine-readable."""

    def __init__(self, message: str, code: str = 'DEMO_UNAVAILABLE'):
        self.code = code
        super().__init__(message)


# --------------------------------------------------------------------------- #
# Environment helpers
# --------------------------------------------------------------------------- #

def is_enabled() -> bool:
    """Whether the demo database is configured (and not refused)."""
    return bool(getattr(settings, 'DEMO_ENVIRONMENT_ENABLED', False)) and (
        DEMO in settings.DATABASES
    )


def config_error() -> str:
    """Why the demo environment is off, or '' when it is configured."""
    if not getattr(settings, 'DEMO_ENVIRONMENT_ENABLED', False):
        return 'Demo play is turned off (DEMO_ENVIRONMENT=0).'
    return getattr(settings, 'DEMO_DATABASE_ERROR', '') or (
        '' if DEMO in settings.DATABASES else 'The demo database is not configured.'
    )


def database_name() -> str:
    if DEMO in settings.DATABASES:
        return settings.DATABASES[DEMO]['NAME']
    return ''


def player_scope() -> dict:
    """Filter that limits a ``User`` queryset to this environment's players.

    In the demo database every player is a demo player, so nothing is
    filtered. On live, any demo account left from before the split (see
    :func:`purge_live_demo_accounts`) is still kept out of real figures.
    """
    return {} if is_demo_db() else {'usersetting__is_demo': False}


def id_offset() -> int:
    return int(getattr(settings, 'DEMO_ID_OFFSET', 900_000_000))


def demo_agency_configured() -> bool:
    raw = getattr(settings, 'GAME_DEMO_PROVIDER', None) or {}
    return all(raw.get(k) for k in ('AGENCY_UID', 'AES_SECRET_KEY', 'PLAYER_PREFIX', 'SERVER_URL'))


def _require_enabled() -> None:
    if not is_enabled():
        raise DemoUnavailable(config_error() or 'The demo database is not configured.')


def _q(name: str) -> str:
    """Backtick-quote a MySQL identifier."""
    return '`' + str(name).replace('`', '``') + '`'


def _now_iso() -> str:
    return timezone.now().isoformat()


def _parse_iso(value):
    if not value:
        return None
    try:
        parsed = datetime.fromisoformat(str(value))
    except ValueError:
        return None
    if timezone.is_naive(parsed):
        parsed = timezone.make_aware(parsed, timezone.utc)
    return parsed


# --------------------------------------------------------------------------- #
# Connections, locks and isolation
# --------------------------------------------------------------------------- #

def _cursor(alias: str):
    return connections[alias].cursor()


def _db_error_code(exc: Exception):
    args = getattr(exc, 'args', ()) or ()
    return args[0] if args and isinstance(args[0], int) else None


def _reset_connection(alias: str) -> None:
    try:
        connections[alias].close()
    except Exception:  # pragma: no cover - closing a broken connection
        pass


@contextmanager
def _named_lock(name: str, timeout: int = 0):
    """A MySQL named lock held on the live server (shared by every process).

    Yields whether the lock was obtained. Taken on live because the live
    connection always exists — the demo database may not yet.
    """
    key = f"{settings.DATABASES[LIVE]['NAME']}:demo:{name}"[:64]
    got = False
    try:
        with _cursor(LIVE) as c:
            c.execute('SELECT GET_LOCK(%s, %s)', [key, timeout])
            got = (c.fetchone() or [0])[0] == 1
        yield got
    finally:
        if got:
            try:
                with _cursor(LIVE) as c:
                    c.execute('SELECT RELEASE_LOCK(%s)', [key])
            except DatabaseError:  # pragma: no cover - lock dies with the session
                pass


def _identity(alias: str) -> tuple:
    with _cursor(alias) as c:
        c.execute('SELECT @@hostname, @@port, DATABASE()')
        return tuple(c.fetchone())


def assert_isolated() -> None:
    """Refuse to go on unless demo and live are different databases.

    Checked against the servers themselves, not the settings: two spellings of
    one host would get past a settings comparison.
    """
    _require_enabled()
    if _identity(DEMO) == _identity(LIVE):
        raise DemoUnavailable(
            'The demo connection resolves to the live database. Refusing to '
            'touch it: set MYSQL_DEMO_DATABASE to a database of its own.',
            code='DEMO_NOT_ISOLATED',
        )


def _server_connection():
    """A raw connection to the demo server with no database selected."""
    from django.db.backends.mysql.base import Database

    params = connections[DEMO].get_connection_params()
    params.pop('database', None)
    params.pop('db', None)
    return Database.connect(**params)


def _create_database_if_missing() -> bool:
    """Create the demo database. Returns True when it did not exist."""
    name = database_name()
    if not _NAME_RE.match(name):
        raise DemoUnavailable(f'Refusing to create a database named {name!r}.')
    # Match the live database's character set, so copied rows round-trip.
    with _cursor(LIVE) as c:
        c.execute(
            'SELECT DEFAULT_CHARACTER_SET_NAME, DEFAULT_COLLATION_NAME '
            'FROM information_schema.SCHEMATA WHERE SCHEMA_NAME = DATABASE()'
        )
        charset, collation = c.fetchone() or ('utf8mb4', None)
    conn = _server_connection()
    try:
        cur = conn.cursor()
        cur.execute(
            'SELECT 1 FROM information_schema.SCHEMATA WHERE SCHEMA_NAME = %s', [name]
        )
        if cur.fetchone():
            return False
        ddl = f'CREATE DATABASE IF NOT EXISTS {_q(name)} CHARACTER SET {charset}'
        if collation:
            ddl += f' COLLATE {collation}'
        cur.execute(ddl)
        logger.info('created demo database %s', name)
        return True
    finally:
        conn.close()
        # The Django connection may have failed against the missing database.
        _reset_connection(DEMO)


# --------------------------------------------------------------------------- #
# demo_meta: bookkeeping and the demo marker
# --------------------------------------------------------------------------- #

def _ensure_meta_table(c) -> None:
    c.execute(
        f'CREATE TABLE IF NOT EXISTS {_q(META_TABLE)} ('
        '`meta_key` varchar(64) NOT NULL, '
        '`meta_value` text, '
        '`updated_at` datetime DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP, '
        'PRIMARY KEY (`meta_key`)'
        ') ENGINE=InnoDB DEFAULT CHARSET=utf8mb4'
    )


def _read_meta() -> dict:
    with _cursor(DEMO) as c:
        c.execute(f'SELECT meta_key, meta_value FROM {_q(META_TABLE)}')
        return {k: v for k, v in c.fetchall()}


def _write_meta(c, **values) -> None:
    for key, value in values.items():
        c.execute(
            f'INSERT INTO {_q(META_TABLE)} (meta_key, meta_value) VALUES (%s, %s) '
            'ON DUPLICATE KEY UPDATE meta_value = %s',
            [key, None if value is None else str(value), None if value is None else str(value)],
        )


def _probe() -> str:
    """What the demo database looks like right now.

    ``missing`` (no such database), ``empty`` (exists, no tables),
    ``foreign`` (has tables but no demo marker — someone else's database) or
    ``ready``.
    """
    try:
        with _cursor(DEMO) as c:
            c.execute(
                f'SELECT meta_value FROM {_q(META_TABLE)} WHERE meta_key = %s',
                [_MARKER_KEY],
            )
            row = c.fetchone()
        if row and row[0] == _MARKER_VALUE:
            return 'ready'
    except DatabaseError as exc:
        code = _db_error_code(exc)
        _reset_connection(DEMO)
        if code == _ER_BAD_DB:
            return 'missing'
        if code == _ER_DBACCESS_DENIED:
            # A login with grants only on the live database gets this for the
            # demo one whether or not it exists (MySQL hides which), and it
            # could not create it either, so automatic setup cannot help.
            logger.error('no access to the demo database %s: %s', database_name(), exc)
            raise DemoUnavailable(
                f'The MySQL login has no access to the demo database '
                f'{database_name()}. Create it and grant the login access to it '
                '(or set MYSQL_DEMO_USER / MYSQL_DEMO_PASSWORD), then run '
                '`python manage.py demo_db setup`.',
                code='DEMO_ACCESS_DENIED',
            ) from exc
        if code != _ER_NO_SUCH_TABLE:
            raise
    with _cursor(DEMO) as c:
        c.execute(
            'SELECT COUNT(*) FROM information_schema.TABLES '
            'WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME <> %s',
            [META_TABLE],
        )
        has_tables = (c.fetchone() or [0])[0] > 0
    return 'foreign' if has_tables else 'empty'


def _require_marker() -> None:
    """Destructive work only ever runs on a database marked as demo."""
    assert_isolated()
    if _probe() != 'ready':
        raise DemoUnavailable(
            f'{database_name()} is not set up as the demo database. Run '
            '`python manage.py demo_db setup` first.',
            code='DEMO_NOT_SET_UP',
        )


# --------------------------------------------------------------------------- #
# Schema: clone live, keep in step
# --------------------------------------------------------------------------- #

def _tables(alias: str) -> list[str]:
    with _cursor(alias) as c:
        c.execute(
            "SELECT TABLE_NAME FROM information_schema.TABLES "
            "WHERE TABLE_SCHEMA = DATABASE() AND TABLE_TYPE = 'BASE TABLE' "
            "ORDER BY TABLE_NAME"
        )
        return [row[0] for row in c.fetchall()]


def _columns(alias: str) -> dict[str, list[str]]:
    with _cursor(alias) as c:
        c.execute(
            'SELECT TABLE_NAME, COLUMN_NAME FROM information_schema.COLUMNS '
            'WHERE TABLE_SCHEMA = DATABASE() ORDER BY TABLE_NAME, ORDINAL_POSITION'
        )
        out: dict[str, list[str]] = {}
        for table, column in c.fetchall():
            out.setdefault(table, []).append(column)
        return out


def _show_create(alias: str, table: str) -> str:
    with _cursor(alias) as c:
        c.execute(f'SHOW CREATE TABLE {_q(table)}')
        return c.fetchone()[1]


_COLUMN_LINE = re.compile(r'^\s+`(?P<name>(?:[^`]|``)+)`\s')
_INDEX_LINE = re.compile(
    r'^\s+(?P<kind>UNIQUE KEY|KEY|FULLTEXT KEY|SPATIAL KEY)\s+`(?P<name>(?:[^`]|``)+)`'
)


def _ddl_body(ddl: str) -> list[str]:
    lines = ddl.splitlines()
    return [line.rstrip().rstrip(',') for line in lines[1:-1]]


def _column_defs(ddl: str) -> dict[str, str]:
    """Column name -> its definition line, in table order."""
    out = {}
    for line in _ddl_body(ddl):
        m = _COLUMN_LINE.match(line)
        if m:
            out[m.group('name').replace('``', '`')] = line.strip()
    return out


def _index_defs(ddl: str) -> dict[str, str]:
    out = {}
    for line in _ddl_body(ddl):
        m = _INDEX_LINE.match(line)
        if m:
            out[m.group('name').replace('``', '`')] = line.strip()
    return out


def _normalize_column(line: str) -> str:
    # Integer display widths differ between server versions but mean nothing.
    line = re.sub(r'\b(tinyint|smallint|mediumint|int|bigint)\(\d+\)', r'\1', line)
    return re.sub(r'\s+', ' ', line).strip()


def _has_auto_increment(ddl: str) -> bool:
    return any(
        _COLUMN_LINE.match(line) and ' AUTO_INCREMENT' in line for line in _ddl_body(ddl)
    )


def _demo_create_statement(table: str, ddl: str) -> str:
    """Live's CREATE TABLE, made safe and fresh for the demo database."""
    # The live counter means nothing here.
    ddl = re.sub(r'\s+AUTO_INCREMENT=\d+', '', ddl)
    ddl = ddl.replace('CREATE TABLE ', 'CREATE TABLE IF NOT EXISTS ', 1)
    # Demo-owned rows start at the offset, so their ids never match live ones.
    if table not in MIRROR_TABLES and _has_auto_increment(ddl):
        ddl = f'{ddl} AUTO_INCREMENT={id_offset()}'
    return ddl


def _drop_staff_foreign_keys(c) -> list[str]:
    """Drop the foreign keys whose parent table has no demo copy."""
    dropped = []
    for table, column in STAFF_FOREIGN_KEYS + EXCLUDED_FOREIGN_KEYS:
        c.execute(
            'SELECT CONSTRAINT_NAME FROM information_schema.KEY_COLUMN_USAGE '
            'WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = %s AND COLUMN_NAME = %s '
            'AND REFERENCED_TABLE_NAME IS NOT NULL',
            [table, column],
        )
        for (name,) in c.fetchall():
            c.execute(f'ALTER TABLE {_q(table)} DROP FOREIGN KEY {_q(name)}')
            dropped.append(f'{table}.{name}')
    return dropped


def sync_schema() -> dict:
    """Make the demo schema match live: tables, columns and indexes.

    Creates missing tables (with live's foreign keys, except those to staff
    accounts or to excluded tables), adds and alters columns to match, drops
    columns live no longer has, and adds missing indexes. ``EXCLUDED_TABLES``
    are skipped: never created, never altered. Never drops a table. DDL
    commits implicitly in MySQL, so this must not run inside a transaction.
    """
    _require_enabled()
    assert_isolated()
    live_tables = _tables(LIVE)
    demo_tables = set(_tables(DEMO))
    report = {'created': [], 'altered': [], 'droppedForeignKeys': []}
    with _cursor(DEMO) as c:
        c.execute('SET FOREIGN_KEY_CHECKS = 0')
        try:
            _ensure_meta_table(c)
            for table in live_tables:
                if table == META_TABLE or table in EXCLUDED_TABLES:
                    continue
                live_ddl = _show_create(LIVE, table)
                if table not in demo_tables:
                    c.execute(_demo_create_statement(table, live_ddl))
                    report['created'].append(table)
                    continue
                changes = _alter_to_match(c, table, live_ddl, _show_create(DEMO, table))
                if changes:
                    report['altered'].append({'table': table, 'changes': changes})
            report['droppedForeignKeys'] = _drop_staff_foreign_keys(c)
            _write_meta(c, schema_synced_at=_now_iso())
        finally:
            c.execute('SET FOREIGN_KEY_CHECKS = 1')
    if report['created'] or report['altered']:
        logger.info(
            'demo schema synced: %d table(s) created, %d altered',
            len(report['created']), len(report['altered']),
        )
    return report


def _alter_to_match(c, table: str, live_ddl: str, demo_ddl: str) -> list[str]:
    live_cols = _column_defs(live_ddl)
    demo_cols = _column_defs(demo_ddl)
    changes = []
    previous = None
    for name, definition in live_cols.items():
        if name not in demo_cols:
            position = f' AFTER {_q(previous)}' if previous else ' FIRST'
            c.execute(f'ALTER TABLE {_q(table)} ADD COLUMN {definition}{position}')
            changes.append(f'+{name}')
        elif _normalize_column(definition) != _normalize_column(demo_cols[name]):
            c.execute(f'ALTER TABLE {_q(table)} MODIFY COLUMN {definition}')
            changes.append(f'~{name}')
        previous = name
    for name in demo_cols:
        if name not in live_cols:
            c.execute(f'ALTER TABLE {_q(table)} DROP COLUMN {_q(name)}')
            changes.append(f'-{name}')
    demo_indexes = _index_defs(demo_ddl)
    for name, definition in _index_defs(live_ddl).items():
        if name not in demo_indexes:
            c.execute(f'ALTER TABLE {_q(table)} ADD {definition}')
            changes.append(f'+index {name}')
    return changes


# --------------------------------------------------------------------------- #
# Catalog: copy live's catalog and settings into demo
# --------------------------------------------------------------------------- #

def sync_catalog() -> dict:
    """Replace demo's copy of every ``MIRROR_TABLES`` table with live's rows.

    One transaction, so a demo player never sees a half-copied catalog. Rows
    keep their live ids, so references from demo play (a session's game, a
    bonus's provider rule) keep resolving. A reference to a row live has since
    deleted is then cleared, or the row removed, exactly as live's own foreign
    key would have done.
    """
    _require_enabled()
    assert_isolated()
    live_cols = _columns(LIVE)
    demo_cols = _columns(DEMO)
    if any(
        set(live_cols.get(t, ())) - set(demo_cols.get(t, ()))
        for t in MIRROR_TABLES if t in demo_cols
    ) or any(t in live_cols and t not in demo_cols for t in MIRROR_TABLES):
        # Live has columns (or tables) demo lacks: catch the schema up first.
        sync_schema()
        demo_cols = _columns(DEMO)

    tables = [t for t in MIRROR_TABLES if t in live_cols and t in demo_cols]
    copied = {}
    demo = connections[DEMO]
    try:
        with transaction.atomic(using=DEMO):
            with demo.cursor() as dc:
                # Reloaded tables reference each other; checks resume below,
                # before references are repaired, inside the same transaction.
                dc.execute('SET FOREIGN_KEY_CHECKS = 0')
                for table in tables:
                    copied[table] = _copy_table(dc, table, live_cols[table], set(demo_cols[table]))
                dc.execute('SET FOREIGN_KEY_CHECKS = 1')
                repaired = _repair_references(dc, tables)
                _write_meta(
                    dc,
                    catalog_synced_at=_now_iso(),
                    catalog_rows=sum(copied.values()),
                    source_database=settings.DATABASES[LIVE]['NAME'],
                )
    finally:
        try:
            with demo.cursor() as dc:
                dc.execute('SET FOREIGN_KEY_CHECKS = 1')
        except DatabaseError:  # pragma: no cover - the session is gone anyway
            _reset_connection(DEMO)
    logger.info('demo catalog synced: %d rows over %d tables', sum(copied.values()), len(copied))
    return {'tables': copied, 'repaired': repaired, 'syncedAt': _now_iso()}


def _copy_table(dc, table: str, live_columns: list[str], demo_columns: set[str]) -> int:
    columns = [col for col in live_columns if col in demo_columns]
    redacted = set(REDACTED_COLUMNS.get(table, ()))
    col_sql = ', '.join(_q(col) for col in columns)
    with _cursor(LIVE) as lc:
        lc.execute(f'SELECT {col_sql} FROM {_q(table)}')
        rows = lc.fetchall()
    if redacted:
        blank = [i for i, col in enumerate(columns) if col in redacted]
        rows = [
            tuple(None if i in blank else value for i, value in enumerate(row))
            for row in rows
        ]
    dc.execute(f'DELETE FROM {_q(table)}')
    if rows:
        placeholders = ', '.join(['%s'] * len(columns))
        dc.executemany(
            f'INSERT INTO {_q(table)} ({col_sql}) VALUES ({placeholders})', list(rows)
        )
    return len(rows)


def _repair_references(dc, mirrored: list[str]) -> dict:
    """Apply each foreign key's delete rule to demo rows left pointing at a
    catalog row live has deleted (a game, a bonus, a sports event)."""
    if not mirrored:
        return {}
    marks = ', '.join(['%s'] * len(mirrored))
    dc.execute(
        'SELECT k.TABLE_NAME, k.COLUMN_NAME, k.REFERENCED_TABLE_NAME, '
        'k.REFERENCED_COLUMN_NAME, r.DELETE_RULE, col.IS_NULLABLE '
        'FROM information_schema.KEY_COLUMN_USAGE k '
        'JOIN information_schema.REFERENTIAL_CONSTRAINTS r '
        '  ON r.CONSTRAINT_SCHEMA = k.CONSTRAINT_SCHEMA '
        ' AND r.CONSTRAINT_NAME = k.CONSTRAINT_NAME AND r.TABLE_NAME = k.TABLE_NAME '
        'JOIN information_schema.COLUMNS col '
        '  ON col.TABLE_SCHEMA = k.TABLE_SCHEMA AND col.TABLE_NAME = k.TABLE_NAME '
        ' AND col.COLUMN_NAME = k.COLUMN_NAME '
        f'WHERE k.TABLE_SCHEMA = DATABASE() AND k.REFERENCED_TABLE_NAME IN ({marks})',
        list(mirrored),
    )
    repaired = {}
    for child, column, parent, parent_column, rule, nullable in dc.fetchall():
        if child in mirrored:
            continue  # both ends were just copied from live, so they agree
        orphan = (
            f'{_q(column)} IS NOT NULL AND NOT EXISTS ('
            f'SELECT 1 FROM {_q(parent)} p WHERE p.{_q(parent_column)} = {_q(child)}.{_q(column)})'
        )
        if rule == 'CASCADE':
            dc.execute(f'DELETE FROM {_q(child)} WHERE {orphan}')
        elif nullable == 'YES':
            dc.execute(f'UPDATE {_q(child)} SET {_q(column)} = NULL WHERE {orphan}')
        else:
            continue
        if dc.rowcount:
            repaired[f'{child}.{column}'] = dc.rowcount
    return repaired


# --------------------------------------------------------------------------- #
# Setup and readiness
# --------------------------------------------------------------------------- #

def setup() -> dict:
    """Create (if needed) and fill the demo database. Safe to re-run.

    Refuses a database that already has tables but no demo marker: that is not
    an empty database waiting to become demo, it is somebody's data.
    """
    _require_enabled()
    with _named_lock('setup', timeout=60) as got:
        if not got:
            raise DemoUnavailable('Demo setup is already running. Try again in a minute.')
        created = _create_database_if_missing()
        assert_isolated()
        state = _probe()
        if state == 'foreign':
            raise DemoUnavailable(
                f'{database_name()} already contains tables and is not a demo '
                'database. Refusing to use it: set MYSQL_DEMO_DATABASE to a new name.',
                code='DEMO_NOT_ISOLATED',
            )
        if state != 'ready':
            # Claim the (empty) database before creating anything in it, so a
            # setup interrupted half way is resumed by the next run rather than
            # refused as somebody else's database.
            with _cursor(DEMO) as c:
                _ensure_meta_table(c)
                _write_meta(
                    c,
                    **{_MARKER_KEY: _MARKER_VALUE},
                    created_at=_now_iso(),
                    id_offset=id_offset(),
                )
        schema = sync_schema()
        catalog = sync_catalog()
    _mark_ready()
    return {
        'database': database_name(),
        'createdDatabase': created,
        'schema': schema,
        'catalog': catalog,
    }


def sync() -> dict:
    """Schema first, then catalog: what "Sync from live" does."""
    _require_marker()
    with _named_lock('sync', timeout=30) as got:
        if not got:
            raise DemoUnavailable('A demo sync is already running. Try again shortly.')
        schema = sync_schema()
        catalog = sync_catalog()
    return {'schema': schema, 'catalog': catalog}


# Per-process memo of "the demo database was ready a moment ago", so a demo
# request does not re-probe on every hit.
_READY_TTL = 60.0
_SETUP_RETRY_SECONDS = 60.0
_ready_until = 0.0
_setup_failed_at = 0.0
_ready_lock = threading.Lock()


def _mark_ready() -> None:
    global _ready_until
    _ready_until = time.monotonic() + _READY_TTL


def forget_readiness() -> None:
    global _ready_until
    _ready_until = 0.0


def catalog_age_seconds() -> float | None:
    synced = _parse_iso(_read_meta().get('catalog_synced_at'))
    if not synced:
        return None
    return (timezone.now() - synced).total_seconds()


def ensure_ready(*, refresh_catalog: bool = False) -> None:
    """Make sure demo requests have a database to land on.

    Creates the demo database on first use when ``DEMO_AUTO_SETUP`` allows.
    With ``refresh_catalog`` (a new demo session starting), a catalog copy
    older than ``DEMO_CATALOG_MAX_AGE`` is refreshed first — unless another
    process is already doing it, in which case the current copy is used.
    """
    global _setup_failed_at
    _require_enabled()
    if time.monotonic() < _ready_until and not refresh_catalog:
        return
    with _ready_lock:
        try:
            state = _probe()
        except DatabaseError as exc:
            logger.exception('demo database unreachable')
            raise DemoUnavailable('The demo database is unreachable right now.') from exc
        if state == 'foreign':
            raise DemoUnavailable(
                f'{database_name()} is not a demo database.', code='DEMO_NOT_ISOLATED',
            )
        if state != 'ready':
            if not getattr(settings, 'DEMO_AUTO_SETUP', True):
                raise DemoUnavailable(
                    'The demo database is not set up yet. Run `python manage.py demo_db setup`.',
                    code='DEMO_NOT_SET_UP',
                )
            if time.monotonic() - _setup_failed_at < _SETUP_RETRY_SECONDS:
                raise DemoUnavailable(
                    'The demo database is not set up yet.', code='DEMO_NOT_SET_UP',
                )
            try:
                setup()
            except Exception as exc:
                _setup_failed_at = time.monotonic()
                logger.exception('automatic demo setup failed')
                raise DemoUnavailable(
                    'The demo database could not be set up automatically. Run '
                    '`python manage.py demo_db setup` with a MySQL login that may '
                    'create databases.',
                    code='DEMO_NOT_SET_UP',
                ) from exc
            return
        if refresh_catalog:
            age = catalog_age_seconds()
            if age is None or age > getattr(settings, 'DEMO_CATALOG_MAX_AGE', 300):
                try:
                    with _named_lock('sync', timeout=0) as got:
                        if got:
                            sync_catalog()
                except Exception:
                    # A stale catalog is better than no demo at all.
                    logger.exception('demo catalog refresh failed; serving the current copy')
        _mark_ready()


# --------------------------------------------------------------------------- #
# Maintenance
# --------------------------------------------------------------------------- #

def _delete_players(alias: str, user_ids: list[int]) -> dict:
    """Delete accounts and everything that hangs off them, on one database."""
    from core.models import User

    deleted, failed = 0, []
    for start in range(0, len(user_ids), 200):
        chunk = user_ids[start:start + 200]
        try:
            with transaction.atomic(using=alias):
                User.objects.using(alias).filter(id__in=chunk).delete()
            deleted += len(chunk)
        except Exception as exc:  # one blocked row must not stop the rest
            logger.exception('could not delete accounts %s..%s on %s', chunk[0], chunk[-1], alias)
            failed.append({'from': chunk[0], 'to': chunk[-1], 'error': str(exc)})
    return {'deleted': deleted, 'failed': failed}


def cleanup_expired_guests(older_than_hours: int = 24, dry_run: bool = False) -> dict:
    """Delete guest demo sessions that ended more than ``older_than_hours`` ago.

    Only guest sessions (``POST /auth/demo``) expire; demo accounts created
    from the console have no expiry and are kept.
    """
    from core.models import UserSetting

    _require_marker()
    cutoff = timezone.now() - timedelta(hours=max(0, int(older_than_hours)))
    ids = list(
        UserSetting.objects.using(DEMO)
        .filter(demo_expires_at__isnull=False, demo_expires_at__lt=cutoff)
        .values_list('user_id', flat=True)
    )
    if dry_run:
        return {'matched': len(ids), 'deleted': 0, 'failed': [], 'dryRun': True}
    result = _delete_players(DEMO, ids)
    logger.info('demo cleanup: %d expired guest(s) deleted', result['deleted'])
    return {'matched': len(ids), **result, 'dryRun': False}


def reset() -> dict:
    """Empty every demo-owned table: all demo players and all their activity.

    The catalog copy and the demo marker stay, so demo play keeps working
    straight away; ids restart at the offset.
    """
    _require_marker()
    emptied = {}
    with _cursor(DEMO) as c:
        c.execute('SET FOREIGN_KEY_CHECKS = 0')
        try:
            for table in _tables(DEMO):
                if table in MIRROR_TABLES or table == META_TABLE:
                    continue
                c.execute(f'SELECT COUNT(*) FROM {_q(table)}')
                count = (c.fetchone() or [0])[0]
                if not count:
                    continue
                c.execute(f'TRUNCATE TABLE {_q(table)}')
                if _has_auto_increment(_show_create(DEMO, table)):
                    c.execute(f'ALTER TABLE {_q(table)} AUTO_INCREMENT = {id_offset()}')
                emptied[table] = count
            _write_meta(c, reset_at=_now_iso())
        finally:
            c.execute('SET FOREIGN_KEY_CHECKS = 1')
    logger.warning('demo database reset: %d row(s) over %d table(s)',
                   sum(emptied.values()), len(emptied))
    return {'tables': emptied, 'rows': sum(emptied.values())}


def live_demo_accounts():
    """Guest demo accounts still sitting in the live database.

    From before demo play moved to its own database. Matched narrowly: flagged
    demo, a generated ``DEMO_`` username, and no phone or password — which only
    the old guest sign-up ever produced.
    """
    from core.models import User

    return User.objects.using(LIVE).filter(
        role=User.Role.USER,
        usersetting__is_demo=True,
        username__startswith='DEMO_',
        phone__isnull=True,
        password_hash__isnull=True,
    )


def purge_live_demo_accounts(dry_run: bool = True) -> dict:
    """Remove the leftover guest demo accounts (and their play) from live."""
    from core.models import GameRound, GameSession, Transaction

    qs = live_demo_accounts()
    ids = list(qs.values_list('id', flat=True))
    summary = {
        'accounts': len(ids),
        'transactions': Transaction.objects.using(LIVE).filter(user_id__in=ids).count(),
        'sessions': GameSession.objects.using(LIVE).filter(user_id__in=ids).count(),
        'rounds': GameRound.objects.using(LIVE).filter(user_id__in=ids).count(),
        'dryRun': dry_run,
    }
    if dry_run or not ids:
        return {**summary, 'deleted': 0, 'failed': []}
    result = _delete_players(LIVE, ids)
    logger.warning('purged %d legacy demo account(s) from live', result['deleted'])
    return {**summary, **result}


# --------------------------------------------------------------------------- #
# Status, for the console's Demo section
# --------------------------------------------------------------------------- #

def _money(value) -> float:
    return float(value or Decimal('0'))


def _stats() -> dict:
    from core.models import GameRound, GameSession, Transaction, User, Wallet

    now = timezone.now()
    with use_db(DEMO):
        players = User.objects.filter(role=User.Role.USER)
        guests = players.filter(usersetting__demo_expires_at__isnull=False)
        tx = Transaction.objects.all()
        completed = tx.filter(status=Transaction.Status.COMPLETED)
        rounds = GameRound.objects.aggregate(
            count=Count('id'), bet=Sum('bet_amount'), win=Sum('win_amount'),
        )
        wallets = Wallet.objects.aggregate(
            main=Sum('main_balance'), bonus=Sum('bonus_balance'),
        )
        recent = [
            {
                'id': u.id,
                'username': u.username,
                'full_name': u.full_name,
                'guest': u.demo_expires_at is not None,
                'expires_at': u.demo_expires_at.isoformat() if u.demo_expires_at else None,
                'active': u.demo_expires_at is None or u.demo_expires_at > now,
                'balance': _money(u.main_balance) + _money(u.bonus_balance),
                'created_at': u.created_at.isoformat() if u.created_at else None,
            }
            for u in players.annotate(
                demo_expires_at=F('usersetting__demo_expires_at'),
                main_balance=F('wallet__main_balance'),
                bonus_balance=F('wallet__bonus_balance'),
            ).order_by('-id')[:8]
        ]
        bet, win = _money(rounds['bet']), _money(rounds['win'])
        return {
            'players': players.count(),
            'guests': guests.count(),
            'activeGuests': guests.filter(usersetting__demo_expires_at__gt=now).count(),
            'consoleAccounts': players.filter(usersetting__demo_expires_at__isnull=True).count(),
            'newToday': players.filter(created_at__gte=now - timedelta(hours=24)).count(),
            'walletBalance': _money(wallets['main']) + _money(wallets['bonus']),
            'deposits': {
                'count': tx.filter(type=Transaction.TxType.DEPOSIT).count(),
                'completed': _money(completed.filter(
                    type=Transaction.TxType.DEPOSIT).aggregate(t=Sum('amount'))['t']),
                'pending': tx.filter(
                    type=Transaction.TxType.DEPOSIT,
                    status__in=(Transaction.Status.PENDING, Transaction.Status.PROCESSING),
                ).count(),
            },
            'withdrawals': {
                'count': tx.filter(type=Transaction.TxType.WITHDRAWAL).count(),
                'completed': _money(completed.filter(
                    type=Transaction.TxType.WITHDRAWAL).aggregate(t=Sum('amount'))['t']),
                'pending': tx.filter(
                    type=Transaction.TxType.WITHDRAWAL,
                    status__in=(Transaction.Status.PENDING, Transaction.Status.PROCESSING),
                ).count(),
            },
            'play': {
                'sessions': GameSession.objects.count(),
                'rounds': rounds['count'] or 0,
                'pendingRounds': GameRound.objects.filter(
                    settle_status=GameRound.SettleStatus.PENDING).count(),
                'totalBet': bet,
                'totalWin': win,
                'ggr': bet - win,
            },
            'recentPlayers': recent,
        }


def status() -> dict:
    """Everything the Demo section's home page shows about the environment."""
    out = {
        'enabled': is_enabled(),
        'configError': config_error(),
        'database': database_name(),
        'liveDatabase': settings.DATABASES[LIVE]['NAME'],
        'idOffset': id_offset(),
        'catalogMaxAge': getattr(settings, 'DEMO_CATALOG_MAX_AGE', 300),
        'autoSetup': bool(getattr(settings, 'DEMO_AUTO_SETUP', True)),
        'demoAgencyConfigured': demo_agency_configured(),
        'mirroredTables': list(MIRROR_TABLES),
        'state': 'disabled',
        'error': None,
        'meta': {},
        'catalogStale': None,
        'stats': None,
        'legacyLiveDemoAccounts': None,
    }
    try:
        out['legacyLiveDemoAccounts'] = live_demo_accounts().count()
    except DatabaseError:
        logger.exception('could not count legacy demo accounts on live')
    if not out['enabled']:
        return out
    try:
        out['state'] = _probe()
        if out['state'] == 'ready':
            assert_isolated()
            meta = _read_meta()
            out['meta'] = {
                'createdAt': meta.get('created_at'),
                'schemaSyncedAt': meta.get('schema_synced_at'),
                'catalogSyncedAt': meta.get('catalog_synced_at'),
                'catalogRows': int(meta['catalog_rows']) if meta.get('catalog_rows') else None,
                'resetAt': meta.get('reset_at'),
                'sourceDatabase': meta.get('source_database'),
            }
            age = catalog_age_seconds()
            out['catalogStale'] = age is None or age > out['catalogMaxAge']
            out['stats'] = _stats()
    except DemoUnavailable as exc:
        out['state'], out['error'] = 'error', str(exc)
    except DatabaseError as exc:
        logger.exception('demo status failed')
        out['state'], out['error'] = 'error', f'Demo database error: {exc}'
    return out
