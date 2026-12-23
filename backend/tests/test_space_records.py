"""Space-native records and explicitly authorized private legacy transfers."""

import asyncio

import pytest
from sqlalchemy import text

from tests.test_accounts import signup
from tests.test_workspaces import BASE, create, invite

KINDS = [
    ("summary", "summaries", "summary", "recorded"),
    ("issue", "issues", "description", "open"),
    ("goal", "goals", "description", "active"),
]


async def rows(client, headers, path):
    response = await client.get(path, headers=headers)
    response.raise_for_status()
    return response.json()


async def personal(client, headers):
    [space] = [space for space in await rows(client, headers, BASE) if space["kind"] == "personal"]
    return BASE + "/" + space["id"]


async def org(client, headers):
    space = await create(client, headers, BASE, name="통합 기록 시험 조직")
    return BASE + "/" + space["id"]


@pytest.mark.parametrize("kind,resource,_,initial", KINDS)
async def test_space_record_creation_does_not_create_a_legacy_listing(client, kind, resource, _, initial):
    user, _info = await signup(client)
    path = await personal(client, user)
    date = {"date": "2026-03-02"} if kind in {"summary", "goal"} else {}
    record = await create(
        client, user, path + "/records", kind=kind, title="공간 전용 제목", body="공간 전용 내용",
        visibility="private", target_id=None, **date,
    )
    assert record["kind"] == kind
    assert record["title"] == "공간 전용 제목"
    assert record["body"] == "공간 전용 내용"
    assert record["status"] == initial
    assert record["visibility"] == "private"
    assert record["mine"] is True
    assert record["legacy"] is False
    if date:
        assert record["date"] == date["date"]
    assert await rows(client, user, path + "/records") == [record]
    assert (await rows(client, user, "/api/" + resource))["items"] == []
    assert await rows(client, user, path + "/review") == []


@pytest.mark.parametrize("kind,initial,completed", [("issue", "open", "resolved"), ("goal", "active", "achieved")])
async def test_only_record_author_can_complete_and_reopen(client, kind, initial, completed):
    owner, _ = await signup(client)
    author, info = await signup(client)
    path = await org(client, owner)
    await invite(client, owner, path, author, info)
    record = await create(client, author, path + "/records", kind=kind, title="협업 기록", visibility="organization")
    [visible] = await rows(client, owner, path + "/records")
    assert visible["mine"] is False
    url = path + "/records/" + record["id"]
    assert (await client.patch(url, headers=owner, json={"done": True})).status_code in (403, 404)
    assert (await rows(client, owner, path + "/records"))[0]["status"] == initial
    for done, expected in [(True, completed), (False, initial)]:
        response = await client.patch(url, headers=author, json={"done": done})
        response.raise_for_status()
        assert response.json()["status"] == expected
        assert (await rows(client, owner, path + "/records"))[0]["status"] == expected


async def test_record_visibility_rechecks_current_groups_and_tenant(client, root_headers):
    owner, _ = await signup(client)
    member, info = await signup(client)
    other, other_info = await signup(client)
    left, right = await org(client, owner), await org(client, owner)
    for headers, account in [(member, info), (other, other_info)]:
        await invite(client, owner, left, headers, account)
    targets = {"private": None, "organization": None, "user": info["id"]}
    for scope, plural, account in [("team", "teams", info), ("project", "projects", other_info)]:
        group = await create(client, owner, left + "/" + plural, name=scope)
        targets[scope] = group["id"]
        path = f"{left}/{plural}/{group['id']}/members/{account['id']}"
        assert (await client.put(path, headers=owner)).is_success
    for scope, target in targets.items():
        await create(client, owner, left + "/records", kind="issue", title=scope, visibility=scope, target_id=target)

    async def titles(headers):
        return {record["title"] for record in await rows(client, headers, left + "/records")}

    assert await titles(member) == {"organization", "user", "team"}
    assert await titles(other) == {"organization", "project"}
    assert (await client.get(left + "/records", headers=root_headers)).status_code in (403, 404)
    invalid = await client.post(right + "/records", headers=owner, json={
        "kind": "issue", "title": "다른 조직 팀", "visibility": "team", "target_id": targets["team"],
    })
    assert invalid.status_code in (400, 403, 404, 422)
    assert await rows(client, owner, right + "/records") == []
    team_member = f"{left}/teams/{targets['team']}/members/{info['id']}"
    assert (await client.delete(team_member, headers=owner)).is_success
    assert await titles(member) == {"organization", "user"}
    assert (await client.delete(left + "/members/" + info["id"], headers=owner)).is_success
    assert (await client.get(left + "/records", headers=member)).status_code in (403, 404)


