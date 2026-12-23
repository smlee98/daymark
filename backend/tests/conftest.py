"""명시적으로 분리된 PostgreSQL DB에서만 실행하는 ASGI 통합 테스트."""

import os
import re
import secrets
import sys

import pytest
import pytest_asyncio
from httpx import ASGITransport, AsyncClient
from sqlalchemy import text
from sqlalchemy.engine import URL, make_url
from sqlalchemy.exc import ArgumentError

_ENV = pytest.StashKey[pytest.MonkeyPatch]()


def select_test_database(test_url: str | None, app_url: str) -> URL:
    if not test_url:
        raise pytest.UsageError("TEST_DATABASE_URL is required; use a dedicated PostgreSQL _test database.")
    try:
        target, normal = make_url(test_url), make_url(app_url)
    except (ArgumentError, ValueError):
        raise pytest.UsageError("Invalid database URL; check TEST_DATABASE_URL and DATABASE_URL.") from None
    if (
        target.drivername != "postgresql+asyncpg"
        or not target.host
        or not target.username
        or target.query
        or not re.fullmatch(r"[a-z][a-z0-9_]{0,57}_test", target.database or "")
    ):
        raise pytest.UsageError(
            "TEST_DATABASE_URL must specify postgresql+asyncpg, a host and a role, "
            "and a dedicated database ending in _test, without URL query options."
        )
    # Compare names regardless of server aliases, ports, or embedded credentials.
    if target.database.casefold() == (normal.database or "").casefold() or target.username.casefold() == (
        normal.username or ""
    ).casefold():
        raise pytest.UsageError("The test database name and role must both differ from the app database.")
    return target


def pytest_configure(config: pytest.Config) -> None:
    if "app.db" in sys.modules:
        raise pytest.UsageError("Restart pytest in a fresh process; the app database is already initialized.")

    from app.config import get_settings

    target = select_test_database(os.getenv("TEST_DATABASE_URL"), get_settings().database_url)
    env = config.stash[_ENV] = pytest.MonkeyPatch()
    # Set before app imports so even direct SessionLocal callers use the isolated DB.
    env.setenv("DATABASE_URL", target.render_as_string(hide_password=False))
    env.setenv("APP_SECRET", secrets.token_urlsafe(48))
    env.setenv("REGISTRATION_MODE", "open")
    env.setenv("LEGACY_LOGIN_ENABLED", "true")
    env.setenv("LEGACY_REGISTRATION_ENABLED", "true")
    env.setenv("LLM_BASE_URL", "")
    env.setenv("NOTIFY_SMTP_HOST", "")
    env.setenv("NOTIFY_WEBHOOK_URL", "")
    env.setenv("PUBLIC_BASE_URL", "http://127.0.0.1:3000")
    for key in ("ROOT_ADMIN_PIN", "ROOT_ADMIN_LOGIN_ID", "ROOT_ADMIN_PASSWORD", "SETUP_TOKEN"):
        env.setenv(key, "")
    for provider in ("GOOGLE", "GITHUB", "MICROSOFT"):
        for key in ("ID", "SECRET"):
            env.setenv(f"SOCIAL_{provider}_CLIENT_{key}", "")
    get_settings.cache_clear()


def pytest_unconfigure(config: pytest.Config) -> None:
    if _ENV in config.stash:
        from app.config import get_settings

        config.stash[_ENV].undo()
        get_settings.cache_clear()


@pytest_asyncio.fixture
async def client():
    from app.db import engine
    from app.main import app

    try:
        async with engine.begin() as conn:
            database, role = (await conn.execute(text("SELECT current_database(), session_user"))).one()
            if (database, role) != (engine.url.database, engine.url.username):
                pytest.fail("The connected PostgreSQL database or role does not match TEST_DATABASE_URL.")
            # Normal tests emulate a configured site. Wizard tests use empty temporary tables.
            await conn.execute(text("INSERT INTO installation (id) VALUES (1) ON CONFLICT DO NOTHING"))
        # ASGITransport does not run lifespan; tests therefore don't bootstrap an installation
        # or start the report scheduler. Separate client addresses keep rate limits test-local.
        transport = ASGITransport(app=app, client=(uniq("pytest-"), 1))
        async with AsyncClient(transport=transport, base_url="http://test") as c:
            yield c
    finally:
        await engine.dispose()


@pytest_asyncio.fixture
async def root_headers(client):
    from app.db import SessionLocal
    from app.models.user import ROLE_ROOT
    from app.services import identity

    name, pin = uniq("테스트 관리자"), random_pin()
    async with SessionLocal() as db:
        await identity.create_user(db, name, pin, role=ROLE_ROOT)
        await db.commit()
    return auth(await login(client, name, pin))


def uniq(prefix: str = "테스트") -> str:
    return f"{prefix}{secrets.token_hex(4)}"


def random_pin() -> str:
    return f"{secrets.randbelow(900_000) + 100_000:06d}"


async def register(client: AsyncClient, name: str, pin: str) -> dict:
    r = await client.post("/api/auth/register", json={"name": name, "pin": pin})
    r.raise_for_status()
    return r.json()


async def login(client: AsyncClient, identifier: str, pin: str) -> str:
    r = await client.post("/api/auth/login", json={"identifier": identifier, "pin": pin})
    r.raise_for_status()
    return r.json()["access_token"]


def auth(jwt: str) -> dict:
    return {"Authorization": f"Bearer {jwt}"}
