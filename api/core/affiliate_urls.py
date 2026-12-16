"""URL map for the affiliate program.

Mounted under ``/api/v1/`` *after* ``core.urls`` in ``config/urls.py``. Django
tries includes in order and falls through on no match, so ``core/urls.py``
itself needs no change at all.

Ordering note: every literal admin sub-path is listed before the
``<int:affiliate_id>`` pattern. The int converter would not match a word anyway,
but keeping literals first makes the intent obvious to the next reader.
"""

from django.urls import path

from core import affiliate_assignment_views as assignment
from core import affiliate_plus_views as plus
from core import affiliate_verification_views as verification
from core import affiliate_views as views

urlpatterns = [
    # --- Public: program info and applications ---
    path('affiliate/program', views.program_overview),
    path('affiliate/apply', views.apply),
    path('affiliate/apply/status', views.apply_status),

    # --- Public: authentication ---
    path('affiliate/auth/login', views.login),
    path('affiliate/auth/2fa', views.verify_two_factor),
    path('affiliate/auth/forgot', views.forgot_password),
    path('affiliate/auth/reset', views.reset_password),

    # --- Public: click tracking ---
    path('affiliate/track/resolve', views.track_resolve),

    # --- Portal: identity and dashboard ---
    path('affiliate/me', views.me),
    path('affiliate/dashboard', views.dashboard),
    path('affiliate/dashboard/chart', views.dashboard_chart),
    path('affiliate/activity', views.activity),

    # --- Portal: links and creatives ---
    path('affiliate/links', views.links),
    path('affiliate/links/create', views.links_create),
    path('affiliate/links/<int:link_id>', views.links_update),
    path('affiliate/landing-pages', views.landing_pages),
    path('affiliate/creatives', views.creatives),

    # --- Portal: referrals and network ---
    path('affiliate/referrals', views.referrals),
    path('affiliate/referrals/<int:referral_id>', views.referral_detail),
    path('affiliate/network', views.network),
    path('affiliate/network/invite', views.network_invite),

    # --- Portal: earnings, payouts, reports ---
    path('affiliate/earnings', views.earnings),
    path('affiliate/earnings/export', views.earnings_export),
    path('affiliate/payouts', views.payouts),
    path('affiliate/payouts/request', views.payouts_request),
    path('affiliate/payout-methods', views.payout_methods),
    path('affiliate/payout-methods/<int:method_id>', views.payout_method_detail),
    path('affiliate/reports', views.reports),
    path('affiliate/reports/export', views.reports_export),

    # --- Portal: profile and security ---
    path('affiliate/profile', views.profile),
    path('affiliate/profile/password', views.profile_password),
    path('affiliate/profile/2fa/setup', views.two_factor_setup),
    path('affiliate/profile/2fa/enable', views.two_factor_enable),
    path('affiliate/profile/2fa/disable', views.two_factor_disable),

    # --- Portal: notifications ---
    path('affiliate/notifications', views.notifications),
    path('affiliate/notifications/read-all', views.notifications_read_all),
    path('affiliate/notifications/clear', views.notifications_clear),
    path('affiliate/notifications/<int:notification_id>/read', views.notification_read),

    # --- Portal: onboarding ---
    path('affiliate/onboarding', views.onboarding),
    path('affiliate/onboarding/terms', views.onboarding_terms),
    path('affiliate/onboarding/payout', views.onboarding_payout),
    path('affiliate/onboarding/kyc', views.onboarding_kyc),
    path('affiliate/onboarding/complete', views.onboarding_complete),

    # --- Admin: applications ---
    path('admin/affiliates/applications', views.admin_applications),
    path('admin/affiliates/applications/<int:affiliate_id>/approve',
         views.admin_application_approve),
    path('admin/affiliates/applications/<int:affiliate_id>/reject',
         views.admin_application_reject),
    path('admin/affiliates/applications/<int:affiliate_id>/request-info',
         views.admin_application_request_info),

    # --- Admin: payouts, settings, fraud, audit, commission runs ---
    # All literal paths, kept above the <int:affiliate_id> pattern below.
    path('admin/affiliates/payouts', views.admin_payouts),
    path('admin/affiliates/payouts/bulk', views.admin_payouts_bulk),
    path('admin/affiliates/payouts/<int:payout_id>/approve', views.admin_payout_approve),
    path('admin/affiliates/payouts/<int:payout_id>/pay', views.admin_payout_pay),
    path('admin/affiliates/payouts/<int:payout_id>/reject', views.admin_payout_reject),
    path('admin/affiliates/ledger/<int:entry_id>/approve', views.admin_ledger_approve),
    path('admin/affiliates/ledger/<int:entry_id>/clawback', views.admin_ledger_clawback),
    path('admin/affiliates/settings', views.admin_settings),
    path('admin/affiliates/fraud-flags', views.admin_fraud_flags),
    path('admin/affiliates/fraud-flags/<int:flag_id>/resolve',
         views.admin_fraud_flag_resolve),
    path('admin/affiliates/audit', views.admin_audit),
    path('admin/affiliates/commissions/run', views.admin_commissions_run),
    path('admin/affiliates/commissions/runs', views.admin_commission_runs),

    # --- Portal extensions (core/affiliate_plus*.py). New paths only; nothing
    # --- above changes. `referrals/overview` and `referrals/export` are words,
    # --- so the `referrals/<int:referral_id>` route above can never match them.
    path('affiliate/sponsor', plus.sponsor),
    path('affiliate/program/extras', plus.programme_extras),
    path('affiliate/overview', plus.overview),
    path('affiliate/live', plus.live),
    path('affiliate/dashboard/players', plus.dashboard_players),
    # Transaction report: the affiliate's own players' deposits and withdrawals.
    path('affiliate/transactions', plus.transactions),
    path('affiliate/transactions/day', plus.transactions_day),
    path('affiliate/transactions/export', plus.transactions_export),
    path('affiliate/referrals/overview', plus.referrals_overview),
    path('affiliate/referrals/export', plus.referrals_export),
    path('affiliate/reports/insights', plus.reports_insights),
    path('affiliate/reports/insights/export', plus.reports_insights_export),
    path('affiliate/payouts/export', plus.payouts_export),
    path('affiliate/profile/extra', plus.profile_extra),
    # Commission statements: how each period's revenue share was worked out.
    path('affiliate/statements', plus.statements),
    path('affiliate/statements/<int:statement_id>', plus.statement_detail),

    # --- Admin: portal extensions (literal paths, above <int:affiliate_id>) ---
    path('admin/affiliates/ledger', plus.admin_ledger),
    path('admin/affiliates/ledger/export', plus.admin_ledger_export),
    path('admin/affiliates/ledger/bulk', plus.admin_ledger_bulk),
    path('admin/affiliates/ledger/<int:entry_id>/reject', plus.admin_ledger_reject),
    path('admin/affiliates/ledger/<int:entry_id>/edit', plus.admin_ledger_edit),
    path('admin/affiliates/tiers/recalculate', plus.admin_tiers_recalculate),
    path('admin/affiliates/payouts/export', plus.admin_payouts_export),

    # --- Admin: assigning players to affiliates (literal paths) ---
    path('admin/affiliates/player-assignments', assignment.history),
    path('admin/affiliates/player-assignments/search', assignment.search),
    path('admin/affiliates/player-assignments/players/<int:user_id>', assignment.player),

    # --- Admin: affiliate list and detail ---
    path('admin/affiliates', views.admin_affiliates),
    path('admin/affiliates/<int:affiliate_id>', views.admin_affiliate_detail),
    path('admin/affiliates/<int:affiliate_id>/performance', views.admin_affiliate_performance),
    path('admin/affiliates/<int:affiliate_id>/status', views.admin_affiliate_status),
    path('admin/affiliates/<int:affiliate_id>/password', views.admin_affiliate_password),
    path('admin/affiliates/<int:affiliate_id>/kyc/<int:doc_id>/review',
         views.admin_affiliate_kyc_review),
    path('admin/affiliates/<int:affiliate_id>/controls', plus.admin_affiliate_controls),
    path('admin/affiliates/<int:affiliate_id>/statements', plus.admin_affiliate_statements),
    path('admin/affiliates/<int:affiliate_id>/statements/<int:statement_id>',
         plus.admin_affiliate_statement_detail),
    # Commission verification: recalculated from raw activity vs the ledger.
    path('admin/affiliates/<int:affiliate_id>/verification', verification.verification),
    path('admin/affiliates/<int:affiliate_id>/verification/export',
         verification.verification_export),
]