@pytest.mark.parametrize("kind,resource,body_field,initial", KINDS)
async def test_private_transfer_keeps_original_and_removes_legacy_read_access(
    client, root_headers, kind, resource, body_field, initial,
):
    from app.db import SessionLocal

    user, info = await signup(client)
    path = await personal(client, user)
    source = await create(client, user, "/api/" + resource, title="보존할 제목", **{body_field: "보존할 내용"})
    [item] = await rows(client, user, path + "/review")
    assert (item["kind"], item["id"], item["title"], item["blocked"]) == (
        kind, source["id"], source["title"], False,
    )
    legacy = f"/api/{resource}/{source['id']}"
    transfer = f"{path}/review/{kind}/{source['id']}"
    assert (await client.get(path + "/review", headers=root_headers)).status_code in (403, 404)
    assert (await client.post(transfer, headers=root_headers, json={})).status_code in (403, 404)
    organization = await org(client, user)
    assert (await client.get(organization + "/review", headers=user)).status_code in (403, 404)
    assert (await client.post(organization + f"/review/{kind}/{source['id']}", headers=user, json={})).status_code in (403, 404)

    table = "work_summaries" if kind == "summary" else resource
    async def snapshot():
        async with SessionLocal() as db:
            return await db.scalar(
                text(f"SELECT to_jsonb(src) - 'work_item_id' FROM {table} src WHERE id = CAST(:id AS uuid)"),
                {"id": source["id"]},
            )
    original = await snapshot()
    assert original["id"] == source["id"]
    record = await create(client, user, transfer)
    assert record["kind"] == kind
    assert record["title"] == "보존할 제목"
    assert record["body"] == "보존할 내용"
    assert record["status"] == initial
    assert (record["visibility"], record["mine"], record["legacy"]) == ("private", True, True)
    assert await snapshot() == {**original, "scope_version": original["scope_version"] + 1}
    assert await rows(client, user, path + "/records") == [record]
    assert await rows(client, user, organization + "/records") == []
    assert await rows(client, user, path + "/review") == []
    assert (await rows(client, user, "/api/" + resource))["items"] == []
    assert (await rows(client, root_headers, f"/api/admin/users/{info['id']}/{resource}"))["items"] == []
    assert (await client.get(legacy, headers=user)).status_code == 404
    assert (await client.put(legacy, headers=user, json={"title": "이전 경로 수정"})).status_code == 404
    assert (await client.delete(legacy, headers=user)).status_code == 404
    repeat = await client.post(transfer, headers=user, json={})
    assert repeat.status_code in (200, 404, 409)
    assert await rows(client, user, path + "/records") == [record]


async def link(client, user, a_kind, a, b_kind, b):
    linked = await create(client, user, "/api/links", a_kind=a_kind, a_id=a["id"], b_kind=b_kind, b_id=b["id"])
    return next(item["link_id"] for item in linked if (item["kind"], item["id"]) == (b_kind, b["id"]))


def record_keys(items):
    return {(item["kind"], item["id"], item["title"]) for item in items}


