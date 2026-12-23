"""Keep historical authorship separate from current access on rejoining."""

import sqlalchemy as sa
from alembic import op

revision = "0036_organization_lifecycle"
down_revision = "0035_record_recipients"
branch_labels = depends_on = None


def upgrade():
    op.create_index("uq_workspace_active_owner", "memberships", ["workspace_id"], unique=True,
                    postgresql_where=sa.text("role = 'owner' AND state = 'active'"))
    op.add_column("work_items", sa.Column("creator_access", sa.Boolean(), nullable=False, server_default=sa.true()))
    op.execute("""
        UPDATE work_items w SET creator_access = false FROM memberships m
        WHERE w.workspace_id = m.workspace_id AND w.creator_membership_id = m.id AND m.state = 'revoked'
    """)
    op.create_table(
        "organization_events",
        sa.Column("id", sa.UUID(), primary_key=True),
        sa.Column("workspace_id", sa.UUID(), sa.ForeignKey("organizations.workspace_id"), nullable=False),
        sa.Column("actor_id", sa.UUID(), nullable=False),
        sa.Column("target_id", sa.UUID(), sa.ForeignKey("users.id"), nullable=False),
        sa.Column("action", sa.String(32), nullable=False),
        sa.Column("old_role", sa.String(16)),
        sa.Column("new_role", sa.String(16)),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(["workspace_id", "actor_id"], ["memberships.workspace_id", "memberships.user_id"]),
    )
    op.create_index("ix_organization_events_recent", "organization_events", ["workspace_id", "created_at", "id"])


def downgrade():
    if op.get_bind().scalar(sa.text("SELECT EXISTS (SELECT FROM organization_events)")):
        raise RuntimeError("Organization history exists. Restore a compatible backup instead.")
    op.drop_table("organization_events")
    op.drop_column("work_items", "creator_access")
    op.drop_index("uq_workspace_active_owner", table_name="memberships")
