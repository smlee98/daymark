"""Bind report manifests to their creator and same-space original items."""
import sqlalchemy as sa
from alembic import op

revision = "0040_workspace_reports"
down_revision = "0039_workspace_tokens"
branch_labels = depends_on = None


def upgrade():
    op.create_table(
        "workspace_reports",
        sa.Column("id", sa.UUID(), primary_key=True),
        sa.Column("workspace_id", sa.UUID(), nullable=False),
        sa.Column("membership_id", sa.UUID(), nullable=False),
        sa.Column("digest", sa.String(64), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("invalidated_at", sa.DateTime(timezone=True)),
        sa.ForeignKeyConstraint(["workspace_id", "membership_id"],
                                ["memberships.workspace_id", "memberships.id"], ondelete="CASCADE"),
        sa.UniqueConstraint("workspace_id", "id", name="uq_report_space_id"),
    )
    op.create_index("ix_workspace_reports_recent", "workspace_reports", ["membership_id", "created_at", "id"])
    op.create_table(
        "workspace_report_sources",
        sa.Column("workspace_id", sa.UUID(), nullable=False),
        sa.Column("report_id", sa.UUID(), primary_key=True),
        sa.Column("work_item_id", sa.UUID(), primary_key=True),
        sa.ForeignKeyConstraint(["workspace_id", "report_id"],
                                ["workspace_reports.workspace_id", "workspace_reports.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["workspace_id", "work_item_id"],
                                ["work_items.workspace_id", "work_items.id"], ondelete="CASCADE"),
    )


def downgrade():
    if op.get_bind().scalar(sa.text("SELECT EXISTS (SELECT FROM workspace_reports)")):
        raise RuntimeError("Cannot discard workspace report history.")
    op.drop_table("workspace_report_sources")
    op.drop_table("workspace_reports")
