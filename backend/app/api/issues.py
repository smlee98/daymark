"""핵심 이슈 CRUD + 해결 처리. 본인 스코프.

해결(resolve)은 참여자(소유자 + 공유받은 사람)도 가능 — 처리자(resolved_by) 기록 + 참여자 알림.
"""

import uuid

from fastapi import APIRouter, Depends, HTTPException, Query, Response
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.common import get_owned, status_filter
from app.core import pagination
from app.core.deps import get_current_user
from app.core.timezone import now_utc
from app.db import get_db
from app.models.user import User
from app.models.work import Issue
from app.schemas.work import IssueCreate, IssueOut, IssuePage, IssueResolve, IssueUpdate
from app.services import cleanup as cleanup_svc
from app.services import favorites as fav_svc
from app.services import shares as shares_svc

router = APIRouter(prefix="/api/issues", tags=["issues"])


async def _with_resolver_names(db: AsyncSession, items: list[Issue], user_id=None) -> list[Issue]:
    """resolved_by UUID → 표시이름 + 중요(★) 여부를 ORM 객체에 부착."""
    names = await shares_svc.display_names(db, {i.resolved_by for i in items if i.resolved_by})
    favs = await fav_svc.favorite_ids(db, user_id, "issue") if user_id else set()
    for i in items:
        i.resolved_by_name = names.get(i.resolved_by)
        i.favorite = i.id in favs
    return items


@router.get("/counts")
async def issue_counts(user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)) -> dict:
    """보드 토글용 집계 — 미해결/해결(본인) + 공유받음(숨김 제외)."""
    async def cnt(statuses: tuple) -> int:
        return int(
            (
                await db.execute(
                    select(func.count()).select_from(Issue).where(Issue.user_id == user.id, Issue.status.in_(statuses))
                )
            ).scalar_one()
        )

    shared = len(await shares_svc.received(db, user.id, "issue"))
    return {"open": await cnt(("open", "in_progress")), "resolved": await cnt(("resolved", "closed")), "shared": shared}


@router.get("", response_model=IssuePage)
async def list_issues(
    status: str | None = Query(None),
    limit: int | None = Query(None),
    cursor: str | None = Query(None),
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> IssuePage:
    items, nc = await pagination.paginate(
        db, Issue, user_id=user.id, limit=limit, cursor=cursor, extra=status_filter(Issue, status)
    )
    return IssuePage(items=await _with_resolver_names(db, items, user.id), next_cursor=nc)


@router.post("", response_model=IssueOut, status_code=201)
async def create_issue(
    body: IssueCreate,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> Issue:
    obj = Issue(
        user_id=user.id,
        title=body.title,
        description=body.description,
        priority=body.priority,
        status="open",
        opened_at=now_utc(),
    )
    db.add(obj)
    await db.commit()
    await db.refresh(obj)
    return obj


@router.get("/{iid}", response_model=IssueOut)
async def get_issue(
    iid: uuid.UUID,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> Issue:
    return await get_owned(db, Issue, iid, user.id)


@router.put("/{iid}", response_model=IssueOut)
async def update_issue(
    iid: uuid.UUID,
    body: IssueUpdate,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> Issue:
    obj = await get_owned(db, Issue, iid, user.id)
    data = body.model_dump(exclude_unset=True)
    for k, v in data.items():
        setattr(obj, k, v)
    # status가 resolved로 바뀌고 resolved_at 미설정이면 기록
    if data.get("status") == "resolved" and obj.resolved_at is None:
        obj.resolved_at = now_utc()
        obj.resolved_by = user.id
    await db.commit()
    await db.refresh(obj)
    return obj


@router.post("/{iid}/resolve", response_model=IssueOut)
async def resolve_issue(
    iid: uuid.UUID,
    body: IssueResolve,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> Issue:
    # 참여자(소유자 + 공유받은 사람) 모두 해결 가능
    obj = await shares_svc.get_participant_item(db, "issue", iid, user.id)
    if obj is None:
        raise HTTPException(status_code=404, detail="찾을 수 없습니다(소유자 또는 공유받은 사람만)")
    obj.status = "resolved"
    obj.resolution = body.resolution
    obj.resolved_at = now_utc()
    obj.resolved_by = user.id
    names = await shares_svc.display_names(db, {user.id})
    await shares_svc.notify_participants(
        db, "issue", obj.id, obj.user_id, user.id,
        "share_resolved",
        f"이슈 해결: {obj.title}",
        f"{names.get(user.id, '누군가')}님이 해결했습니다: {body.resolution[:120]}",
    )
    await db.commit()
    await db.refresh(obj)
    obj.resolved_by_name = names.get(user.id)
    return obj


@router.delete("/{iid}", status_code=204)
async def delete_issue(
    iid: uuid.UUID,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> Response:
    obj = await get_owned(db, Issue, iid, user.id)
    await db.delete(obj)
    await cleanup_svc.purge_item(db, "issue", iid)  # 공유·댓글·중요·연결·알림 정리
    await db.commit()
    return Response(status_code=204)
