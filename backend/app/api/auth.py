"""Local password accounts and the temporary PIN compatibility path."""

from fastapi import APIRouter, Depends, HTTPException, Request
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession
from starlette.concurrency import run_in_threadpool

from app.config import get_settings
from app.core import security
from app.core.deps import get_current_user
from app.core.ratelimit import client_ip, rate_limit
from app.db import get_db
from app.models.user import STATUS_ACTIVE, User
from app.schemas.auth import (
    ChangePasswordIn, ChangePinIn, LoginIn, LoginOut, RecoverIn, RegisterIn,
    ResetPasswordIn, SignupIn, TokenOut, UpgradeIn, VerifyEmailIn,
)
from app.services import audit, identity
from app.services.account_codes import consume_code
from app.services.installation import installation_options
from app.services.social import configured_providers

router = APIRouter(prefix="/api/auth", tags=["auth"])
_BAD_CRED = "로그인 정보가 올바르지 않습니다."
_LOCKED = "로그인 시도가 많아 계정이 일시 잠겼습니다. 잠시 후 다시 시도하세요."
_throttle = Depends(rate_limit(max_calls=30, window=60.0))


def _require_legacy() -> None:
    if not get_settings().legacy_login_enabled:
        raise HTTPException(403, "기존 PIN 로그인이 종료되었습니다.")


async def _session(db: AsyncSession, user: User, event: str, request: Request) -> LoginOut:
    identity.register_success(user)
    name = await identity.display_name(db, user)
    await audit.log(db, event, actor=user, ip=client_ip(request))
    access = security.create_jwt(user.id, user.role, name, user.auth_version)
    await db.commit()
    return LoginOut(access_token=access, role=user.role, display_name=name)


async def _authenticate(
    db: AsyncSession, body: LoginIn, request: Request, *, recovery: bool = False,
) -> User:
    ident = body.identifier.strip()
    candidates: list[User] = []
    if body.password is not None:
        column = User.email if "@" in ident else User.login_id
        user = await db.scalar(
            select(User).where(column == ident.lower(), User.status == STATUS_ACTIVE).with_for_update()
        )
        if user:
            candidates = [user]
    else:
        _require_legacy()
        if not recovery and security.looks_like_token(ident):
            user = await db.scalar(
                select(User).where(
                    User.token_lookup == security.token_lookup(ident),
                    User.status == STATUS_ACTIVE, User.login_id.is_(None),
                ).with_for_update()
            )
            if user:
                candidates = [user]
        if not candidates:
            candidates = await identity.find_active_by_name(db, ident)

    if any(identity.is_locked(user) for user in candidates):
        raise HTTPException(429, _LOCKED)

    matched = []
    for user in candidates:
        digest = user.password_hash if body.password is not None else user.pin_hash
        if await run_in_threadpool(security.verify_password, digest, body.password or body.pin or ""):
            matched.append(user)
    if not matched:
        for user in candidates:
            identity.register_failure(user)
        await audit.log(
            db, "token.recover.fail" if recovery else "login.fail",
            actor=candidates[0] if len(candidates) == 1 else None, ip=client_ip(request),
        )
        await db.commit()
        raise HTTPException(401, _BAD_CRED)
    if len(matched) > 1:
        raise HTTPException(409, {
            "message": "동명이인입니다. " + ("관리자에게 문의하세요." if recovery else "8자리 토큰으로 로그인하세요."),
            "candidates": [f"{u.name}#{u.name_ordinal}" for u in matched],
        })
    return matched[0]


@router.get("/options")
async def options(db: AsyncSession = Depends(get_db)) -> dict:
    policy = await installation_options(db)
    return {
        **policy,
        "legacy_login": not policy["setup_required"] and get_settings().legacy_login_enabled,
        "providers": [] if policy["setup_required"] else list(configured_providers()),
    }


@router.post("/signup", dependencies=[_throttle])
async def signup(body: SignupIn, request: Request, db: AsyncSession = Depends(get_db)) -> LoginOut:
    mode = (await installation_options(db))["registration"]
    if mode == "closed":
        raise HTTPException(403, "현재 신규 가입을 받지 않습니다.")
    if mode == "invite":
        await consume_code(db, body.invite_code or "", "invite")
    user = await identity.create_password_user(db, body)
    return await _session(db, user, "signup", request)


@router.post("/register", dependencies=[_throttle])
async def register(body: RegisterIn, request: Request, db: AsyncSession = Depends(get_db)) -> TokenOut:
    _require_legacy()
    settings = get_settings()
    if not settings.legacy_registration_enabled or (await installation_options(db))["registration"] != "open":
        raise HTTPException(403, "PIN으로 신규 가입할 수 없습니다.")
    user, tok = await identity.create_user(db, body.name, body.pin)
    dn = await identity.display_name(db, user)
    await audit.log(db, "register", actor=user, ip=client_ip(request))
    await db.commit()
    return TokenOut(token=tok, display_name=dn, role=user.role)


