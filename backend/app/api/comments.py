"""항목 댓글 API. 참여자(소유자 + 공유받은 사람)만 조회/작성."""

import uuid

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, Field
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.deps import get_current_user
from app.db import get_db
from app.models.user import User
from app.services import comments as comments_svc

router = APIRouter(prefix="/api/comments", tags=["comments"])


class CommentCreate(BaseModel):
    kind: str
    item_id: uuid.UUID
    body: str = Field(min_length=1)


@router.get("")
async def list_comments(
    kind: str = Query(...),
    item_id: uuid.UUID = Query(...),
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> dict:
    try:
        return {"items": await comments_svc.list_comments(db, kind, item_id, user.id)}
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))


@router.post("", status_code=201)
async def create_comment(
    body: CommentCreate,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> dict:
    try:
        out = await comments_svc.add_comment(db, body.kind, body.item_id, user.id, body.body)
        await db.commit()
        return out
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
