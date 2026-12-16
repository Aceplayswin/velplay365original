"""Create the affiliate commission statements table (idempotent).

Feature schema is applied from ``database/init.sql``, not Django migrations, so
this creates the table on an existing database. The deploy script
(``.github/deploy/remote-deploy.sh``) runs it on every deploy. After any other
kind of update, run it by hand:

    python manage.py ensure_affiliate_commission_statements --dry-run
    python manage.py ensure_affiliate_commission_statements

The table keeps the per-period breakdown of each affiliate's revenue share
(GGR, bonuses, provider fees, payment costs, NGR, rate, commission). Until it
exists the commission engine still pays commission correctly; it only cannot
keep the breakdown, and the Statements screens say the table is missing.
"""

from django.core.management.base import BaseCommand
from django.db import connection

TABLE = 'affiliate_commission_statements'

# Kept identical to the CREATE TABLE in database/init.sql.
CREATE_TABLE = """
CREATE TABLE `affiliate_commission_statements` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT,
  `affiliate_id` bigint unsigned NOT NULL,
  `period_start` date NOT NULL,
  `period_end` date NOT NULL,
  `through_date` date NOT NULL,
  `cycle` varchar(20) NOT NULL DEFAULT 'default',
  `basis` varchar(20) NOT NULL DEFAULT 'ngr',
  `players` int NOT NULL DEFAULT '0',
  `stakes` decimal(18,2) NOT NULL DEFAULT '0.00',
  `wins` decimal(18,2) NOT NULL DEFAULT '0.00',
  `ggr` decimal(18,2) NOT NULL DEFAULT '0.00',
  `bonus_cost` decimal(18,2) NOT NULL DEFAULT '0.00',
  `provider_fees` decimal(18,2) NOT NULL DEFAULT '0.00',
  `payment_costs` decimal(18,2) NOT NULL DEFAULT '0.00',
  `deposits` decimal(18,2) NOT NULL DEFAULT '0.00',
  `withdrawals` decimal(18,2) NOT NULL DEFAULT '0.00',
  `ngr` decimal(18,2) NOT NULL DEFAULT '0.00',
  `rate` decimal(6,2) NOT NULL DEFAULT '0.00',
  `commission` decimal(18,2) NOT NULL DEFAULT '0.00',
  `settled_amount` decimal(18,2) NOT NULL DEFAULT '0.00',
  `posted_amount` decimal(18,2) NOT NULL DEFAULT '0.00',
  `override_amount` decimal(18,2) NOT NULL DEFAULT '0.00',
  `details` json DEFAULT NULL,
  `run_id` bigint unsigned DEFAULT NULL,
  `created_at` datetime DEFAULT CURRENT_TIMESTAMP,
  `updated_at` datetime DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uniq_acs_affiliate_period` (`affiliate_id`,`period_start`),
  KEY `idx_acs_period` (`period_start`)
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
    help = 'Create the affiliate commission statements table (idempotent).'

    def add_arguments(self, parser):
        parser.add_argument(
            '--dry-run',
            action='store_true',
            help='Say whether the table would be created without changing anything.',
        )

    def handle(self, *args, **options):
        dry_run = options['dry_run']
        with connection.cursor() as cursor:
            if not table_exists(cursor, 'affiliate_commission_ledger'):
                self.stderr.write(
                    'Table `affiliate_commission_ledger` is missing; load '
                    'api/database/init.sql first.'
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
