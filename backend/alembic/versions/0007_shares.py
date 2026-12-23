"""shares (항목 공유)

Revision ID: 0007_shares
Revises: 0006_links
Create Date: 2026-06-04

"""
from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "0007_shares"
down_revision: Union[str, None] = "0006_links"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_table(
        "shares",
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True),
        sa.Column("kind", sa.String(length=10), nullable=False),
        sa.Column("item_id", postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column("owner_id", postgresql.UUID(as_uuid=True), sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False),
        sa.Column("recipient_id", postgresql.UUID(as_uuid=True), sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False),
        sa.Column("hidden", sa.Boolean(), nullable=False, server_default=sa.false()),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
        sa.UniqueConstraint("kind", "item_id", "recipient_id", name="uq_share"),
    )
    op.create_index("ix_shares_item_id", "shares", ["item_id"])
    op.create_index("ix_shares_owner_id", "shares", ["owner_id"])
    op.create_index("ix_shares_recipient_id", "shares", ["recipient_id"])


def downgrade() -> None:
    op.drop_index("ix_shares_recipient_id", table_name="shares")
    op.drop_index("ix_shares_owner_id", table_name="shares")
    op.drop_index("ix_shares_item_id", table_name="shares")
    op.drop_table("shares")
