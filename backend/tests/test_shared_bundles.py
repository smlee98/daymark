"""Move linked legacy shares atomically without combining their audiences."""

import asyncio
from uuid import UUID

import pytest
from fastapi import HTTPException
from sqlalchemy import select

from tests.test_accounts import signup
from tests.test_space_records import link, org, rows
from tests.test_workspaces import create, invite


async def share(client, author, kind, record, account):
    recipients = await create(
        client, author, "/api/shares", kind=kind, item_id=record["id"], recipient_id=account["id"],
    )
    return next(row["share_id"] for row in recipients if row["user_id"] == account["id"])


@pytest.fixture
async def linked_shares(client):
    author, owner = await signup(client)
    left, first = await signup(client)
    right, second = await signup(client)
    both, common = await signup(client)
    workspace = await org(client, author)
    for token, account in [(left, first), (right, second), (both, common)]:
        await invite(client, author, workspace, token, account)
    issue = await create(client, author, "/api/issues", title="공유 이슈")
    goal = await create(client, author, "/api/goals", title="공유 목표")
    edge = await link(client, author, "issue", issue, "goal", goal)
    audience = {}
    for kind, record, accounts in [("issue", issue, [first, common]), ("goal", goal, [second, common])]:
        audience[record["id"]] = {account["id"]: await share(client, author, kind, record, account) for account in accounts}
    return author, owner, workspace, issue, goal, edge, audience, (left, first), (right, second), both


async def approval(client, author, workspace, anchor):
    review = await rows(client, author, workspace + "/shared-review")
    candidate = next(row for row in review if row["id"] == anchor["id"])
    assert not candidate["blocked"]
    return {
        "link_ids": candidate["link_ids"],
        "bundle": [
            dict(kind=row["kind"], id=row["id"], title=row["title"], recipients=[
                {key: r[key] for key in ("recipient_id", "share_id", "hidden") if key in r}
                for r in row["recipients"]
            ], **({"private": True} if row.get("private") else {})) for row in candidate["bundle"]
        ],
    }


async def assert_original(client, fixture):
    author, _, workspace, issue, goal, _, _, *_ = fixture
    assert await rows(client, author, workspace + "/records") == []
    assert (await client.get(f"/api/issues/{issue['id']}", headers=author)).is_success
    assert (await client.get(f"/api/goals/{goal['id']}", headers=author)).is_success
    return await rows(client, author, f"/api/links?kind=issue&id={issue['id']}")


async def test_linked_share_transfer_preserves_each_audience_and_filters_edges(client, linked_shares, root_headers):
    from app.db import SessionLocal
    from app.models.link import WorkLink
    from app.models.space_work import WorkspaceLink

    author, _, workspace, issue, goal, edge, audiences, (left, _), (right, _), both = linked_shares
    path = workspace + "/shared-review"
    url = f"{path}/issue/{issue['id']}"
    async with SessionLocal() as db:
        created_at = (await db.get(WorkLink, UUID(edge))).created_at
    payload = await approval(client, author, workspace, issue)
    assert payload["link_ids"] == [edge]
    assert {r["id"]: {s["recipient_id"]: s["share_id"] for s in r["recipients"]} for r in payload["bundle"]} == audiences
    assert (await client.post(url, headers=root_headers, json=payload)).status_code in (403, 404)
    assert (await client.post(url, headers=left, json=payload)).status_code in (403, 404)

    # Different anchors cannot move the same component twice.
    responses = await asyncio.gather(
        client.post(url, headers=author, json=payload),
        client.post(f"{path}/goal/{goal['id']}", headers=author, json=payload),
    )
    assert sum(r.is_success for r in responses) == 1
    assert all(r.is_success or r.status_code in (404, 409) for r in responses)
    assert await rows(client, author, path) == []
    owned = await rows(client, author, workspace + "/records")
    assert {r["id"]: {s["user_id"] for s in r["recipients"]} for r in owned} == {
        rid: set(audience) for rid, audience in audiences.items()
    }
    for headers, record, other in [(left, issue, goal), (right, goal, issue)]:
        [received] = await rows(client, headers, workspace + "/records")
        assert received["id"] == record["id"] and received["can_complete"]
        assert not received.get("links") and other["title"] not in str(received)
    common_view = await rows(client, both, workspace + "/records")
    assert {r["id"]: {link["id"] for link in r["links"]} for r in common_view} == {
        issue["id"]: {goal["id"]}, goal["id"]: {issue["id"]},
    }
    async with SessionLocal() as db:
        assert await db.get(WorkLink, UUID(edge)) is None
        new_edge = await db.scalar(select(WorkspaceLink).where(WorkspaceLink.id == UUID(edge)))
        assert new_edge.created_at == created_at


