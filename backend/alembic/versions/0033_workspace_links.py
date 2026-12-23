"""Preserve legacy connections without allowing cross-workspace edges."""

import sqlalchemy as sa
from alembic import op

revision = "0033_workspace_links"
down_revision = "0032_record_scope"
branch_labels = depends_on = None


def upgrade():
    op.create_unique_constraint("uq_work_item_space_id", "work_items", ["workspace_id", "id"])
    op.create_table(
        "workspace_links",
        sa.Column("id", sa.UUID(), primary_key=True),
        sa.Column("workspace_id", sa.UUID(), nullable=False),
        sa.Column("a_id", sa.UUID(), nullable=False),
        sa.Column("b_id", sa.UUID(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(["workspace_id", "a_id"], ["work_items.workspace_id", "work_items.id"]),
        sa.ForeignKeyConstraint(["workspace_id", "b_id"], ["work_items.workspace_id", "work_items.id"]),
        sa.CheckConstraint("a_id < b_id", name="ck_workspace_link_order"),
        sa.UniqueConstraint("workspace_id", "a_id", "b_id", name="uq_workspace_link_pair"),
    )


def downgrade():
    if op.get_bind().scalar(sa.text("SELECT EXISTS (SELECT FROM workspace_links)")):
        raise RuntimeError("Workspace links exist. Restore a compatible backup instead.")
    op.drop_table("workspace_links")
    op.drop_constraint("uq_work_item_space_id", "work_items", type_="unique")
