"""Check that a moved bundle never widens its audience across read surfaces."""

from uuid import UUID

from sqlalchemy import update

from tests.test_accounts import signup
from tests.test_record_location import locate, missing
from tests.test_shared_bundles import approval, share
from tests.test_space_records import link, org, personal, rows
from tests.test_workspace_insights import get_insight
from tests.test_workspaces import create, invite


async def test_transferred_bundle_visibility_and_revocation_across_surfaces(client, root_headers):
    from app.db import SessionLocal
    from app.models.workspace import Membership

    owner, _ = await signup(client)
    recipient, target = await signup(client)
    peer, peer_account = await signup(client)
    guest, guest_account = await signup(client)
    workspace, unrelated = await org(client, owner), await org(client, owner)
    for actor, account in ((recipient, target), (peer, peer_account), (guest, guest_account)):
        await invite(client, owner, workspace, actor, account)
    await invite(client, owner, unrelated, recipient, target)

    # REST cannot assign the guest role. Model a guest on an existing installation.
    async with SessionLocal.begin() as db:
        await db.execute(update(Membership).where(
            Membership.workspace_id == UUID(workspace.rsplit("/", 1)[-1]),
            Membership.user_id == UUID(guest_account["id"]),
        ).values(role="guest"))

    term = "이관 검증 묶음"
    issue = await create(client, owner, "/api/issues", title=term + " 이슈")
    goal = await create(client, owner, "/api/goals", title=term + " 목표")
    await link(client, owner, "issue", issue, "goal", goal)
    await share(client, owner, "issue", issue, target)
    await share(client, owner, "goal", goal, target)
    await create(client, owner, f"{workspace}/shared-review/issue/{issue['id']}",
                 **await approval(client, owner, workspace, issue))
    both = {issue["id"], goal["id"]}

    async def visible(actor, space, expected):
        records = await rows(client, actor, space + "/records")
        assert {item["id"] for item in records} == expected
        for item in records:
            assert {neighbor["id"] for neighbor in item.get("links", [])} == expected - {item["id"]}
        search = await get_insight(client, actor, space, "/search", q=term)
        assert {item["id"] for item in search["items"]} == expected
        overview = await get_insight(client, actor, space, "/overview")
        assert overview["total"] == len(expected)
        return overview["unread"]

    async def notices(actor, space, expected):
        inbox = await get_insight(client, actor, space, "/inbox")
        assert {notice["record_id"] for notice in inbox} == expected

    async def membership_required(actor):
        for path in ("/records", "/overview", "/search", "/inbox"):
            response = await client.get(workspace + path, headers=actor, params={"q": term})
            assert response.status_code in (403, 404)
            assert term not in response.text

    await visible(owner, workspace, both)
    assert await visible(recipient, workspace, both) == 2
    await notices(recipient, workspace, both)
    for actor, space in ((peer, workspace), (guest, workspace), (recipient, unrelated),
                         (owner, await personal(client, owner))):
        assert await visible(actor, space, set()) == 0
        await notices(actor, space, set())
    await membership_required(root_headers)
    for actor in (root_headers, guest, peer):
        await missing(client, actor, locate("issue", issue["id"]))
        await missing(client, actor, locate("goal", goal["id"]))

    path = f"{workspace}/records/{issue['id']}/recipients/{target['id']}?kind=issue"
    assert (await client.delete(path, headers=owner)).status_code == 204
    assert await visible(recipient, workspace, {goal["id"]}) == 1
    await notices(recipient, workspace, {goal["id"]})
    await missing(client, recipient, locate("issue", issue["id"]))
    assert (await client.get(locate("goal", goal["id"]), headers=recipient)).is_success

    assert (await client.delete(f"{workspace}/members/{target['id']}", headers=owner)).status_code == 204
    await membership_required(recipient)
    await missing(client, recipient, locate("goal", goal["id"]))
    await visible(owner, workspace, both)
