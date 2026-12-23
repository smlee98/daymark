"""SCM 공급자 인터페이스 + 공통 에러.

Phase A(읽기): whoami / list_projects / list_issues / get_issue.
Phase B(쓰기), C(마일스톤·위키)에서 메서드를 확장한다.
"""

from abc import ABC, abstractmethod


class ScmError(Exception):
    """SCM 호출 실패. status=HTTP 코드(0=설정/네트워크), message=사용자에게 보여줄 메시지."""

    def __init__(self, status: int, message: str):
        self.status = status
        self.message = message
        super().__init__(message)


class ScmProvider(ABC):
    def __init__(self, base_url: str):
        self.base_url = base_url.rstrip("/")

    @abstractmethod
    async def whoami(self, pat: str) -> dict:
        """PAT 유효성 검증 + 사용자 정보({id, username, name, web_url})."""

    @abstractmethod
    async def list_projects(self, pat: str, search: str | None = None, page: int = 1, per_page: int = 20) -> dict:
        """접근 가능한 프로젝트 목록. {items, next_page}."""

    @abstractmethod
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
        """이슈 목록. project_id 지정 시 해당 프로젝트, 없으면 전역(scope). {items, next_page}."""

    @abstractmethod
    async def get_issue(self, pat: str, project_id: str, issue_iid: int) -> dict:
        """이슈 단건 상세."""

    @abstractmethod
    async def get_project(self, pat: str, project_id: str) -> dict:
        """프로젝트(레포) 단건 — 등록 시 path/name/web_url 확보용. {id, path, name, web_url}."""

    @abstractmethod
    async def list_members(self, pat: str, project_id: str, query: str | None = None) -> list[dict]:
        """프로젝트 멤버 목록(활성). [{id, username, name, state}]. 담당자 지정용."""

    # ----- 쓰기 (Phase B). PAT 스코프(api)·프로젝트 권한 필요 -----
    @abstractmethod
    async def create_issue(
        self, pat: str, project_id: str, title: str, description: str | None = None, labels: str | None = None,
        assignee_ids: list[int] | None = None, milestone_id: int | None = None, due_date: str | None = None,
    ) -> dict:
        """이슈 생성. labels=콤마문자열, assignee_ids=담당자id, milestone_id=마일스톤id, due_date=YYYY-MM-DD."""

    @abstractmethod
    async def update_issue(
        self,
        pat: str,
        project_id: str,
        issue_iid: int,
        title: str | None = None,
        description: str | None = None,
        labels: str | None = None,
        state_event: str | None = None,
        assignee_ids: list[int] | None = None,
        milestone_id: int | None = None,
        due_date: str | None = None,
    ) -> dict:
        """이슈 수정. state_event: close|reopen, assignee_ids: 담당자, milestone_id: 마일스톤(0=해제), due_date: 마감일(''=해제)."""

    @abstractmethod
    async def comment_issue(self, pat: str, project_id: str, issue_iid: int, body: str) -> dict:
        """이슈에 댓글(note) 추가."""

    @abstractmethod
    async def list_notes(self, pat: str, project_id: str, issue_iid: int) -> list[dict]:
        """이슈 댓글(note) 목록(오래된 순)."""

    # ----- 마일스톤 (Phase C) -----
    @abstractmethod
    async def list_milestones(self, pat: str, project_id: str, state: str | None = None) -> dict:
        """마일스톤 목록. state: active|closed(선택)."""

    @abstractmethod
    async def upsert_milestone(
        self,
        pat: str,
        project_id: str,
        title: str | None = None,
        description: str | None = None,
        due_date: str | None = None,
        start_date: str | None = None,
        milestone_id: int | None = None,
        state_event: str | None = None,
    ) -> dict:
        """마일스톤 생성(milestone_id 없음) 또는 수정. state_event: activate|close."""

    # ----- 위키 (Phase C) -----
    @abstractmethod
    async def list_wiki(self, pat: str, project_id: str) -> list[dict]:
        """위키 페이지 목록(본문 제외)."""

    @abstractmethod
    async def get_wiki(self, pat: str, project_id: str, slug: str) -> dict:
        """위키 페이지 단건(본문 포함)."""

    @abstractmethod
    async def upsert_wiki(self, pat: str, project_id: str, title: str, content: str, slug: str | None = None) -> dict:
        """위키 페이지 생성(slug 없음) 또는 수정(slug)."""

    # ----- 웹훅 (자동 등록). PAT 스코프 api + 프로젝트 maintainer 권한 필요 -----
    @abstractmethod
    async def list_hooks(self, pat: str, project_id: str) -> list[dict]:
        """프로젝트 웹훅 목록. [{id, url}]. (중복 등록 방지용)."""

    @abstractmethod
    async def create_hook(self, pat: str, project_id: str, url: str, secret: str) -> dict:
        """이슈/노트 이벤트 웹훅 생성(secret=X-Gitlab-Token, SSL 검증 켬). {id, url}."""

    @abstractmethod
    async def delete_hook(self, pat: str, project_id: str, hook_id: int) -> None:
        """웹훅 삭제."""
