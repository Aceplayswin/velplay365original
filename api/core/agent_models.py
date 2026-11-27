"""ORM models for the agent panel.
Split out of ``core/models.py`` for the same two reasons ``affiliate_models.py``
was: an agent is a distinct trust boundary — not a player, not staff, not a
marketing partner — and these models would otherwise crowd a file that is
already the biggest in the app. ``core/models.py`` re-exports everything here,
so ``from core.models import Agent`` keeps working.

Two rules make that re-export safe and must not be broken:

* nothing here imports from ``core.models`` — cross-model references use the
  lazy string form ``'core.User'``, so the import at the bottom of that file
  cannot become circular;
* every model declares ``app_label = 'core'`` explicitly, since Django cannot
  infer it from a module that is not the app's ``models`` module.

Tables come from ``database/init.sql``
(migrations are disabled product-wide via ``MIGRATION_MODULES``), so field
definitions here describe existing columns rather than create them.
"""

from django.db import models

__all__ = [
    'Agent',
    'AgentTransfer',
    'AgentSettlement',
    'AgentAuditLog',
]


class Agent(models.Model):
    """A downline operator with a login to the agent panel.

    Agents are not rows in ``users``: that table's role column is
    ``ENUM('user','admin')``, and an agent id sharing a namespace with a player
    id is exactly the confusion ``user_settings.agent_id`` would then invite.
    They authenticate against ``password_hash`` here and carry ``role='agent'``
    in their JWT, so ``request.auth.sub`` is an ``agents.id``.

    ``tree_path`` is the load-bearing column on this model. Every report the
    panel serves is scoped to "this agent and everything below it", which is a
    single ``tree_path__startswith`` against an indexed column — see
    :func:`core.agent_services.downline_ids`.
    """

    class Level(models.TextChoices):
        SUPER_ADMIN = 'super_admin', 'Super Admin'
        ADMIN = 'admin', 'Admin'
        SUPER_MASTER = 'super_master', 'Super Master'
        MASTER = 'master', 'Master'
        AGENT = 'agent', 'Agent'

    class Status(models.TextChoices):
        # The first three are the application lifecycle, before the account
        # exists in the tree; the rest are what it can be once approved. One
        # column because they are mutually exclusive in practice — a rejected
        # application is never also suspended.
        PENDING = 'pending', 'Pending review'
        INFO_REQUESTED = 'info_requested', 'More information requested'
        ACTIVE = 'active', 'Active'
        REJECTED = 'rejected', 'Rejected'
        SUSPENDED = 'suspended', 'Suspended'
        LOCKED = 'locked', 'Locked'
        CLOSED = 'closed', 'Closed'

    # Statuses that mean "this is an application, not an account". Nothing in
    # these states has a tree_path, so no report can see them.
    APPLICATION_STATUSES = ('pending', 'info_requested', 'rejected')

    # Ordered top-down. An agent may only create accounts strictly below its
    # own level, which is a list-index comparison rather than a rules table.
    LEVEL_ORDER = [
        Level.SUPER_ADMIN,
        Level.ADMIN,
        Level.SUPER_MASTER,
        Level.MASTER,
        Level.AGENT,
    ]

    id = models.BigAutoField(primary_key=True)
    user_id = models.BigIntegerField(null=True, blank=True)
    code = models.CharField(max_length=20, unique=True)
    username = models.CharField(max_length=50, unique=True, null=True, blank=True)
    password_hash = models.CharField(max_length=255, null=True, blank=True)
    name = models.CharField(max_length=100)
    parent = models.ForeignKey(
        'self', on_delete=models.SET_NULL, null=True, blank=True,
        db_column='parent_agent_id', related_name='children',
    )
    level = models.CharField(max_length=20, choices=Level.choices, default=Level.AGENT)
    depth = models.IntegerField(default=1)
    tree_path = models.CharField(max_length=255, null=True, blank=True)

    commission_rate = models.DecimalField(max_digits=5, decimal_places=2, default=10)
    commission_type = models.CharField(max_length=20, default='revenue_share')
    credit_reference = models.DecimalField(max_digits=18, decimal_places=2, default=0)
    balance = models.DecimalField(max_digits=18, decimal_places=2, default=0)
    exposure = models.DecimalField(max_digits=18, decimal_places=2, default=0)
    partnership = models.DecimalField(max_digits=5, decimal_places=2, default=0)

    total_players = models.IntegerField(default=0)
    total_commission = models.DecimalField(max_digits=18, decimal_places=2, default=0)
    settled_pl = models.DecimalField(max_digits=18, decimal_places=2, default=0)
    unsettled_pl = models.DecimalField(max_digits=18, decimal_places=2, default=0)
    pending_commission = models.DecimalField(max_digits=18, decimal_places=2, default=0)

    is_active = models.BooleanField(default=True)
    status = models.CharField(
        max_length=20, choices=Status.choices, default=Status.ACTIVE
    )
    bet_locked = models.BooleanField(default=False)
    user_locked = models.BooleanField(default=False)
    must_change_password = models.BooleanField(default=False)

    timezone = models.CharField(max_length=64, default='Asia/Kolkata')
    currency = models.CharField(max_length=10, default='INR')
    contact_email = models.CharField(max_length=255, null=True, blank=True)
    contact_phone = models.CharField(max_length=20, null=True, blank=True)

    # Application fields, written by the public apply flow and read by the
    # upline's review queue. `requested_parent_code` keeps what the applicant
    # typed even when it resolves to nothing, so an approver can tell a mistyped
    # upline code from a genuinely direct application.
    company_name = models.CharField(max_length=150, null=True, blank=True)
    market_region = models.CharField(max_length=80, null=True, blank=True)
    expected_volume = models.CharField(max_length=40, null=True, blank=True)
    experience = models.CharField(max_length=40, null=True, blank=True)
    application_notes = models.TextField(null=True, blank=True)
    requested_parent_code = models.CharField(max_length=20, null=True, blank=True)
    rejection_reason = models.CharField(max_length=500, null=True, blank=True)
    applied_at = models.DateTimeField(null=True, blank=True)
    approved_at = models.DateTimeField(null=True, blank=True)
    approved_by = models.BigIntegerField(null=True, blank=True)

    last_login_at = models.DateTimeField(null=True, blank=True)
    last_login_ip = models.CharField(max_length=45, null=True, blank=True)
    # Id of the most recently issued login token; see User.active_session_id
    # in core/models.py for why — same single-device-login mechanism.
    active_session_id = models.CharField(max_length=64, null=True, blank=True)
    created_by = models.BigIntegerField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        app_label = 'core'
        db_table = 'agents'

    def __str__(self):
        return f'{self.username or self.code} ({self.level})'

    @property
    def available_credit(self):
        """Balance not already committed to unsettled bets.

        Derived rather than stored: a fourth money column would have to be kept
        in step with every bet placement and settlement, and would be wrong the
        moment one of those paths forgot.
        """
        return (self.balance or 0) - (self.exposure or 0)

    @property
    def is_application(self) -> bool:
        """True while this row is still an application rather than an account."""
        return self.status in self.APPLICATION_STATUSES

    @property
    def can_create_below(self) -> list[str]:
        """Levels this agent may open accounts at — everything strictly below."""
        try:
            index = self.LEVEL_ORDER.index(self.level)
        except ValueError:
            return []
        return [str(value) for value in self.LEVEL_ORDER[index + 1:]]


