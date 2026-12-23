"""FastAPI 진입점.

Phase 0: 부팅 + 헬스체크. Phase 1: 인증/사용자 API + root 부트스트랩.
Phase 2: 업무 CRUD. Phase 3: MCP 서버(/mcp) 마운트.
"""

import asyncio
from contextlib import AsyncExitStack, asynccontextmanager

from fastapi import Depends, FastAPI, Request, Response
from fastapi.exception_handlers import request_validation_exception_handler
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from sqlalchemy import text

from app.api import account_codes
from app.api import admin as admin_api
from app.api import auth as auth_api
from app.api import comments as comments_api
from app.api import directory as directory_api
from app.api import favorites as favorites_api
from app.api import features as features_api
from app.api import goals as goals_api
from sqlalchemy.orm.exc import StaleDataError
from app.api import groups, issue_import, record_collaboration, space_records, space_tasks, workspace_insights, workspace_tokens, workspaces
from app.api import workspace_reports
from app.api import issues as issues_api
from app.api import links as links_api
from app.api import mcp_admin as mcp_admin_api
from app.api import notifications as notifications_api
from app.api import reports as reports_api
from app.api import scm as scm_api
from app.api import setup as setup_api
from app.api import social as social_api
from app.api import shares as shares_api
from app.api import summaries as summaries_api
from app.api import users as users_api
from app.config import get_settings, has_strong_app_secret, wizard_configured
from app.db import SessionLocal, engine
from app.mcp import guide
from app.mcp.server import (
    mcp,
    mcp_app,
    mcp_git,
    mcp_git_app,
    mcp_work,
    mcp_work_app,
    refresh_instructions,
)
from app.models.user import ROLE_ROOT
from app.schemas.auth import PasswordAccount, RegisterIn
from app.services import identity, installation, report_scheduler

settings = get_settings()


async def bootstrap_root() -> None:
    """Preserve unattended setup, but never recreate a root on an existing install."""
    async with SessionLocal() as session:
        await installation.lock_installation(session)
        if not (await installation.installation_options(session))["setup_required"]:
            return
        if not has_strong_app_secret(settings):
            raise ValueError("Configure APP_SECRET before creating the first account.")
        if settings.root_admin_login_id or settings.root_admin_password:
            account = PasswordAccount(
                name=settings.root_admin_name, login_id=settings.root_admin_login_id,
                password=settings.root_admin_password,
            )
            await identity.create_password_user(session, account, role=ROLE_ROOT)
        elif settings.legacy_login_enabled and settings.root_admin_pin not in ("", "000000"):
            legacy = RegisterIn(name=settings.root_admin_name, pin=settings.root_admin_pin)
            await identity.create_user(session, legacy.name, legacy.pin, role=ROLE_ROOT)
        elif wizard_configured(settings):
            return
        else:
            raise ValueError("Configure SETUP_TOKEN or ROOT_ADMIN_LOGIN_ID and ROOT_ADMIN_PASSWORD.")
        installation.record_installation(session)
        await session.commit()
        print("[bootstrap] 최초 최고관리자를 생성했습니다.", flush=True)


@asynccontextmanager
async def lifespan(app: FastAPI):
    # Never expose validation inputs (including the bootstrap password) in logs.
    try:
        await bootstrap_root()
    except Exception:
        raise RuntimeError(
            "최초 설정 상태를 확인할 수 없습니다. DB 마이그레이션, APP_SECRET 및 "
            "SETUP_TOKEN 또는 ROOT_ADMIN_LOGIN_ID / ROOT_ADMIN_PASSWORD 설정을 확인하세요."
        ) from None
    # 보고서 자동생성 스케줄러(기본 꺼짐, 일요일·말일 KST). 멀티워커는 DB 클레임으로 1회만 실행.
    sched_task = asyncio.create_task(report_scheduler.scheduler_loop()) if report_scheduler.enabled() else None
    try:
        async with AsyncExitStack() as stack:
            if settings.mcp_enabled:
                await stack.enter_async_context(mcp.session_manager.run())
                await stack.enter_async_context(mcp_work.session_manager.run())
                if settings.scm_enabled:
                    await stack.enter_async_context(mcp_git.session_manager.run())
            yield
    finally:
        if sched_task is not None:
            sched_task.cancel()
            await asyncio.gather(sched_task, return_exceptions=True)
        await engine.dispose()


