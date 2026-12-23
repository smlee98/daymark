"""Explicit social links only. A callback cannot register or merge users."""

import datetime as dt
import re
import secrets
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from fastapi.security import HTTPAuthorizationCredentials
from pydantic import BaseModel, Field
from sqlalchemy import delete, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.auth import _check_current, _session
from app.core.deps import bearer, get_current_user
from app.core.ratelimit import client_ip, rate_limit
from app.core.timezone import now_utc
from app.db import get_db
from app.models.social import AuthIdentity, SocialFlow
from app.models.user import STATUS_ACTIVE, User
from app.services import audit, identity, social
from app.services.account_codes import lock_user
from app.services.installation import installation_options

router = APIRouter(prefix="/api/auth/social", tags=["social"])
_throttle = Depends(rate_limit(max_calls=20, window=60))
_TTL = 600
Provider = Literal["google", "github", "microsoft"]
Credentials = HTTPAuthorizationCredentials | None


class Start(BaseModel):
    action: Literal["login", "link"]
    password: str | None = Field(None, max_length=128)


class Callback(BaseModel):
    code: str = Field(min_length=1, max_length=4096)
    state: str = Field(pattern=r"^[A-Za-z0-9_-]{43}$")


class Confirm(BaseModel):
    password: str = Field(min_length=1, max_length=128)


def _client(provider: str, request: Request) -> social.Client:
    client = social.configured_providers().get(provider)
    if not client:
        raise HTTPException(404, "사용할 수 없는 로그인 방식입니다.")
    if request.headers.get("origin", client.origin) != client.origin:
        raise HTTPException(403, "설치 주소와 접속 주소가 다릅니다.")
    return client


@router.get("/links")
async def links(user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)):
    values = await db.scalars(select(AuthIdentity.provider).where(AuthIdentity.user_id == user.id))
    return {"linked": sorted(values)}


@router.post("/{provider}/start", dependencies=[_throttle])
async def start(
    provider: Provider, body: Start, request: Request, response: Response,
    creds: Credentials = Depends(bearer), db: AsyncSession = Depends(get_db),
):
    client = _client(provider, request)
    if (await installation_options(db))["setup_required"]:
        raise HTTPException(403, "설치를 먼저 완료해 주세요.")
    user = None
    if body.action == "link":
        user = await get_current_user(creds, db)
        if not body.password:
            raise HTTPException(400, "현재 비밀번호를 입력해 주세요.")
        await _check_current(db, user, request, body.password, pin=False)
        if await db.get(AuthIdentity, (user.id, provider)):
            raise HTTPException(409, "이미 연결한 로그인 방식입니다.")

    state, verifier = secrets.token_urlsafe(32), secrets.token_urlsafe(32)
    now = now_utc()
    await db.execute(delete(SocialFlow).where(SocialFlow.expires_at <= now))
    db.add(SocialFlow(
        provider=provider, state_hash=social.digest(state), challenge=social.digest(verifier),
        user_id=user.id if user else None, auth_version=user.auth_version if user else None,
        expires_at=now + dt.timedelta(seconds=_TTL),
    ))
    await db.commit()
    response.set_cookie(
        "wm_flow_" + provider, verifier, max_age=_TTL, httponly=True, samesite="lax",
        secure=client.origin.startswith("https:"), path=f"/api/auth/social/{provider}/complete",
    )
    response.headers["Cache-Control"] = "no-store"
    return {"url": social.authorization_url(client, state, verifier)}


@router.post("/{provider}/complete", dependencies=[_throttle])
async def complete(
    provider: Provider, body: Callback, request: Request, response: Response,
    creds: Credentials = Depends(bearer), db: AsyncSession = Depends(get_db),
):
    client = _client(provider, request)
    cookie = "wm_flow_" + provider
    verifier = request.cookies.get(cookie, "")
    if not re.fullmatch(r"[A-Za-z0-9_-]{43}", verifier):
        raise HTTPException(400, "인증을 시작한 브라우저에서 다시 시도해 주세요.")
    flow = await db.scalar(delete(SocialFlow).where(
        SocialFlow.state_hash == social.digest(body.state), SocialFlow.provider == provider,
        SocialFlow.challenge == social.digest(verifier), SocialFlow.expires_at > now_utc(),
    ).returning(SocialFlow))
    if not flow:
        raise HTTPException(400, "인증 요청이 만료되었거나 올바르지 않습니다.")
    if flow.user_id is not None:
        actor = await get_current_user(creds, db)
        if actor.id != flow.user_id or actor.auth_version != flow.auth_version:
            raise HTTPException(403, "인증을 시작한 계정으로 다시 시도해 주세요.")
    # Atomically claim before contacting the provider; no DB locks across network calls.
    await db.commit()
    response.delete_cookie(cookie, path=f"/api/auth/social/{provider}/complete")
    response.headers["Cache-Control"] = "no-store"
    issuer, subject = await social.exchange(client, body.code, verifier)
    if flow.user_id is not None:
        user = await get_current_user(creds, db)
        await identity.lock_current(db, user)
        if user.id != flow.user_id or user.auth_version != flow.auth_version or not user.password_hash:
            raise HTTPException(403, "계정이 변경되었습니다. 다시 연결해 주세요.")
        db.add(AuthIdentity(user_id=user.id, provider=provider, issuer=issuer, subject=subject))
        await audit.log(db, "social.link", actor=user, detail=provider, ip=client_ip(request))
        try:
            await db.commit()
        except IntegrityError as exc:
            await identity.handle_conflict(db, exc, "외부 계정")
            raise
        return {"action": "link"}

    # Serialize login with unlink and recheck the exact mapping after obtaining the user lock.
    match = select(AuthIdentity.user_id).where(
        AuthIdentity.provider == provider, AuthIdentity.issuer == issuer, AuthIdentity.subject == subject,
    )
    uid = await db.scalar(match)
    if uid is None:
        raise HTTPException(401, detail={
            "code": "social_not_linked",
            "message": "아이디와 비밀번호로 로그인한 뒤 내 계정에서 먼저 연결해 주세요.",
        })
    user = await lock_user(db, uid)
    if not user or user.status != STATUS_ACTIVE or await db.scalar(match) != uid:
        raise HTTPException(401, "이 계정으로 로그인할 수 없습니다.")
    if identity.is_locked(user):
        raise HTTPException(429, "잠시 후 다시 시도해 주세요.")
    session = await _session(db, user, "social.login", request)
    return {"action": "login", **session.model_dump()}


@router.delete("/{provider}", dependencies=[_throttle])
async def unlink(
    provider: Provider, body: Confirm, request: Request,
    user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db),
):
    # A working local password is mandatory even if the provider was switched off.
    await _check_current(db, user, request, body.password, pin=False)
    removed = await db.scalar(delete(AuthIdentity).where(
        AuthIdentity.provider == provider, AuthIdentity.user_id == user.id,
    ).returning(AuthIdentity.provider))
    if not removed:
        raise HTTPException(404, "연결된 계정이 없습니다.")
    await db.execute(delete(SocialFlow).where(SocialFlow.user_id == user.id, SocialFlow.provider == provider))
    await audit.log(db, "social.unlink", actor=user, detail=provider, ip=client_ip(request))
    await db.commit()
    return {"ok": True}
