"""Personal and organization spaces with no installation-wide membership bypass."""

import datetime as dt
import re
import secrets
import uuid
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, HTTPException, Response
from pydantic import BaseModel, SecretStr, StringConstraints
from sqlalchemy import select, update
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import aliased

from app.config import get_settings
from app.core.deps import get_current_user
from app.core.ratelimit import rate_limit
from app.core.timezone import now_utc
from app.db import get_db
from app.models.user import STATUS_ACTIVE, User
from app.models.workspace import Membership, Organization, OrganizationEvent, Workspace, WorkspaceInvitation
from app.schemas.auth import LoginId
from app.services.account_codes import code_digest
from app.services.organization_lifecycle import cancel_invitations, clear_access, depart, log_event
from app.services.shares import has_legacy_archive
from app.services.workspaces import (
    INVITER_ROLES, ensure_personal, lock_organization, membership_is_current,
    membership_scope, require_membership,
)

router = APIRouter(prefix="/api/workspaces", tags=["workspaces"])
_invitation_limit = Depends(rate_limit(max_calls=25, window=60.0))


class WorkspaceIn(BaseModel):
    name: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=100, pattern=r"^[^\x00]+$")]


class WorkspaceOut(BaseModel):
    id: uuid.UUID
    kind: Literal["personal", "organization"]
    name: str
    role: str
    has_archive: bool = False


class MemberOut(BaseModel):
    user_id: uuid.UUID
    name: str
    role: str


class InviteIn(BaseModel):
    login_id: LoginId


class InviteOut(BaseModel):
    code: str
    expires_at: dt.datetime


class JoinIn(BaseModel):
    code: SecretStr


class RoleIn(BaseModel):
    role: Literal["member", "admin"]


class TransferIn(BaseModel):
    user_id: uuid.UUID


def _summary(workspace: Workspace, role: str) -> WorkspaceOut:
    return WorkspaceOut(id=workspace.id, kind=workspace.kind, name=workspace.name, role=role)


@router.get("", response_model=list[WorkspaceOut])
async def list_workspaces(
    actor: User = Depends(get_current_user), db: AsyncSession = Depends(get_db),
) -> list[WorkspaceOut]:
    await ensure_personal(db, actor)
    rows = (await db.execute(
        select(Workspace, Membership.role)
        .join(Membership, Membership.workspace_id == Workspace.id).join(User, User.id == Membership.user_id)
        .where(Membership.user_id == actor.id, *membership_is_current(), membership_scope())
        .order_by((Workspace.kind == "personal").desc(), Workspace.name, Workspace.id)
    )).all()
    result = [_summary(workspace, role) for workspace, role in rows]
    for entry in result:
        if entry.kind == "personal":
            entry.has_archive = await has_legacy_archive(db, actor.id)
    await db.commit()
    return result


@router.post("", response_model=WorkspaceOut, status_code=201)
async def create_organization(
    body: WorkspaceIn, actor: User = Depends(get_current_user), db: AsyncSession = Depends(get_db),
) -> WorkspaceOut:
    row = Workspace(kind="organization", name=body.name, timezone=get_settings().tz_business)
    db.add(row)
    await db.flush()
    db.add_all([
        Organization(workspace_id=row.id),
        Membership(workspace_id=row.id, user_id=actor.id, role="owner"),
    ])
    await db.flush()
    log_event(db, row.id, actor.id, "created", actor.id, new_role="owner")
    await db.commit()
    return _summary(row, "owner")


@router.get("/{workspace_id}/members", response_model=list[MemberOut])
async def list_members(
    workspace_id: uuid.UUID, actor: User = Depends(get_current_user), db: AsyncSession = Depends(get_db),
) -> list[MemberOut]:
    actor_membership = await require_membership(db, workspace_id, actor.id)
    if actor_membership.role == "guest":
        return []
    # The read itself also checks the actor; a concurrent removal cannot expose a roster.
    actor_is_current = (
        select(Membership.id).join(User, User.id == Membership.user_id)
        .where(Membership.id == actor_membership.id, *membership_is_current()).correlate(None).exists()
    )
    rows = (await db.execute(
        select(Membership.user_id, User.name, Membership.role)
        .join(User, User.id == Membership.user_id).join(Workspace, Workspace.id == Membership.workspace_id)
        .where(Membership.workspace_id == workspace_id, *membership_is_current(),
               membership_scope(), actor_is_current)
        .order_by(User.name, User.id)
    )).all()
    return [MemberOut(user_id=user_id, name=name, role=role) for user_id, name, role in rows]


