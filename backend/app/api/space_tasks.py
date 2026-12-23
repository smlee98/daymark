"""Space-scoped task API. Membership, not system admin status, determines access."""

import re
from datetime import date
from typing import Annotated, Literal
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, BeforeValidator, ConfigDict, Field, StrictBool, model_validator
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.deps import get_current_user
from app.core.timezone import now_utc
from app.db import get_db
from app.services.work_access import RelatedWork, WorkScope, assign_collection, creation_member, new_item, visible_to
from app.services.work_relations import add_relations, attach_collections, attach_relations
from app.models.space_work import Task, WorkItem
from app.models.user import User
from app.models.workspace import Membership
from app.services.workspaces import require_membership

router = APIRouter(prefix="/api/workspaces/{workspace_id}/tasks", tags=["workspace tasks"])


def _only_calendar_date(value):
    if type(value) is date or isinstance(value, str) and re.fullmatch(r"[0-9]{4}-[0-9]{2}-[0-9]{2}", value):
        return value
    raise ValueError("YYYY-MM-DD 형식으로 날짜를 입력해 주세요.")


CalendarDate = Annotated[date, BeforeValidator(_only_calendar_date)]
TaskStatus = Literal["open", "in_progress", "done"]
TaskPriority = Literal["low", "normal", "high"]


def _valid_range(start_date, due_date):
    return start_date is None or due_date is None or start_date <= due_date


class NewTask(WorkScope):
    title: str = Field(min_length=1, max_length=200)
    status: TaskStatus = "open"
    priority: TaskPriority = "normal"
    start_date: CalendarDate | None = None
    due_date: CalendarDate | None = None

    @model_validator(mode="after")
    def check_dates(self):
        if not _valid_range(self.start_date, self.due_date):
            raise ValueError("마감일은 시작일보다 빠를 수 없어요.")
        return self


class TaskUpdate(BaseModel):
    model_config = ConfigDict(extra="forbid")
    status: TaskStatus | None = None
    priority: TaskPriority | None = None
    start_date: CalendarDate | None = None
    due_date: CalendarDate | None = None
    done: StrictBool | None = None
    collection_id: UUID | None = None
    related: list[RelatedWork] = Field(default_factory=list, max_length=30)

    @model_validator(mode="after")
    def check_fields(self):
        fields = self.model_fields_set
        if not fields:
            raise ValueError("변경할 속성을 입력해 주세요.")
        if {"status", "done"} <= fields:
            raise ValueError("status와 done은 함께 보낼 수 없어요.")
        if any(getattr(self, name) is None for name in {"status", "priority", "done"} & fields):
            raise ValueError("상태와 우선순위는 비워둘 수 없어요.")
        return self


def _out(item: WorkItem, task: Task, member: Membership):
    return {"id": item.id, "title": task.title, "done": task.status == "done",
            "status": task.status, "priority": task.priority, "start_date": task.start_date,
            "due_date": task.due_date, "visibility": item.visibility,
            "collection_id": item.collection_id, "completed_at": task.completed_at, "activity_at": item.created_at,
            "mine": item.creator_is(member.id) and member.role != "guest"}


@router.get("")
async def list_tasks(workspace_id: UUID, user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)):
    member = await require_membership(db, workspace_id, user.id, for_update=True)
    return await tasks_for_member(db, member)


async def tasks_for_member(db, member):
    rows = await db.execute(
        select(WorkItem, Task).join(Task).where(
            WorkItem.workspace_id == member.workspace_id, WorkItem.kind == "task", visible_to(member),
        ).order_by(WorkItem.created_at.desc(), WorkItem.id.desc())
    )
    tasks = {item.id: _out(item, task, member) for item, task in rows}
    await attach_collections(db, member, tasks)
    await attach_relations(db, member, tasks)
    return list(tasks.values())


@router.post("", status_code=201)
async def create_task(workspace_id: UUID, body: NewTask, user: User = Depends(get_current_user),
                      db: AsyncSession = Depends(get_db)):
    member = await creation_member(db, workspace_id, user.id, body)
    return await add_task(db, member, body)


async def add_task(db, member, body):
    item = await new_item(db, member, "task", body)
    task = Task(id=item.id, title=body.title, status=body.status, priority=body.priority,
                start_date=body.start_date, due_date=body.due_date,
                completed_at=now_utc() if body.status == "done" else None)
    db.add(task)
    await add_relations(db, member, item, body.related)
    result = _out(item, task, member)
    await attach_relations(db, member, {item.id: result})
    await db.commit()
    return result


@router.patch("/{task_id}")
async def update_task(workspace_id: UUID, task_id: UUID, body: TaskUpdate,
                      user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)):
    member = await require_membership(db, workspace_id, user.id, for_update=True)
    row = (await db.execute(select(WorkItem, Task).join(Task).where(
        WorkItem.workspace_id == workspace_id, WorkItem.id == task_id,
        WorkItem.creator_is(member.id), WorkItem.kind == "task",
    ).with_for_update(key_share=True))).one_or_none()
    if row is None or member.role == "guest":
        raise HTTPException(404, "변경할 수 있는 할 일이 없습니다.")
    item, task = row
    changes = body.model_dump(exclude_unset=True, exclude={"related", "collection_id"})
    if "done" in changes:
        changes["status"] = "done" if changes.pop("done") else "open"
    if not _valid_range(changes.get("start_date", task.start_date), changes.get("due_date", task.due_date)):
        raise HTTPException(422, "마감일은 시작일보다 빠를 수 없어요.")
    if "collection_id" in body.model_fields_set:
        await assign_collection(db, member, item, body.collection_id)
    await add_relations(db, member, item, body.related)
    if "status" in changes and changes["status"] != task.status:
        task.completed_at = now_utc() if changes["status"] == "done" else None
    for name, value in changes.items():
        setattr(task, name, value)
    result = _out(item, task, member)
    await attach_collections(db, member, {item.id: result})
    await attach_relations(db, member, {item.id: result})
    await db.commit()
    return result
