"""Keep each imported recipient's original share identity."""

import sqlalchemy as sa
from alembic import op

revision = "0037_shared_history"
down_revision = "0036_organization_lifecycle"
branch_labels = depends_on = None


def upgrade():
    op.create_unique_constraint("uq_workspace_share_recipient", "workspace_shares",
                                ["workspace_id", "work_item_id", "recipient_id"])
    op.drop_constraint("uq_workspace_share_item", "workspace_shares", type_="unique")


def downgrade():
    if op.get_bind().scalar(sa.text("""
        SELECT EXISTS (SELECT 1 FROM workspace_shares
                       GROUP BY workspace_id, work_item_id HAVING count(*) > 1)
    """)):
        raise RuntimeError("Multiple imported shares cannot be represented by revision 0036.")
    op.create_unique_constraint("uq_workspace_share_item", "workspace_shares", ["workspace_id", "work_item_id"])
    op.drop_constraint("uq_workspace_share_recipient", "workspace_shares", type_="unique")
