"""Per-table export.

The Reports screen can download any single table. Three concerns live here:

* **Discovery** — the table catalogue is derived from Django's app registry, so
  a model added later shows up in the export list without touching this file.
* **Denormalisation** — a raw row is mostly foreign-key ids, which an operator
  cannot read. Every export resolves its FKs into human columns (a transaction
  carries the username and phone, not just ``user_id``), so a downloaded CSV is
  usable on its own.
* **Redaction** — password hashes, API secrets and session tokens never leave
  the database, whatever the caller asks for.

Formats: CSV (streamed) and XLSX.
"""

from __future__ import annotations

import csv
import io
from datetime import date, datetime
from decimal import Decimal
from zoneinfo import ZoneInfo

from django.apps import apps
from django.db.models import ForeignKey, OneToOneField
from django.utils import timezone

# Never exported, whatever table they appear on. Matched on the field name, so a
# new secret column is covered as soon as it follows the same naming.
SENSITIVE_FIELDS = frozenset({
    'password_hash', 'password', 'secret', 'api_secret', 'secret_key',
    'token', 'access_token', 'refresh_token', 'session_token', 'private_key',
    'otp', 'otp_code', 'reset_token', 'challenge', 'signature', 'nonce',
    'webhook_secret', 'encryption_key', 'salt',
})

# Apps whose models are part of the product's own data. Django's own tables
# (auth, sessions, migrations) are internal plumbing and not useful to an
# operator, so they are left out.
EXPORT_APPS = ('core', 'tenants')

# When a FK is resolved, these are the columns worth pulling from the related
# row — the first that exists on that model wins, so one rule covers users,
# games, providers and affiliates alike.
LABEL_FIELDS = ('username', 'name', 'label', 'title', 'full_name', 'code', 'slug', 'email')


def _is_sensitive(field_name: str) -> bool:
    lowered = field_name.lower()
    if lowered in SENSITIVE_FIELDS:
        return True
    # Catches password_hash_v2, api_secret_encrypted and similar variants.
    return any(marker in lowered for marker in ('password', 'secret', 'token', 'private_key'))


def _exportable_models():
    for model in apps.get_models():
        if model._meta.app_label not in EXPORT_APPS:
            continue
        if model._meta.proxy or model._meta.abstract:
            continue
        yield model


def table_key(model) -> str:
    """URL-safe identity for a model: ``core.transaction``."""
    return f'{model._meta.app_label}.{model._meta.model_name}'


def _label_for(model) -> str:
    return model._meta.verbose_name_plural.title()


def list_tables() -> list[dict]:
    """Every exportable table with its row count and column count."""
    out = []
    for model in _exportable_models():
        try:
            count = model.objects.count()
        except Exception:
            # A model whose table has not been migrated yet must not break the
            # whole listing — report it as empty rather than 500 the page.
            count = 0
        fields = _plain_fields(model)
        out.append({
            'key': table_key(model),
            'label': _label_for(model),
            'table': model._meta.db_table,
            'rows': count,
            'columns': len(fields),
        })
    return sorted(out, key=lambda t: t['label'])


def _resolve_model(key: str):
    for model in _exportable_models():
        if table_key(model) == key:
            return model
    raise ValueError(f'Unknown table: {key}')


def _plain_fields(model) -> list:
    """Concrete, non-sensitive fields on the model, FKs included."""
    return [
        f for f in model._meta.concrete_fields
        if not _is_sensitive(f.name)
    ]


# How a moment in time reads inside a downloaded file: "12 Jan 2026 10:00 AM",
# the same shape the console shows on screen, rather than the ISO string the
# API hands the UI. Zero-padded day and hour so columns line up.
DATETIME_FORMAT = '%d %b %Y %I:%M %p'
DATE_FORMAT = '%d %b %Y'


def fmt_when(value):
    """Render a ``datetime`` or ``date`` for a report cell; anything else is
    returned untouched so callers can run every cell through it."""
    if isinstance(value, datetime):
        if timezone.is_aware(value):
            value = timezone.localtime(value)
        return value.strftime(DATETIME_FORMAT)
    if isinstance(value, date):
        return value.strftime(DATE_FORMAT)
    return value


# Indian Standard Time: the zone every datetime is stored and shown in
# (settings.TIME_ZONE), so `fmt_when` above renders report cells in IST.
IST = ZoneInfo('Asia/Kolkata')


def cell(value):
    """Render one value for a spreadsheet cell (CSV or XLSX)."""
    if value is None:
        return ''
    if isinstance(value, Decimal):
        return float(value)
    if isinstance(value, (datetime, date)):
        return fmt_when(value)
    if isinstance(value, bool):
        return 'Yes' if value else 'No'
    if isinstance(value, (dict, list, tuple, set)):
        # JSON columns: spreadsheets accept only scalars, so serialise rather
        # than hand openpyxl a dict it will refuse.
        import json as _json
        try:
            return _json.dumps(value, default=str, ensure_ascii=False)
        except (TypeError, ValueError):
            return str(value)
    if isinstance(value, (bytes, bytearray, memoryview)):
        return bytes(value).decode('utf-8', 'replace')
    if isinstance(value, (int, float, str)):
        return value
    # UUIDs, timedeltas, IPs and anything else a field may hold.
    return str(value)


