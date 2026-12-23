"""관리자 API. 전체는 require_admin, 권한(role) 변경은 require_root."""

import datetime as dt
import uuid

from fastapi import APIRouter, Depends, HTTPException, Query, Request
from sqlalchemy import select, tuple_
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.common import status_filter
from app.services.account_codes import lock_admin_action, revoke_codes
from app.core import pagination
from app.core.deps import require_admin
from app.core.periods import PERIODS, period_bounds
from app.core.ratelimit import client_ip
from app.core.timezone import kst_today
from app.db import get_db
from app.models.audit import AuditLog
from app.services import audit
from app.models.user import (
    ROLE_ADMIN,
    ROLE_ROOT,
    ROLE_USER,
    STATUS_ACTIVE,
    STATUS_DISABLED,
    User,
)
from app.models.work import Goal, Issue, WorkSummary
from app.schemas.admin import (
    AdminUserRow,
    AuditPage,
    DashboardOut,
    RoleStatusUpdate,
    TokenOut,
    UserWorkOut,
)
from app.schemas.work import GoalPage, IssuePage, SummaryPage
from app.services import admin as admin_svc
from app.services import identity
from app.services.legacy_access import legacy_user_ids

router = APIRouter(prefix="/api/admin", tags=["admin"], dependencies=[Depends(require_admin)])


def _anchor(date: str | None) -> dt.date:
    return dt.date.fromisoformat(date) if date else kst_today()


@router.get("/users", response_model=list[AdminUserRow])
async def list_users(db: AsyncSession = Depends(get_db)) -> list[dict]:
    return await admin_svc.user_rows(db)


@router.get("/dashboard", response_model=DashboardOut)
async def dashboard(
    period: str = Query("daily"),
    date: str | None = Query(None),
    db: AsyncSession = Depends(get_db),
) -> dict:
    if period not in PERIODS:
        raise HTTPException(status_code=400, detail=f"period must be one of {PERIODS}")
    return await admin_svc.dashboard(db, period, _anchor(date))


@router.get("/users/{uid}/work", response_model=UserWorkOut)
async def user_work(
    uid: uuid.UUID,
    period: str = Query("monthly"),
    date: str | None = Query(None),
    db: AsyncSession = Depends(get_db),
) -> dict:
    if period not in PERIODS:
        raise HTTPException(status_code=400, detail=f"period must be one of {PERIODS}")
    user = (await db.execute(select(User).where(User.id == uid))).scalar_one_or_none()
    if user is None:
        raise HTTPException(status_code=404, detail="사용자를 찾을 수 없습니다")
    start, end = period_bounds(period, _anchor(date))

    summaries = (
        await db.execute(
            select(WorkSummary)
            .where(WorkSummary.user_id == uid, WorkSummary.user_id.in_(legacy_user_ids()), WorkSummary.work_date >= start, WorkSummary.work_date <= end)
            .order_by(WorkSummary.work_date.desc(), WorkSummary.created_at.desc())
            .limit(200)
        )
    ).scalars().all()
    issues = (
        await db.execute(
            select(Issue).where(Issue.user_id == uid, Issue.user_id.in_(legacy_user_ids())).order_by(Issue.created_at.desc()).limit(200)
        )
    ).scalars().all()
    goals = (
        await db.execute(
            select(Goal).where(Goal.user_id == uid, Goal.user_id.in_(legacy_user_ids())).order_by(Goal.created_at.desc()).limit(200)
        )
    ).scalars().all()

    return {
        "period_start": start,
        "period_end": end,
        "summaries": summaries,
        "issues": issues,
        "goals": goals,
    }


async def _ensure_user(db: AsyncSession, uid: uuid.UUID) -> User:
    user = (await db.execute(select(User).where(User.id == uid))).scalar_one_or_none()
    if user is None:
        raise HTTPException(status_code=404, detail="사용자를 찾을 수 없습니다")
    return user


@router.get("/users/{uid}/issues", response_model=IssuePage)
async def user_issues(
    uid: uuid.UUID,
    status: str | None = Query(None),
    limit: int | None = Query(None),
    cursor: str | None = Query(None),
    db: AsyncSession = Depends(get_db),
) -> IssuePage:
    """특정 사용자의 이슈 목록(읽기 전용, status 콤마 다중 허용). 관리자 드릴다운용."""
    await _ensure_user(db, uid)
    items, nc = await pagination.paginate(
        db, Issue, user_id=uid, limit=limit, cursor=cursor,
        extra=[Issue.user_id.in_(legacy_user_ids()), *(status_filter(Issue, status) or [])],
    )
    return IssuePage(items=items, next_cursor=nc)