async def test_shared_legacy_item_blocks_its_whole_connected_component(client):
    user, _ = await signup(client)
    recipient, info = await signup(client)
    path = await personal(client, user)
    summary = await create(client, user, "/api/summaries", title="공유 업무", summary="남아 있는 내용")
    issue = await create(client, user, "/api/issues", title="연결 이슈")
    goal = await create(client, user, "/api/goals", title="연결 목표")
    await create(client, user, "/api/shares", kind="summary", item_id=summary["id"], recipient_id=info["id"])
    await link(client, user, "summary", summary, "issue", issue)
    await link(client, user, "issue", issue, "goal", goal)
    review = await rows(client, user, path + "/review")
    assert {(item["kind"], item["id"], item["blocked"]) for item in review} == {
        ("summary", summary["id"], True), ("issue", issue["id"], True), ("goal", goal["id"], True),
    }
    assert all(not item.get("bundle") for item in review)
    for kind, source in [("summary", summary), ("issue", issue), ("goal", goal)]:
        response = await client.post(f"{path}/review/{kind}/{source['id']}", headers=user, json={})
        assert response.status_code == 409
    assert await rows(client, user, path + "/records") == []
    received = await rows(client, recipient, "/api/shares/received?kind=summary")
    assert [row["id"] for row in received] == [summary["id"]]
    assert (await client.get(f"/api/issues/{issue['id']}", headers=user)).is_success


async def test_private_linked_records_move_as_one_and_keep_direct_links(client, root_headers):
    from uuid import UUID

    from app.db import SessionLocal

    user, _ = await signup(client)
    path, organization = await personal(client, user), await org(client, user)
    summary = await create(client, user, "/api/summaries", title="정리", summary="업무 본문")
    issue = await create(client, user, "/api/issues", title="이슈")
    goal = await create(client, user, "/api/goals", title="목표")
    expected = {
        (kind, record["id"], record["title"])
        for kind, record in [("summary", summary), ("issue", issue), ("goal", goal)]
    }
    first = await link(client, user, "summary", summary, "issue", issue)
    second = await link(client, user, "issue", issue, "goal", goal)

    async def link_history(table):
        async with SessionLocal() as db:
            result = await db.execute(
                text(f"SELECT id, created_at FROM {table} WHERE id IN (:first, :second)"),
                {"first": UUID(first), "second": UUID(second)},
            )
            return dict(result.all())

    history = await link_history("work_links")
    assert len(history) == 2
    review = await rows(client, user, path + "/review")
    assert record_keys(review) == expected
    assert all(not item["blocked"] and record_keys(item["bundle"]) == expected for item in review)
    bundle = next(item["bundle"] for item in review if item["id"] == summary["id"])
    assert all(sorted(item["link_ids"]) == sorted([first, second]) for item in review)
    endpoint = f"{path}/review/summary/{summary['id']}"
    assert (await client.post(endpoint, headers=user, json={})).status_code == 409
    assert (await client.post(endpoint, headers=root_headers, json={"bundle": bundle})).status_code in (403, 404)
    assert await rows(client, user, path + "/records") == []

    # Two confirmations starting from different vertices must not duplicate or partially move a group.
    other_endpoint = f"{path}/review/goal/{goal['id']}"
    responses = await asyncio.gather(*(
        client.post(url, headers=user, json={"bundle": bundle, "link_ids": [second, first]}) for url in [endpoint, other_endpoint]
    ))
    assert sum(response.is_success for response in responses) == 1
    assert all(response.is_success or response.status_code in (404, 409) for response in responses)
    records = await rows(client, user, path + "/records")
    assert record_keys(records) == expected
    assert all(record["legacy"] and record["visibility"] == "private" for record in records)
    linked = {record["id"]: {neighbor["id"] for neighbor in record["links"]} for record in records}
    assert linked == {
        summary["id"]: {issue["id"]},
        issue["id"]: {summary["id"], goal["id"]},
        goal["id"]: {issue["id"]},
    }
    assert {key for record in records for key in record_keys(record["links"])} == expected
    assert await rows(client, user, path + "/review") == []
    assert await rows(client, user, organization + "/records") == []
    assert (await client.get(path + "/records", headers=root_headers)).status_code in (403, 404)
    assert await link_history("workspace_links") == history
    assert await link_history("work_links") == {}
    assert await rows(client, user, f"/api/links?kind=issue&id={issue['id']}") == []


