"""HTTP layer for Admin -> Affiliates -> Commission Verification.

Thin adapters over ``core.affiliate_verification``. Console only
(``@require_auth(['admin'])``), and the role grant is checked here as well as
in the UI: the page shows every player's money. Grants live on the
``affiliate_commission_verification`` module: ``view`` to open the page,
``export`` (on top of ``view``) to download it.
"""

from __future__ import annotations

from datetime import date

from django.db import DatabaseError
from django.http import HttpResponse, JsonResponse, StreamingHttpResponse
from django.views.decorators.http import require_http_methods

from core import affiliate_verification as svc
from core.admin_services import admin_has_grant
from core.middleware import require_auth
from core.schema_errors import is_missing_column_error

MODULE = 'affiliate_commission_verification'
XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'


def _date(request, name):
    value = (request.GET.get(name) or '').strip()
    if not value:
        return None
    try:
        return date.fromisoformat(value[:10])
    except ValueError:
        raise svc.VerificationError(f'"{value}" is not a date (use YYYY-MM-DD).')


def _report(request, affiliate_id, *permissions):
    """The verification, or the JsonResponse that explains why not."""
    for permission in permissions:
        if not admin_has_grant(request.auth.sub, MODULE, permission):
            return None, JsonResponse(
                {'error': 'Your role cannot do this on commission verification.'},
                status=403)
    try:
        report = svc.verify(affiliate_id, _date(request, 'from'), _date(request, 'to'))
    except LookupError as exc:
        return None, JsonResponse({'error': str(exc)}, status=404)
    except svc.VerificationError as exc:
        return None, JsonResponse({'error': str(exc)}, status=400)
    except DatabaseError as exc:
        if is_missing_column_error(exc):
            return None, JsonResponse(
                {'error': 'Affiliate data is not available in this database.'}, status=503)
        raise
    return report, None


@require_auth(['admin'])
@require_http_methods(['GET'])
def verification(request, affiliate_id):
    """GET ?from=YYYY-MM-DD&to=YYYY-MM-DD: the whole verification as JSON."""
    report, error = _report(request, affiliate_id, 'view')
    return error or JsonResponse(report)


@require_auth(['admin'])
@require_http_methods(['GET'])
def verification_export(request, affiliate_id):
    """The same verification as a download: an XLSX workbook (summary,
    players, periods, provider fees, ledger entries, other commission), or
    with ``format=csv`` the players sheet alone."""
    report, error = _report(request, affiliate_id, 'view', 'export')
    if error:
        return error

    from core import data_export

    a, r = report['affiliate'], report['range']
    code = ''.join(c for c in str(a['code'] or a['id']) if c.isalnum() or c in '-_')
    name = f"commission-verification-{code}-{r['from']}-to-{r['to']}"
    if (request.GET.get('format') or '').lower() == 'csv':
        header, rows = svc.player_table(report)
        response = StreamingHttpResponse(data_export.stream_csv(header, rows),
                                         content_type='text/csv')
        response['Content-Disposition'] = f'attachment; filename="{name}.csv"'
        return response
    response = HttpResponse(data_export.build_xlsx(svc.export_sheets(report)),
                            content_type=XLSX)
    response['Content-Disposition'] = f'attachment; filename="{name}.xlsx"'
    return response
