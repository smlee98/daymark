"""MCP 서버 관리 API (관리자 전용).

안내문(가이드)은 DB가 아니라 MCP 서버가 메모리로 보유(+파일 영속)한다. 수정 시 즉시
실행 중인 MCP 서버에 반영되어 다음에 연결하는 Claude Code 세션부터 새 안내문을 받는다.
사용 중지/재개는 MCP 인증 단계에서 차단/허용(=정지/시작). 완전한 프로세스 재시작은 운영자가 수행.
"""

from fastapi import APIRouter, Depends, HTTPException, Request
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.deps import require_admin
from app.core.integrations import require_mcp_enabled
from app.core.ratelimit import client_ip
from app.db import get_db
from app.mcp import guide, server
from app.models.user import User
from app.schemas.report import McpEnabledUpdate, McpGuideReset, McpGuideUpdate, McpStatusOut
from app.services import audit, reports as reports_svc
router = APIRouter(
    prefix="/api/admin/mcp", tags=["mcp-admin"],
    dependencies=[Depends(require_admin), Depends(require_mcp_enabled)],
)


async def _status(db: AsyncSession) -> McpStatusOut:
    row = await reports_svc.get_settings_row(db)
    return McpStatusOut(
        enabled=row.mcp_enabled,
        work_guide=guide.current("work"),
        work_is_default=guide.is_default("work"),
        git_guide=guide.current("git"),
        git_is_default=guide.is_default("git"),
    )


def _check_kind(kind: str) -> None:
    if kind not in guide.KINDS:
        raise HTTPException(status_code=400, detail="kind는 work 또는 git")


@router.get("", response_model=McpStatusOut)
async def get_status(db: AsyncSession = Depends(get_db)) -> McpStatusOut:
    out = await _status(db)
    await db.commit()  # settings 행이 없어 새로 만들어졌을 수 있으니 영속
    return out


@router.put("/guide", response_model=McpStatusOut)
async def update_guide(
    body: McpGuideUpdate,
    request: Request,
    actor: User = Depends(require_admin),
    db: AsyncSession = Depends(get_db),
) -> McpStatusOut:
    _check_kind(body.kind)
    guide.save(body.kind, body.guide)
    server.refresh_instructions()  # 실행 중 MCP에 즉시 반영(다음 세션부터)
    await audit.log(db, "mcp.guide.update", actor=actor, detail=body.kind, ip=client_ip(request))
    await db.commit()
    return await _status(db)


@router.post("/guide/reset", response_model=McpStatusOut)
async def reset_guide(
    body: McpGuideReset,
    request: Request,
    actor: User = Depends(require_admin),
    db: AsyncSession = Depends(get_db),
) -> McpStatusOut:
    _check_kind(body.kind)
    guide.reset(body.kind)
    server.refresh_instructions()
    await audit.log(db, "mcp.guide.reset", actor=actor, detail=body.kind, ip=client_ip(request))
    await db.commit()
    return await _status(db)


@router.post("/enabled", response_model=McpStatusOut)
async def set_enabled(
    body: McpEnabledUpdate,
    request: Request,
    actor: User = Depends(require_admin),
    db: AsyncSession = Depends(get_db),
) -> McpStatusOut:
    row = await reports_svc.get_settings_row(db)
    row.mcp_enabled = bool(body.enabled)
    await audit.log(
        db, "mcp.enabled", actor=actor, detail=f"enabled={body.enabled}", ip=client_ip(request)
    )
    await db.commit()
    return await _status(db)
