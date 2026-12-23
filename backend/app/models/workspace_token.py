import datetime as dt
from uuid import UUID, uuid4

from sqlalchemy import CheckConstraint, DateTime, ForeignKeyConstraint, Index, String
from sqlalchemy.orm import Mapped, mapped_column

from app.core.timezone import now_utc
from app.db import Base


class WorkspaceToken(Base):
    __tablename__ = "workspace_tokens"
    __table_args__ = (
        ForeignKeyConstraint(["workspace_id", "membership_id"],
                             ["memberships.workspace_id", "memberships.id"], ondelete="CASCADE"),
        CheckConstraint("scope IN ('read', 'write')", name="ck_workspace_token_scope"),
        CheckConstraint("expires_at > created_at", name="ck_workspace_token_expiry"),
        Index("ix_workspace_tokens_membership", "membership_id", "created_at"),
    )

    id: Mapped[UUID] = mapped_column(primary_key=True, default=uuid4)
    workspace_id: Mapped[UUID]
    membership_id: Mapped[UUID]
    name: Mapped[str] = mapped_column(String(80))
    scope: Mapped[str] = mapped_column(String(8))
    token_hash: Mapped[str] = mapped_column(String(64), unique=True)
    created_at: Mapped[dt.datetime] = mapped_column(DateTime(timezone=True), default=now_utc)
    expires_at: Mapped[dt.datetime] = mapped_column(DateTime(timezone=True))
    revoked_at: Mapped[dt.datetime | None] = mapped_column(DateTime(timezone=True))