async def test_former_recipient_notification_blocks_the_whole_bundle(client, linked_shares):
    from app.db import SessionLocal
    from app.models.notification import Notification

    author, _, workspace, issue, goal, _, audience, _, (_, second), _ = linked_shares
    payload = await approval(client, author, workspace, goal)
    removed = audience[goal["id"]].pop(second["id"])
    assert (await client.delete(f"/api/shares/{removed}", headers=author)).is_success
    async with SessionLocal() as db:
        assert await db.scalar(select(Notification.id).where(
            Notification.item_id == UUID(goal["id"]), Notification.user_id == UUID(second["id"]),
        ))
    assert await rows(client, author, workspace + "/shared-review") == []
    holds = await rows(client, author, workspace + "/shared-review/holds")
    assert {row["id"] for row in holds} == {issue["id"], goal["id"]}
    assert all("이력" in row["reason"] for row in holds)
    assert second["id"] not in str(holds)
    # Even an approval edited to match the remaining shares must not move the former recipient's history.
    ref = next(row for row in payload["bundle"] if row["id"] == goal["id"])
    ref["recipients"] = [r for r in ref["recipients"] if r["share_id"] != removed]
    url = f"{workspace}/shared-review/goal/{goal['id']}"
    assert (await client.post(url, headers=author, json=payload)).status_code == 409
    assert await assert_original(client, linked_shares)


@pytest.mark.parametrize("change", ["partial", "recipient", "hidden", "private", "outside", "scm", "recreated_edge"])
async def test_shared_bundle_refuses_incomplete_or_stale_review(client, linked_shares, change):
    author, owner, workspace, issue, goal, edge, audience, _, (right, second), _ = linked_shares
    payload = await approval(client, author, workspace, issue)
    if change == "partial":
        payload["bundle"] = [row for row in payload["bundle"] if row["id"] == issue["id"]]
    elif change == "recipient":
        next(row for row in payload["bundle"] if row["id"] == goal["id"])["recipients"].pop()
    elif change == "hidden":
        sid = audience[goal["id"]][second["id"]]
        assert (await client.patch(f"/api/shares/{sid}/hidden", headers=right, json={"hidden": True})).is_success
    elif change == "private":
        private = await create(client, author, "/api/issues", title="공유하지 않은 기록")
        await link(client, author, "goal", goal, "issue", private)
    elif change == "outside":
        _, outside = await signup(client)
        # Model legacy external recipients that predate the current share policy.
        from app.db import SessionLocal
        from app.models.share import Share

        async with SessionLocal() as db:
            db.add(Share(kind="goal", item_id=UUID(goal["id"]), owner_id=UUID(owner["id"]),
                         recipient_id=UUID(outside["id"])))
            await db.commit()
    elif change == "scm":
        from app.db import SessionLocal
        from app.models.scm import ScmItemLink

        async with SessionLocal() as db:
            db.add(ScmItemLink(kind="goal", item_id=UUID(goal["id"]), user_id=UUID(owner["id"]),
                              project_id="test", target_type="issue", target_iid=1))
            await db.commit()
    else:
        assert (await client.delete(f"/api/links/{edge}", headers=author)).is_success
        assert await link(client, author, "issue", issue, "goal", goal) != edge

    response = await client.post(f"{workspace}/shared-review/issue/{issue['id']}", headers=author, json=payload)
    assert response.status_code in (404, 409, 422)
    assert await assert_original(client, linked_shares)
    if change in {"outside", "scm"}:
        review = await rows(client, author, workspace + "/shared-review")
        assert not any(row["id"] in {issue["id"], goal["id"]} and not row["blocked"] for row in review)
        if change == "scm":
            holds = await rows(client, author, workspace + "/shared-review/holds")
            assert any(row["id"] == goal["id"] and "Git" in row["reason"] for row in holds)
            assert await rows(client, right, workspace + "/shared-review/holds") == []
    elif change == "hidden":
        current = await approval(client, author, workspace, issue)
        ref = next(row for row in current["bundle"] if row["id"] == goal["id"])
        assert {r["recipient_id"] for r in ref["recipients"] if r.get("hidden")} == {second["id"]}
        assert (await client.post(f"{workspace}/shared-review/issue/{issue['id']}",
                                  headers=author, json=current)).is_success
        assert await rows(client, right, workspace + "/records") == []
        [hidden] = await rows(client, right, workspace + "/hidden-records")
        assert hidden["id"] == goal["id"]
        assert len(await rows(client, author, workspace + "/records")) == 2
    elif change == "private":
        current = await approval(client, author, workspace, issue)
        assert [r["id"] for r in current["bundle"] if r.get("private")] == [private["id"]]


async def test_private_git_link_blocks_shared_chain_without_exposing_private_record(client, linked_shares):
    from app.db import SessionLocal
    from app.models.scm import ScmItemLink

    author, owner, workspace, issue, goal, _, _, (left, _), _, _ = linked_shares
    private = await create(client, author, "/api/goals", title="비공개 목표")
    await link(client, author, "issue", issue, "goal", private)
    payload = await approval(client, author, workspace, issue)
    async with SessionLocal() as db:
        db.add(ScmItemLink(kind="goal", item_id=UUID(private["id"]), user_id=UUID(owner["id"]),
                           project_id="confidential", target_type="milestone", target_iid=4))
        await db.commit()
    review = workspace + "/shared-review"
    assert await rows(client, author, review) == []
    held = await rows(client, author, review + "/holds")
    assert {row["id"] for row in held} == {issue["id"], goal["id"]}
    assert all("Git" in row["reason"] for row in held)
    assert all(value not in str(held) for value in (private["id"], private["title"], "confidential"))
    assert await rows(client, left, review + "/holds") == []
    assert (await client.post(f"{review}/issue/{issue['id']}", headers=author, json=payload)).status_code == 409
    assert await rows(client, author, workspace + "/records") == []
    assert (await client.get("/api/goals/" + private["id"], headers=author)).is_success


