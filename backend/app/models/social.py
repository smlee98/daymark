"""Linked identities and short-lived challenges. No provider tokens are retained."""

import datetime as dt
import uuid

from sqlalchemy import DateTime, ForeignKey, String, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column

from app.core.timezone import now_utc
from app.db import Base


class AuthIdentity(Base):
    __tablename__ = "auth_identities"
    __table_args__ = (UniqueConstraint("issuer", "subject", name="uq_auth_identity_subject"),)

    user_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id"), primary_key=True)
    provider: Mapped[str] = mapped_column(String(16), primary_key=True)
    issuer: Mapped[str] = mapped_column(String(255))
    subject: Mapped[str] = mapped_column(String(255))
    linked_at: Mapped[dt.datetime] = mapped_column(DateTime(timezone=True), default=now_utc)


class SocialFlow(Base):
    __tablename__ = "social_flows"

    state_hash: Mapped[str] = mapped_column(String(64), primary_key=True)
    challenge: Mapped[str] = mapped_column(String(43))
    provider: Mapped[str] = mapped_column(String(16))
    # NULL denotes login. Links are bound to the authenticated account and session version.
    user_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id"))
    auth_version: Mapped[int | None]
    expires_at: Mapped[dt.datetime] = mapped_column(DateTime(timezone=True), index=True)
