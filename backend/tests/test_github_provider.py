"""GitHub-specific mappings and fail-closed fixed-host transport (no external calls)."""

import httpx
import pytest

from app.services.scm.base import ScmError
from app.services.scm.github import GitHubProvider


REPO = {"id": 10, "full_name": "owner/private", "name": "private",
        "html_url": "https://github.com/owner/private", "open_issues_count": 50}
ISSUE = {"id": 300, "number": 3, "title": "Issue", "state": "open", "repository": REPO,
         "body": "description", "user": {"login": "author"},
         "assignees": [{"login": "dev", "id": 8}], "labels": [{"name": "enhancement"}]}
PR = {**ISSUE, "number": 4, "pull_request": {"url": "https://api.github.com/repos/owner/private/pulls/4"}}


def fake_http(monkeypatch, handler):
    client = httpx.AsyncClient
    calls = []

    def request(req):
        assert req.url.scheme == "https" and req.url.host == "api.github.com"
        assert req.headers.get("authorization") == "Bearer test-token"
        assert req.method == "GET"
        calls.append(req)
        return handler(req)

    def mocked_client(**kwargs):
        assert kwargs["follow_redirects"] is False
        assert kwargs["trust_env"] is False
        return client(transport=httpx.MockTransport(request), **kwargs)

    monkeypatch.setattr(httpx, "AsyncClient", mocked_client)
    return calls


async def test_mapping_page_scope_and_pull_request_filter(monkeypatch):
    def handler(req):
        url = req.url
        if url.path == "/user":
            return httpx.Response(200, json={"id": 8, "login": "dev", "name": "Dev"})
        if url.path == "/user/repos":
            assert url.params["page"] == "2"
            return httpx.Response(200, json=[REPO, {"id": 11, "full_name": "owner/second"}], headers={
                "Link": '<https://api.github.com/user/repos?page=3>; rel="next", '
                        '<https://api.github.com/user/repos?page=4>; rel="last"',
            })
        assert url.path == "/issues"
        assert url.params["filter"] == "created"
        assert url.params["state"] == "open"
        return httpx.Response(200, json=[ISSUE, PR],
                              headers={"Link": '<https://outside.invalid/issues?page=3>; rel="next"'})

    calls = fake_http(monkeypatch, handler)
    github = GitHubProvider("https://github.com/")
    assert (await github.whoami("test-token"))["username"] == "dev"
    projects = await github.list_projects("test-token", search="PRI", page=2)
    assert projects["next_page"] == 3 and projects["total_pages"] == 4
    assert projects["items"] == [{"id": "10", "path": "owner/private", "name": "private",
                                  "web_url": REPO["html_url"], "open_issues_count": None}]
    issues = await github.list_issues("test-token", scope="created_by_me", search="description")
    assert issues["next_page"] is None
    [issue] = issues["items"]
    assert (issue["project_id"], issue["iid"], issue["state"], issue["references"]) == ("10", 3, "opened", "owner/private#3")
    assert issue["assignee_ids"] == [8] and issue["labels"] == ["enhancement"]
    assert len(calls) == 3


async def test_project_read_notes_and_milestones(monkeypatch):
    def handler(req):
        path = req.url.path
        if path == "/repositories/10":
            data = REPO
        elif path == "/repos/owner/private/issues":
            assert req.url.params["state"] == "all"
            data = [ISSUE, PR]
        elif path.endswith("/issues/3"):
            data = ISSUE
        elif path.endswith("/issues/4"):
            data = PR
        elif path.endswith("/issues/3/comments"):
            data = [{"id": 12, "user": {"login": "author"}, "body": "note"}]
        else:
            assert path == "/repos/owner/private/milestones" and req.url.params["state"] == "open"
            data = [{"id": 99, "number": 4, "title": "v1", "state": "open", "due_on": "2028-02-29T07:00:00Z"}]
        return httpx.Response(200, json=data)

    calls = fake_http(monkeypatch, handler)
    github = GitHubProvider("https://github.com")
    assert len((await github.list_issues("test-token", state="all", project_id="10"))["items"]) == 1
    assert (await github.get_issue("test-token", "10", 3))["iid"] == 3
    assert (await github.list_notes("test-token", "10", 3))[0]["author"] == "author"
    [milestone] = (await github.list_milestones("test-token", "10", "active"))["items"]
    assert (milestone["id"], milestone["iid"], milestone["state"], milestone["due_date"]) == (99, 4, "active", "2028-02-29")
    for get in (github.get_issue, github.list_notes):
        with pytest.raises(ScmError) as failure:
            await get("test-token", "10", 4)
        assert failure.value.status == 404
    assert not any(req.url.path.endswith("/issues/4/comments") for req in calls)


@pytest.mark.parametrize(("status", "expected"), [(302, 502), (401, 401), (403, 403), (404, 404), (429, 429), (502, 502)])
async def test_errors_do_not_disclose_pat_or_follow_redirect(monkeypatch, status, expected):
    calls = fake_http(monkeypatch, lambda _: httpx.Response(status, text="test-token",
                      headers={"Location": "https://outside.invalid"}))
    with pytest.raises(ScmError) as failure:
        await GitHubProvider("https://github.com").whoami("test-token")
    assert failure.value.status == expected
    assert "test-token" not in str(failure.value)
    assert len(calls) == 1


async def test_url_and_unsupported_methods_are_rejected_before_request(monkeypatch):
    calls = fake_http(monkeypatch, lambda _: httpx.Response(200, json=REPO))
    for url in ("http://github.com", "https://github.com:443", "https://github.com@outside.invalid"):
        with pytest.raises(ScmError):
            GitHubProvider(url)
    github = GitHubProvider("https://github.com")
    for id_ in ("../user", "１０", "0"):
        with pytest.raises(ScmError):
            await github.get_project("test-token", id_)
    for name in ("list_members", "create_issue", "update_issue", "comment_issue", "upsert_milestone", "list_wiki",
                 "get_wiki", "upsert_wiki", "list_hooks", "create_hook", "delete_hook"):
        with pytest.raises(ScmError) as failure:
            await getattr(github, name)("test-token", "10")
        assert failure.value.status == 400
    assert calls == []
