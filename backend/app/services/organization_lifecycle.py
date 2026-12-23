"""Membership transitions. Callers lock the organization before changing its roster."""

from uuid import UUID

from sqlalchemy import delete, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.timezone import now_utc
from app.models.groups import ProjectMember, TeamMember
from app.models.space_work import WorkItem
from app.models.workspace import Membership, Organization, OrganizationEvent, WorkspaceInvitation
from app.models.workspace_report import WorkspaceReport
from app.services.record_collaboration import remove_grants


def log_event(db: AsyncSession, workspace_id: UUID, actor_id: UUID, action: str, target_id: UUID,
              *, old_role: str | None = None, new_role: str | None = None):
    db.add(OrganizationEvent(
        workspace_id=workspace_id, actor_id=actor_id, target_id=target_id, action=action,
        old_role=old_role, new_role=new_role, created_at=now_utc(),
    ))


async def log_member_action(db: AsyncSession, member: Membership, action: str):
    # Never copy report contents, token values or personal activity to installation logs.
    if await db.get(Organization, member.workspace_id):
        log_event(db, member.workspace_id, member.user_id, action, member.user_id)


async def cancel_invitations(db: AsyncSession, membership: Membership):
    await db.execute(update(WorkspaceInvitation).where(
        WorkspaceInvitation.workspace_id == membership.workspace_id,
        WorkspaceInvitation.issued_by == membership.user_id,
        WorkspaceInvitation.consumed_at.is_(None),
    ).values(consumed_at=now_utc()))


async def clear_access(db: AsyncSession, membership: Membership):
    # Also run on re-entry: pre-0036 removals left group and task links behind.
    membership.notify_in_app = True
    membership.notify_email = membership.notify_webhook = False
    space, user = membership.workspace_id, membership.user_id
    # Rejoining reuses the same membership ID, not the previous reports.
    await db.execute(update(WorkspaceReport).where(
        WorkspaceReport.membership_id == membership.id, WorkspaceReport.invalidated_at.is_(None),
    ).values(invalidated_at=now_utc()))
    await cancel_invitations(db, membership)
    for roster in (TeamMember, ProjectMember):
        await db.execute(delete(roster).where(roster.workspace_id == space, roster.user_id == user))
    await remove_grants(db, space, user_id=user)
    await db.execute(update(WorkItem).where(
        WorkItem.workspace_id == space, WorkItem.kind == "task", WorkItem.recipient_id == user,
    ).values(visibility="private", recipient_id=None))
    await db.execute(update(WorkItem).where(
        WorkItem.workspace_id == space, WorkItem.creator_membership_id == membership.id,
        WorkItem.creator_access.is_(True),
    ).values(creator_access=False))


async def depart(db: AsyncSession, member: Membership, actor_id: UUID):
    await clear_access(db, member)
    member.state = "revoked"
    action = "left" if member.user_id == actor_id else "removed"
    log_event(db, member.workspace_id, actor_id, action, member.user_id, old_role=member.role)
