"""System > Database table editor: the grid, references and save endpoints.

    python manage.py test core.test_data_edit

Runs on MySQL like the other suites (core/test_runner.py loads init.sql and the
seeds).
"""

import json
from decimal import Decimal
from unittest import mock

from django.test import TestCase

from core import data_export, data_relations
from core.affiliate_models import Notification
from core.agent_models import Agent, AgentTransfer
from core.backoffice_models import StaffGroup, StaffGroupPermission
from core.models import Bonus, Game, GameCategory, PlayerBankAccount, User, Wallet
from core.services import hash_password, login_admin

BASE = '/api/v1/admin/data/table'
PASSWORD = 'correct-horse-1'


class TableEditorTests(TestCase):
    def setUp(self):
        self.owner = self._admin('owner@example.com')
        self.owner_token = login_admin(self.owner.username, PASSWORD)['token']
        self.player = User.objects.create(
            username='player-one', role=User.Role.USER, password_hash=hash_password(PASSWORD),
        )
        self.wallet, _ = Wallet.objects.update_or_create(
            user=self.player, defaults={'main_balance': Decimal('100.00')},
        )

    def _admin(self, email, grants=None):
        group = None
        if grants is not None:
            group = StaffGroup.objects.create(name=f'role for {email}')
            for permission in grants:
                StaffGroupPermission.objects.create(group=group, module='database', permission=permission)
        return User.objects.create(username=email, role=User.Role.ADMIN, password_hash=hash_password(PASSWORD),
                                   staff_group_id=group.id if group else None)

    def _token(self, email, grants):
        return login_admin(self._admin(email, grants).username, PASSWORD)['token']

    def _grid(self, key='core.wallet', token=None, query=''):
        return self.client.get(f'{BASE}/{key}/grid{query}',
                               HTTP_AUTHORIZATION=f'Bearer {token or self.owner_token}')

    def _save(self, changes, key='core.wallet', token=None):
        return self.client.post(f'{BASE}/{key}/save', data=json.dumps({'changes': changes}),
                                content_type='application/json',
                                HTTP_AUTHORIZATION=f'Bearer {token or self.owner_token}')

    def _post(self, body, key='core.wallet', token=None):
        return self.client.post(f'{BASE}/{key}/save', data=json.dumps(body),
                                content_type='application/json',
                                HTTP_AUTHORIZATION=f'Bearer {token or self.owner_token}')

    def _refs(self, key, pk, token=None):
        return self.client.get(f'{BASE}/{key}/references?pk={pk}',
                               HTTP_AUTHORIZATION=f'Bearer {token or self.owner_token}')

    def _wallet_row(self, body):
        return next(r for r in body['rows'] if r['pk'] == self.wallet.id)

    def _cell(self, body, row, name):
        index = [c['name'] for c in body['columns']].index(name)
        return row['cells'][index]

    # --- grid ---------------------------------------------------------------

    def test_grid_describes_columns_and_serves_raw_values(self):
        res = self._grid(query='?limit=1000')
        self.assertEqual(res.status_code, 200)
        body = res.json()
        self.assertTrue(body['canEdit'])
        self.assertEqual(body['pk'], 'id')
        cols = {c['name']: c for c in body['columns']}

        self.assertEqual(cols['id']['lockedReason'], 'Primary key')
        self.assertFalse(cols['created_at']['editable'])
        self.assertFalse(cols['updated_at']['editable'])
        self.assertTrue(cols['main_balance']['editable'])
        self.assertEqual(cols['main_balance']['kind'], 'decimal')
        self.assertTrue(cols['user_id']['editable'])
        self.assertEqual([r['table'] for r in cols['user_id']['references']], ['users'])
        self.assertEqual(cols['user_id']['references'][0]['kind'], 'model')
        # New rows: the id fills itself, user_id must be given, balances start at 0.
        self.assertEqual(cols['id']['autoFill'], 'Next id')
        self.assertFalse(cols['id']['insertable'])
        self.assertTrue(cols['user_id']['required'])
        self.assertFalse(cols['main_balance']['required'])
        self.assertEqual(body['total'], Wallet.objects.count())
        self.assertTrue(body['canCreate'])
        self.assertTrue(body['canDelete'])
        # The export's readable column rides along, read-only, right after the FK.
        names = [c['name'] for c in body['columns']]
        self.assertEqual(names[names.index('user_id') + 1], 'user_username')
        self.assertEqual(cols['user_username']['kind'], 'label')
        self.assertFalse(cols['user_username']['editable'])

        row = self._wallet_row(body)
        self.assertEqual(self._cell(body, row, 'main_balance'), '100.00')
        self.assertEqual(self._cell(body, row, 'user_username'), 'player-one')

    def test_secret_columns_never_reach_the_grid(self):
        body = self._grid('core.user', query='?limit=1000').json()
        self.assertNotIn('password_hash', [c['name'] for c in body['columns']])

    def test_unknown_table_is_404(self):
        self.assertEqual(self._grid('core.nope').status_code, 404)

    def test_every_table_opens(self):
        from django.db import DatabaseError, transaction

        for table in data_export.list_tables():
            model = data_export._resolve_model(table['key'])
            try:
                with transaction.atomic():
                    model._default_manager.exists()
            except DatabaseError:
                continue  # dropped tables (the retired log tables) are hidden in the console
            with self.subTest(table=table['key']):
                res = self._grid(table['key'], query='?limit=5')
                self.assertEqual(res.status_code, 200, res.content[:300])
                body = res.json()
                for row in body['rows']:
                    self.assertEqual(len(row['cells']), len(body['columns']))

    def test_export_layout_is_unchanged(self):
        header, _ = data_export.build_table('core.wallet')
        self.assertEqual(header[header.index('user_id') + 1], 'user_username')

    # --- save ---------------------------------------------------------------

    def test_owner_saves_a_cell_and_it_is_audited(self):
        with mock.patch('core.data_edit_views.file_log_store.append') as audit:
            res = self._save([{'pk': self.wallet.id, 'column': 'main_balance',
                               'old': '100.00', 'value': '250.5'}])
        self.assertEqual(res.status_code, 200, res.content)
        self.assertEqual(res.json(), {'saved': 1, 'rows': 1, 'added': [], 'deleted': 0, 'needs': []})
        self.wallet.refresh_from_db()
        self.assertEqual(self.wallet.main_balance, Decimal('250.50'))

        record = audit.call_args[0][1]
        self.assertEqual(record['action'], 'database_edit')
        self.assertEqual(record['entity_type'], 'table:wallets')
        self.assertEqual(record['entity_id'], self.wallet.id)
        self.assertEqual(record['before_value'], {'main_balance': '100.00'})

    def test_a_bad_value_rejects_the_whole_batch(self):
        res = self._save([
            {'pk': self.wallet.id, 'column': 'currency', 'old': self.wallet.currency, 'value': 'USD'},
            {'pk': self.wallet.id, 'column': 'main_balance', 'old': '100.00', 'value': 'lots'},
        ])
        self.assertEqual(res.status_code, 400)
        cells = res.json()['cells']
        self.assertEqual([(c['pk'], c['column']) for c in cells], [(self.wallet.id, 'main_balance')])
        self.wallet.refresh_from_db()
        self.assertNotEqual(self.wallet.currency, 'USD')

    def test_a_cell_changed_meanwhile_is_a_conflict(self):
        Wallet.objects.filter(pk=self.wallet.pk).update(main_balance=Decimal('5.00'))
        res = self._save([{'pk': self.wallet.id, 'column': 'main_balance',
                           'old': '100.00', 'value': '1.00'}])
        self.assertEqual(res.status_code, 409)
        self.assertIn('5.00', res.json()['cells'][0]['message'])
        self.wallet.refresh_from_db()
        self.assertEqual(self.wallet.main_balance, Decimal('5.00'))

    def test_locked_columns_cannot_be_saved(self):
        res = self._save([{'pk': self.wallet.id, 'column': 'id', 'old': self.wallet.id, 'value': 999}])
        self.assertEqual(res.status_code, 400)
        self.assertIn('Primary key', res.json()['cells'][0]['message'])

    def test_a_foreign_key_must_point_at_a_real_row(self):
        res = self._save([{'pk': self.wallet.id, 'column': 'user_id',
                           'old': self.player.id, 'value': 987654321}])
        self.assertEqual(res.status_code, 400)
        self.assertEqual(res.json()['cells'][0]['column'], 'user_id')

    def test_booleans_and_unique_keys(self):
        cat = GameCategory.objects.create(name='Crash', slug='crash-test', is_active=True)
        other = GameCategory.objects.create(name='Fish', slug='fish-test')
        res = self._save([{'pk': cat.id, 'column': 'is_active', 'old': True, 'value': 'false'}],
                         key='core.gamecategory')
        self.assertEqual(res.status_code, 200, res.content)
        cat.refresh_from_db()
        self.assertFalse(cat.is_active)

        res = self._save([{'pk': other.id, 'column': 'slug', 'old': 'fish-test', 'value': 'crash-test'}],
                         key='core.gamecategory')
        self.assertEqual(res.status_code, 400)
        self.assertIn('refused', res.json()['error'])

    # --- grid filter --------------------------------------------------------

    def test_grid_can_show_only_the_rows_holding_a_value(self):
        other = User.objects.create(username='player-two')
        Wallet.objects.get_or_create(user=other)
        body = self._grid(query=f'?f.user_id={self.player.id}').json()
        self.assertEqual([r['pk'] for r in body['rows']], [self.wallet.id])
        self.assertEqual(body['total'], 1)
        self.assertEqual(body['filter'], [{'column': 'user_id', 'value': self.player.id}])
        self.assertEqual(self._grid(query='?f.nope=1').status_code, 400)

    # --- add rows -----------------------------------------------------------

    def test_a_new_row_is_added_with_its_defaults_and_audited(self):
        with mock.patch('core.data_edit_views.file_log_store.append') as audit:
            res = self._post({'inserts': [{'tempId': 'new:1',
                                           'values': {'name': 'Crash', 'slug': 'crash-new'}}]},
                             key='core.gamecategory')
        self.assertEqual(res.status_code, 200, res.content)
        added = res.json()['added']
        self.assertEqual(added[0]['tempId'], 'new:1')
        cat = GameCategory.objects.get(pk=added[0]['pk'])
        self.assertEqual((cat.slug, cat.is_active, cat.sort_order), ('crash-new', True, 0))
        record = audit.call_args[0][1]
        self.assertEqual(record['action'], 'database_insert')
        self.assertEqual(record['entity_id'], cat.id)
        self.assertEqual(record['after_value']['slug'], 'crash-new')

    def test_a_new_row_needs_its_required_columns(self):
        res = self._post({'inserts': [{'tempId': 'new:1', 'values': {'name': 'No slug'}}]},
                         key='core.gamecategory')
        self.assertEqual(res.status_code, 400)
        cells = res.json()['cells']
        self.assertEqual([(c['pk'], c['column']) for c in cells], [('new:1', 'slug')])
        self.assertIn('Required', cells[0]['message'])
        self.assertFalse(GameCategory.objects.filter(name='No slug').exists())

    def test_a_new_row_cannot_fill_automatic_columns(self):
        res = self._post({'inserts': [{'values': {'id': 5, 'name': 'X', 'slug': 'x-auto'}}]},
                         key='core.gamecategory')
        self.assertEqual(res.status_code, 400)
        self.assertIn('automatically', res.json()['cells'][0]['message'])

    def test_a_taken_unique_value_is_marked_on_its_cell(self):
        GameCategory.objects.create(name='Fish', slug='fish-taken')
        res = self._post({'inserts': [{'tempId': 'new:1',
                                       'values': {'name': 'Fish 2', 'slug': 'fish-taken'}}]},
                         key='core.gamecategory')
        self.assertEqual(res.status_code, 400)
        self.assertEqual([(c['pk'], c['column']) for c in res.json()['cells']], [('new:1', 'slug')])

    def test_a_new_row_must_point_at_rows_that_exist(self):
        # A declared foreign key...
        res = self._post({'inserts': [{'tempId': 'new:1', 'values': {'user_id': 987654321}}]})
        self.assertEqual(res.status_code, 400)
        cell = res.json()['cells'][0]
        self.assertEqual(cell['column'], 'user_id')
        self.assertEqual((cell['place']['table'], cell['place']['key']), ('users', 'core.user'))
        self.assertIn('987654321', cell['message'])
        # ...and a plain id column the model keeps loose.
        res = self._post({'inserts': [{'tempId': 'new:1',
                                       'values': {'type': 'info', 'user_id': 987654321}}]},
                         key='core.notification')
        self.assertEqual(res.status_code, 400)
        self.assertEqual(res.json()['cells'][0]['place']['table'], 'users')
        # Editing an existing row to a missing id is refused the same way.
        res = self._save([{'pk': self.wallet.id, 'column': 'user_id',
                           'old': self.player.id, 'value': 987654321}])
        self.assertEqual(res.json()['cells'][0]['place']['table'], 'users')

    def test_a_new_player_names_the_rows_it_still_needs(self):
        body = self._grid('core.user', query='?limit=1').json()
        self.assertEqual([c['table'] for c in body['companions']], ['wallets', 'user_settings'])

        res = self._post({'inserts': [{'tempId': 'new:1', 'values': {'username': 'grid-player'}}]},
                         key='core.user')
        self.assertEqual(res.status_code, 200, res.content)
        body = res.json()
        pk = body['added'][0]['pk']
        self.assertEqual(sorted((n['table'], n['column'], n['value']) for n in body['needs']),
                         [('user_settings', 'user_id', pk), ('wallets', 'user_id', pk)])
        # The place it names takes the row.
        res = self._post({'inserts': [{'values': {'user_id': pk}}]})
        self.assertEqual(res.status_code, 200, res.content)
        self.assertTrue(Wallet.objects.filter(user_id=pk).exists())

    # --- delete rows --------------------------------------------------------

    def test_a_row_nothing_points_at_is_deleted_and_audited(self):
        cat = GameCategory.objects.create(name='Lonely', slug='lonely')
        refs = self._refs('core.gamecategory', cat.id).json()
        self.assertEqual((refs['places'], refs['blocked']), ([], False))
        with mock.patch('core.data_edit_views.file_log_store.append') as audit:
            res = self._post({'deletes': [cat.id]}, key='core.gamecategory')
        self.assertEqual(res.status_code, 200, res.content)
        self.assertEqual(res.json()['deleted'], 1)
        self.assertFalse(GameCategory.objects.filter(pk=cat.id).exists())
        record = audit.call_args[0][1]
        self.assertEqual(record['action'], 'database_delete')
        self.assertEqual(record['before_value']['slug'], 'lonely')
        self.assertEqual(self._refs('core.gamecategory', cat.id).status_code, 404)

    def test_links_that_are_only_emptied_let_the_delete_go_ahead(self):
        cat = GameCategory.objects.create(name='Arcade', slug='arcade-x')
        game = Game.objects.create(name='Pong', slug='pong-x', category='arcade-x', category_ref=cat)
        refs = self._refs('core.gamecategory', cat.id).json()
        self.assertEqual(
            [(p['table'], p['column'], p['count'], p['effect'], p['blocking']) for p in refs['places']],
            [('games', 'category_ref_id', 1, 'cleared', False)],
        )
        self.assertFalse(refs['blocked'])
        res = self._post({'deletes': [cat.id]}, key='core.gamecategory')
        self.assertEqual(res.status_code, 200, res.content)
        game.refresh_from_db()
        self.assertIsNone(game.category_ref_id)

    def test_rows_that_would_be_deleted_too_block_the_delete(self):
        refs = self._refs('core.user', self.player.id).json()
        self.assertTrue(refs['blocked'])
        wallets = next(p for p in refs['places'] if p['table'] == 'wallets')
        self.assertEqual((wallets['column'], wallets['count'], wallets['effect'], wallets['key']),
                         ('user_id', 1, 'deleted', 'core.wallet'))
        res = self._post({'deletes': [self.player.id]}, key='core.user')
        self.assertEqual(res.status_code, 409)
        body = res.json()
        self.assertEqual(body['places'][0]['pk'], self.player.id)
        self.assertIn('wallets', [p['table'] for p in body['places'][0]['places']])
        self.assertTrue(User.objects.filter(pk=self.player.id).exists())
        self.assertTrue(Wallet.objects.filter(pk=self.wallet.pk).exists())

    def test_a_loose_link_that_would_break_blocks_the_delete(self):
        user = User.objects.create(username='only-notified')
        Notification.objects.create(user_id=user.id, type='info')
        refs = self._refs('core.user', user.id).json()
        self.assertEqual([(p['table'], p['effect'], p['kind']) for p in refs['places']],
                         [('notifications', 'broken', 'loose')])
        self.assertEqual(self._post({'deletes': [user.id]}, key='core.user').status_code, 409)
        self.assertTrue(User.objects.filter(pk=user.id).exists())

    def test_history_columns_keep_the_old_id_and_do_not_block(self):
        staff = User.objects.create(username='old-staff', role=User.Role.ADMIN)
        made = User.objects.create(username='made-by-staff', created_by=staff.id)
        refs = self._refs('core.user', staff.id).json()
        self.assertEqual([(p['table'], p['column'], p['effect']) for p in refs['places']],
                         [('users', 'created_by', 'kept')])
        self.assertFalse(refs['blocked'])
        res = self._post({'deletes': [staff.id]}, key='core.user')
        self.assertEqual(res.status_code, 200, res.content)
        made.refresh_from_db()
        self.assertEqual(made.created_by, staff.id)

    def test_an_edit_in_the_same_save_counts_before_the_delete(self):
        parent = Bonus.objects.create(name='Parent', bonus_type='deposit', value_type='percentage',
                                      value_amount=Decimal('10'))
        child = Bonus.objects.create(name='Child', bonus_type='deposit', value_type='percentage',
                                     value_amount=Decimal('5'), parent_bonus_id=parent.id)
        self.assertTrue(self._refs('core.bonus', parent.id).json()['blocked'])
        res = self._post({
            'changes': [{'pk': child.id, 'column': 'parent_bonus_id', 'old': parent.id, 'value': None}],
            'deletes': [parent.id],
        }, key='core.bonus')
        self.assertEqual(res.status_code, 200, res.content)
        self.assertFalse(Bonus.objects.filter(pk=parent.id).exists())

    def test_a_row_cannot_be_edited_and_deleted_in_one_save(self):
        res = self._post({
            'changes': [{'pk': self.wallet.id, 'column': 'currency',
                         'old': self.wallet.currency, 'value': 'USD'}],
            'deletes': [self.wallet.id],
        })
        self.assertEqual(res.status_code, 400)

    def test_typed_links_follow_their_type_column(self):
        agent = Agent.objects.create(code='AG-T1', name='Agent T1')
        AgentTransfer.objects.create(agent=agent, counterparty_type='player',
                                     counterparty_id=self.player.id, direction='down',
                                     amount=Decimal('5'))
        places = self._refs('core.user', self.player.id).json()['places']
        typed = next(p for p in places if p['table'] == 'agent_transfers')
        self.assertEqual(typed['when'], {'column': 'counterparty_type', 'value': 'player'})
        self.assertTrue(typed['blocking'])

    def test_database_only_constraints_are_found(self):
        from django.db import router

        alias = router.db_for_read(PlayerBankAccount)
        link = next(l for l in data_relations.outgoing(PlayerBankAccount, alias) if l.column == 'user_id')
        self.assertEqual((link.kind, link.target._meta.db_table, link.effect),
                         ('database', 'users', 'deleted'))

    def test_every_incoming_link_can_be_counted(self):
        from django.db import router

        for table in data_export.list_tables():
            model = data_export._resolve_model(table['key'])
            alias = router.db_for_read(model)
            if not data_relations.incoming(model, alias):
                continue
            with self.subTest(table=table['key']):
                data_relations.impact(model, [model._meta.pk.to_python('1')], alias)

    # --- permissions --------------------------------------------------------

    def test_a_role_without_edit_views_but_cannot_save(self):
        token = self._token('viewer@example.com', grants=['view'])
        body = self._grid(token=token).json()
        self.assertFalse(body['canEdit'])
        self.assertTrue(body['editBlockedReason'])
        res = self._save([{'pk': self.wallet.id, 'column': 'main_balance',
                           'old': '100.00', 'value': '1.00'}], token=token)
        self.assertEqual(res.status_code, 403)

    def test_a_role_with_edit_can_save(self):
        token = self._token('editor@example.com', grants=['view', 'edit'])
        res = self._save([{'pk': self.wallet.id, 'column': 'main_balance',
                           'old': '100.00', 'value': '1.00'}], token=token)
        self.assertEqual(res.status_code, 200, res.content)

    def test_adding_and_deleting_need_their_own_grants(self):
        cat = GameCategory.objects.create(name='Keep', slug='keep-me')
        new_row = {'inserts': [{'values': {'name': 'N', 'slug': 'n-new'}}]}

        token = self._token('editor-only@example.com', grants=['view', 'edit'])
        body = self._grid(token=token).json()
        self.assertEqual((body['canEdit'], body['canCreate'], body['canDelete']), (True, False, False))
        self.assertIn('add rows', body['createBlockedReason'])
        self.assertEqual(self._post(new_row, key='core.gamecategory', token=token).status_code, 403)
        self.assertEqual(self._post({'deletes': [cat.id]}, key='core.gamecategory', token=token).status_code, 403)

        token = self._token('adder@example.com', grants=['view', 'create', 'delete'])
        self.assertEqual(self._post(new_row, key='core.gamecategory', token=token).status_code, 200)
        self.assertEqual(self._post({'deletes': [cat.id]}, key='core.gamecategory', token=token).status_code, 200)
