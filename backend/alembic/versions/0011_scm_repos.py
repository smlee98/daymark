"""scm_repos — 사용자가 등록한 '내 레포'(작업 대상)

Revision ID: 0011_scm_repos
Revises: 0010_scm
Create Date: 2026-06-09

레포가 많아 전체를 LLM이 끌어오면 비효율적이므로, 사용자가 UI에서 작업할 레포만 등록한다.
LLM(MCP)은 이 등록 레포만 다루고, 업무/이슈/목표 연결도 이 레포 기준(후속).
"""
from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "0011_scm_repos"
down_revision: Union[str, None] = "0010_scm"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_table(
        "scm_repos",
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True),
        sa.Column("user_id", postgresql.UUID(as_uuid=True), sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False),
        sa.Column("project_id", sa.String(length=64), nullable=False),
        sa.Column("path", sa.String(length=400), nullable=True),
        sa.Column("name", sa.String(length=300), nullable=True),
        sa.Column("web_url", sa.String(length=500), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
        sa.UniqueConstraint("user_id", "project_id", name="uq_scm_repo"),
    )
    op.create_index("ix_scm_repos_user_id", "scm_repos", ["user_id"])


def downgrade() -> None:
    op.drop_index("ix_scm_repos_user_id", table_name="scm_repos")
    op.drop_table("scm_repos")
