"""Database backups: the System > Backups endpoints and the backup/restore engine.

    python manage.py test core.test_db_backups

Runs on MySQL like the other suites (core/test_runner.py loads init.sql and the
seeds). The round-trip tests use TransactionTestCase because a backup opens its
own consistent-snapshot transaction and a restore commits its own.
"""

import gzip
import json
import shutil
import tempfile
from pathlib import Path
from unittest import mock

from django.core.files.uploadedfile import SimpleUploadedFile
from django.test import TestCase, TransactionTestCase, override_settings

from core import db_backups as backups
from core.backoffice_models import StaffGroup, StaffGroupPermission
from core.models import Game, User
from core.services import hash_password, login_admin

BASE = '/api/v1/admin/backups'
PASSWORD = 'correct-horse-1'


def backup_file(statements=None, *, created='2026-12-01T00:00:00Z', footer=True, gz=True):
    """A small backup file as a download from another server would be."""
    header = {'format': 1, 'kind': 'scheduled', 'database': 'elsewhere', 'createdAt': created,
              'createdBy': None, 'migrations': [], 'tables': {'game_categories': ['id', 'name']}}
    if statements is None:
        statements = [b'DELETE FROM `game_categories`;',
                      b"INSERT INTO `game_categories` (`id`,`name`) VALUES (1,'Slots'),(2,'It\\'s live');"]
    lines = [b'-- MW-BACKUP ' + json.dumps(header).encode(), b'SET NAMES utf8mb4;',
             b'SET FOREIGN_KEY_CHECKS = 0;', b'START TRANSACTION;', *statements, b'COMMIT;']
    if footer:
        lines.append(b'-- MW-BACKUP-END ' + json.dumps({'rows': {'game_categories': 2}, 'finishedAt': created}).encode())
    raw = b'\n'.join(lines) + b'\n'
    return gzip.compress(raw) if gz else raw


class TempBackupDir:
    def setUp(self):
        super().setUp()
        self.folder = tempfile.mkdtemp(prefix='mw-backups-')
        self.addCleanup(shutil.rmtree, self.folder, ignore_errors=True)
        override = override_settings(DB_BACKUP_DIR=self.folder)
        override.enable()
        self.addCleanup(override.disable)


