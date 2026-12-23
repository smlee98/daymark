"""항목 공유 API. 소유자가 공유/해제, 수신자는 받은 항목 조회·숨김(읽기전용)."""

import uuid

from fastapi import APIRouter, Depends, HTTPException, Query, Response
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.deps import get_current_user
from app.db import get_db
from app.models.user import User
from app.schemas.share import HiddenUpdate, Recipient, ShareCreate
from app.services import shares as shares_svc

router = APIRouter(prefix="/api/shares", tags=["shares"])


@router.post("", response_model=list[Recipient])
async def create_share(
    body: ShareCreate,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> list[dict]:
    try:
        await shares_svc.share(db, user.id, body.kind, body.item_id, body.recipient_id)
        await db.commit()
        return await shares_svc.recipients_of(db, user.id, body.kind, body.item_id)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))


@router.get("", response_model=list[Recipient])
async def list_recipients(
    kind: str = Query(...),
    item_id: uuid.UUID = Query(...),
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> list[dict]:
    return await shares_svc.recipients_of(db, user.id, kind, item_id)


@router.delete("/{share_id}", status_code=204)
async def remove_share(
    share_id: uuid.UUID,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> Response:
    ok = await shares_svc.unshare(db, user.id, share_id)
    if not ok:
        raise HTTPException(status_code=404, detail="공유를 찾을 수 없습니다(본인이 공유한 것만 해제 가능)")
    await db.commit()
    return Response(status_code=204)


@router.get("/received")
async def received(
    kind: str = Query(...),
    hidden: bool = Query(False),
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> list[dict]:
    try:
        return await shares_svc.received(db, user.id, kind, include_hidden=hidden)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))


@router.get("/mine")
async def mine(
    kind: str | None = Query(None),
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> list[dict]:
    """내가 공유한 항목 목록(협업관리 '보낸 일'). kind 미지정 시 이슈+목표+업무 전부."""
    return await shares_svc.shared_by_me(db, user.id, kind)


@router.patch("/{share_id}/hidden")
async def set_hidden(
    share_id: uuid.UUID,
    body: HiddenUpdate,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> dict:
    ok = await shares_svc.set_hidden(db, user.id, share_id, body.hidden)
    if not ok:
        raise HTTPException(status_code=404, detail="공유를 찾을 수 없습니다(받은 공유만 숨길 수 있음)")
    await db.commit()
    return {"share_id": str(share_id), "hidden": body.hidden}
