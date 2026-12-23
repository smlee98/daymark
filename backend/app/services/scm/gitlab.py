"""GitLab 공급자 (REST API v4). 인증: PRIVATE-TOKEN 헤더(사용자 PAT).

base_url 예: https://gitlab.example.com → API 루트는 {base_url}/api/v4
"""

import urllib.parse

import httpx

from app.services.scm.base import ScmError, ScmProvider

_TIMEOUT = 15


class GitLabProvider(ScmProvider):
    @property
    def _api(self) -> str:
        return f"{self.base_url}/api/v4"

    async def _request(self, pat: str, method: str, path: str, **kw):
        headers = {"PRIVATE-TOKEN": pat}
        try:
            async with httpx.AsyncClient(timeout=_TIMEOUT) as c:
                r = await c.request(method, f"{self._api}{path}", headers=headers, **kw)
        except (httpx.HTTPError, UnicodeError) as e:
            raise ScmError(0, f"형상관리 서버에 연결할 수 없습니다: {type(e).__name__}")
        if r.status_code in (401, 403):
            body_msg = ""
            try:
                j = r.json()
                body_msg = j.get("message") or j.get("error") or j.get("error_description") or ""
            except Exception:
                body_msg = (r.text or "")[:160]
            www = r.headers.get("www-authenticate", "")
            scope_issue = "insufficient_scope" in (www + " " + str(body_msg)).lower()
            if r.status_code == 401:
                base = "PAT가 유효하지 않거나 만료되었습니다(토큰 값/만료일 확인)."
            else:
                base = "권한이 없습니다(프로젝트 접근 권한 확인)."
            if scope_issue:
                base += " 토큰 스코프가 부족합니다 — read_api(읽기) 이상 필요."
            raise ScmError(r.status_code, base)
        if r.status_code == 404:
            raise ScmError(404, "대상을 찾을 수 없습니다.")
        if not r.is_success:
            raise ScmError(r.status_code if r.status_code >= 400 else 502, "GitLab 요청을 완료하지 못했습니다.")
        return r

    @staticmethod
    def _next_page(r) -> int | None:
        nxt = r.headers.get("x-next-page")
        return int(nxt) if nxt else None

    @staticmethod
    def _total_pages(r) -> int | None:
        tp = r.headers.get("x-total-pages")
        try:
            return int(tp) if tp else None
        except ValueError:
            return None

    @staticmethod
    def _issue(d: dict) -> dict:
        ms = d.get("milestone") or {}
        return {
            "id": d.get("id"),
            "iid": d.get("iid"),
            "project_id": d.get("project_id"),
            "title": d.get("title"),
            "state": d.get("state"),
            "labels": d.get("labels", []),
            "milestone": ms.get("title"),
            "milestone_id": ms.get("id"),
            "due_date": d.get("due_date"),
            "author": (d.get("author") or {}).get("username"),
            "assignees": [a.get("username") for a in d.get("assignees", [])],
            "assignee_ids": [a.get("id") for a in d.get("assignees", [])],
            "assignee_names": [a.get("name") or a.get("username") for a in d.get("assignees", [])],
            "web_url": d.get("web_url"),
            "references": (d.get("references") or {}).get("full"),
            "description": d.get("description"),
            "created_at": d.get("created_at"),
            "updated_at": d.get("updated_at"),
        }

    async def whoami(self, pat: str) -> dict:
        r = await self._request(pat, "GET", "/user")
        d = r.json()
        return {"id": d.get("id"), "username": d.get("username"), "name": d.get("name"), "web_url": d.get("web_url")}

    async def list_projects(self, pat: str, search: str | None = None, page: int = 1, per_page: int = 20) -> dict:
        params = {"membership": "true", "order_by": "last_activity_at", "per_page": per_page, "page": page}
        if search:
            params["search"] = search
        r = await self._request(pat, "GET", "/projects", params=params)
        items = [
            {
                "id": p.get("id"),
                "path": p.get("path_with_namespace"),
                "name": p.get("name"),
                "web_url": p.get("web_url"),
                "open_issues_count": p.get("open_issues_count"),
            }
            for p in r.json()
        ]
        return {"items": items, "next_page": self._next_page(r), "total_pages": self._total_pages(r), "page": page}

    async def list_issues(
        self,
        pat: str,
        scope: str = "assigned_to_me",
        state: str = "opened",
        project_id: str | None = None,
        search: str | None = None,
        page: int = 1,
        per_page: int = 20,
    ) -> dict:
        params: dict = {"per_page": per_page, "page": page, "order_by": "updated_at", "sort": "desc"}
        if state in ("opened", "closed", "all"):
            params["state"] = state
        if search:
            params["search"] = search
        if project_id:
            path = f"/projects/{project_id}/issues"
        else:
            path = "/issues"
            if scope in ("assigned_to_me", "created_by_me", "all"):
                params["scope"] = scope
        r = await self._request(pat, "GET", path, params=params)
        return {
            "items": [self._issue(d) for d in r.json()],
            "next_page": self._next_page(r),
            "total_pages": self._total_pages(r),
            "page": page,
        }

    async def get_issue(self, pat: str, project_id: str, issue_iid: int) -> dict:
        r = await self._request(pat, "GET", f"/projects/{project_id}/issues/{issue_iid}")
        return self._issue(r.json())

    async def get_project(self, pat: str, project_id: str) -> dict:
        r = await self._request(pat, "GET", f"/projects/{project_id}")
        p = r.json()
        return {
            "id": p.get("id"),
            "path": p.get("path_with_namespace"),
            "name": p.get("name"),
            "web_url": p.get("web_url"),
            "open_issues_count": p.get("open_issues_count"),
        }

    async def list_members(self, pat, project_id, query=None):
        params: dict = {"per_page": 100}
        if query:
            params["query"] = query
        r = await self._request(pat, "GET", f"/projects/{project_id}/members/all", params=params)
        out = []
        for m in r.json():
            # GitLab 멤버 state: active|blocked 등 — 활성만
            if m.get("state") and m.get("state") != "active":
                continue
            out.append({"id": m.get("id"), "username": m.get("username"), "name": m.get("name"), "state": m.get("state")})
        return out

    # ----- 쓰기 -----
    @staticmethod
    def _note(n: dict) -> dict:
        return {
            "id": n.get("id"),
            "author": (n.get("author") or {}).get("username"),
            "body": n.get("body"),
            "system": bool(n.get("system")),
            "created_at": n.get("created_at"),
        }

    async def create_issue(self, pat, project_id, title, description=None, labels=None, assignee_ids=None, milestone_id=None, due_date=None):
        payload: dict = {"title": title}
        if description is not None:
            payload["description"] = description
        if labels:
            payload["labels"] = labels
        if assignee_ids is not None:
            payload["assignee_ids"] = assignee_ids
        if milestone_id is not None:
            payload["milestone_id"] = milestone_id
        if due_date is not None:
            payload["due_date"] = due_date
        r = await self._request(pat, "POST", f"/projects/{project_id}/issues", json=payload)
        return self._issue(r.json())

    async def update_issue(self, pat, project_id, issue_iid, title=None, description=None, labels=None, state_event=None, assignee_ids=None, milestone_id=None, due_date=None):
        payload: dict = {}
        if title is not None:
            payload["title"] = title
        if description is not None:
            payload["description"] = description
        if labels is not None:
            payload["labels"] = labels
        if state_event is not None:
            payload["state_event"] = state_event  # close | reopen
        if assignee_ids is not None:
            payload["assignee_ids"] = assignee_ids
        if milestone_id is not None:
            payload["milestone_id"] = milestone_id  # 0 = 해제
        if due_date is not None:
            payload["due_date"] = due_date  # "" = 해제
        if not payload:
            raise ScmError(400, "변경할 내용이 없습니다.")
        r = await self._request(pat, "PUT", f"/projects/{project_id}/issues/{issue_iid}", json=payload)
        return self._issue(r.json())

    async def comment_issue(self, pat, project_id, issue_iid, body):
        r = await self._request(pat, "POST", f"/projects/{project_id}/issues/{issue_iid}/notes", json={"body": body})
        return self._note(r.json())

    async def list_notes(self, pat, project_id, issue_iid):
        r = await self._request(
            pat, "GET", f"/projects/{project_id}/issues/{issue_iid}/notes",
            params={"sort": "asc", "order_by": "created_at", "per_page": 100},
        )
        return [self._note(n) for n in r.json()]

    # ----- 마일스톤 -----
    @staticmethod
    def _milestone(m: dict) -> dict:
        return {
            "id": m.get("id"),
            "iid": m.get("iid"),
            "title": m.get("title"),
            "description": m.get("description"),
            "state": m.get("state"),
            "due_date": m.get("due_date"),
            "start_date": m.get("start_date"),
            "web_url": m.get("web_url"),
        }

    async def list_milestones(self, pat, project_id, state=None):
        params: dict = {"per_page": 100}
        if state in ("active", "closed"):
            params["state"] = state
        r = await self._request(pat, "GET", f"/projects/{project_id}/milestones", params=params)
        return {"items": [self._milestone(m) for m in r.json()]}

    async def upsert_milestone(self, pat, project_id, title=None, description=None, due_date=None, start_date=None, milestone_id=None, state_event=None):
        payload: dict = {}
        if title is not None:
            payload["title"] = title
        if description is not None:
            payload["description"] = description
        if due_date is not None:
            payload["due_date"] = due_date
        if start_date is not None:
            payload["start_date"] = start_date
        if state_event is not None:
            payload["state_event"] = state_event  # activate | close
        if milestone_id:
            if not payload:
                raise ScmError(400, "변경할 내용이 없습니다.")
            r = await self._request(pat, "PUT", f"/projects/{project_id}/milestones/{milestone_id}", json=payload)
        else:
            if not title:
                raise ScmError(400, "마일스톤 제목이 필요합니다.")
            r = await self._request(pat, "POST", f"/projects/{project_id}/milestones", json=payload)
        return self._milestone(r.json())

    # ----- 위키 -----
    @staticmethod
    def _wiki(w: dict) -> dict:
        return {"slug": w.get("slug"), "title": w.get("title"), "format": w.get("format"), "content": w.get("content")}

    async def list_wiki(self, pat, project_id):
        r = await self._request(pat, "GET", f"/projects/{project_id}/wikis", params={"with_content": "false"})
        return [self._wiki(w) for w in r.json()]

    async def get_wiki(self, pat, project_id, slug):
        r = await self._request(pat, "GET", f"/projects/{project_id}/wikis/{urllib.parse.quote(slug, safe='')}")
        return self._wiki(r.json())

    async def upsert_wiki(self, pat, project_id, title, content, slug=None):
        payload = {"title": title, "content": content}
        if slug:
            r = await self._request(pat, "PUT", f"/projects/{project_id}/wikis/{urllib.parse.quote(slug, safe='')}", json=payload)
        else:
            r = await self._request(pat, "POST", f"/projects/{project_id}/wikis", json=payload)
        return self._wiki(r.json())

    # ----- 웹훅 (자동 등록, PAT 스코프 api + 프로젝트 maintainer 권한 필요) -----
    async def list_hooks(self, pat, project_id):
        r = await self._request(pat, "GET", f"/projects/{project_id}/hooks")
        return [{"id": h.get("id"), "url": h.get("url")} for h in r.json()]

    async def create_hook(self, pat, project_id, url, secret):
        payload = {
            "url": url,
            "token": secret,
            "issues_events": True,
            "note_events": True,
            "push_events": False,
            "enable_ssl_verification": True,
        }
        r = await self._request(pat, "POST", f"/projects/{project_id}/hooks", json=payload)
        h = r.json()
        return {"id": h.get("id"), "url": h.get("url")}

    async def delete_hook(self, pat, project_id, hook_id):
        await self._request(pat, "DELETE", f"/projects/{project_id}/hooks/{hook_id}")
