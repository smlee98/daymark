"""애플리케이션 설정 (환경변수 기반).

pydantic-settings가 환경변수(대소문자 무시)에서 값을 읽는다. 컨테이너에서는
docker-compose의 env_file(.env)로 주입된 실제 환경변수가 우선한다.
"""

import re
from functools import lru_cache
from typing import Literal
from urllib.parse import urlsplit

from pydantic import Field, field_validator
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", extra="ignore", hide_input_in_errors=True)

    # --- Database ---
    database_url: str = (
        "postgresql+asyncpg://workmgr:change-me-please@db:5432/work_manager"
    )

    # --- App security ---
    # Fernet(토큰 암호화) / HMAC(토큰 조회) / JWT 서명에 사용. 32자 이상 권장.
    app_secret: str = "dev-insecure-secret-change-me"

    # --- Root admin bootstrap (최초 1회 생성, Phase 1) ---
    root_admin_name: str = "관리자"
    root_admin_pin: str = ""
    root_admin_login_id: str = ""
    root_admin_password: str = ""
    setup_token: str = Field(default="", repr=False)

    # Optional web clients. An incomplete pair leaves that provider disabled.
    social_providers: str = "google,github"
    social_google_client_id: str = ""
    social_google_client_secret: str = Field(default="", repr=False)
    social_github_client_id: str = ""
    social_github_client_secret: str = Field(default="", repr=False)
    social_microsoft_client_id: str = ""
    social_microsoft_client_secret: str = Field(default="", repr=False)

    registration_mode: Literal["open", "invite", "closed"] = "open"
    legacy_login_enabled: bool = True
    legacy_registration_enabled: bool = False

    # --- Optional integrations ---
    scm_enabled: bool = True
    llm_enabled: bool = True
    mcp_enabled: bool = True
    llm_base_url: str = ""
    llm_provider: Literal["openai", "ollama"] = "openai"
    llm_api_key: str = Field("", repr=False, exclude=True)
    llm_allow_report_data: bool = False
    llm_default_model: str = ""
    report_schedule_mode: Literal["off", "basic", "ai"] = "off"
    report_weekly_hour: int = Field(18, ge=0, le=23)
    report_monthly_hour: int = Field(21, ge=0, le=23)
    report_template: Literal["standard", "brief"] = "standard"

    # --- Optional workspace notification delivery (installation only) ---
    notify_smtp_host: str = ""
    notify_smtp_port: int = Field(587, ge=1, le=65535)
    notify_smtp_from: str = Field("", repr=False, exclude=True)
    notify_smtp_username: str = Field("", repr=False, exclude=True)
    notify_smtp_password: str = Field("", repr=False, exclude=True)
    notify_webhook_url: str = Field("", repr=False, exclude=True)

    # --- Business timezone ---
    tz_business: str = "Asia/Seoul"

    # --- Networking ---
    public_base_url: str = "http://localhost:14500"
    public_api_url: str | None = None

    # --- MCP 안내문(가이드) 보관 파일 ---
    # MCP 업무기록 안내문은 DB가 아니라 MCP 서버가 메모리로 들고 있고, UI 수정 시 즉시 반영한다.
    # 재시작에도 유지되도록 이 파일에 저장한다(없으면 코드 기본값 사용). 운영은 /data 볼륨 권장.
    mcp_guide_file: str = "/data/mcp_guide.txt"
    mcp_git_guide_file: str = "/data/mcp_guide_git.txt"

    @field_validator("public_api_url")
    @classmethod
    def validate_public_api_url(cls, value: str | None) -> str | None:
        if value is None or not value.strip():
            return None
        url = value.strip()
        parts = urlsplit(url)
        # This URL appears in copyable CLI commands. Restrict it to a plain origin/path.
        if (
            parts.scheme not in ("http", "https")
            or not parts.hostname
            or not re.fullmatch(r"[A-Za-z0-9.\[\]:-]+", parts.netloc)
            or not re.fullmatch(r"[A-Za-z0-9._~/-]*", parts.path)
            or "?" in url
            or "#" in url
            or any(ch.isspace() or ord(ch) < 32 for ch in url)
        ):
            raise ValueError("PUBLIC_API_URL must be a plain HTTP(S) origin and optional path")
        # Accessing port also validates numeric range and syntax.
        if parts.port == 0:
            raise ValueError("PUBLIC_API_URL must not use port 0")
        return url.rstrip("/")


def has_strong_app_secret(settings: Settings) -> bool:
    secret = settings.app_secret.strip()
    return len(secret) >= 32 and secret not in {
        "replace-with-strong-random-secret", "CHANGE_ME_RANDOM_48_CHARS",
    }


def uses_environment_admin(settings: Settings) -> bool:
    return bool(
        settings.root_admin_login_id or settings.root_admin_password
        or (settings.legacy_login_enabled and settings.root_admin_pin not in ("", "000000"))
    )


def wizard_configured(settings: Settings) -> bool:
    return (
        not uses_environment_admin(settings)
        and has_strong_app_secret(settings)
        and 32 <= len(settings.setup_token.strip()) <= 512
        and settings.setup_token == settings.setup_token.strip()
    )


@lru_cache
def get_settings() -> Settings:
    return Settings()
