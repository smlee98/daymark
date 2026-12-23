"""PMS 워크스페이스를 사용자 영역으로 — pms_credentials.workspaces

한 사용자가 여러 Plane 워크스페이스(개인/업무)에 속할 수 있고, Plane API 로는
PAT 만으로 워크스페이스 목록을 조회할 수 없다(외부 API 미제공) → 사용자가 PAT 등록 시
본인 슬러그(들, 콤마 구분)를 입력하고 등록 시 접근 가능 여부를 검증한다.
app_settings.pms_workspace 는 '기본 워크스페이스(선택)'로 강등 — 사용자 미입력 시 사용.

Revision ID: 0020_pms_user_workspaces
Revises: 0019_pms
Create Date: 2026-06-12
"""
from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

revision: str = "0020_pms_user_workspaces"
down_revision: Union[str, None] = "0019_pms"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column("pms_credentials", sa.Column("workspaces", sa.String(length=500), nullable=True))


def downgrade() -> None:
    op.drop_column("pms_credentials", "workspaces")
