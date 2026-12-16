"""Staff assignment of players to affiliates.

A player normally keeps the affiliate whose link they signed up through, for
good (see ``AffiliateReferral``). This module lets console staff assign an
affiliate to a player who has none, move a player to another affiliate, or
remove the affiliate. Each change is one ``AffiliatePlayerAssignment`` row
recording when it happened, who made it and why.

How commission follows a change
-------------------------------
Commission is split at the moment of the change:

* the old affiliate keeps everything their player generated before it,
  including entries still pending approval: nothing already written moves;
* the new affiliate earns only on activity from that moment on;
* the CPA bounty belongs to whoever held the player at their first deposit
  (and, under qualification terms, when they qualified). It is never paid
  twice, and never paid for a player who had already deposited elsewhere.

The commission engine reads those rules from here: :func:`tenures_for_window`
says who held which player during a day, and :func:`held_by` who held one at a
given moment. Players never reassigned cost the engine one indexed query per
day and nothing more.

Players opened by an agent are refused: agent and affiliate are separate
channels, and the agent flow deliberately never runs affiliate attribution.
"""

from __future__ import annotations

import logging
from dataclasses import dataclass, replace
from datetime import datetime

from django.db import DatabaseError
from django.db.models import F, Q
from django.utils import timezone
from django.utils.dateparse import parse_datetime

from core import file_log_store
from core.affiliate_models import (Affiliate, AffiliateAuditLog,
                                   AffiliatePlayerAssignment, AffiliateReferral)
from core.affiliate_services import _dt_range, _iso, _parse_date, audit, notify
from core.models import Transaction, User, UserSetting
from core.schema_errors import is_missing_column_error
from tenants.state import tenant_atomic

logger = logging.getLogger('affiliate')

REASON_MIN_LENGTH = 3
REASON_MAX_LENGTH = 500
SEARCH_LIMIT = 20
HISTORY_LIMIT_MAX = 500


class AssignmentError(ValueError):
    """A refused request. ``status`` is the HTTP status the view answers with."""

    def __init__(self, message: str, status: int = 400):
        super().__init__(message)
        self.status = status


# ---------------------------------------------------------------------------
# Reading the history table, failing soft when it does not exist yet
# ---------------------------------------------------------------------------

def _read_rows(build) -> list | None:
    """``build(queryset)`` against the history table, or None with no table.

    A database that has not had ``ensure_affiliate_player_assignments`` run
    has no reassignments, so the commission engine carries on exactly as it
    did before this feature. Any other database error still raises: a lost
    connection must fail a commission run, not quietly skip the rules.
    """
    try:
        with tenant_atomic():
            return list(build(AffiliatePlayerAssignment.objects.all()))
    except DatabaseError as exc:
        if is_missing_column_error(exc):
            logger.warning('affiliate_player_assignments is missing; '
                           'run ensure_affiliate_player_assignments')
            return None
        raise


# ---------------------------------------------------------------------------
# Tenures: who held a player when
# ---------------------------------------------------------------------------

@dataclass(frozen=True)
class Tenure:
    """One stretch of time a player spent with one affiliate (or none).

    ``start``/``end`` are None for "since before any change" and "still
    holds". ``snapshot`` is the referral row's state when the tenure ended,
    which is what settles an affiliate's final hours after the row has moved
    on or been deleted.
    """

    affiliate_id: int | None
    referral_id: int | None
    start: datetime | None
    end: datetime | None
    snapshot: dict | None = None


def tenures_from_rows(rows) -> list[Tenure]:
    """Every tenure of one player, oldest first. ``rows`` are their changes,
    oldest first. The first tenure is the original attribution (or none)."""
    tenures = []
    previous = None
    for row in rows:
        tenures.append(Tenure(row.from_affiliate_id, row.referral_id, previous,
                              row.assigned_at, row.snapshot))
        previous = row.assigned_at
    if rows:
        last = rows[-1]
        tenures.append(Tenure(last.to_affiliate_id, last.referral_id, previous, None))
    return tenures


def _rows_by_user(rows) -> dict:
    out = {}
    for row in rows:
        out.setdefault(row.user_id, []).append(row)
    return out