async def _manager(db: AsyncSession, workspace_id: uuid.UUID, user_id: uuid.UUID) -> Membership:
    await lock_organization(db, workspace_id)
    membership = await require_membership(db, workspace_id, user_id, for_update=True)
    if membership.role not in INVITER_ROLES:
        raise HTTPException(403, "조직 관리 권한이 필요합니다.")
    return membership


@router.post("/{workspace_id}/invitations", response_model=InviteOut, status_code=201, dependencies=[_invitation_limit])
async def invite_member(
    workspace_id: uuid.UUID, body: InviteIn, response: Response,
    actor: User = Depends(get_current_user), db: AsyncSession = Depends(get_db),
) -> InviteOut:
    await _manager(db, workspace_id, actor.id)
    target = await db.scalar(select(User.id).where(User.login_id == body.login_id, User.status == STATUS_ACTIVE))
    if target is None:
        raise HTTPException(404, "초대할 활성 계정을 찾을 수 없습니다.")
    previous = await db.scalar(select(Membership).where(
        Membership.workspace_id == workspace_id, Membership.user_id == target,
    ))
    if previous and previous.state != "revoked":
        raise HTTPException(409, "이미 등록된 구성원에게는 초대할 수 없습니다.")
    if previous and previous.role not in ("admin", "member"):
        raise HTTPException(409, "이전 역할은 일반 구성원 재초대를 지원하지 않습니다.")

    now = now_utc()
    raw = secrets.token_urlsafe(32)
    expires_at = now + dt.timedelta(days=1)
    await db.execute(
        update(WorkspaceInvitation)
        .where(WorkspaceInvitation.workspace_id == workspace_id,
               WorkspaceInvitation.target_user_id == target, WorkspaceInvitation.consumed_at.is_(None))
        .values(consumed_at=now)
    )
    db.add(WorkspaceInvitation(
        code_hash=code_digest(raw), workspace_id=workspace_id, issued_by=actor.id,
        target_user_id=target, expires_at=expires_at,
    ))
    log_event(db, workspace_id, actor.id, "reinvited" if previous else "invited", target)
    await db.commit()
    response.headers["Cache-Control"] = "no-store"
    return InviteOut(code=raw, expires_at=expires_at)


def _invalid_invite() -> HTTPException:
    return HTTPException(400, "초대 코드를 사용할 수 없습니다.")


@router.post("/join", response_model=WorkspaceOut, dependencies=[_invitation_limit])
async def join_workspace(
    body: JoinIn, actor: User = Depends(get_current_user), db: AsyncSession = Depends(get_db),
) -> WorkspaceOut:
    raw = body.code.get_secret_value().strip()
    if not re.fullmatch(r"[A-Za-z0-9_-]{43}", raw):
        raise _invalid_invite()
    digest = code_digest(raw)
    workspace_id = await db.scalar(select(WorkspaceInvitation.workspace_id).where(
        WorkspaceInvitation.code_hash == digest, WorkspaceInvitation.target_user_id == actor.id,
        WorkspaceInvitation.consumed_at.is_(None), WorkspaceInvitation.expires_at > now_utc(),
    ))
    if workspace_id is None:
        raise _invalid_invite()
    row = await lock_organization(db, workspace_id)
    now = now_utc()
    issuer = await db.scalar(
        update(WorkspaceInvitation).where(
            WorkspaceInvitation.code_hash == digest, WorkspaceInvitation.target_user_id == actor.id,
            WorkspaceInvitation.consumed_at.is_(None), WorkspaceInvitation.expires_at > now,
        ).values(consumed_at=now).returning(WorkspaceInvitation.issued_by)
    )
    if issuer is None:
        raise _invalid_invite()
    try:
        membership = await require_membership(db, workspace_id, issuer)
    except HTTPException:
        raise _invalid_invite() from None
    if membership.role not in INVITER_ROLES:
        raise _invalid_invite()
    previous = await db.scalar(select(Membership).where(
        Membership.workspace_id == workspace_id, Membership.user_id == actor.id,
    ).with_for_update())
    if previous:
        if previous.state != "revoked" or previous.role not in ("member", "admin"):
            raise _invalid_invite()
        await clear_access(db, previous)
        previous.role, previous.state, previous.expires_at = "member", "active", None
    else:
        db.add(Membership(workspace_id=workspace_id, user_id=actor.id, role="member"))
    await db.flush()
    log_event(db, workspace_id, actor.id, "rejoined" if previous else "joined", actor.id, new_role="member")
    await db.commit()
    return _summary(row, "member")