class BackupEndpointTests(TempBackupDir, TestCase):
    def setUp(self):
        super().setUp()
        self.owner = self._admin('owner@example.com')
        self.owner_token = login_admin(self.owner.username, PASSWORD)['token']

    def _admin(self, email, grants=None):
        group = None
        if grants is not None:
            group = StaffGroup.objects.create(name=f'role for {email}')
            for permission in grants:
                StaffGroupPermission.objects.create(group=group, module='backups', permission=permission)
        return User.objects.create(username=email, role=User.Role.ADMIN, password_hash=hash_password(PASSWORD),
                                   staff_group_id=group.id if group else None)

    def _token(self, email, grants):
        user = self._admin(email, grants)
        return login_admin(user.username, PASSWORD)['token']

    def _call(self, method, path, token=None, body=None):
        return getattr(self.client, method)(
            path, data=json.dumps(body) if body is not None else None, content_type='application/json',
            HTTP_AUTHORIZATION=f'Bearer {token or self.owner_token}')

    def test_owner_sees_the_schedule_defaults_and_every_permission(self):
        res = self._call('get', BASE)
        self.assertEqual(res.status_code, 200)
        body = res.json()
        self.assertEqual(body['config'], {'enabled': True, 'intervalHours': 6, 'retentionDays': 7})
        self.assertTrue(all(body['can'].values()))
        self.assertEqual(body['backups'], [])
        self.assertIsNone(body['current'])

    def test_a_role_without_the_backups_grant_is_refused(self):
        token = self._token('desk@example.com', grants=[])
        self.assertEqual(self._call('get', BASE, token).status_code, 403)

    def test_view_only_role_cannot_back_up_change_or_restore(self):
        token = self._token('viewer@example.com', grants=['view'])
        self.assertEqual(self._call('get', BASE, token).status_code, 200)
        self.assertFalse(any(self._call('get', BASE, token).json()['can'].values()))
        self.assertEqual(self._call('post', f'{BASE}/create', token).status_code, 403)
        self.assertEqual(self._call('put', f'{BASE}/settings', token, {'intervalHours': 12}).status_code, 403)
        self.assertEqual(self._call('post', f'{BASE}/x/restore', token, {'confirm': 'RESTORE'}).status_code, 403)
        self.assertEqual(self._call('get', f'{BASE}/x/download', token).status_code, 403)

    def test_settings_are_validated_and_kept(self):
        self.assertEqual(self._call('put', f'{BASE}/settings', body={'intervalHours': 5}).status_code, 400)
        self.assertEqual(self._call('put', f'{BASE}/settings', body={'retentionDays': 0}).status_code, 400)
        self.assertEqual(self._call('put', f'{BASE}/settings', body={'enabled': 'yes'}).status_code, 400)
        res = self._call('put', f'{BASE}/settings', body={'intervalHours': 12, 'retentionDays': 14, 'enabled': False})
        self.assertEqual(res.status_code, 200)
        config = self._call('get', BASE).json()
        self.assertEqual(config['config'], {'enabled': False, 'intervalHours': 12, 'retentionDays': 14})
        self.assertIsNone(config['nextScheduledAt'])

    def test_back_up_now_starts_the_worker(self):
        with mock.patch.object(backups.subprocess, 'Popen') as popen:
            res = self._call('post', f'{BASE}/create')
        self.assertEqual(res.status_code, 202)
        command = popen.call_args.args[0]
        self.assertEqual(command[-4:], ['db_backup', 'create', '--admin-id', str(self.owner.id)])
        # A second click while the first has not started yet is refused.
        self.assertEqual(self._call('post', f'{BASE}/create').status_code, 409)

    def test_restore_needs_the_typed_confirmation(self):
        res = self._call('post', f'{BASE}/anything/restore', body={'confirm': 'yes'})
        self.assertEqual(res.status_code, 400)

    def _upload(self, content, token=None, name='20261201T000000Z-scheduled.sql.gz'):
        return self.client.post(f'{BASE}/upload', {'file': SimpleUploadedFile(name, content)},
                                HTTP_AUTHORIZATION=f'Bearer {token or self.owner_token}')

    def _files(self):
        return sorted(p.name for p in Path(self.folder).iterdir() if p.name.endswith(('.gz', '.partial')))

    def test_an_uploaded_backup_is_listed_and_leaves_the_schedule_alone(self):
        res = self._upload(backup_file())
        self.assertEqual(res.status_code, 201, res.content)
        backup = res.json()['backup']
        self.assertEqual(backup['id'], '20261201T000000Z-uploaded')
        self.assertEqual((backup['kind'], backup['originalKind']), ('uploaded', 'scheduled'))
        self.assertEqual(backup['uploadedBy'], self.owner.id)
        self.assertEqual(backup['totalRows'], 2)
        overview = self._call('get', BASE).json()
        self.assertEqual([b['id'] for b in overview['backups']], [backup['id']])
        self.assertIsNone(overview['lastScheduledAt'])  # it was scheduled on another server

    def test_the_same_backup_uploaded_twice_is_kept_once(self):
        self.assertEqual(self._upload(backup_file()).status_code, 201)
        again = self._upload(backup_file(), name='20261201T000000Z-scheduled (1).sql.gz')
        self.assertEqual(again.status_code, 200)
        self.assertTrue(again.json()['alreadyThere'])
        self.assertEqual(self._files(), ['20261201T000000Z-uploaded.sql.gz'])

    def test_the_sql_inside_a_download_can_be_uploaded_too(self):
        res = self._upload(backup_file(gz=False), name='backup.sql')
        self.assertEqual(res.status_code, 201, res.content)
        path = Path(self.folder) / f"{res.json()['backup']['id']}.sql.gz"
        self.assertEqual(gzip.open(path, 'rb').read(), backup_file(gz=False))

    def test_upload_refuses_anything_but_a_clean_backup(self):
        delete = b'DELETE FROM `game_categories`;'
        insert = b'INSERT INTO `game_categories` (`id`,`name`) VALUES '
        bad = {
            'not a backup': b'hello',
            'not gzip or sql': b'\x00\x01binary',
            'second statement': backup_file([delete, insert + b"(1,'a'); DROP TABLE `users`;"]),
            'DDL line': backup_file([delete, b'DROP TABLE `users`;']),
            'function call': backup_file([delete, insert + b'(1,SLEEP(5));']),
            'quote break': backup_file([delete, insert + b"(1,'a'' ); DROP TABLE x; -- ');"]),
            'unlisted column': backup_file([delete, b"INSERT INTO `game_categories` (`id`,`slug`) VALUES (1,'x');"]),
            'other table': backup_file([delete, b"INSERT INTO `users` (`id`,`name`) VALUES (1,'x');"]),
            'insert before delete': backup_file([insert + b"(1,'a');", delete]),
            'table never emptied': backup_file([]),
            'unfinished': backup_file(footer=False),
            'truncated gzip': backup_file()[:-20],
        }
        for case, content in bad.items():
            with self.subTest(case):
                res = self._upload(content)
                self.assertEqual(res.status_code, 400, res.content)
                self.assertTrue(res.json()['error'])
        self.assertEqual(self._files(), [])

    def test_uploading_needs_the_restore_grant(self):
        viewer = self._token('viewer@example.com', grants=['view'])
        self.assertEqual(self._upload(backup_file(), viewer).status_code, 403)
        restorer = self._token('restorer@example.com', grants=['view', 'restore'])
        self.assertEqual(self._upload(backup_file(), restorer).status_code, 201)
        self.assertEqual(self.client.post(f'{BASE}/upload', HTTP_AUTHORIZATION=f'Bearer {restorer}').status_code, 400)

    def test_retention_counts_an_uploaded_backup_from_its_upload(self):
        old = self._upload(backup_file(created='2020-01-01T00:00:00Z')).json()['backup']
        older = self._upload(backup_file(created='2019-01-01T00:00:00Z')).json()['backup']
        self.assertEqual(backups.prune(7), [])  # made years ago, uploaded just now
        sidecar = Path(self.folder) / f"{old['id']}.json"
        data = json.loads(sidecar.read_text())
        data['uploadedAt'] = '2020-01-02T00:00:00Z'
        sidecar.write_text(json.dumps(data))
        # The newest backup always stays, whenever it was uploaded.
        self.assertEqual(backups.prune(7), [])
        sidecar = Path(self.folder) / f"{older['id']}.json"
        data = json.loads(sidecar.read_text())
        data['uploadedAt'] = '2019-01-02T00:00:00Z'
        sidecar.write_text(json.dumps(data))
        self.assertEqual(backups.prune(7), [older['id']])

    def test_unknown_or_unsafe_backup_ids_are_not_found(self):
        for backup_id in ('missing', '..%2Fconfig', '.hidden'):
            self.assertEqual(self._call('get', f'{BASE}/{backup_id}/download').status_code, 404)
            self.assertEqual(self._call('post', f'{BASE}/{backup_id}/delete').status_code, 404)


