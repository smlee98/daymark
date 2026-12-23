"""GitHub.com read-only SCM adapter. The PAT is sent only to api.github.com."""

import re
from urllib.parse import parse_qs, urlsplit

import httpx

from app.services.scm.base import ScmError, ScmProvider

_WEB = "https://github.com"
_API = "https://api.github.com"
_PART = r"[A-Za-z0-9_.-]+"


def _invalid_response():
    return ScmError(502, "GitHub 응답 형식을 확인할 수 없습니다.")


def _web_url(value):
    if isinstance(value, str) and value.startswith(_WEB + "/"):
        return value
    return None


def _contains(search, *fields):
    needle = (search or "").strip().casefold()
    return not needle or any(isinstance(field, str) and needle in field.casefold() for field in fields)


def _positive_id(value):
    value = str(value)
    if not re.fullmatch(r"[1-9][0-9]{0,19}", value):
        raise ScmError(400, "GitHub 식별자가 올바르지 않습니다.")
    return value


class GitHubProvider(ScmProvider):
    def __init__(self, base_url: str):
        super().__init__(base_url)
        if self.base_url != _WEB:
            raise ScmError(400, "GitHub 연동 주소는 https://github.com만 지원합니다.")

    async def _request(self, pat, path, *, params=None):
        headers = {
            "Authorization": f"Bearer {pat}",
            "Accept": "application/vnd.github+json",
            "X-GitHub-Api-Version": "2022-11-28",
        }
        try:
            async with httpx.AsyncClient(timeout=15, follow_redirects=False, trust_env=False) as client:
                response = await client.get(_API + path, headers=headers, params=params)
        except (httpx.HTTPError, UnicodeError):
            raise ScmError(0, "GitHub에 연결할 수 없습니다.") from None
        match response.status_code:
            case 401:
                raise ScmError(401, "GitHub PAT가 유효하지 않거나 만료되었습니다.")
            case 403 | 429:
                if response.status_code == 429 or response.headers.get("x-ratelimit-remaining") == "0":
                    raise ScmError(429, "GitHub 요청 한도를 초과했습니다. 잠시 후 다시 시도하세요.")
                raise ScmError(403, "GitHub 토큰 또는 저장소 접근 권한을 확인하세요.")
            case 404:
                raise ScmError(404, "GitHub 대상을 찾을 수 없거나 접근 권한이 없습니다.")
        if not response.is_success:
            raise ScmError(502, "GitHub 요청을 완료하지 못했습니다.")
        return response

    @staticmethod
    def _json(response, expected):
        try:
            data = response.json()
        except ValueError:
            raise _invalid_response() from None
        if not isinstance(data, expected) or (expected is list and any(not isinstance(row, dict) for row in data)):
            raise _invalid_response()
        return data

    @staticmethod
    def _page(response, items, page):
        # Extract only a page number from a same-origin Link. Never request that URL.
        def number_for(rel):
            try:
                url = urlsplit(response.links.get(rel, {}).get("url", ""))
                pages = parse_qs(url.query).get("page", [])
                if url.scheme == "https" and url.netloc == "api.github.com" and len(pages) == 1:
                    value = pages[0]
                    if re.fullmatch(r"[1-9][0-9]{0,9}", value) and int(value) >= page:
                        return int(value)
            except ValueError:
                pass
            return None
        next_page = number_for("next")
        return {"items": items, "next_page": next_page if next_page != page else None,
                "total_pages": number_for("last"), "page": page}

    @staticmethod
    def _project(data):
        return {
            "id": _positive_id(data.get("id")),
            "path": data.get("full_name"),
            "name": data.get("name"),
            "web_url": _web_url(data.get("html_url")),
            # GitHub's open_issues_count includes pull requests, so don't display it as issues.
            "open_issues_count": None,
        }

    @staticmethod
    def _issue(data, project_id=None, full_name=None):
        repo = data.get("repository") or {}
        full_name = full_name or repo.get("full_name")
        iid = data.get("number")
        ms = data.get("milestone") or {}
        people = data.get("assignees") or []
        return {
            "id": data.get("id"), "iid": iid,
            "project_id": _positive_id(repo.get("id")) if project_id is None else project_id,
            "title": data.get("title"), "state": "opened" if data.get("state") == "open" else data.get("state"),
            "labels": [label.get("name") if isinstance(label, dict) else label for label in data.get("labels", [])],
            "milestone": ms.get("title"), "milestone_id": ms.get("id"), "due_date": None,
            "author": (data.get("user") or {}).get("login"),
            "assignees": [p.get("login") for p in people],
            "assignee_ids": [p.get("id") for p in people],
            "assignee_names": [p.get("login") for p in people],
            "web_url": _web_url(data.get("html_url")), "references": f"{full_name}#{iid}" if full_name and iid else None,
            "description": data.get("body"), "created_at": data.get("created_at"), "updated_at": data.get("updated_at"),
        }

    async def whoami(self, pat):
        data = self._json(await self._request(pat, "/user"), dict)
        if not data.get("login") or not data.get("id"):
            raise _invalid_response()
        return {"id": data["id"], "username": data["login"], "name": data.get("name"),
                "web_url": _web_url(data.get("html_url"))}

    async def list_projects(self, pat, search=None, page=1, per_page=20):
        response = await self._request(pat, "/user/repos", params={
            "sort": "updated", "direction": "desc", "page": page, "per_page": per_page,
        })
        items = [self._project(p) for p in self._json(response, list) if _contains(search, p.get("full_name"), p.get("name"))]
        return self._page(response, items, page)

    async def get_project(self, pat, project_id):
        numeric_id = _positive_id(project_id)
        result = self._project(self._json(await self._request(pat, f"/repositories/{numeric_id}"), dict))
        if result["id"] != numeric_id:
            raise _invalid_response()
        return result

    async def _resolve(self, pat, project_id):
        full_name = (await self.get_project(pat, project_id))["path"]
        if not isinstance(full_name, str) or not re.fullmatch(f"{_PART}/{_PART}", full_name):
            raise _invalid_response()
        if any(part in (".", "..") for part in full_name.split("/")):
            raise _invalid_response()
        return full_name

    async def list_issues(self, pat, scope="assigned_to_me", state="opened", project_id=None, search=None,
                          page=1, per_page=20):
        params = {"page": page, "per_page": per_page, "sort": "updated", "direction": "desc",
                  "state": {"opened": "open", "closed": "closed", "all": "all"}.get(state, "open")}
        full_name = await self._resolve(pat, project_id) if project_id else None
        if full_name is None:
            params["filter"] = {"assigned_to_me": "assigned", "created_by_me": "created", "all": "all"}.get(scope, "assigned")
        response = await self._request(pat, f"/repos/{full_name}/issues" if full_name else "/issues", params=params)
        items = [self._issue(d, project_id, full_name) for d in self._json(response, list)
                 if "pull_request" not in d and _contains(search, d.get("title"), d.get("body"))]
        return self._page(response, items, page)

    async def get_issue(self, pat, project_id, issue_iid):
        iid = _positive_id(issue_iid)
        full_name = await self._resolve(pat, project_id)
        data = self._json(await self._request(pat, f"/repos/{full_name}/issues/{iid}"), dict)
        if "pull_request" in data:
            raise ScmError(404, "GitHub 이슈를 찾을 수 없습니다.")
        return self._issue(data, project_id, full_name)

    async def list_notes(self, pat, project_id, issue_iid):
        iid = _positive_id(issue_iid)
        full_name = await self._resolve(pat, project_id)
        path = f"/repos/{full_name}/issues/{iid}"
        if "pull_request" in self._json(await self._request(pat, path), dict):
            raise ScmError(404, "GitHub 이슈를 찾을 수 없습니다.")
        response = await self._request(pat, path + "/comments", params={"per_page": 100})
        return [{"id": n.get("id"), "author": (n.get("user") or {}).get("login"),
                 "body": n.get("body"), "system": False, "created_at": n.get("created_at")}
                for n in self._json(response, list)]

    async def list_milestones(self, pat, project_id, state=None):
        full_name = await self._resolve(pat, project_id)
        params = {"per_page": 100, "state": {"active": "open", "closed": "closed"}.get(state, "all")}
        response = await self._request(pat, f"/repos/{full_name}/milestones", params=params)
        return {"items": [
            {"id": m.get("id"), "iid": m.get("number"), "title": m.get("title"),
             "description": m.get("description"), "state": "active" if m.get("state") == "open" else m.get("state"),
             "due_date": m["due_on"][:10] if m.get("due_on") else None, "start_date": None,
             "web_url": _web_url(m.get("html_url"))}
            for m in self._json(response, list)
        ]}

    async def _unsupported(self, *args, **kwargs):
        raise ScmError(400, "GitHub 연동은 저장소·이슈·마일스톤 읽기만 지원합니다.")

    list_members = create_issue = update_issue = comment_issue = upsert_milestone = _unsupported
    list_wiki = get_wiki = upsert_wiki = list_hooks = create_hook = delete_hook = _unsupported