@router.delete("/{workspace_id}/members/{user_id}", status_code=204)
async def remove_member(
    workspace_id: uuid.UUID, user_id: uuid.UUID,
    actor: User = Depends(get_current_user), db: AsyncSession = Depends(get_db),
) -> Response:
    await _manager(db, workspace_id, actor.id)
    member = await require_membership(db, workspace_id, user_id, for_update=True)
    if member.role not in ("member", "guest"):
        raise HTTPException(403, "일반 구성원만 제거할 수 있습니다.")
    await depart(db, member, actor.id)
    await db.commit()
    return Response(status_code=204)


async def _owner_and_target(db, workspace_id, actor_id, target_id):
    owner = await _manager(db, workspace_id, actor_id)
    if owner.role != "owner" or target_id == actor_id:
        raise HTTPException(403, "조직 소유자만 다른 구성원의 역할을 변경할 수 있습니다.")
    target = await require_membership(db, workspace_id, target_id, for_update=True)
    if target.role not in ("member", "admin"):
        raise HTTPException(403, "일반 구성원과 관리자만 변경할 수 있습니다.")
    return owner, target


@router.patch("/{workspace_id}/members/{user_id}/role", status_code=204)
async def change_role(workspace_id: uuid.UUID, user_id: uuid.UUID, body: RoleIn,
                      actor: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)) -> Response:
    _, target = await _owner_and_target(db, workspace_id, actor.id, user_id)
    if target.role != body.role:
        if body.role == "member":
            await cancel_invitations(db, target)
        log_event(db, workspace_id, actor.id, "role_changed", user_id, old_role=target.role, new_role=body.role)
        target.role = body.role
        await db.commit()
    return Response(status_code=204)


@router.post("/{workspace_id}/ownership", status_code=204)
async def transfer_ownership(workspace_id: uuid.UUID, body: TransferIn, actor: User = Depends(get_current_user),
                             db: AsyncSession = Depends(get_db)) -> Response:
    owner, target = await _owner_and_target(db, workspace_id, actor.id, body.user_id)
    if target.expires_at is not None:
        raise HTTPException(409, "참여 기한이 설정된 구성원에게는 소유권을 이전할 수 없습니다.")
    await cancel_invitations(db, owner)
    owner.role = "member"
    # Release the unique owner slot within the same transaction, never between commits.
    await db.flush()
    log_event(db, workspace_id, actor.id, "ownership_transferred", target.user_id,
              old_role=target.role, new_role="owner")
    target.role = "owner"
    await db.commit()
    return Response(status_code=204)


@router.post("/{workspace_id}/leave", status_code=204)
async def leave(workspace_id: uuid.UUID, actor: User = Depends(get_current_user),
                db: AsyncSession = Depends(get_db)) -> Response:
    await lock_organization(db, workspace_id)
    member = await require_membership(db, workspace_id, actor.id, for_update=True)
    if member.role == "owner":
        raise HTTPException(409, "다른 구성원에게 소유권을 이전한 뒤 탈퇴해 주세요.")
    await depart(db, member, actor.id)
    await db.commit()
    return Response(status_code=204)


@router.get("/{workspace_id}/audit")
async def audit(workspace_id: uuid.UUID, response: Response, actor: User = Depends(get_current_user),
                db: AsyncSession = Depends(get_db)):
    await _manager(db, workspace_id, actor.id)
    response.headers["Cache-Control"] = "no-store"
    event, target = OrganizationEvent, aliased(User)
    stmt = (
        select(event.id, event.action, event.actor_id, User.name.label("actor_name"),
               event.target_id, target.name.label("target_name"), event.old_role, event.new_role, event.created_at)
        .select_from(event).join(User, User.id == event.actor_id).join(target, target.id == event.target_id)
        .where(event.workspace_id == workspace_id)
        .order_by(event.created_at.desc(), event.id.desc()).limit(100)
    )
    return [dict(row) for row in (await db.execute(stmt)).mappings()]
