from collections import defaultdict
from datetime import timedelta

from django.core.management.base import BaseCommand, CommandError
from django.utils import timezone

from core import file_log_store


class Command(BaseCommand):
    help = 'Show accounts targeted from multiple IPs and IPs trying multiple accounts.'

    def add_arguments(self, parser):
        parser.add_argument('--hours', type=int, default=24)

    def handle(self, *args, hours, **options):
        if hours < 1:
            raise CommandError('--hours must be positive')
        since = timezone.now() - timedelta(hours=hours)
        events = file_log_store.records(
            file_log_store.ADMIN_AUDIT, database='default',
            predicate=lambda row: row.get('action') in ('auth.password_failure', 'auth.brute_force_alert')
            and file_log_store.in_range(row, start=since),
        )
        sources = defaultdict(set)
        targets = defaultdict(set)
        for event in events:
            ip = event.get('ip_address')
            account = (event.get('after_value') or {}).get('account_key')
            if ip and account:
                sources[account].add(ip)
                targets[ip].add(account)
        self.stdout.write(f'{len(events)} password failures in the last {hours} hours')
        for label, groups, unit in [('Account', sources, 'IPs'), ('IP', targets, 'accounts')]:
            for key, values in sorted(groups.items(), key=lambda item: -len(item[1])):
                if len(values) > 1:
                    self.stdout.write(f'{label} {key}: {len(values)} distinct {unit}')
