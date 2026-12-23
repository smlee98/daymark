"""Separate live record grants from imported history and single-target tasks."""

import sqlalchemy as sa
from alembic import op

revision = "0035_record_recipients"
down_revision = "0034_workspace_history"
branch_labels = depends_on = None


def _guard(single):
    target = "visibility = 'user'" if single else "visibility = 'user' AND kind = 'task'"
    op.create_check_constraint(
        "ck_work_item_target", "work_items",
        "visibility IN ('private','user','team','project','organization') AND "
        f"({target}) = (recipient_id IS NOT NULL) AND "
        "(visibility = 'team') = (team_id IS NOT NULL) AND "
        "(visibility = 'project') = (project_id IS NOT NULL)",
    )


def upgrade():
    op.create_table(
        "record_recipients",
        sa.Column("workspace_id", sa.UUID(), primary_key=True),
        sa.Column("work_item_id", sa.UUID(), primary_key=True),
        sa.Column("user_id", sa.UUID(), primary_key=True),
        sa.Column("can_complete", sa.Boolean(), nullable=False, server_default=sa.false()),
        sa.ForeignKeyConstraint(["workspace_id", "work_item_id"], ["work_items.workspace_id", "work_items.id"]),
        sa.ForeignKeyConstraint(["workspace_id", "user_id"], ["memberships.workspace_id", "memberships.user_id"]),
    )
    op.execute("""
        INSERT INTO record_recipients (workspace_id, work_item_id, user_id, can_complete)
        SELECT w.workspace_id, w.id, w.recipient_id, s.id IS NOT NULL
        FROM work_items w LEFT JOIN workspace_shares s
          ON s.workspace_id = w.workspace_id AND s.work_item_id = w.id
          AND s.recipient_id = w.recipient_id AND NOT s.hidden
        WHERE w.kind <> 'task' AND w.visibility = 'user'
    """)
    op.drop_constraint("ck_work_item_target", "work_items", type_="check")
    op.execute("UPDATE work_items SET recipient_id = NULL WHERE kind <> 'task' AND visibility = 'user'")
    _guard(False)


def downgrade():
    if op.get_bind().scalar(sa.text("""
        SELECT EXISTS (
            SELECT FROM work_items w LEFT JOIN record_recipients r ON r.work_item_id = w.id
            WHERE w.kind <> 'task' AND w.visibility = 'user'
            GROUP BY w.id HAVING count(r.user_id) <> 1
        ) OR EXISTS (
            SELECT FROM record_recipients r JOIN workspace_shares s
              ON r.work_item_id = s.work_item_id AND r.user_id = s.recipient_id
            WHERE NOT s.hidden AND NOT r.can_complete
        )
    """)):
        raise RuntimeError("Record access cannot be represented in 0034. Restore a compatible backup.")
    op.drop_constraint("ck_work_item_target", "work_items", type_="check")
    op.execute("UPDATE work_items w SET recipient_id = r.user_id FROM record_recipients r WHERE w.id = r.work_item_id")
    _guard(True)
    op.drop_table("record_recipients")
