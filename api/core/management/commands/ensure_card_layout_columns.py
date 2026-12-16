"""Add the card layout columns to ``banners`` and ``promotion_posters``.

Home banners and promotion posters can be drawn as the image alone
(``poster``, the original look) or split, with the image on one side and a
heading, description and button on the other (``image_left`` /
``image_right``). The admin picks this per item. Each table needs:

    layout       varchar(20) NOT NULL DEFAULT 'poster'
    description  text
    button_text  varchar(60)

Every ORM read of these tables selects them, so a database without them
breaks the home carousel, the /promotions page and both admin screens with
"Unknown column". .github/deploy/remote-deploy.sh runs this on every deploy:

    python manage.py ensure_card_layout_columns --dry-run
    python manage.py ensure_card_layout_columns

Idempotent: it reads information_schema and adds only what is missing.
Existing rows get layout 'poster', so they look exactly as before.
Fresh installs already have these columns in ``database/init.sql``.
"""

from django.core.management.base import BaseCommand
from django.db import connection

TABLES = ('banners', 'promotion_posters')

# (column, DDL, preferred anchor) — types match api/database/init.sql.
EXPECTED_COLUMNS = (
    ('layout', "varchar(20) NOT NULL DEFAULT 'poster'", 'link_url'),
    ('description', 'text', 'layout'),
    ('button_text', 'varchar(60) DEFAULT NULL', 'description'),
)


def existing_columns(cursor, table: str) -> set[str]:
    cursor.execute(
        '''SELECT column_name FROM information_schema.columns
           WHERE table_schema = DATABASE() AND table_name = %s''',
        [table],
    )
    return {row[0] for row in cursor.fetchall()}


class Command(BaseCommand):
    help = 'Add missing layout/description/button_text columns to banners and promotion_posters (idempotent).'

    def add_arguments(self, parser):
        parser.add_argument(
            '--dry-run',
            action='store_true',
            help='List the columns that would be added without changing anything.',
        )

    def handle(self, *args, **options):
        dry_run = options['dry_run']
        verb = 'would add' if dry_run else 'added'
        with connection.cursor() as cursor:
            for table in TABLES:
                present = existing_columns(cursor, table)
                if not present:
                    self.stderr.write(
                        f'Table `{table}` does not exist in this database; load '
                        'api/database/init.sql first.'
                    )
                    continue

                missing = [c for c in EXPECTED_COLUMNS if c[0] not in present]
                if not missing:
                    self.stdout.write(self.style.SUCCESS(
                        f'`{table}` already has every expected column; nothing to do.'
                    ))
                    continue

                for name, ddl, anchor in missing:
                    # Constants only, never user input, so formatting is safe here.
                    statement = f'ALTER TABLE `{table}` ADD COLUMN `{name}` {ddl}'
                    if anchor in present:
                        statement += f' AFTER `{anchor}`'
                    present.add(name)
                    if dry_run:
                        self.stdout.write(f'[dry-run] would add `{table}.{name}`: {statement}')
                        continue
                    cursor.execute(statement)
                    self.stdout.write(f'Added `{table}.{name}`')

                self.stdout.write(self.style.SUCCESS(
                    f'{len(missing)} column(s) {verb} on `{table}`: '
                    + ', '.join(c[0] for c in missing)
                ))
