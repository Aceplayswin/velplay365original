"""Editing table rows from System > Database.

The Database page opens any table as a spreadsheet. With the ``database``
module's grants an account can change cells (``edit``), add rows (``create``)
and delete rows (``delete``), all saved together. Two halves:

* :func:`build_grid` — one page of a table with the **raw** values (ISO dates,
  ``true``/``false``, exact decimals) the editor needs, plus per-column
  metadata: type, whether it can be edited and why not, nullability, choices,
  which table an id points at, and what a new row starts with. The export's
  readable columns for foreign keys (``user_username`` beside ``user_id``) ride
  along read-only, so the sheet reads like the download.
* :func:`save_changes` — applies a batch of cell edits, new rows and deletes in
  one transaction. Every value is validated by its model field (type, length,
  choices, uniqueness); every id must name a row that exists
  (``core.data_relations``). A delete is refused while other rows would be
  deleted with it, are protected, or would be left pointing at nothing; only
  links that are simply emptied let it go ahead. Any failure, or a cell that
  changed in the database since the editor loaded it, rejects the whole batch
  and nothing is written.

Primary keys, created-at stamps, auto-updated stamps, binary columns and secret
columns (see ``data_export.SENSITIVE_FIELDS``, which never even reach the
sheet) are locked. Everything else is editable on every table, money tables
included — a direct edit skips the ledger, which is why it needs its own grant
and is written to the admin audit log.
"""

from __future__ import annotations

import json
from collections import OrderedDict
from datetime import date, datetime, time, timedelta

from django.core.exceptions import NON_FIELD_ERRORS, ValidationError
from django.db import IntegrityError, models, router, transaction
from django.db.models import ProtectedError, RestrictedError
from django.utils import timezone
from django.utils.dateparse import parse_date, parse_datetime, parse_time

from core import data_relations
from core.data_export import IST, _label_for, _plain_fields, _resolve_model, table_layout

MAX_CHANGES = 500
MAX_ROWS = 100  # new rows, and deleted rows, per save

_TEXT_KINDS = ('text', 'longtext')


class EditRejected(Exception):
    """A batch that was not saved. ``cells`` says which cells and why; a delete
    that is blocked also names the ``places`` still pointing at its row."""

    def __init__(self, message: str, cells: list[dict], status: int = 400, places=None):
        super().__init__(message)
        self.cells = cells
        self.status = status
        self.places = places or []


# --------------------------------------------------------------------------
# Columns
# --------------------------------------------------------------------------

def _kind(field) -> str:
    if isinstance(field, (models.ForeignKey, models.OneToOneField)):
        return _kind(field.target_field)
    if isinstance(field, models.BooleanField):
        return 'bool'
    if isinstance(field, models.DateTimeField):
        return 'datetime'
    if isinstance(field, models.DateField):
        return 'date'
    if isinstance(field, models.TimeField):
        return 'time'
    if isinstance(field, models.DecimalField):
        return 'decimal'
    if isinstance(field, models.FloatField):
        return 'float'
    if isinstance(field, (models.IntegerField, models.AutoField)):
        return 'int'
    if isinstance(field, models.JSONField):
        return 'json'
    if isinstance(field, models.BinaryField):
        return 'binary'
    if isinstance(field, models.TextField):
        return 'longtext'
    return 'text'


def _locked_reason(field) -> str | None:
    """Why a column cannot be edited, or ``None`` when it can."""
    if field.primary_key:
        return 'Primary key'
    if getattr(field, 'auto_now_add', False) or field.name == 'created_at':
        return 'Set when the row was created'
    if getattr(field, 'auto_now', False):
        return 'Updated automatically on save'
    if isinstance(field, models.BinaryField):
        return 'Binary data'
    if not field.editable:
        return 'Managed by the system'
    return None


def _is_auto_pk(field) -> bool:
    # BigAutoField and SmallAutoField count as AutoField (Django's AutoFieldMeta).
    return field.primary_key and isinstance(field, models.AutoField)


def _insertable(field) -> bool:
    """Whether a new row takes a value for this column from the editor."""
    if field.primary_key:
        return not _is_auto_pk(field)  # a typed key (login_attempts.account_key) is entered
    return _locked_reason(field) is None


