"""Workspace isolation and collaborative work without legacy permissions."""
import asyncio

from tests.test_accounts import signup

BASE = "/api/workspaces"


async def create(client, headers, path, **data):
    r = await client.post(path, headers=headers, json=data)
    r.raise_for_status()
    return r.json()


async def invite(client, owner, url, headers, account):
    token = await create(client, owner, url + "/invitations", login_id=account["login_id"])
    return await create(client, headers, BASE + "/join", code=token["code"])


async def test_workspace_personal_and_targeted_invite(client, root_headers):
    owner, _ = await signup(client)
    guest, account = await signup(client)
    personal = (await client.get(BASE, headers=owner)).json()
    assert len(personal) == 1 and personal[0]["kind"] == "personal"
    assert personal == (await client.get(BASE, headers=owner)).json()
    p = BASE + "/" + personal[0]["id"]
    assert (await client.get(p + "/members", headers=root_headers)).status_code in (403, 404)
    assert (await client.post(p + "/tasks", headers=owner, json={"title":"x","visibility":"organization"})).is_error
    org = await create(client, owner, BASE, name="예시")
    url = BASE + "/" + org["id"]
    issued = await create(client, owner, url + "/invitations", login_id=account["login_id"])
    body = {"code":issued["code"]}
    assert (await client.post(BASE + "/join", headers=root_headers, json=body)).is_error
    joined = await create(client, guest, BASE + "/join", **body)
    assert joined["role"] == "member"
    assert (await client.post(BASE + "/join", headers=guest, json=body)).is_error
    assert (await client.post(url + "/teams", headers=guest, json={"name":"x"})).is_error
    assert (await client.delete(url + "/members/" + account["id"], headers=owner)).is_success
    assert (await client.get(url + "/members", headers=guest)).is_error


async def test_reissue_and_simultaneous_accept(client):
    owner, _ = await signup(client)
    member, account = await signup(client)
    url = BASE + "/" + (await create(client, owner, BASE, name="초대 테스트"))["id"]
    first, newest = [await create(client, owner, url + "/invitations", login_id=account["login_id"])
                     for _ in range(2)]

    async def accept(token):
        return await client.post(BASE + "/join", headers=member, json={"code": token["code"]})

    assert (await accept(first)).status_code == 400
    results = await asyncio.gather(accept(newest), accept(newest))
    assert sorted(response.status_code for response in results) == [200, 400]
    roster = (await client.get(url + "/members", headers=owner)).json()
    assert sum(row["user_id"] == account["id"] for row in roster) == 1


async def test_visibility_uses_current_membership_not_global_role(client, root_headers):
    owner, _ = await signup(client)
    a, alice = await signup(client)
    b, bob = await signup(client)
    url = BASE + "/" + (await create(client, owner, BASE, name="부서"))["id"]
    await invite(client, owner, url, a, alice)
    await invite(client, owner, url, b, bob)
    team = await create(client, owner, url + "/teams", name="red")
    project = await create(client, owner, url + "/projects", name="blue")
    for kind, group, user in [("teams",team,alice), ("projects",project,bob)]:
        path = f"{url}/{kind}/{group['id']}/members/{user['id']}"
        assert (await client.put(path, headers=owner)).is_success
    tasks = url + "/tasks"
    for scope, target in [("private",None),("organization",None),("user",alice["id"]),
                          ("team",team["id"]),("project",project["id"])]:
        await create(client, owner, tasks, title=scope, visibility=scope, target_id=target)
    async def titles(headers):
        result = await client.get(tasks, headers=headers)
        result.raise_for_status()
        return {item["title"] for item in result.json()}
    assert await titles(a) == {"organization","user","team"}
    assert await titles(b) == {"organization","project"}
    assert (await client.get(tasks, headers=root_headers)).is_error
    secret = await create(client, a, tasks, title="비공개", visibility="private")
    assert "비공개" not in await titles(owner)
    assert (await client.patch(tasks+"/"+secret["id"], headers=owner, json={"done":True})).is_error
    assert (await client.patch(tasks+"/"+secret["id"], headers=a, json={"done":True})).json()["done"]
    other = BASE + "/" + (await create(client, owner, BASE, name="다른 조직"))["id"]
    assert (await client.post(other+"/tasks",headers=owner,json={
        "title":"no","visibility":"team","target_id":team["id"]
    })).is_error
    assert (await client.get(other+"/tasks",headers=owner)).json() == []
    assert (await client.delete(url+"/teams/"+team["id"]+"/members/"+alice["id"],headers=owner)).is_success
    assert "team" not in await titles(a)
    assert (await client.delete(url+"/members/"+alice["id"],headers=owner)).is_success
    assert (await client.get(tasks,headers=a)).is_error
