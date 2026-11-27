"""External game aggregator integration (provider service layer).

This module is the *only* place that talks the aggregator's wire protocol:

- AES-256-ECB encrypt/decrypt of payloads (PKCS#7 padding, base64 transport).
- Building the encrypted launch request envelope.
- Calling the aggregator launch endpoint over HTTP.
- Decrypting inbound bet/win callbacks and building the encrypted ack.

All credentials, keys, and URLs come from ``settings.GAME_PROVIDER`` (and, for
demo players, ``settings.GAME_DEMO_PROVIDER``), populated from environment
variables — nothing is hardcoded. Business logic
(wallet settlement, sessions, history) lives in ``core/game_services.py`` and
consumes the structured dicts returned here. Keeping the protocol isolated makes
the integration unit-testable without a live aggregator and swappable if the
provider changes.
"""

from __future__ import annotations

import base64
import json
import time
from dataclasses import dataclass
from urllib.parse import urlencode, urlparse

import requests
from cryptography.hazmat.primitives.ciphers import Cipher, algorithms, modes
from django.conf import settings

from core import game_logging


class ProviderConfigError(RuntimeError):
    """Raised when required provider credentials/URLs are missing from env."""


class ProviderError(RuntimeError):
    """Raised when the aggregator returns a non-success code or is unreachable."""


@dataclass(frozen=True)
class ProviderConfig:
    agency_uid: str
    aes_secret_key: str
    player_prefix: str
    server_url: str
    callback_base_url: str
    callback_path: str
    home_url: str
    currency_code: str
    default_language: str
    http_timeout: int
    # True for the demo agency account (see demo_overrides).
    is_demo: bool = False

    @property
    def callback_url(self) -> str:
        # The aggregator posts settlement callbacks here. Built from the public
        # base URL + a configurable path (default ``/api/v1/games/callback``).
        # For Winco-parity against a shared agency account the path can be set to
        # ``/game/`` (the legacy registered contract ``https://api.host/game/``).
        path = self.callback_path or '/api/v1/games/callback'
        if not path.startswith('/'):
            path = f'/{path}'
        return f'{self.callback_base_url}{path}'


# Per-provider override keys (as stored on the ``game_providers`` row) mapped to
# the ProviderConfig field they replace. Blank/NULL values are ignored, so a
# provider only overrides what it actually integrates differently.
_OVERRIDE_FIELDS = (
    'agency_uid',
    'aes_secret_key',
    'player_prefix',
    'server_url',
    'callback_path',
    'currency_code',
)

# The values the demo agency account replaces. Unlike a provider's overrides
# they are taken as given: a blank one is never filled in from the real account.
_DEMO_FIELDS = ('agency_uid', 'aes_secret_key', 'player_prefix', 'server_url')


def demo_overrides() -> dict:
    """Overrides that put a launch on the demo agency account (demo players).

    Shaped like a provider's overrides so it flows through every existing
    ``overrides=`` parameter. The ``demo`` marker tells :func:`get_config` not
    to fall back to the real account for blank values, and to ignore the
    game's own provider settings: a demo player's round must never reach the
    real agency, whichever game they open.
    """
    raw = getattr(settings, 'GAME_DEMO_PROVIDER', None) or {}
    return {
        'demo': True,
        'agency_uid': raw.get('AGENCY_UID') or '',
        'aes_secret_key': raw.get('AES_SECRET_KEY') or '',
        'player_prefix': raw.get('PLAYER_PREFIX') or '',
        'server_url': (raw.get('SERVER_URL') or '').rstrip('/'),
    }


def get_config(overrides: dict | None = None) -> ProviderConfig:
    """Build the provider config from settings, applying per-provider overrides.

    ``overrides`` is a plain dict taken off a ``GameProvider`` row (see
    ``core.repositories.GameRepository.provider_overrides``) — this module never
    touches the ORM. Any key that is missing or blank keeps the platform-wide
    value from ``settings.GAME_PROVIDER``, so a vendor integrated on its own
    agency account (a separate lottery provider) can be configured in isolation
    without disturbing the rest of the catalog.
    """
    raw = settings.GAME_PROVIDER
    values = {
        'agency_uid': raw['AGENCY_UID'],
        'aes_secret_key': raw['AES_SECRET_KEY'],
        'player_prefix': raw['PLAYER_PREFIX'],
        'server_url': raw['SERVER_URL'],
        'callback_base_url': raw['CALLBACK_BASE_URL'],
        'callback_path': raw.get('CALLBACK_PATH', '/api/v1/games/callback'),
        'home_url': raw['HOME_URL'],
        'currency_code': raw['CURRENCY_CODE'],
        'default_language': raw['DEFAULT_LANGUAGE'],
        'http_timeout': raw['HTTP_TIMEOUT'],
    }
    if (overrides or {}).get('demo'):
        for field in _DEMO_FIELDS:
            values[field] = overrides.get(field) or ''
        values['server_url'] = values['server_url'].rstrip('/')
        return ProviderConfig(**values, is_demo=True)
    for field in _OVERRIDE_FIELDS:
        value = (overrides or {}).get(field)
        if value not in (None, ''):
            values[field] = value.rstrip('/') if field == 'server_url' else value
    return ProviderConfig(**values)


