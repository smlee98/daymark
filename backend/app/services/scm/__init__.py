"""형상관리(SCM) 연동 — 공급자 추상화.

root가 app_settings.scm_type(gitlab|github) + scm_base_url 을 설정하면, get_provider 가
해당 공급자 구현을 돌려준다. 사용자별 PAT는 호출 시 인자로 전달(평문 미저장, 호출 직전 복호화).
GitHub.com은 읽기 전용이다.
"""

from app.services.scm.base import ScmError, ScmProvider
from app.services.scm.gitlab import GitLabProvider
from app.services.scm.github import GitHubProvider

_PROVIDERS = {
    "gitlab": GitLabProvider,
    "github": GitHubProvider,
}

SUPPORTED = tuple(_PROVIDERS.keys())


def capabilities(kind: str | None) -> list[str]:
    if kind not in SUPPORTED:
        return []
    reads = ["projects", "issues", "notes", "milestones"]
    return reads + ["write", "wiki", "webhooks", "members"] if kind == "gitlab" else reads


def connection_key(kind: str | None, url: str | None) -> str:
    if kind not in SUPPORTED or not url:
        return "disabled"
    return kind + ":" + url.rstrip("/")


def get_provider(scm_type: str | None, base_url: str | None) -> ScmProvider:
    if not scm_type or not base_url:
        raise ScmError(400, "형상관리(SCM)가 설정되지 않았습니다. 관리자에게 문의하세요.")
    cls = _PROVIDERS.get(scm_type)
    if cls is None:
        raise ScmError(400, f"지원하지 않는 형상관리 종류입니다: {scm_type}")
    return cls(base_url)


__all__ = ["ScmError", "ScmProvider", "GitLabProvider", "GitHubProvider", "get_provider", "SUPPORTED"]
