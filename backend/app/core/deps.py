"""FastAPI 인증 의존성: JWT Bearer → 현재 사용자 / 관리자 가드."""

import uuid

from fastapi import Depends, HTTPException
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core import security
from app.db import get_db
from app.models.user import ROLE_ADMIN, ROLE_ROOT, STATUS_ACTIVE, User

bearer = HTTPBearer(auto_error=False)


async def get_current_user(
    creds: HTTPAuthorizationCredentials | None = Depends(bearer),
    db: AsyncSession = Depends(get_db),
) -> User:
    if creds is None:
        raise HTTPException(status_code=401, detail="인증 토큰이 없습니다")
    try:
        payload = security.decode_jwt(creds.credentials)
        uid = uuid.UUID(payload["sub"])
    except Exception:
        raise HTTPException(status_code=401, detail="유효하지 않은 토큰입니다")

    res = await db.execute(select(User).where(User.id == uid))
    user = res.scalar_one_or_none()
    if user is None or user.status != STATUS_ACTIVE:
        raise HTTPException(status_code=401, detail="사용자를 찾을 수 없습니다")
    if payload.get("ver", 0) != user.auth_version:
        raise HTTPException(status_code=401, detail="다시 로그인해 주세요.")
    return user


def require_admin(user: User = Depends(get_current_user)) -> User:
    if user.role not in (ROLE_ADMIN, ROLE_ROOT):
        raise HTTPException(status_code=403, detail="관리자 권한이 필요합니다")
    return user


def require_root(user: User = Depends(get_current_user)) -> User:
    if user.role != ROLE_ROOT:
        raise HTTPException(status_code=403, detail="root 권한이 필요합니다")
    return user
