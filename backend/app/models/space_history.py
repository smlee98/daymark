"""History imported with an item; references never cross workspace boundaries."""

import datetime as dt
from uuid import UUID

from sqlalchemy import DateTime, ForeignKeyConstraint, Index, String, Text, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column

from app.db import Base


class _HistoryRow:
    id: Mapped[UUID] = mapped_column(primary_key=True)
    workspace_id: Mapped[UUID]
    work_item_id: Mapped[UUID]
    created_at: Mapped[dt.datetime] = mapped_column(DateTime(timezone=True))


def _item_fk():
    return ForeignKeyConstraint(["workspace_id", "work_item_id"], ["work_items.workspace_id", "work_items.id"])


def _member_fk(column):
    return ForeignKeyConstraint(["workspace_id", column], ["memberships.workspace_id", "memberships.user_id"])


class WorkspaceShare(_HistoryRow, Base):
    __tablename__ = "workspace_shares"
    __table_args__ = (
        _item_fk(), _member_fk("owner_id"), _member_fk("recipient_id"),
        UniqueConstraint("workspace_id", "work_item_id", "recipient_id", name="uq_workspace_share_recipient"),
    )

    owner_id: Mapped[UUID]
    recipient_id: Mapped[UUID]
    hidden: Mapped[bool]


class WorkspaceComment(_HistoryRow, Base):
    __tablename__ = "workspace_comments"
    __table_args__ = (
        _item_fk(), _member_fk("author_id"),
        Index("ix_workspace_comments_item", "workspace_id", "work_item_id", "created_at"),
    )

    author_id: Mapped[UUID]
    body: Mapped[str] = mapped_column(Text)


class WorkspaceFavorite(_HistoryRow, Base):
    __tablename__ = "workspace_favorites"
    __table_args__ = (
        _item_fk(), _member_fk("user_id"),
        UniqueConstraint("workspace_id", "user_id", "work_item_id", name="uq_workspace_favorite_user_item"),
    )

    user_id: Mapped[UUID]


class WorkspaceNotification(_HistoryRow, Base):
    __tablename__ = "workspace_notifications"
    __table_args__ = (
        _item_fk(), _member_fk("user_id"),
        Index("ix_workspace_notifications_user", "workspace_id", "user_id", "work_item_id", "created_at"),
    )

    user_id: Mapped[UUID]
    type: Mapped[str] = mapped_column(String(40))
    title: Mapped[str] = mapped_column(Text)
    body: Mapped[str | None] = mapped_column(Text)
    link: Mapped[str | None] = mapped_column(Text)  # Preserved, not used as a navigation target.
    read: Mapped[bool]