def tenures_for_window(start, end) -> dict[int, list[Tenure]]:
    """Players whose affiliate changed at or after ``start``, mapped to their
    tenures with an affiliate that overlap ``[start, end)``, clipped to it.

    A player missing from the result was held all window by the affiliate on
    their current referral row, which is how the engine has always read it. A
    player present with an empty list was with no affiliate the whole window.
    """
    moved = _read_rows(lambda qs: qs.filter(assigned_at__gt=start)
                       .values_list('user_id', flat=True).distinct())
    if not moved:
        return {}
    rows = _read_rows(lambda qs: qs.filter(user_id__in=list(moved))
                      .order_by('user_id', 'assigned_at', 'id')) or []
    out = {}
    for user_id, user_rows in _rows_by_user(rows).items():
        clipped = []
        for tenure in tenures_from_rows(user_rows):
            if tenure.affiliate_id is None:
                continue
            begin = max(tenure.start, start) if tenure.start else start
            finish = min(tenure.end, end) if tenure.end else end
            if begin < finish:
                clipped.append(replace(tenure, start=begin, end=finish))
        out[user_id] = clipped
    return out


def reassigned_among(user_ids) -> set[int]:
    """Which of these players staff have ever assigned by hand."""
    user_ids = list(user_ids)
    if not user_ids:
        return set()
    rows = _read_rows(lambda qs: qs.filter(user_id__in=user_ids)
                      .values_list('user_id', flat=True).distinct())
    return set(rows or ())


def held_by(user_id: int, moment, affiliate_id: int) -> bool:
    """Whether ``affiliate_id`` held the player at ``moment``.

    A player with no history is held by their current referral's affiliate,
    which every caller has already matched, so that answers True.
    """
    if moment is None:
        return True
    rows = _read_rows(lambda qs: qs.filter(user_id=user_id).order_by('assigned_at', 'id'))
    if not rows:
        return True
    for tenure in tenures_from_rows(rows):
        if ((tenure.start is None or tenure.start <= moment)
                and (tenure.end is None or moment < tenure.end)):
            return tenure.affiliate_id == affiliate_id
    return False


def assignment_locked(user_id: int) -> bool:
    """True once staff have set this player's affiliate by hand.

    Tracking links then never attribute the player again, not even after
    staff removed the affiliate: the console's decision stands.
    """
    return bool(_read_rows(lambda qs: qs.filter(user_id=user_id)[:1]))


# ---------------------------------------------------------------------------
# Serializers
# ---------------------------------------------------------------------------

def _affiliate_brief(affiliate_id, affiliates: dict) -> dict | None:
    if not affiliate_id:
        return None
    row = affiliates.get(affiliate_id)
    if not row:
        # Deleted since. The id is still worth showing.
        return {'id': affiliate_id, 'code': None, 'name': f'Deleted affiliate #{affiliate_id}',
                'status': None}
    return {'id': row['id'], 'code': row['code'], 'name': row['name'],
            'status': row['status']}


def _affiliates_by_id(ids) -> dict:
    ids = {i for i in ids if i}
    if not ids:
        return {}
    return {
        row['id']: row
        for row in Affiliate.objects.filter(id__in=ids).values('id', 'code', 'name', 'status')
    }


def _action_of(row) -> str:
    if row.from_affiliate_id is None:
        return 'assigned'
    if row.to_affiliate_id is None:
        return 'removed'
    return 'changed'


def serialize_history(rows) -> list[dict]:
    rows = list(rows)
    affiliates = _affiliates_by_id(
        [r.from_affiliate_id for r in rows] + [r.to_affiliate_id for r in rows])
    players = {
        u['id']: u
        for u in User.objects.filter(id__in={r.user_id for r in rows})
        .values('id', 'username', 'full_name')
    }
    out = []
    for row in rows:
        player = players.get(row.user_id) or {}
        out.append({
            'id': row.id,
            'user_id': row.user_id,
            'username': player.get('username'),
            'full_name': player.get('full_name'),
            'action': _action_of(row),
            'from_affiliate': _affiliate_brief(row.from_affiliate_id, affiliates),
            'to_affiliate': _affiliate_brief(row.to_affiliate_id, affiliates),
            'assigned_at': _iso(row.assigned_at),
            'assigned_by': row.assigned_by,
            'assigned_by_label': row.assigned_by_label,
            'reason': row.reason,
            'ip_address': row.ip_address,
        })
    return out


