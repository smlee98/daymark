"""Workspace-scoped groups; organization membership alone does not grant participation."""

import uuid
from datetime import date
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, HTTPException, Response
from pydantic import BaseModel, StringConstraints, model_validator
from sqlalchemy import and_, delete, or_, select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.deps import get_current_user
from app.db import get_db
from app.models.groups import Project, ProjectMember, Team, TeamMember
from app.models.user import User
from app.models.workspace import Membership, Workspace
from app.services.workspaces import membership_is_current, require_membership

router = APIRouter(prefix="/api/workspaces", tags=["workspace-groups"])
GroupKind = Literal["teams", "projects"]
_MODELS = {
    "teams": (Team, TeamMember, TeamMember.team_id),
    "projects": (Project, ProjectMember, ProjectMember.project_id),
}
_MANAGERS = {"owner", "admin"}


GroupName = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=100, pattern=r"^[^\x00]+$")]
ProjectStatus = Literal["planned", "active", "completed"]
ProjectDescription = Annotated[str, StringConstraints(max_length=2000, pattern=r"^[^\x00]*$")]


class GroupIn(BaseModel):
    name: GroupName


class GroupOut(BaseModel):
    id: uuid.UUID
    name: str
    user_ids: list[uuid.UUID]


class ProjectIn(GroupIn):
    description: ProjectDescription | None = None
    status: ProjectStatus = "active"
    start_date: date | None = None
    due_date: date | None = None

    @model_validator(mode="after")
    def check_dates(self):
        if self.start_date is not None and self.due_date is not None and self.start_date > self.due_date:
            raise ValueError("마감일은 시작일보다 빠를 수 없어요.")
        return self


class ProjectPatch(BaseModel, extra="forbid"):
    name: GroupName | None = None
    description: ProjectDescription | None = None
    status: ProjectStatus | None = None
    start_date: date | None = None
    due_date: date | None = None

    @model_validator(mode="after")
    def check_fields(self):
        fields = self.model_fields_set
        if not fields or any(getattr(self, name) is None for name in {"name", "status"} & fields):
            raise ValueError("변경할 프로젝트 속성을 확인해 주세요.")
        return self


class ProjectOut(ProjectIn, GroupOut):
    pass


def _out(kind, group, user_ids):
    fields = dict(id=group.id, name=group.name, user_ids=user_ids)
    if kind == "projects":
        return ProjectOut(**fields, status=group.status, description=group.description,
                          start_date=group.start_date, due_date=group.due_date)
    return GroupOut(**fields)


async def _scope(
    db: AsyncSession, workspace_id: uuid.UUID, user_id: uuid.UUID, kind: GroupKind,
    *, write: bool = False,
) -> Membership:
    member = await require_membership(db, workspace_id, user_id)
    if write and member.role not in _MANAGERS:
        raise HTTPException(403, "공간 관리자만 변경할 수 있습니다.")
    stmt = select(Workspace.kind).where(Workspace.id == workspace_id)
    workspace_kind = await db.scalar(stmt.with_for_update() if write else stmt)
    if workspace_kind is None or (kind == "teams" and workspace_kind != "organization"):
        raise HTTPException(404, "이 공간에서 사용할 수 없는 항목입니다.")
    if write:
        # Organization-role mutations also lock Workspace first.
        member = await require_membership(db, workspace_id, user_id, for_update=True)
        if member.role not in _MANAGERS:
            raise HTTPException(403, "공간 관리자만 변경할 수 있습니다.")
    return member


async def groups(
    workspace_id: uuid.UUID, kind: GroupKind,
    actor: User = Depends(get_current_user), db: AsyncSession = Depends(get_db),
):
    await _scope(db, workspace_id, actor.id, kind)
    group, link, link_group_id = _MODELS[kind]
    active_roster = (
        select(link_group_id.label("group_id"), link.user_id)
        .join(Membership, and_(Membership.workspace_id == link.workspace_id, Membership.user_id == link.user_id))
        .join(User, User.id == link.user_id)
        .where(
            link.workspace_id == workspace_id, *membership_is_current(),
        )
        .subquery()
    )
    # Use the current membership in the data statement, not the prior role snapshot.
    viewer_role = (
        select(Membership.role).join(User, User.id == Membership.user_id)
        .where(
            Membership.workspace_id == workspace_id, Membership.user_id == actor.id,
            *membership_is_current(),
        )
        .scalar_subquery()
    )
    query = (
        select(group, active_roster.c.user_id)
        .outerjoin(active_roster, active_roster.c.group_id == group.id)
        .where(group.workspace_id == workspace_id)
        .where(viewer_role.is_not(None))
        .where(or_(
            viewer_role.in_(_MANAGERS),
            group.id.in_(select(active_roster.c.group_id).where(active_roster.c.user_id == actor.id)),
        ))
        .order_by(group.name, group.id, active_roster.c.user_id)
    )
    rows: dict[uuid.UUID, GroupOut] = {}
    for row, member_id in await db.execute(query):
        if row.id not in rows:
            rows[row.id] = _out(kind, row, [])
        if member_id is not None:
            rows[row.id].user_ids.append(member_id)
    return list(rows.values())


