"""Independent workspace teams and projects."""

import sqlalchemy as sa
from alembic import op

revision = "0029_groups"
down_revision = "0028_workspaces"
branch_labels = None
depends_on = None


def upgrade() -> None:
    for noun, table in (("team", "teams"), ("project", "projects")):
        members = f"{noun}_members"
        group_id = f"{noun}_id"
        op.create_table(
            table,
            sa.Column("id", sa.UUID(), primary_key=True),
            sa.Column("workspace_id", sa.UUID(), sa.ForeignKey("workspaces.id", ondelete="CASCADE"), nullable=False),
            sa.Column("name", sa.String(100), nullable=False),
            sa.UniqueConstraint("workspace_id", "id", name=f"uq_{noun}_workspace_id"),
        )
        op.create_table(
            members,
            sa.Column("workspace_id", sa.UUID(), primary_key=True),
            sa.Column(group_id, sa.UUID(), primary_key=True),
            sa.Column("user_id", sa.UUID(), primary_key=True),
            sa.ForeignKeyConstraint(
                ("workspace_id", group_id), (f"{table}.workspace_id", f"{table}.id"),
                name=f"fk_{members}_{noun}", ondelete="CASCADE",
            ),
            sa.ForeignKeyConstraint(
                ("workspace_id", "user_id"), ("memberships.workspace_id", "memberships.user_id"),
                name=f"fk_{members}_membership", ondelete="CASCADE",
            ),
        )


def downgrade() -> None:
    if op.get_bind().scalar(sa.text("SELECT EXISTS (SELECT FROM projects) OR EXISTS (SELECT FROM teams)")):
        raise RuntimeError("Team or project data would be lost. Restore a pre-upgrade backup instead.")
    for noun, table in (("project", "projects"), ("team", "teams")):
        op.drop_table(f"{noun}_members")
        op.drop_table(table)