def _player_brief(user: User, prefs: UserSetting | None, referral, affiliates: dict) -> dict:
    agent_id = prefs.agent_id if prefs else None
    return {
        'id': user.id,
        'username': user.username,
        'full_name': user.full_name,
        'phone': user.phone,
        'account_status': user.account_status,
        'created_at': _iso(user.created_at),
        'agent_id': agent_id,
        'assignable': not agent_id,
        'affiliate': _affiliate_brief(referral.affiliate_id if referral else None, affiliates),
    }


def _players():
    # Imported here: core.services is heavy and only these readers need it.
    from core.services import _player_users

    return _player_users()


# ---------------------------------------------------------------------------
# Console reads
# ---------------------------------------------------------------------------

def search_players(term: str | None, limit: int = SEARCH_LIMIT) -> list[dict]:
    """Players whose User ID is ``term`` or whose username contains it.

    Exact matches (the ID, then the whole username) come first, so typing a
    complete ID or username always puts that player at the top.
    """
    term = (term or '').strip()
    if not term:
        return []
    limit = max(1, min(int(limit or SEARCH_LIMIT), 50))
    players = _players()
    exact = []
    if term.isdigit():
        exact.extend(players.filter(id=int(term)))
    exact.extend(players.filter(username__iexact=term).exclude(id__in=[u.id for u in exact]))
    rest = list(
        players.filter(username__icontains=term)
        .exclude(id__in=[u.id for u in exact])
        .order_by('-id')[:max(0, limit - len(exact))]
    )
    users = (exact + rest)[:limit]
    if not users:
        return []
    ids = [u.id for u in users]
    prefs = {p.user_id: p for p in UserSetting.objects.filter(user_id__in=ids)}
    referrals = {r.user_id: r for r in AffiliateReferral.objects.filter(user_id__in=ids)}
    affiliates = _affiliates_by_id(r.affiliate_id for r in referrals.values())
    return [_player_brief(u, prefs.get(u.id), referrals.get(u.id), affiliates) for u in users]


def _get_player(user_id) -> User:
    try:
        user_id = int(user_id)
    except (TypeError, ValueError):
        raise AssignmentError('Player not found', 404)
    user = _players().filter(id=user_id).first()
    if not user:
        raise AssignmentError('Player not found', 404)
    return user


def get_player_assignment(user_id) -> dict:
    """One player, the affiliate they have now, how they got it, and every
    staff change to it, newest first."""
    user = _get_player(user_id)
    prefs = UserSetting.objects.filter(user_id=user.id).first()
    referral = AffiliateReferral.objects.filter(user_id=user.id).first()
    rows = AffiliatePlayerAssignment.objects.filter(user_id=user.id).order_by(
        '-assigned_at', '-id')
    history = serialize_history(rows)
    affiliates = _affiliates_by_id([referral.affiliate_id] if referral else [])

    # How the current affiliate came about: the latest staff change, or the
    # original tracking-link attribution when staff never touched it.
    source = None
    if referral:
        latest = history[0] if history else None
        if latest and latest['to_affiliate'] and latest['to_affiliate']['id'] == referral.affiliate_id:
            source = 'admin'
        else:
            source = 'tracking'
    return {
        'player': _player_brief(user, prefs, referral, affiliates),
        'attribution': {
            'source': source,
            'attributed_at': _iso(referral.attributed_at) if referral else None,
            'first_deposit_at': _iso(referral.first_deposit_at) if referral else None,
            'cpa_paid': bool(referral.cpa_paid) if referral else False,
        },
        'history': history,
    }


def list_history(*, q=None, affiliate_id=None, date_from=None, date_to=None,
                 limit=50, offset=0) -> dict:
    """Every staff change across all players, newest first."""
    qs = AffiliatePlayerAssignment.objects.all()
    term = (q or '').strip()
    if term:
        match = Q(user_id__in=User.objects.filter(
            Q(username__icontains=term) | Q(full_name__icontains=term)).values('id'))
        match |= Q(assigned_by_label__icontains=term) | Q(reason__icontains=term)
        if term.isdigit():
            match |= Q(user_id=int(term))
        qs = qs.filter(match)
    if affiliate_id not in (None, ''):
        try:
            aid = int(affiliate_id)
        except (TypeError, ValueError):
            raise AssignmentError('affiliateId must be a number')
        qs = qs.filter(Q(from_affiliate_id=aid) | Q(to_affiliate_id=aid))
    start = _parse_date(date_from)
    end = _parse_date(date_to)
    if start or end:
        begin, finish = _dt_range(start or end, end or start)
        qs = qs.filter(assigned_at__gte=begin, assigned_at__lt=finish)

    limit = max(1, min(int(limit or 50), HISTORY_LIMIT_MAX))
    offset = max(0, int(offset or 0))
    total = qs.count()
    rows = qs.order_by('-assigned_at', '-id')[offset:offset + limit]
    return {'records': serialize_history(rows), 'total': total,
            'limit': limit, 'offset': offset}


