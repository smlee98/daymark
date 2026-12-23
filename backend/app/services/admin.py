"""관리자 집계 서비스."""

import datetime as dt
import uuid

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.periods import kst_utc_range, period_bounds
from app.models.user import User
from app.models.work import Goal, Issue, WorkSummary
from app.services.legacy_access import legacy_user_ids


async def name_count_map(db: AsyncSession) -> dict[str, int]:
    rows = await db.execute(select(User.name, func.count()).group_by(User.name))
    return {name: cnt for name, cnt in rows.all()}


def display_name_for(user: User, name_counts: dict[str, int]) -> str:
    return user.name if name_counts.get(user.name, 1) <= 1 else f"{user.name}#{user.name_ordinal}"


async def _grouped(db: AsyncSession, model, ts_col, start_utc, end_utc) -> dict[uuid.UUID, int]:
    stmt = (
        select(model.user_id, func.count())
        .where(model.user_id.in_(legacy_user_ids()), ts_col >= start_utc, ts_col < end_utc)
        .group_by(model.user_id)
    )
    return {uid: cnt for uid, cnt in (await db.execute(stmt)).all()}


async def dashboard(db: AsyncSession, period_type: str, anchor: dt.date) -> dict:
    start, end = period_bounds(period_type, anchor)
    start_utc, end_utc = kst_utc_range(start, end)

    users = (await db.execute(select(User).where(User.id.in_(legacy_user_ids())).order_by(User.created_at))).scalars().all()
    name_counts = await name_count_map(db)

    # work_summaries 는 KST work_date(Date)로 직접 비교
    sum_rows = await db.execute(
        select(WorkSummary.user_id, func.count())
        .where(WorkSummary.user_id.in_(legacy_user_ids()), WorkSummary.work_date >= start, WorkSummary.work_date <= end)
        .group_by(WorkSummary.user_id)
    )
    summaries = {uid: c for uid, c in sum_rows.all()}

    issues_opened = await _grouped(db, Issue, Issue.opened_at, start_utc, end_utc)
    issues_resolved = await _grouped(db, Issue, Issue.resolved_at, start_utc, end_utc)
    goals_set = await _grouped(db, Goal, Goal.created_at, start_utc, end_utc)
    goals_achieved = await _grouped(db, Goal, Goal.achieved_at, start_utc, end_utc)

    rows = [
        {
            "user_id": u.id,
            "display_name": display_name_for(u, name_counts),
            "role": u.role,
            "summaries": summaries.get(u.id, 0),
            "issues_opened": issues_opened.get(u.id, 0),
            "issues_resolved": issues_resolved.get(u.id, 0),
            "goals_set": goals_set.get(u.id, 0),
            "goals_achieved": goals_achieved.get(u.id, 0),
            "last_active_at": u.last_active_at,
        }
        for u in users
    ]
    return {"period_type": period_type, "period_start": start, "period_end": end, "rows": rows}


async def user_rows(db: AsyncSession) -> list[dict]:
    """사용자 관리 목록(전체 누계 카운트 포함)."""
    users = (await db.execute(select(User).order_by(User.created_at))).scalars().all()
    name_counts = await name_count_map(db)

    async def _count(model, *conds) -> dict[uuid.UUID, int]:
        stmt = select(model.user_id, func.count()).where(model.user_id.in_(legacy_user_ids()), *conds).group_by(model.user_id)
        return {uid: c for uid, c in (await db.execute(stmt)).all()}

    summaries = await _count(WorkSummary)
    open_issues = await _count(Issue, Issue.status.in_(("open", "in_progress")))
    active_goals = await _count(Goal, Goal.status == "active")

    return [
        {
            "id": u.id,
            "display_name": display_name_for(u, name_counts),
            "name": u.name,
            "role": u.role,
            "status": u.status,
            "login_id": u.login_id,
            "created_at": u.created_at,
            "last_active_at": u.last_active_at,
            "mcp_opted_in": u.mcp_opted_in,
            "summaries_total": summaries.get(u.id, 0),
            "open_issues": open_issues.get(u.id, 0),
            "active_goals": active_goals.get(u.id, 0),
        }
        for u in users
    ]
