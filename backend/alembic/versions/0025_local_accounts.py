"""Add password accounts alongside existing PIN users without replacing UUIDs."""

import sqlalchemy as sa
from alembic import op

revision = "0025_local_accounts"
down_revision = "0024_notif_item_ref"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("users", sa.Column("login_id", sa.String(40), unique=True))
    op.add_column("users", sa.Column("email", sa.String(254), unique=True))
    op.add_column("users", sa.Column("password_hash", sa.String(255)))
    op.add_column("users", sa.Column("auth_version", sa.Integer(), nullable=False, server_default="0"))
    op.alter_column("users", "pin_hash", nullable=True)
    op.create_check_constraint(
        "ck_users_credentials", "users",
        "(pin_hash IS NOT NULL AND login_id IS NULL AND password_hash IS NULL AND email IS NULL)"
        " OR (pin_hash IS NULL AND login_id IS NOT NULL AND password_hash IS NOT NULL)",
    )
    op.create_table(
        "account_codes",
        sa.Column("id", sa.UUID(), primary_key=True),
        sa.Column("kind", sa.String(16), nullable=False),
        sa.Column("code_hash", sa.String(64), unique=True, nullable=False),
        sa.Column("issued_by", sa.UUID(), sa.ForeignKey("users.id"), nullable=False, index=True),
        sa.Column("user_id", sa.UUID(), sa.ForeignKey("users.id"), index=True),
        sa.Column("email", sa.String(254)),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("consumed_at", sa.DateTime(timezone=True)),
    )


def downgrade() -> None:
    if op.get_bind().scalar(sa.text(
        "SELECT EXISTS (SELECT FROM users WHERE login_id IS NOT NULL OR auth_version <> 0)"
        " OR EXISTS (SELECT FROM account_codes)"
    )):
        raise RuntimeError("Account data would be lost. Restore the pre-upgrade backup instead.")
    op.drop_table("account_codes")
    op.drop_constraint("ck_users_credentials", "users", type_="check")
    op.alter_column("users", "pin_hash", nullable=False)
    for column in ("auth_version", "password_hash", "email", "login_id"):
        op.drop_column("users", column)