DEFAULT_LAUNCH_PATH = '/game/v1'


def normalize_launch_path(path: str | None) -> str:
    """Resolve the aggregator launch path; reject bare ``/`` and empty values."""
    raw = (path or DEFAULT_LAUNCH_PATH).strip()
    if raw in ('', '/'):
        return DEFAULT_LAUNCH_PATH
    return raw if raw.startswith('/') else f'/{raw}'


def _launch_path(overrides: dict | None = None) -> str:
    """Launch path for this provider, falling back to the platform default."""
    provider_path = (overrides or {}).get('launch_path')
    if provider_path:
        return normalize_launch_path(provider_path)
    return normalize_launch_path(getattr(settings, 'GAME_LAUNCH_PATH', DEFAULT_LAUNCH_PATH))


def aggregator_launch_url(
    cfg: ProviderConfig | None = None, overrides: dict | None = None
) -> str:
    """Full outbound launch URL (server base + path), for logging and diagnostics."""
    c = cfg or get_config(overrides)
    return f'{c.server_url.rstrip("/")}{_launch_path(overrides)}'


def _is_placeholder_server_url(url: str) -> bool:
    """Detect legacy doc placeholders like ``https://bet`` (not a real host)."""
    if not url:
        return True
    host = (urlparse(url).hostname or '').lower()
    if not host or host == 'bet':
        return True
    return '.' not in host


def _use_mock_launch(cfg: ProviderConfig) -> bool:
    if getattr(settings, 'GAME_MOCK_LAUNCH', False):
        return True
    if settings.DEBUG and _is_placeholder_server_url(cfg.server_url):
        return True
    return False


def mock_launch_url(*, game_uid: str, overrides: dict | None = None) -> str:
    """Local/dev launch page when the real aggregator is unavailable."""
    cfg = get_config(overrides)
    qs = urlencode({'game_uid': game_uid})
    return f'{cfg.callback_base_url}/api/v1/games/mock-launch?{qs}'


def _require_launch_config(cfg: ProviderConfig) -> None:
    if cfg.is_demo:
        # The prefix is required too: it keeps demo member accounts apart from
        # real ones, which the callback guard (is_demo_callback) relies on.
        label, env = 'Demo game account', 'GAME_DEMO_'
        required = (
            ('GAME_DEMO_AGENCY_UID', cfg.agency_uid),
            ('GAME_DEMO_AES_SECRET_KEY', cfg.aes_secret_key),
            ('GAME_DEMO_PLAYER_PREFIX', cfg.player_prefix),
            ('GAME_DEMO_SERVER_URL', cfg.server_url),
        )
    else:
        label, env = 'Game provider', 'GAME_'
        required = (
            ('GAME_AGENCY_UID', cfg.agency_uid),
            ('GAME_AES_SECRET_KEY', cfg.aes_secret_key),
            ('GAME_SERVER_URL', cfg.server_url),
        )
    missing = [name for name, value in required if not value]
    if missing:
        raise ProviderConfigError(
            f'{label} not configured: missing {", ".join(missing)}'
        )
    if _is_placeholder_server_url(cfg.server_url):
        raise ProviderConfigError(
            f'{env}SERVER_URL is invalid (legacy placeholder "https://bet"). '
            'Set the full aggregator URL from your game provider, or set '
            'GAME_MOCK_LAUNCH=1 for local development.'
        )


def _require_crypto_config(cfg: ProviderConfig) -> None:
    if not cfg.aes_secret_key:
        raise ProviderConfigError('Game provider not configured: missing GAME_AES_SECRET_KEY')


# --- AES-256-ECB crypto (PKCS#7, base64 transport) ---

_BLOCK = 16


def _pkcs7_pad(data: bytes) -> bytes:
    pad = _BLOCK - (len(data) % _BLOCK)
    return data + bytes([pad]) * pad


def _pkcs7_unpad(data: bytes) -> bytes:
    if not data:
        return data
    pad = data[-1]
    if pad < 1 or pad > _BLOCK or pad > len(data):
        # Not validly padded — return as-is rather than corrupting the payload.
        return data
    return data[:-pad]


