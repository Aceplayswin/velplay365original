"""ORM models for affiliate managers.

An affiliate manager is a person the staff console gives a login to, so they can
look after a set of affiliates without having console access. They are their own
trust boundary, like agents and affiliates: not a row in ``users``, and carrying
``role='affiliate_manager'`` in their JWT, so ``request.auth.sub`` is an
``affiliate_managers.id``.

Same rules as ``core/affiliate_models.py``: nothing here imports from
``core.models`` (which re-exports this module), and every model declares
``app_label`` explicitly.

Tables come from ``database/init.sql``, or ``python manage.py
ensure_affiliate_managers`` on an existing database.
"""

from django.db import models
from django.utils import timezone

__all__ = ['AffiliateManager', 'AffiliateManagerAssignment']


class AffiliateManager(models.Model):
    class CommissionModel(models.TextChoices):
        NONE = 'none', 'No manager commission'
        AFFILIATE_COMMISSION_PERCENTAGE = (
            'affiliate_commission_percentage',
            'Percentage of affiliate commission',
        )

    class Status(models.TextChoices):
        ACTIVE = 'active', 'Active'
        SUSPENDED = 'suspended', 'Suspended'

    id = models.BigAutoField(primary_key=True)
    # What they sign in with. Stored lowercase, see the service's normaliser.
    login_id = models.CharField(max_length=100, unique=True)
    name = models.CharField(max_length=100)
    email = models.CharField(max_length=255, null=True, blank=True)
    phone = models.CharField(max_length=20, null=True, blank=True)
    password_hash = models.CharField(max_length=255)
    status = models.CharField(
        max_length=20, choices=Status.choices, default=Status.ACTIVE
    )
    # Manager commission is deliberately stored on the manager, not on Affiliate,
    # and is reported separately from the affiliates' own ledger totals.
    commission_model = models.CharField(
        max_length=40, choices=CommissionModel.choices, default=CommissionModel.NONE
    )
    commission_rate = models.DecimalField(max_digits=5, decimal_places=2, default=0)
    # The one session allowed to act. NULL means none is: suspending a manager
    # or resetting their password clears it, which signs them out at once.
    active_session_id = models.CharField(max_length=64, null=True, blank=True)
    last_login_at = models.DateTimeField(null=True, blank=True)
    # users.id of the staff member who created the login.
    created_by = models.BigIntegerField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        app_label = 'core'
        db_table = 'affiliate_managers'


class AffiliateManagerAssignment(models.Model):
    """One affiliate looked after by one manager.

    ``affiliate_id`` is unique, so an affiliate has at most one manager.

    It is a plain column rather than a ForeignKey on purpose. A ForeignKey would
    make ``affiliate.delete()`` read this table through Django's delete
    collector, so deleting any affiliate would fail on a database that has not
    had this table created yet. The database's own FK (``ON DELETE CASCADE``)
    removes the row instead. Same reasoning as ``AffiliateExtra``.
    """

    id = models.BigAutoField(primary_key=True)
    manager = models.ForeignKey(
        AffiliateManager,
        on_delete=models.CASCADE,
        db_column='manager_id',
        related_name='assignments',
    )
    affiliate_id = models.BigIntegerField(unique=True)
    # users.id of the staff member who made the assignment.
    assigned_by = models.BigIntegerField(null=True, blank=True)
    assigned_at = models.DateTimeField(default=timezone.now)

    class Meta:
        app_label = 'core'
        db_table = 'affiliate_manager_assignments'
