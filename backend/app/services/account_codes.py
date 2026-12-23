"""One-time codes for offline account onboarding and recovery."""

import hashlib
import re
import uuid

from fastapi import HTTPException
from sqlalchemy import select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.timezone import now_utc
from app.models.account_code import AccountCode
from app.models.user import ROLE_ADMIN, ROLE_ROOT, STATUS_ACTIVE, User

_TOKEN = re.compile(r"[A-Za-z0-9_-]{43}")


def code_digest(raw: str) -> str:
    # Codes contain 32 cryptographically random bytes. Store only their digest.
    return hashlib.sha256(raw.encode("ascii")).hexdigest()


async def lock_user(db: AsyncSession, user_id: uuid.UUID) -> User | None:
    return await db.scalar(
        select(User)
        .where(User.id == user_id)
        .with_for_update()
        .execution_options(populate_existing=True)
    )


async def lock_admin_action(
    db: AsyncSession, actor: User, target_id: uuid.UUID | None, *, root_only: bool = False,
) -> User | None:
    """Serialize issuance and revocation, including changes to the issuer's own role."""
    version = actor.auth_version
    ids = {actor.id}
    if target_id:
        ids.add(target_id)
    rows = await db.scalars(
        select(User).where(User.id.in_(ids)).order_by(User.id)
        .with_for_update().execution_options(populate_existing=True)
    )
    users = {user.id: user for user in rows}
    current = users.get(actor.id)
    if current is None or current.status != STATUS_ACTIVE or current.auth_version != version:
        raise HTTPException(401, "다시 로그인해 주세요.")
    if current.role != ROLE_ROOT and (root_only or current.role != ROLE_ADMIN):
        raise HTTPException(403, "관리자 권한이 필요합니다.")
    return users.get(target_id)


def _invalid_code() -> HTTPException:
    return HTTPException(status_code=400, detail="코드가 올바르지 않거나 이미 만료됐어요.")


async def revoke_codes(db: AsyncSession, user_id: uuid.UUID, *, issued: bool = False) -> None:
    """Invalidate outstanding codes after credential, role or status changes."""
    scope = AccountCode.user_id == user_id
    if issued:
        scope = scope | (AccountCode.issued_by == user_id)
    await db.execute(
        update(AccountCode)
        .where(scope, AccountCode.consumed_at.is_(None))
        .values(consumed_at=now_utc())
    )


async def consume_code(
    db: AsyncSession, raw: str, kind: str, user_id: uuid.UUID | None = None
) -> AccountCode:
    """Claim a code in the caller's transaction; roll back if its action fails."""
    raw = raw.strip()
    if not _TOKEN.fullmatch(raw) or (kind == "email" and user_id is None):
        raise _invalid_code()

    predicates = [
        AccountCode.code_hash == code_digest(raw),
        AccountCode.kind == kind,
        AccountCode.consumed_at.is_(None),
    ]
    if user_id is not None:
        predicates.append(AccountCode.user_id == user_id)
    if kind == "invite":
        predicates.append(AccountCode.user_id.is_(None))
    else:
        # Issuance and consumption lock account first, code rows second.
        target_id = await db.scalar(
            select(AccountCode.user_id).where(*predicates, AccountCode.expires_at > now_utc())
        )
        if target_id is None:
            raise _invalid_code()
        target = await lock_user(db, target_id)
        if (
            target is None or target.status != STATUS_ACTIVE or not target.login_id
            or (kind == "reset" and target.role == ROLE_ROOT)
        ):
            raise _invalid_code()
        predicates.append(AccountCode.user_id == target.id)

    now = now_utc()
    result = await db.execute(
        update(AccountCode)
        .where(*predicates, AccountCode.expires_at > now)
        .values(consumed_at=now)
        .returning(AccountCode)
    )
    code = result.scalar_one_or_none()
    if code is None:
        raise _invalid_code()
    return code
