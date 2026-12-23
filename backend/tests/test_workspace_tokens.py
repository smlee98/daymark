"""Space credentials can neither exceed live space grants nor authenticate legacy tools."""

import json
from datetime import timedelta
from types import SimpleNamespace
from uuid import UUID

import pytest

from tests.test_accounts import signup
from tests.test_space_records import org, personal, rows
from tests.test_workspaces import create, invite


AUTH_FAILURE = (ValueError, PermissionError, RuntimeError)


def context(token, workspace_id=None):
    headers = {"authorization": f"Bearer {token}"}
    if workspace_id:
        headers["x-workspace-id"] = workspace_id
    request = SimpleNamespace(headers=headers, query_params={})
    return SimpleNamespace(request_context=SimpleNamespace(request=request))


def space_id(path):
    return path.rsplit("/", 1)[-1]


def token_path(path):
    return path + "/mcp-tokens"


async def issue(client, headers, path, scope="read", days=30):
    (await client.put("/api/me/mcp-preference", headers=headers, json={"enabled": True})).raise_for_status()
    response = await client.post(token_path(path), headers=headers, json={
        "name": "테스트 연결", "scope": scope, "expires_in_days": days,
    })
    assert response.status_code == 201, response.text
    return response.json()


async def db_enabled(enabled):
    from app.db import SessionLocal
    from app.services.reports import get_settings_row

    async with SessionLocal() as db:
        settings = await get_settings_row(db)
        was_enabled = settings.mcp_enabled
        settings.mcp_enabled = enabled
        await db.commit()
    return was_enabled


@pytest.fixture
async def setup_mcp(client, monkeypatch):
    from app.config import get_settings

    monkeypatch.setattr(get_settings(), "mcp_enabled", True)
    original = await db_enabled(True)
    try:
        yield
    finally:
        await db_enabled(original)


async def test_token_shown_once_and_managed_only_by_its_owner(client, setup_mcp):
    from app.db import SessionLocal
    from app.mcp import server
    from app.models.workspace_token import WorkspaceToken

    owner, _ = await signup(client)
    member, account = await signup(client)
    workspace = await org(client, owner)
    await invite(client, owner, workspace, member, account)
    metadata = await issue(client, member, workspace)
    token = metadata.pop("token")
    assert metadata["scope"] == "read" and metadata["revoked_at"] is None
    assert await rows(client, member, token_path(workspace)) == [metadata]
    assert await rows(client, owner, token_path(workspace)) == []
    async with SessionLocal() as db:
        row = await db.get(WorkspaceToken, UUID(metadata["id"]))
        assert row.token_hash and row.token_hash != token

    url = token_path(workspace) + "/" + metadata["id"]
    assert (await client.delete(url, headers=owner)).status_code in (403, 404)
    assert (await client.get(token_path(workspace), headers={"authorization": f"Bearer {token}"})).status_code == 401
    assert (await client.delete(url, headers=member)).status_code == 204
    with pytest.raises(AUTH_FAILURE):
        await server.workspace_whoami(context(token))


@pytest.mark.parametrize("invalid", [{"scope": "admin"}, {"expires_in_days": 0}, {"expires_in_days": 91}])
async def test_issue_rejects_invalid_scope_and_lifetime(client, setup_mcp, invalid):
    headers, _ = await signup(client)
    path = await personal(client, headers)
    body = {"name": "테스트", "scope": "read", "expires_in_days": 30, **invalid}
    assert (await client.post(token_path(path), headers=headers, json=body)).status_code == 422
    assert await rows(client, headers, token_path(path)) == []


async def test_read_token_sees_only_current_grants_and_cannot_write(client, setup_mcp):
    from app.mcp import server

    owner, _ = await signup(client)
    member, account = await signup(client)
    workspace = await org(client, owner)
    another = await personal(client, member)
    await invite(client, owner, workspace, member, account)
    hidden_record = await create(client, owner, workspace + "/records", kind="issue", title="작성자 전용")
    visible = await create(client, owner, workspace + "/records", kind="issue", title="조직 공개", visibility="organization")
    own_other = await create(client, member, another + "/records", kind="issue", title="다른 공간")
    credential = await issue(client, member, workspace)
    ctx = context(credential["token"], space_id(workspace))
    assert str((await server.workspace_whoami(ctx))["workspace_id"]) == space_id(workspace)
    received = {str(item["id"]) for item in await server.workspace_list_records(ctx)}
    assert received == {visible["id"]}
    assert {own_other["id"], hidden_record["id"]}.isdisjoint(received)
    with pytest.raises(AUTH_FAILURE):
        await server.workspace_create_task(ctx, title="작성 거절")
    with pytest.raises(AUTH_FAILURE):
        await server.workspace_create_record(ctx, kind="issue", title="작성 거절")
    assert await server.workspace_list_tasks(ctx) == []
    with pytest.raises(AUTH_FAILURE):
        await server.workspace_whoami(context(credential["token"], space_id(another)))
    ctx.request_context.request.query_params["workspace_id"] = space_id(another)
    with pytest.raises(AUTH_FAILURE):
        await server.workspace_list_records(ctx)


