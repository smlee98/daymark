"""Legacy identifiers kept in an operator-only review queue."""

import uuid

from sqlalchemy import CheckConstraint, ForeignKey, String
from sqlalchemy.orm import Mapped, mapped_column

from app.db import Base


class MigrationMap(Base):
    __tablename__ = "migration_map"
    __table_args__ = (
        CheckConstraint("legacy_kind IN ('summary','issue','goal')", name="ck_migration_map_kind"),
        CheckConstraint(
            "(state = 'awaiting_review' AND work_item_id IS NULL) OR "
            "(state = 'mapped' AND work_item_id IS NOT NULL)",
            name="ck_migration_map_state",
        ),
    )

    legacy_kind: Mapped[str] = mapped_column(String(16), primary_key=True)
    legacy_uuid: Mapped[uuid.UUID] = mapped_column(primary_key=True)
    state: Mapped[str] = mapped_column(String(16), server_default="awaiting_review")
    work_item_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("work_items.id"), unique=True)
