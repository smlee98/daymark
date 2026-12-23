"""Preserve collaboration history without expanding record access."""

from datetime import datetime

import pytest

from tests.test_accounts import signup
from tests.test_space_records import org, personal, rows
from tests.test_workspaces import create, invite


async def _share(client, author, issue, account):
    recipients = await create(
        client, author, "/api/shares", kind="issue", item_id=issue["id"], recipient_id=account["id"],
    )
    return next(row["share_id"] for row in recipients if row["user_id"] == account["id"])


def _payload(review):
    if not review.get("share_id") and review.get("recipients"):
        return {
            "title": review["title"],
            "recipients": [
                {key: share[key] for key in ("recipient_id", "share_id", "hidden") if key in share}
                for share in review["recipients"]
            ],
        }
    return {key: review[key] for key in ("title", "recipient_id", "share_id", "hidden") if key in review}


def _comment_details(comment):
    return (
        comment["id"], comment["author_id"], comment["author_name"], comment["body"],
        datetime.fromisoformat(comment["created_at"]),
    )


async def test_shared_transfer_preserves_history_and_limits_it_to_current_participants(client, root_headers):
    owner, _ = await signup(client)
    recipient, recipient_account = await signup(client)
    peer, peer_account = await signup(client)
    workspace, unrelated = await org(client, owner), await org(client, owner)
    for headers, account in [(recipient, recipient_account), (peer, peer_account)]:
        await invite(client, owner, workspace, headers, account)
    await invite(client, owner, unrelated, recipient, recipient_account)

    issue = await create(client, owner, "/api/issues", title="협업 이슈")
    share_id = await _share(client, owner, issue, recipient_account)
    comment = await create(
        client, recipient, "/api/comments", kind="issue", item_id=issue["id"], body="협업 댓글",
    )
    await create(client, recipient, "/api/favorites", kind="issue", item_id=issue["id"], favorite=True)
    notifications = await rows(client, owner, "/api/me/notifications?type=share_comment")
    [notification] = notifications["items"]
    assert (await client.post(
        f"/api/me/notifications/{notification['id']}/read", headers=owner,
    )).is_success

    review = workspace + "/shared-review"
    [candidate] = await rows(client, owner, review)
    assert candidate["id"] == issue["id"] and candidate["kind"] == "issue"
    assert candidate["blocked"] is False
    assert _payload(candidate) == {
        "title": issue["title"], "recipient_id": recipient_account["id"], "share_id": share_id,
    }
    assert await rows(client, recipient, review) == []
    endpoint = f"{review}/issue/{issue['id']}"
    assert (await client.post(endpoint, headers=recipient, json=_payload(candidate))).status_code in (403, 404)
    assert (await client.post(endpoint, headers=root_headers, json=_payload(candidate))).status_code in (403, 404)

    moved = await create(client, owner, endpoint, **_payload(candidate))
    assert moved["id"] == issue["id"] and moved["visibility"] == "user"
    assert await rows(client, owner, review) == []
    [author_view] = await rows(client, owner, workspace + "/records")
    [recipient_view] = await rows(client, recipient, workspace + "/records")
    for record in (author_view, recipient_view):
        assert [_comment_details(row) for row in record["history"]["comments"]] == [_comment_details(comment)]
    assert recipient_view["mine"] is False
    assert recipient_view["history"]["favorite"] is True
    assert author_view["history"]["favorite"] is False
    [preserved] = author_view["history"]["notifications"]
    assert preserved["id"] == notification["id"] and preserved["read"] is True
    assert preserved["title"] == notification["title"]
    assert all(row["id"] != notification["id"] for row in recipient_view["history"]["notifications"])
    assert await rows(client, recipient, "/api/shares/received?kind=issue") == []
    assert await rows(client, peer, workspace + "/records") == []
    assert await rows(client, recipient, unrelated + "/records") == []

    update_url = f"{workspace}/records/{issue['id']}?kind=issue"
    assert (await client.patch(update_url, headers=peer, json={"done": True})).status_code in (403, 404)
    assert recipient_view["can_complete"] is True
    completed = await client.patch(update_url, headers=recipient, json={"done": True})
    assert completed.is_success and completed.json()["status"] == "resolved"
    assert (await client.patch(update_url, headers=recipient, json={"done": False})).status_code in (403, 404, 409)
    assert (await client.delete(workspace + "/members/" + recipient_account["id"], headers=owner)).is_success
    assert (await client.get(workspace + "/records", headers=recipient)).status_code in (403, 404)
    assert (await client.patch(update_url, headers=recipient, json={"done": True})).status_code in (403, 404)
    assert (await rows(client, owner, workspace + "/records"))[0]["status"] == "resolved"


