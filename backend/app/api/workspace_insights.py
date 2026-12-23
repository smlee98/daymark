"""Live views use the same current grants as the record and task lists."""

from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, ConfigDict
from sqlalchemy import Text, cast, func, literal, or_, select, union_all
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.space_records import DETAILS, Kind, current_member
from app.core.deps import get_current_user
from app.db import get_db
from app.models.migration_map import MigrationMap
from app.models.space_history import WorkspaceNotification as Notice
from app.models.space_work import Task, WorkItem
from app.models.user import User
from app.models.work import Goal, Issue, WorkSummary
from app.models.workspace import Membership
from app.services import notice_transport
from app.services.work_access import visible_to
from app.services.workspaces import membership_is_current, require_membership

router = APIRouter(prefix="/api/workspaces/{workspace_id}", tags=["workspace insights"])
location_router = APIRouter(prefix="/api/workspaces/locate", tags=["workspace insights"])


@location_router.get("/{kind}/{record_id}")
async def locate_moved_record(kind: Kind, record_id: UUID, user: User = Depends(get_current_user),
                              db: AsyncSession = Depends(get_db)):
    """Resolve an old record link without disclosing an inaccessible destination."""
    detail = DETAILS[kind]
    target = (
        select(WorkItem.workspace_id)
        .join(MigrationMap, MigrationMap.work_item_id == WorkItem.id)
        .join(detail, (detail.work_item_id == WorkItem.id) & (detail.id == record_id))
        .where(MigrationMap.legacy_kind == kind, MigrationMap.legacy_uuid == record_id,
               MigrationMap.state == "mapped", WorkItem.kind == kind)
        .execution_options(workspace_records=True)
    )
    unavailable = HTTPException(404, "기록을 찾을 수 없습니다.", headers={"Cache-Control": "private, no-store"})
    workspace_id = await db.scalar(target)
    if workspace_id is None:
        raise unavailable
    try:
        member = await require_membership(db, workspace_id, user.id, for_update=True)
    except HTTPException as exc:
        if exc.status_code != 404:
            raise
        raise unavailable from None
    if await db.scalar(target.where(WorkItem.workspace_id == member.workspace_id, visible_to(member))) is None:
        raise unavailable
    return {"workspace_id": workspace_id}


def _visible(member, *, titles_only=False):
    # The workspace_records opt-in on the outer statement only reads details
    # joined to these authorized IDs. Legacy records never have a matching ID.
    allowed = select(WorkItem.id, WorkItem.kind, WorkItem.created_at).where(
        WorkItem.workspace_id == member.workspace_id, visible_to(member),
    ).cte("allowed")

    def branch(kind, detail, key, title, body, status):
        return select(
            allowed.c.id.label("work_item_id"), allowed.c.kind, allowed.c.created_at,
            detail.id.label("id"), title.label("title"),
            cast(None if titles_only else body, Text).label("body"), status.label("status"),
        ).select_from(allowed).join(detail, key == allowed.c.id).where(allowed.c.kind == kind)

    summary_title = func.coalesce(func.nullif(WorkSummary.title, ""),
                                  None if titles_only else func.nullif(func.left(func.trim(WorkSummary.summary), 80), ""),
                                  "제목 없음")
    return union_all(
        branch("summary", WorkSummary, WorkSummary.work_item_id, summary_title, WorkSummary.summary, literal("recorded")),
        branch("issue", Issue, Issue.work_item_id, Issue.title, Issue.description, Issue.status),
        branch("goal", Goal, Goal.work_item_id, Goal.title, Goal.description, Goal.status),
        branch("task", Task, Task.id, Task.title, None, Task.status),
    ).subquery()


@router.get("/search")
async def search(q: str = Query(min_length=1, max_length=100), member: Membership = Depends(current_member),
                 db: AsyncSession = Depends(get_db)):
    term = q.strip()
    if not term or "\x00" in term:
        raise HTTPException(400, "검색어를 입력해 주세요.")
    items = _visible(member).c
    stmt = select(items.id, items.kind, items.title, items.status).where(or_(
        items.title.icontains(term, autoescape=True), items.body.icontains(term, autoescape=True),
    )).order_by(items.created_at.desc(), items.work_item_id.desc()).limit(30)
    results = await db.execute(stmt.execution_options(workspace_records=True))
    members = []
    if member.role != "guest":
        roster = select(Membership.user_id, User.name, Membership.role).join(User, User.id == Membership.user_id).where(
            Membership.workspace_id == member.workspace_id, *membership_is_current(),
            User.name.icontains(term, autoescape=True),
        ).order_by(User.name, User.id).limit(30)
        members = [dict(row) for row in (await db.execute(roster)).mappings()]
    return {"items": [dict(row) for row in results.mappings()], "members": members}


def _notices(member):
    return (Notice.workspace_id == member.workspace_id, Notice.user_id == member.user_id)


@router.get("/overview")
async def overview(member: Membership = Depends(current_member), db: AsyncSession = Depends(get_db)):
    items = _visible(member).c
    unread = select(func.count()).where(*_notices(member), Notice.read.is_(False),
                                        Notice.work_item_id == items.work_item_id).scalar_subquery()
    stmt = select(
        items.kind, func.count(), func.count().filter(items.status.in_(("resolved", "achieved", "done"))),
        func.sum(unread),
    ).group_by(items.kind)
    counts = {kind: {"total": 0, "completed": 0} for kind in ("summary", "issue", "goal", "task")}
    unread_count = 0
    for kind, total, completed, pending in await db.execute(stmt.execution_options(workspace_records=True)):
        counts[kind] = {"total": total, "completed": completed}
        unread_count += int(pending)
    return {"by_kind": counts, "total": sum(c["total"] for c in counts.values()),
            "completed": sum(c["completed"] for c in counts.values()), "unread": unread_count}


@router.get("/inbox")
async def inbox(member: Membership = Depends(current_member), db: AsyncSession = Depends(get_db)):
    items = _visible(member)
    stmt = select(
        Notice.id, Notice.title, Notice.body, Notice.created_at, Notice.read, items.c.kind,
        items.c.id.label("record_id"), items.c.title.label("record_title"),
    ).select_from(Notice).join(items, items.c.work_item_id == Notice.work_item_id).where(
        *_notices(member),
    ).order_by(Notice.created_at.desc(), Notice.id.desc()).limit(50)
    return [dict(row) for row in (await db.execute(stmt.execution_options(workspace_records=True))).mappings()]


class NotificationPreferences(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    in_app: bool
    email: bool
    webhook: bool


def _preferences(member: Membership, user: User):
    email = notice_transport.available("email", user.email)
    webhook = notice_transport.available("webhook", None)
    return dict(in_app=member.notify_in_app, email=email and member.notify_email,
                webhook=webhook and member.notify_webhook, email_available=email, webhook_available=webhook)


@router.get("/notification-preferences")
async def get_preferences(user: User = Depends(get_current_user), member: Membership = Depends(current_member)):
    return _preferences(member, user)


@router.put("/notification-preferences")
async def save_preferences(body: NotificationPreferences, user: User = Depends(get_current_user),
                           member: Membership = Depends(current_member),
                           db: AsyncSession = Depends(get_db)):
    current = _preferences(member, user)
    if (body.email and not current["email_available"]) or (body.webhook and not current["webhook_available"]):
        raise HTTPException(422, "사용할 수 없는 알림 채널입니다.")
    member.notify_in_app = body.in_app
    member.notify_email = body.email
    member.notify_webhook = body.webhook
    await db.commit()
    return _preferences(member, user)
