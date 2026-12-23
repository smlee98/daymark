"""Record setup completion without changing accounts or existing signup policy."""

import sqlalchemy as sa
from alembic import op

revision = "0026_installation"
down_revision = "0025_local_accounts"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "installation",
        sa.Column("id", sa.Integer(), primary_key=True, autoincrement=False),
        sa.Column("registration", sa.String(6)),
        sa.Column("completed_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
        sa.CheckConstraint("id = 1", name="ck_installation_singleton"),
        sa.CheckConstraint("registration IN ('open', 'invite', 'closed')", name="ck_installation_registration"),
    )
    op.execute("INSERT INTO installation (id) SELECT 1 WHERE EXISTS (SELECT 1 FROM users)")


def downgrade() -> None:
    if op.get_bind().scalar(sa.text("SELECT EXISTS (SELECT 1 FROM installation WHERE registration IS NOT NULL)")):
        raise RuntimeError("Setup policy would be lost. Restore a compatible pre-upgrade backup instead.")
    op.drop_table("installation")
