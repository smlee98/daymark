"""Basic workspace report snapshots must not extend source permissions."""

from io import BytesIO
from uuid import UUID
from zipfile import ZipFile

import pytest

from tests.test_accounts import signup
from tests.test_space_records import org, personal, rows
from tests.test_workspace_tokens import issue, setup_mcp  # noqa: F401
from tests.test_workspaces import create, invite


async def generate(client, headers, workspace):
    response = await client.post(workspace + "/reports", headers=headers, json={})
    assert response.status_code == 201, response.text
    assert "no-store" in response.headers["cache-control"]
    return response.json()


def download_path(workspace, report):
    return f"{workspace}/reports/{report['id']}/download"


def document(response):
    assert response.status_code == 200, response.text
    assert response.headers["content-type"].startswith(
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    )
    assert "attachment" in response.headers["content-disposition"]
    assert "no-store" in response.headers["cache-control"]
    with ZipFile(BytesIO(response.content)) as package:
        return package.read("word/document.xml").decode()


async def test_basic_report_contains_only_visible_titles_and_original_snapshot(client, monkeypatch):
    from app.config import get_settings

    monkeypatch.setattr(get_settings(), "llm_enabled", False)
    author, _ = await signup(client)
    reader, profile = await signup(client)
    space = await org(client, author)
    await invite(client, author, space, reader, profile)
    another = await personal(client, reader)
    await create(client, reader, another + "/tasks", title="OtherSpaceMarker")
    await create(client, author, space + "/records", kind="goal", title="AuthorOnlyMarker")
    task = await create(client, reader, space + "/tasks", title="CompletedTaskMarker")
    assert (await client.patch(f"{space}/tasks/{task['id']}", headers=reader, json={"done": True})).is_success
    await create(client, author, space + "/records", kind="issue", title="SharedIssueMarker",
                 body="PrivateBodyMarker", visibility="user", target_id=profile["id"])

    report = await generate(client, reader, space)
    assert report["total"] == 2 and report["completed"] == 1
    assert report["by_kind"] == {
        "task": {"total": 1, "completed": 1}, "issue": {"total": 1, "completed": 0},
        "goal": {"total": 0, "completed": 0}, "summary": {"total": 0, "completed": 0},
    }
    assert await rows(client, reader, space + "/reports") == [
        {"id": report["id"], "created_at": report["created_at"]},
    ]
    await create(client, reader, space + "/tasks", title="NewTaskMarker")
    xml = document(await client.get(download_path(space, report), headers=reader))
    assert "CompletedTaskMarker" in xml and "SharedIssueMarker" in xml
    for marker in ("AuthorOnlyMarker", "OtherSpaceMarker", "PrivateBodyMarker", "NewTaskMarker"):
        assert marker not in xml
    personal_report = await generate(client, reader, another)
    personal_xml = document(await client.get(download_path(another, personal_report), headers=reader))
    assert "OtherSpaceMarker" in personal_xml
    assert "CompletedTaskMarker" not in personal_xml


async def test_report_is_visible_only_to_its_issuer_in_its_original_space(client, root_headers):
    owner, _ = await signup(client)
    issuer, account = await signup(client)
    other, _ = await signup(client)
    space = await org(client, owner)
    elsewhere = await org(client, issuer)
    await invite(client, owner, space, issuer, account)
    await create(client, owner, space + "/records", kind="issue", title="조직 업무", visibility="organization")
    report = await generate(client, issuer, space)
    assert await rows(client, owner, space + "/reports") == []
    for actor in (owner, other, root_headers):
        assert (await client.get(download_path(space, report), headers=actor)).status_code in (403, 404)
    assert (await client.get(download_path(elsewhere, report), headers=issuer)).status_code in (403, 404)
    assert (await client.get(download_path(space, report))).status_code == 401
    assert (await client.post(elsewhere + "/reports", headers=issuer, json={})).status_code == 409


@pytest.mark.parametrize("change", ["hidden", "revoked", "completed"])
async def test_download_stops_when_original_source_changes(client, change):
    owner, _ = await signup(client)
    member, account = await signup(client)
    space = await org(client, owner)
    await invite(client, owner, space, member, account)
    record = await create(client, owner, space + "/records", kind="issue", title="ChangingRecordMarker",
                          visibility="user", target_id=account["id"])
    await create(client, member, space + "/tasks", title="UnchangedTaskMarker")
    report = await generate(client, member, space)
    path = f"{space}/records/{record['id']}"
    if change == "hidden":
        response = await client.patch(path + "/hidden?kind=issue", headers=member, json={"hidden": True})
    elif change == "revoked":
        response = await client.delete(f"{path}/recipients/{account['id']}?kind=issue", headers=owner)
    else:
        response = await client.patch(path + "?kind=issue", headers=owner, json={"done": True})
    assert response.is_success
    assert (await client.get(download_path(space, report), headers=member)).status_code == 409
    fresh = await generate(client, member, space)
    xml = document(await client.get(download_path(space, fresh), headers=member))
    assert "UnchangedTaskMarker" in xml
    assert ("ChangingRecordMarker" in xml) == (change == "completed")
    assert fresh["completed"] == int(change == "completed")


