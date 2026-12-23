"""PMS(Plane) 연동 — 관리자 설정(주소/워크스페이스/웹훅 시크릿) + 사용자 PAT

Plane(https://github.com/makeplane/plane) 셀프호스팅 인스턴스 연동(읽기 전용 Phase A):
- app_settings.pms_base_url / pms_workspace: root 가 설정(예: https://projects.example.invalid, 워크스페이스 슬러그).
- app_settings.pms_webhook_secret: Plane 워크스페이스 웹훅 검증(X-Plane-Signature HMAC).
- pms_credentials: 사용자별 PAT(Fernet 암호화) + Plane 사용자 id(할당/멘션 매칭용).

Revision ID: 0019_pms
Revises: 0018_report_schedule
Create Date: 2026-06-12
"""
from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "0019_pms"
down_revision: Union[str, None] = "0018_report_schedule"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column("app_settings", sa.Column("pms_base_url", sa.String(length=300), nullable=True))
    op.add_column("app_settings", sa.Column("pms_workspace", sa.String(length=100), nullable=True))
    op.add_column("app_settings", sa.Column("pms_webhook_secret", sa.Text(), nullable=True))
    op.create_table(
        "pms_credentials",
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True),
        sa.Column("user_id", postgresql.UUID(as_uuid=True), sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False, unique=True),
        sa.Column("pms_user_id", sa.String(length=64), nullable=True),
        sa.Column("display_name", sa.String(length=200), nullable=True),
        sa.Column("token_enc", sa.LargeBinary(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
    )


def downgrade() -> None:
    op.drop_table("pms_credentials")
    op.drop_column("app_settings", "pms_webhook_secret")
    op.drop_column("app_settings", "pms_workspace")
    op.drop_column("app_settings", "pms_base_url")
