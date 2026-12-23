"""Provider identity, not a numeric project id, owns each Git connection."""
from tests.test_accounts import signup


async def test_scm_switch_isolates_tokens_repos_and_links(client, root_headers, monkeypatch):
    from app.config import get_settings
    from app.services.scm import GitHubProvider, GitLabProvider
    monkeypatch.setattr(get_settings(), "scm_enabled", True)
    user, _ = await signup(client)
    calls = []

    async def who(self, pat):
        calls.append((self.base_url, pat))
        return {"username": "someone"}

    async def repo(self, pat, project_id):
        calls.append((self.base_url, pat))
        return {"id": 33, "name": self.base_url, "path": "demo/repo"}

    for cls in (GitLabProvider, GitHubProvider):
        monkeypatch.setattr(cls, "whoami", who)
        monkeypatch.setattr(cls, "get_project", repo)
    admin = "/api/admin/scm/settings"
    api = "/api/me/scm/"
    lab = {"scm_type": "gitlab", "scm_base_url": "https://lab.example"}
    hub = {"scm_type": "github", "scm_base_url": "https://github.com"}

    async def switch(config):
        response = await client.put(admin, headers=root_headers, json=config)
        assert response.status_code == 200
        assert "github" in response.json()["supported"]

    async def get(path):
        result = await client.get(api + path, headers=user)
        result.raise_for_status()
        return result.json()

    async def connect(config, token):
        response = await client.post(api + "credential", headers=user, json={
            "pat": token, "scm_type": config["scm_type"], "base_url": config["scm_base_url"]})
        assert response.status_code == 200 and token not in response.text
        repo = await client.post(api + "repos", headers=user, json={"project_id": "33"})
        assert repo.json()["name"] == config["scm_base_url"]

    old = (await client.get(admin, headers=root_headers)).json()
    try:
        assert (await client.put(admin, headers=root_headers, json={**hub, "scm_base_url": "https://other.test"})).status_code == 400
        assert (await client.put(admin, headers=user, json=hub)).status_code == 403
        await switch(lab)
        invalid = await client.post(api + "credential", headers=user, json={"pat": "never-echo-this"})
        assert invalid.status_code == 422 and "never-echo-this" not in invalid.text
        await connect(lab, "lab-only")
        issue = (await client.post("/api/issues", headers=user, json={"title": "Scoped"})).json()
        link = {"kind": "issue", "item_id": issue["id"], "project_id": "33"}
        response = await client.post(api + "links", headers=user, json=link)
        response.raise_for_status()
        link_id = response.json()["link_id"]
        path = "links?kind=issue&item_id=" + issue["id"]
        await switch(hub)
        assert not (await get("credential"))["connected"]
        assert not (await get("repos"))["items"]
        assert not (await get(path))["items"]
        assert not (await client.get("/api/features", headers=user)).json()["scm"]["connected"]
        stale = await client.post(api + "credential", headers=user, json={
            "pat": "stale", "scm_type": "gitlab", "base_url": lab["scm_base_url"]})
        assert stale.status_code == 409
        await connect(hub, "hub-only")
        assert (await get("credential"))["capabilities"] == ["projects", "issues", "notes", "milestones"]
        assert (await client.get("/api/features", headers=user)).json()["scm"]["scm_type"] == "github"
        assert (await client.get("/api/admin/scm/webhook", headers=root_headers)).is_error
        assert (await client.post("/api/scm/webhook", json={})).is_error
        assert (await client.post(api + "issues", headers=user, json={"project_id":"33","title":"No"})).is_error
        assert (await client.delete(api + "links/" + link_id, headers=user)).status_code == 404
        assert (await client.delete(api + "repos/33", headers=user)).status_code == 204
        assert (await client.delete(api + "credential", headers=user)).status_code == 204
        assert not (await get("credential"))["connected"]
        await switch({**lab, "scm_base_url": "https://another.example"})
        assert not (await get("credential"))["connected"]
        await switch(lab)
        assert (await get("credential"))["connected"]
        assert (await get("repos?verify=true"))["items"][0]["accessible"]
        assert (await get(path))["items"][0]["link_id"] == link_id
        assert set(calls) == {("https://lab.example", "lab-only"), ("https://github.com", "hub-only")}
    finally:
        await switch({key: old[key] for key in lab})


async def test_gitlab_transport_does_not_echo_remote_errors(monkeypatch):
    import httpx
    import pytest
    from app.services.scm import GitLabProvider, ScmError

    client = httpx.AsyncClient
    calls = []

    def reply(request):
        calls.append(request)
        assert request.headers["PRIVATE-TOKEN"] == "private-example"
        assert request.url.host == "lab.example"
        if request.url.path.endswith("/user"):
            return httpx.Response(200, json={"id": 1, "username": "lab"})
        return httpx.Response(403, json={"message": "private-example"})

    monkeypatch.setattr(httpx, "AsyncClient", lambda **kwargs: client(transport=httpx.MockTransport(reply), **kwargs))
    provider = GitLabProvider("https://lab.example/")
    assert (await provider.whoami("private-example"))["username"] == "lab"
    with pytest.raises(ScmError) as error:
        await provider.get_project("private-example", "33")
    assert "private-example" not in error.value.message
    assert len(calls) == 2
