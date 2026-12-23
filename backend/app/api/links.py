"""항목 연결(매핑) API. 본인 항목 간 무방향 연결."""

import uuid

from fastapi import APIRouter, Depends, HTTPException, Query, Response
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.deps import get_current_user
from app.db import get_db
from app.models.user import User
from app.schemas.link import LinkCreate, LinkedItem
from app.services import links as links_svc

router = APIRouter(prefix="/api/links", tags=["links"])


@router.get("", response_model=list[LinkedItem])
async def get_links(
    kind: str = Query(...),
    id: uuid.UUID = Query(...),
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> list[dict]:
    try:
        return await links_svc.links_for(db, user.id, kind, id)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))


@router.post("", response_model=list[LinkedItem])
async def create_link(
    body: LinkCreate,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> list[dict]:
    try:
        await links_svc.create_link(db, user.id, body.a_kind, body.a_id, body.b_kind, body.b_id)
        await db.commit()
        # a 항목 기준 최신 연결 목록 반환(UI 갱신용)
        return await links_svc.links_for(db, user.id, body.a_kind, body.a_id)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))


@router.delete("/{link_id}", status_code=204)
async def delete_link(
    link_id: uuid.UUID,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> Response:
    ok = await links_svc.delete_link(db, user.id, link_id)
    if not ok:
        raise HTTPException(status_code=404, detail="연결을 찾을 수 없습니다")
    await db.commit()
    return Response(status_code=204)
