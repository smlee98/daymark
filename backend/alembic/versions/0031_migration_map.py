"""Stage legacy identifiers for review without moving work or changing access."""

import sqlalchemy as sa
from alembic import op

revision = "0031_migration_map"
down_revision = "0030_space_tasks"
branch_labels = depends_on = None


def upgrade() -> None:
    op.create_table(
        "migration_map",
        sa.Column("legacy_kind", sa.String(16), primary_key=True),
        sa.Column("legacy_uuid", sa.UUID(), primary_key=True),
        sa.Column("state", sa.String(16), nullable=False, server_default="awaiting_review"),
        sa.Column("work_item_id", sa.UUID(), sa.ForeignKey("work_items.id"), unique=True),
        sa.CheckConstraint("legacy_kind IN ('summary','issue','goal')", name="ck_migration_map_kind"),
        sa.CheckConstraint(
            "(state = 'awaiting_review' AND work_item_id IS NULL) OR "
            "(state = 'mapped' AND work_item_id IS NOT NULL)",
            name="ck_migration_map_state",
        ),
    )
    for kind, table in (("summary", "work_summaries"), ("issue", "issues"), ("goal", "goals")):
        op.execute(
            f"INSERT INTO migration_map (legacy_kind, legacy_uuid) SELECT '{kind}', id FROM {table} "
            "ON CONFLICT (legacy_kind, legacy_uuid) DO NOTHING"
        )


def downgrade() -> None:
    if op.get_bind().scalar(sa.text("SELECT EXISTS (SELECT 1 FROM migration_map WHERE state = 'mapped')")):
        raise RuntimeError("Mapped work exists. Restore a compatible backup instead.")
    op.drop_table("migration_map")
