# Dollara Product API (Django)

White-label gaming backend for a **single product deployment**. The product owns
one MySQL database (its feature data). It does **not** connect to Super Admin's
master/control-plane database — its identity, branding, live theme and webhook
public keys are fetched from Super Admin over HTTP and cached.

> **Super Admin** (product onboarding, master DB management, branding, themes)
> lives in the separate [`super_admin/api`](../../super_admin/api) service.

## Stack

- **Django 5** + **Django REST Framework**
- **Strawberry GraphQL**
- **Django Channels** (WebSocket at `/ws`)
- **MySQL** (this product's own feature database)
- **PyTorch** fraud detection, welcome-call scripts, support chatbot (`core/ai/`)
- **JWT** authentication (product admins, users)
- **bcrypt** password hashing

## Architecture

```
  Super Admin API                       Dollara Product API
  (super_admin/api)                      (this service)
  ┌──────────────────────┐   HTTPS GET   ┌──────────────────────────┐
  │ Master MySQL DB       │ ◀──────────  │ services/control_plane.py │
  │ products, branding,   │  X-Product-  │  (fetch + cache config)   │
  │ themes, credentials   │  Token       │            │              │
  └──────────────────────┘  ──────────▶ │            ▼              │
        (never touched                   │      dollara feature DB   │
         directly by dollara)            │  (users, wallets, games,  │
                                         │   txns — the `default`     │
                                         │   connection, MYSQL_*)     │
                                         └──────────────────────────┘
```

- `services/control_plane.py` — fetches this product's config from Super Admin.
- `services/` — `tenant_resolver`, `branding`, `super_admin_keys` (all HTTP-backed).
- `tenants/` — runtime tenant context (`state.py`) + public branding view; no models.
- `middleware/` — `TenantResolverMiddleware` + `TenantRouter` (everything on `default`).
- `core/` — product features (auth, wallet, games, transactions, admin, AI).

### Tenant resolution

This instance serves a single product and identifies it by its own api_key
(`PRODUCT_CONFIG_TOKEN`): on each request the middleware pulls the product's
control-plane config from Super Admin (keyed by that api_key, cached) and exposes
the resolved product as `request.tenant`. There is no slug, host, or JWT tenant
selection — a request has a tenant iff a valid key is configured. All feature data
lives on the Django `default` connection (`MYSQL_*`).

### Branding & themes

Branding and live theme are managed in Super Admin and exposed via public
platform endpoints:

- `GET /api/v1/public/products/<slug>/branding`
- `GET /api/v1/public/products/<slug>/theme`

Product frontends (web/mobile) should prefer those endpoints. This API also
exposes `GET /api/v1/branding` as a tenant-resolved fallback.

## Setup

Requires **MySQL 8**. See root [README](../../README.md).

**Prerequisite:** apply `super_admin/api/database/master.sql` and run
`seed_master` from `super_admin/api`.

```bash
python -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
cp .env.example .env
```

### Run

```bash
python manage.py runserver 0.0.0.0:5000
```

For a fresh empty database, load `database/init.sql` (schema only) once, then
the starting rows in `database/seed/*.sql` in file-name order. For an existing
database, use the versioned migrations:

```bash
python manage.py migrate core --plan
python manage.py rehearse_migrations   # try pending migrations on a copy of the database first
python manage.py migrate core
```

The first migration validates the legacy column names and records the baseline.
The SQL dump contains table drops. Use the [database guide](../Readme.md#database)
for the existing-database upgrade and the workflow for future model changes.

### File-based audit logs

Audit, callback and login trails are JSON Lines files under `logs/`, not MySQL
tables: `admin_audit.log`, `affiliate_audit.log`, `agent_audit.log`,
`game_callbacks.log` and `login_history.log`. They rotate at 50 MB and retain
20 backups. To migrate an existing database, run:

```bash
python manage.py archive_database_logs --database all --drop
```

The command writes existing rows to `logs/archive/*.log`, flushes and fsyncs
the archive, then drops only the successfully archived legacy tables. The
production deployment runs this once automatically and preserves `logs/`
between releases.

## Endpoints

| Path | Description |
|------|-------------|
| `GET /health` | Health check (includes PyTorch version) |
| `GET /api/v1/branding` | White-label branding for the resolved tenant (fallback) |
| `POST /api/v1/auth/...` | Per-tenant auth (login, OTP, demo) |
| `GET/POST /api/v1/wallet...`, `/games...` | Per-tenant features |
| `POST /api/v1/games/launch` | Launch an aggregator game (see [docs/GAMES.md](docs/GAMES.md)) |
| `POST /api/v1/games/callback` | Aggregator bet/win settlement callback |
| `POST /api/v1/admin/...` | Per-tenant product-admin panel |
| `POST /graphql` | GraphQL (Strawberry) |
| `WS /ws` | Live ticker WebSocket |

The external game aggregator integration is documented in **[docs/GAMES.md](docs/GAMES.md)**.
Import a fresh tenant database with `mysql <tenant_db> < database/init.sql` (schema only), then
`cat database/seed/*.sql | mysql <tenant_db>` (32 providers, 8 categories, 549 games, the admin login).

## Default credentials (after the seed import)

- Admin: `admin@mw2026.com`, same password as production (the seed keeps its hash)
