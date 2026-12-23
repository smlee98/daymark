"""중요(★) 즐겨찾기 API — 이슈/목표 보드 상단 노출용."""

import uuid

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.deps import get_current_user
from app.db import get_db
from app.models.user import User
from app.services import favorites as fav_svc

router = APIRouter(prefix="/api/favorites", tags=["favorites"])


class FavoriteSet(BaseModel):
    kind: str
    item_id: uuid.UUID
    favorite: bool


@router.get("")
async def list_favorites(
    kind: str = Query(...),
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> dict:
    try:
        return {"items": await fav_svc.list_favorites(db, user.id, kind)}
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))


@router.post("")
async def set_favorite(
    body: FavoriteSet,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> dict:
    try:
        await fav_svc.set_favorite(db, user.id, body.kind, body.item_id, body.favorite)
        await db.commit()
        return {"favorite": body.favorite}
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
