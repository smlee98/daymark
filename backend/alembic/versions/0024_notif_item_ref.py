"""알림에 항목 참조(item_kind/item_id) — 항목 삭제 시 관련 알림 정리용

Revision ID: 0024_notif_item_ref
Revises: 0023_scm_item_links
Create Date: 2026-06-13
"""
from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "0024_notif_item_ref"
down_revision: Union[str, None] = "0023_scm_item_links"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column("notifications", sa.Column("item_kind", sa.String(length=10), nullable=True))
    op.add_column("notifications", sa.Column("item_id", postgresql.UUID(as_uuid=True), nullable=True))
    op.create_index("ix_notifications_item", "notifications", ["item_kind", "item_id"])


def downgrade() -> None:
    op.drop_index("ix_notifications_item", table_name="notifications")
    op.drop_column("notifications", "item_id")
    op.drop_column("notifications", "item_kind")
