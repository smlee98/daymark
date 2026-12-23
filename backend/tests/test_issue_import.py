"""Read-only SCM imports create private workspace copies, not live links."""

import asyncio
from uuid import UUID

import pytest
from sqlalchemy import update

from app.config import get_settings
from app.db import SessionLocal
from app.models.workspace import Membership
from app.services.scm import GitHubProvider, GitLabProvider, ScmError
from tests.test_accounts import signup
from tests.test_space_records import org, personal, rows
from tests.test_workspaces import invite


ADMIN = "/api/admin/scm/settings"
SCM = "/api/me/scm"
BODY = {"project_id": "33", "page": 1}
LAB = {"scm_type": "gitlab", "scm_base_url": "https://lab.example.invalid"}
HUB = {"scm_type": "github", "scm_base_url": "https://github.com"}


async def _post(client, user, url, payload):
    response = await client.post(url, headers=user, json=payload)
    response.raise_for_status()
    return response.json()


async def _preview(client, user, workspace):
    return await _post(client, user, workspace + "/issue-import/preview", BODY)


def _confirmation(snapshot, *iids):
    return {**BODY, "snapshot": snapshot, "iids": list(iids)}


async def _connect(client, user, config=LAB, *, register=True):
    await _post(client, user, SCM + "/credential", {
        "pat": "mock-secret-not-for-responses", "scm_type": config["scm_type"], "base_url": config["scm_base_url"],
    })
    if register:
        await _post(client, user, SCM + "/repos", {"project_id": BODY["project_id"]})


@pytest.fixture
async def remote(client, root_headers, monkeypatch):
    monkeypatch.setattr(get_settings(), "scm_enabled", True)
    old = await client.get(ADMIN, headers=root_headers)
    old.raise_for_status()
    previous = {key: old.json()[key] for key in LAB}
    source = [
        dict(id=9001, iid=1, project_id=33, title="공급자에서 읽은 이슈", description="외부 원문", state="opened"),
        dict(id=9002, iid=2, project_id=33, title="선택하지 않은 이슈", description=None, state="opened"),
    ]
    calls = []
    denied = set()

    async def switch(config):
        response = await client.put(ADMIN, headers=root_headers, json=config)
        response.raise_for_status()

    async def whoami(self, pat):
        return {"username": "tester"}

    async def get_project(self, pat, project_id):
        return {"id": int(project_id), "name": "Example repository", "path": "demo/repo"}

    async def list_issues(self, pat, **kwargs):
        assert pat == "mock-secret-not-for-responses"
        assert kwargs["state"] == "opened"
        assert str(kwargs["project_id"]) == "33"
        assert kwargs["page"] == 1
        assert kwargs["per_page"] == 10
        calls.append(self.base_url)
        if denied:
            raise ScmError(403, "프로젝트에 접근할 수 없습니다.")
        return {"items": [dict(issue) for issue in source], "next_page": 2}

    for provider in (GitLabProvider, GitHubProvider):
        monkeypatch.setattr(provider, "whoami", whoami)
        monkeypatch.setattr(provider, "get_project", get_project)
        monkeypatch.setattr(provider, "list_issues", list_issues)
    await switch(LAB)
    try:
        yield source, calls, denied, switch
    finally:
        await switch(previous)


