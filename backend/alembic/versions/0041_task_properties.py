"""Expand workspace tasks without assigning new dates or priority to old tasks."""

import sqlalchemy as sa
from alembic import op

revision = "0041_task_properties"
down_revision = "0040_workspace_reports"
branch_labels = depends_on = None


def upgrade():
    op.add_column("tasks", sa.Column("status", sa.String(16), nullable=False, server_default="open"))
    op.add_column("tasks", sa.Column("priority", sa.String(8), nullable=False, server_default="normal"))
    op.add_column("tasks", sa.Column("start_date", sa.Date()))
    op.add_column("tasks", sa.Column("due_date", sa.Date()))
    op.execute("UPDATE tasks SET status = 'done' WHERE done")
    op.create_check_constraint("ck_tasks_status", "tasks", "status IN ('open', 'in_progress', 'done')")
    op.create_check_constraint("ck_tasks_priority", "tasks", "priority IN ('low', 'normal', 'high')")
    op.create_check_constraint("ck_tasks_dates", "tasks", "start_date <= due_date")
    op.drop_column("tasks", "done")


def downgrade():
    if op.get_bind().scalar(sa.text(
        "SELECT EXISTS (SELECT FROM tasks WHERE status = 'in_progress' OR priority <> 'normal' "
        "OR start_date IS NOT NULL OR due_date IS NOT NULL)"
    )):
        raise RuntimeError("Task properties exist. Restore a compatible backup instead of discarding them.")
    op.add_column("tasks", sa.Column("done", sa.Boolean(), nullable=False, server_default=sa.false()))
    op.execute("UPDATE tasks SET done = true WHERE status = 'done'")
    op.alter_column("tasks", "done", server_default=None)
    for constraint in ("ck_tasks_dates", "ck_tasks_priority", "ck_tasks_status"):
        op.drop_constraint(constraint, "tasks", type_="check")
    for column in ("due_date", "start_date", "priority", "status"):
        op.drop_column("tasks", column)
