"""비동기 SQLAlchemy 엔진 / 세션 / 선언적 베이스.

모든 타임스탬프는 UTC(timestamptz)로 저장한다. 비즈니스 날짜 계산은 KST 유틸
(core/timezone, Phase 1)을 경유한다 — 직접 now()로 날짜 버킷팅 금지.
"""

from collections.abc import AsyncGenerator

from sqlalchemy.ext.asyncio import (
    AsyncSession,
    async_sessionmaker,
    create_async_engine,
)
from sqlalchemy.orm import DeclarativeBase

from app.config import get_settings

settings = get_settings()

engine = create_async_engine(
    settings.database_url,
    echo=False,
    pool_pre_ping=True,
)

SessionLocal = async_sessionmaker(
    engine,
    expire_on_commit=False,
    class_=AsyncSession,
)


class Base(DeclarativeBase):
    """모든 ORM 모델의 베이스. Phase 1+에서 models/ 하위에 모델을 추가한다."""


async def get_db() -> AsyncGenerator[AsyncSession, None]:
    """FastAPI 의존성: 요청 단위 세션."""
    async with SessionLocal() as session:
        yield session
