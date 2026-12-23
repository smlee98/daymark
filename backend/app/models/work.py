"""업무 도메인 모델: WorkSummary / Issue / Goal."""

import datetime as dt
import uuid

from sqlalchemy import Date, DateTime, ForeignKey, Index, String, Text, UniqueConstraint
from sqlalchemy.dialects.postgresql import UUID
from sqlalchemy.orm import Mapped, mapped_column

from app.core.timezone import now_utc
from app.db import Base
from app.record_scope import ScopedRecord

# enums (앱 레벨 상수)
SOURCE_CLAUDE = "claude_code"
SOURCE_MANUAL = "manual"

ISSUE_STATUSES = ("open", "in_progress", "resolved", "closed")
ISSUE_PRIORITIES = ("low", "medium", "high", "critical")
GOAL_STATUSES = ("active", "achieved", "dropped")


def _uid_col() -> Mapped[uuid.UUID]:
    return mapped_column(
        UUID(as_uuid=True),
        ForeignKey("users.id", ondelete="CASCADE"),
        index=True,
        nullable=False,
    )


class WorkSummary(ScopedRecord, Base):
    __tablename__ = "work_summaries"
    __table_args__ = (
        Index("ix_work_summaries_user_created", "user_id", "created_at", "id"),
        UniqueConstraint("work_item_id", name="uq_work_summaries_work_item_id"),
    )

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    user_id: Mapped[uuid.UUID] = _uid_col()
    work_date: Mapped[dt.date] = mapped_column(Date, index=True, nullable=False)
    title: Mapped[str | None] = mapped_column(String(200), nullable=True)
    summary: Mapped[str] = mapped_column(Text, nullable=False)
    raw_input: Mapped[str | None] = mapped_column(Text, nullable=True)
    source: Mapped[str] = mapped_column(String(20), nullable=False, default=SOURCE_MANUAL)
    created_at: Mapped[dt.datetime] = mapped_column(DateTime(timezone=True), default=now_utc, nullable=False)
    updated_at: Mapped[dt.datetime] = mapped_column(
        DateTime(timezone=True), default=now_utc, onupdate=now_utc, nullable=False
    )


class Issue(ScopedRecord, Base):
    __tablename__ = "issues"
    __table_args__ = (
        Index("ix_issues_user_created", "user_id", "created_at", "id"),
        UniqueConstraint("work_item_id", name="uq_issues_work_item_id"),
    )

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    user_id: Mapped[uuid.UUID] = _uid_col()
    title: Mapped[str] = mapped_column(String(300), nullable=False)
    description: Mapped[str | None] = mapped_column(Text, nullable=True)
    status: Mapped[str] = mapped_column(String(20), nullable=False, default="open")
    priority: Mapped[str] = mapped_column(String(20), nullable=False, default="medium")
    resolution: Mapped[str | None] = mapped_column(Text, nullable=True)
    opened_at: Mapped[dt.datetime] = mapped_column(DateTime(timezone=True), default=now_utc, nullable=False)
    resolved_at: Mapped[dt.datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    # 누가 해결했는지(소유자 또는 공유받은 사람). 사용자 삭제 시 NULL.
    resolved_by: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    created_at: Mapped[dt.datetime] = mapped_column(DateTime(timezone=True), default=now_utc, nullable=False)
    updated_at: Mapped[dt.datetime] = mapped_column(
        DateTime(timezone=True), default=now_utc, onupdate=now_utc, nullable=False
    )


class Goal(ScopedRecord, Base):
    __tablename__ = "goals"
    __table_args__ = (
        Index("ix_goals_user_created", "user_id", "created_at", "id"),
        UniqueConstraint("work_item_id", name="uq_goals_work_item_id"),
    )

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    user_id: Mapped[uuid.UUID] = _uid_col()
    title: Mapped[str] = mapped_column(String(300), nullable=False)
    description: Mapped[str | None] = mapped_column(Text, nullable=True)
    target_date: Mapped[dt.date | None] = mapped_column(Date, nullable=True)
    status: Mapped[str] = mapped_column(String(20), nullable=False, default="active")
    # 어떻게 달성했는지 설명(이슈 resolution 과 대칭, 선택)
    resolution: Mapped[str | None] = mapped_column(Text, nullable=True)
    achieved_at: Mapped[dt.datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    # 누가 달성 처리했는지(소유자 또는 공유받은 사람). 사용자 삭제 시 NULL.
    achieved_by: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    created_at: Mapped[dt.datetime] = mapped_column(DateTime(timezone=True), default=now_utc, nullable=False)
    updated_at: Mapped[dt.datetime] = mapped_column(
        DateTime(timezone=True), default=now_utc, onupdate=now_utc, nullable=False
    )
