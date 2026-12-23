"""Common workspace authorization and creation boundaries."""

import uuid

from fastapi import HTTPException
from sqlalchemy import or_, select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import get_settings
from app.core.timezone import now_utc
from app.models.user import STATUS_ACTIVE, User
from app.models.workspace import Membership, Organization, PersonalWorkspace, Workspace

INVITER_ROLES = ("owner", "admin")


async def ensure_personal(db: AsyncSession, user: User) -> Workspace:
    existing = await db.scalar(
        select(Workspace).join(PersonalWorkspace, PersonalWorkspace.workspace_id == Workspace.id)
        .where(PersonalWorkspace.owner_user_id == user.id)
    )
    if existing is not None:
        return existing
    # The stable ID makes repeated provisioning of the same user safe.
    await db.execute(insert(Workspace).values(
        id=user.id, kind="personal", name="개인 공간", timezone=get_settings().tz_business,
    ).on_conflict_do_nothing(index_elements=[Workspace.id]))
    await db.execute(insert(PersonalWorkspace).values(
        workspace_id=user.id, owner_user_id=user.id,
    ).on_conflict_do_nothing(index_elements=[PersonalWorkspace.owner_user_id]))
    await db.execute(insert(Membership).values(
        id=user.id, workspace_id=user.id, user_id=user.id, role="owner",
    ).on_conflict_do_nothing(index_elements=[Membership.workspace_id, Membership.user_id]))
    return await db.get_one(Workspace, user.id)


def membership_is_current():
    return (
        Membership.state == "active",
        or_(Membership.expires_at.is_(None), Membership.expires_at > now_utc()),
        User.status == STATUS_ACTIVE,
    )


def membership_scope():
    owns_personal = select(PersonalWorkspace.workspace_id).where(
        PersonalWorkspace.workspace_id == Membership.workspace_id,
        PersonalWorkspace.owner_user_id == Membership.user_id,
    ).exists()
    return or_(Workspace.kind == "organization", owns_personal)


async def require_membership(
    db: AsyncSession, workspace_id: uuid.UUID, user_id: uuid.UUID, *, for_update: bool = False,
) -> Membership:
    stmt = (
        select(Membership).join(Workspace, Workspace.id == Membership.workspace_id).join(User, User.id == Membership.user_id)
        .where(Membership.workspace_id == workspace_id, Membership.user_id == user_id,
               *membership_is_current(), membership_scope())
    )
    if for_update:
        stmt = stmt.with_for_update(of=Membership).execution_options(populate_existing=True)
    membership = await db.scalar(stmt)
    if membership is None:
        raise HTTPException(404, "공간을 찾을 수 없습니다.")
    return membership


async def lock_organization(db: AsyncSession, workspace_id: uuid.UUID) -> Workspace:
    row = await db.scalar(
        select(Workspace).join(Organization, Organization.workspace_id == Workspace.id)
        .where(Workspace.id == workspace_id).with_for_update(of=Workspace)
    )
    if row is None:
        raise HTTPException(404, "공간을 찾을 수 없습니다.")
    return row
