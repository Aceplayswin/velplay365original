from django.core.management.base import CommandError
from django.core.management.commands.migrate import Command as DjangoMigrate


class Command(DjangoMigrate):
    def handle(self, *args, **options):
        if options['database'] != 'default':
            raise CommandError('Migrate the default database. Use demo_db sync for the demo schema.')
        return super().handle(*args, **options)
