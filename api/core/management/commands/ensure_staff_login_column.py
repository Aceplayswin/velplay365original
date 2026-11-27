"""Widen users.username so a console email fits.

Feature schema is applied from ``database/init.sql``, not Django migrations,
and deploy never runs SQL. Console accounts sign in with an email stored in
``username``. The original column is ``varchar(50)``, which rejects longer
addresses with MySQL 1406.

    python manage.py ensure_staff_login_column --dry-run
    python manage.py ensure_staff_login_column

Idempotent. Fresh installs already declare varchar(255) in ``database/init.sql``.
"""

from django.core.management.base import BaseCommand
from django.db import connection

TABLE = 'users'
COLUMN = 'username'
TARGET = 255


class Command(BaseCommand):
    help = 'Widen users.username so console emails fit (idempotent).'

    def add_arguments(self, parser):
        parser.add_argument(
            '--dry-run',
            action='store_true',
            help='Report the current width without changing anything.',
        )

    def handle(self, *args, **options):
        with connection.cursor() as cursor:
            cursor.execute(
                '''SELECT character_maximum_length
                     FROM information_schema.columns
                    WHERE table_schema = DATABASE()
                      AND table_name = %s
                      AND column_name = %s''',
                [TABLE, COLUMN],
            )
            row = cursor.fetchone()
            if not row:
                self.stderr.write(
                    f'`{TABLE}.{COLUMN}` does not exist in this database; '
                    'load api/database/init.sql first.'
                )
                return
            width = int(row[0] or 0)
            if width >= TARGET:
                self.stdout.write(self.style.SUCCESS(
                    f'`{TABLE}.{COLUMN}` is already varchar({width}); nothing to do.'
                ))
                return
            statement = (
                f'ALTER TABLE `{TABLE}` MODIFY `{COLUMN}` '
                f'varchar({TARGET}) DEFAULT NULL'
            )
            if options['dry_run']:
                self.stdout.write(f'Would run: {statement}')
                return
            cursor.execute(statement)
        self.stdout.write(self.style.SUCCESS(
            f'`{TABLE}.{COLUMN}` widened to varchar({TARGET}).'
        ))