async def test_stale_linked_review_does_not_move_any_records(client):
    user, _ = await signup(client)
    path = await personal(client, user)
    first = await create(client, user, "/api/issues", title="첫 이슈")
    second = await create(client, user, "/api/goals", title="두 번째 목표")
    third = await create(client, user, "/api/issues", title="세 번째 이슈")
    await link(client, user, "issue", first, "goal", second)
    review = await rows(client, user, path + "/review")
    previous = next(item for item in review if item["id"] == first["id"])
    await link(client, user, "goal", second, "issue", third)

    url = f"{path}/review/issue/{first['id']}"
    assert (await client.post(url, headers=user, json={
        "bundle": previous["bundle"], "link_ids": previous["link_ids"],
    })).status_code == 409
    assert await rows(client, user, path + "/records") == []
    assert (await client.get(f"/api/issues/{first['id']}", headers=user)).is_success
    assert (await client.get(f"/api/goals/{second['id']}", headers=user)).is_success
    review = await rows(client, user, path + "/review")
    current = next(item for item in review if item["id"] == first["id"])
    assert len(current["bundle"]) == 3
    record = await create(client, user, url, bundle=current["bundle"], link_ids=current["link_ids"])
    assert record["id"] == first["id"]
    assert record_keys(await rows(client, user, path + "/records")) == record_keys(current["bundle"])


async def test_personal_review_explains_former_participant_without_disclosing_history(client):
    owner, _ = await signup(client)
    recipient, account = await signup(client)
    path = await personal(client, owner)
    issue = await create(client, owner, "/api/issues", title="이전 검토 대상")
    [share] = await create(client, owner, "/api/shares", kind="issue", item_id=issue["id"],
                           recipient_id=account["id"])
    await create(client, recipient, "/api/comments", kind="issue", item_id=issue["id"], body="이전 참여자 의견")
    assert (await client.delete("/api/shares/" + share["share_id"], headers=owner)).is_success
    [held] = await rows(client, owner, path + "/review")
    assert held["blocked"] and "이력" in held["reason"]
    assert account["id"] not in str(held) and "이전 참여자 의견" not in str(held)
    response = await client.post(path + "/review/issue/" + issue["id"], headers=owner, json={})
    assert response.status_code == 409
    assert await rows(client, owner, path + "/records") == []
    assert (await client.get("/api/issues/" + issue["id"], headers=owner)).is_success


async def test_recreated_personal_edge_invalidates_approval(client):
    user, _ = await signup(client)
    path = await personal(client, user)
    issue = await create(client, user, "/api/issues", title="같은 제목")
    goal = await create(client, user, "/api/goals", title="같은 제목")
    old = await link(client, user, "issue", issue, "goal", goal)
    review = await rows(client, user, path + "/review")
    bundle = review[0]["bundle"]
    url = f"{path}/review/issue/{issue['id']}"
    assert (await client.delete("/api/links/" + old, headers=user)).is_success
    new = await link(client, user, "issue", issue, "goal", goal)
    assert old != new
    for approval in ({"link_ids": [old]}, {}, {"link_ids": [new, new]}):
        response = await client.post(url, headers=user, json={"bundle": bundle, **approval})
        assert response.status_code == 409
    assert await rows(client, user, path + "/records") == []
    current = await rows(client, user, path + "/review")
    assert all(item["link_ids"] == [new] for item in current)
    await create(client, user, url, bundle=bundle, link_ids=[new])
    assert len(await rows(client, user, path + "/records")) == 2