@router.post("/login", dependencies=[_throttle])
async def login(body: LoginIn, request: Request, db: AsyncSession = Depends(get_db)) -> LoginOut:
    user = await _authenticate(db, body, request)
    return await _session(db, user, "login.success", request)


async def _check_current(
    db: AsyncSession, user: User, request: Request, secret: str, *, pin: bool,
) -> None:
    await identity.lock_current(db, user)
    digest = user.pin_hash if pin else user.password_hash
    if not digest:
        raise HTTPException(400, "이 계정에 적용할 수 없는 로그인 방식입니다.")
    if identity.is_locked(user):
        raise HTTPException(429, _LOCKED)
    if not await run_in_threadpool(security.verify_password, digest, secret):
        identity.register_failure(user)
        await audit.log(db, "credential.check.fail", actor=user, ip=client_ip(request))
        await db.commit()
        raise HTTPException(400, "현재 PIN 또는 비밀번호가 올바르지 않습니다.")


@router.post("/upgrade", dependencies=[_throttle])
async def upgrade(
    body: UpgradeIn, request: Request,
    user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db),
) -> LoginOut:
    await _check_current(db, user, request, body.old_pin, pin=True)
    user.login_id = body.login_id
    await identity.replace_password(db, user, body.new_password)
    return await _session(db, user, "account.upgrade", request)


@router.post("/change-password", dependencies=[_throttle])
async def change_password(
    body: ChangePasswordIn, request: Request,
    user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db),
) -> LoginOut:
    await _check_current(db, user, request, body.old_password, pin=False)
    await identity.replace_password(db, user, body.new_password)
    return await _session(db, user, "password.change", request)


@router.post("/reset-password", dependencies=[_throttle])
async def reset_password(
    body: ResetPasswordIn, request: Request, db: AsyncSession = Depends(get_db),
) -> dict:
    code = await consume_code(db, body.code, "reset")
    user = await db.get(User, code.user_id)
    await identity.replace_password(db, user, body.new_password)
    await audit.log(db, "password.reset", target=str(user.id), ip=client_ip(request))
    await db.commit()
    return {"ok": True}


@router.post("/verify-email", dependencies=[_throttle])
async def verify_email(
    body: VerifyEmailIn, request: Request,
    user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db),
) -> dict:
    await identity.lock_current(db, user)
    code = await consume_code(db, body.code, "email", user.id)
    user.email = code.email
    await audit.log(db, "email.verify", actor=user, ip=client_ip(request))
    try:
        await db.commit()
    except IntegrityError as exc:
        await identity.handle_conflict(db, exc, "이메일")
        raise
    return {"ok": True}


async def _token_response(db: AsyncSession, user: User, request: Request, action: str) -> TokenOut:
    from app.services.workspace_tokens import require_personal_mcp

    await require_personal_mcp(db, user)
    if action.endswith(".rotate"):
        tok, lookup = await identity.generate_unique_token(db)
        user.token_enc = security.encrypt_token(tok)
        user.token_lookup = lookup
    else:
        tok = security.decrypt_token(user.token_enc)
    dn = await identity.display_name(db, user)
    await audit.log(db, action, actor=user, ip=client_ip(request))
    await db.commit()
    return TokenOut(token=tok, display_name=dn, role=user.role)


@router.post("/recover-token", dependencies=[_throttle])
async def recover_token(body: RecoverIn, request: Request, db: AsyncSession = Depends(get_db)) -> TokenOut:
    credentials = LoginIn(identifier=body.name, pin=body.pin)
    user = await _authenticate(db, credentials, request, recovery=True)
    identity.register_success(user)
    return await _token_response(db, user, request, f"token.recover.{body.action}")


@router.post("/rotate-token")
async def rotate_token(
    request: Request, user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db),
) -> TokenOut:
    await identity.lock_current(db, user)
    return await _token_response(db, user, request, "token.rotate")


@router.post("/change-pin", dependencies=[_throttle])
async def change_pin(
    body: ChangePinIn, request: Request,
    user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db),
) -> dict:
    _require_legacy()
    await _check_current(db, user, request, body.old_pin, pin=True)
    user.pin_hash = await run_in_threadpool(security.hash_password, body.new_pin)
    user.auth_version += 1
    session = await _session(db, user, "pin.change", request)
    return {"ok": True, "access_token": session.access_token}
