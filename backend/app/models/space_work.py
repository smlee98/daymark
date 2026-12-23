"""New workspace items are never read through unscoped legacy queries."""
import datetime as dt
import uuid

from sqlalchemy import BigInteger, Boolean, CheckConstraint, Date, DateTime, ForeignKey, ForeignKeyConstraint, Index, String, UniqueConstraint
from sqlalchemy.ext.hybrid import hybrid_method
from sqlalchemy.orm import Mapped, mapped_column

from app.core.timezone import now_utc
from app.db import Base


class WorkItem(Base):
    __tablename__ = "work_items"
    __table_args__ = (
        ForeignKeyConstraint(["workspace_id", "creator_membership_id"], ["memberships.workspace_id", "memberships.id"]),
        ForeignKeyConstraint(["workspace_id", "recipient_id"], ["memberships.workspace_id", "memberships.user_id"]),
        ForeignKeyConstraint(["workspace_id", "team_id"], ["teams.workspace_id", "teams.id"]),
        ForeignKeyConstraint(["workspace_id", "project_id"], ["projects.workspace_id", "projects.id"]),
        ForeignKeyConstraint(["workspace_id", "collection_id"], ["projects.workspace_id", "projects.id"],
                             name="fk_work_item_collection"),
        Index("ix_work_item_collection", "workspace_id", "collection_id"),
        CheckConstraint(
            "visibility IN ('private','user','team','project','organization') AND "
            "(visibility = 'user' AND kind = 'task') = (recipient_id IS NOT NULL) AND "
            "(visibility = 'team') = (team_id IS NOT NULL) AND "
            "(visibility = 'project') = (project_id IS NOT NULL)", name="ck_work_item_target",
        ),
        Index("ix_space_items", "workspace_id", "created_at", "id"),
        UniqueConstraint("workspace_id", "id", name="uq_work_item_space_id"),
    )
    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    workspace_id: Mapped[uuid.UUID]
    creator_membership_id: Mapped[uuid.UUID]
    creator_access: Mapped[bool] = mapped_column(Boolean, server_default="true")
    kind: Mapped[str] = mapped_column(String(16))
    visibility: Mapped[str] = mapped_column(String(16))
    recipient_id: Mapped[uuid.UUID | None]
    team_id: Mapped[uuid.UUID | None]
    project_id: Mapped[uuid.UUID | None]
    collection_id: Mapped[uuid.UUID | None]
    created_at: Mapped[dt.datetime] = mapped_column(DateTime(timezone=True), default=now_utc)

    @hybrid_method
    def creator_is(self, membership_id):
        # Historical attribution survives a departure, creator privileges do not.
        return self.creator_access & (self.creator_membership_id == membership_id)


class RecordRecipient(Base):
    __tablename__ = "record_recipients"
    __table_args__ = (
        ForeignKeyConstraint(["workspace_id", "work_item_id"], ["work_items.workspace_id", "work_items.id"]),
        ForeignKeyConstraint(["workspace_id", "user_id"], ["memberships.workspace_id", "memberships.user_id"]),
    )
    workspace_id: Mapped[uuid.UUID] = mapped_column(primary_key=True)
    work_item_id: Mapped[uuid.UUID] = mapped_column(primary_key=True)
    user_id: Mapped[uuid.UUID] = mapped_column(primary_key=True)
    can_complete: Mapped[bool] = mapped_column(Boolean, server_default="false")
    hidden: Mapped[bool] = mapped_column(Boolean, server_default="false")


class WorkspaceLink(Base):
    __tablename__ = "workspace_links"
    __table_args__ = (
        ForeignKeyConstraint(["workspace_id", "a_id"], ["work_items.workspace_id", "work_items.id"]),
        ForeignKeyConstraint(["workspace_id", "b_id"], ["work_items.workspace_id", "work_items.id"]),
        CheckConstraint("a_id < b_id", name="ck_workspace_link_order"),
        UniqueConstraint("workspace_id", "a_id", "b_id", name="uq_workspace_link_pair"),
    )
    id: Mapped[uuid.UUID] = mapped_column(primary_key=True)
    workspace_id: Mapped[uuid.UUID]
    a_id: Mapped[uuid.UUID]
    b_id: Mapped[uuid.UUID]
    created_at: Mapped[dt.datetime] = mapped_column(DateTime(timezone=True))


class Task(Base):
    __tablename__ = "tasks"
    __table_args__ = (
        CheckConstraint("status IN ('open', 'in_progress', 'done')", name="ck_tasks_status"),
        CheckConstraint("priority IN ('low', 'normal', 'high')", name="ck_tasks_priority"),
        CheckConstraint("start_date <= due_date", name="ck_tasks_dates"),
    )
    id: Mapped[uuid.UUID] = mapped_column(ForeignKey("work_items.id", ondelete="CASCADE"), primary_key=True)
    title: Mapped[str] = mapped_column(String(200))
    status: Mapped[str] = mapped_column(String(16), server_default="open")
    priority: Mapped[str] = mapped_column(String(8), server_default="normal")
    start_date: Mapped[dt.date | None] = mapped_column(Date)
    due_date: Mapped[dt.date | None] = mapped_column(Date)
    completed_at: Mapped[dt.datetime | None] = mapped_column(DateTime(timezone=True))


class WorkspaceIssueImport(Base):
    # No FK to revocable credentials or the user's registered repository.
    __tablename__ = "workspace_issue_imports"
    __table_args__ = (
        ForeignKeyConstraint(["workspace_id", "membership_id"], ["memberships.workspace_id", "memberships.id"]),
        ForeignKeyConstraint(["workspace_id", "work_item_id"], ["work_items.workspace_id", "work_items.id"],
                             ondelete="CASCADE"),
    )

    workspace_id: Mapped[uuid.UUID] = mapped_column(primary_key=True)
    membership_id: Mapped[uuid.UUID] = mapped_column(primary_key=True)
    connection: Mapped[str] = mapped_column(String(330), primary_key=True)
    project_id: Mapped[str] = mapped_column(String(64), primary_key=True)
    iid: Mapped[int] = mapped_column(BigInteger, primary_key=True)
    work_item_id: Mapped[uuid.UUID] = mapped_column(unique=True)
