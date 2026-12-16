"""Create the schema the affiliate portal extensions need (idempotent).

Same approach as ``ensure_affiliate_qualification_columns``: the schema lives in
``database/init.sql`` and deploys never run SQL, so this heals an existing
database from Python:

    python manage.py ensure_affiliate_extras --dry-run
    python manage.py ensure_affiliate_extras

It touches nothing that already exists. It only

* creates the ``affiliate_extras`` table (per-affiliate settings: revenue-share
  basis, settlement cycle, tier lock and website), or adds any of its columns
  that a database created earlier lacks;
* adds ``net_deposit`` to ``affiliate_commission_ledger.base_kind`` so a
  net-deposit revenue share can be labelled truthfully. Existing enum values
  are kept in their original order, so stored rows are unaffected.

Until it has run, the portal extensions fall back to defaults and the
commission engine behaves exactly as before.
"""

from django.core.management.base import BaseCommand
from django.db import connection

CREATE_EXTRAS = """
CREATE TABLE `affiliate_extras` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT,
  `affiliate_id` bigint unsigned NOT NULL,
  `revshare_basis` varchar(20) NOT NULL DEFAULT 'ngr',
  `settlement_cycle` varchar(20) NOT NULL DEFAULT 'default',
  `settlement_days` varchar(100) DEFAULT NULL,
  `tier_locked` tinyint(1) NOT NULL DEFAULT '0',
  `website` varchar(255) DEFAULT NULL,
  `transactions_export` tinyint(1) DEFAULT NULL,
  `created_at` datetime DEFAULT CURRENT_TIMESTAMP,
  `updated_at` datetime DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_affiliate_extras_affiliate` (`affiliate_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci
"""

BASE_KIND_ENUM = "enum('ngr','ftd','network_commission','manual','net_deposit') NOT NULL"


def table_exists(cursor, table: str) -> bool:
    cursor.execute(
        '''SELECT COUNT(*) FROM information_schema.tables
           WHERE table_schema = DATABASE() AND table_name = %s''',
        [table],
    )
    return bool(cursor.fetchone()[0])


# Columns added to affiliate_extras after it first shipped: (name, DDL, anchor).
LATE_COLUMNS = (
    ('settlement_cycle', "varchar(20) NOT NULL DEFAULT 'default'", 'revshare_basis'),
    ('settlement_days', 'varchar(100) DEFAULT NULL', 'settlement_cycle'),
    # NULL follows the programme's transaction-report export switch.
    ('transactions_export', 'tinyint(1) DEFAULT NULL', 'website'),
)


def column_type(cursor, table: str, column: str) -> str | None:
    cursor.execute(
        '''SELECT column_type FROM information_schema.columns
           WHERE table_schema = DATABASE() AND table_name = %s AND column_name = %s''',
        [table, column],
    )
    row = cursor.fetchone()
    return row[0] if row else None


class Command(BaseCommand):
    help = 'Create affiliate_extras and extend the ledger base_kind enum (idempotent).'

    def add_arguments(self, parser):
        parser.add_argument(
            '--dry-run',
            action='store_true',
            help='List the changes that would be made without changing anything.',
        )

    def handle(self, *args, **options):
        dry_run = options['dry_run']
        changes = []
        with connection.cursor() as cursor:
            if not table_exists(cursor, 'affiliate_extras'):
                changes.append('create table affiliate_extras')
                if not dry_run:
                    cursor.execute(CREATE_EXTRAS)
            else:
                for name, ddl, anchor in LATE_COLUMNS:
                    if column_type(cursor, 'affiliate_extras', name) is None:
                        changes.append(f'add column affiliate_extras.{name}')
                        if not dry_run:
                            cursor.execute(
                                f'ALTER TABLE `affiliate_extras` ADD COLUMN `{name}` {ddl} '
                                f'AFTER `{anchor}`'
                            )

            current = column_type(cursor, 'affiliate_commission_ledger', 'base_kind')
            if current is None:
                self.stderr.write(
                    'Table `affiliate_commission_ledger` is missing; load '
                    'api/database/init.sql first.'
                )
            elif current.startswith('enum(') and "'net_deposit'" not in current:
                changes.append("add 'net_deposit' to affiliate_commission_ledger.base_kind")
                if not dry_run:
                    cursor.execute(
                        'ALTER TABLE `affiliate_commission_ledger` '
                        f'MODIFY COLUMN `base_kind` {BASE_KIND_ENUM}'
                    )

        if not changes:
            self.stdout.write(self.style.SUCCESS(
                'Affiliate extension schema is already present; nothing to do.'
            ))
            return
        verb = 'would apply' if dry_run else 'applied'
        for change in changes:
            self.stdout.write(f'[{verb}] {change}')
        self.stdout.write(self.style.SUCCESS(f'{len(changes)} change(s) {verb}.'))
