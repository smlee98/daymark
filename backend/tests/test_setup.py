"""Exercise initial setup without touching existing account or installation state."""

import secrets

import pytest
import pytest_asyncio
from sqlalchemy import select, text
from sqlalchemy.ext.asyncio import async_sessionmaker

from app import main
from app.db import engine, get_db
from app.models.user import ROLE_ROOT, User
from app.services import identity


@pytest_asyncio.fixture
async def fresh_install(client, monkeypatch):
    # Read/write only connection-local tables. Use the suite's isolated PostgreSQL.
    async with engine.begin() as conn:
        for table in ("users", "installation", "audit_log", "workspaces", "personal_workspaces", "memberships"):
            await conn.execute(text(f"CREATE TEMP TABLE {table} (LIKE public.{table} INCLUDING ALL) ON COMMIT DROP"))
        sessions = async_sessionmaker(conn, expire_on_commit=False, join_transaction_mode="create_savepoint")

        async def temporary_db():
            async with sessions() as db:
                yield db

        monkeypatch.setitem(main.app.dependency_overrides, get_db, temporary_db)
        monkeypatch.setattr(main, "SessionLocal", sessions)
        token = secrets.token_urlsafe(32)
        monkeypatch.setattr(main.settings, "setup_token", token)
        monkeypatch.setattr(main.settings, "root_admin_login_id", "")
        monkeypatch.setattr(main.settings, "root_admin_password", "")
        monkeypatch.setattr(main.settings, "root_admin_pin", "")
        payload = {
            "setup_token": token, "registration": "invite",
            "name": "새 관리자", "login_id": "Setup-Admin", "password": "Not a real password!",
        }
        yield client, sessions, payload


async def test_fresh_setup_requires_token_and_disables_other_signup(fresh_install):
    client, sessions, payload = fresh_install
    assert (await client.get("/api/auth/options")).json()["setup_required"] is True
    await main.bootstrap_root()
    signup = {k: payload[k] for k in ("name", "login_id", "password")}
    assert (await client.post("/api/auth/signup", json=signup)).status_code == 403
    assert (await client.post("/api/auth/register", json={"name": "Foo", "pin": "123456"})).status_code == 403

    response = await client.post("/api/auth/setup", json={**payload, "setup_token": secrets.token_urlsafe(32)})
    assert response.status_code == 403
    assert payload["setup_token"] not in response.text
    assert payload["password"] not in response.text
    async with sessions() as db:
        assert await db.scalar(select(User.id).limit(1)) is None


async def test_setup_admin_and_registration_persist(fresh_install, monkeypatch):
    client, sessions, payload = fresh_install
    response = await client.post("/api/auth/setup", json=payload)
    assert response.status_code == 201
    assert response.json() == {"ok": True}
    monkeypatch.setattr(main.settings, "registration_mode", "open")
    monkeypatch.setattr(main.settings, "setup_token", "")
    await main.bootstrap_root()
    options = (await client.get("/api/auth/options")).json()
    assert options["setup_required"] is False
    assert options["registration"] == "invite"

    login = await client.post("/api/auth/login", json={"identifier": "setup-admin", "password": payload["password"]})
    assert login.status_code == 200
    assert login.json()["role"] == ROLE_ROOT
    assert (await client.post("/api/auth/setup", json=payload)).status_code == 409
    async with sessions() as db:
        users = (await db.scalars(select(User))).all()
        assert len(users) == 1
        assert users[0].role == ROLE_ROOT


async def test_invalid_setup_request_does_not_reflect_secrets(fresh_install):
    client, _, payload = fresh_install
    response = await client.post("/api/auth/setup", json={**payload, "password": "fixture-01"})
    assert response.status_code == 422
    assert payload["setup_token"] not in response.text
    assert "fixture-01" not in response.text


async def test_legacy_nonempty_install_never_reopens_setup(fresh_install, monkeypatch):
    client, sessions, payload = fresh_install
    async with sessions.begin() as db:
        legacy, _ = await identity.create_user(db, "기존 사용자", "123456")
    monkeypatch.setattr(main.settings, "registration_mode", "open")
    await main.bootstrap_root()
    options = (await client.get("/api/auth/options")).json()
    assert options["setup_required"] is False
    assert options["registration"] == "open"
    assert (await client.post("/api/auth/setup", json=payload)).status_code == 409
    async with sessions() as db:
        user = (await db.scalars(select(User))).one()
        assert user.id == legacy.id
        assert user.role != ROLE_ROOT


async def test_setup_refuses_weak_token_configuration(fresh_install, monkeypatch):
    client, _, payload = fresh_install
    monkeypatch.setattr(main.settings, "setup_token", "short")
    with pytest.raises(ValueError):
        await main.bootstrap_root()
    assert (await client.post("/api/auth/setup", json=payload)).status_code == 403


async def test_setup_rechecks_completion_after_acquiring_lock(fresh_install, monkeypatch):
    from app.services import installation

    client, sessions, payload = fresh_install
    original_lock = installation.lock_installation

    async def winning_setup_finished(db):
        # Deterministically simulate another setup winning after our initial read.
        await original_lock(db)
        installation.record_installation(db, "closed")
        await db.flush()

    monkeypatch.setattr(installation, "lock_installation", winning_setup_finished)
    assert (await client.post("/api/auth/setup", json=payload)).status_code == 409
    async with sessions() as db:
        assert await db.scalar(select(User.id).limit(1)) is None