@pytest.mark.parametrize(
    "change", ["hidden", "added_recipient", "removed_member", "changed_title", "wrong_recipient", "recreated_share"],
)
async def test_shared_transfer_refuses_stale_or_ineligible_confirmations(client, change):
    owner, _ = await signup(client)
    recipient, account = await signup(client)
    other, other_account = await signup(client)
    workspace = await org(client, owner)
    await invite(client, owner, workspace, recipient, account)
    await invite(client, owner, workspace, other, other_account)
    issue = await create(client, owner, "/api/issues", title="검토 이슈")
    share_id = await _share(client, owner, issue, account)
    review_url = workspace + "/shared-review"
    [candidate] = await rows(client, owner, review_url)
    payload = _payload(candidate)
    legacy_url = "/api/issues/" + issue["id"]

    if change == "hidden":
        assert (await client.patch(f"/api/shares/{share_id}/hidden", headers=recipient, json={"hidden": True})).is_success
    elif change == "added_recipient":
        await _share(client, owner, issue, other_account)
    elif change == "removed_member":
        assert (await client.delete(workspace + "/members/" + account["id"], headers=owner)).is_success
    elif change == "changed_title":
        assert (await client.put(legacy_url, headers=owner, json={"title": "수정"})).is_success
    elif change == "recreated_share":
        assert (await client.delete(f"/api/shares/{share_id}", headers=owner)).is_success
        assert await _share(client, owner, issue, account) != share_id
    else:
        payload["recipient_id"] = other_account["id"]

    confirm = await client.post(f"{review_url}/issue/{issue['id']}", headers=owner, json=payload)
    assert confirm.status_code in (404, 409)
    if change == "hidden":
        [updated] = await rows(client, owner, review_url)
        assert _payload(updated) == {**payload, "hidden": True}
    elif change == "removed_member":
        assert all(item["id"] != issue["id"] or item["blocked"] for item in await rows(client, owner, review_url))
    elif change == "added_recipient":
        [updated] = await rows(client, owner, review_url)
        assert not updated["blocked"] and {
            share["recipient_id"] for share in updated["recipients"]
        } == {account["id"], other_account["id"]}
    assert await rows(client, owner, workspace + "/records") == []
    assert (await client.get(legacy_url, headers=owner)).is_success


@pytest.fixture
async def multiple_legacy_recipients(client):
    owner, _ = await signup(client)
    first, first_account = await signup(client)
    second, second_account = await signup(client)
    workspace = await org(client, owner)
    for headers, account in ((first, first_account), (second, second_account)):
        await invite(client, owner, workspace, headers, account)
    issue = await create(client, owner, "/api/issues", title="복수 지정 공유 이슈")
    shares = {
        account["id"]: await _share(client, owner, issue, account)
        for account in (first_account, second_account)
    }
    return owner, workspace, issue, (first, first_account), (second, second_account), shares


