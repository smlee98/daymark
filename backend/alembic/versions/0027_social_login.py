"""Optional social login: existing local credentials stay untouched."""

import sqlalchemy as sa
from alembic import op

revision = "0027_social_login"
down_revision = "0026_installation"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "auth_identities",
        sa.Column("user_id", sa.UUID(), sa.ForeignKey("users.id"), primary_key=True),
        sa.Column("provider", sa.String(16), primary_key=True),
        sa.Column("issuer", sa.String(255), nullable=False),
        sa.Column("subject", sa.String(255), nullable=False),
        sa.Column("linked_at", sa.DateTime(timezone=True), nullable=False),
        sa.UniqueConstraint("issuer", "subject", name="uq_auth_identity_subject"),
    )
    op.create_table(
        "social_flows",
        sa.Column("state_hash", sa.String(64), primary_key=True),
        sa.Column("challenge", sa.String(43), nullable=False),
        sa.Column("provider", sa.String(16), nullable=False),
        sa.Column("user_id", sa.UUID(), sa.ForeignKey("users.id")),
        sa.Column("auth_version", sa.Integer()),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False, index=True),
    )


def downgrade() -> None:
    if op.get_bind().scalar(sa.text("SELECT EXISTS (SELECT FROM auth_identities)")):
        raise RuntimeError("Social logins are still linked. Unlink them before downgrade.")
    op.drop_table("social_flows")
    op.drop_table("auth_identities")
