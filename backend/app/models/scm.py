"""형상관리(SCM, 예: GitLab) 사용자별 자격증명 모델.

PAT는 평문 저장하지 않고 Fernet 암호화본(pat_enc)만 둔다(D9와 동일 원칙). 사용자·공급자·주소당 1건.
플랫폼 종류/주소는 app_settings(scm_type, scm_base_url, root 설정)에 둔다.
"""

import datetime as dt
import uuid

from sqlalchemy import Boolean, DateTime, ForeignKey, Integer, LargeBinary, String, UniqueConstraint
from sqlalchemy.dialects.postgresql import UUID
from sqlalchemy.orm import Mapped, mapped_column

from app.core.timezone import now_utc
from app.db import Base


class ScmCredential(Base):
    __tablename__ = "scm_credentials"
    __table_args__ = (UniqueConstraint("connection", "user_id", name="uq_scm_credential_user"),)
    connection: Mapped[str] = mapped_column(String(330), server_default="unbound")

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    user_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"), nullable=False
    )
    username: Mapped[str | None] = mapped_column(String(200), nullable=True)  # SCM 표시 사용자명
    pat_enc: Mapped[bytes] = mapped_column(LargeBinary, nullable=False)  # Fernet 암호화 PAT
    created_at: Mapped[dt.datetime] = mapped_column(DateTime(timezone=True), default=now_utc, nullable=False)
    updated_at: Mapped[dt.datetime] = mapped_column(
        DateTime(timezone=True), default=now_utc, onupdate=now_utc, nullable=False
    )


class ScmRepo(Base):
    """사용자가 UI에서 직접 등록한 '내 레포'(작업 대상 레포). LLM은 전체 레포가 아니라 이 목록만 다룬다.

    업무/이슈/목표와의 연결도 이 등록 레포를 기준으로 한다(후속). project_id 는 SCM의 프로젝트 식별자(문자열).
    """

    __tablename__ = "scm_repos"
    connection: Mapped[str] = mapped_column(String(330), server_default="unbound")
    __table_args__ = (UniqueConstraint("connection", "user_id", "project_id", name="uq_scm_repo"),)

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    user_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"), index=True, nullable=False
    )
    project_id: Mapped[str] = mapped_column(String(64), nullable=False)
    path: Mapped[str | None] = mapped_column(String(400), nullable=True)
    name: Mapped[str | None] = mapped_column(String(300), nullable=True)
    web_url: Mapped[str | None] = mapped_column(String(500), nullable=True)
    favorite: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    # 자동 등록한 GitLab 웹훅 id(있으면 알림 켜짐). 끄면 NULL.
    webhook_id: Mapped[int | None] = mapped_column(Integer, nullable=True)
    created_at: Mapped[dt.datetime] = mapped_column(DateTime(timezone=True), default=now_utc, nullable=False)


class ScmItemLink(Base):
    """업무/이슈/목표 ↔ Git 이슈·마일스톤 연결(레포 연결보다 세밀). 본인 스코프.

    target_type: issue|milestone, target_iid: GitLab 이슈 iid 또는 마일스톤 id.
    title/web_url 은 표시용 캐시(연결 시점 값).
    """

    __tablename__ = "scm_item_links"
    connection: Mapped[str] = mapped_column(String(330), server_default="unbound")
    __table_args__ = (
        UniqueConstraint("connection", "kind", "item_id", "project_id", "target_type", "target_iid", name="uq_scm_item_link"),
    )

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    user_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"), index=True, nullable=False
    )
    kind: Mapped[str] = mapped_column(String(10), nullable=False)
    item_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), index=True, nullable=False)
    project_id: Mapped[str] = mapped_column(String(64), nullable=False)
    target_type: Mapped[str] = mapped_column(String(12), nullable=False)
    target_iid: Mapped[int] = mapped_column(Integer, nullable=False)
    title: Mapped[str | None] = mapped_column(String(500), nullable=True)
    web_url: Mapped[str | None] = mapped_column(String(500), nullable=True)
    created_at: Mapped[dt.datetime] = mapped_column(DateTime(timezone=True), default=now_utc, nullable=False)


class ScmRepoLink(Base):
    """업무/이슈/목표(work-manager 항목)와 등록 레포(scm_repos)의 연결. 본인 스코프.

    kind: summary|issue|goal, item_id: 해당 항목 id. repo 삭제 시 연결도 함께 삭제(CASCADE).
    """

    __tablename__ = "scm_repo_links"
    __table_args__ = (UniqueConstraint("kind", "item_id", "repo_id", name="uq_scm_repo_link"),)

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    user_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"), index=True, nullable=False
    )
    kind: Mapped[str] = mapped_column(String(10), nullable=False)
    item_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), index=True, nullable=False)
    repo_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("scm_repos.id", ondelete="CASCADE"), nullable=False
    )
    created_at: Mapped[dt.datetime] = mapped_column(DateTime(timezone=True), default=now_utc, nullable=False)