def _auto_fill(field) -> str | None:
    """What fills this column on a new row when the editor leaves it alone."""
    if _is_auto_pk(field):
        return 'Next id'
    if (getattr(field, 'auto_now_add', False) or getattr(field, 'auto_now', False)
            or field.name == 'created_at'):
        return 'Now'
    if field.has_default() and callable(field.default):
        sample = field.get_default()
        if isinstance(sample, datetime):
            return 'Now'
        if isinstance(sample, date):
            return 'Today'
        if not isinstance(sample, (dict, list)):
            return 'Automatic'
    return None


def _default(field):
    """The value a new row shows in this column before the admin touches it."""
    if _is_auto_pk(field) or _auto_fill(field):
        return None
    try:
        return _raw(field, field.get_default())
    except Exception:  # pragma: no cover - an exotic default; the API fills it in
        return None


def _required(field) -> bool:
    """A new row cannot be saved with this column left empty."""
    if not _insertable(field) or field.has_default() or field.null:
        return False
    return not (field.blank and field.empty_strings_allowed)


def _column(field, links=None) -> dict:
    kind = _kind(field)
    reason = _locked_reason(field)
    out = {
        'name': field.attname,
        'kind': kind,
        'editable': reason is None,
        'lockedReason': reason,
        'nullable': bool(field.null),
        'choices': None,
        'maxLength': getattr(field, 'max_length', None),
        # The tables an id in this column names (several for a typed link).
        'references': links or None,
        # New rows: whether the admin fills this column, what fills it
        # otherwise, what it starts with, and whether it must be filled.
        'insertable': _insertable(field),
        'autoFill': _auto_fill(field),
        'default': _default(field),
        'required': _required(field),
    }
    if field.choices:
        out['choices'] = [
            [_raw(field, value), str(label)]
            for value, label in field.flatchoices
        ]
    return out


def _derived_column(field, name: str) -> dict:
    return {
        'name': name,
        'kind': 'label',
        'editable': False,
        'lockedReason': f'Looked up from {field.related_model._meta.db_table} — edit {field.attname} instead',
        'nullable': True,
        'choices': None,
        'maxLength': None,
        'references': None,
        'insertable': False,
        'autoFill': 'Looked up',
        'default': None,
        'required': False,
    }


# --------------------------------------------------------------------------
# Values
# --------------------------------------------------------------------------

def _raw(field, value):
    """A stored value as the editor shows and sends it back (JSON-safe)."""
    if value is None:
        return None
    if _kind(field) == 'json':
        try:
            return json.dumps(value, ensure_ascii=False, default=str)
        except (TypeError, ValueError):
            return str(value)
    if isinstance(value, bool):
        return value
    if isinstance(value, models.Model):
        value = value.pk
    if isinstance(value, (int, float)):
        return value
    if isinstance(value, datetime):
        if timezone.is_aware(value):
            value = timezone.localtime(value, IST)
        stamp = value.strftime('%Y-%m-%d %H:%M:%S')
        return f'{stamp}.{value.microsecond:06d}' if value.microsecond else stamp
    if isinstance(value, (date, time)):
        return value.isoformat()
    if isinstance(value, (bytes, bytearray, memoryview)):
        return None
    if isinstance(value, timedelta):
        return str(value)
    # Decimal (kept exact as a string), UUID and anything else.
    return str(value)


def _derived_raw(value):
    if value is None:
        return None
    if isinstance(value, (bool, int, float)):
        return value
    return str(value)


