"""관리자 API 스키마."""

import datetime as dt
import uuid

from pydantic import BaseModel, ConfigDict

from app.schemas.work import GoalOut, IssueOut, SummaryOut


class AdminUserRow(BaseModel):
    id: uuid.UUID
    login_id: str | None
    display_name: str
    name: str
    role: str
    status: str
    created_at: dt.datetime
    last_active_at: dt.datetime | None
    mcp_opted_in: bool
    summaries_total: int
    open_issues: int
    active_goals: int


class DashboardRow(BaseModel):
    user_id: uuid.UUID
    display_name: str
    role: str
    summaries: int
    issues_opened: int
    issues_resolved: int
    goals_set: int
    goals_achieved: int
    last_active_at: dt.datetime | None


class DashboardOut(BaseModel):
    period_type: str
    period_start: dt.date
    period_end: dt.date
    rows: list[DashboardRow]


class RoleStatusUpdate(BaseModel):
    role: str | None = None
    status: str | None = None


class TokenOut(BaseModel):
    token: str
    display_name: str


class UserWorkOut(BaseModel):
    period_start: dt.date
    period_end: dt.date
    summaries: list[SummaryOut]
    issues: list[IssueOut]
    goals: list[GoalOut]


class AuditRow(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    actor_name: str | None
    action: str
    target: str | None
    detail: str | None
    ip: str | None
    created_at: dt.datetime


class AuditPage(BaseModel):
    items: list[AuditRow]
    next_cursor: str | None = None
