"""Organization lifecycle never restores a previous term's access."""

import asyncio
from uuid import UUID

import pytest

from tests.test_accounts import signup
from tests.test_space_records import org, personal, rows
from tests.test_workspaces import BASE, create, invite


def member_path(space, account):
    return f"{space}/members/{account['id']}"


async def role(client, space, actor, target, value):
    return await client.patch(member_path(space, target) + "/role", headers=actor, json={"role": value})


async def ownership(client, space, actor, target):
    return await client.post(space + "/ownership", headers=actor, json={"user_id": target["id"]})


def denied(response):
    assert response.status_code in (403, 404), response.text


async def test_role_changes_require_current_owner_and_stale_invites_fail(client, root_headers):
    owner, owner_info = await signup(client)
    admin, admin_info = await signup(client)
    member, member_info = await signup(client)
    guest, guest_info = await signup(client)
    space = await org(client, owner)
    await invite(client, owner, space, admin, admin_info)
    await invite(client, owner, space, member, member_info)

    denied(await role(client, space, member, admin_info, "admin"))
    denied(await role(client, space, root_headers, admin_info, "admin"))
    denied(await role(client, space, owner, guest_info, "admin"))
    assert (await role(client, space, owner, owner_info, "member")).is_error
    assert (await role(client, space, owner, admin_info, "owner")).status_code == 422
    assert (await role(client, space, owner, admin_info, "admin")).status_code == 204
    assert (await client.get(space + "/audit", headers=admin)).is_success
    denied(await role(client, space, admin, member_info, "admin"))
    denied(await ownership(client, space, admin, member_info))
    token = await create(client, admin, space + "/invitations", login_id=guest_info["login_id"])

    assert (await role(client, space, owner, admin_info, "member")).status_code == 204
    denied(await client.get(space + "/audit", headers=admin))
    denied(await client.post(space + "/invitations", headers=admin, json={"login_id": guest_info["login_id"]}))
    assert (await client.post(BASE + "/join", headers=guest, json={"code": token["code"]})).status_code == 400
    events = [event for event in await rows(client, owner, space + "/audit") if event["action"] == "role_changed"]
    assert len(events) == 2
    assert all(event["target_id"] == admin_info["id"] and event["actor_id"] == owner_info["id"] for event in events)
    assert {(event["old_role"], event["new_role"]) for event in events} == {("member", "admin"), ("admin", "member")}
    assert (await role(client, space, owner, admin_info, "admin")).status_code == 204
    assert (await client.post(BASE + "/join", headers=guest, json={"code": token["code"]})).status_code == 400


async def test_transfer_failure_restores_owner_and_invites(client, monkeypatch):
    from fastapi import HTTPException

    from app.api import workspaces

    owner, owner_info = await signup(client)
    member, info = await signup(client)
    waiting, account = await signup(client)
    space = await org(client, owner)
    await invite(client, owner, space, member, info)
    invitation = await create(client, owner, space + "/invitations", login_id=account["login_id"])

    def interrupt(*args, **kwargs):
        raise HTTPException(409, "이전 중단 시험")

    with monkeypatch.context() as patch:
        patch.setattr(workspaces, "log_event", interrupt)
        result = await ownership(client, space, owner, info)
        assert result.status_code == 409 and result.json()["detail"] == "이전 중단 시험"
    roster = {entry["user_id"]: entry["role"] for entry in await rows(client, owner, space + "/members")}
    assert roster == {owner_info["id"]: "owner", info["id"]: "member"}
    assert all(entry["action"] != "ownership_transferred" for entry in await rows(client, owner, space + "/audit"))
    assert (await client.post(BASE + "/join", headers=waiting, json={"code": invitation["code"]})).is_success


