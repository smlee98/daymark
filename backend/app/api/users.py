"""본인 정보 + 기간 업무 조회 API."""

import datetime as dt

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, ConfigDict, StrictBool
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core import security
from app.core.deps import get_current_user
from app.core.periods import PERIODS, period_bounds
from app.core.timezone import kst_today
from app.db import get_db
from app.models.user import User
from app.models.work import Goal, Issue, WorkSummary
from app.schemas.admin import UserWorkOut
from app.schemas.auth import MeOut
from app.services import identity, workspace_tokens

router = APIRouter(prefix="/api/me", tags=["me"])


@router.get("", response_model=MeOut)
async def me(
    user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)
) -> MeOut:
    dn = await identity.display_name(db, user)
    return MeOut(
        id=str(user.id),
        login_id=user.login_id,
        email=user.email,
        name=user.name,
        display_name=dn,
        role=user.role,
        status=user.status,
    )


class McpPreference(BaseModel):
    model_config = ConfigDict(extra="forbid")
    enabled: StrictBool


@router.put("/mcp-preference", response_model=McpPreference)
async def set_mcp_preference(
    body: McpPreference, user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db),
) -> McpPreference:
    user = await identity.lock_current(db, user)
    if body.enabled and not await workspace_tokens.enabled(db):
        raise HTTPException(403, "설치 관리자가 MCP 사용을 허용하지 않았습니다.")
    user.mcp_opted_in = body.enabled
    await db.commit()
    return body


@router.get("/token")
async def my_token(user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)) -> dict:
    """Opted-in users can reveal their existing personal credential."""
    await workspace_tokens.require_personal_mcp(db, user)
    return {"token": security.decrypt_token(user.token_enc)}


@router.get("/work", response_model=UserWorkOut)
async def my_work(
    period: str = Query("monthly"),
    date: str | None = Query(None),
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> dict:
    """본인 업무를 기간(일/주/월)으로 조회 — 캘린더 UI용. summaries는 기간 내 work_date."""
    if period not in PERIODS:
        raise HTTPException(status_code=400, detail=f"period must be one of {PERIODS}")
    anchor = dt.date.fromisoformat(date) if date else kst_today()
    start, end = period_bounds(period, anchor)

    summaries = (
        await db.execute(
            select(WorkSummary)
            .where(WorkSummary.user_id == user.id, WorkSummary.work_date >= start, WorkSummary.work_date <= end)
            .order_by(WorkSummary.work_date.desc(), WorkSummary.created_at.desc())
            .limit(500)
        )
    ).scalars().all()
    issues = (
        await db.execute(
            select(Issue).where(Issue.user_id == user.id).order_by(Issue.created_at.desc()).limit(500)
        )
    ).scalars().all()
    goals = (
        await db.execute(
            select(Goal).where(Goal.user_id == user.id).order_by(Goal.created_at.desc()).limit(500)
        )
    ).scalars().all()

    return {
        "period_start": start,
        "period_end": end,
        "summaries": summaries,
        "issues": issues,
        "goals": goals,
    }
