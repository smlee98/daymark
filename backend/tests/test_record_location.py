"""Old record links must not disclose an inaccessible destination."""

from uuid import uuid4

import pytest

from tests.test_accounts import signup
from tests.test_space_history import _payload, _share
from tests.test_space_records import org, personal, rows
from tests.test_workspaces import create, invite


def locate(kind, record_id):
    return f"/api/workspaces/locate/{kind}/{record_id}"


async def missing(client, headers, path):
    response = await client.get(path, headers=headers)
    assert response.status_code == 404
    assert response.json() == {"detail": "기록을 찾을 수 없습니다."}
    assert "no-store" in response.headers["cache-control"]


@pytest.mark.parametrize(("kind", "resource", "body"), [
    ("summary", "summaries", {"summary": "업무 내용"}),
    ("issue", "issues", {}),
    ("goal", "goals", {}),
])
async def test_locator_only_finds_moved_records_in_visible_spaces(client, root_headers, kind, resource, body):
    owner, _ = await signup(client)
    space = await personal(client, owner)
    source = await create(client, owner, f"/api/{resource}", title="이전 전 기록", **body)
    path = locate(kind, source["id"])
    await missing(client, owner, path)
    await missing(client, owner, locate(kind, uuid4()))

    native = await create(client, owner, space + "/records", kind=kind, title="새 공간 기록")
    await missing(client, owner, locate(kind, native["id"]))
    await create(client, owner, f"{space}/review/{kind}/{source['id']}")
    response = await client.get(path, headers=owner)
    assert response.status_code == 200
    assert response.json() == {"workspace_id": space.rsplit("/", 1)[-1]}
    assert "no-store" in response.headers["cache-control"]
    assert (await client.get(path)).status_code == 401
    await missing(client, root_headers, path)
    await missing(client, owner, locate("goal" if kind == "issue" else "issue", source["id"]))


async def test_locator_rechecks_sharing_hiding_and_membership(client):
    owner, _ = await signup(client)
    member, profile = await signup(client)
    peer, peer_profile = await signup(client)
    space = await org(client, owner)
    await invite(client, owner, space, member, profile)
    await invite(client, owner, space, peer, peer_profile)
    source = await create(client, owner, "/api/issues", title="공유 업무")
    await _share(client, owner, source, profile)
    [candidate] = await rows(client, owner, space + "/shared-review")
    await create(client, owner, f"{space}/shared-review/issue/{source['id']}", **_payload(candidate))
    path = locate("issue", source["id"])
    expected = {"workspace_id": space.rsplit("/", 1)[-1]}
    assert (await client.get(path, headers=member)).json() == expected
    await missing(client, peer, path)
    record = f"{space}/records/{source['id']}"
    for hidden in (True, False):
        assert (await client.patch(record + "/hidden?kind=issue", headers=member, json={"hidden": hidden})).is_success
        if hidden:
            await missing(client, member, path)
        else:
            assert (await client.get(path, headers=member)).json() == expected
    assert (await client.delete(record + f"/recipients/{profile['id']}?kind=issue", headers=owner)).is_success
    await missing(client, member, path)
    assert (await client.put(record + f"/recipients/{profile['id']}?kind=issue", headers=owner)).is_success
    assert (await client.get(path, headers=member)).json() == expected
    assert (await client.post(space + "/leave", headers=member)).is_success
    await missing(client, member, path)
