"""업무 도메인 스키마 (요약/이슈/목표) + 커서 페이지 응답."""

import datetime as dt
import uuid

from pydantic import BaseModel, ConfigDict, Field, field_validator

from app.models.work import GOAL_STATUSES, ISSUE_PRIORITIES, ISSUE_STATUSES


class _ORM(BaseModel):
    model_config = ConfigDict(from_attributes=True)


# ---------- WorkSummary ----------
class SummaryCreate(BaseModel):
    work_date: dt.date | None = None
    title: str | None = Field(default=None, max_length=200)
    summary: str = Field(min_length=1)
    raw_input: str | None = None


class SummaryUpdate(BaseModel):
    work_date: dt.date | None = None
    title: str | None = None
    summary: str | None = None
    raw_input: str | None = None


class SummaryOut(_ORM):
    id: uuid.UUID
    work_date: dt.date
    title: str | None
    summary: str
    raw_input: str | None
    source: str
    created_at: dt.datetime
    updated_at: dt.datetime


class SummaryPage(BaseModel):
    items: list[SummaryOut]
    next_cursor: str | None = None


# ---------- Issue ----------
class IssueCreate(BaseModel):
    title: str = Field(min_length=1, max_length=300)
    description: str | None = None
    priority: str = "medium"

    @field_validator("priority")
    @classmethod
    def _p(cls, v: str) -> str:
        if v not in ISSUE_PRIORITIES:
            raise ValueError(f"priority must be one of {ISSUE_PRIORITIES}")
        return v


class IssueUpdate(BaseModel):
    title: str | None = None
    description: str | None = None
    status: str | None = None
    priority: str | None = None
    resolution: str | None = None

    @field_validator("status")
    @classmethod
    def _s(cls, v: str | None) -> str | None:
        if v is not None and v not in ISSUE_STATUSES:
            raise ValueError(f"status must be one of {ISSUE_STATUSES}")
        return v

    @field_validator("priority")
    @classmethod
    def _p(cls, v: str | None) -> str | None:
        if v is not None and v not in ISSUE_PRIORITIES:
            raise ValueError(f"priority must be one of {ISSUE_PRIORITIES}")
        return v


class IssueResolve(BaseModel):
    resolution: str = Field(min_length=1)


class IssueOut(_ORM):
    id: uuid.UUID
    title: str
    description: str | None
    status: str
    priority: str
    resolution: str | None
    opened_at: dt.datetime
    resolved_at: dt.datetime | None
    resolved_by_name: str | None = None  # 누가 해결했는지(표시이름, 엔드포인트에서 부착)
    favorite: bool = False  # 중요(★) 여부(목록 엔드포인트에서 부착)
    created_at: dt.datetime
    updated_at: dt.datetime


class IssuePage(BaseModel):
    items: list[IssueOut]
    next_cursor: str | None = None


# ---------- Goal ----------
class GoalCreate(BaseModel):
    title: str = Field(min_length=1, max_length=300)
    description: str | None = None
    target_date: dt.date | None = None


class GoalUpdate(BaseModel):
    title: str | None = None
    description: str | None = None
    target_date: dt.date | None = None
    status: str | None = None
    resolution: str | None = None  # 달성 설명(소유자 편집용)

    @field_validator("status")
    @classmethod
    def _s(cls, v: str | None) -> str | None:
        if v is not None and v not in GOAL_STATUSES:
            raise ValueError(f"status must be one of {GOAL_STATUSES}")
        return v


class GoalComplete(BaseModel):
    resolution: str | None = None  # 어떻게 달성했는지(선택)


class GoalOut(_ORM):
    id: uuid.UUID
    title: str
    description: str | None
    target_date: dt.date | None
    status: str
    resolution: str | None = None
    achieved_at: dt.datetime | None
    achieved_by_name: str | None = None  # 누가 달성 처리했는지(표시이름, 엔드포인트에서 부착)
    favorite: bool = False  # 중요(★) 여부(목록 엔드포인트에서 부착)
    created_at: dt.datetime
    updated_at: dt.datetime


class GoalPage(BaseModel):
    items: list[GoalOut]
    next_cursor: str | None = None