class BackupRoundTripTests(TempBackupDir, TransactionTestCase):
    def _snapshot(self):
        return (
            list(User.objects.order_by('id').values_list('id', 'username', 'full_name', 'password_hash', 'created_at')),
            list(Game.objects.order_by('id').values_list('id', 'name', 'is_active')),
        )

    def setUp(self):
        super().setUp()
        User.objects.create(username='9000000001', role=User.Role.USER, full_name='Asha Player')
        User.objects.create(username='desk@example.com', role=User.Role.ADMIN, password_hash=hash_password(PASSWORD))

    def test_restore_brings_back_exactly_the_backed_up_rows(self):
        before = self._snapshot()
        meta = backups.create_backup('manual')
        self.assertEqual(meta['rows']['users'], len(before[0]))
        self.assertNotIn('django_migrations', meta['rows'])
        # Columns defaulting to CURRENT_TIMESTAMP are data too (MySQL marks them DEFAULT_GENERATED).
        self.assertIn('created_at', meta['columns']['users'])

        Game.objects.filter(id__in=[g[0] for g in before[1][:5]]).update(name='changed')
        User.objects.filter(username='9000000001').delete()
        User.objects.create(username='added-later', role=User.Role.USER)

        result = backups.restore_backup(meta['id'])
        self.assertEqual(self._snapshot(), before)
        self.assertTrue(result['safetyBackup'].endswith('pre-restore'))
        # The safety backup holds the data as it was just before the restore.
        safety = backups.get_backup(result['safetyBackup'])
        self.assertEqual(safety['rows']['users'], len(before[0]))

    def test_a_file_with_anything_but_delete_and_insert_changes_nothing(self):
        meta = backups.create_backup('manual')
        path = backups.backup_path(meta['id'])
        lines = gzip.open(path, 'rb').read().split(b'\n')
        at = next(i for i, line in enumerate(lines) if line.startswith(b'INSERT INTO `users`'))
        lines.insert(at, b'DROP TABLE `users`;')
        gzip.open(path, 'wb').write(b'\n'.join(lines))
        backups.backup_dir().joinpath(f"{meta['id']}.json").unlink()

        User.objects.filter(username='desk@example.com').update(full_name='still here')
        before = self._snapshot()
        with self.assertRaises(backups.BackupError):
            backups.restore_backup(meta['id'], safety_backup=False)
        self.assertEqual(self._snapshot(), before)

    def test_retention_keeps_the_newest_backup(self):
        first = backups.create_backup('scheduled')
        second = backups.create_backup('manual')
        for meta in (first, second):
            sidecar = backups.backup_dir() / f"{meta['id']}.json"
            data = json.loads(sidecar.read_text())
            data['createdAt'] = '2020-01-0%dT00:00:00Z' % (1 if meta is first else 2)
            sidecar.write_text(json.dumps(data))
        self.assertEqual(backups.prune(7), [first['id']])
        self.assertEqual([b['id'] for b in backups.list_backups()], [second['id']])

    def test_a_downloaded_backup_uploaded_again_restores_the_same_rows(self):
        before = self._snapshot()
        meta = backups.create_backup('manual')
        path = backups.backup_path(meta['id'])
        downloaded = path.read_bytes()
        backups.delete_backup(meta['id'])

        User.objects.filter(username='9000000001').delete()
        Game.objects.update(is_active=False)

        uploaded, already_there = backups.store_upload([downloaded[:5000], downloaded[5000:]])
        self.assertFalse(already_there)
        self.assertEqual(uploaded['kind'], 'uploaded')
        backups.restore_backup(uploaded['id'], safety_backup=False)
        self.assertEqual(self._snapshot(), before)
