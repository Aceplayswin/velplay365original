"""Super Admin data console: every table, readable and writable.

Super Admin does not sign into this product's panels. It works on the data
itself, over the signed webhook in ``core/webhook_views.py``, and this module is
everything behind that endpoint:

* **Registry.** One dataset per ORM-backed table, discovered from the app
  registry, so a model added later shows up in the console without touching
  this file. The datasets the console has always shown keep their curated
  columns; every other table gets defaults derived from its fields.
* **Schema.** Each dataset describes its fields (type, choices, nullability,
  which table an id points at) so the console can render a correct editor for
  any table without knowing it in advance.
* **Records.** Generic read, create, update and delete through the ORM. Every
  submitted value goes through its field's own ``clean()`` (type coercion,
  choices, length, decimal places, existence of a referenced row) before
  anything is saved. A few invariants that a raw edit would otherwise break are
  kept in step; see ``_before_save`` and ``_after_save``.
* **Actions.** The operations a raw edit gets wrong because money or a workflow
  is involved: adjusting a balance writes a ledger row, approving a withdrawal
  debits the wallet and releases the hold. They call the same services the
  admin console calls, so the result is identical to doing it there.

Secrets never leave the database. A password is write-only and hashed here;
other secret columns can be replaced or cleared but are never read back. The
session pointer (``active_session_id``) is not exposed at all; the "Sign out
everywhere" action rotates it.
"""

from __future__ import annotations

import json
import logging
import re
import secrets
from dataclasses import dataclass
from datetime import date, datetime, time, timedelta
from decimal import Decimal, InvalidOperation
from functools import cached_property, lru_cache
from typing import Any, Callable

from django.apps import apps
from django.core.exceptions import ObjectDoesNotExist, ValidationError
from django.db import DEFAULT_DB_ALIAS, DatabaseError, IntegrityError, connections, models
from django.db.models import Count, ProtectedError, Q, RestrictedError

# Not imported by core.models, so its tables are only registered once something
# imports the module. The console must list them regardless of import order.
from core import backoffice_models  # noqa: F401
from core import wallet_adjustments
from core.data_export import _is_sensitive
from tenants.state import tenant_atomic

logger = logging.getLogger('super_admin_data')


class DataError(Exception):
    """A console request that cannot go ahead.

    ``status`` is the HTTP status to answer with. ``fields`` maps a field name to
    the reason its value was refused, so the editor can mark the right input.
    """

    def __init__(self, message: str, status: int = 400, fields: dict | None = None):
        super().__init__(message)
        self.status = status
        self.fields = fields or {}


# ---------------------------------------------------------------------------
# Registry configuration
# ---------------------------------------------------------------------------

GROUPS = (
    ('players', 'Players'),
    ('finance', 'Finance'),
    ('payments', 'Payments'),
    ('games', 'Games'),
    ('sports', 'Sportsbook'),
    ('bonuses', 'Bonuses'),
    ('agents', 'Agents'),
    ('affiliates', 'Affiliates'),
    ('managers', 'Affiliate Managers'),
    ('content', 'Content'),
    ('system', 'Settings & Staff'),
    ('other', 'Other'),
)
_GROUP_ORDER = {key: i for i, (key, _) in enumerate(GROUPS)}

_GROUP_OF = {
    'users': 'players', 'user_settings': 'players', 'wallets': 'players',
    'player_bank_accounts': 'players',
    'transactions': 'finance', 'withdrawal_stages': 'finance',
    'banners': 'content', 'promotion_posters': 'content', 'faqs': 'content',
    'platform_settings': 'system',
    'staff_groups': 'system', 'staff_group_permissions': 'system',
    'blocked_ips': 'system', 'notifications': 'system',
    'bets': 'games',
}
# Checked in order, so the manager tables match before the affiliate ones.
_GROUP_PREFIXES = (
    ('affiliate_manager', 'managers'),
    ('affiliate', 'affiliates'),
    ('agent', 'agents'),
    ('game', 'games'),
    ('sport', 'sports'),
    ('bonus', 'bonuses'),
    ('user_bonus', 'bonuses'),
    ('payment', 'payments'),
)

# The datasets the console has always shown, with the columns it shows for
# them. Their order here is their order within their group.
CURATED = {
    'users': {
        'order': '-created_at',
        'columns': ['id', 'username', 'country_code', 'phone', 'full_name',
                    'role', 'account_status', 'last_login_at', 'created_at'],
    },
    'user_settings': {
        'order': '-created_at',
        'columns': ['id', 'user_id', 'gender', 'phone_verified',
                    'two_factor_enabled', 'currency', 'registration_path',
                    'fraud_score', 'is_demo', 'created_at'],
    },
    'wallets': {
        'order': '-updated_at',
        'columns': ['id', 'user_id', 'main_balance', 'bonus_balance',
                    'exposure_balance', 'locked_balance', 'currency', 'updated_at'],
    },
    'transactions': {
        'order': '-created_at',
        'columns': ['id', 'user_id', 'type', 'amount', 'currency', 'status',
                    'payment_method', 'reference_number', 'created_at'],
    },
    'bets': {
        'order': '-created_at',
        'columns': ['id', 'user_id', 'game_id', 'bet_amount', 'odds', 'payout',
                    'status', 'created_at'],
    },
    'games': {
        'order': 'sort_order',
        'columns': ['id', 'provider_id', 'name', 'slug', 'category', 'rtp',
                    'min_bet', 'max_bet', 'is_featured', 'is_active_web',
                    'play_count', 'created_at'],
    },
    'game_providers': {
        'order': 'name',
        'columns': ['id', 'name', 'slug', 'is_active', 'created_at'],
    },
    'bonuses': {
        'order': '-created_at',
        'columns': ['id', 'name', 'display_title', 'bonus_type', 'value_type',
                    'value_amount', 'min_deposit', 'wagering_multiplier', 'status',
                    'start_date', 'end_date', 'created_at'],
    },
    'agents': {
        'order': '-created_at',
        'columns': ['id', 'code', 'username', 'name', 'level', 'parent_id',
                    'commission_rate', 'partnership', 'balance', 'exposure',
                    'unsettled_pl', 'total_players', 'status', 'contact_phone',
                    'last_login_at', 'created_at'],
    },
    'affiliates': {
        'order': '-created_at',
        'columns': ['id', 'code', 'name', 'email', 'phone', 'company_name',
                    'parent_id', 'tier_label', 'commission_type',
                    'commission_rate', 'cpa_amount', 'total_referrals',
                    'pending_commission', 'paid_commission', 'status',
                    'kyc_status', 'last_login_at', 'created_at'],
    },
    'affiliate_managers': {
        'order': '-created_at',
        # Computed, not a column: how many affiliates the manager looks after.
        'annotate': {'assigned_affiliates': Count('assignments')},
        'columns': ['id', 'login_id', 'name', 'email', 'phone', 'status',
                    'commission_model', 'commission_rate', 'assigned_affiliates',
                    'last_login_at', 'created_at'],
    },
    'platform_settings': {
        'order': 'setting_key',
        'columns': ['id', 'setting_key', 'setting_value', 'updated_at'],
    },
}

# Security plumbing, not data: replay-protection nonces and short-lived login
# challenges. Nothing in them is useful to read and nothing safe to edit.
EXCLUDED = frozenset({
    'affiliate_login_challenges',
    'super_admin_webhook_nonces',
})

