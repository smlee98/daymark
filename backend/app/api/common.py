"""라우터 공용 헬퍼."""

import uuid

from fastapi import HTTPException
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession


async def get_owned(db: AsyncSession, model, obj_id: uuid.UUID, user_id: uuid.UUID):
    """본인 소유 레코드 조회. 없거나 타인 소유면 404."""
    res = await db.execute(
        select(model).where(model.id == obj_id, model.user_id == user_id)
    )
    obj = res.scalar_one_or_none()
    if obj is None:
        raise HTTPException(status_code=404, detail="찾을 수 없습니다")
    return obj


def status_filter(model, status: str | None):
    """status 쿼리(콤마 다중 허용: `open,in_progress`)를 paginate용 extra 조건 목록으로.

    단일 값도 그대로 동작(`status=open`). 값이 없으면 None.
    """
    if not status:
        return None
    values = [s.strip() for s in status.split(",") if s.strip()]
    if not values:
        return None
    return [model.status.in_(values)]
