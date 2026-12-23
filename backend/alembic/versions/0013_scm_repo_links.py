"""scm_repo_links — 업무/이슈/목표 ↔ 등록 레포 연결

Revision ID: 0013_scm_repo_links
Revises: 0012_scm_repo_favorite
Create Date: 2026-06-09
"""
from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "0013_scm_repo_links"
down_revision: Union[str, None] = "0012_scm_repo_favorite"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_table(
        "scm_repo_links",
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True),
        sa.Column("user_id", postgresql.UUID(as_uuid=True), sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False),
        sa.Column("kind", sa.String(length=10), nullable=False),
        sa.Column("item_id", postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column("repo_id", postgresql.UUID(as_uuid=True), sa.ForeignKey("scm_repos.id", ondelete="CASCADE"), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
        sa.UniqueConstraint("kind", "item_id", "repo_id", name="uq_scm_repo_link"),
    )
    op.create_index("ix_scm_repo_links_user_id", "scm_repo_links", ["user_id"])
    op.create_index("ix_scm_repo_links_item_id", "scm_repo_links", ["item_id"])


def downgrade() -> None:
    op.drop_index("ix_scm_repo_links_item_id", table_name="scm_repo_links")
    op.drop_index("ix_scm_repo_links_user_id", table_name="scm_repo_links")
    op.drop_table("scm_repo_links")
