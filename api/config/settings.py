import os
from pathlib import Path

from corsheaders.defaults import default_headers
from dotenv import load_dotenv

BASE_DIR = Path(__file__).resolve().parent.parent
load_dotenv(BASE_DIR / '.env')

SECRET_KEY = os.getenv('DJANGO_SECRET_KEY', os.getenv('JWT_SECRET', 'dev-secret-change-in-production'))
DEBUG = os.getenv('NODE_ENV', 'development') == 'development'
ALLOWED_HOSTS = os.getenv('ALLOWED_HOSTS', 'localhost,127.0.0.1').split(',')

INSTALLED_APPS = [
    'daphne',
    'django.contrib.staticfiles',
    'corsheaders',
    'rest_framework',
    'strawberry.django',
    'channels',
    'tenants',
    'core',
]

MIDDLEWARE = [
    'corsheaders.middleware.CorsMiddleware',
    'django.middleware.security.SecurityMiddleware',
    'django.middleware.common.CommonMiddleware',
    'core.graphql_rate_limit.GraphQLRateLimitMiddleware',
    # Resolve the tenant (and activate its DB) before auth/feature code runs.
    'middleware.tenant.TenantResolverMiddleware',
    'core.middleware.JWTAuthenticationMiddleware',
    # After auth: a demo token (or the console's demo section) switches the
    # request onto the separate demo database. See core/demo_middleware.py.
    'core.demo_middleware.DemoEnvironmentMiddleware',
]

ROOT_URLCONF = 'config.urls'
LOGIN_CAPTCHA_VERIFIER = os.getenv('LOGIN_CAPTCHA_VERIFIER', '')
GRAPHQL_REQUESTS_PER_MINUTE = int(os.getenv('GRAPHQL_REQUESTS_PER_MINUTE', '60'))
GRAPHQL_TRUSTED_PROXIES = {
    ip.strip() for ip in os.getenv('GRAPHQL_TRUSTED_PROXIES', '').split(',') if ip.strip()
}
WSGI_APPLICATION = 'config.wsgi.application'
ASGI_APPLICATION = 'config.asgi.application'

# --- Database ---
# `default` is this product's OWN feature database (MYSQL_*). dollara no longer
# connects to Super Admin's master/control-plane database — that data (product
# identity, branding, theme, webhook public keys) is fetched over HTTP from Super
# Admin and cached; see services/control_plane.py. This instance serves a single
# product, so there is no per-tenant DB switching: all feature models live here.
#
# Every date and time is stored in Indian Standard Time (UTC+05:30), not UTC.
# MySQL DATETIME columns carry no zone, so Django writes and reads them in the
# connection's TIME_ZONE below. The init_command puts the MySQL session in the
# same zone, so DEFAULT CURRENT_TIMESTAMP / ON UPDATE CURRENT_TIMESTAMP and
# NOW() also produce IST. A fixed offset is used there because named zones need
# MySQL's time zone tables loaded; India has no daylight saving, so it is exact.
# Existing UTC data must be converted before this IST configuration is deployed.
DB_TIME_ZONE = 'Asia/Kolkata'
DB_OPTIONS = {
    'charset': 'utf8mb4',
    'init_command': "SET time_zone = '+05:30'",
}
DATABASES = {
    'default': {
        'ENGINE': 'django.db.backends.mysql',
        'NAME': os.getenv('MYSQL_DATABASE', 'dollara'),
        'USER': os.getenv('MYSQL_USER', 'root'),
        'PASSWORD': os.getenv('MYSQL_PASSWORD', ''),
        'HOST': os.getenv('MYSQL_HOST', 'localhost'),
        'PORT': os.getenv('MYSQL_PORT', '3306'),
        'TIME_ZONE': DB_TIME_ZONE,
        'OPTIONS': dict(DB_OPTIONS),
    }
}

DATABASE_ROUTERS = ['middleware.db_router.TenantRouter']