async def test_mixed_bundle_requires_explicit_private_scope_and_hides_private_endpoint(client, linked_shares):
    author, _, workspace, issue, goal, _, _, (left, first), _, both = linked_shares
    personal = await create(client, author, "/api/goals", title="작성자 전용 기록")
    await link(client, author, "issue", issue, "goal", personal)
    review = workspace + "/shared-review"
    assert {row["id"] for row in await rows(client, author, review)} == {issue["id"], goal["id"]}
    assert await rows(client, author, review + "/holds") == []
    payload = await approval(client, author, workspace, issue)
    private = next(ref for ref in payload["bundle"] if ref["id"] == personal["id"])
    assert private["private"] is True and private["recipients"] == []
    url = f"{review}/issue/{issue['id']}"
    private.pop("private")
    assert (await client.post(url, headers=author, json=payload)).status_code in (409, 422)
    private.update(private=True, recipients=next(ref["recipients"] for ref in payload["bundle"] if ref["id"] == issue["id"]))
    assert (await client.post(url, headers=author, json=payload)).status_code in (409, 422)
    assert await rows(client, author, workspace + "/records") == []
    private["recipients"] = []
    assert (await client.post(url, headers=author, json=payload)).is_success
    owned = {row["id"]: row for row in await rows(client, author, workspace + "/records")}
    assert owned[personal["id"]]["visibility"] == "private" and owned[personal["id"]]["mine"]
    assert any(edge["id"] == personal["id"] for edge in owned[issue["id"]]["links"])
    for actor in (left, both):
        visible = await rows(client, actor, workspace + "/records")
        assert personal["id"] not in {row["id"] for row in visible}
        assert all(personal["title"] not in str(row) for row in visible)
    assert (await client.patch(f"{workspace}/records/{personal['id']}?kind=goal", headers=left,
                               json={"done": True})).status_code in (403, 404)


async def test_shared_chain_requires_all_three_records_and_rejects_standalone_confirmation(client, linked_shares):
    author, _, workspace, issue, goal, edge, _, (left, first), _, _ = linked_shares
    url = f"{workspace}/shared-review/issue/{issue['id']}"
    old = await approval(client, author, workspace, issue)
    summary = await create(client, author, "/api/summaries", title="업무 요약", summary="작업 내용")
    sid = await share(client, author, "summary", summary, first)
    new_edge = await link(client, author, "goal", goal, "summary", summary)
    assert (await client.post(url, headers=author, json=old)).status_code == 409
    standalone = {"title": summary["title"], "recipient_id": first["id"], "share_id": sid}
    response = await client.post(f"{workspace}/shared-review/summary/{summary['id']}", headers=author, json=standalone)
    assert response.status_code == 409
    assert await rows(client, author, workspace + "/records") == []
    current = await approval(client, author, workspace, issue)
    assert len(current["bundle"]) == 3 and set(current["link_ids"]) == {edge, new_edge}
    assert (await client.post(url, headers=author, json=current)).is_success
    # The recipient sees both ends of the chain, but not the intervening goal.
    visible = await rows(client, left, workspace + "/records")
    assert {row["id"] for row in visible} == {issue["id"], summary["id"]}
    assert all(not row.get("links") for row in visible)


async def test_shared_bundle_restores_shares_and_links_on_failed_write(client, linked_shares, monkeypatch):
    from app.api import space_records

    author, _, workspace, issue, goal, edge, _, (left, _), (right, _), _ = linked_shares
    url = f"{workspace}/shared-review/issue/{issue['id']}"
    payload = await approval(client, author, workspace, issue)
    original = space_records._move_detail

    async def fail_after_first(db, *args, **kwargs):
        await original(db, *args, **kwargs)
        await db.flush()
        raise HTTPException(409, "이관 중단 시험")

    with monkeypatch.context() as patch:
        patch.setattr(space_records, "_move_detail", fail_after_first)
        response = await client.post(url, headers=author, json=payload)
        assert response.status_code == 409 and response.json()["detail"] == "이관 중단 시험"
    [original_link] = await assert_original(client, linked_shares)
    assert original_link["link_id"] == edge
    for headers, kind, source in [(left, "issue", issue), (right, "goal", goal)]:
        assert [r["id"] for r in await rows(client, headers, f"/api/shares/received?kind={kind}")] == [source["id"]]
    assert await approval(client, author, workspace, issue) == payload
    assert (await client.post(url, headers=author, json=payload)).is_success
