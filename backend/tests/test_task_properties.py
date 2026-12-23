"""The task views share one authorized status and date range."""

from tests.test_accounts import signup
from tests.test_space_records import org, personal
from tests.test_workspace_insights import get_insight
from tests.test_workspaces import create, invite


async def test_task_status_round_trip_and_done_compatibility(client):
    actor, _ = await signup(client)
    space = await personal(client, actor)
    task = await create(client, actor, space + "/tasks", title="Task to track")
    assert (task["status"], task["done"], task["priority"], task["start_date"], task["due_date"]) == (
        "open", False, "normal", None, None,
    )
    url = space + "/tasks/" + task["id"]
    for body, status in (({"status": "in_progress"}, "in_progress"), ({"done": True}, "done"),
                         ({"done": False}, "open"), ({"status": "done"}, "done")):
        result = await client.patch(url, headers=actor, json=body)
        result.raise_for_status()
        [search_item] = (await get_insight(client, actor, space, "/search", q="Task to track"))["items"]
        assert result.json()["id"] == search_item["id"] == task["id"]
        assert result.json()["status"] == search_item["status"] == status
        assert result.json()["done"] is (status == "done")
        assert (await get_insight(client, actor, space, "/overview"))["completed"] == int(status == "done")
    assert (await client.patch(url, headers=actor, json={"done": True, "status": "open"})).status_code == 422


async def test_task_dates_validate_effective_range_and_reject_unauthorized_patch(client, root_headers):
    owner, _ = await signup(client)
    reader, reader_info = await signup(client)
    space, other = await org(client, owner), await org(client, owner)
    await invite(client, owner, space, reader, reader_info)
    path = space + "/tasks"
    for invalid in ({"due_date": "2026-12-10", "start_date": "2026-12-11"},
                    {"start_date": "2026-12-22T00:00:00"}, {"due_date": 0},
                    {"priority": "urgent"}, {"status": None}):
        assert (await client.post(path, headers=owner, json={"title": "Invalid", **invalid})).status_code == 422
    task = await create(client, owner, path, title="Dates", visibility="organization", priority="high",
                        start_date="2026-12-10", due_date="2026-12-11")
    assert (task["start_date"], task["due_date"], task["priority"]) == ("2026-12-10", "2026-12-11", "high")
    url = path + "/" + task["id"]
    for actor, target in ((reader, url), (root_headers, url), (owner, other + "/tasks/" + task["id"])):
        response = await client.patch(target, headers=actor, json={"start_date": None, "priority": "low"})
        assert response.status_code == 404
    for invalid in ({"due_date": "2026-12-09", "priority": "low"}, {"status": None}, {"priority": None},
                    {"done": None}, {"visibility": "private"}, {}):
        assert (await client.patch(url, headers=owner, json=invalid)).status_code == 422
    assert (await client.get(path, headers=owner)).json() == [task]
    updated = await client.patch(url, headers=owner, json={"due_date": None, "start_date": "2026-12-12"})
    updated.raise_for_status()
    [shared] = (await client.get(path, headers=reader)).json()
    assert not shared["mine"]
    assert (shared["start_date"], shared["due_date"], shared["priority"]) == ("2026-12-12", None, "high")