def _parse(field, value):
    """The value the editor sent, as the Python value the field stores.

    Validation proper (type, length, choices, FK target) is ``field.clean``'s
    job; this only turns the editor's text into something it can check.
    """
    kind = _kind(field)

    if isinstance(value, str) and value.strip() == '':
        if kind in _TEXT_KINDS:
            # A cleared text cell: NULL where the column allows it, else ''.
            return None if field.null else ''
        value = None
    if value is None:
        return None

    if kind == 'bool':
        if isinstance(value, bool):
            return value
        text = str(value).strip().lower()
        if text in ('true', '1', 'yes', 'y'):
            return True
        if text in ('false', '0', 'no', 'n'):
            return False
        raise ValidationError('Use TRUE or FALSE.')

    if kind == 'json':
        if not isinstance(value, str):
            return value
        try:
            return json.loads(value)
        except ValueError:
            raise ValidationError('Not valid JSON.')

    if kind == 'datetime':
        text = str(value).strip()
        parsed = parse_datetime(text)
        if parsed is None:
            day = parse_date(text)
            parsed = datetime.combine(day, time()) if day else None
        if parsed is None:
            raise ValidationError('Use YYYY-MM-DD HH:MM:SS.')
        if timezone.is_naive(parsed):
            # The editor shows IST (settings.TIME_ZONE), so it is read as IST.
            parsed = timezone.make_aware(parsed, IST)
        return parsed

    if kind == 'date':
        parsed = parse_date(str(value).strip())
        if parsed is None:
            raise ValidationError('Use YYYY-MM-DD.')
        return parsed

    if kind == 'time':
        parsed = parse_time(str(value).strip())
        if parsed is None:
            raise ValidationError('Use HH:MM:SS.')
        return parsed

    if kind in ('int', 'decimal', 'float') and isinstance(value, str):
        value = value.strip().replace(',', '')

    return value


def _message(exc: ValidationError) -> str:
    return ' '.join(str(m) for m in exc.messages) or 'Invalid value.'


def _clean(field, value, obj):
    """``field.clean`` without the foreign-key lookup.

    Whether an id names a real row is ``data_relations.missing_targets``' job,
    for declared foreign keys and plain id columns alike, so the editor gets
    one message that says which table to add the row to.
    """
    if field.is_relation:
        value = field.to_python(value)
        models.Field.validate(field, value, obj)  # null, blank, choices
        field.run_validators(value)
        return value
    return field.clean(value, obj)


def _missing_problem(pk, link, value) -> dict:
    return {
        'pk': pk,
        'column': link.column,
        'message': data_relations.missing_message(link, value),
        'place': link.target_info(),
    }


def _snapshot(model, obj) -> dict:
    """Every visible column of a row, as the editor shows it (for the audit log)."""
    return {f.attname: _raw(f, getattr(obj, f.attname, None)) for f in _plain_fields(model)}


# --------------------------------------------------------------------------
# Read
# --------------------------------------------------------------------------

def _filters(fields: dict, where) -> list[tuple]:
    """``[(field, value)]`` from the editor's ``[(column, raw value)]`` filter."""
    out = []
    for column, raw in where or ():
        field = fields.get(column)
        if field is None:
            raise ValueError(f'Cannot filter on {column}.')
        try:
            value = _parse(field, raw)
            if value is not None:
                value = (field.target_field if field.is_relation else field).to_python(value)
        except ValidationError as exc:
            raise ValueError(f'{column}: {_message(exc)}')
        out.append((field, value))
    return out


def build_grid(key: str, offset: int = 0, limit: int = 100, where=None) -> dict:
    """One page of a table for the editor: columns, then rows of raw values.

    ``where`` — ``[(column, raw value)]`` — shows only the rows holding those
    values; the editor opens a table that way to show the rows pointing at
    another one.
    """
    model = _resolve_model(key)
    fields = _plain_fields(model)
    layout = table_layout(fields)
    pk_field = model._meta.pk
    alias = router.db_for_read(model)
    links = data_relations.column_links(model, alias)
    filters = _filters({f.attname: f for f in fields}, where)

    columns = []
    for f, _, derived_name in layout:
        columns.append(_column(f, links.get(f.attname)))
        if derived_name:
            columns.append(_derived_column(f, derived_name))

    qs = model._default_manager.all()
    for field, value in filters:
        qs = qs.filter(**({f'{field.attname}__isnull': True} if value is None
                          else {field.attname: value}))
    total = qs.count()
    select = [f.name for f, label_field, _ in layout if label_field]
    if select:
        qs = qs.select_related(*select)
    # One row past the page tells the editor whether a next page exists.
    page = list(qs.order_by('pk')[offset:offset + limit + 1])

    rows = []
    for obj in page[:limit]:
        cells = []
        for f, label_field, derived_name in layout:
            cells.append(_raw(f, getattr(obj, f.attname, None)))
            if derived_name:
                related = getattr(obj, f.name, None)
                cells.append(_derived_raw(getattr(related, label_field, None)) if related else None)
        rows.append({'pk': _raw(pk_field, obj.pk), 'cells': cells})

    return {
        'key': key,
        'table': model._meta.db_table,
        'label': _label_for(model),
        'pk': pk_field.attname,
        'columns': columns,
        'rows': rows,
        'offset': offset,
        'limit': limit,
        'hasMore': len(page) > limit,
        'total': total,
        'filter': [{'column': f.attname, 'value': _raw(f, v)} for f, v in filters],
        # Rows a new row here needs beside it (a player's wallet and settings).
        'companions': data_relations.companions(model, alias),
    }