# --- Demo database ---
# Demo players, and everything they do (wallets, bets, deposits, bonuses), live
# in a database of their own with the same schema — never in the live one, so
# no real player, report or balance can see them. Same server and login as the
# live database unless overridden; the name defaults to the live name + _demo.
# Catalog and settings are copied into it from live (core/demo_environment.py).
DEMO_ENVIRONMENT_ENABLED = os.getenv('DEMO_ENVIRONMENT', '1').strip().lower() not in (
    '0', 'false', 'no', 'off',
)
_live_db = DATABASES['default']
_demo_db = {
    **_live_db,
    'NAME': os.getenv('MYSQL_DEMO_DATABASE') or f"{_live_db['NAME']}_demo",
    'USER': os.getenv('MYSQL_DEMO_USER') or _live_db['USER'],
    'PASSWORD': os.getenv('MYSQL_DEMO_PASSWORD') or _live_db['PASSWORD'],
    'HOST': os.getenv('MYSQL_DEMO_HOST') or _live_db['HOST'],
    'PORT': os.getenv('MYSQL_DEMO_PORT') or _live_db['PORT'],
    'TIME_ZONE': DB_TIME_ZONE,
    'OPTIONS': dict(DB_OPTIONS),
}


def _server_key(db: dict) -> tuple:
    host = (db.get('HOST') or 'localhost').strip().lower()
    if host in ('', '127.0.0.1', '::1'):
        host = 'localhost'
    return host, str(db.get('PORT') or '3306')


# Pointing the demo connection at the live database would put demo play back
# among real records — and a demo reset would wipe real ones. Refuse it: the
# demo alias is then not registered at all, so nothing can be routed there,
# while the live site keeps working. core/demo_environment.py re-checks against
# the servers themselves before anything destructive.
DEMO_DATABASE_ERROR = ''
if _demo_db['NAME'] == _live_db['NAME'] and _server_key(_demo_db) == _server_key(_live_db):
    DEMO_DATABASE_ERROR = (
        'MYSQL_DEMO_DATABASE points at the live database. Give the demo '
        'environment its own database name.'
    )
if DEMO_ENVIRONMENT_ENABLED and not DEMO_DATABASE_ERROR:
    DATABASES['demo'] = _demo_db

# Rows created in the demo database start at this id (players, transactions,
# sessions, rounds…), so a demo id can never be mistaken for, or collide with,
# a live one. Catalog rows copied from live keep their live ids.
DEMO_ID_OFFSET = int(os.getenv('DEMO_ID_OFFSET', '900000000'))
# How old (seconds) the demo copy of the catalog and settings may get before
# the next new demo session refreshes it from live. 0 refreshes every time.
DEMO_CATALOG_MAX_AGE = int(os.getenv('DEMO_CATALOG_MAX_AGE', '300'))
# Create the demo database on first use when it does not exist yet. Needs a
# MySQL login allowed to CREATE DATABASE; otherwise run
# `python manage.py demo_db setup` once with one that is.
DEMO_AUTO_SETUP = os.getenv('DEMO_AUTO_SETUP', '1').strip().lower() not in (
    '0', 'false', 'no', 'off',
)

# --- Database backups (System > Backups, core/db_backups.py) ---
# Data-only snapshots of the live database, made on the schedule set in the
# console (cron runs `manage.py db_backup scheduled` every 15 minutes). They
# hold player data and password hashes: keep the folder private and outside
# anything the web server serves. Deployments leave it in place.
DB_BACKUP_DIR = Path(os.getenv('DB_BACKUP_DIR') or BASE_DIR / 'backups')

