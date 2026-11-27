"""Export legacy database log tables to JSON-lines .log files, then drop them."""

from __future__ import annotations

import hashlib
import json
import os
from datetime import datetime, timezone as dt_timezone
from pathlib import Path

from django.conf import settings
from django.core.management.base import BaseCommand, CommandError
from django.core.serializers.json import DjangoJSONEncoder
from django.db import connections

from core.file_log_store import (
    ADMIN_AUDIT,
    AFFILIATE_AUDIT,
    AGENT_AUDIT,
    GAME_CALLBACK,
    LOGIN_HISTORY,
)

LOG_TABLES = (
    ADMIN_AUDIT,
    AFFILIATE_AUDIT,
    AGENT_AUDIT,
    GAME_CALLBACK,
    LOGIN_HISTORY,
    # One-off timezone conversion bookkeeping found in the legacy database.
    'tz_migration_log',
)

JSON_COLUMNS = {
    ADMIN_AUDIT: {'before_value', 'after_value'},
    AFFILIATE_AUDIT: {'before_value', 'after_value'},
    AGENT_AUDIT: {'metadata'},
    GAME_CALLBACK: {'decrypted_payload'},
}


def _archive_row(table, columns, values):
    row = dict(zip(columns, values))
    for name in JSON_COLUMNS.get(table, ()):
        value = row.get(name)
        if isinstance(value, (bytes, bytearray, memoryview)):
            value = bytes(value).decode('utf-8', 'replace')
        if isinstance(value, str):
            try:
                row[name] = json.loads(value)
            except ValueError:
                row[name] = value
    for name, value in row.items():
        if isinstance(value, (bytes, bytearray, memoryview)):
            row[name] = bytes(value).decode('utf-8', 'replace')
    return row


class Command(BaseCommand):
    help = 'Archive database log tables to logs/archive/*.log and optionally drop them.'

    def add_arguments(self, parser):
        parser.add_argument(
            '--database', choices=['all', 'default', 'demo'], default='all',
            help='Database alias to process (default: every configured feature database).',
        )
        parser.add_argument(
            '--drop', action='store_true',
            help='Drop each table only after its archive has been flushed and fsynced.',
        )

    def handle(self, *args, **options):
        aliases = ['default', 'demo'] if options['database'] == 'all' else [options['database']]
        stamp = datetime.now(dt_timezone.utc).strftime('%Y%m%dT%H%M%S%fZ')
        archive_dir = Path(settings.LOG_DIR) / 'archive'
        archive_dir.mkdir(parents=True, exist_ok=True)
        os.chmod(archive_dir, 0o700)

        totals = {}
        for alias in aliases:
            if alias not in connections:
                continue
            try:
                existing = set(connections[alias].introspection.table_names())
            except Exception as exc:
                if alias == 'demo':
                    self.stdout.write(self.style.WARNING(f'demo: skipped ({exc})'))
                    continue
                raise CommandError(f'{alias}: cannot inspect database: {exc}') from exc

            for table in LOG_TABLES:
                if table not in existing:
                    continue
                connection = connections[alias]
                quoted = connection.ops.quote_name(table)
                locked = connection.vendor == 'mysql'
                try:
                    if locked:
                        with connection.cursor() as cursor:
                            cursor.execute(f'LOCK TABLES {quoted} WRITE')
                    count, digest, target = self._archive(alias, table, stamp, archive_dir)
                    totals[f'{alias}.{table}'] = count
                    self.stdout.write(
                        f'{alias}.{table}: archived {count} row(s) to {target.name} '
                        f'sha256={digest}'
                    )
                    if options['drop']:
                        with connection.cursor() as cursor:
                            cursor.execute(f'DROP TABLE {quoted}')
                        self.stdout.write(self.style.SUCCESS(f'{alias}.{table}: dropped'))
                finally:
                    # DROP TABLE releases MySQL table locks implicitly; UNLOCK is
                    # harmless there and essential when this is an archive-only run.
                    if locked:
                        try:
                            with connection.cursor() as cursor:
                                cursor.execute('UNLOCK TABLES')
                        except Exception:
                            pass

        if not totals:
            self.stdout.write('No database log tables found; nothing to archive.')
        elif not options['drop']:
            self.stdout.write(self.style.WARNING(
                'Archive completed without deletion. Re-run with --drop to free database storage.'
            ))

    def _archive(self, alias, table, stamp, archive_dir):
        connection = connections[alias]
        quoted = connection.ops.quote_name(table)
        target = archive_dir / f'{alias}-{table}-{stamp}.log'
        temporary = target.with_suffix('.log.tmp')
        digest = hashlib.sha256()
        count = 0

        with connection.cursor() as cursor, temporary.open('xb') as stream:
            cursor.execute(f'SELECT * FROM {quoted} ORDER BY 1')
            columns = [item[0] for item in cursor.description]
            while True:
                batch = cursor.fetchmany(1000)
                if not batch:
                    break
                for values in batch:
                    row = {
                        'log_type': table,
                        'database': alias,
                        **_archive_row(table, columns, values),
                    }
                    encoded = (
                        json.dumps(row, cls=DjangoJSONEncoder, ensure_ascii=False,
                                   separators=(',', ':')) + '\n'
                    ).encode('utf-8')
                    stream.write(encoded)
                    digest.update(encoded)
                    count += 1
            stream.flush()
            os.fsync(stream.fileno())
        os.chmod(temporary, 0o600)
        temporary.replace(target)
        return count, digest.hexdigest(), target