async def test_multi_recipient_transfer_preserves_history_and_revokes_each_recipient_separately(
    client, multiple_legacy_recipients, root_headers,
):
    owner, workspace, issue, (first, first_account), (second, second_account), shares = multiple_legacy_recipients
    peer, peer_account = await signup(client)
    await invite(client, owner, workspace, peer, peer_account)
    other_workspace = await org(client, owner)
    await invite(client, owner, other_workspace, first, first_account)
    [notice1] = (await rows(client, first, "/api/me/notifications?type=share_received"))["items"]
    [notice2] = (await rows(client, second, "/api/me/notifications?type=share_received"))["items"]
    assert (await client.post(f"/api/me/notifications/{notice1['id']}/read", headers=first)).is_success
    comments = [
        await create(client, headers, "/api/comments", kind="issue", item_id=issue["id"], body=body)
        for headers, body in ((first, "첫 수신자 댓글"), (second, "둘째 수신자 댓글"))
    ]
    await create(client, first, "/api/favorites", kind="issue", item_id=issue["id"], favorite=True)

    review = workspace + "/shared-review"
    [candidate] = await rows(client, owner, review)
    assert candidate["id"] == issue["id"] and not candidate["blocked"]
    assert candidate["recipient_id"] is None and candidate["share_id"] is None
    assert {share["recipient_id"]: share["share_id"] for share in candidate["recipients"]} == shares
    assert all(share["recipient_name"] for share in candidate["recipients"])
    assert await rows(client, owner, other_workspace + "/shared-review") == []
    assert await rows(client, first, review) == []
    endpoint = f"{review}/issue/{issue['id']}"
    payload = _payload(candidate)
    for headers in (first, second, peer, root_headers):
        assert (await client.post(endpoint, headers=headers, json=payload)).status_code in (403, 404)
    assert (await client.post(
        f"{other_workspace}/shared-review/issue/{issue['id']}", headers=owner, json=payload,
    )).status_code in (404, 409)
    # The approved set, not the presentation order, controls the operation.
    payload["recipients"].reverse()
    moved = await create(client, owner, endpoint, **payload)
    assert moved["id"] == issue["id"] and moved["visibility"] == "user"
    assert await rows(client, owner, review) == []

    [owned] = await rows(client, owner, workspace + "/records")
    assert {row["user_id"] for row in owned["recipients"]} == shares.keys()
    all_notice_ids = {notice1["id"], notice2["id"]}
    for headers, legacy, read, favorite in ((first, notice1, True, True), (second, notice2, False, False)):
        [record] = await rows(client, headers, workspace + "/records")
        assert record["id"] == issue["id"] and not record["mine"] and record["can_complete"]
        assert "recipients" not in record
        history = record["history"]
        assert {_comment_details(row) for row in history["comments"]} == {_comment_details(row) for row in comments}
        assert history["favorite"] is favorite
        [notice] = [row for row in history["notifications"] if row["id"] in all_notice_ids]
        assert (notice["id"], notice["title"], notice["read"]) == (legacy["id"], legacy["title"], read)
        assert await rows(client, headers, "/api/shares/received?kind=issue") == []
    assert await rows(client, peer, workspace + "/records") == []
    assert await rows(client, first, other_workspace + "/records") == []
    assert (await client.get(workspace + "/records", headers=root_headers)).status_code in (403, 404)

    record_url = f"{workspace}/records/{issue['id']}"
    assert (await client.delete(
        f"{record_url}/recipients/{first_account['id']}?kind=issue", headers=owner,
    )).status_code == 204
    assert await rows(client, first, workspace + "/records") == []
    assert (await client.patch(record_url + "?kind=issue", headers=first, json={"done": True})).status_code in (403, 404)
    [record] = await rows(client, second, workspace + "/records")
    assert record["can_complete"]
    assert (await client.patch(record_url + "?kind=issue", headers=second, json={"done": True})).is_success


