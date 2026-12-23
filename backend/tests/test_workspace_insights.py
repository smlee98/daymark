"""Search, aggregates and inbox must use current workspace visibility."""

import pytest

from tests.test_accounts import signup
from tests.test_space_records import org
from tests.test_workspaces import create, invite


async def get_insight(client, actor, workspace, path, **params):
    response = await client.get(workspace + path, headers=actor, params=params)
    response.raise_for_status()
    assert "no-store" in response.headers.get("cache-control", "").lower()
    return response.json()


async def add_record(client, author, workspace, kind, title, **fields):
    return await create(client, author, workspace + "/records", kind=kind, title=title, **fields)


@pytest.mark.parametrize("path,params", [("/search", {"q": "Work"}), ("/overview", {}), ("/inbox", {})])
async def test_insights_require_current_membership_even_for_installation_admin(client, root_headers, path, params):
    owner, _ = await signup(client)
    former, account = await signup(client)
    workspace = await org(client, owner)
    await invite(client, owner, workspace, former, account)
    await get_insight(client, former, workspace, path, **params)
    assert (await client.delete(workspace + "/members/" + account["id"], headers=owner)).status_code == 204
    for actor in (root_headers, former):
        response = await client.get(workspace + path, params=params, headers=actor)
        assert response.status_code in (403, 404), response.text


async def test_search_matches_literal_visible_titles_and_bodies_and_current_members(client):
    owner, owner_info = await signup(client, name="Index Owner")
    reader, reader_info = await signup(client, name="Index Reader")
    _, outsider_info = await signup(client, name="Index Outsider")
    left, right = await org(client, owner), await org(client, owner)
    await invite(client, owner, left, reader, reader_info)
    await invite(client, owner, right, reader, reader_info)
    visible = await add_record(client, owner, left, "goal", "Budget 100%", visibility="organization")
    body_match = await add_record(client, owner, left, "issue", "Body match", body="note about 100%",
                                  visibility="organization")
    task = await create(client, reader, left + "/tasks", title="Plan 100%")
    await add_record(client, owner, left, "summary", "Private 100%")
    await add_record(client, owner, left, "goal", "Budget 1000", visibility="organization")
    other_space = await add_record(client, owner, right, "issue", "Other 100%", visibility="organization")

    result = await get_insight(client, reader, left, "/search", q="100%")
    assert {(item["id"], item["kind"], item["title"]) for item in result["items"]} == {
        (visible["id"], "goal", "Budget 100%"), (body_match["id"], "issue", "Body match"),
        (task["id"], "task", "Plan 100%"),
    }
    right_result = await get_insight(client, reader, right, "/search", q="100%")
    assert [item["id"] for item in right_result["items"]] == [other_space["id"]]
    directory = await get_insight(client, reader, left, "/search", q="index")
    users = {row["user_id"]: row for row in directory["members"]}
    assert (users[owner_info["id"]]["name"], users[owner_info["id"]]["role"]) == ("Index Owner", "owner")
    assert outsider_info["id"] not in users


@pytest.mark.parametrize("query", ["", "   ", "x" * 101])
async def test_search_rejects_blank_or_oversized_queries(client, query):
    owner, _ = await signup(client)
    workspace = await org(client, owner)
    response = await client.get(workspace + "/search", headers=owner, params={"q": query})
    assert response.status_code in (400, 422), response.text


async def test_overview_counts_only_visible_records_and_tasks(client):
    owner, _ = await signup(client)
    reader, account = await signup(client)
    left, other = await org(client, owner), await org(client, owner)
    await invite(client, owner, left, reader, account)
    await invite(client, owner, other, reader, account)
    await add_record(client, owner, left, "summary", "Published summary", visibility="organization")
    issue = await add_record(client, owner, left, "issue", "Resolved issue", visibility="organization")
    assert (await client.patch(left + f"/records/{issue['id']}?kind=issue",
                               headers=owner, json={"done": True})).is_success
    await add_record(client, owner, left, "goal", "Private goal")
    await add_record(client, owner, other, "goal", "Another space", visibility="organization")
    task = await create(client, reader, left + "/tasks", title="My task")
    assert (await client.patch(left + f"/tasks/{task['id']}", headers=reader, json={"done": True})).is_success

    report = await get_insight(client, reader, left, "/overview")
    assert {field: report[field] for field in ("total", "completed", "unread")} == {
        "total": 3, "completed": 2, "unread": 0,
    }
    assert report["by_kind"] == {
        "summary": {"total": 1, "completed": 0}, "issue": {"total": 1, "completed": 1},
        "goal": {"total": 0, "completed": 0}, "task": {"total": 1, "completed": 1},
    }


async def test_inbox_and_unread_counts_recheck_record_access_after_revocation(client):
    owner, _ = await signup(client)
    recipient, account = await signup(client)
    left, right = await org(client, owner), await org(client, owner)
    await invite(client, owner, left, recipient, account)
    await invite(client, owner, right, recipient, account)
    for workspace in (left, right):
        record = await add_record(client, owner, workspace, "issue", "Scoped notice",
                                  visibility="user", target_id=account["id"])
        [notice] = await get_insight(client, recipient, workspace, "/inbox")
        assert (notice["kind"], notice["record_id"], notice["record_title"], notice["read"]) == (
            "issue", record["id"], record["title"], False,
        )
        assert await get_insight(client, owner, workspace, "/inbox") == []
        if workspace == left:
            left_record, left_notice = record, notice
    mark = left + f"/records/{left_record['id']}/notifications/{left_notice['id']}/read?kind=issue"
    assert (await client.patch(mark, headers=owner)).status_code in (403, 404)
    assert (await client.patch(mark, headers=recipient)).status_code == 204
    [read] = await get_insight(client, recipient, left, "/inbox")
    assert read["read"] is True

    comment = left + f"/records/{left_record['id']}/comments?kind=issue"
    assert (await client.post(comment, headers=owner, json={"body": "New notice"})).status_code == 204
    assert (await get_insight(client, recipient, left, "/overview"))["unread"] == 1
    grant = left + f"/records/{left_record['id']}/recipients/{account['id']}?kind=issue"
    assert (await client.delete(grant, headers=owner)).status_code == 204
    assert await get_insight(client, recipient, left, "/inbox") == []
    assert (await get_insight(client, recipient, left, "/overview"))["unread"] == 0
    assert (await client.patch(mark, headers=recipient)).status_code in (403, 404)
    assert (await get_insight(client, recipient, right, "/overview"))["unread"] == 1
