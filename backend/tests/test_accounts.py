"""P2 로컬 계정, 기존 PIN 전환, 오프라인 일회용 코드 회귀."""

import asyncio
from datetime import timedelta
from uuid import UUID

import pytest
from sqlalchemy import update

from app.config import get_settings
from app.core.timezone import now_utc
from tests.conftest import auth, login, random_pin, register, uniq


PASSWORD = "Synthetic-Account-Test 1"
NEW_PASSWORD = "Synthetic-Account-Test 2"
AUTH = "/api/auth"
CODES = "/api/admin/account-codes"


@pytest.fixture(autouse=True)
def account_policy(monkeypatch):
    settings = get_settings()
    monkeypatch.setattr(settings, "registration_mode", "open")
    monkeypatch.setattr(settings, "legacy_registration_enabled", False)
    monkeypatch.setattr(settings, "legacy_login_enabled", True)
    return settings


def signup_data(**override):
    return {"login_id": uniq("member-"), "name": uniq(), "password": PASSWORD, **override}


async def me(client, headers):
    response = await client.get("/api/me", headers=headers)
    response.raise_for_status()
    return response.json()


async def signup(client, **override):
    data = signup_data(**override)
    response = await client.post(f"{AUTH}/signup", json=data)
    response.raise_for_status()
    session = response.json()
    assert session["role"] == "user"
    headers = auth(session["access_token"])
    account = await me(client, headers)
    assert account["login_id"] == data["login_id"].lower()
    return headers, account


async def password_login(client, identifier, password=PASSWORD):
    return await client.post(f"{AUTH}/login", json={"identifier": identifier, "password": password})


async def issue_code(client, admin, kind, **target):
    response = await client.post(CODES, headers=admin, json={"kind": kind, **target})
    response.raise_for_status()
    code = response.json()
    assert code["code"] and code["expires_at"]
    return code["code"]


async def test_password_signup_and_login_use_case_insensitive_id_not_display_name(client):
    login_id = uniq("MiXeD-")
    _, account = await signup(client, login_id=login_id)
    assert account["email"] is None

    authenticated = await password_login(client, login_id.swapcase())
    authenticated.raise_for_status()
    assert (await me(client, auth(authenticated.json()["access_token"])))["id"] == account["id"]
    assert (await password_login(client, account["name"])).status_code == 401
    assert (await password_login(client, account["login_id"], NEW_PASSWORD)).status_code == 401


async def test_login_id_is_unique_after_normalization(client):
    _, existing = await signup(client)
    duplicate = await client.post(f"{AUTH}/signup", json=signup_data(login_id=existing["login_id"].upper()))
    assert duplicate.status_code == 409


@pytest.mark.parametrize(
    "field,value",
    [
        ("login_id", "ab"),
        ("login_id", "a" * 41),
        ("login_id", ".letters"),
        ("login_id", "name@sample.invalid"),
        ("login_id", "계정abc"),
        ("password", "a" * 11),
        ("password", "a" * 129),
        ("password", " " * 12),
    ],
)
async def test_signup_rejects_invalid_credential_values(client, field, value):
    response = await client.post(f"{AUTH}/signup", json=signup_data(**{field: value}))
    assert 400 <= response.status_code < 500


async def test_signup_accepts_credential_boundary_values(client):
    # A randomly generated short ID would collide after enough repeat runs.
    await signup(client, password="s" * 12)
    await signup(client, login_id=uniq("m") + "x" * 31, password="s" * 128)


async def test_closed_signup_blocks_both_registration_paths(client, account_policy):
    account_policy.registration_mode = "closed"
    options = await client.get(f"{AUTH}/options")
    assert options.json()["registration"] == "closed"
    assert options.json()["legacy_login"] is True
    requests = [
        ("/signup", signup_data()),
        ("/register", {"name": uniq(), "pin": random_pin()}),
    ]
    for path, body in requests:
        response = await client.post(AUTH + path, json=body)
        assert 400 <= response.status_code < 500


async def test_invite_signup_requires_code_and_only_one_request_can_consume_it(client, root_headers, account_policy):
    account_policy.registration_mode = "invite"
    assert (await client.get(f"{AUTH}/options")).json()["registration"] == "invite"
    for data in (signup_data(), signup_data(invite_code="unissued-test-code")):
        response = await client.post(f"{AUTH}/signup", json=data)
        assert 400 <= response.status_code < 500

    code = await issue_code(client, root_headers, "invite")
    wrong_kind = await client.post(f"{AUTH}/reset-password", json={"code": code, "new_password": NEW_PASSWORD})
    assert 400 <= wrong_kind.status_code < 500
    # Two independently valid requests race for the same one-time code.
    responses = await asyncio.gather(
        *(client.post(f"{AUTH}/signup", json=signup_data(invite_code=code)) for _ in range(2))
    )
    assert sum(r.is_success for r in responses) == 1
    assert all(r.is_success or 400 <= r.status_code < 500 for r in responses)