async def create_group(
    workspace_id: uuid.UUID, kind: GroupKind, body: GroupIn,
    actor: User = Depends(get_current_user), db: AsyncSession = Depends(get_db),
):
    await _scope(db, workspace_id, actor.id, kind, write=True)
    group, link, link_group_id = _MODELS[kind]
    row = group(workspace_id=workspace_id, **body.model_dump())
    db.add(row)
    await db.flush()
    participants = list(await db.scalars(
        select(Membership.user_id).join(User, User.id == Membership.user_id)
        .where(
            Membership.workspace_id == workspace_id, *membership_is_current(),
            or_(Membership.role == "owner", Membership.user_id == actor.id),
        )
        .order_by(Membership.user_id)
    ))
    if actor.id not in participants:
        raise HTTPException(403, "활성 공간 멤버십이 필요합니다.")
    await db.execute(insert(link), [
        {"workspace_id": workspace_id, "user_id": uid, link_group_id.key: row.id}
        for uid in participants
    ])
    await db.commit()
    return _out(kind, row, participants)


async def _check_group(db: AsyncSession, workspace_id: uuid.UUID, kind: GroupKind, group_id: uuid.UUID) -> None:
    group, _, _ = _MODELS[kind]
    if not await db.scalar(select(group.id).where(group.id == group_id, group.workspace_id == workspace_id)):
        raise HTTPException(404, "항목을 찾을 수 없습니다.")


async def add_member(
    workspace_id: uuid.UUID, kind: GroupKind, group_id: uuid.UUID, user_id: uuid.UUID,
    actor: User = Depends(get_current_user), db: AsyncSession = Depends(get_db),
):
    await _scope(db, workspace_id, actor.id, kind, write=True)
    await _check_group(db, workspace_id, kind, group_id)
    await require_membership(db, workspace_id, user_id, for_update=True)
    _, link, link_group_id = _MODELS[kind]
    await db.execute(insert(link).values(
        workspace_id=workspace_id, user_id=user_id, **{link_group_id.key: group_id},
    ).on_conflict_do_nothing())
    await db.commit()


async def remove_member(
    workspace_id: uuid.UUID, kind: GroupKind, group_id: uuid.UUID, user_id: uuid.UUID,
    actor: User = Depends(get_current_user), db: AsyncSession = Depends(get_db),
):
    await _scope(db, workspace_id, actor.id, kind, write=True)
    await _check_group(db, workspace_id, kind, group_id)
    _, link, link_group_id = _MODELS[kind]
    await db.execute(delete(link).where(
        link.workspace_id == workspace_id, link_group_id == group_id, link.user_id == user_id,
    ))
    await db.commit()


def _routes(kind: GroupKind) -> APIRouter:
    routes = APIRouter(prefix=f"/{{workspace_id}}/{kind}")

    @routes.get("", response_model=list[ProjectOut] if kind == "projects" else list[GroupOut])
    async def list_route(workspace_id: uuid.UUID, actor: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)):
        return await groups(workspace_id, kind, actor, db)

    if kind == "teams":
        @routes.post("", response_model=GroupOut, status_code=201)
        async def create_team(
            workspace_id: uuid.UUID, body: GroupIn,
            actor: User = Depends(get_current_user), db: AsyncSession = Depends(get_db),
        ):
            return await create_group(workspace_id, "teams", body, actor, db)
    else:
        @routes.post("", response_model=ProjectOut, status_code=201)
        async def create_project(
            workspace_id: uuid.UUID, body: ProjectIn,
            actor: User = Depends(get_current_user), db: AsyncSession = Depends(get_db),
        ):
            return await create_group(workspace_id, "projects", body, actor, db)

        @routes.patch("/{project_id}", response_model=ProjectOut)
        async def update_project(
            workspace_id: uuid.UUID, project_id: uuid.UUID, body: ProjectPatch,
            actor: User = Depends(get_current_user), db: AsyncSession = Depends(get_db),
        ):
            await _scope(db, workspace_id, actor.id, "projects", write=True)
            project = await db.scalar(select(Project).where(
                Project.workspace_id == workspace_id, Project.id == project_id,
            ).with_for_update())
            if project is None:
                raise HTTPException(404, "프로젝트를 찾을 수 없습니다.")
            changes = body.model_dump(exclude_unset=True)
            starts = changes.get("start_date", project.start_date)
            due = changes.get("due_date", project.due_date)
            if starts is not None and due is not None and starts > due:
                raise HTTPException(422, "마감일은 시작일보다 빠를 수 없어요.")
            for key, value in changes.items():
                setattr(project, key, value)
            result = next(group for group in await groups(workspace_id, "projects", actor, db)
                          if group.id == project.id)
            await db.commit()
            return result

    @routes.put("/{group_id}/members/{user_id}", status_code=204, response_class=Response)
    async def add_route(
        workspace_id: uuid.UUID, group_id: uuid.UUID, user_id: uuid.UUID,
        actor: User = Depends(get_current_user), db: AsyncSession = Depends(get_db),
    ):
        await add_member(workspace_id, kind, group_id, user_id, actor, db)

    @routes.delete("/{group_id}/members/{user_id}", status_code=204, response_class=Response)
    async def remove_route(
        workspace_id: uuid.UUID, group_id: uuid.UUID, user_id: uuid.UUID,
        actor: User = Depends(get_current_user), db: AsyncSession = Depends(get_db),
    ):
        await remove_member(workspace_id, kind, group_id, user_id, actor, db)

    return routes


router.include_router(_routes("teams"))
router.include_router(_routes("projects"))
