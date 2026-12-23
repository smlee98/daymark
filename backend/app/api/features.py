"""Browser navigation capabilities: local read only, without provider probes."""

from fastapi import APIRouter, Depends
from pydantic import BaseModel
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import get_settings
from app.core.deps import get_current_user
from app.db import get_db
from app.models.report import AppSettings
from app.models.scm import ScmCredential
from app.services.scm import capabilities, connection_key
from app.models.user import ROLE_ADMIN, ROLE_ROOT, User

router = APIRouter(prefix="/api", tags=["features"])


class Feature(BaseModel):
    enabled: bool
    configured: bool
    connected: bool
    can_manage: bool


class ScmFeature(Feature):
    scm_type: str | None = None
    capabilities: list[str] | None = None


class McpFeature(Feature):
    opted_in: bool
    usable: bool


class Features(BaseModel):
    scm: ScmFeature
    llm: Feature
    mcp: McpFeature
    public_api_url: str | None


@router.get("/features", response_model=Features, response_model_exclude_unset=True)
async def get_features(
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> Features:
    settings = get_settings()
    row = await db.get(AppSettings, 1)
    is_admin = user.role in (ROLE_ADMIN, ROLE_ROOT)
    scm_configured = bool(row and row.scm_type and row.scm_base_url)
    scm_connected = False
    if settings.scm_enabled and scm_configured:
        credential = await db.execute(select(ScmCredential.id).where(ScmCredential.user_id == user.id,
            ScmCredential.connection == connection_key(row.scm_type, row.scm_base_url)))
        scm_connected = credential.scalar_one_or_none() is not None

    llm_configured = bool(settings.llm_base_url.strip())
    mcp_enabled = settings.mcp_enabled and (row.mcp_enabled if row is not None else True)
    return Features(
        scm=ScmFeature(
            **({"scm_type": "github", "capabilities": capabilities("github")}
               if settings.scm_enabled and row and row.scm_type == "github" else {}),
            enabled=settings.scm_enabled,
            configured=scm_configured,
            connected=scm_connected,
            can_manage=settings.scm_enabled and user.role == ROLE_ROOT,
        ),
        llm=Feature(
            enabled=settings.llm_enabled,
            configured=llm_configured,
            connected=settings.llm_enabled and llm_configured and bool(row and row.default_model),
            can_manage=settings.llm_enabled and is_admin,
        ),
        mcp=McpFeature(
            enabled=mcp_enabled,
            configured=bool(settings.public_api_url),
            connected=mcp_enabled and user.mcp_opted_in,
            opted_in=user.mcp_opted_in,
            usable=mcp_enabled and user.mcp_opted_in,
            can_manage=settings.mcp_enabled and is_admin,
        ),
        public_api_url=settings.public_api_url,
    )