async def test_simultaneous_ownership_transfers_leave_one_owner(client, root_headers):
    owner, owner_info = await signup(client)
    a, a_info = await signup(client)
    b, b_info = await signup(client)
    space = await org(client, owner)
    for user, account in ((a, a_info), (b, b_info)):
        await invite(client, owner, space, user, account)
    assert (await client.post(space + "/leave", headers=owner)).is_error
    denied(await ownership(client, space, root_headers, a_info))
    result = await asyncio.gather(*(ownership(client, space, owner, info) for info in (a_info, b_info)))
    assert sum(response.status_code == 204 for response in result) == 1
    winner, info = (a, a_info) if result[0].status_code == 204 else (b, b_info)
    roster = {user["user_id"]: user["role"] for user in await rows(client, winner, space + "/members")}
    assert [user_id for user_id, value in roster.items() if value == "owner"] == [info["id"]]
    assert roster[owner_info["id"]] == "member"
    denied(await client.get(space + "/audit", headers=owner))
    assert (await client.post(space + "/leave", headers=winner)).is_error
    events = [event for event in await rows(client, winner, space + "/audit") if event["action"] == "ownership_transferred"]
    assert len(events) == 1
    assert (events[0]["actor_id"], events[0]["target_id"]) == (owner_info["id"], info["id"])


@pytest.mark.parametrize("departure", ["leave", "remove"])
async def test_return_is_fresh_and_organization_records_are_retained(client, departure):
    owner, _ = await signup(client)
    actor, account = await signup(client)
    space = await org(client, owner)
    await invite(client, owner, space, actor, account)
    if departure == "leave":
        assert (await role(client, space, owner, account, "admin")).status_code == 204
    records, tasks = space + "/records", space + "/tasks"
    for path, kind, label in ((tasks, {}, "task"), (records, {"kind": "issue"}, "record")):
        for plural in ("teams", "projects"):
            group = await create(client, owner, space + "/" + plural, name=f"{label}:{plural}")
            assert (await client.put(
                f"{space}/{plural}/{group['id']}/members/{account['id']}", headers=owner,
            )).is_success
            await create(client, owner, path, title=plural, visibility=plural[:-1], target_id=group["id"], **kind)
        await create(client, owner, path, title="지정", visibility="user", target_id=account["id"], **kind)
        await create(client, actor, path, title="내 비공개", visibility="private", **kind)
    retained = await create(client, actor, records, kind="issue", title="조직 기록", visibility="organization")
    assert {item["title"] for item in await rows(client, actor, records)} == {"teams", "projects", "지정", "내 비공개", "조직 기록"}
    if departure == "leave":
        assert (await client.post(space + "/leave", headers=actor)).status_code == 204
    else:
        assert (await client.delete(member_path(space, account), headers=owner)).status_code == 204
    denied(await client.get(records, headers=actor))
    personal_path = await personal(client, actor)
    assert (await client.post(personal_path + "/leave", headers=actor)).is_error
    assert {item["id"] for item in await rows(client, owner, records)} >= {retained["id"]}

    token = await create(client, owner, space + "/invitations", login_id=account["login_id"])
    async def accept():
        return await client.post(BASE + "/join", headers=actor, json={"code": token["code"]})
    result = await asyncio.gather(accept(), accept())
    assert sorted(response.status_code for response in result) == [200, 400]
    [returned] = [response.json() for response in result if response.is_success]
    assert returned["role"] == "member"
    assert await rows(client, actor, tasks) == []
    [visible] = await rows(client, actor, records)
    assert visible["id"] == retained["id"] and not visible["mine"]
    denied(await client.patch(f"{records}/{retained['id']}?kind=issue", headers=actor, json={"done": True}))
    events = await rows(client, owner, space + "/audit")
    actions = [event["action"] for event in events]
    assert {"created", "invited", "joined", "reinvited", "rejoined", "left" if departure == "leave" else "removed"} <= set(actions)
    assert actions.count("rejoined") == 1


async def test_audit_is_organization_scoped_and_does_not_disclose_invite_codes(client):
    owner, owner_info = await signup(client)
    other, _ = await signup(client)
    target, target_info = await signup(client)
    space = await org(client, owner)
    elsewhere = await org(client, other)
    token = await create(client, owner, space + "/invitations", login_id=target_info["login_id"])
    response = await client.get(space + "/audit", headers=owner)
    response.raise_for_status()
    assert token["code"] not in response.text and target_info["login_id"] not in response.text
    invitations = [event for event in response.json() if event["action"] == "invited"]
    [event] = invitations
    assert (event["actor_id"], event["target_id"]) == (owner_info["id"], target_info["id"])
    assert event["created_at"] and UUID(event["id"])
    assert event["actor_name"] and event["target_name"]
    assert all(row["id"] != event["id"] for row in await rows(client, other, elsewhere + "/audit"))
    denied(await client.get(space + "/audit", headers=other))
    denied(await client.get(space + "/audit", headers=target))