# Audit trails are structured files under api/logs and are not exposed through
# the database data channel.
#
# The player-affiliate assignment history is shown but never edited here: the
# commission engine splits earnings on its rows, so it may only change through
# the console's assign action, which records who made each change. The manual
# wallet adjustment records are the same: they name the admin behind each
# adjustment for the reports, and are only written by the adjustment itself.
# Commission statements are the engine's record of how each period's
# commission was worked out; an edit here would no longer match the ledger.
READ_ONLY = frozenset({'affiliate_player_assignments', 'manual_wallet_adjustments',
                       'affiliate_commission_statements'})

# Plain integer columns that hold another table's id without a ForeignKey. Real
# ForeignKeys are discovered automatically; these are listed so the console can
# still link them and list them under "Related".
SOFT_REFS = {
    ('users', 'staff_group_id'): 'staff_groups',
    ('user_settings', 'affiliate_id'): 'affiliates',
    ('user_settings', 'agent_id'): 'agents',
    ('user_settings', 'referred_by'): 'users',
    ('transactions', 'provider_id'): 'payment_providers',
    ('bonuses', 'target_user_id'): 'users',
    ('bonuses', 'affiliate_id'): 'affiliates',
    ('bonuses', 'parent_bonus_id'): 'bonuses',
    ('user_bonuses', 'transaction_id'): 'transactions',
    ('agents', 'user_id'): 'users',
    ('affiliate_clicks', 'converted_user_id'): 'users',
    ('affiliate_referrals', 'link_id'): 'affiliate_links',
    ('affiliate_referrals', 'click_id'): 'affiliate_clicks',
    ('affiliate_referrals', 'first_deposit_tx_id'): 'transactions',
    ('affiliate_commission_ledger', 'referral_id'): 'affiliate_referrals',
    ('affiliate_commission_ledger', 'source_affiliate_id'): 'affiliates',
    ('affiliate_commission_ledger', 'payout_id'): 'affiliate_payouts',
    ('affiliate_commission_ledger', 'run_id'): 'affiliate_commission_runs',
    ('affiliate_commission_statements', 'affiliate_id'): 'affiliates',
    ('affiliate_commission_statements', 'run_id'): 'affiliate_commission_runs',
    ('affiliate_payouts', 'method_id'): 'affiliate_payout_methods',
    ('affiliate_fraud_flags', 'referral_id'): 'affiliate_referrals',
    ('affiliate_extras', 'affiliate_id'): 'affiliates',
    ('affiliate_manager_assignments', 'affiliate_id'): 'affiliates',
    ('affiliate_player_assignments', 'user_id'): 'users',
    ('affiliate_player_assignments', 'referral_id'): 'affiliate_referrals',
    ('affiliate_player_assignments', 'from_affiliate_id'): 'affiliates',
    ('affiliate_player_assignments', 'to_affiliate_id'): 'affiliates',
    ('affiliate_player_assignments', 'assigned_by'): 'users',
    ('manual_wallet_adjustments', 'transaction_id'): 'transactions',
    ('manual_wallet_adjustments', 'user_id'): 'users',
    ('manual_wallet_adjustments', 'admin_id'): 'users',
    ('player_bank_accounts', 'user_id'): 'users',
    ('notifications', 'user_id'): 'users',
    ('notifications', 'affiliate_id'): 'affiliates',
    ('bonus_excluded_affiliates', 'bonus_id'): 'bonuses',
    ('bonus_excluded_affiliates', 'affiliate_id'): 'affiliates',
    ('bonus_translations', 'bonus_id'): 'bonuses',
}

# Columns that name a row for a human, best first. A record's title, and the
# label shown next to an id that points at it, is the first one that is set.
_TITLE_FIELDS = (
    'username', 'login_id', 'code', 'name', 'full_name', 'display_title', 'title',
    'label', 'question', 'setting_key', 'config_key', 'session_uid',
    'serial_number', 'reference_number', 'slug', 'email', 'phone',
)

PASSWORD_FIELDS = frozenset({'password_hash'})
# Which login token may act. Never shown: "Sign out everywhere" rotates it.
HIDDEN_FIELDS = frozenset({'active_session_id'})
MIN_PASSWORD_LENGTH = 8

_MAX_DEFAULT_COLUMNS = 14
_MAX_PAGE_SIZE = 200
_DEFAULT_PAGE_SIZE = 50
# Above this many rows (by MySQL's estimate) a table's tab shows the estimate
# rather than paying for an exact COUNT(*) on every console load.
_EXACT_COUNT_LIMIT = 200_000
_RELATED_CAP = 1000

_ACRONYMS = {
    'Id': 'ID', 'Ai': 'AI', 'Api': 'API', 'Kyc': 'KYC', 'Ip': 'IP', 'Ips': 'IPs',
    'Faq': 'FAQ', 'Faqs': 'FAQs', 'Url': 'URL', 'Uid': 'UID', 'Rtp': 'RTP',
    'Pl': 'P/L', 'Cpa': 'CPA', 'Ngr': 'NGR', 'Ggr': 'GGR', 'Vip': 'VIP',
    'Aes': 'AES', 'Utr': 'UTR', 'Bin': 'BIN', 'Pem': 'PEM', 'Ftd': 'FTD',
    'Sms': 'SMS', 'Qr': 'QR', 'Upi': 'UPI', 'Ifsc': 'IFSC', 'Tx': 'Tx',
}


def _titleize(text: str) -> str:
    words = [w for w in re.split(r'[\s_]+', str(text).strip()) if w]
    return ' '.join(_ACRONYMS.get(w.capitalize(), w.capitalize()) for w in words)


def _group_for(table: str) -> str:
    if table in _GROUP_OF:
        return _GROUP_OF[table]
    for prefix, group in _GROUP_PREFIXES:
        if table.startswith(prefix):
            return group
    return 'other'


# ---------------------------------------------------------------------------
# Fields and datasets
# ---------------------------------------------------------------------------

def _field_type(f: models.Field) -> str:
    if isinstance(f, models.BooleanField):
        return 'boolean'
    if f.is_relation:
        # Every table here is keyed by an integer id.
        return 'integer'
    if isinstance(f, models.IntegerField):  # Auto/Big/Small/Positive too
        return 'integer'
    if isinstance(f, (models.DecimalField, models.FloatField)):
        return 'decimal'
    if isinstance(f, models.DateTimeField):  # before DateField: it is one
        return 'datetime'
    if isinstance(f, models.DateField):
        return 'date'
    if isinstance(f, models.TimeField):
        return 'time'
    if isinstance(f, models.JSONField):
        return 'json'
    if isinstance(f, models.TextField):
        return 'text'
    return 'string'


def _kind(f: models.Field) -> str:
    if f.name in PASSWORD_FIELDS:
        return 'password'
    # must_change_password is a flag, not a secret, whatever its name says.
    if isinstance(f, models.BooleanField):
        return 'plain'
    if _is_sensitive(f.name):
        return 'secret'
    return 'plain'


def _json_default(f: models.Field):
    if not f.has_default() or callable(f.default):
        return None
    value = f.default
    return value if isinstance(value, (bool, int, float, str, type(None))) else _out(value)