@router.get("/users/{uid}/goals", response_model=GoalPage)
async def user_goals(
    uid: uuid.UUID,
    status: str | None = Query(None),
    limit: int | None = Query(None),
    cursor: str | None = Query(None),
    db: AsyncSession = Depends(get_db),
) -> GoalPage:
    """특정 사용자의 목표 목록(읽기 전용, status 콤마 다중 허용). 관리자 드릴다운용."""
    await _ensure_user(db, uid)
    items, nc = await pagination.paginate(
        db, Goal, user_id=uid, limit=limit, cursor=cursor,
        extra=[Goal.user_id.in_(legacy_user_ids()), *(status_filter(Goal, status) or [])],
    )
    return GoalPage(items=items, next_cursor=nc)


@router.get("/users/{uid}/summaries", response_model=SummaryPage)
async def user_summaries(
    uid: uuid.UUID,
    limit: int | None = Query(None),
    cursor: str | None = Query(None),
    db: AsyncSession = Depends(get_db),
) -> SummaryPage:
    """특정 사용자가 한 업무(업무 요약) 목록(읽기 전용, 최신순). 관리자 드릴다운용."""
    await _ensure_user(db, uid)
    items, nc = await pagination.paginate(db, WorkSummary, user_id=uid, limit=limit, cursor=cursor,
                                          extra=[WorkSummary.user_id.in_(legacy_user_ids())])
    return SummaryPage(items=items, next_cursor=nc)


@router.patch("/users/{uid}", response_model=AdminUserRow)
async def update_user(
    uid: uuid.UUID,
    body: RoleStatusUpdate,
    request: Request,
    actor: User = Depends(require_admin),
    db: AsyncSession = Depends(get_db),
) -> dict:
    user = await lock_admin_action(db, actor, uid)
    if user is None:
        raise HTTPException(status_code=404, detail="사용자를 찾을 수 없습니다")
    if user.id == actor.id:
        raise HTTPException(status_code=400, detail="본인 권한/상태는 변경할 수 없습니다")

    if user.role == ROLE_ROOT and actor.role != ROLE_ROOT:
        raise HTTPException(status_code=403, detail="최고관리자 계정은 최고관리자만 변경할 수 있습니다.")
    previous = user.role, user.status
    if body.role is not None:
        if actor.role != ROLE_ROOT:
            raise HTTPException(status_code=403, detail="권한 변경은 root만 가능합니다")
        if body.role not in (ROLE_USER, ROLE_ADMIN, ROLE_ROOT):
            raise HTTPException(status_code=400, detail="잘못된 role")
        user.role = body.role

    if body.status is not None:
        if body.status not in (STATUS_ACTIVE, STATUS_DISABLED):
            raise HTTPException(status_code=400, detail="잘못된 status")
        user.status = body.status

    if previous != (user.role, user.status):
        user.auth_version += 1
        await revoke_codes(db, user.id, issued=True)

    await audit.log(
        db,
        "admin.user.update",
        actor=actor,
        target=str(uid),
        detail=f"role={body.role} status={body.status}",
        ip=client_ip(request),
    )
    await db.commit()
    rows = await admin_svc.user_rows(db)
    return next(r for r in rows if r["id"] == uid)


@router.post("/users/{uid}/rotate-token", response_model=TokenOut)
async def rotate_user_token(
    uid: uuid.UUID,
    request: Request,
    actor: User = Depends(require_admin),
    db: AsyncSession = Depends(get_db),
) -> dict:
    from app.core import security

    user = await lock_admin_action(db, actor, uid)
    if user is None:
        raise HTTPException(status_code=404, detail="사용자를 찾을 수 없습니다")
    if user.role == ROLE_ROOT and actor.role != ROLE_ROOT:
        raise HTTPException(status_code=403, detail="최고관리자의 토큰을 변경할 수 없습니다.")
    from app.services.workspace_tokens import require_personal_mcp

    await require_personal_mcp(db, user)
    tok, lookup = await identity.generate_unique_token(db)
    user.token_enc = security.encrypt_token(tok)
    user.token_lookup = lookup
    dn = await identity.display_name(db, user)
    await audit.log(db, "admin.user.rotate_token", actor=actor, target=str(uid), ip=client_ip(request))
    await db.commit()
    return {"token": tok, "display_name": dn, "role": user.role}


@router.get("/audit", response_model=AuditPage)
async def audit_log(
    limit: int | None = Query(None),
    cursor: str | None = Query(None),
    db: AsyncSession = Depends(get_db),
) -> AuditPage:
    n = pagination.clamp_limit(limit)
    stmt = select(AuditLog)
    if cursor:
        c_at, c_id = pagination.decode_cursor(cursor)
        stmt = stmt.where(tuple_(AuditLog.created_at, AuditLog.id) < tuple_(c_at, c_id))
    stmt = stmt.order_by(AuditLog.created_at.desc(), AuditLog.id.desc()).limit(n + 1)
    rows = list((await db.execute(stmt)).scalars().all())
    has_more = len(rows) > n
    items = rows[:n]
    nc = pagination.encode_cursor(items[-1].created_at, items[-1].id) if has_more and items else None
    return AuditPage(items=items, next_cursor=nc)
