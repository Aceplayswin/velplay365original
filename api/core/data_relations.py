"""Which rows point at which, for adding and deleting rows in System > Database.

A row names a row in another table in one of three ways, and the editor treats
them alike:

* **model** — a ``ForeignKey`` / ``OneToOneField`` declared on the model;
* **database** — a ``FOREIGN KEY`` constraint in MySQL on a column the model
  keeps as a plain integer (``player_bank_accounts.user_id``), read from
  ``information_schema`` so it follows the live schema;
* **loose** — a plain id column that names a row by convention only
  (``manual_wallet_adjustments.user_id``): ``super_admin_data.SOFT_REFS`` plus
  the few extra columns listed below.

Adding or editing a row: every id in a link column must name a row that exists
(:func:`missing_targets`), and the editor tells the admin which table to add it
to. A new player also needs a wallet and a settings row (:data:`COMPANIONS`).

Deleting a row: :func:`impact` lists every table that still has rows pointing
at it, how many, and what the delete would do to them:

``cleared``  the link is emptied (``SET NULL``) — the delete may go ahead;
``kept``     a history column keeps the old id on purpose — may go ahead;
``deleted``  they would be deleted with it (``CASCADE``) — blocked;
``refused``  the database or the model protects them — blocked;
``broken``   a loose link would name a row that no longer exists — blocked.

A blocked delete names its places so the admin can clear them first.
"""

from __future__ import annotations

import time
from dataclasses import dataclass
from threading import Lock

from django.db import connections, models
from django.db.models import Count

from core.data_export import _exportable_models, _label_for, table_key
from core.super_admin_data import SOFT_REFS

EFFECTS_THAT_BLOCK = frozenset({'deleted', 'refused', 'broken'})

# Loose links SOFT_REFS does not list (that map serves the Super Admin console,
# which shows these columns as plain numbers).
EXTRA_LOOSE = {
    ('users', 'created_by'): 'users',
    ('agents', 'created_by'): 'users',
    ('affiliate_managers', 'created_by'): 'users',
    ('notifications', 'admin_id'): 'users',
}

# A column that names a row in one table or another, depending on a type column:
# (table, column, type column, type value, target table).
TYPED_LINKS = (
    ('agent_transfers', 'counterparty_id', 'counterparty_type', 'agent', 'agents'),
    ('agent_transfers', 'counterparty_id', 'counterparty_type', 'player', 'users'),
    ('agent_settlements', 'counterparty_id', 'counterparty_type', 'agent', 'agents'),
    ('agent_settlements', 'counterparty_id', 'counterparty_type', 'player', 'users'),
)

# History columns: they record which row was involved at the time and are meant
# to outlive it (the models say so: the ledger's soft references, a payout's
# snapshotted method, the staff member behind an adjustment), so deleting that
# row leaves them as they are instead of blocking.
HISTORY_COLUMNS = frozenset({
    ('users', 'created_by'),
    ('agents', 'created_by'),
    ('affiliate_managers', 'created_by'),
    ('manual_wallet_adjustments', 'admin_id'),
    ('affiliate_commission_ledger', 'referral_id'),
    ('affiliate_commission_ledger', 'source_affiliate_id'),
    ('affiliate_commission_ledger', 'payout_id'),
    ('affiliate_commission_ledger', 'run_id'),
    ('affiliate_commission_statements', 'run_id'),
    ('affiliate_payouts', 'method_id'),
    ('affiliate_player_assignments', 'referral_id'),
    ('affiliate_player_assignments', 'from_affiliate_id'),
    ('affiliate_player_assignments', 'to_affiliate_id'),
    ('affiliate_player_assignments', 'assigned_by'),
})

# Rows the app expects beside a new row: (table, column holding the new row's
# id, (column, value) the new row must have for it to apply). Signup gives every
# player a wallet and a settings row, and much of the app assumes both exist
# (see super_admin_data._complete_player).
COMPANIONS = {
    'users': (
        ('wallets', 'user_id', ('role', 'user')),
        ('user_settings', 'user_id', ('role', 'user')),
    ),
}

_DB_FOREIGN_KEYS = """
    SELECT k.TABLE_NAME, k.COLUMN_NAME, k.REFERENCED_TABLE_NAME,
           k.REFERENCED_COLUMN_NAME, r.DELETE_RULE
      FROM information_schema.KEY_COLUMN_USAGE k
      JOIN information_schema.REFERENTIAL_CONSTRAINTS r
        ON r.CONSTRAINT_SCHEMA = k.CONSTRAINT_SCHEMA
       AND r.CONSTRAINT_NAME = k.CONSTRAINT_NAME
       AND r.TABLE_NAME = k.TABLE_NAME
     WHERE k.TABLE_SCHEMA = DATABASE()
       AND k.REFERENCED_TABLE_NAME IS NOT NULL
"""

# The schema changes only with a deploy; re-reading it every five minutes keeps
# information_schema off the hot path without going stale for long.
_TTL_SECONDS = 300
_cache: dict = {}
_cache_lock = Lock()


