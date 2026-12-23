"""Project grouping and work links never stand in for authorization."""

from datetime import datetime

from app.core.timezone import kst_today, to_kst
from tests.test_accounts import signup
from tests.test_space_records import org, personal, rows
from tests.test_workspaces import create, invite


def by_id(items):
    return {item["id"]: item for item in items}


async def patch(client, actor, path, **body):
    result = await client.patch(path, headers=actor, json=body)
    result.raise_for_status()
    return result.json()


async def test_project_metadata_and_personal_classification(client):
    owner, _ = await signup(client)
    other, _ = await signup(client)
    path = await personal(client, owner)
    projects = path + "/projects"
    project = await create(client, owner, projects, name="개인 프로젝트",
                           status="planned", start_date="2026-12-20", due_date="2026-12-31")
    assert project["status"] == "planned"
    project_path = projects + "/" + project["id"]
    assert (await client.patch(project_path, headers=other, json={"status": "active"})).status_code in (403, 404)
    assert (await client.patch(project_path, headers=owner,
                               json={"due_date": "2026-12-01"})).status_code == 422
    updated = await patch(client, owner, project_path, description="프로젝트 메모", status="completed")
    assert updated["description"] == "프로젝트 메모" and updated["status"] == "completed"
    tasks = path + "/tasks"
    task = await create(client, owner, tasks, title="개인 할 일", collection_id=project["id"])
    assert task["collection_id"] == project["id"] and task["visibility"] == "private"
    assert (await patch(client, owner, tasks + "/" + task["id"], collection_id=None))["collection_id"] is None
    elsewhere = await create(client, other, (await personal(client, other)) + "/projects", name="다른 개인 공간")
    assert (await client.post(tasks, headers=owner, json={
        "title": "다른 공간 지정 시도", "collection_id": elsewhere["id"],
    })).status_code == 404


async def test_classification_never_grants_access_and_does_not_leak_project(client):
    owner, _ = await signup(client)
    inner, inner_info = await signup(client)
    outer, outer_info = await signup(client)
    path = await org(client, owner)
    await invite(client, owner, path, inner, inner_info)
    await invite(client, owner, path, outer, outer_info)
    project = await create(client, owner, path + "/projects", name="숨은 분류")
    project_id = project["id"]
    endpoint = path + "/projects/" + project_id
    assert (await client.put(endpoint + "/members/" + inner_info["id"], headers=owner)).status_code == 204
    records = path + "/records"
    only_me = await create(client, owner, records, kind="issue", title="나만 볼 문제", collection_id=project_id)
    public = await create(client, owner, records, kind="issue", title="조직 문제",
                          visibility="organization", collection_id=project_id)
    assert only_me["id"] not in by_id(await rows(client, inner, records))
    assert by_id(await rows(client, inner, records))[public["id"]]["collection_id"] == project_id
    assert by_id(await rows(client, outer, records))[public["id"]]["collection_id"] is None
    assert (await client.patch(records + "/" + public["id"] + "?kind=issue",
                               headers=inner, json={"collection_id": None})).status_code == 404


async def test_work_links_and_completion_time(client):
    owner, _ = await signup(client)
    other, info = await signup(client)
    path = await org(client, owner)
    await invite(client, owner, path, other, info)
    tasks, records = path + "/tasks", path + "/records"
    issue = await create(client, owner, records, kind="issue", title="나만 보는 오류")
    task = await create(client, owner, tasks, title="공유 할 일", visibility="organization",
                        related=[{"kind": "issue", "id": issue["id"]}])
    assert datetime.fromisoformat(task["activity_at"]).tzinfo is not None
    assert datetime.fromisoformat(issue["activity_at"]).tzinfo is not None
    assert task["links"] == [{"kind": "issue", "id": issue["id"], "title": issue["title"]}]
    assert not by_id(await rows(client, other, tasks))[task["id"]].get("links")
    assert by_id(await rows(client, owner, records))[issue["id"]]["links"][0]["id"] == task["id"]
    assert (await client.post(tasks, headers=other, json={
        "title": "읽을 수 없는 오류 연결", "related": [{"kind": "issue", "id": issue["id"]}],
    })).status_code == 404
    assert (await client.post(tasks, headers=owner, json={
        "title": "지원하지 않는 링크", "related": [{"kind": "task", "id": task["id"]}],
    })).status_code == 422
    task_url = tasks + "/" + task["id"]
    done = await patch(client, owner, task_url, done=True)
    assert to_kst(datetime.fromisoformat(done["completed_at"])).date() == kst_today()
    assert done["activity_at"] == task["activity_at"]
    fixed = await patch(client, owner, records + "/" + issue["id"] + "?kind=issue", done=True)
    assert to_kst(datetime.fromisoformat(fixed["completed_at"])).date() == kst_today()
    journal = await create(client, owner, records, kind="summary", title="오늘 업무",
                           related=[{"kind": "task", "id": task["id"]}, {"kind": "issue", "id": issue["id"]}])
    assert {ref["id"] for ref in journal["links"]} == {task["id"], issue["id"]}
    updated = await patch(client, owner, records + "/" + journal["id"] + "?kind=summary",
                          related=[{"kind": "task", "id": task["id"]}])
    assert len(updated["links"]) == 2
    assert not by_id(await rows(client, other, tasks))[task["id"]].get("links")
    assert (await patch(client, owner, task_url, done=False))["completed_at"] is None


async def test_archive_is_personal_and_includes_valid_hidden_share(client):
    author, _ = await signup(client)
    recipient, recipient_data = await signup(client)
    stranger, _ = await signup(client)

    async def has_archive(actor):
        [space] = [s for s in await rows(client, actor, "/api/workspaces") if s["kind"] == "personal"]
        return space["has_archive"]

    assert not await has_archive(author)
    assert not await has_archive(recipient)
    old = await create(client, author, "/api/issues", title="보관함 원본")
    assert await has_archive(author)
    grant = await create(client, author, "/api/shares", kind="issue", item_id=old["id"],
                         recipient_id=recipient_data["id"])
    assert await has_archive(recipient)
    assert not await has_archive(stranger)
    share_path = "/api/shares/" + grant[0]["share_id"]
    await patch(client, recipient, share_path + "/hidden", hidden=True)
    assert await has_archive(recipient)
    assert (await client.delete(share_path, headers=author)).is_success
    assert not await has_archive(recipient)
    assert (await client.delete("/api/issues/" + old["id"], headers=author)).is_success
    assert not await has_archive(author)
