"""인앱 알림 API (본인)."""

import uuid

from fastapi import APIRouter, Depends, Query
from sqlalchemy.ext.asyncio import AsyncSession

from app.core import pagination
from app.core.deps import get_current_user
from app.db import get_db
from app.models.notification import Notification
from app.models.user import User
from app.schemas.notification import NotificationPage
from app.services import notifications as notif_svc

router = APIRouter(prefix="/api/me/notifications", tags=["notifications"])


@router.get("", response_model=NotificationPage)
async def list_notifications(
    limit: int | None = Query(None),
    cursor: str | None = Query(None),
    ntype: str | None = Query(None, alias="type"),  # 유형 필터(콤마 다중: share_resolved,share_achieved)
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> NotificationPage:
    extra = [notif_svc.visible_in_app()]
    if ntype:
        values = [t.strip() for t in ntype.split(",") if t.strip()]
        if values:
            extra.append(Notification.type.in_(values))
    items, nc = await pagination.paginate(db, Notification, user_id=user.id, limit=limit, cursor=cursor, extra=extra)
    unread = await notif_svc.unread_count(db, user.id)
    return NotificationPage(items=items, next_cursor=nc, unread=unread)


@router.get("/unread_count")
async def unread_count(user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)) -> dict:
    return {"count": await notif_svc.unread_count(db, user.id)}


@router.post("/{notif_id}/read")
async def mark_read(notif_id: uuid.UUID, user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)) -> dict:
    ok = await notif_svc.mark_read(db, user.id, notif_id)
    await db.commit()
    return {"ok": ok}


@router.post("/read-all")
async def mark_all_read(user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)) -> dict:
    n = await notif_svc.mark_all_read(db, user.id)
    await db.commit()
    return {"updated": n}