@dataclass(frozen=True)
class Link:
    source: type            # the model whose column holds the id
    column: str             # that column (attname)
    target: type            # the model the id names
    target_column: str      # the column it matches there (its primary key, as a rule)
    kind: str               # 'model' | 'database' | 'loose'
    on_delete: str          # 'cascade' | 'set_null' | 'restrict' | 'none'
    history: bool = False
    when: tuple | None = None  # (type column, value) for a typed link

    @property
    def effect(self) -> str:
        """What deleting the target row does to rows holding this link."""
        if self.on_delete == 'cascade':
            return 'deleted'
        if self.on_delete == 'set_null':
            return 'cleared'
        if self.on_delete == 'restrict':
            return 'refused'
        return 'kept' if self.history else 'broken'

    def target_info(self) -> dict:
        return {
            'table': self.target._meta.db_table,
            'key': table_key(self.target),
            'label': _label_for(self.target),
            'column': self.target_column,
            'kind': self.kind,
            'when': {'column': self.when[0], 'value': self.when[1]} if self.when else None,
        }

    def applies_to(self, obj) -> bool:
        return not self.when or str(getattr(obj, self.when[0], None)) == self.when[1]


@dataclass
class _Schema:
    links: list
    by_table: dict


def _django_rule(on_delete):
    if on_delete is models.CASCADE:
        return 'cascade'
    if on_delete in (models.SET_NULL, models.SET_DEFAULT):
        return 'set_null'
    if on_delete in (models.PROTECT, models.RESTRICT):
        return 'restrict'
    if on_delete is models.DO_NOTHING:
        return None  # the database decides
    return 'set_null'  # models.SET(...): the link is replaced by a value


def _db_rule(rule: str) -> str:
    rule = (rule or '').upper()
    if rule == 'CASCADE':
        return 'cascade'
    if rule in ('SET NULL', 'SET DEFAULT'):
        return 'set_null'
    return 'restrict'  # RESTRICT, NO ACTION


def _field_by_column(model, column):
    return next((f for f in model._meta.concrete_fields if f.column == column), None)


def _field_by_attname(model, attname):
    return next((f for f in model._meta.concrete_fields if f.attname == attname), None)


def _read_database(alias) -> tuple[set, dict]:
    """``(tables that exist, {(table, column): (ref table, ref column, rule)})``."""
    conn = connections[alias]
    with conn.cursor() as cursor:
        tables = set(conn.introspection.table_names(cursor))
        foreign_keys = {}
        if conn.vendor == 'mysql':
            cursor.execute(_DB_FOREIGN_KEYS)
            for table, column, ref_table, ref_column, rule in cursor.fetchall():
                foreign_keys[(table, column)] = (ref_table, ref_column, rule)
    return tables, foreign_keys


def _build(alias) -> _Schema:
    tables, db_keys = _read_database(alias)
    # Dropped tables (the retired log tables) have models but no rows to count.
    by_table = {
        m._meta.db_table: m for m in _exportable_models() if m._meta.db_table in tables
    }
    links = []
    linked = set()  # (table, column) already covered by a stronger kind

    for model in by_table.values():
        table = model._meta.db_table
        for f in model._meta.concrete_fields:
            if not isinstance(f, models.ForeignKey):  # OneToOneField included
                continue
            target = f.related_model
            if target._meta.db_table not in by_table:
                continue
            rule = _django_rule(f.remote_field.on_delete)
            if rule is None:
                db = db_keys.get((table, f.column))
                rule = _db_rule(db[2]) if db else 'none'
            links.append(Link(model, f.attname, target, f.target_field.attname, 'model', rule,
                              history=(table, f.attname) in HISTORY_COLUMNS))
            linked.add((table, f.attname))

    for (table, column), (ref_table, ref_column, rule) in db_keys.items():
        source, target = by_table.get(table), by_table.get(ref_table)
        field = source and _field_by_column(source, column)
        if not field or not target or (table, field.attname) in linked:
            continue
        target_field = _field_by_column(target, ref_column) or target._meta.pk
        links.append(Link(source, field.attname, target, target_field.attname, 'database',
                          _db_rule(rule), history=(table, field.attname) in HISTORY_COLUMNS))
        linked.add((table, field.attname))

    for (table, column), ref_table in {**SOFT_REFS, **EXTRA_LOOSE}.items():
        source, target = by_table.get(table), by_table.get(ref_table)
        if not source or not target or (table, column) in linked:
            continue
        if not _field_by_attname(source, column):
            continue
        links.append(Link(source, column, target, target._meta.pk.attname, 'loose', 'none',
                          history=(table, column) in HISTORY_COLUMNS))
        linked.add((table, column))

    for table, column, type_column, type_value, ref_table in TYPED_LINKS:
        source, target = by_table.get(table), by_table.get(ref_table)
        if not source or not target or not _field_by_attname(source, column):
            continue
        links.append(Link(source, column, target, target._meta.pk.attname, 'loose', 'none',
                          when=(type_column, type_value)))

    return _Schema(links=links, by_table=by_table)