async def test_only_root_can_issue_account_codes(client, root_headers, account_policy):
    headers, _ = await signup(client)
    _, administrator = await signup(client)
    promoted = await client.patch(
        f"/api/admin/users/{administrator['id']}",
        headers=root_headers,
        json={"role": "admin"},
    )
    promoted.raise_for_status()
    signed_in = await password_login(client, administrator["login_id"])
    signed_in.raise_for_status()
    assert signed_in.json()["role"] == "admin"
    account_policy.registration_mode = "invite"
    for requester in ({}, headers, auth(signed_in.json()["access_token"])):
        response = await client.post(CODES, headers=requester, json={"kind": "invite"})
        assert response.status_code in {401, 403}


async def test_upgrade_preserves_user_id_and_work_but_retires_pin_and_web_session(client, account_policy):
    account_policy.legacy_registration_enabled = True
    name, pin = uniq(), random_pin()
    token = (await register(client, name, pin))["token"]
    old_headers = auth(await login(client, name, pin))
    before = await me(client, old_headers)
    work = await client.post("/api/summaries", headers=old_headers, json={"summary": "기존 업무 기록"})
    work.raise_for_status()

    data = {"login_id": uniq("converted-"), "old_pin": pin, "new_password": PASSWORD}
    unauthorized = await client.post(f"{AUTH}/upgrade", json=data)
    assert unauthorized.status_code == 401
    bad_pin = await client.post(f"{AUTH}/upgrade", headers=old_headers, json={**data, "old_pin": "000000"})
    assert 400 <= bad_pin.status_code < 500
    upgraded = await client.post(f"{AUTH}/upgrade", headers=old_headers, json=data)
    upgraded.raise_for_status()
    new_headers = auth(upgraded.json()["access_token"])
    assert (await me(client, new_headers))["id"] == before["id"]
    (await client.put("/api/me/mcp-preference", headers=new_headers, json={"enabled": True})).raise_for_status()
    assert (await client.get("/api/me/token", headers=new_headers)).json()["token"] == token
    preserved = await client.get(f"/api/summaries/{work.json()['id']}", headers=new_headers)
    assert preserved.json()["summary"] == "기존 업무 기록"
    assert (await client.get("/api/me", headers=old_headers)).status_code == 401
    assert (await password_login(client, data["login_id"])).is_success

    for identifier in (name, token):
        assert (await client.post(f"{AUTH}/login", json={"identifier": identifier, "pin": pin})).status_code == 401
    recovery = await client.post(f"{AUTH}/recover-token", json={"name": name, "pin": pin, "action": "reveal"})
    assert 400 <= recovery.status_code < 500


async def test_turning_off_legacy_login_does_not_turn_off_password_login(client, account_policy):
    account_policy.legacy_registration_enabled = True
    name, pin = uniq(), random_pin()
    await register(client, name, pin)
    _, account = await signup(client)
    account_policy.legacy_login_enabled = False
    assert (await client.get(f"{AUTH}/options")).json()["legacy_login"] is False
    legacy = await client.post(f"{AUTH}/login", json={"identifier": name, "pin": pin})
    assert 400 <= legacy.status_code < 500
    assert (await password_login(client, account["login_id"])).is_success


async def test_change_password_requires_current_password_and_invalidates_previous_jwt(client):
    headers, account = await signup(client)
    data = {"old_password": PASSWORD, "new_password": NEW_PASSWORD}
    incorrect = await client.post(f"{AUTH}/change-password", headers=headers, json={**data, "old_password": "Wrong old password"})
    assert 400 <= incorrect.status_code < 500
    changed = await client.post(f"{AUTH}/change-password", headers=headers, json=data)
    changed.raise_for_status()
    replacement = auth(changed.json()["access_token"])
    assert (await me(client, replacement))["id"] == account["id"]
    assert (await client.get("/api/me", headers=headers)).status_code == 401
    assert (await password_login(client, account["login_id"])).status_code == 401
    assert (await password_login(client, account["login_id"], NEW_PASSWORD)).is_success


async def test_reset_code_replaces_previous_code_and_is_single_use(client, root_headers):
    headers, account = await signup(client)
    first = await issue_code(client, root_headers, "reset", user_id=account["id"])
    latest = await issue_code(client, root_headers, "reset", user_id=account["id"])
    for raw_code, expect_success in [(first, False), (latest, True), (latest, False)]:
        response = await client.post(f"{AUTH}/reset-password", json={"code": raw_code, "new_password": NEW_PASSWORD})
        assert response.is_success is expect_success
        if not expect_success:
            assert 400 <= response.status_code < 500
    assert (await client.get("/api/me", headers=headers)).status_code == 401
    assert (await password_login(client, account["login_id"])).status_code == 401
    assert (await password_login(client, account["login_id"], NEW_PASSWORD)).is_success


