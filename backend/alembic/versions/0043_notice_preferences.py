"""Opt-in external notifications per workspace membership."""

import sqlalchemy as sa
from alembic import op

revision = "0043_notice_preferences"
down_revision = "0042_scm_connections"
branch_labels = depends_on = None


def upgrade():
    for channel in ("in_app", "email", "webhook"):
        op.add_column("memberships", sa.Column(
            "notify_" + channel, sa.Boolean(), nullable=False,
            server_default=sa.true() if channel == "in_app" else sa.false(),
        ))


def downgrade():
    for channel in ("webhook", "email", "in_app"):
        op.drop_column("memberships", "notify_" + channel)
