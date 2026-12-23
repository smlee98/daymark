"""Regression coverage for the integration boundary; no real provider calls."""

import asyncio
import uuid
from types import SimpleNamespace
from unittest.mock import AsyncMock, Mock

import pytest
from httpx import ASGITransport, AsyncClient

from app.config import Settings, get_settings
from app.core.deps import get_current_user
from app.db import SessionLocal, get_db
from app.main import app
from app.mcp import server
from app.models.notification import Notification
from app.services import llm, notifications, report_scheduler, reports


async def test_initial_settings_requests_are_independent(client, root_headers, monkeypatch):
    settings = get_settings()
    monkeypatch.setattr(settings, "scm_enabled", True)
    monkeypatch.setattr(settings, "llm_enabled", True)
    monkeypatch.setattr(settings, "llm_base_url", "https://llm.example")
    monkeypatch.setattr(llm, "list_models", AsyncMock(side_effect=TimeoutError()))
    results = await asyncio.gather(*(
        client.get("/api/admin/" + path, headers=root_headers)
        for path in ("scm/settings", "scm/webhook", "settings", "llm/models")
    ))
    assert [r.status_code for r in results] == [200, 200, 200, 502]


async def test_core_work_with_no_integrations(client, monkeypatch):
    from tests.conftest import auth, login, random_pin, register, uniq

    for flag in ("scm_enabled", "llm_enabled", "mcp_enabled"):
        monkeypatch.setattr(get_settings(), flag, False)
    pin = random_pin()
    user = await register(client, uniq(), pin)
    headers = auth(await login(client, user["token"], pin))
    flags = (await client.get("/api/features", headers=headers)).json()
    assert not any(flags[name]["enabled"] for name in ("scm", "mcp", "llm"))
    item = await client.post("/api/summaries", json={"summary": "독립 실행 확인"}, headers=headers)
    item.raise_for_status()
    saved = await client.get("/api/summaries/" + item.json()["id"], headers=headers)
    assert saved.json()["summary"] == "독립 실행 확인"


@pytest.mark.parametrize("url", ["", "   ", None])
def test_public_api_url_is_optional(url):
    assert Settings(_env_file=None, public_api_url=url).public_api_url is None


@pytest.mark.parametrize("url", [
    "https://login:secret@example.test", "ftp://example.test", "https://example.test/?key=value",
    'https://example.test/invalid"value', "https://example.test/invalid`value",
])
def test_public_api_url_is_not_a_credential_container(url):
    with pytest.raises(ValueError, match="PUBLIC_API_URL"):
        Settings(_env_file=None, public_api_url=url)


@pytest.mark.parametrize("url", ["https://work.example/v1", "http://[::1]:14800/platform"])
def test_public_api_url_accepts_origins_and_deployment_prefixes(url):
    assert Settings(_env_file=None, public_api_url=url + "/").public_api_url == url


@pytest.mark.asyncio
async def test_pms_has_no_public_endpoints():
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as http:
        for method, path in [
            ("GET", "/api/admin/pms/settings"),
            ("GET", "/api/me/pms/credential"),
            ("POST", "/api/pms/webhook"),
        ]:
            assert (await http.request(method, path)).status_code == 404
        assert not any("/pms" in path for path in (await http.get("/openapi.json")).json()["paths"])


@pytest.mark.asyncio
async def test_features_requires_authentication():
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as http:
        assert (await http.get("/api/features")).status_code == 401


@pytest.fixture
def feature_dependencies(monkeypatch):
    user = SimpleNamespace(id=uuid.uuid4(), role="root", mcp_opted_in=False)
    row = SimpleNamespace(
        scm_type="gitlab", scm_base_url="https://git.example", scm_webhook_secret="not-for-client",
        mcp_enabled=False, default_model="example-model", report_prompt=None,
    )
    db = SimpleNamespace(
        get=AsyncMock(return_value=row),
        execute=AsyncMock(return_value=Mock(scalar_one_or_none=Mock(return_value=uuid.uuid4()))),
        flush=AsyncMock(),
        commit=AsyncMock(),
    )
    monkeypatch.setitem(app.dependency_overrides, get_current_user, lambda: user)
    monkeypatch.setitem(app.dependency_overrides, get_db, lambda: db)
    # Avoid environment-specific .env values (notably the local developer's URL).
    settings = get_settings()
    monkeypatch.setattr(settings, "scm_enabled", True)
    monkeypatch.setattr(settings, "llm_enabled", True)
    monkeypatch.setattr(settings, "mcp_enabled", True)
    monkeypatch.setattr(settings, "public_api_url", "https://work.example")
    monkeypatch.setattr(settings, "llm_base_url", "")
    return user, row, db, settings