async def test_expired_reset_code_does_not_modify_account(client, root_headers):
    from app.db import SessionLocal
    from app.models.account_code import AccountCode

    headers, account = await signup(client)
    code = await issue_code(client, root_headers, "reset", user_id=account["id"])
    past = now_utc() - timedelta(hours=1)
    async with SessionLocal() as db:
        await db.execute(
            update(AccountCode)
            .where(AccountCode.user_id == UUID(account["id"]), AccountCode.kind == "reset")
            .values(created_at=past, expires_at=past + timedelta(minutes=1))
        )
        await db.commit()

    expired = await client.post(f"{AUTH}/reset-password", json={"code": code, "new_password": NEW_PASSWORD})
    assert 400 <= expired.status_code < 500
    assert (await me(client, headers))["id"] == account["id"]
    assert (await password_login(client, account["login_id"])).is_success


async def test_email_login_requires_one_time_verification_by_intended_account(client, root_headers):
    headers, account = await signup(client)
    wrong_account, _ = await signup(client)
    email = f"{uniq('MiXeD-')}@example.invalid"
    code = await issue_code(client, root_headers, "email", user_id=account["id"], email=email)
    assert (await password_login(client, email)).status_code == 401
    wrong = await client.post(f"{AUTH}/verify-email", headers=wrong_account, json={"code": code})
    assert 400 <= wrong.status_code < 500
    assert (await me(client, wrong_account))["email"] is None
    verified = await client.post(f"{AUTH}/verify-email", headers=headers, json={"code": code})
    verified.raise_for_status()
    assert (await me(client, headers))["email"] == email.lower()

    signed_in = await password_login(client, email.swapcase())
    signed_in.raise_for_status()
    assert (await me(client, auth(signed_in.json()["access_token"])))["id"] == account["id"]
    reused = await client.post(f"{AUTH}/verify-email", headers=headers, json={"code": code})
    assert 400 <= reused.status_code < 500


async def test_invalid_inputs_not_echoed_and_legacy_signup_default_off(client):
    body = {"identifier": "not-a-login", "password": PASSWORD, "pin": random_pin()}
    response = await client.post(f"{AUTH}/login", json=body)
    assert response.status_code == 422
    assert PASSWORD not in response.text and body["pin"] not in response.text
    rejected = await client.post(f"{AUTH}/register", json={"pin": random_pin(), "name": uniq()})
    assert rejected.status_code == 403


async def test_duplicate_id_does_not_consume_invite_or_break_pin(client, root_headers, account_policy):
    _, existing = await signup(client)
    account_policy.legacy_registration_enabled = True
    name, pin = uniq(), random_pin()
    await register(client, name, pin)
    headers = auth(await login(client, name, pin))
    upgrade = {"old_pin": pin, "login_id": existing["login_id"], "new_password": PASSWORD}
    assert (await client.post(f"{AUTH}/upgrade", headers=headers, json=upgrade)).status_code == 409
    assert (await me(client, headers))["login_id"] is None
    await login(client, name, pin)

    account_policy.registration_mode = "invite"
    code = await issue_code(client, root_headers, "invite")
    duplicate = signup_data(login_id=existing["login_id"], invite_code=code)
    assert (await client.post(f"{AUTH}/signup", json=duplicate)).status_code == 409
    await signup(client, invite_code=code)


async def test_expired_invite_rejected(client, root_headers, account_policy):
    from app.db import SessionLocal
    from app.models.account_code import AccountCode
    from app.services.account_codes import code_digest

    account_policy.registration_mode = "invite"
    code = await issue_code(client, root_headers, "invite")
    past = now_utc() - timedelta(days=2)
    async with SessionLocal() as db:
        await db.execute(update(AccountCode).where(AccountCode.code_hash == code_digest(code))
                         .values(created_at=past, expires_at=past + timedelta(days=1)))
        await db.commit()
    result = await client.post(f"{AUTH}/signup", json=signup_data(invite_code=code))
    assert result.status_code == 400


async def test_disable_reenable_revokes_sessions_and_pending_codes(client, root_headers):
    headers, account = await signup(client)
    code = await issue_code(client, root_headers, "reset", user_id=account["id"])
    for status in ("disabled", "active"):
        response = await client.patch(f"/api/admin/users/{account['id']}", headers=root_headers, json={"status": status})
        response.raise_for_status()
    assert (await client.get("/api/me", headers=headers)).status_code == 401
    reset = await client.post(f"{AUTH}/reset-password", json={"code": code, "new_password": NEW_PASSWORD})
    assert reset.status_code == 400
    assert (await password_login(client, account["login_id"])).is_success