@pytest.mark.parametrize("change", ["partial", "duplicate", "swapped", "hidden", "left", "removed_share"])
async def test_multi_recipient_transfer_refuses_stale_or_partial_approvals(client, multiple_legacy_recipients, change):
    owner, workspace, issue, (_, first_account), (second, second_account), shares = multiple_legacy_recipients
    review = workspace + "/shared-review"
    [candidate] = await rows(client, owner, review)
    payload = _payload(candidate)
    if change == "partial":
        payload["recipients"].pop()
    elif change == "duplicate":
        payload["recipients"][1] = payload["recipients"][0]
    elif change == "swapped":
        payload["recipients"][0]["share_id"], payload["recipients"][1]["share_id"] = (
            payload["recipients"][1]["share_id"], payload["recipients"][0]["share_id"],
        )
    elif change == "hidden":
        assert (await client.patch(
            f"/api/shares/{shares[second_account['id']]}/hidden", headers=second, json={"hidden": True},
        )).is_success
    elif change == "left":
        assert (await client.delete(workspace + "/members/" + second_account["id"], headers=owner)).is_success
    else:
        assert (await client.delete(f"/api/shares/{shares[second_account['id']]}", headers=owner)).is_success
    response = await client.post(f"{review}/issue/{issue['id']}", headers=owner, json=payload)
    expected = (404, 409, 422) if change in {"partial", "duplicate"} else (404, 409)
    assert response.status_code in expected, response.text
    if change == "hidden":
        [updated] = await rows(client, owner, review)
        assert {r["recipient_id"] for r in updated["recipients"] if r.get("hidden")} == {second_account["id"]}
    elif change == "left":
        assert all(item["blocked"] for item in await rows(client, owner, review))
    assert await rows(client, owner, workspace + "/records") == []
    assert (await client.get("/api/issues/" + issue["id"], headers=owner)).is_success


async def test_imported_hidden_grant_only_reappears_for_recipient_after_unhide(client):
    from tests.test_workspace_insights import get_insight

    owner, _ = await signup(client)
    recipient, account = await signup(client)
    peer, peer_account = await signup(client)
    workspace, other_space = await org(client, owner), await org(client, owner)
    await invite(client, owner, workspace, recipient, account)
    await invite(client, owner, workspace, peer, peer_account)
    await invite(client, owner, other_space, recipient, account)
    issue = await create(client, owner, "/api/issues", title="숨긴 업무 검증")
    share = await _share(client, owner, issue, account)
    assert (await client.patch(f"/api/shares/{share}/hidden", headers=recipient, json={"hidden": True})).is_success
    review = workspace + "/shared-review"
    [candidate] = await rows(client, owner, review)
    assert candidate["hidden"] is True
    await create(client, owner, f"{review}/issue/{issue['id']}", **_payload(candidate))

    records = workspace + "/records"
    hidden = workspace + "/hidden-records"
    restore = records + f"/{issue['id']}/hidden?kind=issue"
    assert [r["id"] for r in await rows(client, owner, records)] == [issue["id"]]
    assert await rows(client, recipient, records) == []
    assert [{k: row[k] for k in ("id", "kind", "title")} for row in await rows(client, recipient, hidden)] == [
        {"id": issue["id"], "kind": "issue", "title": issue["title"]},
    ]
    for actor, path in ((owner, workspace), (peer, workspace), (recipient, other_space)):
        assert await rows(client, actor, path + "/hidden-records") == []
        response = await client.patch(path + restore[len(workspace):], headers=actor, json={"hidden": False})
        assert response.status_code in (403, 404)
    assert await get_insight(client, recipient, workspace, "/inbox") == []
    assert (await get_insight(client, recipient, workspace, "/overview"))["total"] == 0
    assert (await get_insight(client, recipient, workspace, "/overview"))["unread"] == 0
    assert (await get_insight(client, recipient, workspace, "/search", q=issue["title"]))["items"] == []
    complete = records + f"/{issue['id']}?kind=issue"
    assert (await client.patch(complete, headers=recipient, json={"done": True})).status_code in (403, 404)
    comment = records + f"/{issue['id']}/comments?kind=issue"
    assert (await client.post(comment, headers=owner, json={"body": "숨김 중 댓글"})).status_code == 204

    assert (await client.patch(restore, headers=recipient, json={"hidden": False})).status_code == 204
    [shown] = await rows(client, recipient, records)
    assert shown["id"] == issue["id"] and shown["can_complete"]
    assert [c["body"] for c in shown["history"]["comments"]] == ["숨김 중 댓글"]
    [notice] = await get_insight(client, recipient, workspace, "/inbox")
    assert notice["record_id"] == issue["id"]  # The original share alert is preserved; no hidden-period alert.
    assert await rows(client, recipient, hidden) == []
    assert (await get_insight(client, recipient, workspace, "/overview"))["total"] == 1
    assert (await client.patch(restore, headers=recipient, json={"hidden": True})).status_code == 204
    revoke = records + f"/{issue['id']}/recipients/{account['id']}?kind=issue"
    assert (await client.delete(revoke, headers=owner)).status_code == 204
    assert await rows(client, recipient, hidden) == []
    assert (await client.patch(restore, headers=recipient, json={"hidden": False})).status_code in (403, 404)


