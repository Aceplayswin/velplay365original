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

Schema lives in `database/init.sql` (no Django migrations). After pulling a
build that adds columns, run the idempotent repair before restarting, or the
affected screens return a schema error:

```bash
python manage.py ensure_payment_method_columns   # Cashier → Payment Methods columns
python manage.py ensure_bonus_claim_columns      # Bonus claim conditions (min balance / wagering / deposits)
python manage.py ensure_bonus_affiliate_rule     # Bonus affiliate include/exclude rule
python manage.py ensure_affiliate_qualification_columns  # Affiliate min deposit / redeposits / window
```

Fresh installs get the full schema (including single-session and blocked-IP
columns) from `database/init.sql` alone; the ensure commands are only for
databases that already exist and are behind the current build.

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
Import a fresh tenant database with `mysql <tenant_db> < database/init.sql` (schema + seed data: admin, 263 games, settings).

## Default credentials (after init.sql import)

- Per-tenant admin (each tenant DB): `superadmin` / `Admin@123`
