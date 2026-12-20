"""Data-only backups of the live database (see core/db_backups.py).

    python manage.py db_backup scheduled                 # cron, every 15 min: back up when due, then retention
    python manage.py db_backup create                    # back up now
    python manage.py db_backup list
    python manage.py db_backup restore <id> --yes        # replace all data with a backup's
    python manage.py db_backup restore /path/file.sql.gz --yes   # e.g. on a new server
    python manage.py db_backup prune                     # delete backups past the retention period

The schedule and retention are set in the admin console (System > Backups).
A restore first backs up the current data (kind pre-restore) unless
--no-safety-backup is given, and changes nothing if any statement fails.
Only one backup or restore runs at a time.
"""

from pathlib import Path

from django.core.management.base import BaseCommand, CommandError

from core import db_backups as backups


class Command(BaseCommand):
    help = 'Create, list, restore and prune data-only backups of the live database.'

    def add_arguments(self, parser):
        parser.add_argument('action', choices=['scheduled', 'create', 'list', 'restore', 'prune'])
        parser.add_argument('backup', nargs='?', help='restore: a backup id from `list`, or a backup file path.')
        parser.add_argument('--yes', action='store_true', help='restore: confirm replacing all data.')
        parser.add_argument('--no-safety-backup', action='store_true',
                            help='restore: skip backing up the current data first.')
        parser.add_argument('--admin-id', type=int, help=('Console account that asked for this '
                                                         '(set by the admin console).'))

    def handle(self, *args, **options):
        action = options['action']
        if action == 'list':
            return self._list()
        if action == 'restore':
            if not options['backup']:
                raise CommandError('Name the backup to restore (an id from `list`, or a file path).')
            if not options['yes'] and options['admin_id'] is None:
                raise CommandError('Restoring replaces ALL data in the live database. Add --yes to confirm.')

        if not backups.acquire_lock():
            message = 'Another backup or restore is running.'
            if action == 'scheduled':
                self.stdout.write(f'{message} Skipping this check.')
                return
            backups.update_state(lastResult=self._result(action, options, ok=False, message=message))
            raise CommandError(message)
        try:
            self._run(action, options)
        finally:
            backups.release_lock()

    # ------------------------------------------------------------------ runs

    def _run(self, action, options):
        admin_id = options['admin_id']
        if action == 'prune':
            deleted = backups.prune()
            self.stdout.write(f'Deleted {len(deleted)} old backup(s).')
            return
        if action == 'scheduled':
            config = backups.load_config()
            if config['enabled'] and backups.is_due(config, backups.list_backups()):
                self._create('scheduled', options)
            deleted = backups.prune(config['retentionDays'])
            if deleted:
                self.stdout.write(f'Retention deleted {len(deleted)} backup(s).')
            return
        if action == 'create':
            self._create('manual', options)
            backups.prune()
            return
        self._restore(options['backup'], options)

    def _create(self, kind, options):
        action = 'scheduled' if kind == 'scheduled' else 'create'
        self._running(action, options)
        try:
            meta = backups.create_backup(kind, admin_id=options['admin_id'], progress=self._progress(action, options))
        except Exception as exc:
            result = self._result(action, options, ok=False, message=str(exc))
            backups.update_state(current=None, lastResult=result,
                                 **({'lastScheduledRun': result} if kind == 'scheduled' else {}))
            raise CommandError(f'Backup failed: {exc}') from exc
        result = self._result(action, options, ok=True, backupId=meta['id'],
                              message=f"{meta['totalRows']:,} rows from {meta['tables']} tables")
        backups.update_state(current=None, lastResult=result,
                             **({'lastScheduledRun': result} if kind == 'scheduled' else {}))
        self.stdout.write(self.style.SUCCESS(f"Backup {meta['id']}: {result['message']}."))

    def _restore(self, name, options):
        try:
            path = Path(name)
            backup_id = backups.import_file(path) if path.suffix in ('.gz', '.sql') and path.is_file() else name
            backups.backup_path(backup_id)
        except backups.BackupError as exc:
            raise CommandError(str(exc)) from exc
        options = {**options, 'backup': backup_id}
        self._running('restore', options)
        try:
            result = backups.restore_backup(
                backup_id, admin_id=options['admin_id'],
                safety_backup=not options['no_safety_backup'],
                progress=self._progress('restore', options),
            )
        except Exception as exc:
            backups.update_state(current=None, lastResult=self._result(
                'restore', options, ok=False, backupId=backup_id,
                message=f'Nothing was changed. {exc}'))
            raise CommandError(f'Restore failed, nothing was changed: {exc}') from exc
        summary = self._result('restore', options, ok=True, backupId=backup_id,
                               safetyBackup=result['safetyBackup'],
                               message=f"{result['rows']:,} rows in {result['tables']} tables")
        backups.update_state(current=None, lastResult=summary, lastRestore=summary)
        self.stdout.write(self.style.SUCCESS(
            f"Restored {backup_id}: {summary['message']}."
            + (f" The data before it is in backup {result['safetyBackup']}." if result['safetyBackup'] else '')))
        for warning in result['warnings']:
            self.stdout.write(self.style.WARNING(f'  {warning}'))

    def _list(self):
        items = backups.list_backups()
        if not items:
            self.stdout.write(f'No backups in {backups.backup_dir()}.')
        for meta in items:
            self.stdout.write(f"{meta['id']:<40} {meta['kind']:<12} {meta['totalRows']:>10,} rows "
                              f"{meta['sizeBytes'] / 1048576:>8.1f} MB")

    # --------------------------------------------------------------- state

    def _running(self, action, options):
        backups.update_state(current={
            'action': action,
            'status': 'running',
            'startedAt': backups._iso(backups._now()),
            'by': options['admin_id'],
            'backupId': options.get('backup'),
        })

    def _progress(self, action, options):
        started = backups._iso(backups._now())

        def report(phase=None, table=None, done=None, total=None):
            backups.update_state(current={
                'action': action,
                'status': 'running',
                'startedAt': started,
                'by': options['admin_id'],
                'backupId': options.get('backup'),
                'phase': phase,
                'table': table,
                'done': done,
                'total': total,
            })
        return report

    @staticmethod
    def _result(action, options, *, ok, message, **extra):
        return {
            'action': action,
            'ok': ok,
            'message': message,
            'finishedAt': backups._iso(backups._now()),
            'by': options.get('admin_id'),
            **extra,
        }