@dataclass
class FieldSpec:
    """One field as the console sees it.

    ``name`` is what goes over the wire: the column's attname (``user_id``,
    not ``user``), or ``password`` for the hashed password column.
    """

    name: str
    field: models.Field
    kind: str  # 'plain' | 'password' | 'secret'
    type: str
    ref: str | None
    editable: bool
    required: bool

    def schema(self) -> dict:
        f = self.field
        if self.kind == 'password':
            return {
                'name': 'password', 'label': 'Password', 'type': 'password',
                'kind': 'password', 'editable': True, 'required': self.required,
                'nullable': False, 'choices': None, 'ref': None,
                'help': (f'Write-only. Hashed on save, at least {MIN_PASSWORD_LENGTH} '
                         f'characters. Setting one signs the account out everywhere.'),
            }
        choices = None
        if f.choices:
            choices = [{'value': v, 'label': str(label)} for v, label in f.flatchoices]
        label = _titleize(f.verbose_name)
        if f.is_relation:
            label = f'{label} ID'
        return {
            'name': self.name,
            'label': label,
            'type': self.type,
            'kind': self.kind,
            'editable': self.editable,
            'required': self.required,
            'nullable': bool(f.null),
            'choices': choices,
            'ref': self.ref,
            'primary_key': bool(f.primary_key),
            'unique': bool(f.unique),
            'max_length': getattr(f, 'max_length', None),
            'max_digits': getattr(f, 'max_digits', None),
            'decimal_places': getattr(f, 'decimal_places', None),
            'default': _json_default(f),
            'auto': ('updated' if getattr(f, 'auto_now', False)
                     else 'created' if getattr(f, 'auto_now_add', False) else None),
            'help': str(f.help_text) if f.help_text else (
                'Write-only. Never shown; type a new value to replace it.'
                if self.kind == 'secret' else None),
        }


def _specs_for(model) -> list[FieldSpec]:
    table = model._meta.db_table
    specs = []
    for f in model._meta.concrete_fields:
        if f.name in HIDDEN_FIELDS:
            continue
        kind = _kind(f)
        auto = getattr(f, 'auto_now', False) or getattr(f, 'auto_now_add', False)
        editable = not (f.primary_key or auto)
        if kind == 'password':
            specs.append(FieldSpec('password', f, 'password', 'password', None,
                                   True, not f.null))
            continue
        if f.is_relation and f.related_model is not None:
            ref = f.related_model._meta.db_table
        else:
            ref = SOFT_REFS.get((table, f.attname))
        required = editable and not f.null and not f.has_default() and not f.blank
        specs.append(FieldSpec(f.attname, f, kind,
                               'secret' if kind == 'secret' else _field_type(f),
                               ref, editable, required))
    return specs


@dataclass
class Dataset:
    key: str
    label: str
    group: str
    model: Any
    order: str
    columns: list
    annotate: dict
    curated: bool
    read_only: bool
    specs: list
    title_fields: tuple
    has_sessions: bool

    @cached_property
    def by_name(self) -> dict:
        return {s.name: s for s in self.specs}

    @cached_property
    def plain(self) -> dict:
        """Fields whose values may be read (no password, no secrets)."""
        return {s.name: s for s in self.specs if s.kind == 'plain'}

    @cached_property
    def auto_now(self) -> set:
        return {f.attname for f in self.model._meta.concrete_fields
                if getattr(f, 'auto_now', False)}

    @cached_property
    def search_fields(self) -> list:
        # CharField covers Email/Slug/URL. TextField is left out on purpose: a
        # LIKE over raw payloads or transcripts is a full scan of huge values.
        return [s.name for s in self.plain.values()
                if isinstance(s.field, models.CharField) and not s.field.is_relation]

    def meta(self) -> dict:
        return {'key': self.key, 'label': self.label, 'group': self.group,
                'read_only': self.read_only}


def _default_columns(specs) -> list:
    cols = [s.name for s in specs if s.kind == 'plain' and s.type not in ('text', 'json')]
    if len(cols) > _MAX_DEFAULT_COLUMNS:
        tail = [c for c in ('created_at', 'updated_at') if c in cols]
        head = [c for c in cols if c not in tail][:_MAX_DEFAULT_COLUMNS - len(tail)]
        cols = head + tail
    return cols


def _build(model) -> Dataset:
    meta = model._meta
    table = meta.db_table
    specs = _specs_for(model)
    curated = CURATED.get(table)
    annotate = dict(curated.get('annotate', {})) if curated else {}
    readable = {s.name for s in specs if s.kind == 'plain'}
    if curated:
        columns = [c for c in curated['columns'] if c in readable or c in annotate]
    else:
        columns = _default_columns(specs)
    pk = meta.pk.attname
    if pk not in columns:
        columns.insert(0, pk)
    names = {f.name for f in meta.concrete_fields}
    if curated:
        order = curated['order']
    elif 'created_at' in names:
        order = '-created_at'
    else:
        order = f'-{meta.pk.name}'
    title_fields = tuple(f for f in _TITLE_FIELDS if f in readable)[:3]
    return Dataset(
        key=table,
        label=_titleize(table),
        group=_group_for(table),
        model=model,
        order=order,
        columns=columns,
        annotate=annotate,
        curated=bool(curated),
        read_only=table in READ_ONLY,
        specs=specs,
        title_fields=title_fields,
        has_sessions='active_session_id' in names,
    )


@lru_cache(maxsize=None)
def registry() -> dict[str, Dataset]:
    """Every dataset, in the order the console lists them."""
    built = []
    for model in apps.get_app_config('core').get_models():
        meta = model._meta
        if meta.proxy or meta.abstract or not meta.managed:
            continue
        if meta.db_table in EXCLUDED:
            continue
        built.append(_build(model))
    keys = {d.key for d in built}
    for d in built:
        for s in d.specs:
            if s.ref and s.ref not in keys:
                s.ref = None
    curated_order = {k: i for i, k in enumerate(CURATED)}
    built.sort(key=lambda d: (_GROUP_ORDER.get(d.group, len(GROUPS)),
                              curated_order.get(d.key, len(CURATED)), d.label))
    return {d.key: d for d in built}


def get_dataset(key: str) -> Dataset:
    ds = registry().get(key)
    if ds is None:
        raise DataError('Unknown dataset', 404)
    return ds


def _dataset_for_model(model) -> Dataset | None:
    return registry().get(model._meta.db_table)


# ---------------------------------------------------------------------------
# Reading
# ---------------------------------------------------------------------------

def _out(value):
    """An ORM value as JSON. Decimals travel as strings so no digit is lost."""
    if value is None or isinstance(value, (bool, int, float, str)):
        return value
    if isinstance(value, Decimal):
        return str(value)
    if isinstance(value, (datetime, date, time)):
        return value.isoformat()
    if isinstance(value, (dict, list)):
        return value
    if isinstance(value, timedelta):
        return str(value)
    if isinstance(value, (bytes, bytearray, memoryview)):
        return bytes(value).decode('utf-8', 'replace')
    return str(value)


def _safe(read, default=None):
    """One read, or ``default`` if its table is missing on this database.

    Older product databases may not have every table yet. One missing table
    should blank its own tab, not fail the whole console.
    """
    try:
        return read()
    except DatabaseError:
        return default


def _row_estimates(alias) -> dict[str, int]:
    conn = connections[alias or DEFAULT_DB_ALIAS]
    if conn.vendor != 'mysql':
        return {}
    try:
        with conn.cursor() as cursor:
            cursor.execute(
                'SELECT TABLE_NAME, TABLE_ROWS FROM information_schema.TABLES '
                'WHERE TABLE_SCHEMA = DATABASE()'
            )
            return {name: int(rows or 0) for name, rows in cursor.fetchall()}
    except DatabaseError:
        return {}


