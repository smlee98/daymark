"""Make MCP use an account preference without changing existing access."""

from alembic import op
import sqlalchemy as sa

revision = "0046_user_mcp_opt_in"
down_revision = "0045_project_work"
branch_labels = None
depends_on = None


def upgrade():
    op.add_column("users", sa.Column("mcp_opted_in", sa.Boolean(), server_default=sa.true(), nullable=False))
    op.alter_column("users", "mcp_opted_in", server_default=sa.false())


def downgrade():
    op.drop_column("users", "mcp_opted_in")