app = FastAPI(title="Daymark", version="0.1.0", lifespan=lifespan)


@app.exception_handler(StaleDataError)
async def stale_record(request: Request, exc: StaleDataError):
    return JSONResponse(status_code=409, content={"detail": "자료가 변경되었습니다. 새로고침 후 다시 시도해 주세요."})


@app.exception_handler(RequestValidationError)
async def validation_error(request: Request, exc: RequestValidationError):
    # Pydantic validation errors normally include the submitted values.
    if request.url.path in {"/api/me/scm/credential", "/api/admin/scm/settings", "/api/admin/scm/webhook"}:
        return JSONResponse(status_code=422, content={"detail": "Git 연결 정보의 형식을 확인해 주세요."})
    if request.url.path.startswith(("/api/auth/", "/api/admin/account-codes")):
        return JSONResponse(status_code=422, content={"detail": "입력한 계정 정보의 형식을 확인해 주세요."})
    return await request_validation_exception_handler(request, exc)


@app.get("/health")
async def health() -> dict:
    db_ok = False
    try:
        async with engine.connect() as conn:
            await conn.execute(text("SELECT 1"))
        db_ok = True
    except Exception:
        db_ok = False
    return {"status": "ok", "db": db_ok}


@app.get("/")
async def root() -> dict:
    return {
        "service": "work-manager",
        "version": app.version,
        "docs": "/docs",
        "api": "/api",
        "mcp": "/mcp" if settings.mcp_enabled else None,
    }


async def no_workspace_cache(response: Response):
    response.headers["Cache-Control"] = "private, no-store"


app.include_router(auth_api.router)
app.include_router(setup_api.router)
app.include_router(social_api.router)
app.include_router(account_codes.router)
app.include_router(users_api.router)
for module in (workspaces, space_tasks, space_records, record_collaboration, groups,
               workspace_insights, workspace_tokens, workspace_reports, issue_import):
    app.include_router(module.router, dependencies=[Depends(no_workspace_cache)])
app.include_router(workspace_insights.location_router, dependencies=[Depends(no_workspace_cache)])
app.include_router(summaries_api.router)
app.include_router(issues_api.router)
app.include_router(goals_api.router)
app.include_router(links_api.router)
app.include_router(shares_api.router)
app.include_router(comments_api.router)
app.include_router(favorites_api.router)
app.include_router(features_api.router)
for module in (directory_api, admin_api, reports_api):
    app.include_router(module.router, dependencies=[Depends(no_workspace_cache)])
app.include_router(mcp_admin_api.router)
app.include_router(scm_api.admin_router)
app.include_router(scm_api.router)
app.include_router(scm_api.webhook_router)
app.include_router(notifications_api.router, dependencies=[Depends(no_workspace_cache)])

def _with_guide_reload(asgi_app):
    """MCP 요청 진입 시 안내문 파일 변경을 감지해 재적재한다(멀티워커 일관성).
    한 워커가 관리자 UI로 저장한 안내문을 다른 워커도 다음 요청부터 반영한다.
    (mtime stat 1~2회로 매우 가벼움. lifespan 등 비-HTTP scope 는 그대로 통과.)"""

    async def wrapped(scope, receive, send):
        if scope.get("type") == "http":
            try:
                if guide.maybe_reload():
                    refresh_instructions()
            except Exception:  # noqa: BLE001
                pass
        await asgi_app(scope, receive, send)

    return wrapped


# MCP 앱(Streamable HTTP) 스코프별 마운트. (기존 사용자 호환: /mcp = 업무만)
# - Git만: /git/mcp, 둘 다(전체): /all/mcp  (명시 prefix → 루트 마운트보다 먼저 등록)
# - 업무만: /mcp  (루트 마운트, 맨 마지막. 기존 work-manager 등록이 그대로 동작)
if settings.mcp_enabled:
    if settings.scm_enabled:
        app.mount("/git", _with_guide_reload(mcp_git_app))
    app.mount("/all", _with_guide_reload(mcp_app))
    app.mount("/", _with_guide_reload(mcp_work_app))