# ---------------------------------------------------------------------------
# The change itself
# ---------------------------------------------------------------------------

def _actor_label(admin_id) -> str:
    if not admin_id:
        return 'system'
    row = User.objects.filter(id=admin_id).values('username', 'full_name').first()
    if not row:
        return f'admin:{admin_id}'
    return row['username'] or row['full_name'] or f'admin:{admin_id}'


def _parse_target(affiliate_id) -> int | None:
    """None, '' and 'none' mean "no affiliate"; anything else must be an id."""
    if affiliate_id is None or str(affiliate_id).strip().lower() in ('', 'none', 'null'):
        return None
    try:
        return int(affiliate_id)
    except (TypeError, ValueError):
        raise AssignmentError('affiliateId must be an affiliate id, or null to remove')


def _snapshot(referral: AffiliateReferral) -> dict:
    """The referral row as it stood when its affiliate lost the player."""
    return {
        'status': referral.status,
        'attributed_at': _iso(referral.attributed_at),
        'qualified_at': _iso(referral.qualified_at),
        'first_deposit_at': _iso(referral.first_deposit_at),
        'cpa_paid': bool(referral.cpa_paid),
        'deposit_count': referral.deposit_count,
        'lifetime_deposits': str(referral.lifetime_deposits),
        'lifetime_ngr': str(referral.lifetime_ngr),
        'lifetime_commission': str(referral.lifetime_commission),
        'link_id': referral.link_id,
        'click_id': referral.click_id,
        'sub_id': referral.sub_id,
    }


def snapshot_datetime(snapshot: dict | None, key: str):
    value = (snapshot or {}).get(key)
    return parse_datetime(value) if value else None


def _create_referral(user_id: int, affiliate: Affiliate, now) -> AffiliateReferral:
    """A referral row for a player who had no affiliate.

    The player's real first deposit is copied in when they have one, so their
    next deposit is not mistaken for a first deposit and cannot earn a CPA
    bounty. Deposit count and total start at zero: like a tracked signup,
    only deposits made once attributed count towards qualification.
    """
    first = (
        Transaction.objects.filter(
            user_id=user_id,
            type=Transaction.TxType.DEPOSIT,
            status=Transaction.Status.COMPLETED,
        )
        .exclude(payment_method='agent_transfer')
        .order_by('updated_at', 'id')
        .values('id', 'amount', 'updated_at')
        .first()
    )
    return AffiliateReferral.objects.create(
        affiliate_id=affiliate.id,
        user_id=user_id,
        attributed_at=now,
        first_deposit_at=first['updated_at'] if first else None,
        first_deposit_amount=first['amount'] if first else 0,
        first_deposit_tx_id=first['id'] if first else None,
    )