def row_references(key: str, pk) -> dict:
    """Everything still pointing at one row, and whether that blocks deleting it."""
    model = _resolve_model(key)
    alias = router.db_for_read(model)
    try:
        value = model._meta.pk.to_python(pk)
    except ValidationError:
        raise ValueError('A row id is not valid for this table.')
    if not model._base_manager.using(alias).filter(pk=value).exists():
        raise LookupError('This row no longer exists.')
    places = data_relations.impact(model, [value], alias)[value]
    return {
        'table': model._meta.db_table,
        'pk': _raw(model._meta.pk, value),
        'places': places,
        'blocked': any(p['blocking'] for p in places),
    }


# --------------------------------------------------------------------------
# Write
# --------------------------------------------------------------------------

def _as_list(value, name: str) -> list:
    if value is None:
        return []
    if not isinstance(value, list):
        raise ValueError(f'{name} must be a list.')
    return value


def _check_pk(pk) -> None:
    if isinstance(pk, bool) or not isinstance(pk, (int, str)):
        raise ValueError('A row id is not valid for this table.')


def _attname(model, name: str) -> str:
    try:
        return model._meta.get_field(name).attname
    except Exception:
        return name


def save_changes(key: str, changes=None, inserts=None, deletes=None) -> dict:
    """Apply one batch from the editor, all or nothing.

    ``changes``  ``[{pk, column, old, value}]`` cell edits. ``old`` is the value
                 the editor loaded: a cell whose stored value no longer matches
                 it was changed by someone else meanwhile, and the batch is
                 refused (409) rather than overwrite that change unseen.
    ``inserts``  ``[{tempId, values: {column: value}}]`` new rows. Columns left
                 out take their defaults; ``tempId`` names the row in problems.
    ``deletes``  ``[pk]`` rows to delete. Refused (409, with ``places``) while
                 other rows would be deleted with one, are protected, or would
                 be left naming a row that no longer exists.

    Edits are applied first and deletes last, so an edit in the same batch
    that empties a link (``users.created_by``) counts before the delete check.

    Returns ``{table, saved, rows, inserted, deleted, needs}``. ``rows`` /
    ``inserted`` / ``deleted`` carry before and after values for the audit
    log; ``needs`` lists rows a new row still needs beside it (a new player's
    wallet and settings).
    """
    model = _resolve_model(key)
    changes = _as_list(changes, 'changes')
    inserts = _as_list(inserts, 'inserts')
    deletes = _as_list(deletes, 'deletes')
    if not (changes or inserts or deletes):
        raise ValueError('No changes to save.')
    if len(changes) > MAX_CHANGES:
        raise ValueError(f'Save at most {MAX_CHANGES} cells at a time.')
    if len(inserts) > MAX_ROWS or len(deletes) > MAX_ROWS:
        raise ValueError(f'Add or delete at most {MAX_ROWS} rows at a time.')

    fields = {f.attname: f for f in _plain_fields(model)}
    pk_field = model._meta.pk

    # Group the edits by row, keeping the order they were made in.
    by_row: OrderedDict = OrderedDict()
    problems = []
    for item in changes:
        if not isinstance(item, dict) or 'pk' not in item or 'column' not in item:
            raise ValueError('Each change needs pk, column, old and value.')
        _check_pk(item['pk'])
        column = item['column']
        field = fields.get(column)
        if field is None:
            problems.append({'pk': item['pk'], 'column': column, 'message': 'No such column.'})
            continue
        reason = _locked_reason(field)
        if reason:
            problems.append({'pk': item['pk'], 'column': column, 'message': f'Locked: {reason}.'})
            continue
        by_row.setdefault(item['pk'], []).append(item)
    if problems:
        raise EditRejected('Some cells cannot be edited.', problems)

    for item in inserts:
        if not isinstance(item, dict) or not isinstance(item.get('values') or {}, dict):
            raise ValueError('Each new row needs its values.')
    for pk in deletes:
        _check_pk(pk)
    if {str(pk) for pk in by_row} & {str(pk) for pk in deletes}:
        raise ValueError('A row cannot be edited and deleted in the same save.')
    if len({str(pk) for pk in deletes}) != len(deletes):
        raise ValueError('A row is listed twice for deleting.')

    try:
        pk_values = {pk: pk_field.to_python(pk) for pk in [*by_row, *deletes]}
    except ValidationError:
        raise ValueError('A row id is not valid for this table.')

    db = router.db_for_write(model)
    try:
        with transaction.atomic(using=db):
            edited, conflicts = _check_edits(model, fields, by_row, pk_values, db, problems)
            created = _check_new_rows(model, fields, inserts, db, problems)
            if conflicts:
                raise EditRejected(
                    'Some rows changed since you opened the table. Reload to see them.',
                    conflicts, status=409,
                )
            if problems:
                raise EditRejected('Some values are not valid for their column.', problems)

            auto_now = [f.name for f in model._meta.concrete_fields if getattr(f, 'auto_now', False)]
            audit_rows = []
            for obj, pk, names, before, after in edited:
                obj.save(using=db, update_fields=list(dict.fromkeys(names + auto_now)))
                audit_rows.append({'pk': pk, 'before': before, 'after': after})

            inserted, needs = [], []
            for obj, temp in created:
                obj.save(using=db, force_insert=True)
                pk = _raw(pk_field, obj.pk)
                inserted.append({'tempId': temp, 'pk': pk, 'after': _snapshot(model, obj)})
                needs.extend({**need, 'tempId': temp, 'pk': pk}
                             for need in data_relations.companions_missing(obj, db))

            deleted = _delete_rows(model, deletes, pk_values, db)
    except IntegrityError as exc:
        # Unique keys and similar constraints the field checks cannot see.
        raise ValueError(f'The database refused the change: {exc}')

    return {
        'saved': sum(len(r['after']) for r in audit_rows),
        'table': model._meta.db_table,
        'rows': audit_rows,
        'inserted': inserted,
        'deleted': deleted,
        'needs': needs,
    }


