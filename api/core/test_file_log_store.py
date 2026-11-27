import json
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

from django.test import SimpleTestCase, override_settings

from core import file_log_store
from core.management.commands.archive_database_logs import _archive_row


class FileLogStoreTests(SimpleTestCase):
    def setUp(self):
        file_log_store._FILE_CACHE.clear()

    def test_reads_active_rotated_and_archived_logs_without_duplicates(self):
        with TemporaryDirectory() as temp:
            root = Path(temp)
            archive = root / 'archive'
            archive.mkdir()
            old = {
                'log_type': file_log_store.LOGIN_HISTORY,
                'database': 'default',
                'id': 1,
                'user_id': 10,
                'created_at': '2026-01-01T10:00:00+05:30',
            }
            new = {**old, 'id': 2, 'created_at': '2026-01-02T10:00:00+05:30'}
            (archive / 'default-login_history-20260101T000000Z.log').write_text(
                json.dumps(old) + '\n', encoding='utf-8'
            )
            (root / 'login_history.log').write_text(
                json.dumps(old) + '\n' + json.dumps(new) + '\n{partial', encoding='utf-8'
            )
            with override_settings(LOG_DIR=root):
                rows = file_log_store.records(
                    file_log_store.LOGIN_HISTORY, newest_first=True
                )
            self.assertEqual([row['id'] for row in rows], [2, 1])

    def test_append_emits_one_structured_json_record(self):
        logger = patch('core.file_log_store.logging.getLogger').start()
        self.addCleanup(patch.stopall)
        record = file_log_store.append(
            file_log_store.AGENT_AUDIT,
            {'agent_id': 7, 'action': 'credit.adjusted'},
            database='demo',
        )
        encoded = logger.return_value.info.call_args.args[0]
        written = json.loads(encoded)
        self.assertEqual(written, record)
        self.assertEqual(written['database'], 'demo')
        self.assertEqual(written['agent_id'], 7)

    def test_cached_file_reads_only_complete_lines_and_picks_up_appends(self):
        with TemporaryDirectory() as temp:
            root = Path(temp)
            path = root / 'login_history.log'
            first = {
                'log_type': file_log_store.LOGIN_HISTORY,
                'database': 'default',
                'id': 1,
                'created_at': '2026-01-01T10:00:00+05:30',
            }
            second = {**first, 'id': 2}
            path.write_text(json.dumps(first) + '\n' + json.dumps(second)[:10],
                            encoding='utf-8')
            with override_settings(LOG_DIR=root):
                self.assertEqual(
                    [row['id'] for row in file_log_store.records(file_log_store.LOGIN_HISTORY)],
                    [1],
                )
                with path.open('a', encoding='utf-8') as stream:
                    stream.write(json.dumps(second)[10:] + '\n')
                self.assertEqual(
                    [row['id'] for row in file_log_store.records(file_log_store.LOGIN_HISTORY)],
                    [1, 2],
                )

    def test_date_range_filter_accepts_dates_and_datetimes(self):
        row = {'created_at': '2026-11-20T12:00:00+05:30'}
        self.assertTrue(file_log_store.in_range(row, '2026-11-20', '2026-11-20'))
        self.assertFalse(file_log_store.in_range(row, '2026-11-21', None))

    def test_database_json_columns_are_restored_before_archiving(self):
        row = _archive_row(
            file_log_store.GAME_CALLBACK,
            ['id', 'decrypted_payload', 'raw_payload'],
            [1, '{"serial_number":"abc"}', b'raw bytes'],
        )
        self.assertEqual(row['decrypted_payload'], {'serial_number': 'abc'})
        self.assertEqual(row['raw_payload'], 'raw bytes')
