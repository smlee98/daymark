"""Only a web session may manage its own membership's MCP credentials."""

from datetime import timedelta
from typing import Literal
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Response
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.space_records import current_member
from app.core.security import token_lookup
from app.core.timezone import now_utc
from app.db import get_db
from app.models.user import User
from app.models.workspace import Membership
from app.models.workspace_token import WorkspaceToken
from app.services.organization_lifecycle import log_member_action
from app.services.workspace_tokens import new_secret, require_personal_mcp

router = APIRouter(prefix="/api/workspaces/{workspace_id}/mcp-tokens", tags=["workspace MCP"])


class TokenRequest(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True, extra="forbid")
    name: str = Field(min_length=1, max_length=80)
    scope: Literal["read", "write"] = "read"
    expires_in_days: int = Field(default=30, ge=1, le=90, strict=True)


async def owner(member: Membership = Depends(current_member)):
    if member.role == "guest":
        raise HTTPException(403, "게스트는 공간 MCP 토큰을 관리할 수 없습니다.")
    return member


def _owned(member):
    return select(WorkspaceToken).where(
        WorkspaceToken.workspace_id == member.workspace_id, WorkspaceToken.membership_id == member.id,
    )


def _public(row):
    return dict(id=row.id, name=row.name, scope=row.scope, created_at=row.created_at,
                expires_at=row.expires_at, revoked_at=row.revoked_at)


@router.get("")
async def tokens(member: Membership = Depends(owner), db: AsyncSession = Depends(get_db)):
    rows = await db.scalars(_owned(member).order_by(WorkspaceToken.created_at.desc()))
    return [_public(row) for row in rows]


@router.post("", status_code=201)
async def issue(body: TokenRequest, member: Membership = Depends(owner), db: AsyncSession = Depends(get_db)):
    await require_personal_mcp(db, await db.get(User, member.user_id))
    secret = new_secret()
    now = now_utc()
    expiry = now + timedelta(days=body.expires_in_days)
    row = WorkspaceToken(
        workspace_id=member.workspace_id, membership_id=member.id, token_hash=token_lookup(secret),
        name=body.name, scope=body.scope, created_at=now,
        expires_at=min(expiry, member.expires_at) if member.expires_at else expiry,
    )
    db.add(row)
    await log_member_action(db, member, "mcp_token_issued")
    await db.commit()
    return {**_public(row), "token": secret}


@router.delete("/{token_id}", status_code=204)
async def revoke(token_id: UUID, member: Membership = Depends(owner), db: AsyncSession = Depends(get_db)):
    row = await db.scalar(_owned(member).where(WorkspaceToken.id == token_id).with_for_update())
    if not row:
        raise HTTPException(404, "토큰을 찾을 수 없습니다.")
    if row.revoked_at is None:
        row.revoked_at = now_utc()
        await log_member_action(db, member, "mcp_token_revoked")
        await db.commit()
    return Response(status_code=204)
