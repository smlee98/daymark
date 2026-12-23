"""Fail closed for unscoped legacy tools; never infer a destination organization."""

from sqlalchemy import and_, or_, select
from sqlalchemy.orm import aliased

from app.core.timezone import now_utc
from app.models.migration_map import MigrationMap
from app.models.space_work import WorkItem
from app.models.user import User
from app.models.workspace import Membership, Organization


def _organization_users():
    # Include former members: leaving must not make global exports visible again.
    return select(Membership.user_id).join(Organization, Organization.workspace_id == Membership.workspace_id)


def legacy_user_ids():
    """Old reports/DOCX have no source manifest. A single move invalidates the whole user's archive."""
    migrated = (
        select(Membership.user_id).join(WorkItem, WorkItem.creator_membership_id == Membership.id)
        .join(MigrationMap, MigrationMap.work_item_id == WorkItem.id)
        .where(MigrationMap.state == "mapped")
    )
    return select(User.id).where(User.id.not_in(_organization_users()), User.id.not_in(migrated))


def legacy_peer_ids(actor_id):
    """Legacy share picker and POST must agree, including after membership removal."""
    actor, peer = aliased(Membership), aliased(Membership)
    now = now_utc()

    def active(m):
        return and_(m.state == "active", m.role != "guest", or_(m.expires_at.is_(None), m.expires_at > now))

    common = (
        select(peer.user_id).select_from(actor).join(Organization, Organization.workspace_id == actor.workspace_id)
        .join(peer, peer.workspace_id == actor.workspace_id)
        .where(actor.user_id == actor_id, active(actor), active(peer))
    )
    standalone = ~select(Membership.id).join(
        Organization, Organization.workspace_id == Membership.workspace_id,
    ).where(Membership.user_id == actor_id).exists()
    return select(User.id).where(User.id != actor_id, or_(
        User.id.in_(common), and_(standalone, User.id.not_in(_organization_users())),
    ))
