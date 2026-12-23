"""Durable, singleton completion marker for the installation."""

import datetime as dt

from sqlalchemy import CheckConstraint, DateTime, Integer, String, func
from sqlalchemy.orm import Mapped, mapped_column

from app.db import Base


class Installation(Base):
    __tablename__ = "installation"
    __table_args__ = (
        CheckConstraint("id = 1", name="ck_installation_singleton"),
        CheckConstraint("registration IN ('open', 'invite', 'closed')", name="ck_installation_registration"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=False)
    registration: Mapped[str | None] = mapped_column(String(6))
    completed_at: Mapped[dt.datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
