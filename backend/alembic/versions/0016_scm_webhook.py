"""SCM 웹훅 — 수신 시크릿/URL(app_settings) + 자동등록 훅 id(scm_repos)

GitLab 웹훅으로 직접 할당/멘션도 알림을 주기 위함.
- app_settings.scm_webhook_secret: GitLab X-Gitlab-Token 검증용 공유 시크릿(전역 1개).
- app_settings.scm_webhook_url:    GitLab이 호출할 우리 수신 URL(예: https://api.example.invalid/api/scm/webhook).
- scm_repos.webhook_id:            자동 등록한 GitLab 훅 id(켜기/끄기·중복방지 추적).

Revision ID: 0016_scm_webhook
Revises: 0015_mcp_enabled
Create Date: 2026-06-09
"""
from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

revision: str = "0016_scm_webhook"
down_revision: Union[str, None] = "0015_mcp_enabled"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column("app_settings", sa.Column("scm_webhook_secret", sa.Text(), nullable=True))
    op.add_column("app_settings", sa.Column("scm_webhook_url", sa.Text(), nullable=True))
    op.add_column("scm_repos", sa.Column("webhook_id", sa.Integer(), nullable=True))


def downgrade() -> None:
    op.drop_column("scm_repos", "webhook_id")
    op.drop_column("app_settings", "scm_webhook_url")
    op.drop_column("app_settings", "scm_webhook_secret")