def dataset_list(alias=None) -> list[dict]:
    """Every dataset with its row count, for the console's navigator.

    Curated and small tables are counted exactly. A large table shows MySQL's
    own estimate, flagged ``estimated``; opening it gives the exact total.
    """
    estimates = _row_estimates(alias)
    out = []
    for ds in registry().values():
        estimate = estimates.get(ds.key)
        if ds.curated or estimate is None or estimate < _EXACT_COUNT_LIMIT:
            count, estimated = _safe(ds.model.objects.count), False
        else:
            count, estimated = estimate, True
        out.append({**ds.meta(), 'count': count, 'estimated': estimated})
    return out


def _page_params(params) -> tuple[int, int]:
    try:
        page = max(1, int(params.get('page', 1)))
    except (TypeError, ValueError):
        page = 1
    try:
        page_size = int(params.get('page_size', _DEFAULT_PAGE_SIZE))
    except (TypeError, ValueError):
        page_size = _DEFAULT_PAGE_SIZE
    return page, max(1, min(page_size, _MAX_PAGE_SIZE))


_TRUE = ('1', 'true', 't', 'yes', 'on')
_FALSE = ('0', 'false', 'f', 'no', 'off')


def _filters(ds: Dataset, params) -> tuple[dict, dict]:
    """``filter_<field>=<value>`` query params as ORM lookups.

    ``__null__`` matches an empty value. Only readable fields can be filtered
    on, so a filter can never be used to probe a secret.
    """
    lookups, applied = {}, {}
    for raw_key in params.keys():
        if not raw_key.startswith('filter_'):
            continue
        name = raw_key[len('filter_'):]
        spec = ds.plain.get(name)
        if spec is None:
            raise DataError(f'{ds.label} cannot be filtered by "{name}".')
        raw = params.get(raw_key)
        if raw == '__null__':
            lookups[f'{name}__isnull'] = True
            applied[name] = None
            continue
        if spec.type == 'boolean' and str(raw).lower() in _TRUE + _FALSE:
            raw = str(raw).lower() in _TRUE
        try:
            value = spec.field.to_python(raw)
        except ValidationError:
            raise DataError(f'"{raw}" is not a valid value for {name}.')
        lookups[name] = value
        applied[name] = _out(value)
    return lookups, applied


def _search(ds: Dataset, term: str) -> Q | None:
    cond = Q()
    for name in ds.search_fields:
        cond |= Q(**{f'{name}__icontains': term})
    if term.isdigit():
        number = int(term)
        cond |= Q(pk=number)
        for spec in ds.plain.values():
            if spec.ref:
                cond |= Q(**{spec.name: number})
    return cond if cond.children else None


def _ordering(ds: Dataset, params) -> tuple[list, str | None, str | None]:
    sort = (params.get('sort') or '').strip()
    direction = 'asc' if params.get('dir') == 'asc' else 'desc'
    if sort and (sort in ds.plain or sort in ds.annotate):
        primary = sort if direction == 'asc' else f'-{sort}'
        sort_used, dir_used = sort, direction
    else:
        primary, sort_used, dir_used = ds.order, None, None
    # A unique tiebreaker keeps pages stable when many rows share a value.
    order = [primary] if primary in ('pk', '-pk') else [primary, '-pk']
    return order, sort_used, dir_used


def _labels(target: Dataset, ids) -> dict:
    if not target.title_fields or not ids:
        return {}
    rows = _safe(lambda: list(
        target.model.objects.filter(pk__in=list(ids)[:500])
        .values('pk', *target.title_fields)
    ), [])
    return {str(r['pk']): _title_from(r, target.title_fields) for r in rows}


def _ref_labels(ds: Dataset, rows: list[dict], names) -> dict:
    """``{column: {id: label}}`` for the id columns among ``names``."""
    reg = registry()
    out = {}
    for name in names:
        spec = ds.plain.get(name)
        if not spec or not spec.ref or spec.ref not in reg:
            continue
        ids = {r.get(name) for r in rows if r.get(name) not in (None, '')}
        labels = _labels(reg[spec.ref], ids)
        if labels:
            out[name] = labels
    return out


def _title_from(values: dict, fields) -> str | None:
    for f in fields:
        value = values.get(f)
        if value not in (None, ''):
            return str(value)
    return None


