"""Try pending migrations on a copy of the live database before deploying them.

    python manage.py rehearse_migrations                  # copy live -> <live>_rehearsal, migrate the copy
    python manage.py rehearse_migrations --target my_copy  # choose the copy's name
    python manage.py rehearse_migrations --reuse           # migrate the existing copy, skip copying
    python manage.py rehearse_migrations --drop            # delete the copy and exit

The live database is only read: mysqldump takes a consistent snapshot with
--single-transaction, which does not lock InnoDB tables. Every schema change
happens in the copy. The command refuses a target that names the live or demo
database, and it only replaces a database it created itself.

The report compares the copy before and after migrating: row counts per table,
and tables or columns that appeared or disappeared. A removed column or a
smaller row count is where data would be lost on live.

mysqldump and mysql must be on PATH, or pass --bin-dir (or set MYSQL_BIN_DIR),
for example "C:/Program Files/MySQL/MySQL Server 9.7/bin".
"""

import os
import re
import shutil
import subprocess
import sys
from pathlib import Path

from django.conf import settings
from django.core.management.base import BaseCommand, CommandError
from django.db import connections

# Created in every copy. A database without it was not made by this command and
# is never dropped or overwritten by it.
MARKER_TABLE = '_migration_rehearsal_copy'
SAFE_NAME = re.compile(r'^[A-Za-z0-9_]{1,64}$')
# Same clean-up as the deploy script's seed import: statements that need SUPER.
SKIP_LINE = re.compile(r'^SET @(MYSQLDUMP_TEMP_LOG_BIN|@SESSION\.SQL_LOG_BIN)\s*=')
DEFINER = re.compile(r'DEFINER=`[^`]*`@`[^`]*`\s*')


