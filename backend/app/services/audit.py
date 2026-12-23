"""감사 로그 기록 헬퍼. 세션에 추가만 하고 커밋은 호출자가 한다."""

from sqlalchemy.ext.asyncio import AsyncSession

from app.models.audit import AuditLog
from app.models.user import User


async def log(
    db: AsyncSession,
    action: str,
    *,
    actor: User | None = None,
    target: str | None = None,
    detail: str | None = None,
    ip: str | None = None,
) -> None:
    db.add(
        AuditLog(
            actor_id=getattr(actor, "id", None),
            actor_name=getattr(actor, "name", None),
            action=action,
            target=target,
            detail=detail,
            ip=ip,
        )
    )
