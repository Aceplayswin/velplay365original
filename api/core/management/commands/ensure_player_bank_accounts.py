"""Create the table of players' saved withdrawal bank accounts (idempotent).

Feature schema is applied from ``database/init.sql``, not Django migrations, so
this creates the table on an existing database. The deploy script
(``.github/deploy/remote-deploy.sh``) runs it on every deploy. After any other
kind of update, run it by hand:

    python manage.py ensure_player_bank_accounts --dry-run
    python manage.py ensure_player_bank_accounts

Until it has run, the withdraw page cannot list or save bank accounts and says
so; withdrawals with typed-in details still go through. The demo database
picks the table up on its next schema sync.
"""

from django.core.management.base import BaseCommand
from django.db import connection

TABLE = 'player_bank_accounts'

# Kept identical to the CREATE TABLE in database/init.sql.
CREATE_TABLE = """
CREATE TABLE `player_bank_accounts` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT,
  `user_id` bigint unsigned NOT NULL,
  `account_name` varchar(100) NOT NULL,
  `account_number` varchar(20) NOT NULL,
  `ifsc` varchar(11) NOT NULL,
  `bank_name` varchar(100) NOT NULL,
  `last_used_at` datetime DEFAULT NULL,
  `created_at` datetime DEFAULT CURRENT_TIMESTAMP,
  `updated_at` datetime DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uniq_pba_account` (`user_id`,`account_number`,`ifsc`),
  CONSTRAINT `player_bank_accounts_ibfk_1` FOREIGN KEY (`user_id`) REFERENCES `users` (`id`) ON DELETE CASCADE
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
    help = "Create the players' saved withdrawal bank account table (idempotent)."

    def add_arguments(self, parser):
        parser.add_argument(
            '--dry-run',
            action='store_true',
            help='Say whether the table would be created without changing anything.',
        )

    def handle(self, *args, **options):
        dry_run = options['dry_run']
        with connection.cursor() as cursor:
            if not table_exists(cursor, 'users'):
                self.stderr.write(
                    'Table `users` is missing; load api/database/init.sql first.'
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