def build_table(key: str, limit: int | None = None) -> tuple[list[str], list[list]]:
    """``(header, rows)`` for one table, with foreign keys denormalised.

    Each FK contributes both its raw id (so the export can still be joined
    mechanically) and a readable label pulled from the related row.
    """
    model = _resolve_model(key)
    fields = _plain_fields(model)
    layout = table_layout(fields)

    header = []
    for f, _, derived_name in layout:
        header.append(f.attname)  # user_id, not user
        if derived_name:
            header.append(derived_name)

    qs = model.objects.all()
    select = [f.name for f, label_field, _ in layout if label_field]
    if select:
        qs = qs.select_related(*select)
    order_field = 'id' if any(f.name == 'id' for f in fields) else fields[0].name
    qs = qs.order_by(order_field)
    if limit:
        qs = qs[:limit]

    rows = []
    for obj in qs.iterator(chunk_size=2000):
        row = []
        for f, label_field, _ in layout:
            row.append(cell(getattr(obj, f.attname, None)))
            if label_field:
                related_obj = getattr(obj, f.name, None)
                row.append(cell(getattr(related_obj, label_field, None)) if related_obj else '')
        rows.append(row)
    return header, rows


def table_layout(fields) -> list[tuple]:
    """``[(field, label_field, derived_name)]`` in column order.

    A foreign key that can be followed carries the related row's readable
    column (``label_field``) and the header name of that extra column
    (``derived_name``); every other field has ``None`` for both. Shared by the
    export and the Database page's editor, so both lay a table out alike.
    """
    # A model may already own a column with the name a resolved FK would take
    # (GameRound stores its own game_name alongside a game FK). Suffix the
    # derived column rather than emit two identically-named headers.
    own_names = {f.attname for f in fields}
    taken = set()
    layout = []
    for f in fields:
        taken.add(f.attname)
        label_field = None
        if isinstance(f, (ForeignKey, OneToOneField)):
            related = f.related_model
            label_field = next(
                (name for name in LABEL_FIELDS
                 if any(rf.name == name for rf in related._meta.concrete_fields)),
                None,
            )
        derived_name = None
        if label_field:
            derived_name = f'{f.name}_{label_field}'
            if derived_name in own_names or derived_name in taken:
                derived_name = f'{derived_name}_resolved'
            taken.add(derived_name)
        layout.append((f, label_field, derived_name))
    return layout


# --------------------------------------------------------------------------
# Output formats
# --------------------------------------------------------------------------

class _Echo:
    """File-like object that returns what it is handed — lets csv.writer feed a
    streaming response without buffering the whole export in memory."""

    def write(self, value):
        return value


# Filenames and the generated-on line both come from here so every export
# agrees on one instant and one format. IST, matching settings.TIME_ZONE and
# the timestamps inside the rows themselves — `datetime.now()` would have
# given the server's local wall clock, which is neither.
def export_stamp() -> str:
    """Compact IST stamp for filenames: date + time to the second."""
    return timezone.localtime(timezone.now(), IST).strftime('%Y%m%d-%H%M%S')


def generated_on() -> str:
    """Human-readable IST generation time for the header line inside a file."""
    return timezone.localtime(timezone.now(), IST).strftime('%Y-%m-%d %H:%M:%S IST')


def generated_row(width: int = 1) -> list:
    """The generated-on banner row, padded to the sheet's column count so the
    CSV stays rectangular and Excel does not flag a ragged row."""
    row = [f'Generated on: {generated_on()}']
    return row + [''] * max(0, width - 1)


def stream_csv(header: list[str], rows) -> 'generator':
    writer = csv.writer(_Echo())
    yield writer.writerow(header)
    for row in rows:
        yield writer.writerow(row)


def build_xlsx(sheets: list[tuple[str, list[str], list[list]]]) -> bytes:
    """One workbook, one sheet per table, header row in bold."""
    from openpyxl import Workbook
    from openpyxl.cell import WriteOnlyCell
    from openpyxl.styles import Font

    wb = Workbook(write_only=True)
    bold = Font(bold=True)
    for name, header, rows in sheets:
        # Excel sheet names: 31 chars, and none of : \ / ? * [ ]
        safe = ''.join(c for c in name if c not in ':\\/?*[]')[:31] or 'Sheet'
        ws = wb.create_sheet(title=safe)
        # Write-only sheets take styling per cell, not per row, so the header
        # is built from styled cells rather than appended as plain strings.
        head = []
        for label in header:
            c = WriteOnlyCell(ws, value=label)
            c.font = bold
            head.append(c)
        ws.append(head)
        for row in rows:
            ws.append(row)
    if not sheets:
        wb.create_sheet(title='Empty')
    buf = io.BytesIO()
    wb.save(buf)
    return buf.getvalue()
