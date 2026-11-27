"""Database router.

This instance serves a single product and keeps all feature data on the
``default`` connection (``MYSQL_*``) — dollara no longer has a master/control-plane
database (that data is fetched from Super Admin over HTTP; see
``services/control_plane.py``). The router resolves ORM access to the current
tenant connection when one is set, otherwise ``default``; in practice
``get_current_db()`` returns ``None`` so everything lands on ``default``.

The ``tenants`` app defines no models now; it stays listed here only so any stray
control-plane lookup can never be routed off ``default``.

Demo environment: a demo request (or a callback from the demo game agency) sets
the thread's alias to ``demo``, a separate database with the same schema, so
every query and write of that request lands there instead (see
``core/demo_environment.py``). An object always keeps talking to the database
it was loaded from: following a foreign key off a demo row reads the demo row it
points at even if the thread has since switched back to live.
"""

from django.db import DEFAULT_DB_ALIAS

from tenants.state import get_current_db

CONTROL_PLANE_APPS = {'tenants'}


class TenantRouter:
    def _db_for(self, model, hints):
        if model._meta.app_label in CONTROL_PLANE_APPS:
            return DEFAULT_DB_ALIAS
        # Related-object access passes the source instance. Stay on its
        # database, so a demo row never resolves a relation against live data.
        instance = hints.get('instance')
        instance_db = getattr(getattr(instance, '_state', None), 'db', None)
        if instance_db:
            return instance_db
        return get_current_db() or DEFAULT_DB_ALIAS

    def db_for_read(self, model, **hints):
        return self._db_for(model, hints)

    def db_for_write(self, model, **hints):
        return self._db_for(model, hints)

    def allow_relation(self, obj1, obj2, **hints):
        # Relations are valid within the same database; control-plane and tenant
        # models never relate across the boundary.
        return None

    def allow_migrate(self, db, app_label, model_name=None, **hints):
        # Feature schema is applied via SQL (init.sql), not Django migrations.
        return False