def _key_bytes(secret: str) -> bytes:
    """Coerce the configured secret into a valid AES key length.

    The aggregator key is a 32-char hex string used directly as the AES-256 key
    (its UTF-8 bytes). We accept 16/24/32-byte keys; anything else is truncated
    or right-padded with zero bytes to the nearest valid length so a misconfig
    fails loudly at encrypt time rather than silently producing garbage.
    """
    raw = secret.encode('utf-8')
    if len(raw) in (16, 24, 32):
        return raw
    if len(raw) > 32:
        return raw[:32]
    # pad up to the next valid size
    for size in (16, 24, 32):
        if len(raw) < size:
            return raw.ljust(size, b'\0')
    return raw[:32]


def encrypt(plaintext: str, secret: str | None = None) -> str:
    """AES-256-ECB encrypt and base64-encode a JSON/text payload."""
    key = _key_bytes(secret if secret is not None else get_config().aes_secret_key)
    cipher = Cipher(algorithms.AES(key), modes.ECB())
    encryptor = cipher.encryptor()
    padded = _pkcs7_pad(plaintext.encode('utf-8'))
    ct = encryptor.update(padded) + encryptor.finalize()
    return base64.b64encode(ct).decode('ascii')


def decrypt(payload_b64: str, secret: str | None = None) -> str:
    """Base64-decode and AES-256-ECB decrypt to the original text."""
    key = _key_bytes(secret if secret is not None else get_config().aes_secret_key)
    cipher = Cipher(algorithms.AES(key), modes.ECB())
    decryptor = cipher.decryptor()
    ct = base64.b64decode(payload_b64)
    padded = decryptor.update(ct) + decryptor.finalize()
    return _pkcs7_unpad(padded).decode('utf-8', errors='replace')


def encrypt_json(obj: dict, secret: str | None = None) -> str:
    return encrypt(json.dumps(obj, separators=(',', ':')), secret)


def decrypt_json(payload_b64: str, secret: str | None = None) -> dict:
    text = decrypt(payload_b64, secret)
    return json.loads(text)


# --- Outbound: launch a game session ---

def build_member_account(user_id: int | str, overrides: dict | None = None) -> str:
    """Namespace our internal user id into the aggregator member_account."""
    return f'{get_config(overrides).player_prefix}{user_id}'


def _matched_prefix(member_account: str, candidates) -> str | None:
    """The longest candidate prefix ``member_account`` starts with, if any."""
    matched = [p for p in candidates if p and member_account.startswith(p)]
    return max(matched, key=len) if matched else None


def strip_member_account(member_account: str, extra_prefixes: tuple = ()) -> str:
    """Reverse of build_member_account: recover the internal user id string.

    A callback can arrive from any integrated provider, so every configured
    prefix (the platform one, each provider's own, and the demo agency's) is a
    candidate. The longest matching prefix wins so ``LOTTO_`` is not mistaken
    for ``LO``.
    """
    candidates = [
        get_config().player_prefix,
        *extra_prefixes,
        demo_overrides()['player_prefix'],
    ]
    prefix = _matched_prefix(member_account, candidates)
    return member_account[len(prefix):] if prefix else member_account


def is_demo_callback(
    member_account: str,
    secret: str | None,
    extra_secrets: tuple = (),
    extra_prefixes: tuple = (),
) -> bool:
    """Whether a callback came through the demo agency account.

    True when it was decrypted with the demo key, or its ``member_account``
    resolves to the demo prefix. A key or prefix that a real account shares
    proves nothing either way, so it is ignored. Otherwise every real player's
    callback would be treated as demo and rejected.
    """
    demo = demo_overrides()
    real = get_config()
    real_secrets = {s for s in (real.aes_secret_key, *extra_secrets) if s}
    real_prefixes = {p for p in (real.player_prefix, *extra_prefixes) if p}

    demo_secret = demo['aes_secret_key']
    if demo_secret and secret == demo_secret and demo_secret not in real_secrets:
        return True

    demo_prefix = demo['player_prefix']
    if not demo_prefix or demo_prefix in real_prefixes:
        return False
    return _matched_prefix(member_account, (*real_prefixes, demo_prefix)) == demo_prefix


