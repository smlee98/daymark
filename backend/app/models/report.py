"""보고서 캐시 + 앱 설정 모델."""

import datetime as dt
import uuid

from sqlalchemy import (
    Boolean,
    Date,
    DateTime,
    ForeignKey,
    Integer,
    LargeBinary,
    String,
    Text,
    UniqueConstraint,
    text,
)
from sqlalchemy.dialects.postgresql import UUID
from sqlalchemy.orm import Mapped, mapped_column

from app.core.timezone import now_utc
from app.db import Base


class Report(Base):
    __tablename__ = "reports"
    __table_args__ = (
        UniqueConstraint("user_id", "period_type", "period_start", name="uq_report_key"),
    )

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    user_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"), index=True, nullable=False
    )
    period_type: Mapped[str] = mapped_column(String(20), nullable=False)
    period_start: Mapped[dt.date] = mapped_column(Date, nullable=False)
    period_end: Mapped[dt.date] = mapped_column(Date, nullable=False)
    content_md: Mapped[str] = mapped_column(Text, nullable=False)
    model: Mapped[str] = mapped_column(String(100), nullable=False)
    docx: Mapped[bytes | None] = mapped_column(LargeBinary, nullable=True)
    generated_at: Mapped[dt.datetime] = mapped_column(
        DateTime(timezone=True), default=now_utc, nullable=False
    )


class AppSettings(Base):
    __tablename__ = "app_settings"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, default=1)
    default_model: Mapped[str | None] = mapped_column(String(100), nullable=True)
    # 보고서 작성 시스템 프롬프트(관리자 UI 편집). 비어 있으면 코드 기본 프롬프트 사용.
    report_prompt: Mapped[str | None] = mapped_column(Text, nullable=True)
    # 형상관리(SCM) 연동 — root 설정.
    scm_type: Mapped[str | None] = mapped_column(String(20), nullable=True)
    scm_base_url: Mapped[str | None] = mapped_column(String(300), nullable=True)
    # MCP 사용중지 토글(멀티워커 일관성 위해 DB 보관). True=사용, False=일시중지.
    mcp_enabled: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=True, server_default=text("true")
    )
    # GitLab 웹훅(직접 할당/멘션 알림). 시크릿=X-Gitlab-Token 검증, url=우리 수신 주소.
    scm_webhook_source: Mapped[str | None] = mapped_column(String(300), nullable=True)
    scm_webhook_secret: Mapped[str | None] = mapped_column(Text, nullable=True)
    scm_webhook_url: Mapped[str | None] = mapped_column(Text, nullable=True)
    # 보고서 자동생성 스케줄러가 마지막으로 실행한 기간 앵커(주=월요일, 월=1일).
    # 멀티워커에서 한 워커만 실행하도록 원자적 UPDATE 클레임에 사용.
    last_weekly_report_anchor: Mapped[dt.date | None] = mapped_column(Date, nullable=True)
    last_monthly_report_anchor: Mapped[dt.date | None] = mapped_column(Date, nullable=True)
    updated_at: Mapped[dt.datetime] = mapped_column(
        DateTime(timezone=True), default=now_utc, onupdate=now_utc, nullable=False
    )