async def test_personal_transfer_preserves_own_comment_and_favorite(client, root_headers):
    owner, _ = await signup(client)
    workspace = await personal(client, owner)
    issue = await create(client, owner, "/api/issues", title="개인 이슈")
    comment = await create(client, owner, "/api/comments", kind="issue", item_id=issue["id"], body="개인 메모")
    await create(client, owner, "/api/favorites", kind="issue", item_id=issue["id"], favorite=True)
    [candidate] = await rows(client, owner, workspace + "/review")
    assert candidate["id"] == issue["id"] and not candidate["blocked"]
    await create(client, owner, f"{workspace}/review/issue/{issue['id']}")
    [record] = await rows(client, owner, workspace + "/records")
    assert record["visibility"] == "private"
    assert record["history"]["favorite"] is True
    assert [_comment_details(row) for row in record["history"]["comments"]] == [_comment_details(comment)]
    assert (await client.get(workspace + "/records", headers=root_headers)).status_code in (403, 404)


async def test_shared_history_rollback_retry_and_owner_revocation(client, monkeypatch):
    from fastapi import HTTPException

    from app.api import space_records

    owner, _ = await signup(client)
    recipient, account = await signup(client)
    workspace = await org(client, owner)
    await invite(client, owner, workspace, recipient, account)
    issue = await create(client, owner, "/api/issues", title="복구 확인")
    await _share(client, owner, issue, account)
    comment = await create(client, recipient, "/api/comments", kind="issue", item_id=issue["id"], body="복구할 댓글")
    review = workspace + "/shared-review"
    [candidate] = await rows(client, owner, review)
    endpoint = f"{review}/issue/{issue['id']}"
    original = space_records._move_detail

    async def interrupt(db, *args):
        await original(db, *args)
        await db.flush()
        raise HTTPException(409, "이력 저장 직후 중단")

    with monkeypatch.context() as patch:
        patch.setattr(space_records, "_move_detail", interrupt)
        response = await client.post(endpoint, headers=owner, json=_payload(candidate))
        assert response.status_code == 409 and response.json()["detail"] == "이력 저장 직후 중단"
    assert await rows(client, owner, review) == [candidate]
    assert await rows(client, recipient, workspace + "/records") == []
    [received] = await rows(client, recipient, "/api/shares/received?kind=issue")
    assert received["id"] == issue["id"]
    await create(client, owner, endpoint, **_payload(candidate))
    revoke = f"{workspace}/records/{issue['id']}/share?kind=issue"
    assert (await client.delete(revoke, headers=recipient)).status_code == 404
    [record] = await rows(client, recipient, workspace + "/records")
    assert record["history"]["comments"][0]["id"] == comment["id"]
    assert (await client.delete(revoke, headers=owner)).status_code == 204
    assert await rows(client, recipient, workspace + "/records") == []
    update = f"{workspace}/records/{issue['id']}?kind=issue"
    assert (await client.patch(update, headers=recipient, json={"done": True})).status_code == 404
    [record] = await rows(client, owner, workspace + "/records")
    assert record["visibility"] == "private"
    assert record["history"]["comments"][0]["id"] == comment["id"]