class Command(BaseCommand):
    help = 'Copy the live database and apply pending core migrations to the copy only.'

    def add_arguments(self, parser):
        parser.add_argument('--target', help='Name of the copy. Default: <live database>_rehearsal.')
        parser.add_argument('--reuse', action='store_true',
                            help='Migrate the existing copy instead of making a fresh one.')
        parser.add_argument('--drop', action='store_true', help='Delete the copy and exit.')
        parser.add_argument('--bin-dir', default=os.getenv('MYSQL_BIN_DIR', ''),
                            help='Folder holding mysqldump and mysql when they are not on PATH.')

    def handle(self, *args, **options):
        live = settings.DATABASES['default']
        target = options['target'] or f"{live['NAME']}_rehearsal"
        self._check_target(live, target)
        self.live = live
        self.target = target
        self.bin_dir = options['bin_dir']

        exists = self._database_exists(target)
        if exists and not self._is_rehearsal_copy(target):
            raise CommandError(
                f'Database {target} exists and was not created by rehearse_migrations. '
                'Refusing to touch it. Pass --target with a new name.')

        if options['drop']:
            if exists:
                self._admin_sql(f'DROP DATABASE `{target}`')
                self.stdout.write(self.style.SUCCESS(f'Dropped {target}.'))
            else:
                self.stdout.write(f'{target} does not exist.')
            return

        if options['reuse']:
            if not exists:
                raise CommandError(f'{target} does not exist yet. Run without --reuse first.')
            self.stdout.write(f'Reusing the existing copy {target}.')
        else:
            self._copy_live()

        self._run_manage('showmigrations', 'core', '--list', title='Migrations recorded in the copy')
        before = self._snapshot()
        self.stdout.write(self.style.MIGRATE_HEADING(f'Applying pending migrations to {target}'))
        result = self._run_manage('migrate', 'core', '--database', 'default', '--noinput', check=False)
        after = self._snapshot()
        self._report(before, after)

        if result.returncode != 0:
            raise CommandError(
                f'Migration failed on the copy {target}. Live was not changed. Fix the migration, '
                f'then rerun this command (it makes a fresh copy) before deploying.')
        self.stdout.write(self.style.SUCCESS(
            f'\nThe migrations work on the copy. Live was not changed.\n'
            f'Inspect it: point a local API at it with MYSQL_DATABASE={target} DEMO_ENVIRONMENT=0\n'
            f'Delete it:  python manage.py rehearse_migrations --drop'
            + (f' --target {target}' if options['target'] else '')))

    # --- safety -------------------------------------------------------------

    def _check_target(self, live, target):
        if not SAFE_NAME.match(target):
            raise CommandError('--target may contain only letters, digits and underscores.')
        if target == live['NAME']:
            raise CommandError('--target is the live database. Choose another name.')
        demo_name = os.getenv('MYSQL_DEMO_DATABASE') or f"{live['NAME']}_demo"
        if target == demo_name:
            raise CommandError('--target is the demo database. Choose another name.')

    def _database_exists(self, name):
        with connections['default'].cursor() as cursor:
            cursor.execute('SELECT 1 FROM information_schema.schemata WHERE schema_name = %s', [name])
            return cursor.fetchone() is not None

    def _is_rehearsal_copy(self, name):
        with connections['default'].cursor() as cursor:
            cursor.execute(
                'SELECT table_name FROM information_schema.tables WHERE table_schema = %s', [name])
            tables = {row[0] for row in cursor.fetchall()}
        # An empty database (for example one an operator created for us) is safe to use.
        return not tables or MARKER_TABLE in tables

    def _admin_sql(self, sql):
        # Only CREATE/DROP of the copy goes through the live connection. The
        # name was validated above and is never the live or demo database.
        with connections['default'].cursor() as cursor:
            cursor.execute(sql)

    # --- copy ---------------------------------------------------------------

    def _tool(self, name):
        if self.bin_dir:
            for candidate in (name, f'{name}.exe'):
                path = Path(self.bin_dir) / candidate
                if path.is_file():
                    return str(path)
            raise CommandError(f'{name} not found in {self.bin_dir}.')
        found = shutil.which(name)
        if not found:
            raise CommandError(f'{name} is not on PATH. Pass --bin-dir or set MYSQL_BIN_DIR.')
        return found

    def _client_args(self):
        db = self.live
        return ['--host', db.get('HOST') or 'localhost', '--port', str(db.get('PORT') or 3306),
                '--user', db.get('USER') or 'root', '--default-character-set=utf8mb4']

    def _client_env(self):
        env = dict(os.environ)
        env['MYSQL_PWD'] = self.live.get('PASSWORD') or ''  # keeps it off the command line
        return env

    def _copy_live(self):
        mysqldump, mysql = self._tool('mysqldump'), self._tool('mysql')
        live_name = self.live['NAME']
        self.stdout.write(self.style.MIGRATE_HEADING(f'Copying {live_name} into {self.target}'))

        if self._database_exists(self.target):
            self._admin_sql(f'DROP DATABASE `{self.target}`')
        self._admin_sql(f'CREATE DATABASE `{self.target}` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci')
        self._admin_sql(f'CREATE TABLE `{self.target}`.`{MARKER_TABLE}` '
                        '(created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP)')
        self._admin_sql(f'INSERT INTO `{self.target}`.`{MARKER_TABLE}` () VALUES ()')

        dump_cmd = [mysqldump, *self._client_args(), '--single-transaction', '--quick',
                    '--routines', '--triggers', '--no-tablespaces', '--hex-blob']
        help_text = subprocess.run([mysqldump, '--help'], capture_output=True, text=True,
                                   errors='replace').stdout
        if 'set-gtid-purged' in help_text:
            dump_cmd.append('--set-gtid-purged=OFF')
        dump_cmd.append(live_name)
        load_cmd = [mysql, *self._client_args(), self.target]

        env = self._client_env()
        dump = subprocess.Popen(dump_cmd, stdout=subprocess.PIPE, stderr=subprocess.PIPE, env=env)
        load = subprocess.Popen(load_cmd, stdin=subprocess.PIPE, stderr=subprocess.PIPE, env=env)
        try:
            for line in dump.stdout:
                if line.startswith(b'SET @') and SKIP_LINE.match(line.decode('utf-8', 'replace')):
                    continue
                if not line.startswith(b'INSERT INTO '):
                    line = DEFINER.sub('', line.decode('utf-8', 'surrogateescape')).encode(
                        'utf-8', 'surrogateescape')
                load.stdin.write(line)
        except BrokenPipeError:
            pass
        finally:
            dump.stdout.close()
            try:
                load.stdin.close()
            except BrokenPipeError:
                pass
        dump_err = dump.stderr.read().decode('utf-8', 'replace').strip()
        load_err = load.stderr.read().decode('utf-8', 'replace').strip()
        if dump.wait() != 0 or load.wait() != 0:
            raise CommandError(
                f'Copying {live_name} failed. Live was not changed; the partial copy is in '
                f'{self.target}.\nmysqldump: {dump_err or "ok"}\nmysql: {load_err or "ok"}')

        tables = len(self._snapshot()['rows'])
        self.stdout.write(f'Copied {tables} tables.')

    # --- migrate & report ---------------------------------------------------

    def _run_manage(self, *args, title=None, check=True):
        env = dict(os.environ)
        # load_dotenv() does not override variables that are already set, so the
        # child process connects to the copy whatever api/.env says.
        env['MYSQL_DATABASE'] = self.target
        for key in ('HOST', 'PORT', 'USER', 'PASSWORD'):
            env[f'MYSQL_{key}'] = str(self.live.get(key) or '')
        env['DEMO_ENVIRONMENT'] = '0'  # the copy has no demo database
        if title:
            self.stdout.write(self.style.MIGRATE_HEADING(title))
        self.stdout.flush()
        manage = Path(settings.BASE_DIR) / 'manage.py'
        result = subprocess.run([sys.executable, str(manage), *args], env=env,
                                cwd=str(settings.BASE_DIR))
        if check and result.returncode != 0:
            raise CommandError(f'manage.py {" ".join(args)} failed on {self.target}.')
        return result

    def _snapshot(self):
        """Exact row counts and column lists of every table in the copy."""
        rows, columns = {}, {}
        with connections['default'].cursor() as cursor:
            cursor.execute(
                "SELECT table_name FROM information_schema.tables "
                "WHERE table_schema = %s AND table_type = 'BASE TABLE'", [self.target])
            names = sorted(r[0] for r in cursor.fetchall() if r[0] not in (MARKER_TABLE, 'django_migrations'))
            for name in names:
                cursor.execute(f'SELECT COUNT(*) FROM `{self.target}`.`{name}`')
                rows[name] = cursor.fetchone()[0]
            cursor.execute(
                'SELECT table_name, column_name FROM information_schema.columns WHERE table_schema = %s',
                [self.target])
            for table, column in cursor.fetchall():
                columns.setdefault(table, set()).add(column)
        return {'rows': rows, 'columns': columns}

    def _report(self, before, after):
        self.stdout.write(self.style.MIGRATE_HEADING('What changed in the copy'))
        changes = []
        for table in sorted(set(before['rows']) | set(after['rows'])):
            old, new = before['rows'].get(table), after['rows'].get(table)
            if old is None:
                changes.append(('  + table {} created ({} rows)'.format(table, new), False))
            elif new is None:
                changes.append(('  - table {} DROPPED ({} rows lost)'.format(table, old), True))
            else:
                if new != old:
                    changes.append((f'  ~ {table}: rows {old} -> {new}', new < old))
                old_cols = before['columns'].get(table, set())
                new_cols = after['columns'].get(table, set())
                for col in sorted(new_cols - old_cols):
                    changes.append((f'  + {table}.{col} added', False))
                for col in sorted(old_cols - new_cols):
                    changes.append((f'  - {table}.{col} REMOVED (its values are gone)', True))
        if not changes:
            self.stdout.write('  No table, column or row-count changes.')
        for text, risky in changes:
            self.stdout.write(self.style.WARNING(text) if risky else text)
        if any(risky for _, risky in changes):
            self.stdout.write(self.style.WARNING(
                '\nSome changes remove data. If that is not intended (for example a rename that '
                'Django wrote as remove + add), fix the migration before deploying.'))
