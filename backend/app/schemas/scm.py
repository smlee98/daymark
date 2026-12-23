"""SCM(형상관리) 연동 스키마."""

from pydantic import BaseModel


class ScmSettingsOut(BaseModel):
    scm_type: str | None = None
    scm_base_url: str | None = None
    supported: list[str] = []


class ScmSettingsUpdate(BaseModel):
    scm_type: str | None = None  # gitlab|github|None(연동 해제)
    scm_base_url: str | None = None


class ScmCredentialIn(BaseModel):
    pat: str
    scm_type: str
    base_url: str


class ScmCredentialOut(BaseModel):
    capabilities: list[str]
    connected: bool
    valid: bool = True  # 저장된 PAT가 현재 공급자에서 유효한지(실시간 검증)
    error: str | None = None  # 무효 시 사유
    username: str | None = None
    scm_type: str | None = None
    base_url: str | None = None
    configured: bool = False  # root가 플랫폼/주소를 설정했는지
    identity_changed: bool = False  # 교체한 PAT의 사용자가 이전과 다른 경우
