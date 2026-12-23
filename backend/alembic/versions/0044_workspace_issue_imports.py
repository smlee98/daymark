"""Private workspace copies outlive the personal Git credential and repository."""

import sqlalchemy as sa
from alembic import op

revision = "0044_workspace_issue_imports"
down_revision = "0043_notice_preferences"
branch_labels = depends_on = None


def upgrade():
    op.create_table(
        "workspace_issue_imports",
        sa.Column("workspace_id", sa.Uuid(), nullable=False),
        sa.Column("membership_id", sa.Uuid(), nullable=False),
        sa.Column("connection", sa.String(330), nullable=False),
        sa.Column("project_id", sa.String(64), nullable=False),
        sa.Column("iid", sa.BigInteger(), nullable=False),
        sa.Column("work_item_id", sa.Uuid(), nullable=False, unique=True),
        sa.PrimaryKeyConstraint("workspace_id", "membership_id", "connection", "project_id", "iid"),
        sa.ForeignKeyConstraint(["workspace_id", "membership_id"], ["memberships.workspace_id", "memberships.id"]),
        sa.ForeignKeyConstraint(["workspace_id", "work_item_id"], ["work_items.workspace_id", "work_items.id"],
                                ondelete="CASCADE"),
    )


def downgrade():
    if op.get_bind().scalar(sa.text("SELECT EXISTS (SELECT 1 FROM workspace_issue_imports)")):
        raise RuntimeError("가져온 이슈의 중복 방지 정보가 있습니다. 백업 복원 절차를 사용하세요.")
    op.drop_table("workspace_issue_imports")
