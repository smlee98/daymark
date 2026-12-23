"""PMS 프로젝트 즐겨찾기 — 좌측 목록에서 ★ 토글 시 상단 고정

Revision ID: 0021_pms_favorites
Revises: 0020_pms_user_workspaces
Create Date: 2026-06-13
"""
from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "0021_pms_favorites"
down_revision: Union[str, None] = "0020_pms_user_workspaces"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_table(
        "pms_favorites",
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True),
        sa.Column("user_id", postgresql.UUID(as_uuid=True), sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True),
        sa.Column("workspace", sa.String(length=100), nullable=False),
        sa.Column("project_id", sa.String(length=64), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
        sa.UniqueConstraint("user_id", "workspace", "project_id", name="uq_pms_favorite"),
    )


def downgrade() -> None:
    op.drop_table("pms_favorites")
