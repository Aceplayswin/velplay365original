"""Create the affiliate player assignment history table (idempotent).

Feature schema is applied from ``database/init.sql``, not Django migrations, so
this creates the table on an existing database. The deploy script
(``.github/deploy/remote-deploy.sh``) runs it on every deploy. After any other
kind of update, run it by hand:

    python manage.py ensure_affiliate_player_assignments --dry-run
    python manage.py ensure_affiliate_player_assignments

Until it has run, the console's Player Assignment screens say the table is
missing, and the commission engine reads every player as never reassigned,
which is exactly how it worked before the feature.
"""

from django.core.management.base import BaseCommand
from django.db import connection

TABLE = 'affiliate_player_assignments'

# Kept identical to the CREATE TABLE in database/init.sql.
CREATE_TABLE = """
CREATE TABLE `affiliate_player_assignments` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT,
  `user_id` bigint unsigned NOT NULL,
  `referral_id` bigint unsigned DEFAULT NULL,
  `from_affiliate_id` bigint unsigned DEFAULT NULL,
  `to_affiliate_id` bigint unsigned DEFAULT NULL,
  `assigned_at` datetime NOT NULL,
  `assigned_by` bigint unsigned DEFAULT NULL,
  `assigned_by_label` varchar(255) DEFAULT NULL,
  `reason` varchar(500) DEFAULT NULL,
  `ip_address` varchar(45) DEFAULT NULL,
  `snapshot` json DEFAULT NULL,
  `created_at` datetime DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_apa_user` (`user_id`,`assigned_at`),
  KEY `idx_apa_assigned_at` (`assigned_at`),
  KEY `idx_apa_from` (`from_affiliate_id`),
  KEY `idx_apa_to` (`to_affiliate_id`)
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
    help = 'Create the affiliate player assignment history table (idempotent).'

    def add_arguments(self, parser):
        parser.add_argument(
            '--dry-run',
            action='store_true',
            help='Say whether the table would be created without changing anything.',
        )

    def handle(self, *args, **options):
        dry_run = options['dry_run']
        with connection.cursor() as cursor:
            if not table_exists(cursor, 'affiliate_referrals'):
                self.stderr.write(
                    'Table `affiliate_referrals` is missing; load api/database/init.sql first.'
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
