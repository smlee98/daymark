"""보고서/설정 스키마."""

import datetime as dt
import uuid
from typing import Literal

from pydantic import BaseModel


class ReportOptions(BaseModel):
    provider: Literal["openai", "ollama"]
    allow_report_data: bool
    ai_ready: bool
    schedule_mode: Literal["off", "basic", "ai"]
    weekly_hour: int
    monthly_hour: int
    template: Literal["standard", "brief"]


class SettingsOut(BaseModel):
    report_options: ReportOptions
    default_model: str | None = None
    report_prompt: str | None = None  # 비어 있으면 코드 기본 프롬프트 사용
    report_prompt_is_default: bool = True


class SettingsUpdate(BaseModel):
    default_model: str | None = None
    report_prompt: str | None = None


# ── MCP 서버 관리(안내문은 DB가 아닌 MCP 서버 메모리+파일) ──
class McpStatusOut(BaseModel):
    enabled: bool
    work_guide: str
    work_is_default: bool
    git_guide: str
    git_is_default: bool


class McpGuideUpdate(BaseModel):
    kind: str  # work | git
    guide: str


class McpGuideReset(BaseModel):
    kind: str  # work | git


class McpEnabledUpdate(BaseModel):
    enabled: bool


class ModelsOut(BaseModel):
    models: list[str]
    default_model: str | None = None


class GenerateReportIn(BaseModel):
    user_id: uuid.UUID
    period_type: str  # daily | weekly | monthly
    period_start: dt.date  # 기간 내 임의 날짜(서버에서 경계로 정규화)
    force: bool = False
    template: Literal["standard", "brief"] | None = None


class ReportOut(BaseModel):
    id: uuid.UUID
    user_id: uuid.UUID
    period_type: str
    period_start: dt.date
    period_end: dt.date
    content_md: str
    model: str
    generated_at: dt.datetime
    has_docx: bool
