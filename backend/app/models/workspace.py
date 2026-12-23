"""Workspace ownership, roles, and targeted invitations."""

import datetime as dt
import uuid

from sqlalchemy import (
    CheckConstraint, DateTime, ForeignKey, ForeignKeyConstraint, Index, Integer,
    String, UniqueConstraint, text,
)
from sqlalchemy.orm import Mapped, mapped_column

from app.db import Base


class Workspace(Base):
    __tablename__ = "workspaces"
    __table_args__ = (
        CheckConstraint("kind IN ('personal', 'organization')", name="ck_workspace_kind"),
        UniqueConstraint("id", "kind", name="uq_workspace_id_kind"),
    )

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    kind: Mapped[str] = mapped_column(String(16))
    name: Mapped[str] = mapped_column(String(100))
    timezone: Mapped[str] = mapped_column(String(64), server_default="Asia/Seoul")
    policy_version: Mapped[int] = mapped_column(Integer, server_default="1")


class PersonalWorkspace(Base):
    __tablename__ = "personal_workspaces"
    __table_args__ = (
        ForeignKeyConstraint(["workspace_id", "kind"], ["workspaces.id", "workspaces.kind"], ondelete="CASCADE"),
        CheckConstraint("kind = 'personal'", name="ck_personal_workspace_kind"),
    )

    workspace_id: Mapped[uuid.UUID] = mapped_column(primary_key=True)
    kind: Mapped[str] = mapped_column(String(16), server_default="personal")
    owner_user_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id"), unique=True)


class Organization(Base):
    __tablename__ = "organizations"
    __table_args__ = (
        ForeignKeyConstraint(["workspace_id", "kind"], ["workspaces.id", "workspaces.kind"], ondelete="CASCADE"),
        CheckConstraint("kind = 'organization'", name="ck_organization_workspace_kind"),
    )

    workspace_id: Mapped[uuid.UUID] = mapped_column(primary_key=True)
    kind: Mapped[str] = mapped_column(String(16), server_default="organization")


class Membership(Base):
    __tablename__ = "memberships"
    __table_args__ = (
        UniqueConstraint("workspace_id", "user_id", name="uq_membership_workspace_user"),
        UniqueConstraint("workspace_id", "id", name="uq_membership_workspace_id"),
        CheckConstraint("role IN ('owner', 'admin', 'manager', 'member', 'guest')", name="ck_membership_role"),
        CheckConstraint("state IN ('active', 'revoked')", name="ck_membership_state"),
        Index("ix_memberships_user_state_workspace", "user_id", "state", "workspace_id"),
        Index("uq_workspace_active_owner", "workspace_id", unique=True,
              postgresql_where=text("role = 'owner' AND state = 'active'")),
    )

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    workspace_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("workspaces.id", ondelete="CASCADE"))
    user_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id"))
    notify_in_app: Mapped[bool] = mapped_column(server_default="true")
    notify_email: Mapped[bool] = mapped_column(server_default="false")
    notify_webhook: Mapped[bool] = mapped_column(server_default="false")
    role: Mapped[str] = mapped_column(String(16))
    state: Mapped[str] = mapped_column(String(16), server_default="active")
    expires_at: Mapped[dt.datetime | None] = mapped_column(DateTime(timezone=True))


class OrganizationEvent(Base):
    __tablename__ = "organization_events"
    __table_args__ = (
        ForeignKeyConstraint(["workspace_id", "actor_id"], ["memberships.workspace_id", "memberships.user_id"]),
        Index("ix_organization_events_recent", "workspace_id", "created_at", "id"),
    )
    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    workspace_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("organizations.workspace_id"))
    actor_id: Mapped[uuid.UUID]
    target_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id"))
    action: Mapped[str] = mapped_column(String(32))
    old_role: Mapped[str | None] = mapped_column(String(16))
    new_role: Mapped[str | None] = mapped_column(String(16))
    created_at: Mapped[dt.datetime] = mapped_column(DateTime(timezone=True))


class WorkspaceInvitation(Base):
    __tablename__ = "workspace_invitations"
    __table_args__ = (
        ForeignKeyConstraint(
            ["workspace_id", "issued_by"], ["memberships.workspace_id", "memberships.user_id"]
        ),
        Index("ix_workspace_invitations_target", "workspace_id", "target_user_id"),
    )

    code_hash: Mapped[str] = mapped_column(String(64), primary_key=True)
    workspace_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("organizations.workspace_id", ondelete="CASCADE"))
    issued_by: Mapped[uuid.UUID]
    target_user_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id"))
    expires_at: Mapped[dt.datetime] = mapped_column(DateTime(timezone=True))
    consumed_at: Mapped[dt.datetime | None] = mapped_column(DateTime(timezone=True))
