"""Add ``bonuses.affiliate_rule`` when the database lacks it (idempotent).

The bonus affiliate filter can either bar the selected affiliates' players
(``exclude``, the original behaviour) or admit only them (``include``). The list
itself stays in ``bonus_excluded_affiliates``; this column says how to read it.

Every ORM read of ``bonuses`` selects this column, so a database without it
breaks the promotions list, the player's Bonus page and the admin Bonuses
screen. deploy.ps1 runs this on every API deploy:

    python manage.py ensure_bonus_affiliate_rule --dry-run
    python manage.py ensure_bonus_affiliate_rule

Fresh installs already have the column in ``database/init.sql``.
"""

from django.core.management.base import BaseCommand
from django.db import connection

TABLE = 'bonuses'
COLUMN = 'affiliate_rule'
DDL = "varchar(10) NOT NULL DEFAULT 'exclude'"
ANCHOR = 'affiliate_id'


def existing_columns(cursor) -> set[str]:
    cursor.execute(
        '''SELECT column_name FROM information_schema.columns
           WHERE table_schema = DATABASE() AND table_name = %s''',
        [TABLE],
    )
    return {row[0] for row in cursor.fetchall()}


class Command(BaseCommand):
    help = 'Add bonuses.affiliate_rule if it is missing (idempotent).'

    def add_arguments(self, parser):
        parser.add_argument(
            '--dry-run',
            action='store_true',
            help='Show the statement without running it.',
        )

    def handle(self, *args, **options):
        with connection.cursor() as cursor:
            present = existing_columns(cursor)
            if not present:
                self.stderr.write(
                    f'Table `{TABLE}` does not exist in this database; load '
                    'api/database/init.sql first.'
                )
                return
            if COLUMN in present:
                self.stdout.write(self.style.SUCCESS(
                    f'`{TABLE}.{COLUMN}` already exists; nothing to do.'
                ))
                return

            # Constants only, never user input, so formatting is safe here.
            statement = f'ALTER TABLE `{TABLE}` ADD COLUMN `{COLUMN}` {DDL}'
            if ANCHOR in present:
                statement += f' AFTER `{ANCHOR}`'
            if options['dry_run']:
                self.stdout.write(f'[dry-run] {statement}')
                return
            cursor.execute(statement)
        self.stdout.write(self.style.SUCCESS(f'Added `{TABLE}.{COLUMN}`.'))