def _check_edits(model, fields, by_row, pk_values, db, problems):
    """Validate cell edits on their rows, locked for update.

    Returns ``(pending, conflicts)``; ``pending`` is ``[(obj, pk, names,
    before, after)]`` with the new values already set, ready to save.
    """
    if not by_row:
        return [], []
    pk_field = model._meta.pk
    objs = {
        _raw(pk_field, obj.pk): obj
        for obj in model._default_manager.using(db)
        .select_for_update()
        .filter(pk__in=[pk_values[pk] for pk in by_row])
    }
    pending, conflicts = [], []
    for pk, items in by_row.items():
        obj = objs.get(_raw(pk_field, pk_values[pk]))
        if obj is None:
            conflicts.append({'pk': pk, 'column': items[0]['column'],
                              'message': 'This row no longer exists.'})
            continue
        before, after, names = {}, {}, []
        for item in items:
            field = fields[item['column']]
            current = _raw(field, getattr(obj, field.attname))
            if current != item.get('old'):
                shown = '(empty)' if current in (None, '') else current
                conflicts.append({
                    'pk': pk, 'column': field.attname,
                    'message': f'Changed by someone else since you opened it. It is now: {shown}',
                })
                continue
            try:
                value = _clean(field, _parse(field, item.get('value')), obj)
            except ValidationError as exc:
                problems.append({'pk': pk, 'column': field.attname, 'message': _message(exc)})
                continue
            setattr(obj, field.attname, value)
            before[field.attname] = current
            after[field.attname] = _raw(field, value)
            names.append(field.name)
        if names:
            for link, value in data_relations.missing_targets(obj, db, columns=set(after)):
                problems.append(_missing_problem(pk, link, value))
            pending.append((obj, pk, names, before, after))
    return pending, conflicts