@pytest.mark.asyncio
async def test_features_are_local_and_expose_only_status(feature_dependencies, monkeypatch):
    user, _, db, _ = feature_dependencies
    provider = AsyncMock(side_effect=AssertionError("unexpected provider call"))
    monkeypatch.setattr(llm, "list_models", provider)
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as http:
        res = await http.get("/api/features")
        assert res.status_code == 200
        assert res.json() == {
            "scm": dict(enabled=True, configured=True, connected=True, can_manage=True),
            "llm": dict(enabled=True, configured=False, connected=False, can_manage=True),
            "mcp": dict(enabled=False, configured=True, connected=False, can_manage=True, opted_in=False, usable=False),
            "public_api_url": "https://work.example",
        }
        assert (await http.get("/api/admin/llm/models")).status_code == 409
        user.role = "user"
        res = await http.get("/api/features")
        assert all(not res.json()[key]["can_manage"] for key in ("scm", "llm", "mcp"))
    provider.assert_not_awaited()
    db.commit.assert_not_awaited()
    db.flush.assert_not_awaited()


@pytest.mark.asyncio
async def test_configured_model_flag_and_explicit_clear_are_independent_of_provider(feature_dependencies, monkeypatch):
    _, row, _, settings = feature_dependencies
    monkeypatch.setattr(settings, "llm_base_url", "https://llm.example")
    monkeypatch.setattr(reports, "get_settings_row", AsyncMock(return_value=row))
    provider = AsyncMock(side_effect=AssertionError("unexpected provider call"))
    monkeypatch.setattr(llm, "list_models", provider)
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as http:
        assert (await http.get("/api/features")).json()["llm"]["connected"] is True
        res = await http.put("/api/admin/settings", json={"report_prompt": "Test prompt"})
        assert res.status_code == 200
        assert res.json()["default_model"] == "example-model"
        res = await http.put("/api/admin/settings", json={"default_model": None})
        assert res.status_code == 200
        assert res.json()["default_model"] is None
        assert res.json()["report_prompt"] == "Test prompt"
        assert (await http.get("/api/features")).json()["llm"]["connected"] is False
    provider.assert_not_awaited()


@pytest.mark.asyncio
async def test_disabled_integrations_reject_operations_before_side_effects(feature_dependencies, monkeypatch):
    _, _, db, settings = feature_dependencies
    for flag in ("scm_enabled", "llm_enabled", "mcp_enabled"):
        monkeypatch.setattr(settings, flag, False)
    monkeypatch.setattr(settings, "llm_base_url", "https://llm.example")
    provider = AsyncMock(side_effect=AssertionError("unexpected provider call"))
    monkeypatch.setattr(llm, "list_models", provider)
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as http:
        for method, path, body in [
            ("GET", "/api/me/scm/repos", None),
            ("POST", "/api/scm/webhook", {}),
            ("GET", "/api/admin/llm/models", None),
            ("POST", "/api/admin/reports/generate", {}),
            ("POST", "/api/admin/mcp/enabled", {"enabled": True}),
        ]:
            assert (await http.request(method, path, json=body)).status_code == 403, path
    provider.assert_not_awaited()
    db.commit.assert_not_awaited()
    db.execute.assert_not_awaited()

    with pytest.raises(ValueError, match="형상관리"):
        await server.scm_list_my_repos(None)

    scheduler_db = Mock(side_effect=AssertionError("unnecessary scheduler DB access"))
    monkeypatch.setattr(report_scheduler, "SessionLocal", scheduler_db)
    await report_scheduler.check_due()
    scheduler_db.assert_not_called()


@pytest.mark.asyncio
@pytest.mark.parametrize("legacy_type", ["pms_issue_assigned", "pms_mentioned"])
async def test_legacy_pms_notifications_are_preserved_but_not_listed_or_counted(client, root_headers, legacy_type):
    me = await client.get("/api/me", headers=root_headers)
    user_id = uuid.UUID(me.json()["id"])
    async with SessionLocal() as db:
        legacy = await notifications.create(db, user_id, legacy_type, "Retired provider")
        normal = await notifications.create(db, user_id, notifications.TYPE_MENTION, "GitLab notification")
        legacy_id, normal_id = legacy.id, normal.id
        await db.commit()

    path = "/api/me/notifications"
    res = await client.get(path, headers=root_headers)
    assert res.status_code == 200
    assert [item["id"] for item in res.json()["items"]] == [str(normal_id)]
    assert res.json()["unread"] == 1
    assert (await client.get(f"{path}?type={legacy_type}", headers=root_headers)).json()["items"] == []
    assert (await client.post(f"{path}/{legacy_id}/read", headers=root_headers)).json() == {"ok": False}
    assert (await client.post(f"{path}/read-all", headers=root_headers)).json() == {"updated": 1}
    assert (await client.get(f"{path}/unread_count", headers=root_headers)).json() == {"count": 0}

    async with SessionLocal() as db:
        assert (await db.get(Notification, legacy_id)).read is False
