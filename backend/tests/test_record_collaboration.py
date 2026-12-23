"""Space record collaboration respects the current membership and record audience."""

import pytest

from tests.test_accounts import signup
from tests.test_space_records import org, personal, rows
from tests.test_workspaces import create, invite


def endpoint(workspace, record, suffix=""):
    return f"{workspace}/records/{record['id']}{suffix}?kind={record['kind']}"


async def visible(client, user, workspace, record):
    records = await rows(client, user, workspace + "/records")
    return next((row for row in records if row["id"] == record["id"]), None)


def history(record, field, default):
    return record.get("history", {}).get(field, default)


def assert_denied(response):
    assert response.status_code in (403, 404), response.text


@pytest.fixture
async def collaborators(client):
    author, author_account = await signup(client)
    first, first_account = await signup(client)
    second, second_account = await signup(client)
    uninvolved, uninvolved_account = await signup(client)
    space = await org(client, author)
    for headers, account in [(first, first_account), (second, second_account), (uninvolved, uninvolved_account)]:
        await invite(client, author, space, headers, account)
    return space, (author, author_account), (first, first_account), (second, second_account), (uninvolved, uninvolved_account)


async def test_owner_can_grant_and_remove_one_recipient_without_changing_others(client, collaborators, root_headers):
    space, (author, _), (first, first_account), (second, second_account), (uninvolved, uninvolved_account) = collaborators
    record = await create(client, author, space + "/records", kind="issue", title="지정 공유 이슈")
    assert await visible(client, first, space, record) is None

    first_grant = endpoint(space, record, f"/recipients/{first_account['id']}")
    second_grant = endpoint(space, record, f"/recipients/{second_account['id']}")
    assert (await client.put(first_grant, headers=author)).status_code == 204
    assert (await client.put(second_grant, headers=author)).status_code == 204
    owned = await visible(client, author, space, record)
    assert {row["user_id"] for row in owned["recipients"]} == {first_account["id"], second_account["id"]}
    for user in (first, second):
        shared = await visible(client, user, space, record)
        assert not shared.get("can_complete", False)
        assert_denied(await client.patch(endpoint(space, record), headers=user, json={"done": True}))
    assert await visible(client, uninvolved, space, record) is None
    assert_denied(await client.get(space + "/records", headers=root_headers))
    assert_denied(await client.put(
        endpoint(space, record, f"/recipients/{uninvolved_account['id']}"), headers=first,
    ))

    assert (await client.delete(first_grant, headers=author)).status_code == 204
    assert await visible(client, first, space, record) is None
    assert await visible(client, second, space, record) is not None
    assert_denied(await client.post(endpoint(space, record, "/comments"), headers=first, json={"body": "권한 만료"}))
    assert (await client.delete(space + "/members/" + second_account["id"], headers=author)).is_success
    assert_denied(await client.get(space + "/records", headers=second))
    assert_denied(await client.put(endpoint(space, record, "/favorite"), headers=second, json={"favorite": True}))
    after = await visible(client, author, space, record)
    assert after["visibility"] == "private" and after["recipients"] == []


async def test_regrant_does_not_restore_historical_completion_and_stop_revokes_all(client, collaborators):
    space, (author, _), (first, account), (second, other), _ = collaborators
    source = await create(client, author, "/api/issues", title="이관 후 재공유")
    await create(client, author, "/api/shares", kind="issue", item_id=source["id"], recipient_id=account["id"])
    [review] = await rows(client, author, space + "/shared-review")
    record = await create(client, author, f"{space}/shared-review/issue/{source['id']}",
                          **{key: review[key] for key in ("title", "share_id", "recipient_id")})
    assert (await visible(client, first, space, record))["can_complete"]
    first_path = endpoint(space, record, f"/recipients/{account['id']}")
    other_path = endpoint(space, record, f"/recipients/{other['id']}")
    assert (await client.put(other_path, headers=author)).status_code == 204
    assert (await client.delete(first_path, headers=author)).status_code == 204
    assert await visible(client, first, space, record) is None
    assert await visible(client, second, space, record)
    assert (await client.put(first_path, headers=author)).status_code == 204
    assert not (await visible(client, first, space, record)).get("can_complete")
    assert_denied(await client.patch(endpoint(space, record), headers=first, json={"done": True}))
    assert (await client.delete(endpoint(space, record, "/share"), headers=author)).status_code == 204
    assert await visible(client, first, space, record) is None
    assert await visible(client, second, space, record) is None


async def test_initial_direct_recipient_and_repeat_grant_notify_once(client, collaborators):
    space, (author, _), (first, account), _, _ = collaborators
    record = await create(client, author, space + "/records", kind="goal", title="공유 목표",
                          visibility="user", target_id=account["id"])
    assert [target["user_id"] for target in record["recipients"]] == [account["id"]]
    grant = endpoint(space, record, f"/recipients/{account['id']}")
    assert (await client.put(grant, headers=author)).status_code == 204
    assert len(history(await visible(client, first, space, record), "notifications", [])) == 1
    assert (await client.delete(grant, headers=author)).status_code == 204
    assert await visible(client, first, space, record) is None