async def test_preview_and_concurrent_replay_make_only_one_private_copy(client, remote):
    _, calls, _, _ = remote
    owner, _ = await signup(client)
    reviewer, account = await signup(client)
    workspace = await org(client, owner)
    await invite(client, owner, workspace, reviewer, account)
    await _connect(client, owner)
    preview = await _preview(client, owner, workspace)
    assert preview["provider"] == "gitlab" and preview["next_page"] == 2
    assert [(item["iid"], item["title"], item["description"], item["imported"]) for item in preview["items"]] == [
        (1, "공급자에서 읽은 이슈", "외부 원문", False), (2, "선택하지 않은 이슈", None, False),
    ]
    assert await rows(client, owner, workspace + "/records") == []
    payload = _confirmation(preview["snapshot"], 1)
    endpoint = workspace + "/issue-import/confirm"
    results = await asyncio.gather(*[_post(client, owner, endpoint, payload) for _ in range(2)])
    assert sorted((result["created"], result["skipped"]) for result in results) == [(0, 1), (1, 0)]
    assert len(calls) == 3
    [saved] = await rows(client, owner, workspace + "/records")
    assert (saved["kind"], saved["title"], saved["body"], saved["visibility"], saved["status"]) == (
        "issue", "공급자에서 읽은 이슈", "외부 원문", "private", "open",
    )
    assert await rows(client, reviewer, workspace + "/records") == []
    assert (await rows(client, owner, "/api/issues"))["items"] == []
    refreshed = await _preview(client, owner, workspace)
    assert [item["imported"] for item in refreshed["items"]] == [True, False]
    await _connect(client, reviewer)
    reviewer_preview = await _preview(client, reviewer, workspace)
    assert not reviewer_preview["items"][0]["imported"]
    reviewer_result = await _post(client, reviewer, endpoint, _confirmation(reviewer_preview["snapshot"], 1))
    assert (reviewer_result["created"], reviewer_result["skipped"]) == (1, 0)
    [reviewer_copy] = await rows(client, reviewer, workspace + "/records")
    assert reviewer_copy["id"] != saved["id"]
    assert await rows(client, owner, workspace + "/records") == [saved]


async def test_import_requires_personal_repo_and_active_non_guest_membership(client, remote):
    _, calls, _, _ = remote
    owner, _ = await signup(client)
    other, account = await signup(client)
    workspace = await org(client, owner)
    await _connect(client, owner, register=False)
    await _connect(client, other)
    endpoint = workspace + "/issue-import/preview"
    assert (await client.post(endpoint, headers=owner, json=BODY)).is_client_error
    assert (await client.post(endpoint, headers=other, json=BODY)).status_code in (403, 404)
    assert not calls
    await _post(client, owner, SCM + "/repos", {"project_id": BODY["project_id"]})
    owner_preview = await _preview(client, owner, workspace)
    await invite(client, owner, workspace, other, account)
    member_preview = await _preview(client, other, workspace)
    confirm = workspace + "/issue-import/confirm"
    copied = await client.post(confirm, headers=other, json=_confirmation(owner_preview["snapshot"], 1))
    assert copied.is_client_error
    async with SessionLocal.begin() as db:
        await db.execute(update(Membership).where(
            Membership.workspace_id == UUID(workspace.rsplit("/", 1)[1]),
            Membership.user_id == UUID(account["id"]),
        ).values(role="guest"))
    checked = len(calls)
    assert (await client.post(endpoint, headers=other, json=BODY)).status_code in (403, 404)
    assert (await client.post(confirm, headers=other, json=_confirmation(member_preview["snapshot"], 1))).status_code in (403, 404)
    assert (await client.delete(workspace + "/members/" + account["id"], headers=owner)).is_success
    assert (await client.post(confirm, headers=other, json=_confirmation(member_preview["snapshot"], 1))).status_code in (403, 404)
    assert len(calls) == checked
    assert await rows(client, owner, workspace + "/records") == []


async def test_stale_preview_or_lost_provider_access_cannot_write(client, remote):
    source, _, denied, _ = remote
    user, _ = await signup(client)
    workspace = await personal(client, user)
    other_workspace = await org(client, user)
    await _connect(client, user)
    preview = await _preview(client, user, workspace)
    confirm = workspace + "/issue-import/confirm"
    payload = _confirmation(preview["snapshot"], 1)
    invalid = await client.post(confirm, headers=user, json=_confirmation(preview["snapshot"], 99))
    assert invalid.is_client_error
    assert (await client.post(other_workspace + "/issue-import/confirm", headers=user, json=payload)).is_client_error
    denied.add(True)
    assert (await client.post(confirm, headers=user, json=payload)).status_code in (403, 404, 502)
    denied.clear()
    source[0]["description"] = "미리보기 이후 수정됨"
    assert (await client.post(confirm, headers=user, json=payload)).status_code == 409
    assert await rows(client, user, workspace + "/records") == []
    assert await rows(client, user, other_workspace + "/records") == []


