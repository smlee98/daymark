"""목표 CRUD + 달성 처리. 본인 스코프.

달성(complete)은 참여자(소유자 + 공유받은 사람)도 가능 — 처리자(achieved_by) 기록 + 참여자 알림.
달성 시 '어떻게 달성했는지'(resolution, 선택)를 함께 남길 수 있다.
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
from app.models.work import Goal
from app.schemas.work import GoalComplete, GoalCreate, GoalOut, GoalPage, GoalUpdate
from app.services import cleanup as cleanup_svc
from app.services import favorites as fav_svc
from app.services import shares as shares_svc

router = APIRouter(prefix="/api/goals", tags=["goals"])


async def _with_achiever_names(db: AsyncSession, items: list[Goal], user_id=None) -> list[Goal]:
    """achieved_by UUID → 표시이름 + 중요(★) 여부를 ORM 객체에 부착."""
    names = await shares_svc.display_names(db, {g.achieved_by for g in items if g.achieved_by})
    favs = await fav_svc.favorite_ids(db, user_id, "goal") if user_id else set()
    for g in items:
        g.achieved_by_name = names.get(g.achieved_by)
        g.favorite = g.id in favs
    return items


@router.get("/counts")
async def goal_counts(user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)) -> dict:
    """보드 토글용 집계 — 진행/완료(본인) + 공유받음(숨김 제외)."""
    async def cnt(statuses: tuple) -> int:
        return int(
            (
                await db.execute(
                    select(func.count()).select_from(Goal).where(Goal.user_id == user.id, Goal.status.in_(statuses))
                )
            ).scalar_one()
        )

    shared = len(await shares_svc.received(db, user.id, "goal"))
    return {"active": await cnt(("active",)), "done": await cnt(("achieved", "dropped")), "shared": shared}


@router.get("", response_model=GoalPage)
async def list_goals(
    status: str | None = Query(None),
    limit: int | None = Query(None),
    cursor: str | None = Query(None),
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> GoalPage:
    items, nc = await pagination.paginate(
        db, Goal, user_id=user.id, limit=limit, cursor=cursor, extra=status_filter(Goal, status)
    )
    return GoalPage(items=await _with_achiever_names(db, items, user.id), next_cursor=nc)


@router.post("", response_model=GoalOut, status_code=201)
async def create_goal(
    body: GoalCreate,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> Goal:
    obj = Goal(
        user_id=user.id,
        title=body.title,
        description=body.description,
        target_date=body.target_date,
        status="active",
    )
    db.add(obj)
    await db.commit()
    await db.refresh(obj)
    return obj


@router.get("/{gid}", response_model=GoalOut)
async def get_goal(
    gid: uuid.UUID,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> Goal:
    return await get_owned(db, Goal, gid, user.id)


@router.put("/{gid}", response_model=GoalOut)
async def update_goal(
    gid: uuid.UUID,
    body: GoalUpdate,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> Goal:
    obj = await get_owned(db, Goal, gid, user.id)
    data = body.model_dump(exclude_unset=True)
    for k, v in data.items():
        setattr(obj, k, v)
    if data.get("status") == "achieved" and obj.achieved_at is None:
        obj.achieved_at = now_utc()
        obj.achieved_by = user.id
    await db.commit()
    await db.refresh(obj)
    return obj


@router.post("/{gid}/complete", response_model=GoalOut)
async def complete_goal(
    gid: uuid.UUID,
    body: GoalComplete | None = None,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> Goal:
    # 참여자(소유자 + 공유받은 사람) 모두 달성 처리 가능
    obj = await shares_svc.get_participant_item(db, "goal", gid, user.id)
    if obj is None:
        raise HTTPException(status_code=404, detail="찾을 수 없습니다(소유자 또는 공유받은 사람만)")
    obj.status = "achieved"
    obj.achieved_at = now_utc()
    obj.achieved_by = user.id
    resolution = (body.resolution or "").strip() if body and body.resolution else ""
    if resolution:
        obj.resolution = resolution
    names = await shares_svc.display_names(db, {user.id})
    await shares_svc.notify_participants(
        db, "goal", obj.id, obj.user_id, user.id,
        "share_achieved",
        f"목표 달성: {obj.title}",
        f"{names.get(user.id, '누군가')}님이 달성 처리했습니다." + (f" — {resolution[:120]}" if resolution else ""),
    )
    await db.commit()
    await db.refresh(obj)
    obj.achieved_by_name = names.get(user.id)
    return obj


@router.delete("/{gid}", status_code=204)
async def delete_goal(
    gid: uuid.UUID,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> Response:
    obj = await get_owned(db, Goal, gid, user.id)
    await db.delete(obj)
    await cleanup_svc.purge_item(db, "goal", gid)  # 공유·댓글·중요·연결·알림 정리
    await db.commit()
    return Response(status_code=204)
