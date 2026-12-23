"""업무/이슈/목표 ↔ Git 이슈·마일스톤 연결 (레포 연결보다 세밀한 단위)

Revision ID: 0023_scm_item_links
Revises: 0022_item_favorites
Create Date: 2026-06-13
"""
from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "0023_scm_item_links"
down_revision: Union[str, None] = "0022_item_favorites"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_table(
        "scm_item_links",
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True),
        sa.Column("user_id", postgresql.UUID(as_uuid=True), sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True),
        sa.Column("kind", sa.String(length=10), nullable=False),          # summary|issue|goal
        sa.Column("item_id", postgresql.UUID(as_uuid=True), nullable=False, index=True),
        sa.Column("project_id", sa.String(length=64), nullable=False),
        sa.Column("target_type", sa.String(length=12), nullable=False),   # issue|milestone
        sa.Column("target_iid", sa.Integer(), nullable=False),            # GitLab iid(이슈)/id(마일스톤)
        sa.Column("title", sa.String(length=500), nullable=True),         # 표시용 캐시
        sa.Column("web_url", sa.String(length=500), nullable=True),       # GitLab 링크 캐시
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
        sa.UniqueConstraint("kind", "item_id", "project_id", "target_type", "target_iid", name="uq_scm_item_link"),
    )


def downgrade() -> None:
    op.drop_table("scm_item_links")