def assign_affiliate(user_id, affiliate_id, *, admin_id, reason, ip=None) -> dict:
    """Assign, change, or remove (``affiliate_id`` None) a player's affiliate.

    Takes effect at once. Commission splits at this moment; see the module
    docstring. Returns the player's refreshed assignment view.
    """
    reason = (reason or '').strip()
    if len(reason) < REASON_MIN_LENGTH:
        raise AssignmentError('Enter a reason for this change (at least 3 characters)')
    if len(reason) > REASON_MAX_LENGTH:
        raise AssignmentError(f'Keep the reason under {REASON_MAX_LENGTH} characters')
    target_id = _parse_target(affiliate_id)
    admin_label = _actor_label(admin_id)

    with tenant_atomic():
        # Locking the player serialises two staff members changing the same
        # player at once: the second sees the first one's result.
        user = User.objects.select_for_update().filter(id=_get_player(user_id).id).first()
        prefs = UserSetting.objects.filter(user_id=user.id).first()
        if prefs and prefs.agent_id:
            raise AssignmentError(
                'This player was opened by an agent. Agent players cannot be given '
                'an affiliate.')

        referral = AffiliateReferral.objects.select_for_update().filter(
            user_id=user.id).first()
        current_id = referral.affiliate_id if referral else None

        target = None
        if target_id is not None:
            target = Affiliate.objects.filter(id=target_id).first()
            if not target:
                raise AssignmentError('Affiliate not found', 404)
            if target.status != Affiliate.Status.APPROVED or not target.is_active:
                raise AssignmentError(
                    f'Only approved, active affiliates can be assigned. {target.name} is '
                    f'{target.get_status_display().lower()}'
                    f'{"" if target.is_active else " and inactive"}.')
        if target_id == current_id:
            if target is None:
                raise AssignmentError('This player has no affiliate to remove')
            raise AssignmentError(f'This player is already assigned to {target.name}')

        now = timezone.now()
        snapshot = _snapshot(referral) if referral else None
        if referral is None:
            referral = _create_referral(user.id, target, now)
            referral_id = referral.id
        elif target is None:
            referral_id = referral.id
            AffiliateReferral.objects.filter(id=referral.id).delete()
        else:
            referral_id = referral.id
            # The lifetime NGR and commission figures were the old affiliate's
            # earnings from this player. The new one starts from zero; the old
            # figures stay in the history snapshot and the old ledger.
            AffiliateReferral.objects.filter(id=referral.id).update(
                affiliate_id=target.id, lifetime_ngr=0, lifetime_commission=0,
                updated_at=now,
            )

        if prefs:
            UserSetting.objects.filter(id=prefs.id).update(affiliate_id=target_id)
        else:
            UserSetting.objects.create(user_id=user.id, affiliate_id=target_id)
        if current_id:
            Affiliate.objects.filter(id=current_id, total_referrals__gt=0).update(
                total_referrals=F('total_referrals') - 1)
        if target:
            Affiliate.objects.filter(id=target.id).update(
                total_referrals=F('total_referrals') + 1)

        record = AffiliatePlayerAssignment.objects.create(
            user_id=user.id,
            referral_id=referral_id,
            from_affiliate_id=current_id,
            to_affiliate_id=target_id,
            assigned_at=now,
            assigned_by=admin_id,
            assigned_by_label=admin_label,
            reason=reason,
            ip_address=(ip or '')[:45] or None,
            snapshot=snapshot,
        )

    _after_change(record, user, admin_id, admin_label, ip)
    result = get_player_assignment(user.id)
    result['assignment'] = serialize_history([record])[0]
    return result


def _after_change(record, user, admin_id, admin_label, ip) -> None:
    """Audit trail and notifications. Best-effort: the change is committed."""
    player = user.username or f'#{user.id}'
    action = _action_of(record)
    target = f'user:{user.id}'
    details = {'user_id': user.id, 'from_affiliate_id': record.from_affiliate_id,
               'to_affiliate_id': record.to_affiliate_id, 'reason': record.reason,
               'assignment_id': record.id}
    when = timezone.localtime(record.assigned_at).strftime('%d-%m-%Y %I:%M %p')

    if record.from_affiliate_id:
        audit(record.from_affiliate_id, AffiliateAuditLog.ActorType.STAFF,
              'referral.removed' if action == 'removed' else 'referral.reassigned_out',
              actor_id=admin_id, actor_label=admin_label, target=target, ip=ip,
              before={'affiliate_id': record.from_affiliate_id}, after=details)
        notify(record.from_affiliate_id, 'referral', 'Player moved',
               f'Player {player} was moved off your account by the admin team. '
               f'Commission earned before {when} stays with you.',
               {'user_id': user.id})
    if record.to_affiliate_id:
        audit(record.to_affiliate_id, AffiliateAuditLog.ActorType.STAFF,
              'referral.assigned' if action == 'assigned' else 'referral.reassigned_in',
              actor_id=admin_id, actor_label=admin_label, target=target, ip=ip,
              before={'affiliate_id': record.from_affiliate_id}, after=details)
        notify(record.to_affiliate_id, 'referral', 'Player assigned',
               f'Player {player} was assigned to your account by the admin team. '
               f'You earn commission on their activity from {when}.',
               {'user_id': user.id})
    try:
        file_log_store.append(file_log_store.ADMIN_AUDIT, {
            'admin_id': admin_id,
            'action': f'player.affiliate_{action}',
            'entity_type': 'user',
            'entity_id': user.id,
            'before_value': {'affiliate_id': record.from_affiliate_id},
            'after_value': details,
            'ip_address': ip,
        })
    except Exception:
        logger.exception('admin audit write failed for affiliate assignment %s', record.id)