def list_rows(key: str, params) -> dict:
    """One page of a dataset: search, exact-match filters, sorting."""
    ds = get_dataset(key)
    page, page_size = _page_params(params)
    term = (params.get('q') or '').strip()[:200]
    lookups, applied = _filters(ds, params)

    qs = ds.model.objects.all()
    if lookups:
        qs = qs.filter(**lookups)
    if term:
        cond = _search(ds, term)
        qs = qs.filter(cond) if cond is not None else qs.none()
    total = qs.count()
    if ds.annotate:
        qs = qs.annotate(**ds.annotate)
    order, sort, direction = _ordering(ds, params)
    start = (page - 1) * page_size
    rows = [
        {k: _out(v) for k, v in row.items()}
        for row in qs.order_by(*order)[start:start + page_size].values(*ds.columns)
    ]
    return {
        **ds.meta(),
        'dataset': ds.key,
        'columns': ds.columns,
        'fields': [s.schema() for s in ds.specs],
        'page': page,
        'page_size': page_size,
        'total': total,
        'total_pages': max(1, (total + page_size - 1) // page_size),
        'rows': rows,
        'ref_labels': _ref_labels(ds, rows, ds.columns),
        'sort': sort,
        'dir': direction,
        'filters': applied,
        'has_actions': bool(_actions().get(ds.key)),
    }


def _get(ds: Dataset, pk, *, lock: bool = False):
    qs = ds.model.objects.select_for_update() if lock else ds.model.objects
    obj = qs.filter(pk=pk).first()
    if obj is None:
        raise DataError(f'{ds.label} #{pk} was not found.', 404)
    return obj


def _record_title(ds: Dataset, obj) -> str | None:
    return _title_from({f: getattr(obj, f, None) for f in ds.title_fields},
                       ds.title_fields)


def _capped_count(qs) -> tuple[int | None, bool]:
    n = _safe(lambda: qs[:_RELATED_CAP + 1].count())
    if n is None:
        return None, False
    return min(n, _RELATED_CAP), n > _RELATED_CAP


def _related(ds: Dataset, obj) -> list[dict]:
    """Every table with rows pointing at ``obj``, and how many."""
    reg = registry()
    links = []
    for rel in ds.model._meta.related_objects:
        if not (rel.one_to_many or rel.one_to_one):
            continue
        target = _dataset_for_model(rel.related_model)
        if target:
            links.append((target, rel.field.attname))
    for (table, column), ref in SOFT_REFS.items():
        if ref == ds.key and table in reg:
            links.append((reg[table], column))

    out, seen = [], set()
    for target, column in links:
        if (target.key, column) in seen:
            continue
        seen.add((target.key, column))
        count, capped = _capped_count(
            target.model.objects.filter(**{column: obj.pk}))
        spec = target.by_name.get(column)
        out.append({
            'dataset': target.key,
            'label': target.label,
            'group': target.group,
            'field': column,
            'field_label': spec.schema()['label'] if spec else _titleize(column),
            'count': count,
            'capped': capped,
        })
    out.sort(key=lambda r: (_GROUP_ORDER.get(r['group'], len(GROUPS)), r['label'], r['field']))
    return out


def _record_payload(ds: Dataset, obj) -> dict:
    record = {name: _out(getattr(obj, s.field.attname)) for name, s in ds.plain.items()}
    if ds.annotate:
        extra = _safe(lambda: ds.model.objects.filter(pk=obj.pk)
                      .annotate(**ds.annotate).values(*ds.annotate).first()) or {}
        record.update({k: _out(v) for k, v in extra.items()})
    return {
        **ds.meta(),
        'dataset': ds.key,
        'id': obj.pk,
        'title': _record_title(ds, obj),
        'fields': [s.schema() for s in ds.specs],
        'record': record,
        # Whether each write-only field currently holds a value, never the value.
        'secrets': {s.name: bool(getattr(obj, s.field.attname))
                    for s in ds.specs if s.kind in ('password', 'secret')},
        'ref_labels': _ref_labels(ds, [record], list(record)),
        'related': _related(ds, obj),
        'actions': [a.meta(obj) for a in _actions().get(ds.key, ()) if a.applies(obj)],
    }


def get_record(key: str, pk) -> dict:
    ds = get_dataset(key)
    return _record_payload(ds, _get(ds, pk))


# ---------------------------------------------------------------------------
# Writing
# ---------------------------------------------------------------------------

def _check_writable(ds: Dataset) -> None:
    if ds.read_only:
        raise DataError(f'{ds.label} is an audit trail and cannot be changed.', 409)


def _coerce(spec: FieldSpec, raw):
    """Normalise what an HTML input sends before the field cleans it."""
    if raw is None or spec.type == 'json':
        return raw
    if isinstance(raw, str):
        if raw == '' and spec.kind == 'secret':
            return None if spec.field.null else ''
        if raw.strip() == '' and spec.type not in ('string', 'text'):
            # An emptied number, date or choice input means "no value".
            return None
        if spec.type == 'boolean' and raw.strip().lower() in _TRUE + _FALSE:
            return raw.strip().lower() in _TRUE
    return raw


def _apply(ds: Dataset, obj, values: dict, *, creating: bool) -> list[str]:
    """Clean and set each submitted value. Returns the attnames that changed.

    Every error is collected before raising, so the editor can mark all the
    refused inputs at once rather than one per save.
    """
    from core.services import hash_password

    errors, changed = {}, []
    for name, raw in values.items():
        spec = ds.by_name.get(name)
        if spec is None or not spec.editable:
            errors[name] = 'This field cannot be edited.'
            continue
        if spec.kind == 'password':
            if raw in (None, ''):
                continue  # left blank: keep the current password
            password = str(raw)
            if len(password) < MIN_PASSWORD_LENGTH:
                errors[name] = f'Use at least {MIN_PASSWORD_LENGTH} characters.'
                continue
            setattr(obj, spec.field.attname, hash_password(password))
            changed.append(spec.field.attname)
            if ds.has_sessions:
                # Every login token carries the session id it was issued for;
                # a fresh one here means no existing token matches any more.
                obj.active_session_id = secrets.token_hex(16)
                changed.append('active_session_id')
            continue
        try:
            value = spec.field.clean(_coerce(spec, raw), obj)
        except ValidationError as e:
            errors[name] = ' '.join(e.messages)
            continue
        if creating or getattr(obj, spec.field.attname) != value:
            setattr(obj, spec.field.attname, value)
            changed.append(spec.field.attname)
    if errors:
        raise DataError('Some values were not accepted.', 400, errors)
    return changed


def _require(ds: Dataset, obj) -> None:
    errors = {}
    for spec in ds.specs:
        if not spec.required:
            continue
        if getattr(obj, spec.field.attname) in (None, ''):
            errors[spec.name] = 'Required.'
    if errors:
        raise DataError('Fill in the required fields.', 400, errors)


def _before_save(ds: Dataset, obj, changed: list, *, creating: bool) -> None:
    """Keep the invariants a raw edit would otherwise break."""
    if ds.key == 'agents':
        from core.agent_admin_services import _would_create_cycle
        from core.models import Agent

        # is_active is what sign-in checks; it follows status, as the console's
        # own status change makes it.
        if (creating or 'status' in changed) and 'is_active' not in changed:
            obj.is_active = obj.status == Agent.Status.ACTIVE
            changed.append('is_active')
        if 'parent_id' in changed and obj.parent_id:
            if obj.pk and obj.parent_id == obj.pk:
                raise DataError('An agent cannot be its own parent.', 400,
                                {'parent_id': 'Choose a different agent.'})
            parent = Agent.objects.filter(pk=obj.parent_id).first()
            if parent and parent.is_application:
                raise DataError('That parent has not been approved yet.', 400,
                                {'parent_id': 'Not an approved agent.'})
            if obj.pk and _would_create_cycle(obj.pk, obj.parent_id):
                raise DataError('That would create a loop in the agent tree.', 400,
                                {'parent_id': 'This agent sits above the chosen parent.'})
    elif ds.key == 'affiliates':
        from core.affiliate_admin_services import _would_create_cycle
        from core.models import Affiliate

        if (creating or 'status' in changed) and 'is_active' not in changed:
            obj.is_active = obj.status == Affiliate.Status.APPROVED
            changed.append('is_active')
        if 'parent_id' in changed and obj.parent_id and obj.pk:
            if obj.parent_id == obj.pk:
                raise DataError('An affiliate cannot be its own parent.', 400,
                                {'parent_id': 'Choose a different affiliate.'})
            if _would_create_cycle(obj.pk, obj.parent_id):
                raise DataError('That would create a loop in the affiliate network.',
                                400, {'parent_id': 'This affiliate sits above the chosen parent.'})
    elif ds.key == 'affiliate_managers':
        # A manager's one session may act only while they are active.
        if 'status' in changed and obj.status != 'active':
            obj.active_session_id = None
            changed.append('active_session_id')
    elif ds.key == 'games':
        # ``category`` mirrors the category row's slug; keep the two together.
        if 'category_ref_id' in changed and 'category' not in changed and obj.category_ref_id:
            from core.models import GameCategory

            slug = GameCategory.objects.filter(pk=obj.category_ref_id).values_list(
                'slug', flat=True).first()
            if slug:
                obj.category = slug
                changed.append('category')


def _stamp_agent_tree(agent, changed: list, *, creating: bool) -> None:
    """Give a (re)parented or newly live agent its place in the tree.

    Every agent report is a ``tree_path`` prefix match, so an agent without a
    path, or with a stale one, is invisible to its upline.
    """
    from core.agent_admin_services import _restamp_subtree
    from core.models import Agent

    if agent.status in Agent.APPLICATION_STATUSES or 'tree_path' in changed:
        return
    moved = creating or 'parent_id' in changed
    went_live = 'status' in changed and not agent.tree_path
    if not (moved or went_live):
        return
    parent = Agent.objects.filter(pk=agent.parent_id).first() if agent.parent_id else None
    agent.depth = (parent.depth + 1) if parent else 1
    base = (parent.tree_path or f'/{parent.id}/') if parent else '/'
    agent.tree_path = f'{base}{agent.id}/'
    agent.save(update_fields=['depth', 'tree_path', 'updated_at'])
    if not creating:
        _restamp_subtree(agent)


def _complete_player(user) -> None:
    """A player needs a wallet and a settings row to be usable at all."""
    from core import bonus_services
    from core.models import User, UserSetting, Wallet

    if user.role != User.Role.USER:
        return
    Wallet.objects.get_or_create(user=user)
    if not UserSetting.objects.filter(user=user).exists():
        UserSetting.objects.create(
            user=user,
            registration_path=UserSetting.RegistrationPath.DIRECT,
            phone_verified=bool(user.phone),
            referral_code=bonus_services._generate_referral_code(),
        )


def _after_save(ds: Dataset, obj, changed: list, *, creating: bool) -> None:
    if ds.key == 'agents':
        _stamp_agent_tree(obj, changed, creating=creating)
    elif ds.key == 'users' and creating:
        _complete_player(obj)


_DUPLICATE_RE = re.compile(r"Duplicate entry '(.*)' for key '(?:[^.']*\.)?([^']*)'")


def _integrity_message(exc: Exception) -> str:
    text = str(exc.args[1] if len(getattr(exc, 'args', ())) > 1 else exc)
    match = _DUPLICATE_RE.search(text)
    if match:
        return f'"{match.group(1)}" is already used by another record ({match.group(2)}).'
    if 'foreign key constraint fails' in text.lower():
        if 'cannot delete or update a parent row' in text.lower():
            return ('Other records still point at this one, so it cannot be removed. '
                    'Delete or reassign them first.')
        return 'A referenced record does not exist.'
    return f'The database refused the change: {text}'


def _snapshot(ds: Dataset, obj) -> dict:
    return {s.field.attname: _out(getattr(obj, s.field.attname))
            for s in ds.specs if s.kind == 'plain'}


def _audit(op: str, ds: Dataset, pk, detail) -> None:
    logger.info('%s %s id=%s %s', op, ds.key, pk,
                json.dumps(detail, default=str, ensure_ascii=False))


def update_record(key: str, pk, changes) -> dict:
    ds = get_dataset(key)
    _check_writable(ds)
    if not isinstance(changes, dict) or not changes:
        raise DataError('Nothing to change.')
    try:
        with tenant_atomic():
            obj = _get(ds, pk, lock=True)
            before = _snapshot(ds, obj)
            changed = _apply(ds, obj, changes, creating=False)
            _before_save(ds, obj, changed, creating=False)
            if changed:
                obj.save(update_fields=sorted(set(changed) | ds.auto_now))
                _after_save(ds, obj, changed, creating=False)
    except IntegrityError as e:
        raise DataError(_integrity_message(e), 409)
    after = _snapshot(ds, obj)
    secret_columns = {s.field.attname for s in ds.specs if s.kind != 'plain'}
    _audit('update', ds, pk, {
        c: ('<changed>' if c in secret_columns else [before.get(c), after.get(c)])
        for c in changed if c not in HIDDEN_FIELDS
    })
    payload = _record_payload(ds, _get(ds, pk))
    payload['changed'] = sorted(
        s.name for s in ds.specs if s.field.attname in set(changed))
    return payload


def create_record(key: str, values) -> dict:
    ds = get_dataset(key)
    _check_writable(ds)
    if not isinstance(values, dict):
        raise DataError("Send the new record's values.")
    obj = ds.model()
    try:
        with tenant_atomic():
            changed = _apply(ds, obj, values, creating=True)
            _before_save(ds, obj, changed, creating=True)
            _require(ds, obj)
            obj.save(force_insert=True)
            _after_save(ds, obj, changed, creating=True)
    except IntegrityError as e:
        raise DataError(_integrity_message(e), 409)
    _audit('create', ds, obj.pk, {
        k: ('<set>' if ds.by_name.get(k) and ds.by_name[k].kind != 'plain' else v)
        for k, v in values.items()
    })
    payload = _record_payload(ds, _get(ds, obj.pk))
    payload['created'] = True
    return payload


def delete_record(key: str, pk) -> dict:
    """Delete one row. Django cascades what its ForeignKeys say to; anything the
    database itself still protects refuses the whole delete."""
    ds = get_dataset(key)
    _check_writable(ds)
    try:
        with tenant_atomic():
            obj = _get(ds, pk, lock=True)
            snapshot = _snapshot(ds, obj)
            obj.delete()
    except (ProtectedError, RestrictedError):
        raise DataError('Other records are protected from being deleted with this one. '
                        'Remove them first.', 409)
    except IntegrityError as e:
        raise DataError(_integrity_message(e), 409)
    _audit('delete', ds, pk, snapshot)
    return {'deleted': True, 'dataset': ds.key, 'id': int(pk)}


# ---------------------------------------------------------------------------
# Actions
# ---------------------------------------------------------------------------

PLATFORM_USERNAME = '__super_admin__'
PLATFORM_FULL_NAME = 'Super Admin (platform)'


def platform_actor_id() -> int:
    """The ``users.id`` that audit trails attribute Super Admin's actions to.

    The services record which staff member did something, and Super Admin is
    not a product user, so it is represented by one fixed account. That account
    must never be signed into: it has no password and stays inactive (the
    console login needs an active account with a password). Both are reasserted
    on every use, so nobody can turn it into a working login.
    """
    from core.models import User

    account = User.objects.filter(username=PLATFORM_USERNAME).first()
    if account is None:
        try:
            account = User.objects.create(
                username=PLATFORM_USERNAME,
                full_name=PLATFORM_FULL_NAME,
                role=User.Role.ADMIN,
                account_status=User.AccountStatus.INACTIVE,
            )
        except IntegrityError:
            account = User.objects.get(username=PLATFORM_USERNAME)
    healed = {
        'role': User.Role.ADMIN,
        'account_status': User.AccountStatus.INACTIVE,
        'password_hash': None,
        'staff_group_id': None,
    }
    stale = {k: v for k, v in healed.items() if getattr(account, k) != v}
    if stale:
        User.objects.filter(pk=account.pk).update(**stale)
    return account.id


def _input(name, label, type='string', *, required=False, choices=None,
           help=None, placeholder=None) -> dict:
    return {
        'name': name, 'label': label, 'type': type, 'required': required,
        'choices': [{'value': v, 'label': str(lbl)} for v, lbl in choices] if choices else None,
        'help': help, 'placeholder': placeholder,
    }


@dataclass
class Action:
    """An operation on one record that goes through the product's own services.

    ``applies`` decides whether the record offers the action at all (only a
    deposit can be confirmed); ``when`` returns why it cannot run right now, or
    ``None`` when it can.
    """

    key: str
    label: str
    run: Callable[[Any, dict, int], str]
    description: str = ''
    inputs: tuple = ()
    applies: Callable[[Any], bool] = lambda obj: True
    when: Callable[[Any], str | None] = lambda obj: None
    tone: str = 'default'  # 'default' | 'success' | 'danger'

    def meta(self, obj) -> dict:
        reason = self.when(obj)
        return {
            'key': self.key, 'label': self.label, 'description': self.description,
            'inputs': list(self.inputs), 'tone': self.tone,
            'available': reason is None, 'reason': reason,
        }


def _money(value: Decimal) -> str:
    return f'{value:,.2f}'


def _require_cents(values: dict, name: str = 'amount', *, allow_zero=False) -> Decimal:
    amount = values[name]
    if not allow_zero and amount == 0:
        raise DataError('Enter a non-zero amount.', 400, {name: 'Must not be zero.'})
    if amount != amount.quantize(Decimal('0.01')):
        raise DataError('Amounts have at most two decimal places.', 400,
                        {name: 'At most two decimal places.'})
    return amount


def _adjust_balance(user_id, values: dict, actor) -> str:
    from core import admin_services
    from core.models import ManualWalletAdjustment, Wallet

    amount = _require_cents(values)
    notes = values.get('notes') or f'Super Admin adjustment: {amount:+}'
    try:
        result = admin_services.wallet_adjustment(
            user_id, amount, notes, values['wallet'], admin_id=actor,
            source=ManualWalletAdjustment.Source.SUPER_ADMIN)
    except Wallet.DoesNotExist:
        raise DataError('This player has no wallet.', 404)
    except ValueError as exc:
        raise DataError(str(exc), 400)
    return (f'{result["category_label"]} balance adjusted by {amount:+,.2f}. '
            f'New balance: {result["new_balance"]:,.2f}.')


def _sign_out(obj, values, actor) -> str:
    type(obj).objects.filter(pk=obj.pk).update(active_session_id=secrets.token_hex(16))
    return 'Signed out on every device. The next sign-in starts a new session.'


_ADJUST_INPUTS = (
    # No default on purpose: every manual adjustment names its wallet.
    _input('wallet', 'Wallet', 'choice', required=True,
           choices=[(key, meta['label'])
                    for key, meta in wallet_adjustments.CATEGORIES.items()],
           help='Real Money moves the main balance; Bonus Money the bonus balance.'),
    _input('amount', 'Amount', 'decimal', required=True,
           help='Positive credits the chosen wallet, negative debits it.',
           placeholder='e.g. 500 or -250'),
    _input('notes', 'Note', 'text', placeholder='Shown on the ledger entry'),
)
_ADJUST_DESCRIPTION = ('Credit or debit the Real Money (main) or Bonus Money balance. '
                       'Recorded on the transaction ledger as a manual adjustment '
                       'of the chosen wallet.')
_REASON = _input('reason', 'Reason', 'text', required=True,
                 help='The account holder is shown this.')


@lru_cache(maxsize=None)
def _actions() -> dict[str, tuple]:
    from core import affiliate_admin_services as aff_admin
    from core import agent_admin_services as agent_admin
    from core import services
    from core.models import Affiliate, AffiliatePayout, Agent, Transaction, User

    def is_player(user):
        return user.role == User.Role.USER

    sign_out = Action(
        'sign_out', 'Sign out everywhere', _sign_out,
        description='Ends every session this account has open.',
        tone='danger',
    )
    player_sign_out = Action(
        'sign_out', 'Sign out everywhere', _sign_out,
        description='Ends every session this player has open.',
        applies=is_player, tone='danger',
    )

    # --- Transactions -----------------------------------------------------
    def is_deposit(tx):
        return tx.type == Transaction.TxType.DEPOSIT

    def is_withdrawal(tx):
        return tx.type == Transaction.TxType.WITHDRAWAL

    def deposit_open(tx):
        if tx.status != Transaction.Status.PENDING:
            return f'This deposit is already {tx.status}.'
        return None

    def withdrawal_open(tx):
        if tx.status not in (Transaction.Status.PENDING, Transaction.Status.PROCESSING):
            return f'This withdrawal is already {tx.status}.'
        return None

    def confirm_deposit(tx, values, actor):
        result = services.confirm_deposit(tx.id, values.get('reference_number') or f'SA-{tx.id}')
        message = f'Deposit confirmed and {_money(Decimal(str(result["credited"])))} credited.'
        if result.get('bonusCredited'):
            message += f' A {_money(Decimal(str(result["bonusCredited"])))} deposit bonus was awarded.'
        return message

    def reject_deposit(tx, values, actor):
        services.reject_deposit(tx.id, values['reason'])
        return 'Deposit rejected. Nothing was credited.'

    def approve_withdrawal(tx, values, actor):
        result = services.approve_withdrawal(tx.id)
        return f'Withdrawal approved and {_money(Decimal(str(result["debited"])))} debited.'

    def reject_withdrawal(tx, values, actor):
        services.reject_withdrawal(tx.id, values['reason'])
        return 'Withdrawal rejected. The held funds were released back to the player.'

    # --- Agents -------------------------------------------------------------
    def is_application(agent):
        return agent.status in Agent.APPLICATION_STATUSES

    def is_account(agent):
        return not is_application(agent)

    def approve_agent(agent, values, actor):
        payload = {}
        if values.get('as_root'):
            payload['parentAgentId'] = ''
        elif values.get('parent_agent_id') is not None:
            payload['parentAgentId'] = values['parent_agent_id']
        for name, wire in (('level', 'level'), ('partnership', 'partnership'),
                           ('commission_rate', 'commissionRate'), ('credit', 'credit')):
            if values.get(name) is not None:
                payload[wire] = values[name]
        agent_admin.approve_application(agent.id, actor, payload)
        return 'Application approved. The agent is live and can sign in.'

    def decide_agent(decision, message):
        def run(agent, values, actor):
            agent_admin.decide_application(agent.id, actor, decision=decision,
                                           reason=values['reason'])
            return message
        return run

    def adjust_agent_credit(agent, values, actor):
        amount = _require_cents(values)
        result = agent_admin.adjust_credit(agent.id, actor, amount=amount,
                                           remark=values.get('remark'))
        return (f'Credit adjusted by {amount:+,.2f}. Balance {result["balance"]}, '
                f'available {result["available_credit"]}.')

    def set_agent_status(agent, values, actor):
        agent_admin.set_agent_status(agent.id, actor, values['status'])
        return f'Status set to {values["status"]}.'

    # --- Affiliates ---------------------------------------------------------
    def approve_affiliate(affiliate, values, actor):
        payload = {}
        for name, wire in (('commission_type', 'commissionType'),
                           ('commission_rate', 'commissionRate'),
                           ('cpa_amount', 'cpaAmount')):
            if values.get(name) is not None:
                payload[wire] = values[name]
        aff_admin.approve_application(affiliate.id, actor, payload)
        return 'Application approved. The affiliate can sign in and finish onboarding.'

    def reject_affiliate(affiliate, values, actor):
        aff_admin.reject_application(affiliate.id, actor, values['reason'])
        return 'Application rejected.'

    def set_affiliate_status(affiliate, values, actor):
        aff_admin.set_affiliate_status(affiliate.id, actor, values['status'])
        return f'Status set to {values["status"]}.'

    # --- Affiliate payouts --------------------------------------------------
    payout_open = (AffiliatePayout.Status.REQUESTED, AffiliatePayout.Status.APPROVED)

    def approve_payout(payout, values, actor):
        aff_admin.approve_payout(payout.id, actor)
        return 'Payout approved. Mark it paid once the transfer has gone out.'

    def mark_payout_paid(payout, values, actor):
        aff_admin.mark_payout_paid(payout.id, actor, values['reference'])
        return 'Payout marked paid; its commission is settled.'

    def reject_payout(payout, values, actor):
        aff_admin.reject_payout(payout.id, actor, values['reason'])
        return 'Payout rejected; its commission is released back to the affiliate.'

    return {
        'users': (
            Action('adjust_balance', 'Adjust balance',
                   lambda user, values, actor: _adjust_balance(user.id, values, actor),
                   description=_ADJUST_DESCRIPTION,
                   inputs=_ADJUST_INPUTS, applies=is_player),
            player_sign_out,
        ),
        'wallets': (
            Action('adjust_balance', 'Adjust balance',
                   lambda wallet, values, actor: _adjust_balance(wallet.user_id, values, actor),
                   description=_ADJUST_DESCRIPTION,
                   inputs=_ADJUST_INPUTS),
        ),
        'transactions': (
            Action('confirm_deposit', 'Confirm deposit', confirm_deposit,
                   description='Credit the amount to the main balance and award any '
                               'deposit bonus, exactly as the cashier does.',
                   inputs=(_input('reference_number', 'Reference / UTR',
                                  placeholder='Kept if the player already gave one'),),
                   applies=is_deposit, when=deposit_open, tone='success'),
            Action('reject_deposit', 'Reject deposit', reject_deposit,
                   description='Refuse the deposit. Nothing is credited.',
                   inputs=(_REASON,), applies=is_deposit, when=deposit_open, tone='danger'),
            Action('approve_withdrawal', 'Approve withdrawal', approve_withdrawal,
                   description='Debit the main balance and release the hold. Pay the '
                               'player out-of-band.',
                   applies=is_withdrawal, when=withdrawal_open, tone='success'),
            Action('reject_withdrawal', 'Reject withdrawal', reject_withdrawal,
                   description='Refuse the withdrawal and release the held funds.',
                   inputs=(_REASON,), applies=is_withdrawal, when=withdrawal_open,
                   tone='danger'),
        ),
        'agents': (
            Action('approve_application', 'Approve application', approve_agent,
                   description='Attach the applicant to the agent tree as a live account.',
                   inputs=(
                       _input('level', 'Level', 'choice', choices=Agent.Level.choices,
                              help='Blank uses the programme default.'),
                       _input('parent_agent_id', 'Parent agent ID', 'integer',
                              help="Blank keeps the upline the applicant named."),
                       _input('as_root', 'Place at the root (no parent)', 'boolean'),
                       _input('partnership', 'Partnership %', 'decimal'),
                       _input('commission_rate', 'Commission rate %', 'decimal'),
                       _input('credit', 'Opening credit', 'decimal',
                              help='Debited from the parent, or injected at the root.'),
                   ),
                   applies=is_application, tone='success'),
            Action('request_info', 'Request more information',
                   decide_agent(Agent.Status.INFO_REQUESTED,
                                'Sent back to the applicant for more information.'),
                   inputs=(_input('reason', 'What is needed', 'text', required=True),),
                   applies=is_application,
                   when=lambda a: ('Already waiting for information.'
                                   if a.status == Agent.Status.INFO_REQUESTED else None)),
            Action('reject_application', 'Reject application',
                   decide_agent(Agent.Status.REJECTED, 'Application rejected.'),
                   inputs=(_REASON,), applies=is_application,
                   when=lambda a: ('Already rejected.'
                                   if a.status == Agent.Status.REJECTED else None),
                   tone='danger'),
            Action('adjust_credit', 'Adjust credit', adjust_agent_credit,
                   description='Inject platform credit, or claw it back (up to the credit '
                               'not committed to open bets). Recorded on the transfer statement.',
                   inputs=(
                       _input('amount', 'Amount', 'decimal', required=True,
                              help='Positive funds the agent, negative claws back.'),
                       _input('remark', 'Remark', 'text'),
                   ),
                   applies=is_account),
            Action('set_status', 'Change status', set_agent_status,
                   description='Suspend, lock, close or reactivate. Sign-in follows the status.',
                   inputs=(_input('status', 'Status', 'choice', required=True,
                                  choices=[(s.value, s.label)
                                           for s in agent_admin.ACCOUNT_STATUSES]),),
                   applies=is_account),
            sign_out,
        ),
        'affiliates': (
            Action('approve_application', 'Approve application', approve_affiliate,
                   description='Approve and set commercial terms. Blank terms use the '
                               'programme defaults.',
                   inputs=(
                       _input('commission_type', 'Commission type', 'choice',
                              choices=Affiliate.CommissionType.choices),
                       _input('commission_rate', 'Commission rate %', 'decimal'),
                       _input('cpa_amount', 'CPA amount', 'decimal'),
                   ),
                   applies=lambda a: a.status != Affiliate.Status.APPROVED,
                   tone='success'),
            Action('reject_application', 'Reject application', reject_affiliate,
                   inputs=(_REASON,),
                   applies=lambda a: a.status in (Affiliate.Status.PENDING,
                                                  Affiliate.Status.INFO_REQUESTED),
                   tone='danger'),
            Action('set_status', 'Change status', set_affiliate_status,
                   description='Sign-in follows the status; the affiliate is notified.',
                   inputs=(_input('status', 'Status', 'choice', required=True,
                                  choices=Affiliate.Status.choices),),),
            sign_out,
        ),
        'affiliate_payouts': (
            Action('approve_payout', 'Approve payout', approve_payout,
                   description='Sign the payout off. Money moves at the "paid" step.',
                   applies=lambda p: p.status == AffiliatePayout.Status.REQUESTED,
                   tone='success'),
            Action('mark_paid', 'Mark paid', mark_payout_paid,
                   description='Record that the transfer went out and settle its commission.',
                   inputs=(_input('reference', 'Transfer reference', required=True),),
                   applies=lambda p: p.status in payout_open, tone='success'),
            Action('reject_payout', 'Reject payout', reject_payout,
                   description='Refuse the payout and release its commission.',
                   inputs=(_REASON,), applies=lambda p: p.status in payout_open,
                   tone='danger'),
        ),
        'affiliate_managers': (sign_out,),
    }


def _parse_input(spec: dict, raw):
    kind = spec['type']
    if kind == 'decimal':
        value = Decimal(str(raw).strip())
        if not value.is_finite():
            raise ValueError
        return value
    if kind == 'integer':
        return int(str(raw).strip())
    if kind == 'boolean':
        return raw is True or str(raw).strip().lower() in _TRUE
    if kind == 'choice':
        value = str(raw)
        if value not in {c['value'] for c in spec['choices'] or ()}:
            raise ValueError
        return value
    return str(raw).strip()


def _action_values(action: Action, data: dict) -> dict:
    errors, out = {}, {}
    for spec in action.inputs:
        name = spec['name']
        raw = data.get(name)
        if raw is None or (isinstance(raw, str) and not raw.strip()):
            if spec['required']:
                errors[name] = 'Required.'
            out[name] = False if spec['type'] == 'boolean' else None
            continue
        try:
            out[name] = _parse_input(spec, raw)
        except (InvalidOperation, ValueError, TypeError):
            errors[name] = ('Choose one of the options.' if spec['type'] == 'choice'
                            else f'Enter a valid {spec["type"]}.')
    if errors:
        raise DataError('Check the highlighted values.', 400, errors)
    return out


def run_action(key: str, pk, action_key: str, data) -> dict:
    ds = get_dataset(key)
    obj = _get(ds, pk)
    action = next((a for a in _actions().get(ds.key, ()) if a.key == action_key), None)
    if action is None or not action.applies(obj):
        raise DataError(f'{ds.label} #{pk} has no action "{action_key}".', 404)
    reason = action.when(obj)
    if reason:
        raise DataError(reason, 409)
    values = _action_values(action, data if isinstance(data, dict) else {})
    actor = platform_actor_id()
    try:
        message = action.run(obj, values, actor)
    except DataError:
        raise
    except ObjectDoesNotExist as e:
        raise DataError(str(e) or 'A record this action needs was not found.', 404)
    except ValueError as e:
        raise DataError(str(e), 400)
    except ArithmeticError:
        raise DataError('That amount is out of range.', 400)
    _audit(f'action:{action.key}', ds, pk, {
        k: (str(v) if isinstance(v, Decimal) else v) for k, v in values.items()
    })
    return {**_record_payload(ds, _get(ds, pk)), 'ok': True, 'message': message}
