"""공유 협업 — 댓글 + 목표 달성설명 + 처리자(누가 해결/달성) 기록

공유받은 사람도 이슈 해결/목표 달성을 할 수 있게 되면서:
- issues.resolved_by / goals.achieved_by: 누가 처리했는지(소유자 또는 공유받은 사람).
- goals.resolution: 달성 시 '어떻게 달성했는지' 설명(이슈 resolution 과 대칭).
- item_comments: 이슈/목표(/업무)에 참여자(소유자+공유받은 사람)가 다는 댓글.

Revision ID: 0017_share_collab
Revises: 0016_scm_webhook
Create Date: 2026-06-12
"""
from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "0017_share_collab"
down_revision: Union[str, None] = "0016_scm_webhook"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column("goals", sa.Column("resolution", sa.Text(), nullable=True))
    op.add_column(
        "issues",
        sa.Column("resolved_by", postgresql.UUID(as_uuid=True), sa.ForeignKey("users.id", ondelete="SET NULL"), nullable=True),
    )
    op.add_column(
        "goals",
        sa.Column("achieved_by", postgresql.UUID(as_uuid=True), sa.ForeignKey("users.id", ondelete="SET NULL"), nullable=True),
    )
    op.create_table(
        "item_comments",
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True),
        sa.Column("kind", sa.String(length=10), nullable=False),
        sa.Column("item_id", postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column("author_id", postgresql.UUID(as_uuid=True), sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False),
        sa.Column("body", sa.Text(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
    )
    op.create_index("ix_item_comments_item", "item_comments", ["kind", "item_id", "created_at"])


def downgrade() -> None:
    op.drop_index("ix_item_comments_item", table_name="item_comments")
    op.drop_table("item_comments")
    op.drop_column("goals", "achieved_by")
    op.drop_column("issues", "resolved_by")
    op.drop_column("goals", "resolution")
