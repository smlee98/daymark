"""기존 업무 공유 대상 검색. 공간 화면에서는 공간별 검색을 사용한다."""

from fastapi import APIRouter, Depends, Query
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.deps import get_current_user
from app.db import get_db
from app.models.user import STATUS_ACTIVE, User
from app.schemas.share import UserBrief
from app.services.legacy_access import legacy_peer_ids

router = APIRouter(prefix="/api/users", tags=["directory"])


@router.get("/search", response_model=list[UserBrief])
async def search_users(
    q: str = Query("", description="이름 키워드(빈 값이면 전체 일부)"),
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> list[dict]:
    stmt = select(
        User.id, User.name, func.count().over(partition_by=User.name).label("copies"),
        func.row_number().over(partition_by=User.name, order_by=(User.created_at, User.id)).label("ordinal"),
    ).where(User.status == STATUS_ACTIVE, User.id.in_(legacy_peer_ids(user.id)))
    if q.strip():
        stmt = stmt.where(User.name.icontains(q.strip(), autoescape=True))
    rows = await db.execute(stmt.order_by(User.name, User.created_at, User.id).limit(30))

    out = []
    for u in rows:
        dn = u.name if u.copies <= 1 else f"{u.name}#{u.ordinal}"
        out.append({"id": str(u.id), "display_name": dn})
    return out