@pytest.mark.parametrize("target", ["repo", "issue", "milestone"])
async def test_personal_git_hold_preserves_original_group_and_excludes_metadata(client, target):
    from uuid import UUID
    from app.db import SessionLocal
    from app.models.scm import ScmItemLink, ScmRepo, ScmRepoLink

    user, account = await signup(client)
    path = await personal(client, user)
    issue = await create(client, user, "/api/issues", title="이전 검토")
    goal = await create(client, user, "/api/goals", title="연결된 목표")
    edge = await link(client, user, "issue", issue, "goal", goal)
    previous = await rows(client, user, path + "/review")
    uid = UUID(account["id"])
    fields = dict(user_id=uid, kind="goal", item_id=UUID(goal["id"]))
    async with SessionLocal() as db:
        repo = ScmRepo(user_id=uid, project_id="private-project", path="sensitive/path")
        db.add(repo)
        await db.flush()
        ref = (ScmRepoLink(**fields, repo_id=repo.id) if target == "repo" else
               ScmItemLink(**fields, project_id=repo.project_id, target_type=target,
                           target_iid=7, title="sensitive title", web_url="https://sensitive.test"))
        db.add(ref)
        await db.flush()
        ref_id = ref.id
        await db.commit()
    url = f"{path}/review/issue/{issue['id']}"
    response = await client.post(url, headers=user, json={"bundle": previous[0]["bundle"], "link_ids": [edge]})
    assert response.status_code == 409
    held = await rows(client, user, path + "/review")
    assert len(held) == 2 and all(item["blocked"] and "Git" in item["reason"] for item in held)
    assert all("bundle" not in item and "link_ids" not in item for item in held)
    assert "sensitive" not in str(held) and "private-project" not in str(held)
    assert await rows(client, user, path + "/records") == []
    assert (await rows(client, user, f"/api/links?kind=issue&id={issue['id']}"))[0]["link_id"] == edge
    async with SessionLocal() as db:
        assert await db.get(type(ref), ref_id) is not None


async def test_link_transfer_rolls_back_after_first_detail_flush(client, monkeypatch):
    from fastapi import HTTPException

    from app.api import space_records

    user, _ = await signup(client)
    path = await personal(client, user)
    a = await create(client, user, "/api/issues", title="첫 번째")
    b = await create(client, user, "/api/goals", title="두 번째")
    link_id = await link(client, user, "issue", a, "goal", b)
    review = await rows(client, user, path + "/review")
    url = f"{path}/review/issue/{a['id']}"
    payload = {"bundle": review[0]["bundle"], "link_ids": [link_id]}
    original = space_records._move_detail

    async def fail_after_write(db, *args):
        await original(db, *args)
        await db.flush()
        raise HTTPException(409, "이관 중단 시험")

    with monkeypatch.context() as patch:
        patch.setattr(space_records, "_move_detail", fail_after_write)
        response = await client.post(url, headers=user, json=payload)
        assert response.status_code == 409 and response.json()["detail"] == "이관 중단 시험"
    assert await rows(client, user, path + "/records") == []
    assert await rows(client, user, path + "/review") == review
    [edge] = await rows(client, user, f"/api/links?kind=issue&id={a['id']}")
    assert edge["link_id"] == link_id
    assert (await client.post(url, headers=user, json=payload)).is_success


async def test_transfer_blocks_stale_edits_and_late_references(client):
    from uuid import UUID

    from sqlalchemy.exc import IntegrityError
    from sqlalchemy.orm.exc import StaleDataError

    from app.db import SessionLocal
    from app.models.favorite import ItemFavorite
    from app.models.work import Issue

    user, info = await signup(client)
    path = await personal(client, user)
    source = await create(client, user, "/api/issues", title="변경 전")
    item_id = UUID(source["id"])
    async with SessionLocal() as db:
        stale = await db.get(Issue, item_id)
        await create(client, user, f"{path}/review/issue/{item_id}")
        stale.title = "기존 화면에서 변경"
        with pytest.raises(StaleDataError):
            await db.flush()
        await db.rollback()
        db.add(ItemFavorite(user_id=UUID(info["id"]), kind="issue", item_id=item_id))
        with pytest.raises(IntegrityError, match="Cannot attach legacy references"):
            await db.flush()
        await db.rollback()
    [record] = await rows(client, user, path + "/records")
    assert record["title"] == "변경 전"


async def test_concurrent_transfer_cannot_duplicate_source(client):
    user, _ = await signup(client)
    path = await personal(client, user)
    source = await create(client, user, "/api/goals", title="원본 하나")
    transfer = f"{path}/review/goal/{source['id']}"
    responses = await asyncio.gather(*(client.post(transfer, headers=user, json={}) for _ in range(2)))
    assert any(response.is_success for response in responses)
    assert all(response.is_success or response.status_code in (404, 409) for response in responses)
    [record] = await rows(client, user, path + "/records")
    assert record["kind"] == "goal" and record["title"] == "원본 하나"
    assert await rows(client, user, path + "/review") == []
