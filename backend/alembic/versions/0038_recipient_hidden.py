"""Store personal visibility on the live grant, separate from imported history."""

import sqlalchemy as sa
from alembic import op

revision = "0038_recipient_hidden"
down_revision = "0037_shared_history"
branch_labels = depends_on = None


def upgrade():
    op.add_column("record_recipients", sa.Column("hidden", sa.Boolean(), nullable=False, server_default=sa.false()))


def downgrade():
    if op.get_bind().scalar(sa.text("SELECT EXISTS (SELECT FROM record_recipients WHERE hidden)")):
        raise RuntimeError("Cannot discard active recipient hiding preferences.")
    op.drop_column("record_recipients", "hidden")
