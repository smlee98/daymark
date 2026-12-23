"""app_settings.report_prompt (관리자 편집용 보고서 프롬프트)

Revision ID: 0009_report_prompt
Revises: 0008_pagination_indexes
Create Date: 2026-06-06

보고서 작성 시스템 프롬프트를 DB(app_settings)에 두어 관리자가 UI에서 수정할 수 있게 한다.
NULL이면 코드 기본 프롬프트를 사용한다. (MCP 안내문은 DB가 아니라 MCP 서버 파일로 관리)
"""
from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

revision: str = "0009_report_prompt"
down_revision: Union[str, None] = "0008_pagination_indexes"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column("app_settings", sa.Column("report_prompt", sa.Text(), nullable=True))


def downgrade() -> None:
    op.drop_column("app_settings", "report_prompt")
