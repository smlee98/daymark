"""사용자 식별/인증 서비스.

- 동명이인 순번(name_ordinal): 생성 시점 동일 name 보유자 수 + 1 (KST created_at 순서와 일치)
- 표시 이름: 동일 name 보유자 1명이면 name, 2명 이상이면 name#ordinal
- 실패 잠금: MAX_FAILED 초과 시 LOCK_MINUTES 동안 잠금
"""

import datetime as dt

from fastapi import HTTPException
from sqlalchemy import func, select, text
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession
from starlette.concurrency import run_in_threadpool

from app.core import security
from app.core.timezone import now_utc
from app.models.user import STATUS_ACTIVE, ROLE_USER, User
from app.schemas.auth import PasswordAccount
from app.services.account_codes import lock_user, revoke_codes
from app.services.workspaces import ensure_personal

MAX_FAILED = 5
LOCK_MINUTES = 15


async def _count_name(session: AsyncSession, name: str) -> int:
    res = await session.execute(
        select(func.count()).select_from(User).where(User.name == name)
    )
    return int(res.scalar_one())


async def generate_unique_token(session: AsyncSession) -> tuple[str, str]:
    for _ in range(30):
        tok = security.generate_token()
        lookup = security.token_lookup(tok)
        exists = await session.execute(select(User.id).where(User.token_lookup == lookup))
        if exists.first() is None:
            return tok, lookup
    raise RuntimeError("고유 토큰 생성 실패")


async def create_user(
    session: AsyncSession, name: str, pin: str | None = None, role: str = ROLE_USER,
    *, login_id: str | None = None, password_hash: str | None = None,
) -> tuple[User, str]:
    # Serialize same-name signups across workers before assigning the display suffix.
    await session.execute(text("SELECT pg_advisory_xact_lock(713, hashtext(:name))"), {"name": name})
    ordinal = await _count_name(session, name) + 1
    tok, lookup = await generate_unique_token(session)
    user = User(
        token_enc=security.encrypt_token(tok),
        token_lookup=lookup,
        name=name,
        name_ordinal=ordinal,
        pin_hash=await run_in_threadpool(security.hash_password, pin) if pin else None,
        login_id=login_id,
        password_hash=password_hash,
        role=role,
    )
    session.add(user)
    await session.flush()
    await ensure_personal(session, user)
    return user, tok


async def display_name(session: AsyncSession, user: User) -> str:
    total = await _count_name(session, user.name)
    return user.name if total <= 1 else f"{user.name}#{user.name_ordinal}"


async def create_password_user(
    db: AsyncSession, account: PasswordAccount, role: str = ROLE_USER
) -> User:
    digest = await run_in_threadpool(security.hash_password, account.password)
    try:
        user, _ = await create_user(
            db, account.name, role=role, login_id=account.login_id, password_hash=digest,
        )
        return user
    except IntegrityError as exc:
        await handle_conflict(db, exc, "아이디")
        raise


async def handle_conflict(db: AsyncSession, exc: IntegrityError, field: str) -> None:
    await db.rollback()
    if getattr(exc.orig, "sqlstate", None) == "23505":
        raise HTTPException(409, f"이미 사용 중인 {field}입니다.") from None


async def lock_current(db: AsyncSession, user: User) -> User:
    version = user.auth_version
    current = await lock_user(db, user.id)
    if current is None or current.status != STATUS_ACTIVE or current.auth_version != version:
        raise HTTPException(401, "다시 로그인해 주세요.")
    return current


async def replace_password(db: AsyncSession, user: User, password: str) -> None:
    user.password_hash = await run_in_threadpool(security.hash_password, password)
    user.pin_hash = None
    user.auth_version += 1
    user.failed_attempts = 0
    user.locked_until = None
    try:
        await db.flush()
    except IntegrityError as exc:
        await handle_conflict(db, exc, "아이디")
        raise
    await revoke_codes(db, user.id)


async def get_by_token(session: AsyncSession, token: str) -> User | None:
    res = await session.execute(
        select(User).where(User.token_lookup == security.token_lookup(token))
    )
    return res.scalar_one_or_none()


async def find_active_by_name(session: AsyncSession, name: str) -> list[User]:
    res = await session.execute(
        select(User)
        .where(User.name == name, User.status == STATUS_ACTIVE, User.login_id.is_(None))
        .order_by(User.created_at, User.id)
        .with_for_update()
    )
    return list(res.scalars().all())


def is_locked(user: User) -> bool:
    return user.locked_until is not None and user.locked_until > now_utc()


def register_failure(user: User) -> None:
    user.failed_attempts += 1
    if user.failed_attempts >= MAX_FAILED:
        user.locked_until = now_utc() + dt.timedelta(minutes=LOCK_MINUTES)
        user.failed_attempts = 0


def register_success(user: User) -> None:
    user.failed_attempts = 0
    user.locked_until = None
    user.last_active_at = now_utc()