# --- Control plane (Super Admin) ---
# Where to fetch this product's control-plane config, and the api_key that both
# authenticates the pull AND identifies which product this instance is. Super
# Admin resolves the product from this key alone — no slug is exchanged, so the
# two sides only communicate when a valid key is configured here.
SUPER_ADMIN_URL = os.getenv('SUPER_ADMIN_URL', 'http://localhost:8000').rstrip('/')
PRODUCT_CONFIG_TOKEN = os.getenv('PRODUCT_CONFIG_TOKEN', '')
# How long (seconds) to cache a fetched config before re-checking Super Admin.
CONTROL_PLANE_CACHE_TTL = int(os.getenv('CONTROL_PLANE_CACHE_TTL', '60'))
CONTROL_PLANE_HTTP_TIMEOUT = int(os.getenv('CONTROL_PLANE_HTTP_TIMEOUT', '10'))

# In-process cache and channel layers (no Redis).
CACHES = {
    'default': {'BACKEND': 'django.core.cache.backends.locmem.LocMemCache'},
}
CHANNEL_LAYERS = {
    'default': {'BACKEND': 'channels.layers.InMemoryChannelLayer'},
}

LANGUAGE_CODE = 'en-us'
# IST everywhere: timezone.localtime()/localdate(), __date lookups and
# TruncDate all work in IST days, matching what is stored (DB_TIME_ZONE above).
# Keep the two equal — when they differ Django wraps date lookups in
# CONVERT_TZ(), which returns NULL unless MySQL's time zone tables are loaded.
TIME_ZONE = DB_TIME_ZONE
USE_I18N = True
USE_TZ = True
STATIC_URL = 'static/'
# Admin-uploaded images (game thumbnails, provider logos). Served locally —
# swap to S3/Cloudinary storage later by pointing DEFAULT_FILE_STORAGE at it,
# the upload view already goes through django.core.files.storage.default_storage.
MEDIA_URL = '/media/'
MEDIA_ROOT = BASE_DIR / 'media'
DEFAULT_AUTO_FIELD = 'django.db.models.BigAutoField'

# --------------------------------------------------------------------------- #
# Logging — game-play lifecycle to rotating files under logs/.
#
# The 'games' logger (see core/game_logging.py) writes a greppable, plain-text
# record of every launch, settlement (bet/win/loss/balance) and failure to
# logs/games.log; everything WARNING+ (interruptions, rejected callbacks,
# decrypt/internal errors) is mirrored to logs/games_error.log so problems are
# easy to find and diagnose. Its 'games.raw' child writes everything the
# aggregator sends — callback bodies verbatim plus their decrypted payloads,
# the ack returned for each callback, and launch responses — to
# logs/raw_games.log. Files rotate so they never grow unbounded.
# --------------------------------------------------------------------------- #
LOG_DIR = BASE_DIR / 'logs'
LOG_DIR.mkdir(exist_ok=True)

