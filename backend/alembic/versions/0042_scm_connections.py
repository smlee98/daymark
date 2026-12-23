"""Isolate Git credentials and cached project identifiers by provider and server."""
import sqlalchemy as sa
from alembic import op

revision = "0042_scm_connections"
down_revision = "0041_task_properties"
branch_labels = depends_on = None

KEYS = {
    "scm_credentials": ("uq_scm_credential_user", ["user_id"]),
    "scm_repos": ("uq_scm_repo", ["user_id", "project_id"]),
    "scm_item_links": ("uq_scm_item_link", ["kind", "item_id", "project_id", "target_type", "target_iid"]),
}


def upgrade():
    # GitLab was the sole implemented provider. Unconfigured legacy data stays
    # unbound rather than being sent to the next server an administrator selects.
    op.add_column("app_settings", sa.Column("scm_webhook_source", sa.String(300)))
    op.execute("""UPDATE app_settings SET scm_webhook_source = rtrim(scm_base_url, '/')
                  WHERE scm_type='gitlab' AND scm_webhook_secret IS NOT NULL""")
    for table, (name, columns) in KEYS.items():
        op.add_column(table, sa.Column("connection", sa.String(330), nullable=False, server_default="unbound"))
        op.execute(f"""UPDATE {table} SET connection = 'gitlab:' || rtrim(s.scm_base_url, '/')
                    FROM app_settings s WHERE s.id=1 AND s.scm_type='gitlab' AND s.scm_base_url <> ''""")
        op.drop_constraint(name, table, type_="unique")
        op.create_unique_constraint(name, table, ["connection", *columns])


def downgrade():
    # A previous version would reuse all credentials for the global address.
    bind = op.get_bind()
    for table in KEYS:
        if bind.scalar(sa.text(f"""SELECT EXISTS (SELECT FROM {table} t WHERE NOT EXISTS
            (SELECT FROM app_settings s WHERE s.id=1 AND s.scm_type='gitlab'
             AND t.connection = 'gitlab:' || rtrim(s.scm_base_url, '/')))""")):
            raise RuntimeError("Scoped Git data exists; restore a compatible backup.")
    if bind.scalar(sa.text("""SELECT EXISTS (SELECT FROM app_settings WHERE scm_webhook_secret IS NOT NULL
        AND (scm_type IS DISTINCT FROM 'gitlab' OR scm_webhook_source IS DISTINCT FROM scm_base_url))""")):
        raise RuntimeError("Scoped webhook exists; restore a compatible backup.")
    for table, (name, columns) in KEYS.items():
        op.drop_constraint(name, table, type_="unique")
        op.create_unique_constraint(name, table, columns)
        op.drop_column(table, "connection")
    op.drop_column("app_settings", "scm_webhook_source")
