"""Workspace-native tasks. No implicit conversion of legacy records."""
import sqlalchemy as sa
from alembic import op

revision = "0030_space_tasks"
down_revision = "0029_groups"
branch_labels = depends_on = None


def upgrade():
    op.create_table(
        "work_items",
        sa.Column("id", sa.UUID(), primary_key=True),
        sa.Column("workspace_id", sa.UUID(), nullable=False),
        sa.Column("creator_membership_id", sa.UUID(), nullable=False),
        sa.Column("kind", sa.String(16), nullable=False),
        sa.Column("visibility", sa.String(16), nullable=False),
        sa.Column("recipient_id", sa.UUID()),
        sa.Column("team_id", sa.UUID()),
        sa.Column("project_id", sa.UUID()),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(["workspace_id","creator_membership_id"], ["memberships.workspace_id","memberships.id"]),
        sa.ForeignKeyConstraint(["workspace_id","recipient_id"], ["memberships.workspace_id","memberships.user_id"]),
        sa.ForeignKeyConstraint(["workspace_id","team_id"], ["teams.workspace_id","teams.id"]),
        sa.ForeignKeyConstraint(["workspace_id","project_id"], ["projects.workspace_id","projects.id"]),
        sa.CheckConstraint(
            "visibility IN ('private','user','team','project','organization') AND "
            "(visibility = 'user') = (recipient_id IS NOT NULL) AND "
            "(visibility = 'team') = (team_id IS NOT NULL) AND "
            "(visibility = 'project') = (project_id IS NOT NULL)", name="ck_work_item_target",
        ),
    )
    op.create_index("ix_space_items","work_items",["workspace_id","created_at","id"])
    op.create_table(
        "tasks",
        sa.Column("id", sa.UUID(), sa.ForeignKey("work_items.id", ondelete="CASCADE"), primary_key=True),
        sa.Column("title", sa.String(200), nullable=False),
        sa.Column("done", sa.Boolean(), nullable=False),
    )


def downgrade():
    if op.get_bind().scalar(sa.text("SELECT EXISTS (SELECT FROM work_items)")):
        raise RuntimeError("Workspace items exist. Restore a compatible backup instead.")
    op.drop_table("tasks")
    op.drop_table("work_items")
