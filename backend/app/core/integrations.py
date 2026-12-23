"""Installation-wide permissions for optional integrations."""

from fastapi import HTTPException

from app.config import get_settings


def require_scm_enabled() -> None:
    if not get_settings().scm_enabled:
        raise HTTPException(status_code=403, detail="형상관리 연동이 비활성화되어 있습니다.")


def require_mcp_enabled() -> None:
    if not get_settings().mcp_enabled:
        raise HTTPException(status_code=403, detail="이 설치에서 MCP가 비활성화되어 있습니다.")


def llm_available() -> bool:
    settings = get_settings()
    return settings.llm_enabled and bool(settings.llm_base_url.strip())


def require_llm_available() -> None:
    if not get_settings().llm_enabled:
        raise HTTPException(status_code=403, detail="AI 보고서 연동이 비활성화되어 있습니다.")
    if not llm_available():
        raise HTTPException(status_code=409, detail="AI 보고서 서버 주소가 설정되지 않았습니다.")
