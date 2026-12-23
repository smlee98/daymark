"""Independent MCP credentials bound to one current membership."""

import sqlalchemy as sa
from alembic import op

revision = "0039_workspace_tokens"
down_revision = "0038_recipient_hidden"
branch_labels = depends_on = None


def upgrade():
    op.create_table(
        "workspace_tokens",
        sa.Column("id", sa.UUID(), primary_key=True),
        sa.Column("workspace_id", sa.UUID(), nullable=False),
        sa.Column("membership_id", sa.UUID(), nullable=False),
        sa.Column("name", sa.String(80), nullable=False),
        sa.Column("scope", sa.String(8), nullable=False),
        sa.Column("token_hash", sa.String(64), nullable=False, unique=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("revoked_at", sa.DateTime(timezone=True)),
        sa.ForeignKeyConstraint(["workspace_id", "membership_id"],
                                ["memberships.workspace_id", "memberships.id"], ondelete="CASCADE"),
        sa.CheckConstraint("scope IN ('read', 'write')", name="ck_workspace_token_scope"),
        sa.CheckConstraint("expires_at > created_at", name="ck_workspace_token_expiry"),
    )
    op.create_index("ix_workspace_tokens_membership", "workspace_tokens", ["membership_id", "created_at"])
    # Rejoins reuse the original membership row. A check of current role/state
    # alone would resurrect old credentials after rejoining or re-promotion.
    op.execute("""
        CREATE FUNCTION revoke_changed_membership_tokens() RETURNS trigger LANGUAGE plpgsql AS $$
        BEGIN
            UPDATE workspace_tokens SET revoked_at = clock_timestamp()
            WHERE membership_id = OLD.id AND revoked_at IS NULL;
            RETURN NEW;
        END $$;
    """)
    op.execute("""
        CREATE TRIGGER revoke_changed_membership_tokens
        AFTER UPDATE OF role, state, expires_at, user_id ON memberships
        FOR EACH ROW WHEN ((OLD.role, OLD.state, OLD.expires_at, OLD.user_id)
            IS DISTINCT FROM (NEW.role, NEW.state, NEW.expires_at, NEW.user_id))
        EXECUTE FUNCTION revoke_changed_membership_tokens()
    """)


def downgrade():
    if op.get_bind().scalar(sa.text("SELECT EXISTS (SELECT FROM workspace_tokens)")):
        raise RuntimeError("Cannot discard workspace token history.")
    op.execute("DROP TRIGGER revoke_changed_membership_tokens ON memberships")
    op.execute("DROP FUNCTION revoke_changed_membership_tokens()")
    op.drop_table("workspace_tokens")
