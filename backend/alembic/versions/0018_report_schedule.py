"""보고서 자동생성 스케줄 — 마지막 실행 앵커 기록(멀티워커 중복 실행 방지 클레임)

매주 일요일 18:00(KST) 주간보고서, 매월 말일 21:00(KST) 월간보고서를 전 사용자
대상으로 자동 생성한다. 워커 여러 개가 동시에 떠도 한 워커만 실행하도록
app_settings 의 앵커 컬럼을 원자적 UPDATE 로 클레임한다.

Revision ID: 0018_report_schedule
Revises: 0017_share_collab
Create Date: 2026-06-12
"""
from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

revision: str = "0018_report_schedule"
down_revision: Union[str, None] = "0017_share_collab"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column("app_settings", sa.Column("last_weekly_report_anchor", sa.Date(), nullable=True))
    op.add_column("app_settings", sa.Column("last_monthly_report_anchor", sa.Date(), nullable=True))


def downgrade() -> None:
    op.drop_column("app_settings", "last_monthly_report_anchor")
    op.drop_column("app_settings", "last_weekly_report_anchor")
