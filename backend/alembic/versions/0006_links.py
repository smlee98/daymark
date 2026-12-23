"""work_links (항목 간 연결)

Revision ID: 0006_links
Revises: 0005_audit
Create Date: 2026-06-04

"""
from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "0006_links"
down_revision: Union[str, None] = "0005_audit"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_table(
        "work_links",
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True),
        sa.Column(
            "user_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("users.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("a_kind", sa.String(length=10), nullable=False),
        sa.Column("a_id", postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column("b_kind", sa.String(length=10), nullable=False),
        sa.Column("b_id", postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
        sa.UniqueConstraint("user_id", "a_kind", "a_id", "b_kind", "b_id", name="uq_work_link"),
    )
    op.create_index("ix_work_links_user_id", "work_links", ["user_id"])


def downgrade() -> None:
    op.drop_index("ix_work_links_user_id", table_name="work_links")
    op.drop_table("work_links")
