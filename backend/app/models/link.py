"""항목 간 연결(매핑) 모델. 요약/이슈/목표를 임의로 무방향 연결(선택적)."""

import datetime as dt
import uuid

from sqlalchemy import DateTime, ForeignKey, String, UniqueConstraint
from sqlalchemy.dialects.postgresql import UUID
from sqlalchemy.orm import Mapped, mapped_column

from app.core.timezone import now_utc
from app.db import Base

LINK_KINDS = ("summary", "issue", "goal")


class WorkLink(Base):
    __tablename__ = "work_links"
    __table_args__ = (
        UniqueConstraint("user_id", "a_kind", "a_id", "b_kind", "b_id", name="uq_work_link"),
    )

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    user_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"), index=True, nullable=False
    )
    # 무방향: (a_kind,a_id) <= (b_kind,b_id) 정렬 저장으로 중복 방지
    a_kind: Mapped[str] = mapped_column(String(10), nullable=False)
    a_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), nullable=False)
    b_kind: Mapped[str] = mapped_column(String(10), nullable=False)
    b_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), nullable=False)
    created_at: Mapped[dt.datetime] = mapped_column(DateTime(timezone=True), default=now_utc, nullable=False)
