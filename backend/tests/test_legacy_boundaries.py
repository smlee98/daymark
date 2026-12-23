"""Legacy administrative views are not a fallback for organization data."""

import datetime as dt
from uuid import UUID

import pytest
from fastapi import HTTPException

from tests.test_accounts import signup
from tests.test_space_records import org, personal, rows
from tests.test_workspaces import create, invite


@pytest.mark.parametrize("transition", ["join", "move"])
async def test_old_admin_views_and_cached_exports_close_after_transition(client, root_headers, transition):
    from app.db import SessionLocal
    from app.models.report import Report
    from app.models.user import User
    from app.services import reports

    headers, account = await signup(client)
    uid = UUID(account["id"])
    anchor = dt.date(2026, 2, 1)
    issue = await create(client, headers, "/api/issues", title="old content")
    await create(client, headers, "/api/issues", title="not transferred")
    async with SessionLocal() as db:
        report = Report(user_id=uid, period_type="monthly", period_start=anchor, period_end=dt.date(2026, 2, 28),
                        content_md="old content", docx=b"old document", model="offline")
        db.add(report)
        await db.commit()
        rid = report.id
    url = f"/api/admin/reports/{rid}"
    assert (await client.get(url + "/download.docx", headers=root_headers)).content == b"old document"
    if transition == "join":
        owner, _ = await signup(client)
        space = await org(client, owner)
        await invite(client, owner, space, headers, account)
        assert (await client.post(space + "/leave", headers=headers)).is_success
    else:
        space = await personal(client, headers)
        await create(client, headers, f"{space}/review/issue/{issue['id']}")
    for suffix in ("", "/download.docx"):
        assert (await client.get(url + suffix, headers=root_headers)).status_code == 404
    overview = await rows(client, root_headers, "/api/admin/reports/overview?month=2026-02")
    assert str(uid) not in overview["monthly"]["reports"]
    bulk = await client.get("/api/admin/reports/download-bulk?period_type=monthly&period_start=2026-02-01",
                            headers=root_headers)
    assert bulk.status_code == 404
    assert not (await rows(client, root_headers, f"/api/admin/users/{uid}/issues"))["items"]
    assert not (await rows(client, root_headers, f"/api/admin/users/{uid}/work"))["issues"]
    dashboard = await rows(client, root_headers, "/api/admin/dashboard")
    assert str(uid) not in {entry["user_id"] for entry in dashboard["rows"]}
    users = await rows(client, root_headers, "/api/admin/users")
    assert next(entry for entry in users if entry["id"] == str(uid))["open_issues"] == 0
    assert (await rows(client, headers, "/api/issues"))["items"]
    async with SessionLocal() as db:
        assert await reports.get_cached(db, uid, "monthly", anchor) is None
        assert (await db.get(Report, rid)).docx == b"old document"
        with pytest.raises(HTTPException) as error:
            await reports.generate(db, await db.get(User, uid), "monthly", anchor, "offline")
        assert error.value.status_code == 404


async def test_legacy_directory_and_direct_share_require_common_active_organization(client):
    owner, _ = await signup(client)
    peer, account = await signup(client)
    outsider, other = await signup(client)
    space = await org(client, owner)
    await org(client, outsider)
    await invite(client, owner, space, peer, account)
    path = "/api/users/search"
    assert [u["id"] for u in await rows(client, owner, path)] == [account["id"]]
    issue = await create(client, owner, "/api/issues", title="legacy only")
    async def share(user_id):
        return await client.post("/api/shares", headers=owner, json={
            "item_id": issue["id"], "recipient_id": user_id, "kind": "issue",
        })
    assert (await share(other["id"])).status_code == 400
    assert (await client.post(space + "/leave", headers=peer)).is_success
    assert not await rows(client, owner, path)
    assert (await share(account["id"])).status_code == 400


async def test_mcp_keeps_unmoved_records_only_and_refuses_workspace_selectors(client, monkeypatch):
    from types import SimpleNamespace
    from app.config import get_settings
    from app.mcp import server

    monkeypatch.setattr(get_settings(), "mcp_enabled", True)
    headers, _ = await signup(client)
    (await client.put("/api/me/mcp-preference", headers=headers, json={"enabled": True})).raise_for_status()
    token = (await rows(client, headers, "/api/me/token"))["token"]
    space = await personal(client, headers)
    original = await create(client, headers, "/api/issues", title="legacy")
    moved = await create(client, headers, "/api/issues", title="move")
    await create(client, headers, f"{space}/review/issue/{moved['id']}")
    await create(client, headers, space + "/records", kind="issue", title="new")
    req = SimpleNamespace(headers={"authorization": f"Bearer {token}"}, query_params={})
    ctx = SimpleNamespace(request_context=SimpleNamespace(request=req))
    assert [str(item["id"]) for item in await server.list_issues(ctx)] == [original["id"]]
    assert (await server.get_work_status(ctx))["issues_open"] == 1
    assert (await client.get(space + "/overview", headers=req.headers)).status_code == 401
    req.headers["x-workspace-id"] = space.rsplit("/", 1)[1]
    with pytest.raises(ValueError, match="공간"):
        await server.list_issues(ctx)
