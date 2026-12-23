"""Local Windows launcher only. Never migrate a remote or unrecognized database."""

import argparse
import asyncio
import datetime as dt
import os
import subprocess
from pathlib import Path

from alembic import command
from alembic.config import Config
from alembic.runtime.migration import MigrationContext
from alembic.script import ScriptDirectory
from sqlalchemy.engine import make_url
from sqlalchemy.ext.asyncio import create_async_engine

from app.config import get_settings


def local_url():
    url = make_url(get_settings().database_url)
    if (
        url.drivername != "postgresql+asyncpg" or url.host != "127.0.0.1"
        or (url.port or 5432) != 5432 or url.database != "work_manager"
        or url.username != "workmgr" or url.query
    ):
        raise SystemExit("로컬 전용 DB가 아닙니다. backend/.env 또는 DATABASE_URL을 확인하세요.")
    return url


async def revision(url):
    engine = create_async_engine(url, connect_args={"timeout": 5})
    try:
        async with engine.connect() as connection:
            return await connection.run_sync(lambda conn: MigrationContext.configure(conn).get_current_revision())
    finally:
        await engine.dispose()


def prepare(dump: Path, backups: Path) -> None:
    url = local_url()
    config = Config("alembic.ini")
    head = ScriptDirectory.from_config(config).get_current_head()
    current = asyncio.run(revision(url))
    if current == head:
        print(f"DB: {head} (최신)")
        return
    backups.mkdir(parents=True, exist_ok=True)
    backup = backups / f"work_manager-{dt.datetime.now():%Y%m%d-%H%M%S-%f}.dump"
    partial = backup.with_suffix(".dump.partial")
    # Supply the password only to the child process, never as a CLI argument.
    result = subprocess.run(
        [str(dump), "-w", "-h", url.host, "-p", str(url.port or 5432), "-U", url.username,
         "-d", url.database, "-Fc", "-f", str(partial)],
        env={**os.environ, "PGPASSWORD": url.password or ""},
    )
    if result.returncode or not partial.is_file() or not partial.stat().st_size:
        raise SystemExit("DB 백업 실패. 마이그레이션을 진행하지 않습니다.")
    # Stream the entire archive, not just its table of contents. No target DB.
    restore = dump.with_name("pg_restore" + dump.suffix)
    check = subprocess.run([str(restore), "--exit-on-error", "-f", os.devnull, str(partial)])
    if check.returncode:
        raise SystemExit("DB 백업 검증 실패. 마이그레이션을 진행하지 않습니다.")
    partial.rename(backup)
    print(f"마이그레이션 전 백업: {backup}", flush=True)
    command.upgrade(config, "head")


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--prepare", nargs=2, type=Path, metavar=("PG_DUMP", "BACKUPS"))
    args = parser.parse_args()
    if args.prepare:
        prepare(*args.prepare)
    else:
        local_url()  # preflight only; no DB connection
