"""ORM models for the affiliate program.

Split out of ``core/models.py`` because this is a distinct trust boundary — an
affiliate is neither a player nor staff — and because these models would
otherwise roughly double that file. ``core/models.py`` re-exports everything
here, so ``from core.models import Affiliate`` keeps working.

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
    'Affiliate',
    'AffiliateLink',
    'AffiliateClick',
    'AffiliateReferral',
    'AffiliateCommissionLedger',
    'AffiliatePayout',
    'AffiliatePayoutMethod',
    'AffiliateCreative',
    'AffiliateKycDocument',
    'AffiliateFraudFlag',
    'AffiliateAuditLog',
    'AffiliateLoginChallenge',
    'AffiliateCommissionRun',
    'AffiliateCommissionStatement',
    'Notification',
    'AffiliateExtra',
    'AffiliatePlayerAssignment',
]


class Affiliate(models.Model):
    """An external marketing partner with a login to the affiliate portal.

    Affiliates are deliberately not rows in ``users``: that table's role column
    is ``ENUM('user','admin')``, and mixing a third actor into the player
    identity table would put affiliate ids and player ids in one namespace.
    They authenticate against ``password_hash`` here and carry ``role='affiliate'``
    in their JWT, so ``request.auth.sub`` is an ``affiliates.id``.

    Commission columns default to 0, which every read path treats as "inherit
    the platform default" (see ``affiliate_services.get_program_settings``).
    """

    class Status(models.TextChoices):
        PENDING = 'pending', 'Pending'
        INFO_REQUESTED = 'info_requested', 'Info requested'
        APPROVED = 'approved', 'Approved'
        REJECTED = 'rejected', 'Rejected'
        SUSPENDED = 'suspended', 'Suspended'

    class CommissionType(models.TextChoices):
        REVENUE_SHARE = 'revenue_share', 'Revenue share'
        CPA = 'cpa', 'CPA'
        HYBRID = 'hybrid', 'Hybrid'

    class KycStatus(models.TextChoices):
        NONE = 'none', 'None'
        PENDING = 'pending', 'Pending'
        VERIFIED = 'verified', 'Verified'
        REJECTED = 'rejected', 'Rejected'

    id = models.BigAutoField(primary_key=True)
    code = models.CharField(max_length=20, unique=True)
    name = models.CharField(max_length=100)
    email = models.CharField(max_length=255, null=True, blank=True)
    password_hash = models.CharField(max_length=255, null=True, blank=True)
    phone = models.CharField(max_length=20, null=True, blank=True)
    company_name = models.CharField(max_length=150, null=True, blank=True)

    # Network depth: 1 = direct partner, 2 = recruited by a partner, and so on.
    commission_tier = models.IntegerField(default=1)
    # Loyalty band shown in the admin console. A different axis entirely from
    # commission_tier; both were called "tier" during design, hence two names.
    tier_label = models.CharField(max_length=20, default='Bronze')

    commission_type = models.CharField(
        max_length=20,
        choices=CommissionType.choices,
        default=CommissionType.REVENUE_SHARE,
    )
    commission_rate = models.DecimalField(max_digits=5, decimal_places=2, default=0)
    cpa_amount = models.DecimalField(max_digits=18, decimal_places=2, default=0)
    hybrid_cpa_days = models.IntegerField(default=0)
    # What this affiliate's PARENT earns on this affiliate's commission.
    override_rate = models.DecimalField(max_digits=5, decimal_places=2, default=0)

    parent = models.ForeignKey(
        'self',
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        db_column='parent_affiliate_id',
        related_name='children',
    )

    total_referrals = models.IntegerField(default=0)
    total_commission = models.DecimalField(max_digits=18, decimal_places=2, default=0)
    payout_threshold = models.DecimalField(max_digits=18, decimal_places=2, default=0)
    # 0 inherits the programme default. A referred player earns commission only
    # once their deposits reach this amount within their first min_redeposits
    # deposits (a limit, despite the name), inside qualification_period_days
    # of signup.
    min_deposit = models.DecimalField(max_digits=18, decimal_places=2, default=0)
    min_redeposits = models.IntegerField(default=0)
    qualification_period_days = models.IntegerField(default=0)
    # Display caches, refreshed by the commission run and payout transitions.
    pending_commission = models.DecimalField(max_digits=18, decimal_places=2, default=0)
    approved_commission = models.DecimalField(max_digits=18, decimal_places=2, default=0)
    paid_commission = models.DecimalField(max_digits=18, decimal_places=2, default=0)
    # A day whose NGR came out negative is carried so the next positive day nets
    # it off before commission is earned.
    ngr_carry_forward = models.DecimalField(max_digits=18, decimal_places=2, default=0)

    is_active = models.BooleanField(default=True)
    status = models.CharField(
        max_length=20, choices=Status.choices, default=Status.PENDING
    )
    two_factor_enabled = models.BooleanField(default=False)
    two_factor_secret = models.CharField(max_length=64, null=True, blank=True)
    two_factor_confirmed_at = models.DateTimeField(null=True, blank=True)
    kyc_status = models.CharField(
        max_length=20, choices=KycStatus.choices, default=KycStatus.NONE
    )
    onboarding_complete = models.BooleanField(default=False)
    terms_accepted_at = models.DateTimeField(null=True, blank=True)
    timezone = models.CharField(max_length=64, default='Asia/Kolkata')
    currency = models.CharField(max_length=10, default='INR')
    notification_prefs = models.JSONField(null=True, blank=True)
    # Application fields, captured by the public apply form.
    traffic_source = models.CharField(max_length=60, null=True, blank=True)
    expected_volume = models.CharField(max_length=40, null=True, blank=True)
    payment_preference = models.CharField(max_length=40, null=True, blank=True)
    application_notes = models.TextField(null=True, blank=True)
    rejection_reason = models.CharField(max_length=500, null=True, blank=True)
    applied_at = models.DateTimeField(null=True, blank=True)
    approved_at = models.DateTimeField(null=True, blank=True)
    approved_by = models.BigIntegerField(null=True, blank=True)

    last_login_at = models.DateTimeField(null=True, blank=True)
    # Id of the most recently issued login token; see User.active_session_id
    # in core/models.py for why — same single-device-login mechanism.
    active_session_id = models.CharField(max_length=64, null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        app_label = 'core'
        db_table = 'affiliates'


class AffiliateLink(models.Model):
    """A named tracking link. ``code`` is the token that appears in /r/<code>."""

    id = models.BigAutoField(primary_key=True)
    affiliate = models.ForeignKey(
        Affiliate, on_delete=models.CASCADE, db_column='affiliate_id'
    )
    code = models.CharField(max_length=32, unique=True)
    name = models.CharField(max_length=120)
    sub_id = models.CharField(max_length=60, null=True, blank=True)
    target_path = models.CharField(max_length=255, default='/')
    is_active = models.BooleanField(default=True)
    clicks_count = models.IntegerField(default=0)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        app_label = 'core'
        db_table = 'affiliate_links'


class AffiliateClick(models.Model):
    """Raw click log. The highest-volume table in the program — the daily
    command purges rows past the configured retention window."""

    id = models.BigAutoField(primary_key=True)
    affiliate = models.ForeignKey(
        Affiliate, on_delete=models.CASCADE, db_column='affiliate_id'
    )
    link = models.ForeignKey(
        AffiliateLink,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        db_column='link_id',
    )
    sub_id = models.CharField(max_length=60, null=True, blank=True)
    ip_address = models.CharField(max_length=45, null=True, blank=True)
    user_agent = models.TextField(null=True, blank=True)
    referrer_url = models.CharField(max_length=500, null=True, blank=True)
    country_code = models.CharField(max_length=2, null=True, blank=True)
    converted = models.BooleanField(default=False)
    converted_user_id = models.BigIntegerField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        app_label = 'core'
        db_table = 'affiliate_clicks'


class AffiliateReferral(models.Model):
    """One row per referred player.

    ``user`` is unique: a player belongs to exactly one affiliate forever, which
    is what makes a repeated attribution call a harmless no-op rather than a
    double-count.
    """

    class Status(models.TextChoices):
        ACTIVE = 'active', 'Active'
        DORMANT = 'dormant', 'Dormant'
        BLOCKED = 'blocked', 'Blocked'

    id = models.BigAutoField(primary_key=True)
    affiliate = models.ForeignKey(
        Affiliate, on_delete=models.CASCADE, db_column='affiliate_id'
    )
    user = models.OneToOneField(
        'core.User', on_delete=models.CASCADE, db_column='user_id'
    )
    link_id = models.BigIntegerField(null=True, blank=True)
    click_id = models.BigIntegerField(null=True, blank=True)
    sub_id = models.CharField(max_length=60, null=True, blank=True)
    attributed_at = models.DateTimeField(null=True, blank=True)
    # Stamped once, by record_deposit, on the first confirmed deposit. The null
    # check is what keeps that idempotent.
    first_deposit_at = models.DateTimeField(null=True, blank=True)
    first_deposit_amount = models.DecimalField(
        max_digits=18, decimal_places=2, default=0
    )
    first_deposit_tx_id = models.BigIntegerField(null=True, blank=True)
    deposit_count = models.IntegerField(default=0)
    lifetime_deposits = models.DecimalField(max_digits=18, decimal_places=2, default=0)
    lifetime_ngr = models.DecimalField(max_digits=18, decimal_places=2, default=0)
    lifetime_commission = models.DecimalField(
        max_digits=18, decimal_places=2, default=0
    )
    cpa_paid = models.BooleanField(default=False)
    # Stamped once, on the deposit that meets the affiliate's minimum deposit,
    # redeposit count, and qualification window. Commission waits for this.
    qualified_at = models.DateTimeField(null=True, blank=True)
    status = models.CharField(
        max_length=20, choices=Status.choices, default=Status.ACTIVE
    )
    last_active_at = models.DateTimeField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        app_label = 'core'
        db_table = 'affiliate_referrals'


class AffiliateCommissionLedger(models.Model):
    """Every rupee an affiliate earns, one row at a time.

    ``dedupe_key`` is unique per affiliate and is computed by the commission
    engine from (entry type, period, referral, source affiliate). Re-running a
    period updates still-pending rows in place and refuses to touch anything
    already approved or paid — that constraint is the whole idempotency story.

    ``referral_id`` / ``source_affiliate_id`` / ``payout_id`` / ``run_id`` are
    plain integers rather than FKs, matching the soft-reference convention used
    elsewhere in this schema, so a clawback or backfill can point at a row whose
    parent has since been removed.
    """

    class EntryType(models.TextChoices):
        REVENUE_SHARE = 'revenue_share', 'Revenue share'
        CPA = 'cpa', 'CPA'
        OVERRIDE = 'override', 'Override'
        ADJUSTMENT = 'adjustment', 'Adjustment'
        CLAWBACK = 'clawback', 'Clawback'

    class BaseKind(models.TextChoices):
        NGR = 'ngr', 'Net gaming revenue'
        FTD = 'ftd', 'First deposit'
        NETWORK_COMMISSION = 'network_commission', 'Network commission'
        MANUAL = 'manual', 'Manual'
        # Only written for an affiliate whose AffiliateExtra.revshare_basis is
        # net_deposit; the enum value is added by ensure_affiliate_extras.
        NET_DEPOSIT = 'net_deposit', 'Net deposit'

    class Status(models.TextChoices):
        PENDING = 'pending', 'Pending'
        APPROVED = 'approved', 'Approved'
        PAID = 'paid', 'Paid'
        REJECTED = 'rejected', 'Rejected'
        CLAWED_BACK = 'clawed_back', 'Clawed back'

    id = models.BigAutoField(primary_key=True)
    affiliate = models.ForeignKey(
        Affiliate, on_delete=models.CASCADE, db_column='affiliate_id'
    )
    referral_id = models.BigIntegerField(null=True, blank=True)
    # For override entries: the sub-affiliate whose earnings this is a cut of.
    source_affiliate_id = models.BigIntegerField(null=True, blank=True)
    entry_type = models.CharField(max_length=20, choices=EntryType.choices)
    base_kind = models.CharField(max_length=20, choices=BaseKind.choices)
    base_amount = models.DecimalField(max_digits=18, decimal_places=2, default=0)
    rate = models.DecimalField(max_digits=6, decimal_places=2, default=0)
    amount = models.DecimalField(max_digits=18, decimal_places=2)
    currency = models.CharField(max_length=10, default='INR')
    status = models.CharField(
        max_length=20, choices=Status.choices, default=Status.PENDING
    )
    period_start = models.DateField()
    period_end = models.DateField()
    payout_id = models.BigIntegerField(null=True, blank=True)
    run_id = models.BigIntegerField(null=True, blank=True)
    dedupe_key = models.CharField(max_length=120)
    notes = models.CharField(max_length=255, null=True, blank=True)
    approved_at = models.DateTimeField(null=True, blank=True)
    paid_at = models.DateTimeField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        app_label = 'core'
        db_table = 'affiliate_commission_ledger'
        unique_together = (('affiliate', 'dedupe_key'),)


class AffiliatePayout(models.Model):
    """A withdrawal of approved commission. Paid by hand initially, matching how
    player withdrawals are handled today."""

    class Status(models.TextChoices):
        REQUESTED = 'requested', 'Requested'
        APPROVED = 'approved', 'Approved'
        PAID = 'paid', 'Paid'
        REJECTED = 'rejected', 'Rejected'

    id = models.BigAutoField(primary_key=True)
    affiliate = models.ForeignKey(
        Affiliate, on_delete=models.CASCADE, db_column='affiliate_id'
    )
    amount = models.DecimalField(max_digits=18, decimal_places=2)
    currency = models.CharField(max_length=10, default='INR')
    method_id = models.BigIntegerField(null=True, blank=True)
    # Snapshotted at request time so history stays readable after a method is
    # edited or deleted.
    method_label = models.CharField(max_length=120, null=True, blank=True)
    method_details = models.CharField(max_length=255, null=True, blank=True)
    status = models.CharField(
        max_length=20, choices=Status.choices, default=Status.REQUESTED
    )
    reference = models.CharField(max_length=120, null=True, blank=True)
    rejection_reason = models.CharField(max_length=500, null=True, blank=True)
    requested_at = models.DateTimeField(null=True, blank=True)
    processed_at = models.DateTimeField(null=True, blank=True)
    processed_by = models.BigIntegerField(null=True, blank=True)
    notes = models.TextField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        app_label = 'core'
        db_table = 'affiliate_payouts'


class AffiliatePayoutMethod(models.Model):
    class MethodType(models.TextChoices):
        BANK = 'bank', 'Bank'
        UPI = 'upi', 'UPI'
        CRYPTO = 'crypto', 'Crypto'

    id = models.BigAutoField(primary_key=True)
    affiliate = models.ForeignKey(
        Affiliate, on_delete=models.CASCADE, db_column='affiliate_id'
    )
    method_type = models.CharField(max_length=20, choices=MethodType.choices)
    label = models.CharField(max_length=80, null=True, blank=True)
    details = models.JSONField()
    # Pre-masked at write time so list views never have to touch `details`.
    masked_details = models.CharField(max_length=120, null=True, blank=True)
    is_primary = models.BooleanField(default=False)
    is_verified = models.BooleanField(default=False)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        app_label = 'core'
        db_table = 'affiliate_payout_methods'








class AffiliateCreative(models.Model):
    """Shared banner library — no affiliate_id, same as `banners`. Staff upload
    once and every partner can download."""

    class AssetType(models.TextChoices):
        BANNER = 'banner', 'Banner'
        LOGO = 'logo', 'Logo'
        VIDEO = 'video', 'Video'

    id = models.BigAutoField(primary_key=True)
    title = models.CharField(max_length=150)
    asset_type = models.CharField(
        max_length=20, choices=AssetType.choices, default=AssetType.BANNER
    )
    file_url = models.CharField(max_length=500)
    thumbnail_url = models.CharField(max_length=500, null=True, blank=True)
    dimensions = models.CharField(max_length=20, null=True, blank=True)
    size_label = models.CharField(max_length=40, null=True, blank=True)
    is_active = models.BooleanField(default=True)
    sort_order = models.IntegerField(default=0)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        app_label = 'core'
        db_table = 'affiliate_creatives'


class AffiliateKycDocument(models.Model):
    """Verification documents owned by an affiliate rather than a player."""

    class DocumentType(models.TextChoices):
        ID_PROOF = 'id_proof', 'ID proof'
        ADDRESS_PROOF = 'address_proof', 'Address proof'
        COMPANY_REGISTRATION = 'company_registration', 'Company registration'
        TAX_CERTIFICATE = 'tax_certificate', 'Tax certificate'
        BANK_PROOF = 'bank_proof', 'Bank proof'
        SELFIE = 'selfie', 'Selfie'

    class Status(models.TextChoices):
        PENDING = 'pending', 'Pending'
        APPROVED = 'approved', 'Approved'
        REJECTED = 'rejected', 'Rejected'

    id = models.BigAutoField(primary_key=True)
    affiliate = models.ForeignKey(
        Affiliate, on_delete=models.CASCADE, db_column='affiliate_id'
    )
    document_type = models.CharField(max_length=30, choices=DocumentType.choices)
    file_url = models.CharField(max_length=500, null=True, blank=True)
    original_name = models.CharField(max_length=255, null=True, blank=True)
    status = models.CharField(
        max_length=20, choices=Status.choices, default=Status.PENDING
    )
    rejection_reason = models.TextField(null=True, blank=True)
    reviewed_by = models.BigIntegerField(null=True, blank=True)
    reviewed_at = models.DateTimeField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        app_label = 'core'
        db_table = 'affiliate_kyc_documents'






class AffiliateFraudFlag(models.Model):
    """A suspicious signal on a referral or an affiliate.

    Flags never block a sign-up — a false positive must not cost the product a
    player. What they do is gate commission auto-approval, so a human looks at
    the money before it moves.
    """

    class RiskLevel(models.TextChoices):
        LOW = 'low', 'Low'
        MEDIUM = 'medium', 'Medium'
        HIGH = 'high', 'High'
        CRITICAL = 'critical', 'Critical'

    class Status(models.TextChoices):
        OPEN = 'open', 'Open'
        DISMISSED = 'dismissed', 'Dismissed'
        ACTIONED = 'actioned', 'Actioned'

    id = models.BigAutoField(primary_key=True)
    affiliate = models.ForeignKey(
        Affiliate, on_delete=models.CASCADE, db_column='affiliate_id'
    )
    referral_id = models.BigIntegerField(null=True, blank=True)
    reason = models.CharField(max_length=255)
    rule_key = models.CharField(max_length=60, null=True, blank=True)
    risk_level = models.CharField(
        max_length=20, choices=RiskLevel.choices, default=RiskLevel.MEDIUM
    )
    status = models.CharField(
        max_length=20, choices=Status.choices, default=Status.OPEN
    )
    metadata = models.JSONField(null=True, blank=True)
    resolved_by = models.BigIntegerField(null=True, blank=True)
    resolved_at = models.DateTimeField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        app_label = 'core'
        db_table = 'affiliate_fraud_flags'


class AffiliateAuditLog(models.Model):
    """Compatibility shape and actor constants for affiliate_audit.log."""

    class ActorType(models.TextChoices):
        AFFILIATE = 'affiliate', 'Affiliate'
        STAFF = 'staff', 'Staff'
        SYSTEM = 'system', 'System'

    id = models.BigAutoField(primary_key=True)
    # Compatibility shape for archived records only. It is deliberately not a
    # ForeignKey: deleting an affiliate must never make Django query a removed
    # audit table.
    affiliate_id = models.BigIntegerField(null=True, blank=True)
    actor_type = models.CharField(max_length=20, choices=ActorType.choices)
    actor_id = models.BigIntegerField(null=True, blank=True)
    actor_label = models.CharField(max_length=80, null=True, blank=True)
    action = models.CharField(max_length=120)
    target = models.CharField(max_length=160, null=True, blank=True)
    before_value = models.JSONField(null=True, blank=True)
    after_value = models.JSONField(null=True, blank=True)
    ip_address = models.CharField(max_length=45, null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        app_label = 'core'
        db_table = 'affiliate_audit_logs'
        managed = False


class AffiliateLoginChallenge(models.Model):
    """A short-lived handle for the second step of login, or a password reset.

    A row rather than a short-expiry JWT: ``auth_jwt.sign_token`` hardcodes a
    7-day expiry for every token in the product, and a row can carry an attempt
    counter — which is what stops a six-digit TOTP code being brute-forced.
    """

    class Purpose(models.TextChoices):
        TWO_FACTOR = '2fa', 'Two-factor'
        RESET = 'reset', 'Password reset'

    id = models.BigAutoField(primary_key=True)
    affiliate = models.ForeignKey(
        Affiliate, on_delete=models.CASCADE, db_column='affiliate_id'
    )
    challenge_token = models.CharField(max_length=64, unique=True)
    purpose = models.CharField(max_length=10, choices=Purpose.choices)
    attempts = models.IntegerField(default=0)
    expires_at = models.DateTimeField()
    consumed_at = models.DateTimeField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        app_label = 'core'
        db_table = 'affiliate_login_challenges'


class AffiliateCommissionRun(models.Model):
    """One row per commission run, so the admin console can report what a run
    actually did instead of just claiming it succeeded."""

    class Status(models.TextChoices):
        RUNNING = 'running', 'Running'
        COMPLETED = 'completed', 'Completed'
        FAILED = 'failed', 'Failed'

    class TriggerSource(models.TextChoices):
        CRON = 'cron', 'Cron'
        ADMIN = 'admin', 'Admin'

    id = models.BigAutoField(primary_key=True)
    period_start = models.DateField(null=True, blank=True)
    period_end = models.DateField(null=True, blank=True)
    status = models.CharField(
        max_length=20, choices=Status.choices, default=Status.RUNNING
    )
    trigger_source = models.CharField(
        max_length=10, choices=TriggerSource.choices, default=TriggerSource.CRON
    )
    triggered_by = models.BigIntegerField(null=True, blank=True)
    entries_written = models.IntegerField(default=0)
    entries_skipped = models.IntegerField(default=0)
    entries_approved = models.IntegerField(default=0)
    total_amount = models.DecimalField(max_digits=18, decimal_places=2, default=0)
    error = models.TextField(null=True, blank=True)
    started_at = models.DateTimeField(auto_now_add=True)
    finished_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        app_label = 'core'
        db_table = 'affiliate_commission_runs'


class AffiliateCommissionStatement(models.Model):
    """How one affiliate's revenue share was worked out for one commission
    period (their settlement cycle), kept by the commission engine.

    NGR = GGR - bonuses - provider fees - payment costs, summed over the
    affiliate's eligible players, and commission = NGR x rate (nothing when
    NGR is not positive). While the period is open the nightly run rewrites the
    row with the period so far; ``through_date`` is the last day included.
    ``details`` holds the per-provider fees and per-player lines.

    ``settled_amount`` is commission of this period already approved, paid,
    rejected or clawed back before the run, which the run never pays again, and
    ``posted_amount`` is what the run left pending on top of it.

    Created by ``python manage.py ensure_affiliate_commission_statements``.
    """

    id = models.BigAutoField(primary_key=True)
    affiliate_id = models.BigIntegerField()
    period_start = models.DateField()
    period_end = models.DateField()
    through_date = models.DateField()
    cycle = models.CharField(max_length=20, default='default')
    basis = models.CharField(max_length=20, default='ngr')
    players = models.IntegerField(default=0)
    stakes = models.DecimalField(max_digits=18, decimal_places=2, default=0)
    wins = models.DecimalField(max_digits=18, decimal_places=2, default=0)
    ggr = models.DecimalField(max_digits=18, decimal_places=2, default=0)
    bonus_cost = models.DecimalField(max_digits=18, decimal_places=2, default=0)
    provider_fees = models.DecimalField(max_digits=18, decimal_places=2, default=0)
    payment_costs = models.DecimalField(max_digits=18, decimal_places=2, default=0)
    deposits = models.DecimalField(max_digits=18, decimal_places=2, default=0)
    withdrawals = models.DecimalField(max_digits=18, decimal_places=2, default=0)
    ngr = models.DecimalField(max_digits=18, decimal_places=2, default=0)
    rate = models.DecimalField(max_digits=6, decimal_places=2, default=0)
    commission = models.DecimalField(max_digits=18, decimal_places=2, default=0)
    settled_amount = models.DecimalField(max_digits=18, decimal_places=2, default=0)
    posted_amount = models.DecimalField(max_digits=18, decimal_places=2, default=0)
    override_amount = models.DecimalField(max_digits=18, decimal_places=2, default=0)
    details = models.JSONField(null=True, blank=True)
    run_id = models.BigIntegerField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        app_label = 'core'
        db_table = 'affiliate_commission_statements'
        unique_together = (('affiliate_id', 'period_start'),)


class Notification(models.Model):
    """In-app notification for exactly one of a player, a staff member or an
    affiliate. The table shipped with init.sql from the start but had no model
    until the affiliate portal needed a notifications feed."""

    id = models.BigAutoField(primary_key=True)
    user_id = models.BigIntegerField(null=True, blank=True)
    admin_id = models.BigIntegerField(null=True, blank=True)
    affiliate_id = models.BigIntegerField(null=True, blank=True)
    type = models.CharField(max_length=50)
    title = models.CharField(max_length=255, null=True, blank=True)
    message = models.TextField(null=True, blank=True)
    is_read = models.BooleanField(default=False)
    metadata = models.JSONField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        app_label = 'core'
        db_table = 'notifications'


class AffiliateExtra(models.Model):
    """Per-affiliate settings added after the original schema shipped.

    Kept in its own table rather than as new ``affiliates`` columns on purpose:
    every existing query selects every ``affiliates`` column, so a column the
    database lacks would break the whole programme on deploy. A missing row here
    simply means "defaults", and a missing table means the features that read it
    fall back to today's behaviour (see ``core.affiliate_plus.get_extra``).

    Created by ``python manage.py ensure_affiliate_extras``.
    """

    class RevshareBasis(models.TextChoices):
        # The programme standard: GGR - bonuses - provider fees - payment costs
        # over the commission period (core.affiliate_ngr).
        NGR = 'ngr', 'NGR (GGR - bonuses - provider fees - payment costs)'
        # The original calculation (stakes - wins), kept for partners on it.
        GGR = 'ggr', 'GGR (stakes - wins), legacy'
        NET_DEPOSIT = 'net_deposit', 'Net deposits (deposits - withdrawals)'

    id = models.BigAutoField(primary_key=True)
    affiliate_id = models.BigIntegerField(unique=True)
    revshare_basis = models.CharField(
        max_length=20, choices=RevshareBasis.choices, default=RevshareBasis.NGR
    )
    class SettlementCycle(models.TextChoices):
        DEFAULT = 'default', 'Programme default'
        DAILY = 'daily', 'Daily'
        WEEKLY = 'weekly', 'Weekly (Monday)'
        MONTHLY = 'monthly', 'Monthly (1st)'
        SEMI_MONTHLY = 'semi_monthly', 'Twice a month (1st & 16th)'
        CUSTOM = 'custom', 'Custom dates'
        MANUAL = 'manual', 'Manual approval only'

    # When calculated commission is approved into the withdrawable balance.
    # 'default' keeps the programme-wide auto-approve-after-N-days rule.
    settlement_cycle = models.CharField(
        max_length=20, choices=SettlementCycle.choices, default=SettlementCycle.DEFAULT
    )
    # Days of the month for the 'custom' cycle, comma-separated ("5,20").
    settlement_days = models.CharField(max_length=100, null=True, blank=True)
    # When set, the automatic tier ladder never moves this affiliate.
    tier_locked = models.BooleanField(default=False)
    website = models.CharField(max_length=255, null=True, blank=True)
    # May this affiliate download their transaction report? None follows the
    # programme switch (portal_transactions_export_enabled); True or False is
    # the admin's choice for this affiliate alone.
    transactions_export = models.BooleanField(null=True, default=None)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        app_label = 'core'
        db_table = 'affiliate_extras'


class AffiliatePlayerAssignment(models.Model):
    """One admin change to which affiliate a player belongs.

    A player otherwise keeps their first attribution forever (see
    ``AffiliateReferral``). Staff can assign, change, or remove it from the
    console, and every such change is a row here: who did it, when, and why.

    The rows also tell the commission engine when a player changed hands.
    Activity before ``assigned_at`` earns for ``from_affiliate_id`` and activity
    after it earns for ``to_affiliate_id`` (see ``core.affiliate_assignment``).
    Either side is NULL when the player had, or is left with, no affiliate.

    ``referral_id`` is the ``affiliate_referrals`` row involved. A change moves
    that row to the new affiliate, so the id stays the same. A removal deletes
    the row, so the id is all that remains, and ``snapshot`` keeps the state the
    engine still needs to settle the old affiliate's final hours.

    Plain integer columns rather than ForeignKeys, like the ledger: the history
    must outlive a deleted affiliate or referral, and deleting an affiliate must
    not make Django read a table an older database may not have yet.

    Created by ``python manage.py ensure_affiliate_player_assignments``.
    """

    id = models.BigAutoField(primary_key=True)
    user_id = models.BigIntegerField()
    referral_id = models.BigIntegerField(null=True, blank=True)
    from_affiliate_id = models.BigIntegerField(null=True, blank=True)
    to_affiliate_id = models.BigIntegerField(null=True, blank=True)
    # The moment the change takes effect. Commission splits here.
    assigned_at = models.DateTimeField()
    # users.id of the staff member, and their username at the time, so the
    # record still names them after the account is renamed or removed.
    assigned_by = models.BigIntegerField(null=True, blank=True)
    assigned_by_label = models.CharField(max_length=255, null=True, blank=True)
    reason = models.CharField(max_length=500, null=True, blank=True)
    ip_address = models.CharField(max_length=45, null=True, blank=True)
    snapshot = models.JSONField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        app_label = 'core'
        db_table = 'affiliate_player_assignments'
