"""Run the provider migration against temporary tables, without reading installation data."""
from pathlib import Path
from runpy import run_path

import pytest
from alembic.migration import MigrationContext
from alembic.operations import Operations
from sqlalchemy import text

from app.db import engine


def run_revision(conn, configured):
    revision = run_path(str(Path(__file__).parents[1] / "alembic/versions/0042_scm_connections.py"))
    conn.execute(text("""CREATE TEMP TABLE app_settings (
        id int, scm_type text, scm_base_url text, scm_webhook_secret text
    ) ON COMMIT DROP"""))
    if configured:
        conn.execute(text("INSERT INTO app_settings VALUES (1, 'gitlab', 'https://git.example/', 'synthetic')"))
    for table, (name, columns) in revision["KEYS"].items():
        fields = ", ".join(f"{key} text" for key in columns)
        keys = ", ".join(columns)
        conn.execute(text(f"""CREATE TEMP TABLE {table} ({fields}, marker text,
                          CONSTRAINT {name} UNIQUE ({keys})) ON COMMIT DROP"""))
        conn.execute(text(f"INSERT INTO {table} (marker) VALUES ('original')"))
    with Operations.context(MigrationContext.configure(conn)):
        revision["upgrade"]()
        expected = "gitlab:https://git.example" if configured else "unbound"
        for table in revision["KEYS"]:
            assert conn.execute(text(f"SELECT connection, marker FROM {table}")).one() == (expected, "original")
        if configured:
            assert conn.scalar(text("SELECT scm_webhook_source FROM app_settings")) == "https://git.example"
            conn.execute(text("UPDATE app_settings SET scm_base_url='https://git.example'"))
            revision["downgrade"]()
        else:
            with pytest.raises(RuntimeError, match="Scoped Git data"):
                revision["downgrade"]()


@pytest.mark.parametrize("configured", [True, False])
async def test_legacy_scm_migration(configured):
    try:
        async with engine.begin() as conn:
            await conn.run_sync(run_revision, configured)
    finally:
        await engine.dispose()