def request_launch_url(
    *,
    user_id: int | str,
    game_uid: str,
    credit_amount: str,
    currency_code: str | None = None,
    language: str | None = None,
    platform: str = 'web',
    overrides: dict | None = None,
) -> str:
    """Call the aggregator launch endpoint and return the game_launch_url.

    Builds the AES-encrypted payload envelope, POSTs it, and unwraps the
    response. ``overrides`` selects a separately-integrated provider's own
    agency account/keys/URL. Raises :class:`ProviderError` on transport failure
    or a non-zero aggregator code, and :class:`ProviderConfigError` if the
    configuration is incomplete.
    """
    cfg = get_config(overrides)
    if _use_mock_launch(cfg):
        return mock_launch_url(game_uid=game_uid, overrides=overrides)

    _require_launch_config(cfg)

    timestamp = int(time.time() * 1000)
    payload = {
        'agency_uid': cfg.agency_uid,
        'timestamp': timestamp,
        'member_account': build_member_account(user_id, overrides),
        'game_uid': game_uid,
        'credit_amount': str(credit_amount),
        'currency_code': currency_code or cfg.currency_code,
        'language': language or cfg.default_language,
        'home_url': cfg.home_url,
        'platform': platform,
        'callback_url': cfg.callback_url,
    }
    envelope = {
        'agency_uid': cfg.agency_uid,
        'timestamp': timestamp,
        'payload': encrypt_json(payload, cfg.aes_secret_key),
    }

    launch_url = aggregator_launch_url(cfg, overrides)
    try:
        resp = requests.post(
            launch_url,
            json=envelope,
            timeout=cfg.http_timeout,
            headers={'Content-Type': 'application/json'},
        )
    except requests.RequestException as exc:
        raise ProviderError(f'Aggregator unreachable at {launch_url}: {exc}') from exc

    # Logged before any check, so a 403 page or malformed reply is on record.
    game_logging.raw_launch_response(
        user_id, game_uid, launch_url, resp.status_code, resp.text,
    )
    try:
        if resp.status_code != 200:
            # Include the target URL (no secrets) so a 403/404 is diagnosable —
            # e.g. a wrong launch path or a source IP not whitelisted by the provider.
            raise ProviderError(f'Aggregator HTTP {resp.status_code} from {launch_url}')

        try:
            data = resp.json()
        except ValueError as exc:
            raise ProviderError('Aggregator returned non-JSON response') from exc

        if data.get('code') not in (0, '0'):
            raise ProviderError(
                f'Aggregator error code={data.get("code")} msg={data.get("msg", "")}'
            )

        launch_payload = data.get('payload')
        # Some aggregators return the inner payload encrypted, others plain. Handle both.
        if isinstance(launch_payload, str):
            try:
                text = decrypt(launch_payload, cfg.aes_secret_key)
                game_logging.raw_launch_payload(user_id, game_uid, text)
                launch_payload = json.loads(text)
            except Exception as exc:  # pragma: no cover - defensive
                raise ProviderError('Failed to decrypt launch payload') from exc

        url = (launch_payload or {}).get('game_launch_url')
        if not url:
            raise ProviderError('Aggregator did not return a game_launch_url')
        return url
    finally:
        game_logging.finish_raw_record()


# --- Inbound: decrypt a callback, build the encrypted ack ---

def parse_callback(envelope: dict, extra_secrets: tuple = ()) -> tuple[dict, str | None]:
    """Decrypt an inbound callback envelope into its plain fields.

    Accepts either ``{"payload": "<encrypted>"}`` or an already-plain dict.
    Returns ``(payload, secret_used)`` — the key that decrypted it, so the ack
    can be encrypted back with the *same* key.

    Which provider sent a callback is only knowable after decryption, so every
    configured key is tried: the platform-wide one first, then each separately
    integrated provider's own key (``extra_secrets``), then the demo agency's.
    Raises :class:`ProviderError` if no key yields a valid payload.
    """
    cfg = get_config()
    _require_crypto_config(cfg)
    if 'payload' in envelope and isinstance(envelope['payload'], str):
        candidates = [
            cfg.aes_secret_key, *extra_secrets, demo_overrides()['aes_secret_key'],
        ]
        seen = set()
        for secret in candidates:
            if not secret or secret in seen:
                continue
            seen.add(secret)
            try:
                text = decrypt(envelope['payload'], secret)
                payload = json.loads(text)
            except Exception:
                continue
            # Only once a key has worked: a wrong key's output is just noise.
            game_logging.raw_callback_payload(text)
            return payload, secret
        raise ProviderError('Failed to decrypt callback payload')
    # Fall back to treating the envelope itself as the decrypted body.
    return envelope, None


def build_ack(
    credit_amount: str, timestamp: str | None = None, secret: str | None = None
) -> dict:
    """Build the encrypted acknowledgement returned to the aggregator."""
    body = {
        'credit_amount': str(credit_amount),
        'timestamp': timestamp or time.strftime('%Y-%m-%d %H:%M:%S'),
    }
    game_logging.raw_callback_ack(json.dumps(body, separators=(',', ':')))
    return {'code': 0, 'msg': '', 'payload': encrypt_json(body, secret)}
