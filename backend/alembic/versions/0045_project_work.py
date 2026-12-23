"""Add project organization, completion dates, and keep existing scopes independent."""

import sqlalchemy as sa
from alembic import op

revision = "0045_project_work"
down_revision = "0044_workspace_issue_imports"
branch_labels = depends_on = None


def upgrade():
    op.add_column("projects", sa.Column("description", sa.Text()))
    op.add_column("projects", sa.Column("status", sa.String(16), nullable=False, server_default="active"))
    op.add_column("projects", sa.Column("start_date", sa.Date()))
    op.add_column("projects", sa.Column("due_date", sa.Date()))
    op.create_check_constraint("ck_project_status", "projects", "status IN ('planned', 'active', 'completed')")
    op.create_check_constraint("ck_project_dates", "projects", "start_date <= due_date")
    op.add_column("work_items", sa.Column("collection_id", sa.Uuid()))
    op.create_foreign_key("fk_work_item_collection", "work_items", "projects",
                          ["workspace_id", "collection_id"], ["workspace_id", "id"])
    op.create_index("ix_work_item_collection", "work_items", ["workspace_id", "collection_id"])
    op.execute("UPDATE work_items SET collection_id = project_id WHERE project_id IS NOT NULL")
    op.add_column("tasks", sa.Column("completed_at", sa.DateTime(timezone=True)))


def downgrade():
    if op.get_bind().scalar(sa.text("""
        SELECT EXISTS (SELECT 1 FROM work_items WHERE collection_id IS DISTINCT FROM project_id)
            OR EXISTS (SELECT 1 FROM projects WHERE description IS NOT NULL OR status != 'active'
                       OR start_date IS NOT NULL OR due_date IS NOT NULL)
            OR EXISTS (SELECT 1 FROM tasks WHERE completed_at IS NOT NULL)
    """)):
        raise RuntimeError("새 프로젝트 또는 완료 기록이 있습니다. 백업 복원 절차를 사용하세요.")
    op.drop_column("tasks", "completed_at")
    op.drop_index("ix_work_item_collection", table_name="work_items")
    op.drop_constraint("fk_work_item_collection", "work_items", type_="foreignkey")
    op.drop_column("work_items", "collection_id")
    op.drop_constraint("ck_project_dates", "projects", type_="check")
    op.drop_constraint("ck_project_status", "projects", type_="check")
    for column in ("due_date", "start_date", "status", "description"):
        op.drop_column("projects", column)
