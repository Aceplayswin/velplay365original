"""URL map for affiliate managers.

Mounted under ``/api/v1/`` in ``config/urls.py``, after the other includes. Every
path here is prefixed ``affiliate-manager/`` (the panel) or
``admin/affiliate-managers`` (the staff console), so nothing shadows them.
"""

from django.urls import path

from core import affiliate_manager_views as views

urlpatterns = [
    # --- Panel ---
    path('affiliate-manager/auth/login', views.login),
    path('affiliate-manager/me', views.me),
    path('affiliate-manager/profile/password', views.change_password),
    path('affiliate-manager/invite-link', views.invite_link),
    path('affiliate-manager/dashboard', views.dashboard),
    path('affiliate-manager/affiliates', views.affiliates),
    path('affiliate-manager/affiliates/<int:affiliate_id>', views.affiliate_detail),
    path('affiliate-manager/affiliates/<int:affiliate_id>/performance',
         views.affiliate_performance),
    path('affiliate-manager/affiliates/<int:affiliate_id>/<str:kind>',
         views.affiliate_activity),

    # --- Staff console ---
    path('admin/affiliate-managers', views.admin_managers),
    path('admin/affiliate-managers/assignable', views.admin_assignable),
    path('admin/affiliate-managers/<int:manager_id>', views.admin_manager_detail),
    path('admin/affiliate-managers/<int:manager_id>/password', views.admin_manager_password),
    path('admin/affiliate-managers/<int:manager_id>/affiliates', views.admin_manager_affiliates),
]