def _schema(alias) -> _Schema:
    key = (alias, connections[alias].settings_dict.get('NAME'))
    now = time.monotonic()
    with _cache_lock:
        hit = _cache.get(key)
        if hit and now - hit[0] < _TTL_SECONDS:
            return hit[1]
    schema = _build(alias)
    with _cache_lock:
        _cache[key] = (now, schema)
    return schema


# --------------------------------------------------------------------------
# Outgoing: what a row points at
# --------------------------------------------------------------------------

def outgoing(model, alias) -> list[Link]:
    return [link for link in _schema(alias).links if link.source is model]


def column_links(model, alias) -> dict[str, list[dict]]:
    """``{column: [target info]}`` for the editor's column headers."""
    out: dict[str, list[dict]] = {}
    for link in outgoing(model, alias):
        out.setdefault(link.column, []).append(link.target_info())
    return out


def missing_targets(obj, alias, columns=None) -> list[tuple[Link, object]]:
    """Link columns of ``obj`` whose id names no row, as ``[(link, value)]``.

    ``columns`` limits the check to those attnames (an edit checks only what it
    changes; a typed link is checked again when its type column changes).
    """
    out = []
    for link in outgoing(type(obj), alias):
        if columns is not None and link.column not in columns and not (
            link.when and link.when[0] in columns
        ):
            continue
        value = getattr(obj, link.column, None)
        if value in (None, '') or not link.applies_to(obj):
            continue
        exists = link.target._base_manager.using(alias).filter(
            **{link.target_column: value}
        ).exists()
        if not exists:
            out.append((link, value))
    return out


def missing_message(link: Link, value) -> str:
    where = f'{link.target._meta.db_table}'
    if link.when:
        where += f' (because {link.when[0]} is {link.when[1]})'
    return (f'There is no row {value} in {where}. Add that row there first, '
            f'or use an id that exists.')


# --------------------------------------------------------------------------
# Incoming: what points at a row
# --------------------------------------------------------------------------

def incoming(model, alias) -> list[Link]:
    return [link for link in _schema(alias).links if link.target is model]


def impact(model, pks, alias) -> dict:
    """``{pk: [place]}``: every table with rows still pointing at each row.

    A place is ``{table, key, label, column, when, count, effect, blocking,
    kind}``. Rows of the same table that are being deleted in the same batch do
    not count against each other.
    """
    pks = list(pks)
    places = {pk: [] for pk in pks}
    if not pks:
        return places
    pk_attname = model._meta.pk.attname

    for link in incoming(model, alias):
        if link.target_column == pk_attname:
            by_value = {pk: pk for pk in pks}
        else:
            by_value = dict(
                model._base_manager.using(alias).filter(pk__in=pks)
                .values_list(link.target_column, 'pk')
            )
        if not by_value:
            continue
        qs = link.source._base_manager.using(alias).filter(
            **{f'{link.column}__in': list(by_value)}
        )
        if link.when:
            qs = qs.filter(**{link.when[0]: link.when[1]})
        if link.source is model:
            qs = qs.exclude(pk__in=pks)
        counts = qs.order_by().values(link.column).annotate(n=Count('pk'))
        for row in counts:
            pk = by_value.get(row[link.column])
            if pk is None or not row['n']:
                continue
            places[pk].append({
                'table': link.source._meta.db_table,
                'key': table_key(link.source),
                'label': _label_for(link.source),
                'column': link.column,
                'when': {'column': link.when[0], 'value': link.when[1]} if link.when else None,
                'count': row['n'],
                'effect': link.effect,
                'blocking': link.effect in EFFECTS_THAT_BLOCK,
                'kind': link.kind,
            })

    for found in places.values():
        found.sort(key=lambda p: (not p['blocking'], -p['count'], p['label'], p['column']))
    return places


# --------------------------------------------------------------------------
# Companions: rows a new row needs beside it
# --------------------------------------------------------------------------

def companions(model, alias) -> list[dict]:
    """The rows a new row of ``model`` usually needs beside it, for the editor."""
    out = []
    by_table = _schema(alias).by_table
    for table, column, when in COMPANIONS.get(model._meta.db_table, ()):
        other = by_table.get(table)
        if other is None:
            continue
        out.append({
            'table': table, 'key': table_key(other), 'label': _label_for(other),
            'column': column,
            'when': {'column': when[0], 'value': when[1]} if when else None,
        })
    return out


def companions_missing(obj, alias) -> list[dict]:
    """The companion rows ``obj`` (just saved) does not have yet."""
    out = []
    for item in companions(type(obj), alias):
        when = item['when']
        if when and str(getattr(obj, when['column'], None)) != when['value']:
            continue
        other = _schema(alias).by_table[item['table']]
        if not other._base_manager.using(alias).filter(**{item['column']: obj.pk}).exists():
            out.append({**item, 'value': obj.pk})
    return out