async def test_scoped_token_follows_personal_hiding_and_revoked_shares(client, setup_mcp):
    from app.mcp import server

    owner, _ = await signup(client)
    member, account = await signup(client)
    workspace = await org(client, owner)
    await invite(client, owner, workspace, member, account)
    ctx = context((await issue(client, member, workspace))["token"])
    record = await create(client, owner, workspace + "/records", kind="issue", title="공유 이슈",
                          visibility="user", target_id=account["id"])
    path = f"{workspace}/records/{record['id']}"
    [received] = await server.workspace_list_records(ctx)
    assert received["title"] == record["title"]
    assert not {"history", "recipients", "links"}.intersection(received)
    for hidden in (True, False):
        assert (await client.patch(path + "/hidden?kind=issue", headers=member, json={"hidden": hidden})).is_success
        assert bool(await server.workspace_list_records(ctx)) is not hidden
    assert (await client.delete(path + "/recipients/" + account["id"] + "?kind=issue", headers=owner)).is_success
    assert await server.workspace_list_records(ctx) == []


async def test_write_token_creates_private_records_without_legacy_access(client, setup_mcp):
    from app.mcp import server

    owner, _ = await signup(client)
    peer, profile = await signup(client)
    workspace = await org(client, owner)
    await invite(client, owner, workspace, peer, profile)
    credential = await issue(client, owner, workspace, scope="write")
    ctx = context(credential["token"])
    task = await server.workspace_create_task(ctx, title="공간 할 일")
    record = await server.workspace_create_record(ctx, kind="issue", title="공간 이슈", body="본문")
    assert task["visibility"] == record["visibility"] == "private"
    assert {str(t["id"]) for t in await server.workspace_list_tasks(ctx)} == {str(task["id"])}
    assert {str(r["id"]) for r in await server.workspace_list_records(ctx)} == {str(record["id"])}
    assert await rows(client, peer, workspace + "/tasks") == []
    assert await rows(client, peer, workspace + "/records") == []
    account_token = (await rows(client, owner, "/api/me/token"))["token"]
    with pytest.raises(AUTH_FAILURE):
        await server.list_issues(ctx)
    with pytest.raises(AUTH_FAILURE):
        await server.workspace_list_records(context(account_token))


async def test_departure_and_rejoining_do_not_restore_a_space_token(client, setup_mcp):
    from app.mcp import server

    owner, _ = await signup(client)
    member, account = await signup(client)
    workspace = await org(client, owner)
    await invite(client, owner, workspace, member, account)
    credential = await issue(client, member, workspace)
    ctx = context(credential["token"])
    assert (await client.post(workspace + "/leave", headers=member)).is_success
    with pytest.raises(AUTH_FAILURE):
        await server.workspace_whoami(ctx)
    await invite(client, owner, workspace, member, account)
    with pytest.raises(AUTH_FAILURE):
        await server.workspace_whoami(ctx)
    fresh = await issue(client, member, workspace)
    assert str((await server.workspace_whoami(context(fresh["token"])))["workspace_id"]) == space_id(workspace)


async def test_mcp_work_transport_dispatches_workspace_tool(client, setup_mcp):
    from httpx import ASGITransport, AsyncClient

    from app.mcp.server import mcp_work_app

    headers, _ = await signup(client)
    workspace = await personal(client, headers)
    credential = await issue(client, headers, workspace)
    bearer = {"authorization": f"Bearer {credential['token']}", "accept": "application/json, text/event-stream"}
    request = {
        "jsonrpc": "2.0", "id": 1, "method": "tools/call",
        "params": {"name": "workspace_whoami", "arguments": {}},
    }
    # Run only the stateless transport lifespan, not application services.
    async with mcp_work_app.router.lifespan_context(mcp_work_app):
        async with AsyncClient(transport=ASGITransport(app=mcp_work_app), base_url="http://localhost") as transport:
            response = await transport.post("/mcp", headers=bearer, json=request)
    assert response.status_code == 200, response.text
    if response.headers["content-type"].startswith("text/event-stream"):
        message = next(json.loads(line[6:]) for line in response.text.splitlines() if line.startswith("data: "))
    else:
        message = response.json()
    assert not message["result"].get("isError"), message
    result = message["result"]
    payload = result.get("structuredContent") or json.loads(result["content"][0]["text"])
    assert payload["workspace_id"] == space_id(workspace)


async def test_member_promotion_and_demotion_invalidate_existing_workspace_tokens(client, setup_mcp):
    from app.mcp import server

    owner, _ = await signup(client)
    member, account = await signup(client)
    workspace = await org(client, owner)
    await invite(client, owner, workspace, member, account)
    path = workspace + f"/members/{account['id']}/role"
    for role in ("admin", "member"):
        credential = await issue(client, member, workspace)
        ctx = context(credential["token"])
        assert str((await server.workspace_whoami(ctx))["workspace_id"]) == space_id(workspace)
        assert (await client.patch(path, headers=owner, json={"role": role})).status_code == 204
        with pytest.raises(AUTH_FAILURE):
            await server.workspace_whoami(ctx)


