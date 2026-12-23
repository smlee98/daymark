"""Add personal and organization workspaces without moving existing work items."""

import sqlalchemy as sa
from alembic import op

revision = "0028_workspaces"
down_revision = "0027_social_login"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "workspaces",
        sa.Column("id", sa.UUID(), primary_key=True),
        sa.Column("kind", sa.String(16), nullable=False),
        sa.Column("name", sa.String(100), nullable=False),
        sa.Column("timezone", sa.String(64), nullable=False, server_default="Asia/Seoul"),
        sa.Column("policy_version", sa.Integer(), nullable=False, server_default="1"),
        sa.CheckConstraint("kind IN ('personal', 'organization')", name="ck_workspace_kind"),
        sa.UniqueConstraint("id", "kind", name="uq_workspace_id_kind"),
    )
    for table, kind, extra in (
        ("personal_workspaces", "personal", [
            sa.Column("owner_user_id", sa.UUID(), sa.ForeignKey("users.id"), nullable=False, unique=True),
        ]),
        ("organizations", "organization", []),
    ):
        op.create_table(
            table,
            sa.Column("workspace_id", sa.UUID(), primary_key=True),
            sa.Column("kind", sa.String(16), nullable=False, server_default=kind),
            *extra,
            sa.ForeignKeyConstraint(["workspace_id", "kind"], ["workspaces.id", "workspaces.kind"], ondelete="CASCADE"),
            sa.CheckConstraint(f"kind = '{kind}'", name=f"ck_{kind}_workspace_kind"),
        )
    op.create_table(
        "memberships",
        sa.Column("id", sa.UUID(), primary_key=True),
        sa.Column("workspace_id", sa.UUID(), sa.ForeignKey("workspaces.id", ondelete="CASCADE"), nullable=False),
        sa.Column("user_id", sa.UUID(), sa.ForeignKey("users.id"), nullable=False),
        sa.Column("role", sa.String(16), nullable=False),
        sa.Column("state", sa.String(16), nullable=False, server_default="active"),
        sa.Column("expires_at", sa.DateTime(timezone=True)),
        sa.UniqueConstraint("workspace_id", "user_id", name="uq_membership_workspace_user"),
        sa.UniqueConstraint("workspace_id", "id", name="uq_membership_workspace_id"),
        sa.CheckConstraint("role IN ('owner', 'admin', 'manager', 'member', 'guest')", name="ck_membership_role"),
        sa.CheckConstraint("state IN ('active', 'revoked')", name="ck_membership_state"),
    )
    op.create_index("ix_memberships_user_state_workspace", "memberships", ["user_id", "state", "workspace_id"])
    op.create_table(
        "workspace_invitations",
        sa.Column("code_hash", sa.String(64), primary_key=True),
        sa.Column("workspace_id", sa.UUID(), sa.ForeignKey("organizations.workspace_id", ondelete="CASCADE"), nullable=False),
        sa.Column("issued_by", sa.UUID(), nullable=False),
        sa.Column("target_user_id", sa.UUID(), sa.ForeignKey("users.id"), nullable=False),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("consumed_at", sa.DateTime(timezone=True)),
        sa.ForeignKeyConstraint(["workspace_id", "issued_by"], ["memberships.workspace_id", "memberships.user_id"]),
    )
    op.create_index("ix_workspace_invitations_target", "workspace_invitations", ["workspace_id", "target_user_id"])
    op.execute("INSERT INTO workspaces (id, kind, name) SELECT id, 'personal', '개인 공간' FROM users")
    op.execute("INSERT INTO personal_workspaces (workspace_id, owner_user_id) SELECT id, id FROM users")
    op.execute("INSERT INTO memberships (id, workspace_id, user_id, role) SELECT id, id, id, 'owner' FROM users")


def downgrade() -> None:
    if op.get_bind().scalar(sa.text("SELECT EXISTS (SELECT FROM organizations)")):
        raise RuntimeError("Organizations exist. Restore a compatible pre-upgrade backup instead.")
    for table in ("workspace_invitations", "memberships", "organizations", "personal_workspaces", "workspaces"):
        op.drop_table(table)
