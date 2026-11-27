"""Create the affiliate manager tables (idempotent).

Feature schema is applied from ``database/init.sql``, not Django migrations, so
this creates the tables on an existing database. ``deploy.ps1`` runs it whenever it
deploys the api. ``deploy.sh`` does not, so run it by hand after that script:

    python manage.py ensure_affiliate_managers --dry-run
    python manage.py ensure_affiliate_managers

It creates the two tables when absent and adds manager-commission columns to an
older ``affiliate_managers`` table. Both operations are idempotent.
"""

from django.core.management.base import BaseCommand
from django.db import connection

# Order matters: assignments has a foreign key to managers.
TABLES = (
    ('affiliate_managers', """
CREATE TABLE `affiliate_managers` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT,
  `login_id` varchar(100) NOT NULL,
  `name` varchar(100) NOT NULL,
  `email` varchar(255) DEFAULT NULL,
  `phone` varchar(20) DEFAULT NULL,
  `password_hash` varchar(255) NOT NULL,
  `status` varchar(20) NOT NULL DEFAULT 'active',
  `commission_model` varchar(40) NOT NULL DEFAULT 'none',
  `commission_rate` decimal(5,2) NOT NULL DEFAULT '0.00',
  `active_session_id` varchar(64) DEFAULT NULL,
  `last_login_at` datetime DEFAULT NULL,
  `created_by` bigint unsigned DEFAULT NULL,
  `created_at` datetime DEFAULT CURRENT_TIMESTAMP,
  `updated_at` datetime DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_affiliate_managers_login` (`login_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci
"""),
    ('affiliate_manager_assignments', """
CREATE TABLE `affiliate_manager_assignments` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT,
  `manager_id` bigint unsigned NOT NULL,
  `affiliate_id` bigint unsigned NOT NULL,
  `assigned_by` bigint unsigned DEFAULT NULL,
  `assigned_at` datetime DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_ama_affiliate` (`affiliate_id`),
  KEY `idx_ama_manager` (`manager_id`),
  CONSTRAINT `fk_ama_manager` FOREIGN KEY (`manager_id`) REFERENCES `affiliate_managers` (`id`) ON DELETE CASCADE,
  CONSTRAINT `fk_ama_affiliate` FOREIGN KEY (`affiliate_id`) REFERENCES `affiliates` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci
"""),
)


def table_exists(cursor, table: str) -> bool:
    cursor.execute(
        '''SELECT COUNT(*) FROM information_schema.tables
           WHERE table_schema = DATABASE() AND table_name = %s''',
        [table],
    )
    return bool(cursor.fetchone()[0])


def column_exists(cursor, table: str, column: str) -> bool:
    cursor.execute(
        '''SELECT COUNT(*) FROM information_schema.columns
           WHERE table_schema = DATABASE() AND table_name = %s AND column_name = %s''',
        [table, column],
    )
    return bool(cursor.fetchone()[0])


COMMISSION_COLUMNS = (
    ('commission_model', "varchar(40) NOT NULL DEFAULT 'none'"),
    ('commission_rate', "decimal(5,2) NOT NULL DEFAULT '0.00'"),
)


class Command(BaseCommand):
    help = 'Create the affiliate manager tables (idempotent).'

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
            if not table_exists(cursor, 'affiliates'):
                self.stderr.write(
                    'Table `affiliates` is missing; load api/database/init.sql first.'
                )
                return
            for table, statement in TABLES:
                if table_exists(cursor, table):
                    continue
                changes.append(f'create table {table}')
                if not dry_run:
                    cursor.execute(statement)
            if table_exists(cursor, 'affiliate_managers'):
                for column, ddl in COMMISSION_COLUMNS:
                    if column_exists(cursor, 'affiliate_managers', column):
                        continue
                    changes.append(f'add affiliate_managers.{column}')
                    if not dry_run:
                        cursor.execute(
                            f'ALTER TABLE `affiliate_managers` ADD COLUMN `{column}` {ddl} '
                            'AFTER `status`'
                        )

        if not changes:
            self.stdout.write(self.style.SUCCESS(
                'Affiliate manager tables are already present; nothing to do.'
            ))
            return
        verb = 'would apply' if dry_run else 'applied'
        for change in changes:
            self.stdout.write(f'[{verb}] {change}')
        self.stdout.write(self.style.SUCCESS(f'{len(changes)} change(s) {verb}.'))
