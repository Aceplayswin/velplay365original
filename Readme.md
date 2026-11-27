# Deira365

A white-label online gaming platform — one product deployment made of three
independently-run apps: a Django backend, a player-facing Next.js PWA, and a
Next.js admin console.

The backend does **not** own product identity. It fetches its name, branding,
live theme and webhook keys from a separate **Super Admin** control plane over
HTTPS and caches them, while keeping all feature data (players, wallets, games,
transactions) in its own MySQL database.

---

## Table of contents

- [Repository layout](#repository-layout)
- [Architecture](#architecture)
- [Tech stack](#tech-stack)
- [Quick start](#quick-start)
- [Configuration](#configuration)
- [Database](#database)
- [API reference](#api-reference)
- [Game aggregator integration](#game-aggregator-integration)
- [White-label branding & themes](#white-label-branding--themes)
- [Admin console](#admin-console)
- [Demo environment](#demo-environment)
- [Operations](#operations)
- [Known issues](#known-issues)

---

## Repository layout

| Path | What it is | Dev port |
|------|------------|----------|
| [api/](api/) | Django 5 backend — REST + GraphQL + WebSocket | `5000` |
| [web/](web/) | Player-facing Next.js 14 app (installable PWA) | `3000` |
| [admin/](admin/) | Product-admin console (Next.js 14) | `3002` |
| [affiliate-manager/](affiliate-manager/) | Panel for managers who look after their assigned affiliates (Next.js 14) | `3005` |

```
Deira365/
├── api/
│   ├── config/            Django project (settings, urls, asgi, wsgi)
│   ├── core/              All product features
│   │   ├── models.py           users, wallets, transactions, games, bonuses…
│   │   ├── views.py            HTTP controllers (parse → auth → service → status)
│   │   ├── services.py         auth, wallet, settings business logic
│   │   ├── game_services.py    launch + callback settlement
│   │   ├── bonus_services.py   promotions, wagering, referrals
│   │   ├── admin_services.py   admin console business logic
│   │   ├── repositories.py     all ORM access + row locking
│   │   ├── graphql_schema.py   Strawberry schema
│   │   ├── consumers.py        live-ticker WebSocket
│   │   ├── webhook_views.py    signed Super Admin data channel
│   │   └── ai/services.py      PyTorch fraud scoring, welcome calls, chatbot
│   ├── services/          Outbound integrations (control plane, aggregator, crypto)
│   ├── middleware/        Tenant resolution + DB router
│   ├── tenants/           Runtime tenant context + public branding/theme views
│   ├── database/          init.sql (schema + seed)
│   └── docs/GAMES.md      Aggregator integration deep-dive
├── web/src/
│   ├── app/               Next App Router routes (thin theme dispatchers)
│   ├── themes/            Complete per-theme UIs (shell + every page)
│   ├── hooks/             Data hooks (branding, catalog, auth, gameplay…)
│   ├── services/          api.js, graphql.js, tenant.js
│   └── store/             Zustand stores (auth, theme)
└── admin/src/
    ├── app/               One page per console section
    ├── components/admin/  AdminShell + shared UI kit
    └── services/          adminApi.js
```

---

## Architecture

### Control plane vs. product data

```
  Super Admin service                        Deira365 API (this repo)
  ┌────────────────────────┐   HTTPS GET    ┌───────────────────────────────┐
  │ Master MySQL           │ ◀───────────── │ services/control_plane.py     │
  │  • products            │  X-Product-    │  fetch + cache config         │
  │  • branding per theme  │  Token: pk_…   │  (fresh TTL + last-known-good)│
  │  • active theme        │ ─────────────▶ │              │                │
  │  • webhook public keys │                │              ▼                │
  └────────────────────────┘                │   Product feature MySQL DB    │
       never connected to directly          │   users, wallets, games,      │
                                            │   rounds, transactions        │
                                            └───────────────────────────────┘
```

**Tenant resolution.** This instance serves exactly one product and identifies
itself purely by its own api_key (`PRODUCT_CONFIG_TOKEN`, a `pk_…` string issued
by Super Admin). There is no slug, host header, or JWT-based tenant selection —
[middleware/tenant.py](api/middleware/tenant.py) pulls the cached control-plane
config on each request and exposes the resolved product as `request.tenant`.
Resolution failures degrade to `request.tenant = None` rather than 500, so
`/` and `/health` answer even when Super Admin is unreachable.

**Resilience.** [control_plane.py](api/services/control_plane.py#L129-L161)
keeps three cache slots: a short-TTL `fresh` copy (default 60s), a 24-hour
*last-known-good* copy served during outages, and a 10-second `cooldown` that
throttles retries so a down Super Admin isn't hammered on every request.

### Request pipeline (api)

```
CorsMiddleware → SecurityMiddleware → CommonMiddleware
  → TenantResolverMiddleware   (resolve product, activate context)
  → JWTAuthenticationMiddleware (attach request.auth; views enforce roles)
  → view → service → repository → MySQL
```

JWT auth is *attached* by middleware but *enforced* per-view with the
`@require_auth([...])` decorator ([core/middleware.py](api/core/middleware.py#L33-L48)).
Two roles exist: `user` (players) and `admin` (console staff, with a `super_admin`
tier for staff-management writes).

### Layering (api)

Business logic is deliberately isolated from controllers:

| Layer | Files | Responsibility |
|-------|-------|----------------|
| Controllers | `core/views.py` | HTTP only — parse, auth, map errors → status |
| Validation | `core/game_schemas.py` | Normalize/validate request + callback bodies |
| Services | `core/*_services.py` | All business rules |
| Repositories | `core/repositories.py` | Every ORM call + `SELECT … FOR UPDATE` locking |
| Integrations | `services/*.py` | Control plane, aggregator wire format, crypto |

---

## Tech stack

**Backend** — Django 5.1 · Django REST Framework · Strawberry GraphQL ·
Django Channels + Daphne (ASGI) · MySQL 8 (`mysqlclient`) · PyJWT · bcrypt ·
PyTorch (fraud/AI, currently commented out of `requirements.txt`) · gunicorn.

**Frontends** — Next.js 14.2 (App Router, JS not TS) · React 18 · Tailwind CSS 3 ·
lucide-react · SweetAlert2 · Zustand (web only) · graphql-request (web only).

Notably absent by design: no Redis (in-process `LocMemCache` and
`InMemoryChannelLayer`), and no Django migrations for `core`/`tenants` —
`MIGRATION_MODULES` disables them because schema is applied via raw SQL.

---

## Quick start

### Prerequisites

- Python 3.13 (a `venv/` already exists under `api/`)
- Node.js 18+
- MySQL 8
- A running Super Admin service and this product's `pk_…` api_key

### 1. API

```bash
cd api
python -m venv venv && source venv/bin/activate
pip install -r requirements.txt
cp .env.example .env          # then fill in the values below
mysql -u root -p <your_db> < database/init.sql
python manage.py runserver 0.0.0.0:5000
```

Verify: `curl http://localhost:5000/health` — or open `http://localhost:5000/`
in a browser for the [interactive status page](api/core/views.py#L61).

### 2. Web app

```bash
cd web
npm install
cp .env.example .env
npm run dev                   # http://localhost:3000
```

### 3. Admin console

```bash
cd admin
npm install
cp .env.example .env
npm run dev                   # http://localhost:3002
```

Default admin login after `init.sql`: **`superadmin` / `Admin@123`** — change it
immediately.

---

## Configuration

Every service (`api`, `web`, `admin`, `affiliate`, `agent`,
`affiliate-manager`) has a gitignored `.env` for local development and a
gitignored `.env.production` with the production values. `.env.example` is the
committed template. Nothing is hardcoded — credentials, keys, and URLs all come
from the environment.

- **Next.js apps:** `npm run build` reads `.env.production` over `.env`. CI
  deploys write `.env.production.local` from the domain variables, and that file
  takes precedence.
- **API:** Django always reads `api/.env`. `api/.env.production` is the content
  of the `API_ENV` GitHub secret, which the deploy writes to `api/.env` on the
  server.

### `api/.env`

**Core**

| Variable | Notes |
|----------|-------|
| `NODE_ENV` | `development` turns Django `DEBUG` on — anything else turns it off |
| `PORT` | Default `5000` |
| `API_URL` | Public base URL of this API; an HTTPS value is used as the game-callback base when `GAME_CALLBACK_BASE_URL` is unset |
| `DJANGO_SECRET_KEY` | Falls back to `JWT_SECRET`, then a dev default |
| `JWT_SECRET` / `JWT_REFRESH_SECRET` | Token signing; 7-day expiry |
| `ALLOWED_HOSTS` | Comma-separated |

**Control plane**

| Variable | Notes |
|----------|-------|
| `SUPER_ADMIN_URL` | Base URL of the Super Admin service |
| `PRODUCT_CONFIG_TOKEN` | This product's api_key (`pk_…`) — the *only* thing identifying this instance |
| `CONTROL_PLANE_CACHE_TTL` | Seconds before re-checking config (default `60`) |
| `CONTROL_PLANE_HTTP_TIMEOUT` | Default `10` |

**Database** — `MYSQL_HOST`, `MYSQL_PORT`, `MYSQL_USER`, `MYSQL_PASSWORD`,
`MYSQL_DATABASE`. This is Django's `default` connection and holds every feature
model; `utf8mb4` is forced.

**Game aggregator** — see [the table below](#configuration-1).

**Optional integrations** — `AWS_*` (S3 assets), `TWILIO_*`, `WHATSAPP_API_TOKEN`,
`MSG91_API_KEY`, `WELCOME_BONUS` (default `100`).

### `web/.env`

| Variable | Purpose |
|----------|---------|
| `NEXT_PUBLIC_API_URL` | Product API base (default `http://localhost:5000`) |
| `NEXT_PUBLIC_GRAPHQL_URL` | GraphQL endpoint |
| `NEXT_PUBLIC_WS_URL` | Live-ticker WebSocket (`ws://…/ws`) |

### `admin/.env`

| Variable | Purpose |
|----------|---------|
| `NEXT_PUBLIC_API_URL` | Product API base |
| `NEXT_PUBLIC_WEB_URL` | Player app URL, used only for outbound "View site" links |

---

## Database

Schema **is not** managed by Django migrations. Apply it as SQL:

```bash
mysql -u <user> -p <database> < api/database/init.sql
```

[init.sql](api/database/init.sql) creates 47 feature tables and seeds:

- 9 game providers (Arcade, Esports, Instant Games, Live Casino, Poker, Slots,
  Sportsbook, India Lotto, Odin Cockfighting)
- 285 games with thumbnails, categories and aggregator UIDs
- Platform settings, a welcome bonus, and the default `superadmin` account

Re-running [init.sql](api/database/init.sql) on an existing tenant database is
idempotent: `CREATE TABLE IF NOT EXISTS` leaves live tables alone, and the
upgrade block at the end of the file adds any missing columns and aligns enums.
That block also carries the retirements (player email/DOB/KYC, blocked cards,
the admin support module) and the data fix-ups, so a database created by any
earlier version of this file upgrades to the current schema in one import.
There is no separate migrations directory.

### Key models

| Table | Purpose |
|-------|---------|
| `users`, `user_settings` | Accounts, KYC, preferences, referral chain |
| `wallets` | `main_balance`, `bonus_balance`, plus `wagering_balance` — the outstanding wagering requirement that must be cleared before withdrawal |
| `transactions`, `withdrawal_stages` | Money ledger and withdrawal approval flow |
| `game_providers`, `games` | Catalog; `game_uid` maps to the aggregator, `is_active` is a per-game launch toggle |
| `game_sessions` | One per launch; accumulates `total_bet` / `total_win` / `profit_loss` / `pending_rounds` |
| `game_rounds` | One settled bet/win event — **`serial_number` is UNIQUE**, the DB-level idempotency key |
| `api/logs/game_callbacks.log` | Raw + decrypted audit of every inbound callback (JSON lines; not stored in MySQL) |
| `bonuses`, `user_bonuses`, `bonus_providers` | Promotions, deposit-ordinal gates, wagering multipliers |
| `banners`, `faqs`, `platform_settings` | Admin-managed site content |

---

## API reference

### Public / infrastructure

| Method | Path | Description |
|--------|------|-------------|
| GET | `/` | Interactive HTML status page (dependency-free, also answers Super Admin's reachability probe) |
| GET | `/health` | Machine-readable health check |
| GET | `/api/v1/branding` | White-label branding for this product (keyless) |
| GET | `/api/v1/theme` | Live theme key selected in Super Admin |
| POST | `/graphql` | Strawberry GraphQL |
| WS | `/ws` | Live ticker (pushes every 5s from cache) |
| GET | `/media/<path>` | Admin-uploaded images (served by Django in all environments) |
| GET, POST | `/api/v1/webhooks/super-admin/data/<resource>` | Signed Super Admin data console: `summary`, or any table's rows (GET) / a new row (POST) |
| GET, PATCH, DELETE | `/api/v1/webhooks/super-admin/data/<dataset>/<id>` | One record: read in full, change fields, delete |
| POST | `/api/v1/webhooks/super-admin/data/<dataset>/<id>/actions/<action>` | Record actions (adjust balance, approve withdrawal, …) via the product's own services; see [core/super_admin_data.py](api/core/super_admin_data.py) |

### Player endpoints — `/api/v1/…`

**Auth** — `POST auth/register`, `auth/login`, `auth/demo` (30-minute guest
session), `auth/change-password`.

**Wallet** — `GET wallet`, `GET wallet/breakdown`, `POST wallet/deposit`,
`POST wallet/withdraw`, `GET wallet/transactions`.

**Bonuses** — `GET promotions`, `GET bonuses/mine`, `POST bonuses/claim`,
`GET referral`.

**Games** — `GET games`, `games/trending`, `games/big-wins`; `POST games/launch`,
`games/bet`; `GET games/history`, `games/history/<session_uid>/rounds`,
`games/pnl`.

**Content** — `GET banners`, `GET faqs`, `GET settings`, `GET geo/detect`,
`GET app/download` + `app/apk` (APK distribution).

**AI** — `POST ai/fraud-score`, `ai/trigger-welcome-call`, `ai/chat`.

### Admin endpoints — `/api/v1/admin/…`

`auth/login` · `dashboard` + `dashboard/charts` + `activity` · `users` (list,
create, detail, status, wallet adjust) · `transactions` + lookup by reference ·
`deposits/pending` + confirm/reject · `withdrawals/pending` + approve/reject ·
`games` CRUD + `status` toggle + `statistics` / `pnl-series` / `top` / `rounds` ·
`providers` CRUD · `bets` · `bonuses` CRUD + stats/issued/grant/revoke/duplicate ·
`banners` · `faqs` · `settings` · `staff` (super-admin only for writes) ·
`bet-history` + per-session rounds + manual round result + `settle-stale` ·
`reports` + CSV export ·
`app-download` · `upload` (image).

### GraphQL

Queries: `me`, `wallet`, `games(category, limit)`, `trendingGames`,
`adminDashboard`, `liveTickers`. Auth comes from the same `Authorization: Bearer`
header as REST.

---

## Game aggregator integration

Games run in an iframe served by an external aggregator; bets and wins settle
back into the player wallet via an encrypted, idempotent callback. Full detail
lives in **[api/docs/GAMES.md](api/docs/GAMES.md)**.

```
Web → POST /api/v1/games/launch (JWT) → game_services.launch_game()
                                              ↓ AES-256-ECB payload
                                        Aggregator  ──► returns game_url
Web renders iframe(game_url)
Aggregator → POST /api/v1/games/callback (AES payload, no JWT) → process_callback()
```

### Configuration

| Variable | Purpose |
|----------|---------|
| `GAME_AGENCY_UID` | Agency identifier with the aggregator |
| `GAME_AES_SECRET_KEY` | AES-256-ECB key (encrypt launch / decrypt callbacks) |
| `GAME_PLAYER_PREFIX` | Prefix + user id builds `member_account` |
| `GAME_SERVER_URL` | Aggregator HTTPS base URL |
| `GAME_LAUNCH_PATH` | Default `/game/v1`; a bare `/` falls back to that |
| `GAME_CALLBACK_BASE_URL` / `GAME_CALLBACK_PATH` | Public URL the aggregator posts settlements to |
| `GAME_HOME_URL` | "Back to lobby" target passed to the game |
| `GAME_MOCK_LAUNCH` | `1` serves a local mock frame; auto-enabled in `DEBUG` when `GAME_SERVER_URL` is missing |
| `GAME_CURRENCY_CODE` / `GAME_DEFAULT_LANGUAGE` | Launch defaults (`INR` / `en`) |
| `GAME_MIN_LAUNCH_BALANCE` | Minimum main balance to launch (default `100`) |
| `GAME_HTTP_TIMEOUT` | Outbound timeout, seconds (default `15`) |
| `GAME_BIG_WIN_THRESHOLD` | Minimum win for the public big-wins feed |
| `GAME_PENDING_STAKE_MAX_HOURS` | How long a stake may sit unresolved before force-settlement (default `72`) |
| `GAME_DEMO_AGENCY_UID` / `GAME_DEMO_AES_SECRET_KEY` / `GAME_DEMO_PLAYER_PREFIX` / `GAME_DEMO_SERVER_URL` | Separate agency account for demo players. All four are required for demo launches, with no fallback to the real account. Demo-agency callbacks may only settle demo wallets |

A legacy `POST /game/` route is aliased to the same callback handler for
Winco/Huidu shared-agency accounts.

### Settlement guarantees

Idempotency is enforced at **three** levels so a retried delivery can never
double-settle: a fast `serial_number` pre-check, the UNIQUE DB constraint (the
round row is inserted *before* any money moves, so a racing duplicate raises
`IntegrityError` first), and explicit race-loss handling. Settlement runs under
`SELECT … FOR UPDATE` on the wallet row inside a transaction, and every callback —
settled, duplicate, heartbeat, error or rejected — is written to
`api/logs/game_callbacks.log`.

Delayed-settlement providers (sports, lottery) mark rounds `PENDING` rather than
showing a premature loss; `settle_stale_rounds` sweeps ones the vendor never
resolved. A sportsbook's bet-slip result (`exchange_payout`) settles its stakes
won/lost/void from the provider's own selection statuses — never from the
amounts, since a losing slip settles with bet and win both 0.

---

## White-label branding & themes

Branding (name, logo, colors, support links) and the active theme key are
authored in Super Admin, delivered over the control plane, and exposed keylessly
at `/api/v1/branding` and `/api/v1/theme`.

**Two-state design.** If Super Admin is reachable, colors come from the delivered
config with any unset token filled from the theme's built-in defaults. If it
isn't (cold cache or outage), each theme still renders on a complete built-in
palette — see [services/theme_palettes.py](api/services/theme_palettes.py).

**Frontend themes.** A theme is a *complete UI*: its own shell (header, footer,
layout) and its own version of every page. Route files under `web/src/app/` are
thin dispatchers:

```jsx
export default function WalletRoute() {
  return <ThemePage routeKey="wallet" />;
}
```

`ThemePage` resolves the active theme's page via
[themes/registry.js](web/src/themes/registry.js), falling back to the default
theme's page when a theme doesn't provide one. Only *rendering* differs between
themes — data fetching, auth and API access live above the theme layer in
`services/`, `hooks/` and `store/`, shared by all.

Palette defaults are duplicated in three places that must stay in sync:
`api/services/theme_palettes.py`, `web/src/themes/palettes.js`, and the Super
Admin equivalent.

**PWA.** The web app is installable. [manifest.js](web/src/app/manifest.js)
fetches branding server-side (revalidated every 5 minutes) so a branding change
in Super Admin reaches installed apps without a rebuild; bundled icons under
`web/public/` are always appended as a guaranteed-valid fallback. A service
worker and offline page ship in `web/public/`.

---

## Admin console

A separate Next.js app on port 3002, authenticating against `/api/v1/admin/*`
with an `admin_token` stored in its own origin — it never shares a session with
the player app. Sections:

| Group | Pages |
|-------|-------|
| Overview | Dashboard |
| Demo | Demo Environment (opens the Demo section, below) |
| Players | Users, Bet History, Bets |
| Finance | Transactions, Deposits, Withdrawals, Bonuses |
| Content | Banners, FAQs, App Download |
| Catalog | Games, Providers |
| System | Reports, Settings, Manage Admin |

---

## Demo environment

Demo play has a **database of its own**. A demo player — and every wallet,
transaction, game session, round, bonus and log row they produce — is stored in
a separate MySQL database with the same schema (default name
`<MYSQL_DATABASE>_demo`). The live database never contains demo data, so live
reports, dashboards, exports, balances and bonus budgets cannot include it.

**How a request picks a database** ([core/demo_middleware.py](api/core/demo_middleware.py)):

| Request | Database |
|---------|----------|
| `POST /api/v1/auth/demo` (Play Demo) | demo |
| Any request with a demo player's token (`type: demo`) | demo |
| Admin console page under `/demo/*` (sends `X-Data-Env: demo`) | demo |
| Aggregator callback from the demo agency (`GAME_DEMO_*`) | demo |
| Everything else | live |

A player can't choose the database: the token decides. A live token is never
resolved against demo data, and a demo token never against live data. Demo
player ids start at `DEMO_ID_OFFSET` (900,000,000), so the two never overlap.
Demo launches always use the demo agency, and its callbacks settle only in demo.

**What is in the demo database** ([core/demo_environment.py](api/core/demo_environment.py)):

- *Player data* — demo-only, never copied anywhere.
- *Catalog and settings* (`MIRROR_TABLES`: games, providers, categories,
  bonus campaigns, banners, FAQs, payment methods, sports, platform settings) —
  copied from live, so demo players see the real site. The copy refreshes when
  a new demo session starts and it is older than `DEMO_CATALOG_MAX_AGE`
  (5 min), and on demand. Provider AES keys are not copied.
- The schema is cloned from live with `SHOW CREATE TABLE` and kept in step
  (added, changed and dropped columns; new indexes) on every sync.
- `demo_meta` marks the database as demo. Reset and clean-up refuse to run
  without that marker, or if the demo connection resolves to the live database.

**Admin console — Demo section** (`/demo`). It's switched on from the sidebar
or the *Live / Demo* toggle in the top bar, shown in amber, with a banner on
every page.

- Demo Home: database status, catalog sync, demo totals, newest demo players,
  and the clean-up and reset controls.
- Dashboard, Users, Players Online, Bet History, Transactions, Deposits,
  Withdrawals, Bonuses and Reports: the live pages, answered from the demo
  database.
- Staff can do everything to demo players there: create accounts, adjust
  wallets, approve deposits and withdrawals, grant and revoke bonuses, set
  round results.
- Catalog, content and settings stay read-only in demo (`DEMO_READ_ONLY`);
  they're edited in the live console.
- Demo accounts created there sign in on the normal login form. The live
  database is checked first, and a demo account can't use a live player's phone.
- Access needs the role grant *Demo environment → view*. Sync, clean-up and
  reset need *manage*.

**Setup.** The first demo session creates the database automatically
(`DEMO_AUTO_SETUP=1`) if the MySQL login may `CREATE DATABASE`. Otherwise run
`python manage.py demo_db setup` once. All `MYSQL_DEMO_*` settings default to
the live connection; see `api/.env.example`.

---

## Operations

### Management commands

```bash
# Force-settle stakes the provider never reported a result for (run hourly).
# Sweeps the live and the demo database; --env live|demo picks one.
python manage.py settle_stale_rounds [--hours 24] [--dry-run] [--env all]

# Demo database (see "Demo environment").
python manage.py demo_db status
python manage.py demo_db setup                # create, clone schema, copy catalog
python manage.py demo_db sync                 # catch up with live (safe on cron)
python manage.py demo_db cleanup --hours 24   # delete guest sessions ended 24h+ ago
python manage.py demo_db reset --yes          # delete ALL demo players and their play
python manage.py demo_db purge-live [--yes]   # old guest demo accounts left on live

# One-off repair for accounts left half-created by a pre-transaction sign-up bug.
python manage.py repair_incomplete_signups [--dry-run]
```

### Logging

The `games` logger writes a greppable record of every launch, settlement and
failure to rotating files (`api/logs/`):

- `games.log` — INFO and above, 10 MB × 10 files
- `games_error.log` — WARNING and above (interruptions, rejected callbacks,
  decrypt errors), 5 MB × 10 files
- `raw_games.log` — everything the aggregator sends, verbatim: each callback
  body as received (before parsing) plus its decrypted payload, and every
  launch response, 50 MB × 10 files
- `admin_audit.log`, `affiliate_audit.log`, `agent_audit.log` — structured
  append-only audit trails used by the admin views
- `game_callbacks.log` — structured callback results used by replay and reports
- `login_history.log` — structured login history used by online-player and
  duplicate-IP views

The five structured files are JSON Lines, rotate at 50 MB with 20 backups, and
replace the former MySQL log tables. During deployment,
`python manage.py archive_database_logs --database all --drop` exports legacy
rows to `api/logs/archive/*.log`, flushes them to disk, and only then drops the
database tables. The deployment preserves the entire `api/logs/` directory.

### Production

The GitHub Actions workflow at `.github/workflows/deploy.yml` builds and checks
the Django API and all five Next.js applications, then deploys them behind
Nginx with PM2. The production host mapping is:

| Host | Service | Local port |
|------|---------|------------|
| `mahakalworld.online` | Player web | `3000` |
| `api.mahakalworld.online` | Django/Daphne API | `5000` |
| `admin.mahakalworld.online` | Admin console | `3002` |
| `affiliate.mahakalworld.online` | Affiliate portal | `3003` |
| `agent.mahakalworld.online` | Agent portal | `3004` |
| `manager.affiliate.mahakalworld.online` | Affiliate-manager panel | `3005` |

Configure the GitHub secrets `EC2_HOST`, `EC2_USER`, `EC2_SSH_KEY`, and the
recommended `API_ENV`. The workflow provisions Node, Python, MySQL, Nginx,
certbot and PM2; imports `api/database/init.sql` only when the live database is
empty; applies the idempotent schema commands on every release; and preserves
`api/.env`, the virtual environment, media and logs.

Secrets (`.env`, `.env.production`, `*.pem`) remain gitignored. The private key
is used only for SSH/GitHub Actions and is never packaged into a release.

---

## Known issues

These are real, currently-open problems in the tree:

1. **The web app does not build.**
   [registry.js](web/src/themes/registry.js#L37-L87) imports `theme2` through
   `theme5` (shells and ~11 pages each), but only `web/src/themes/theme1/`
   exists on disk or in git. Every one of those ~50 imports resolves to nothing.
   Either restore the missing theme directories or trim the registry to
   `theme1`. Note that the backend palette defaults *do* define theme2–theme5, so
   the intent is clearly that they should exist.

2. **CORS is wide open.** `CORS_ALLOW_ALL_ORIGINS = True` with
   `CORS_ALLOW_CREDENTIALS = True` in
   [settings.py](api/config/settings.py#L140-L146), carrying its own
   `TODO: lock this down to an explicit allowlist before going to production`.

3. **Control-plane TLS verification is disabled.**
   [control_plane.py](api/services/control_plane.py#L65-L67) builds its SSL
   context with `check_hostname = False` and `verify_mode = CERT_NONE`, so the
   config pull — which carries the product api_key in a header — is open to
   interception on any non-local network.

4. **`admin/.env` points `NEXT_PUBLIC_WEB_URL` at `http://localhost:3002`**,
   which is the admin console's own port. The player app runs on `3000`, so
   "View site" links currently loop back to the console.

5. **Documented counts are stale.** `api/README.md` and `api/docs/GAMES.md` both
   say "263 games" and "7 providers"; `init.sql` now seeds 285 games and 9
   providers.

6. **PyTorch is commented out of `requirements.txt`** while `core/ai/services.py`
   imports `torch` unconditionally at module load, and `/health` reports the
   PyTorch version. A fresh install per the documented steps will fail to import
   the AI module.

7. **`api/README.md` links to `../../super_admin/api` and `../../README.md`**,
   paths that don't exist in this repository — the backend was extracted from a
   larger monorepo.