async def test_admin_action_rechecks_stale_actor_after_demotion(client, root_headers):
    from fastapi import HTTPException
    from app.db import SessionLocal
    from app.models.user import User
    from app.services.account_codes import lock_admin_action

    _, promoted = await signup(client)
    url = f"/api/admin/users/{promoted['id']}"
    (await client.patch(url, headers=root_headers, json={"role": "root"})).raise_for_status()
    async with SessionLocal() as db:
        stale = await db.get(User, UUID(promoted["id"]))
        (await client.patch(url, headers=root_headers, json={"role": "user"})).raise_for_status()
        with pytest.raises(HTTPException) as exc:
            await lock_admin_action(db, stale, None, root_only=True)
        assert exc.value.status_code in (401, 403)


async def test_mcp_rotation_independent_of_password_session(client, monkeypatch):
    from types import SimpleNamespace
    from app.db import SessionLocal
    from app.mcp.server import _auth

    monkeypatch.setattr(get_settings(), "mcp_enabled", True)
    headers, user = await signup(client)
    (await client.put("/api/me/mcp-preference", headers=headers, json={"enabled": True})).raise_for_status()
    before = (await client.get("/api/me/token", headers=headers)).json()["token"]
    after = (await client.post(f"{AUTH}/rotate-token", headers=headers)).json()["token"]
    assert before != after
    assert (await me(client, headers))["id"] == user["id"]
    assert (await password_login(client, after)).status_code == 401

    def context(token):
        req = SimpleNamespace(headers={"authorization": f"Bearer {token}"})
        return SimpleNamespace(request_context=SimpleNamespace(request=req))

    async with SessionLocal() as db:
        with pytest.raises(ValueError, match="유효하지 않은"):
            await _auth(context(before), db)
        assert str((await _auth(context(after), db)).id) == user["id"]


async def test_root_bootstrap_does_not_log_or_replace_credentials(client, monkeypatch, capsys):
    from sqlalchemy import select, text
    from sqlalchemy.ext.asyncio import async_sessionmaker
    from app import main
    from app.core.security import verify_password
    from app.db import engine
    from app.models.user import User

    # Give bootstrap an empty, connection-local table; never touch existing roots.
    async with engine.begin() as conn:
        for table in ("users", "installation", "workspaces", "personal_workspaces", "memberships"):
            await conn.execute(text(f"CREATE TEMP TABLE {table} (LIKE public.{table} INCLUDING ALL) ON COMMIT DROP"))
        monkeypatch.setattr(main, "SessionLocal", async_sessionmaker(conn, expire_on_commit=False))
        monkeypatch.setattr(main.settings, "root_admin_pin", "000000")
        with pytest.raises(ValueError):
            await main.bootstrap_root()
        monkeypatch.setattr(main.settings, "root_admin_login_id", "Initial-admin")
        monkeypatch.setattr(main.settings, "root_admin_password", PASSWORD)
        await main.bootstrap_root()
        monkeypatch.setattr(main.settings, "root_admin_password", NEW_PASSWORD)
        await main.bootstrap_root()
        async with main.SessionLocal() as session:
            root = (await session.scalars(select(User))).one()
            assert root.role == "root" and root.login_id == "initial-admin"
            assert root.pin_hash is None and verify_password(root.password_hash, PASSWORD)
        output = capsys.readouterr().out
        assert PASSWORD not in output and "token=" not in output


async def test_operator_recovery_preserves_root_identity_and_rejects_members(client, root_headers):
    from app.db import SessionLocal
    from app.recover_root import recover

    root = await me(client, root_headers)
    headers, member = await signup(client)
    new_login = uniq("root-")
    async with SessionLocal() as db:
        with pytest.raises(ValueError):
            await recover(db, UUID(member["id"]), member["login_id"], NEW_PASSWORD)
        await db.rollback()
        await recover(db, UUID(root["id"]), new_login, NEW_PASSWORD)
        await db.commit()
    assert (await me(client, headers))["id"] == member["id"]
    assert (await client.get("/api/me", headers=root_headers)).status_code == 401
    session = await password_login(client, new_login, NEW_PASSWORD)
    recovered = await me(client, auth(session.json()["access_token"]))
    assert recovered["id"] == root["id"] and recovered["role"] == "root"


async def test_rate_limit_uses_resolved_client_not_raw_forwarded_header(client):
    for n in range(31):
        response = await client.post(
            f"{AUTH}/login", json={"identifier": "missing-" + uniq(), "password": PASSWORD},
            headers={"X-Forwarded-For": f"192.0.2.{n + 1}"},
        )
        assert response.status_code == (401 if n < 30 else 429)
