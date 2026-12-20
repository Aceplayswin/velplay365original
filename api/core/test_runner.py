"""Bootstrap Django's disposable MySQL database before running migrations."""
from django.apps import apps
from django.conf import settings
from django.db import DatabaseError, connections
from django.db.models.signals import pre_migrate
from django.test.runner import DiscoverRunner


class MySQLTestRunner(DiscoverRunner):
    def setup_databases(self, **kwargs):
        connection = connections['default']
        test_name = connection.creation._get_test_db_name()
        if test_name in {db['NAME'] for db in settings.DATABASES.values()}:
            raise RuntimeError('The test database must be separate from the configured databases.')

        def seed_empty_test_database(using, **signal_kwargs):
            if using != 'default':
                return
            with connection.cursor() as cursor:
                cursor.execute('SELECT DATABASE()')
                if cursor.fetchone()[0] != test_name:
                    raise RuntimeError('Refusing to load fixtures outside the test database.')
                if set(connection.introspection.table_names(cursor)) - {'django_migrations'}:
                    return  # --keepdb: preserve the existing migrated database
                database_dir = settings.BASE_DIR / 'database'
                # Schema first, then the required starting rows, as a deploy does.
                for path in [database_dir / 'init.sql', *sorted((database_dir / 'seed').glob('*.sql'))]:
                    dump = path.read_text(encoding='utf-8').replace('\r\n', '\n')
                    # The mysql client's DELIMITER section defines stored routines.
                    for statement in dump.split('\nDELIMITER ', 1)[0].split(';\n'):
                        try:
                            cursor.execute(statement)
                        except DatabaseError as exc:
                            if exc.args[0] != 1065:  # comment-only statement
                                raise
            connection.close()  # restore the normal session settings after the dump

        sender = apps.get_app_config('core')
        pre_migrate.connect(seed_empty_test_database, sender=sender)
        try:
            return super().setup_databases(**kwargs)
        finally:
            pre_migrate.disconnect(seed_empty_test_database, sender=sender)
