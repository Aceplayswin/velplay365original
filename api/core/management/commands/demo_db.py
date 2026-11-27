"""Manage the demo database (see core/demo_environment.py).

    python manage.py demo_db status
    python manage.py demo_db setup                 # create + clone schema + copy catalog
    python manage.py demo_db sync                  # catch schema and catalog up with live
    python manage.py demo_db cleanup --hours 24    # delete guest sessions ended 24h+ ago
    python manage.py demo_db reset --yes           # delete ALL demo players and their play
    python manage.py demo_db purge-live            # dry run: old demo accounts still on live
    python manage.py demo_db purge-live --yes      # ...and delete them from live

`sync` and `cleanup` are safe to schedule (cron). `reset` and `purge-live --yes`
delete data and ask for --yes. Nothing here writes to the live database except
`purge-live --yes`, which only removes guest demo accounts made before demo play
had its own database.
"""

import json

from django.core.management.base import BaseCommand, CommandError

from core import demo_environment as demo


class Command(BaseCommand):
    help = 'Set up, sync, clean up or reset the separate demo database.'

    def add_arguments(self, parser):
        parser.add_argument(
            'action',
            choices=['status', 'setup', 'sync', 'cleanup', 'reset', 'purge-live'],
        )
        parser.add_argument(
            '--hours', type=int, default=24,
            help='cleanup: delete guest sessions that ended more than this many hours ago.',
        )
        parser.add_argument(
            '--dry-run', action='store_true',
            help='cleanup: report what would be deleted without deleting it.',
        )
        parser.add_argument(
            '--yes', action='store_true',
            help='Confirm a destructive action (reset, purge-live).',
        )

    def handle(self, *args, **options):
        action = options['action']
        try:
            result = self._run(action, options)
        except demo.DemoUnavailable as exc:
            raise CommandError(str(exc)) from exc
        self.stdout.write(json.dumps(result, indent=2, default=str))

    def _run(self, action, options):
        if action == 'status':
            return demo.status()
        if action == 'setup':
            result = demo.setup()
            self.stdout.write(self.style.SUCCESS(
                f"Demo database {result['database']} is ready "
                f"({len(result['schema']['created'])} table(s) created, "
                f"{sum(result['catalog']['tables'].values())} catalog row(s) copied)."
            ))
            return result
        if action == 'sync':
            return demo.sync()
        if action == 'cleanup':
            return demo.cleanup_expired_guests(options['hours'], dry_run=options['dry_run'])
        if action == 'reset':
            if not options['yes']:
                raise CommandError(
                    f'This deletes every demo player and all their activity in '
                    f'{demo.database_name()}. Re-run with --yes to confirm.'
                )
            return demo.reset()
        # purge-live
        result = demo.purge_live_demo_accounts(dry_run=not options['yes'])
        if not options['yes']:
            self.stdout.write(self.style.WARNING(
                f"[dry-run] {result['accounts']} old demo account(s) on the live "
                'database. Re-run with --yes to delete them and their play.'
            ))
        return result