async def test_expired_token_cannot_be_used(client, setup_mcp):
    from app.core.timezone import now_utc
    from app.db import SessionLocal
    from app.mcp import server
    from app.models.workspace_token import WorkspaceToken

    headers, _ = await signup(client)
    path = await personal(client, headers)
    credential = await issue(client, headers, path, days=1)
    async with SessionLocal() as db:
        row = await db.get(WorkspaceToken, UUID(credential["id"]))
        row.created_at = now_utc() - timedelta(days=2)
        row.expires_at = now_utc() - timedelta(days=1)
        await db.commit()
    with pytest.raises(AUTH_FAILURE):
        await server.workspace_whoami(context(credential["token"]))


async def test_guest_cannot_manage_or_use_workspace_tokens(client, setup_mcp):
    from sqlalchemy import update

    from app.db import SessionLocal
    from app.mcp import server
    from app.models.workspace import Membership

    owner, _ = await signup(client)
    member, profile = await signup(client)
    workspace = await org(client, owner)
    await invite(client, owner, workspace, member, profile)
    credential = await issue(client, member, workspace)
    # No REST endpoint exposes this transition; seed a guest role as an
    # installed database might already contain it.
    async with SessionLocal() as db:
        await db.execute(update(Membership).where(
            Membership.workspace_id == UUID(space_id(workspace)),
            Membership.user_id == UUID(profile["id"]),
        ).values(role="guest"))
        await db.commit()
    response = await client.get(token_path(workspace), headers=member)
    assert response.status_code in (403, 404)
    response = await client.post(token_path(workspace), headers=member, json={
        "name": "게스트 토큰", "scope": "read", "expires_in_days": 1,
    })
    assert response.status_code in (403, 404)
    with pytest.raises(AUTH_FAILURE):
        await server.workspace_whoami(context(credential["token"]))


@pytest.mark.parametrize("gate", ["config", "installation"])
async def test_disabled_mcp_blocks_issuance_and_token_use(client, setup_mcp, monkeypatch, gate):
    from app.config import get_settings
    from app.mcp import server

    headers, _ = await signup(client)
    path = await personal(client, headers)
    credential = await issue(client, headers, path)
    if gate == "config":
        monkeypatch.setattr(get_settings(), "mcp_enabled", False)
    else:
        await db_enabled(False)
    response = await client.post(token_path(path), headers=headers, json={
        "name": "꺼진 상태", "scope": "read", "expires_in_days": 1,
    })
    assert response.status_code in (403, 404, 409, 503)
    with pytest.raises(AUTH_FAILURE):
        await server.workspace_whoami(context(credential["token"]))


async def test_account_mcp_preference_preserves_tokens_but_blocks_use_while_disabled(client, setup_mcp):
    from app.db import SessionLocal
    from app.mcp import server

    headers, account = await signup(client)
    path = await personal(client, headers)
    preference = "/api/me/mcp-preference"
    reveal = "/api/me/token"
    feature = (await client.get("/api/features", headers=headers)).json()["mcp"]
    assert feature["enabled"] and not feature["opted_in"] and not feature["usable"]
    assert (await client.get(reveal, headers=headers)).status_code == 403
    assert (await client.post("/api/auth/rotate-token", headers=headers)).status_code == 403
    data = {"name": "test", "scope": "read", "expires_in_days": 2}
    assert (await client.post(token_path(path), headers=headers, json=data)).status_code == 403
    scoped = await issue(client, headers, path)
    personal_token = (await rows(client, headers, reveal))["token"]
    assert str((await server.workspace_whoami(context(scoped["token"])))["workspace_id"]) == space_id(path)

    (await client.put(preference, headers=headers, json={"enabled": False})).raise_for_status()
    assert (await client.get(reveal, headers=headers)).status_code == 403
    assert (await client.post(token_path(path), headers=headers, json=data)).status_code == 403
    assert (await client.get("/api/me", headers=headers)).json()["id"] == account["id"]
    with pytest.raises(AUTH_FAILURE):
        await server.workspace_whoami(context(scoped["token"]))
    async with SessionLocal() as db:
        with pytest.raises(AUTH_FAILURE):
            await server._auth(context(personal_token), db)

    assert (await rows(client, headers, token_path(path)))[0]["revoked_at"] is None
    assert (await client.delete(f"{token_path(path)}/{scoped['id']}", headers=headers)).status_code == 204
    await db_enabled(False)
    assert (await client.put(preference, headers=headers, json={"enabled": True})).status_code == 403
    await db_enabled(True)
    (await client.put(preference, headers=headers, json={"enabled": True})).raise_for_status()
    assert (await rows(client, headers, reveal))["token"] == personal_token
    with pytest.raises(AUTH_FAILURE):
        await server.workspace_whoami(context(scoped["token"]))