class AgentTransfer(models.Model):
    """One credit movement between an agent and one account below it.

    Written once, never updated — the Transfer Statement is an append-only
    ledger, and a mutable row there would make yesterday's statement disagree
    with yesterday's balances.
    """

    class CounterpartyType(models.TextChoices):
        AGENT = 'agent', 'Agent'
        PLAYER = 'player', 'Player'

    class Direction(models.TextChoices):
        # Named from the performing agent's point of view, which is the way the
        # panel labels its own totals ("Balance Down" / "Balance Up").
        DOWN = 'down', 'Credit down'
        UP = 'up', 'Credit up'

    id = models.BigAutoField(primary_key=True)
    agent = models.ForeignKey(
        Agent, on_delete=models.CASCADE, db_column='agent_id',
        related_name='transfers',
    )
    counterparty_type = models.CharField(
        max_length=10, choices=CounterpartyType.choices
    )
    counterparty_id = models.BigIntegerField()
    direction = models.CharField(max_length=10, choices=Direction.choices)
    amount = models.DecimalField(max_digits=18, decimal_places=2)
    agent_balance_after = models.DecimalField(
        max_digits=18, decimal_places=2, null=True, blank=True
    )
    counterparty_balance_after = models.DecimalField(
        max_digits=18, decimal_places=2, null=True, blank=True
    )
    remark = models.CharField(max_length=255, null=True, blank=True)
    performed_by = models.BigIntegerField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        app_label = 'core'
        db_table = 'agent_transfers'


class AgentSettlement(models.Model):
    """A settled P&L balance between an agent and one account below it.

    ``amount`` is signed from the agent's side: positive means the counterparty
    owed the agent and has now paid.
    """

    class CounterpartyType(models.TextChoices):
        AGENT = 'agent', 'Agent'
        PLAYER = 'player', 'Player'

    id = models.BigAutoField(primary_key=True)
    agent = models.ForeignKey(
        Agent, on_delete=models.CASCADE, db_column='agent_id',
        related_name='settlements',
    )
    counterparty_type = models.CharField(
        max_length=10, choices=CounterpartyType.choices
    )
    counterparty_id = models.BigIntegerField()
    amount = models.DecimalField(max_digits=18, decimal_places=2)
    pl_before = models.DecimalField(max_digits=18, decimal_places=2, default=0)
    pl_after = models.DecimalField(max_digits=18, decimal_places=2, default=0)
    period_start = models.DateField(null=True, blank=True)
    period_end = models.DateField(null=True, blank=True)
    note = models.CharField(max_length=255, null=True, blank=True)
    settled_by = models.BigIntegerField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        app_label = 'core'
        db_table = 'agent_settlements'


class AgentAuditLog(models.Model):
    """Compatibility shape and target constants for agent_audit.log."""

    class TargetType(models.TextChoices):
        AGENT = 'agent', 'Agent'
        PLAYER = 'player', 'Player'
        MARKET = 'market', 'Market'
        SETTLEMENT = 'settlement', 'Settlement'
        SESSION = 'session', 'Session'

    id = models.BigAutoField(primary_key=True)
    # Nullable from migration 005: a console action on the programme itself —
    # a settings change, or the deletion of the very agent it concerns — belongs
    # in this trail but has no surviving agent row to hang off.
    # Compatibility shape for archived records only; no reverse relation to a
    # table that no longer exists in MySQL.
    agent_id = models.BigIntegerField(null=True, blank=True)
    actor_id = models.BigIntegerField(null=True, blank=True)
    actor_label = models.CharField(max_length=100, null=True, blank=True)
    action = models.CharField(max_length=60)
    target_type = models.CharField(
        max_length=20, choices=TargetType.choices, null=True, blank=True
    )
    target_id = models.BigIntegerField(null=True, blank=True)
    metadata = models.JSONField(null=True, blank=True)
    ip_address = models.CharField(max_length=45, null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        app_label = 'core'
        db_table = 'agent_audit_logs'
        managed = False
