"""User 모델.

토큰은 평문 미저장: token_enc(암호화) + token_lookup(HMAC, 유니크 인덱스).
표시 이름은 저장하지 않고 조회 시 계산(동명이인 §6.2).
"""

import datetime as dt
import uuid

from sqlalchemy import Boolean, CheckConstraint, false, DateTime, Integer, LargeBinary, String
from sqlalchemy.dialects.postgresql import UUID
from sqlalchemy.orm import Mapped, mapped_column

from app.core.timezone import now_utc
from app.db import Base

# role / status 상수
ROLE_USER = "user"
ROLE_ADMIN = "admin"
ROLE_ROOT = "root"
STATUS_ACTIVE = "active"
STATUS_DISABLED = "disabled"


class User(Base):
    __tablename__ = "users"
    __table_args__ = (
        CheckConstraint(
            "(pin_hash IS NOT NULL AND login_id IS NULL AND password_hash IS NULL AND email IS NULL)"
            " OR (pin_hash IS NULL AND login_id IS NOT NULL AND password_hash IS NOT NULL)",
            name="ck_users_credentials",
        ),
    )

    id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), primary_key=True, default=uuid.uuid4
    )
    mcp_opted_in: Mapped[bool] = mapped_column(Boolean, server_default=false(), nullable=False)
    token_enc: Mapped[bytes] = mapped_column(LargeBinary, nullable=False)
    token_lookup: Mapped[str] = mapped_column(
        String(64), unique=True, index=True, nullable=False
    )
    name: Mapped[str] = mapped_column(String(100), index=True, nullable=False)
    name_ordinal: Mapped[int] = mapped_column(Integer, nullable=False, default=1)
    pin_hash: Mapped[str | None] = mapped_column(String(255))
    login_id: Mapped[str | None] = mapped_column(String(40), unique=True)
    email: Mapped[str | None] = mapped_column(String(254), unique=True)
    password_hash: Mapped[str | None] = mapped_column(String(255))
    auth_version: Mapped[int] = mapped_column(Integer, server_default="0")
    role: Mapped[str] = mapped_column(String(20), nullable=False, default=ROLE_USER)
    status: Mapped[str] = mapped_column(String(20), nullable=False, default=STATUS_ACTIVE)
    failed_attempts: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    locked_until: Mapped[dt.datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    created_at: Mapped[dt.datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=now_utc
    )
    last_active_at: Mapped[dt.datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
