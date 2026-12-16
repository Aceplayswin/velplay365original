"""Create the manual wallet adjustment record table (idempotent).

Feature schema is applied from ``database/init.sql``, not Django migrations, so
this creates the table on an existing database. The deploy script
(``.github/deploy/remote-deploy.sh``) runs it on every deploy. After any other
kind of update, run it by hand:

    python manage.py ensure_manual_wallet_adjustments --dry-run
    python manage.py ensure_manual_wallet_adjustments

Until it has run, manual adjustments still go through, but the admin who made
them is only in the admin audit log, so reports show "Not recorded" for them.
The demo database picks the table up on its next schema sync.
"""

from django.core.management.base import BaseCommand
from django.db import connection

TABLE = 'manual_wallet_adjustments'

# Kept identical to the CREATE TABLE in database/init.sql.
CREATE_TABLE = """
CREATE TABLE `manual_wallet_adjustments` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT,
  `transaction_id` bigint unsigned NOT NULL,
  `user_id` bigint unsigned NOT NULL,
  `wallet` varchar(20) NOT NULL,
  `amount` decimal(18,2) NOT NULL,
  `balance_before` decimal(18,2) NOT NULL,
  `balance_after` decimal(18,2) NOT NULL,
  `admin_id` bigint unsigned DEFAULT NULL,
  `admin_label` varchar(255) DEFAULT NULL,
  `source` varchar(20) NOT NULL DEFAULT 'console',
  `ip_address` varchar(45) DEFAULT NULL,
  `created_at` datetime DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uniq_mwa_transaction` (`transaction_id`),
  KEY `idx_mwa_user` (`user_id`,`created_at`),
  KEY `idx_mwa_admin` (`admin_id`),
  KEY `idx_mwa_created` (`created_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci
"""


def table_exists(cursor, table: str) -> bool:
    cursor.execute(
        '''SELECT COUNT(*) FROM information_schema.tables
           WHERE table_schema = DATABASE() AND table_name = %s''',
        [table],
    )
    return bool(cursor.fetchone()[0])


class Command(BaseCommand):
    help = 'Create the manual wallet adjustment record table (idempotent).'

    def add_arguments(self, parser):
        parser.add_argument(
            '--dry-run',
            action='store_true',
            help='Say whether the table would be created without changing anything.',
        )

    def handle(self, *args, **options):
        dry_run = options['dry_run']
        with connection.cursor() as cursor:
            if not table_exists(cursor, 'transactions'):
                self.stderr.write(
                    'Table `transactions` is missing; load api/database/init.sql first.'
                )
                return
            if table_exists(cursor, TABLE):
                self.stdout.write(self.style.SUCCESS(
                    f'Table {TABLE} is already present; nothing to do.'
                ))
                return
            if not dry_run:
                cursor.execute(CREATE_TABLE)
        verb = 'would create' if dry_run else 'created'
        self.stdout.write(self.style.SUCCESS(f'[{verb}] table {TABLE}'))
