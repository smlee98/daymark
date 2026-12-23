"""Alembic 마이그레이션 환경 (async / asyncpg).

DB URL과 메타데이터는 애플리케이션 설정/베이스에서 가져온다. Phase 1+에서 모델을
추가하면 아래 `import app.models`를 활성화하여 autogenerate가 동작하도록 한다.
"""

import asyncio
from logging.config import fileConfig

from alembic import context
from sqlalchemy.ext.asyncio import create_async_engine

from app.config import get_settings
from app.db import Base

# 모델을 등록해 autogenerate 대상 메타데이터에 포함
from app import models  # noqa: F401, E402

config = context.config
if config.config_file_name is not None:
    fileConfig(config.config_file_name)

target_metadata = Base.metadata
settings = get_settings()


def include_object(obj, name, type_, reflected, compare_to):
    """Legacy integration data stays in place until a separate retention decision."""
    if reflected and compare_to is None:
        if type_ == "table" and name in {"pms_credentials", "pms_favorites"}:
            return False
        if type_ == "column" and obj.table.name == "app_settings":
            return name not in {"pms_base_url", "pms_workspace", "pms_webhook_secret"}
    return True


def run_migrations_offline() -> None:
    context.configure(
        url=settings.database_url,
        target_metadata=target_metadata,
        literal_binds=True,
        dialect_opts={"paramstyle": "named"},
        compare_type=True,
    )
    with context.begin_transaction():
        context.run_migrations()


def do_run_migrations(connection) -> None:
    context.configure(
        connection=connection,
        target_metadata=target_metadata,
        include_object=include_object,
        compare_type=True,
    )
    with context.begin_transaction():
        context.run_migrations()


async def run_migrations_online() -> None:
    connectable = create_async_engine(settings.database_url, pool_pre_ping=True)
    async with connectable.connect() as connection:
        await connection.run_sync(do_run_migrations)
    await connectable.dispose()


if context.is_offline_mode():
    run_migrations_offline()
else:
    asyncio.run(run_migrations_online())
