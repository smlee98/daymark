"""SCM(형상관리) 연동: app_settings.scm_type/scm_base_url + scm_credentials

Revision ID: 0010_scm
Revises: 0009_report_prompt
Create Date: 2026-06-09

root가 형상관리 플랫폼(gitlab|gitea)과 주소를 설정(app_settings), 사용자는 PAT를 등록(scm_credentials,
Fernet 암호화). GitLab 먼저 지원.
"""
from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "0010_scm"
down_revision: Union[str, None] = "0009_report_prompt"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column("app_settings", sa.Column("scm_type", sa.String(length=20), nullable=True))
    op.add_column("app_settings", sa.Column("scm_base_url", sa.String(length=300), nullable=True))
    op.create_table(
        "scm_credentials",
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True),
        sa.Column("user_id", postgresql.UUID(as_uuid=True), sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False),
        sa.Column("username", sa.String(length=200), nullable=True),
        sa.Column("pat_enc", sa.LargeBinary(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
        sa.UniqueConstraint("user_id", name="uq_scm_credential_user"),
    )


def downgrade() -> None:
    op.drop_table("scm_credentials")
    op.drop_column("app_settings", "scm_base_url")
    op.drop_column("app_settings", "scm_type")
