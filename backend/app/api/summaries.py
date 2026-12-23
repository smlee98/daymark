"""업무 요약 CRUD. 하루 다건 허용, 본인 스코프."""

import datetime as dt
import uuid

from fastapi import APIRouter, Depends, Query, Response
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.common import get_owned
from app.core import pagination
from app.core.deps import get_current_user
from app.core.timezone import kst_today
from app.db import get_db
from app.models.user import User
from app.models.work import SOURCE_MANUAL, WorkSummary
from app.schemas.work import SummaryCreate, SummaryOut, SummaryPage, SummaryUpdate
from app.services import cleanup as cleanup_svc

router = APIRouter(prefix="/api/summaries", tags=["summaries"])


@router.get("", response_model=SummaryPage)
async def list_summaries(
    work_date: dt.date | None = Query(None),
    date_from: dt.date | None = Query(None),  # KST work_date 범위 시작(주/월 필터용)
    date_to: dt.date | None = Query(None),    # KST work_date 범위 끝(포함)
    limit: int | None = Query(None),
    cursor: str | None = Query(None),
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> SummaryPage:
    extra = []
    if work_date:
        extra.append(WorkSummary.work_date == work_date)
    if date_from:
        extra.append(WorkSummary.work_date >= date_from)
    if date_to:
        extra.append(WorkSummary.work_date <= date_to)
    items, nc = await pagination.paginate(
        db, WorkSummary, user_id=user.id, limit=limit, cursor=cursor, extra=extra or None
    )
    return SummaryPage(items=items, next_cursor=nc)


@router.post("", response_model=SummaryOut, status_code=201)
async def create_summary(
    body: SummaryCreate,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> WorkSummary:
    obj = WorkSummary(
        user_id=user.id,
        work_date=body.work_date or kst_today(),
        title=body.title,
        summary=body.summary,
        raw_input=body.raw_input,
        source=SOURCE_MANUAL,
    )
    db.add(obj)
    await db.commit()
    await db.refresh(obj)
    return obj


@router.get("/{sid}", response_model=SummaryOut)
async def get_summary(
    sid: uuid.UUID,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> WorkSummary:
    return await get_owned(db, WorkSummary, sid, user.id)


@router.put("/{sid}", response_model=SummaryOut)
async def update_summary(
    sid: uuid.UUID,
    body: SummaryUpdate,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> WorkSummary:
    obj = await get_owned(db, WorkSummary, sid, user.id)
    for k, v in body.model_dump(exclude_unset=True).items():
        setattr(obj, k, v)
    await db.commit()
    await db.refresh(obj)
    return obj


@router.delete("/{sid}", status_code=204)
async def delete_summary(
    sid: uuid.UUID,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> Response:
    obj = await get_owned(db, WorkSummary, sid, user.id)
    await db.delete(obj)
    await cleanup_svc.purge_item(db, "summary", sid)  # 공유·댓글·연결·알림 정리
    await db.commit()
    return Response(status_code=204)
