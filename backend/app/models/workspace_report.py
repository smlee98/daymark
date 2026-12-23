"""Report manifests store references and a digest, never a cached document."""

import datetime as dt
from uuid import UUID, uuid4

from sqlalchemy import DateTime, ForeignKeyConstraint, Index, String, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column

from app.core.timezone import now_utc
from app.db import Base


class WorkspaceReport(Base):
    __tablename__ = "workspace_reports"
    __table_args__ = (
        ForeignKeyConstraint(["workspace_id", "membership_id"], ["memberships.workspace_id", "memberships.id"],
                             ondelete="CASCADE"),
        UniqueConstraint("workspace_id", "id", name="uq_report_space_id"),
        Index("ix_workspace_reports_recent", "membership_id", "created_at", "id"),
    )
    id: Mapped[UUID] = mapped_column(primary_key=True, default=uuid4)
    workspace_id: Mapped[UUID]
    membership_id: Mapped[UUID]
    digest: Mapped[str] = mapped_column(String(64))
    created_at: Mapped[dt.datetime] = mapped_column(DateTime(timezone=True), default=now_utc)
    invalidated_at: Mapped[dt.datetime | None] = mapped_column(DateTime(timezone=True))


class WorkspaceReportSource(Base):
    __tablename__ = "workspace_report_sources"
    __table_args__ = (
        ForeignKeyConstraint(["workspace_id", "report_id"], ["workspace_reports.workspace_id", "workspace_reports.id"],
                             ondelete="CASCADE"),
        ForeignKeyConstraint(["workspace_id", "work_item_id"], ["work_items.workspace_id", "work_items.id"],
                             ondelete="CASCADE"),
    )
    workspace_id: Mapped[UUID]
    report_id: Mapped[UUID] = mapped_column(primary_key=True)
    work_item_id: Mapped[UUID] = mapped_column(primary_key=True)