LOGGING = {
    'version': 1,
    'disable_existing_loggers': False,
    'formatters': {
        'game': {'format': '%(asctime)s %(levelname)s %(message)s'},
        # One JSON object per line; the timestamp already lives inside the object.
        'json_line': {'format': '%(message)s'},
    },
    'handlers': {
        'games_file': {
            'class': 'core.logging_handlers.WatchedRotatingFileHandler',
            'filename': str(LOG_DIR / 'games.log'),
            'maxBytes': 10 * 1024 * 1024,
            'backupCount': 10,
            'formatter': 'game',
            'level': 'INFO',
            'encoding': 'utf-8',
        },
        'games_error_file': {
            'class': 'core.logging_handlers.WatchedRotatingFileHandler',
            'filename': str(LOG_DIR / 'games_error.log'),
            'maxBytes': 5 * 1024 * 1024,
            'backupCount': 10,
            'formatter': 'game',
            'level': 'WARNING',
            'encoding': 'utf-8',
        },
        # Raw aggregator traffic. Every callback lands here twice (body and
        # decrypted payload), so it gets bigger files than games.log.
        'games_raw_file': {
            'class': 'core.logging_handlers.WatchedRotatingFileHandler',
            'filename': str(LOG_DIR / 'raw_games.log'),
            'maxBytes': 50 * 1024 * 1024,
            'backupCount': 10,
            'formatter': 'game',
            'level': 'INFO',
            'encoding': 'utf-8',
        },
        # Same traffic as raw_games.log, one JSON object per line, so a callback's
        # request, decrypted payload, ack and response can be read together.
        'games_raw_json_file': {
            'class': 'core.logging_handlers.WatchedRotatingFileHandler',
            'filename': str(LOG_DIR / 'raw_games.json'),
            'maxBytes': 50 * 1024 * 1024,
            'backupCount': 10,
            'formatter': 'json_line',
            'level': 'INFO',
            'encoding': 'utf-8',
        },
        # Affiliate program: attribution decisions, commission runs and signed
        # partner requests. Separate from games.log because these are money
        # decisions about third parties and get read during payout disputes.
        'affiliate_file': {
            'class': 'core.logging_handlers.WatchedRotatingFileHandler',
            'filename': str(LOG_DIR / 'affiliate.log'),
            'maxBytes': 10 * 1024 * 1024,
            'backupCount': 10,
            'formatter': 'game',
            'level': 'INFO',
            'encoding': 'utf-8',
        },
        # Every change Super Admin makes to this product's data over the signed
        # webhook: the record, and each field's value before and after.
        'super_admin_data_file': {
            'class': 'core.logging_handlers.WatchedRotatingFileHandler',
            'filename': str(LOG_DIR / 'super_admin_data.log'),
            'maxBytes': 10 * 1024 * 1024,
            'backupCount': 10,
            'formatter': 'game',
            'level': 'INFO',
            'encoding': 'utf-8',
        },
        # Demo database: setup, syncs, resets, and why a demo session could not
        # start (the MySQL error behind "the demo database is unreachable").
        'demo_file': {
            'class': 'core.logging_handlers.WatchedRotatingFileHandler',
            'filename': str(LOG_DIR / 'demo.log'),
            'maxBytes': 10 * 1024 * 1024,
            'backupCount': 5,
            'formatter': 'game',
            'level': 'INFO',
            'encoding': 'utf-8',
        },
        # Database backups: each backup, restore and retention deletion.
        'db_backups_file': {
            'class': 'core.logging_handlers.WatchedRotatingFileHandler',
            'filename': str(LOG_DIR / 'db_backups.log'),
            'maxBytes': 5 * 1024 * 1024,
            'backupCount': 5,
            'formatter': 'game',
            'level': 'INFO',
            'encoding': 'utf-8',
        },
    },
    'loggers': {
        'games': {
            'handlers': ['games_file', 'games_error_file'],
            'level': 'INFO',
            'propagate': False,
        },
        # Kept out of games.log: without propagate=False every raw payload
        # would be copied there too.
        'games.raw': {
            'handlers': ['games_raw_file'],
            'level': 'INFO',
            'propagate': False,
        },
        # Not a child that propagates: games.raw.json must not also land in
        # raw_games.log. propagate stays False for that reason.
        'games.raw.json': {
            'handlers': ['games_raw_json_file'],
            'level': 'INFO',
            'propagate': False,
        },
        'affiliate': {
            'handlers': ['affiliate_file'],
            'level': 'INFO',
            'propagate': False,
        },
        'super_admin_data': {
            'handlers': ['super_admin_data_file'],
            'level': 'INFO',
            'propagate': False,
        },
        # Propagates too, so errors still reach the process output (pm2 logs).
        'demo_environment': {
            'handlers': ['demo_file'],
            'level': 'INFO',
        },
        # Propagates too, so a failed backup also reaches the process output.
        'db_backups': {
            'handlers': ['db_backups_file'],
            'level': 'INFO',
        },
    },
}