def _check_new_rows(model, fields, inserts, db, problems):
    """Validate new rows. Returns ``[(obj, tempId)]`` ready to insert."""
    pending = []
    hidden = [f.name for f in model._meta.concrete_fields if f.attname not in fields]
    for n, item in enumerate(inserts, 1):
        temp = item.get('tempId') or f'new:{n}'
        values = item.get('values') or {}
        found = len(problems)
        obj = model()  # every column starts at its default

        for column, raw in values.items():
            field = fields.get(column)
            if field is None:
                problems.append({'pk': temp, 'column': column, 'message': 'No such column.'})
                continue
            if not _insertable(field):
                fill = _auto_fill(field)
                problems.append({'pk': temp, 'column': column, 'message': (
                    f'Filled in automatically ({fill}).' if fill else
                    f'Locked: {_locked_reason(field)}.')})
                continue
            try:
                setattr(obj, field.attname, _clean(field, _parse(field, raw), obj))
            except ValidationError as exc:
                problems.append({'pk': temp, 'column': column, 'message': _message(exc)})

        # Columns the admin left alone: a model default is trusted; a column
        # with none must have been filled in.
        for field in fields.values():
            if field.attname in values or not _insertable(field) or field.has_default():
                continue
            value = getattr(obj, field.attname)
            try:
                _clean(field, value, obj)
            except ValidationError as exc:
                problems.append({'pk': temp, 'column': field.attname, 'message': (
                    'Required: fill this in.' if value in (None, '') else _message(exc))})

        for field in model._meta.concrete_fields:
            if (field.name == 'created_at' and not getattr(field, 'auto_now_add', False)
                    and getattr(obj, field.attname) is None):
                setattr(obj, field.attname, timezone.now())

        if len(problems) > found:
            continue  # uniqueness and links are checked once the values are valid
        try:
            obj.validate_unique(exclude=hidden)
            obj.validate_constraints(exclude=hidden)
        except ValidationError as exc:
            for name, messages in exc.message_dict.items():
                problems.append({
                    'pk': temp,
                    'column': None if name == NON_FIELD_ERRORS else _attname(model, name),
                    'message': ' '.join(messages),
                })
        for link, value in data_relations.missing_targets(obj, db):
            problems.append(_missing_problem(temp, link, value))
        pending.append((obj, temp))
    return pending


def _delete_rows(model, deletes, pk_values, db) -> list[dict]:
    """Delete rows nothing risky still points at. Returns ``[{pk, before, cleared}]``."""
    if not deletes:
        return []
    pk_field = model._meta.pk
    values = [pk_values[pk] for pk in deletes]
    objs = {
        _raw(pk_field, obj.pk): obj
        for obj in model._default_manager.using(db).select_for_update().filter(pk__in=values)
    }
    gone = [{'pk': pk, 'column': None, 'message': 'This row no longer exists.'}
            for pk in deletes if _raw(pk_field, pk_values[pk]) not in objs]
    if gone:
        raise EditRejected('Some rows were deleted meanwhile. Reload to see the table as it is now.',
                           gone, status=409)

    impact = data_relations.impact(model, values, db)
    blocked = [
        {'pk': pk, 'places': impact[pk_values[pk]]}
        for pk in deletes
        if any(p['blocking'] for p in impact[pk_values[pk]])
    ]
    if blocked:
        raise EditRejected(
            'Other tables still use some of these rows. Clear those rows first, then delete.',
            [{'pk': b['pk'], 'column': None,
              'message': 'Still used in ' + ', '.join(
                  f"{p['table']}.{p['column']}" for p in b['places'] if p['blocking'])}
             for b in blocked],
            status=409, places=blocked,
        )

    deleted = []
    for pk in deletes:
        obj = objs[_raw(pk_field, pk_values[pk])]
        before = _snapshot(model, obj)
        try:
            obj.delete(using=db)
        except (ProtectedError, RestrictedError):
            raise EditRejected('Other rows are protected from being deleted with this one.',
                               [{'pk': pk, 'column': None,
                                 'message': 'Protected by rows in another table.'}],
                               status=409)
        deleted.append({
            'pk': pk,
            'before': before,
            # Links the delete emptied, or left as history, for the audit log.
            'cleared': [{'table': p['table'], 'column': p['column'], 'count': p['count'],
                         'effect': p['effect']} for p in impact[pk_values[pk]]],
        })
    return deleted
