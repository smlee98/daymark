"""pagination 복합 인덱스 (user_id, created_at, id) — keyset 정렬 가속

Revision ID: 0008_pagination_indexes
Revises: 0007_shares
Create Date: 2026-06-06

커서 페이지네이션은 `WHERE user_id=? AND (created_at,id) < (?,?) ORDER BY created_at DESC, id DESC`
형태로 동작한다. 기존엔 user_id 단일 인덱스만 있어 데이터가 많아지면 정렬 비용이 커진다.
(user_id, created_at, id) 복합 인덱스로 인덱스만으로 정렬/필터가 끝나게 한다.
audit_log는 전역 정렬이므로 (created_at, id) 복합 인덱스를 추가한다.
"""
from typing import Sequence, Union

from alembic import op

revision: str = "0008_pagination_indexes"
down_revision: Union[str, None] = "0007_shares"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_index("ix_issues_user_created", "issues", ["user_id", "created_at", "id"])
    op.create_index("ix_goals_user_created", "goals", ["user_id", "created_at", "id"])
    op.create_index("ix_work_summaries_user_created", "work_summaries", ["user_id", "created_at", "id"])
    op.create_index("ix_audit_log_created_id", "audit_log", ["created_at", "id"])


def downgrade() -> None:
    op.drop_index("ix_audit_log_created_id", table_name="audit_log")
    op.drop_index("ix_work_summaries_user_created", table_name="work_summaries")
    op.drop_index("ix_goals_user_created", table_name="goals")
    op.drop_index("ix_issues_user_created", table_name="issues")