# Structured audit/callback/login records live in rotating JSON-lines .log
# files, not feature database tables.  core.file_log_store writes and queries
# these files while preserving the response shapes used by the admin panels.
for _table, _filename in {
    'admin_audit_logs': 'admin_audit.log',
    'affiliate_audit_logs': 'affiliate_audit.log',
    'agent_audit_logs': 'agent_audit.log',
    'game_callback_logs': 'game_callbacks.log',
    'login_history': 'login_history.log',
}.items():
    _handler = f'structured_{_table}'
    LOGGING['handlers'][_handler] = {
        'class': 'core.logging_handlers.WatchedRotatingFileHandler',
        'filename': str(LOG_DIR / _filename),
        'maxBytes': 50 * 1024 * 1024,
        'backupCount': 20,
        'formatter': 'json_line',
        'level': 'INFO',
        'encoding': 'utf-8',
    }
    LOGGING['loggers'][f'structured.{_table}'] = {
        'handlers': [_handler],
        'level': 'INFO',
        'propagate': False,
    }

# Core migrations start at the shipped MySQL schema. Demo mirrors live via
# demo_db sync; tenants has no database models of its own.
MIGRATION_MODULES = {'tenants': None}
TEST_RUNNER = 'core.test_runner.MySQLTestRunner'

# TEMPORARY (development): allow every origin regardless of DEBUG so the
# frontend never hits a CORS preflight failure. django-cors-headers reflects
# the request Origin back (instead of "*") when credentials are enabled, so
# this stays compatible with CORS_ALLOW_CREDENTIALS.
# TODO: lock this down to an explicit allowlist before going to production.
CORS_ALLOW_ALL_ORIGINS = True
CORS_ALLOW_CREDENTIALS = True
# X-Data-Env: the admin console's demo section asks for the demo database with
# it (core/demo_middleware.py), and every demo response echoes it back so the
# console can confirm which database answered.
CORS_ALLOW_HEADERS = (*default_headers, 'x-data-env')
CORS_EXPOSE_HEADERS = ['x-data-env']

REST_FRAMEWORK = {
    'DEFAULT_RENDERER_CLASSES': ['rest_framework.renderers.JSONRenderer'],
    'UNAUTHENTICATED_USER': None,
}

# DOLLARA platform settings
JWT_SECRET = os.getenv('JWT_SECRET', 'dev-secret-change-in-production')
JWT_REFRESH_SECRET = os.getenv('JWT_REFRESH_SECRET', 'dev-refresh-secret')
JWT_EXPIRY_DAYS = 7
WELCOME_BONUS = float(os.getenv('WELCOME_BONUS', '100'))
DEMO_SESSION_MINUTES = 30
API_PORT = int(os.getenv('PORT', '5000'))

# --- Game aggregator / provider integration ---
# All values come from the environment so credentials, keys, and URLs are never
# committed to source. See services/game_provider.py for how they are consumed.

def _normalize_launch_path(path: str) -> str:
    """Bare ``/`` or empty GAME_LAUNCH_PATH must not hit the aggregator root."""
    raw = (path or '/game/v1').strip()
    if raw in ('', '/'):
        return '/game/v1'
    return raw if raw.startswith('/') else f'/{raw}'


_api_public_url = os.getenv('API_URL', '').rstrip('/')
_callback_env = os.getenv('GAME_CALLBACK_BASE_URL', '').strip().rstrip('/')
# Prefer explicit GAME_CALLBACK_BASE_URL; else HTTPS API_URL (production); else localhost.
if _callback_env:
    _game_callback_base = _callback_env
elif _api_public_url.startswith('https://'):
    _game_callback_base = _api_public_url
else:
    _game_callback_base = 'http://localhost:5000'

