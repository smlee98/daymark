"""Shared authorization for every workspace work type."""

from typing import Literal
from uuid import UUID

from fastapi import HTTPException
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.groups import ProjectMember, TeamMember
from app.models.space_work import RecordRecipient, WorkItem
from app.models.workspace import Membership, Workspace
from app.services.workspaces import lock_organization, require_membership


class RelatedWork(BaseModel, extra="forbid"):
    id: UUID
    kind: Literal["task", "issue", "summary"]


class WorkScope(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True, extra="forbid")
    visibility: Literal["private", "user", "team", "project", "organization"] = "private"
    target_id: UUID | None = None
    collection_id: UUID | None = None
    related: list[RelatedWork] = Field(default_factory=list, max_length=30)


def visible_to(member: Membership):
    # Both the workspace and the current participant must match; never snapshot a team roster.
    owns = WorkItem.creator_is(member.id)
    project = select(ProjectMember.user_id).where(
        ProjectMember.workspace_id == member.workspace_id,
        ProjectMember.project_id == WorkItem.project_id, ProjectMember.user_id == member.user_id,
    ).exists()
    if member.role == "guest":
        return project
    team = select(TeamMember.user_id).where(
        TeamMember.workspace_id == member.workspace_id,
        TeamMember.team_id == WorkItem.team_id, TeamMember.user_id == member.user_id,
    ).exists()
    direct = select(RecordRecipient.user_id).where(
        RecordRecipient.workspace_id == member.workspace_id, RecordRecipient.work_item_id == WorkItem.id,
        RecordRecipient.user_id == member.user_id, RecordRecipient.hidden.is_(False),
    ).exists()
    return or_(owns, WorkItem.visibility == "organization", WorkItem.recipient_id == member.user_id,
               (WorkItem.visibility == "user") & (WorkItem.kind != "task") & direct, team, project)


async def creation_member(db: AsyncSession, workspace_id: UUID, user_id: UUID, body: WorkScope) -> Membership:
    # Targeted writes and departures must lock the organization before any member.
    if body.visibility == "user":
        await lock_organization(db, workspace_id)
    return await require_membership(db, workspace_id, user_id, for_update=True)


async def new_item(db: AsyncSession, member: Membership, kind: str, body: WorkScope,
                   *, imported_share: bool = False, hidden: bool = False) -> WorkItem:
    workspace_id = member.workspace_id
    workspace = await db.get(Workspace, workspace_id)
    scope, target = body.visibility, body.target_id
    if member.role == "guest" or (workspace.kind == "personal" and scope != "private"):
        raise HTTPException(403, "이 공간에서 지원하지 않는 공개 범위입니다.")
    if (scope in {"team", "project", "user"}) != (target is not None):
        raise HTTPException(400, "공개 대상과 범위를 확인해 주세요.")
    if scope == "user":
        if kind != "task" and target == member.user_id:
            raise HTTPException(400, "본인에게 공유할 수 없습니다.")
        recipient = await require_membership(db, workspace_id, target)
        if recipient.role == "guest":
            raise HTTPException(403, "게스트는 프로젝트를 통해서만 참여할 수 있습니다.")
    if scope in {"team", "project"}:
        roster = TeamMember if scope == "team" else ProjectMember
        if not await db.get(roster, (workspace_id, target, member.user_id)):
            raise HTTPException(403, "참여 중인 팀 또는 프로젝트만 선택할 수 있습니다.")
    item = WorkItem(
        workspace_id=workspace_id, creator_membership_id=member.id, kind=kind, visibility=scope,
        recipient_id=target if scope == "user" and kind == "task" else None, team_id=target if scope == "team" else None,
        project_id=target if scope == "project" else None,
    )
    await assign_collection(db, member, item, body.collection_id)
    db.add(item)
    await db.flush()
    if scope == "user" and kind != "task":
        db.add(RecordRecipient(workspace_id=workspace_id, work_item_id=item.id, user_id=target,
                               can_complete=imported_share, hidden=hidden))
    return item

async def assign_collection(db: AsyncSession, member: Membership, item: WorkItem, collection_id: UUID | None):
    if collection_id is not None:
        if not await db.get(ProjectMember, (member.workspace_id, collection_id, member.user_id)):
            raise HTTPException(404, "참여 중인 프로젝트를 찾을 수 없습니다.")
    item.collection_id = collection_id
