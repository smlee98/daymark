"""Store imported collaboration history within the work item's workspace."""

import sqlalchemy as sa
from alembic import op

revision = "0034_workspace_history"
down_revision = "0033_workspace_links"
branch_labels = depends_on = None


def _common():
    return (
        sa.Column("id", sa.UUID(), primary_key=True),
        sa.Column("workspace_id", sa.UUID(), nullable=False),
        sa.Column("work_item_id", sa.UUID(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(["workspace_id", "work_item_id"], ["work_items.workspace_id", "work_items.id"]),
    )


def _member(column):
    return sa.ForeignKeyConstraint(["workspace_id", column], ["memberships.workspace_id", "memberships.user_id"])


def upgrade():
    op.create_table(
        "workspace_shares", *_common(),
        sa.Column("owner_id", sa.UUID(), nullable=False), _member("owner_id"),
        sa.Column("recipient_id", sa.UUID(), nullable=False), _member("recipient_id"),
        sa.Column("hidden", sa.Boolean(), nullable=False),
        sa.UniqueConstraint("workspace_id", "work_item_id", name="uq_workspace_share_item"),
    )
    op.create_table(
        "workspace_comments", *_common(),
        sa.Column("author_id", sa.UUID(), nullable=False), _member("author_id"),
        sa.Column("body", sa.Text(), nullable=False),
    )
    op.create_index("ix_workspace_comments_item", "workspace_comments", ["workspace_id", "work_item_id", "created_at"])
    op.create_table(
        "workspace_favorites", *_common(),
        sa.Column("user_id", sa.UUID(), nullable=False), _member("user_id"),
        sa.UniqueConstraint("workspace_id", "user_id", "work_item_id", name="uq_workspace_favorite_user_item"),
    )
    op.create_table(
        "workspace_notifications", *_common(),
        sa.Column("user_id", sa.UUID(), nullable=False), _member("user_id"),
        sa.Column("type", sa.String(40), nullable=False),
        sa.Column("title", sa.Text(), nullable=False),
        sa.Column("body", sa.Text()),
        sa.Column("link", sa.Text()),
        sa.Column("read", sa.Boolean(), nullable=False),
    )
    op.create_index(
        "ix_workspace_notifications_user", "workspace_notifications",
        ["workspace_id", "user_id", "work_item_id", "created_at"],
    )


def downgrade():
    tables = ("workspace_notifications", "workspace_favorites", "workspace_comments", "workspace_shares")
    for table in tables:
        if op.get_bind().scalar(sa.text(f"SELECT EXISTS (SELECT FROM {table})")):
            raise RuntimeError("Workspace history exists. Restore a compatible backup instead.")
    for table in tables:
        op.drop_table(table)