GAME_PROVIDER = {
    'AGENCY_UID': os.getenv('GAME_AGENCY_UID', ''),
    'AES_SECRET_KEY': os.getenv('GAME_AES_SECRET_KEY', ''),
    'PLAYER_PREFIX': os.getenv('GAME_PLAYER_PREFIX', ''),
    'SERVER_URL': os.getenv('GAME_SERVER_URL', '').rstrip('/'),
    'CALLBACK_BASE_URL': _game_callback_base,
    # Path appended to CALLBACK_BASE_URL to build the callback_url sent to the
    # aggregator. Defaults to our Django games_callback route. For Winco-parity
    # testing against a shared agency account it can be set to '/game/' (the
    # legacy registered path) and reverse-proxied/aliased to games_callback.
    'CALLBACK_PATH': os.getenv('GAME_CALLBACK_PATH', '/api/v1/games/callback'),
    'HOME_URL': os.getenv('GAME_HOME_URL', 'http://localhost:3000'),
    'CURRENCY_CODE': os.getenv('GAME_CURRENCY_CODE', 'INR'),
    'DEFAULT_LANGUAGE': os.getenv('GAME_DEFAULT_LANGUAGE', 'en'),
    'HTTP_TIMEOUT': int(os.getenv('GAME_HTTP_TIMEOUT', '15')),
}
# Demo players (UserSetting.is_demo) play on this separate agency account, so
# their virtual-balance rounds never reach the real one. It replaces only these
# four values; callback/home URL, launch path, currency and timeout are shared
# with GAME_PROVIDER above. A blank value is never filled in from the real
# account: an unconfigured demo account fails the launch instead.
GAME_DEMO_PROVIDER = {
    'AGENCY_UID': os.getenv('GAME_DEMO_AGENCY_UID', ''),
    'AES_SECRET_KEY': os.getenv('GAME_DEMO_AES_SECRET_KEY', ''),
    'PLAYER_PREFIX': os.getenv('GAME_DEMO_PLAYER_PREFIX', ''),
    'SERVER_URL': os.getenv('GAME_DEMO_SERVER_URL', '').rstrip('/'),
}
# Minimum main-wallet balance required to launch a game (currency units, string
# so the service layer can build a Decimal without float rounding).
GAME_MIN_LAUNCH_BALANCE = os.getenv('GAME_MIN_LAUNCH_BALANCE', '100')
# TaDa's fishing products reject INR at game authentication even though the
# surrounding aggregator account is INR. Keep the wire currency provider-
# specific; amounts remain in the platform's single-wallet units.
TADA_FISHING_CURRENCY_CODE = os.getenv('TADA_FISHING_CURRENCY_CODE', 'USD')
# Set to 1 to skip the real aggregator and serve a local mock game frame.
GAME_MOCK_LAUNCH = os.getenv('GAME_MOCK_LAUNCH', '').lower() in ('1', 'true', 'yes')
# Launch endpoint path on the aggregator (default matches legacy /game/v1).
GAME_LAUNCH_PATH = _normalize_launch_path(os.getenv('GAME_LAUNCH_PATH', '/game/v1'))
# Minimum win that qualifies for the public "recent big wins" feed. Kept low so
# the feed reflects real settled play on a young catalog — at 1000 the panel sat
# empty because no round had yet won that much. Raise it via env once volume
# justifies a higher bar.
GAME_BIG_WIN_THRESHOLD = os.getenv('GAME_BIG_WIN_THRESHOLD', '1')
# How long a stake may sit unresolved before the sweep force-settles it, so a
# provider that never reports a result cannot pin a bet on "Pending" forever.
GAME_PENDING_STAKE_MAX_HOURS = os.getenv('GAME_PENDING_STAKE_MAX_HOURS', '72')

# Public base URLs of this deployment's own surfaces. The affiliate program
# needs both: it builds tracking links against the API (which owns /r/<code>)
# and redirects the resulting click to the player site.
API_URL = os.getenv('API_URL', '').rstrip('/') or f'http://localhost:{API_PORT}'
WEB_URL = os.getenv('WEB_URL', '').rstrip('/') or 'http://localhost:3000'
# The partner portal. Needed server-side because sub-affiliate invite links are
# built by the API and point at that portal's apply form.
AFFILIATE_URL = os.getenv('AFFILIATE_URL', '').rstrip('/') or 'http://localhost:3003'