async def test_import_history_survives_disconnect_and_partitions_source_and_workspace(client, remote):
    _, _, _, switch = remote
    user, _ = await signup(client)
    workspace = await personal(client, user)
    second_workspace = await org(client, user)
    await _connect(client, user)

    async def copy(destination, provider):
        preview = await _preview(client, user, destination)
        assert preview["provider"] == provider and not preview["items"][0]["imported"]
        result = await _post(client, user, destination + "/issue-import/confirm",
                             _confirmation(preview["snapshot"], 1))
        assert (result["created"], result["skipped"]) == (1, 0)

    await copy(workspace, "gitlab")
    await copy(second_workspace, "gitlab")
    [original] = await rows(client, user, workspace + "/records")
    assert (await client.delete(SCM + "/repos/33", headers=user)).is_success
    assert (await client.delete(SCM + "/credential", headers=user)).is_success
    assert await rows(client, user, workspace + "/records") == [original]
    await _connect(client, user)
    assert (await _preview(client, user, workspace))["items"][0]["imported"]
    await switch({**LAB, "scm_base_url": "https://another.example.invalid"})
    await _connect(client, user, {**LAB, "scm_base_url": "https://another.example.invalid"})
    await copy(workspace, "gitlab")
    await switch(HUB)
    await _connect(client, user, HUB)
    await copy(workspace, "github")
    assert len(await rows(client, user, workspace + "/records")) == 3


async def test_import_selection_is_atomic_and_rejects_untrusted_fields(client, remote, monkeypatch):
    source, calls, _, _ = remote
    user, _ = await signup(client)
    workspace = await personal(client, user)
    await _connect(client, user)
    preview = await _preview(client, user, workspace)
    url = workspace + "/issue-import/confirm"
    payload = _confirmation(preview["snapshot"], 1, 2)
    for extra in ({"title": "browser value"}, {"visibility": "organization"}, {"iids": [1, 1]},
                  {"iids": []}, {"iids": [True]}, {"project_id": "33/other"}, {"page": 0}):
        assert (await client.post(url, headers=user, json={**payload, **extra})).status_code == 422
    monkeypatch.setattr(get_settings(), "scm_enabled", False)
    assert (await client.post(url, headers=user, json=payload)).status_code == 403
    assert len(calls) == 1
    monkeypatch.setattr(get_settings(), "scm_enabled", True)
    source[1]["project_id"] = 34
    assert (await client.post(url, headers=user, json=payload)).status_code == 502
    source[1]["project_id"] = 33
    assert (await client.post(url, headers=user, json={**payload, "iids": [1, 99]})).status_code == 409
    assert not await rows(client, user, workspace + "/records")
    assert await _post(client, user, url, payload) == {"created": 2, "skipped": 0}
    assert await _post(client, user, url, payload) == {"created": 0, "skipped": 2}
    assert len(await rows(client, user, workspace + "/records")) == 2


async def test_disconnect_during_provider_request_invalidates_confirm(client, remote, monkeypatch):
    user, _ = await signup(client)
    workspace = await personal(client, user)
    await _connect(client, user)
    preview = await _preview(client, user, workspace)
    original = GitLabProvider.list_issues

    async def disconnect(provider, pat, **kwargs):
        data = await original(provider, pat, **kwargs)
        assert (await client.delete(SCM + "/credential", headers=user)).is_success
        return data

    monkeypatch.setattr(GitLabProvider, "list_issues", disconnect)
    response = await client.post(workspace + "/issue-import/confirm", headers=user,
                                 json=_confirmation(preview["snapshot"], 1))
    assert response.status_code == 409
    assert not await rows(client, user, workspace + "/records")