async def test_revocation_during_render_prevents_response_and_success_event(client, monkeypatch):
    from app.api import workspace_reports

    owner, _ = await signup(client)
    member, account = await signup(client)
    space = await org(client, owner)
    await invite(client, owner, space, member, account)
    record = await create(client, owner, space + "/records", kind="issue", title="RevokedDuringExport",
                          visibility="user", target_id=account["id"])
    report = await generate(client, member, space)
    render = workspace_reports.run_in_threadpool

    async def revoke_before_returning(*args):
        content = await render(*args)
        path = f"{space}/records/{record['id']}/recipients/{account['id']}?kind=issue"
        assert (await client.delete(path, headers=owner)).status_code == 204
        return content

    monkeypatch.setattr(workspace_reports, "run_in_threadpool", revoke_before_returning)
    response = await client.get(download_path(space, report), headers=member)
    assert response.status_code == 409 and "RevokedDuringExport" not in response.text
    assert not any(e["action"] == "report_downloaded" for e in await rows(client, owner, space + "/audit"))


async def test_untitled_summary_does_not_export_its_body_and_limits_fail_closed(client, monkeypatch):
    from sqlalchemy import update

    from app.api import workspace_reports
    from app.db import SessionLocal
    from app.models.work import WorkSummary

    member, _ = await signup(client)
    space = await personal(client, member)
    record = await create(client, member, space + "/records", kind="summary", title="Before", body="NotATitle")
    async with SessionLocal() as db:
        await db.execute(update(WorkSummary).where(WorkSummary.id == UUID(record["id"])).values(
            title=None).execution_options(workspace_records=True))
        await db.commit()
    report = await generate(client, member, space)
    xml = document(await client.get(download_path(space, report), headers=member))
    assert "제목 없음" in xml and "NotATitle" not in xml
    monkeypatch.setattr(workspace_reports, "MAX_ITEMS", 1)
    await create(client, member, space + "/tasks", title="TooMany")
    assert (await client.post(space + "/reports", headers=member, json={})).status_code == 413
    assert (await client.post(space + "/reports", headers=member, json={"user_id": "someone"})).status_code == 422


async def test_report_does_not_survive_leave_and_rejoin_even_with_same_visible_sources(client):
    owner, _ = await signup(client)
    member, account = await signup(client)
    space = await org(client, owner)
    await invite(client, owner, space, member, account)
    await create(client, owner, space + "/tasks", title="StillPublicMarker", visibility="organization")
    report = await generate(client, member, space)
    assert (await client.post(space + "/leave", headers=member)).is_success
    assert (await client.get(download_path(space, report), headers=member)).status_code in (403, 404)
    await invite(client, owner, space, member, account)
    assert {task["title"] for task in await rows(client, member, space + "/tasks")} == {"StillPublicMarker"}
    assert (await client.get(download_path(space, report), headers=member)).status_code in (403, 404, 409)
    fresh = await generate(client, member, space)
    assert "StillPublicMarker" in document(await client.get(download_path(space, fresh), headers=member))


async def test_report_and_token_audit_stays_in_its_organization_without_payloads(client, root_headers, setup_mcp):
    owner, _ = await signup(client)
    member, account = await signup(client)
    space = await org(client, owner)
    unrelated = await org(client, owner)
    await invite(client, owner, space, member, account)
    await create(client, member, space + "/tasks", title="PrivateTitleMarker")
    report = await generate(client, member, space)
    document(await client.get(download_path(space, report), headers=member))
    token = await issue(client, member, space)
    assert (await client.delete(f"{space}/mcp-tokens/{token['id']}", headers=member)).is_success
    actions = {"report_created", "report_downloaded", "mcp_token_issued", "mcp_token_revoked"}
    audit = await client.get(space + "/audit", headers=owner)
    assert audit.status_code == 200
    assert actions <= {event["action"] for event in audit.json()}
    assert "PrivateTitleMarker" not in audit.text and token["token"] not in audit.text
    assert not actions.intersection(event["action"] for event in await rows(client, owner, unrelated + "/audit"))
    assert (await client.get(space + "/audit", headers=member)).status_code in (403, 404)
    assert (await client.get(space + "/audit", headers=root_headers)).status_code in (403, 404)
    installation = await rows(client, root_headers, "/api/admin/audit")
    assert not actions.intersection(event["action"] for event in installation["items"])


async def test_report_history_lists_only_the_latest_twenty_metadata_entries(client):
    issuer, _ = await signup(client)
    space = await personal(client, issuer)
    await create(client, issuer, space + "/tasks", title="Tiny snapshot")
    requested = [await generate(client, issuer, space) for _ in range(21)]
    expected = [{key: report[key] for key in ("id", "created_at")} for report in reversed(requested[1:])]
    assert await rows(client, issuer, space + "/reports") == expected


async def test_guest_cannot_create_list_or_download_existing_report(client):
    from sqlalchemy import update

    from app.db import SessionLocal
    from app.models.workspace import Membership

    owner, _ = await signup(client)
    member, account = await signup(client)
    space = await org(client, owner)
    await invite(client, owner, space, member, account)
    await create(client, member, space + "/tasks", title="Member-only report")
    report = await generate(client, member, space)
    # Seed a guest role to test existing installations; REST does not change members to guest.
    async with SessionLocal() as db:
        await db.execute(update(Membership).where(
            Membership.user_id == UUID(account["id"]),
            Membership.workspace_id == UUID(space.rsplit("/", 1)[-1]),
        ).values(role="guest"))
        await db.commit()
    assert (await client.get(space + "/reports", headers=member)).status_code in (403, 404)
    assert (await client.post(space + "/reports", headers=member, json={})).status_code in (403, 404)
    assert (await client.get(download_path(space, report), headers=member)).status_code in (403, 404)
