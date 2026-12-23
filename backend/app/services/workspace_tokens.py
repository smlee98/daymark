"""Workspace credentials never resolve through the legacy account token table."""

import secrets
from uuid import UUID

from fastapi import HTTPException
from sqlalchemy import select

from app.config import get_settings
from app.core.security import token_lookup
from app.core.timezone import now_utc
from app.models.report import AppSettings
from app.models.user import User
from app.models.workspace import Membership, Workspace
from app.models.workspace_token import WorkspaceToken
from app.services.workspaces import membership_is_current, membership_scope

PREFIX = "wm_ws_"


def new_secret():
    return PREFIX + secrets.token_urlsafe(32)


async def enabled(db):
    if not get_settings().mcp_enabled:
        return False
    row = await db.get(AppSettings, 1)
    return row is None or row.mcp_enabled


async def require_personal_mcp(db, user):
    if not user.mcp_opted_in or not await enabled(db):
        raise HTTPException(403, "계정 또는 설치에서 MCP 사용이 꺼져 있습니다.")


def _values(mapping, key):
    if hasattr(mapping, "getlist"):
        return mapping.getlist(key)
    return [mapping[key]] if key in mapping else []


async def authenticate(ctx, db, *, write=False):
    if not await enabled(db):
        raise ValueError("MCP 사용이 중지되어 있습니다.")
    request = ctx.request_context.request
    headers = request.headers if request is not None else {}
    auth = _values(headers, "authorization")
    scheme, _, secret = auth[0].partition(" ") if len(auth) == 1 else ("", "", "")
    secret = secret.strip()
    if scheme.lower() != "bearer" or not secret.startswith(PREFIX):
        raise ValueError("공간 MCP 토큰이 필요합니다.")
    digest = token_lookup(secret)
    # Lock the membership first, as in issuance, revocation and role changes.
    # Re-read the credential after waiting so an intervening revoke wins.
    member = await db.scalar(
        select(Membership).join(Workspace, Workspace.id == Membership.workspace_id)
        .join(User, User.id == Membership.user_id)
        .join(WorkspaceToken, WorkspaceToken.membership_id == Membership.id)
        .where(WorkspaceToken.token_hash == digest, Membership.role != "guest", User.mcp_opted_in.is_(True),
               *membership_is_current(), membership_scope())
        .with_for_update(of=Membership)
    )
    invalid = "유효하지 않거나 만료된 공간 MCP 토큰입니다."
    if member is None:
        raise ValueError(invalid)
    token = await db.scalar(select(WorkspaceToken).where(
        WorkspaceToken.token_hash == digest, WorkspaceToken.membership_id == member.id,
        WorkspaceToken.workspace_id == member.workspace_id, WorkspaceToken.revoked_at.is_(None),
        WorkspaceToken.expires_at > now_utc(),
    ).with_for_update())
    if token is None:
        raise ValueError(invalid)
    selectors = _values(headers, "x-workspace-id") + _values(getattr(request, "query_params", {}), "workspace_id")
    if any(UUID(value) != member.workspace_id for value in selectors):
        raise ValueError("토큰에 지정된 공간과 요청한 공간이 다릅니다.")
    if write and token.scope != "write":
        raise ValueError("읽기 전용 공간 토큰으로는 작성할 수 없습니다.")
    return member, token
