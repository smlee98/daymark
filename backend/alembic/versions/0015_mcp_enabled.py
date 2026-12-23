"""app_settings.mcp_enabled — MCP 사용중지 토글을 DB로(멀티워커 일관성)

기존엔 MCP 사용중지(enabled)가 프로세스 메모리 전역값이라 uvicorn 멀티워커에서
워커마다 갈렸다. DB(app_settings.mcp_enabled)로 옮겨 모든 워커가 동일하게 본다.

Revision ID: 0015_mcp_enabled
Revises: 0014_notifications
Create Date: 2026-06-09
"""
from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

revision: str = "0015_mcp_enabled"
down_revision: Union[str, None] = "0014_notifications"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column(
        "app_settings",
        sa.Column("mcp_enabled", sa.Boolean(), nullable=False, server_default=sa.true()),
    )


def downgrade() -> None:
    op.drop_column("app_settings", "mcp_enabled")