@pytest.mark.parametrize("kind", ["summary", "issue", "goal"])
async def test_comment_and_favorite_belong_to_record_and_actor(client, collaborators, kind):
    space, (author, _), (first, first_account), _, (uninvolved, _) = collaborators
    record = await create(client, author, space + "/records", kind=kind, title="댓글과 즐겨찾기")
    grant = endpoint(space, record, f"/recipients/{first_account['id']}")
    assert (await client.put(grant, headers=author)).status_code == 204
    comments = endpoint(space, record, "/comments")
    assert_denied(await client.post(comments, headers=uninvolved, json={"body": "비공개 댓글"}))
    assert (await client.post(comments, headers=first, json={"body": "협업 의견"})).status_code == 204
    [comment] = history(await visible(client, author, space, record), "comments", [])
    assert comment["author_id"] == first_account["id"]
    assert comment["body"] == "협업 의견"
    assert comment["created_at"]

    other = await create(client, author, space + "/records", kind=kind, title="다른 기록", visibility="organization")
    assert_denied(await client.delete(endpoint(space, other, f"/comments/{comment['id']}"), headers=first))
    delete_comment = endpoint(space, record, f"/comments/{comment['id']}")
    assert_denied(await client.delete(delete_comment, headers=author))
    assert (await client.delete(delete_comment, headers=first)).status_code == 204
    assert history(await visible(client, author, space, record), "comments", []) == []

    favorite = endpoint(space, record, "/favorite")
    assert (await client.put(favorite, headers=first, json={"favorite": True})).status_code == 204
    assert (await client.put(favorite, headers=first, json={"favorite": True})).status_code == 204
    assert history(await visible(client, first, space, record), "favorite", False) is True
    assert history(await visible(client, author, space, record), "favorite", False) is False
    assert (await client.put(favorite, headers=first, json={"favorite": False})).status_code == 204
    assert history(await visible(client, first, space, record), "favorite", False) is False


async def test_notifications_belong_to_recipient_and_completion_preserves_resolution(client, collaborators):
    space, (author, _), (first, first_account), (second, second_account), _ = collaborators
    record = await create(client, author, space + "/records", kind="goal", title="알림과 완료 내용")
    for account in (first_account, second_account):
        assert (await client.put(endpoint(space, record, f"/recipients/{account['id']}"), headers=author)).status_code == 204

    async def alerts(user):
        return {notice["id"]: notice for notice in history(await visible(client, user, space, record), "notifications", [])}

    first_grants, second_grants = await alerts(first), await alerts(second)
    assert first_grants and second_grants and first_grants.keys().isdisjoint(second_grants)
    assert await alerts(author) == {}

    assert (await client.post(endpoint(space, record, "/comments"), headers=first, json={"body": "검토 의견"})).status_code == 204
    assert set(await alerts(first)) == set(first_grants)
    assert set(await alerts(second)) > set(second_grants)
    author_alerts = await alerts(author)
    assert author_alerts
    nid = next(iter(author_alerts))
    assert author_alerts[nid]["read"] is False
    mark_read = endpoint(space, record, f"/notifications/{nid}/read")
    assert_denied(await client.patch(mark_read, headers=second))
    assert (await client.patch(mark_read, headers=author)).status_code == 204
    assert (await alerts(author))[nid]["read"] is True

    before = {label: set(await alerts(user)) for label, user in [("first", first), ("second", second)]}
    completed = await client.patch(endpoint(space, record), headers=author, json={"done": True, "resolution": "검수 완료"})
    assert completed.status_code == 200 and completed.json()["status"] == "achieved"
    assert (await visible(client, second, space, record))["resolution"] == "검수 완료"
    assert set(await alerts(first)) > before["first"]
    assert set(await alerts(second)) > before["second"]
    assert set(await alerts(author)) == set(author_alerts)


async def test_collaboration_validation_does_not_change_data(client, collaborators):
    space, (author, _), _, _, _ = collaborators
    outsider, outsider_account = await signup(client)
    own_space = await personal(client, author)
    issue = await create(client, author, space + "/records", kind="issue", title="검증 한계값")
    own_item = await create(client, author, own_space + "/records", kind="issue", title="개인 기록")
    target = f"/recipients/{outsider_account['id']}"
    assert (await client.put(endpoint(space, issue, target), headers=author)).status_code in (400, 403, 404, 409)
    assert (await client.put(endpoint(own_space, own_item, target), headers=author)).status_code in (400, 403, 404, 409)
    assert_denied(await client.post(endpoint(space, issue, "/comments"), headers=outsider, json={"body": "숨김"}))
    for invalid_text in ("  ", "x" * 2001):
        response = await client.post(endpoint(space, issue, "/comments"), headers=author, json={"body": invalid_text})
        assert response.status_code in (400, 422)
    response = await client.patch(endpoint(space, issue), headers=author, json={"done": True, "resolution": "y" * 4001})
    assert response.status_code in (400, 422)
    record = await visible(client, author, space, issue)
    assert record["status"] == "open"
    assert history(record, "comments", []) == []
    assert record["recipients"] == []
