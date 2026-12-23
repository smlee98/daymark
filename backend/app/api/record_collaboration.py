"""Collaboration writes always recheck the actor and the addressed record."""

from uuid import UUID, uuid4

from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Response
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import delete, update
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.space_records import DETAILS, Kind, _scoped, _title, current_member
from app.core.deps import get_current_user
from app.core.timezone import now_utc
from app.db import get_db
from app.models.space_history import WorkspaceComment, WorkspaceFavorite, WorkspaceNotification
from app.models.space_work import RecordRecipient, WorkItem
from app.models.user import User
from app.models.workspace import Membership
from app.services.record_collaboration import notify, remove_grants
from app.services.workspaces import lock_organization, require_membership

router = APIRouter(prefix="/api/workspaces/{workspace_id}/records/{record_id}", tags=["record collaboration"])


class Comment(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True, extra="forbid")
    body: str = Field(min_length=1, max_length=2000)


class Favorite(BaseModel):
    favorite: bool


async def _lock_record(db, member, kind, record_id):
    if member.role == "guest":
        raise HTTPException(403, "게스트는 기록을 조회만 할 수 있습니다.")
    stmt = _scoped(member, kind).where(DETAILS[kind].id == record_id)
    item = await db.scalar(stmt.with_for_update(of=WorkItem))
    # A direct grant may have been removed while waiting for the item lock.
    match = (await db.execute(stmt)).one_or_none() if item else None
    if not match:
        raise HTTPException(404, "기록을 찾을 수 없습니다.")
    return match[0], match[1]


async def writable(record_id: UUID, kind: Kind, member: Membership = Depends(current_member),
                   db: AsyncSession = Depends(get_db)):
    item, row = await _lock_record(db, member, kind, record_id)
    return member, item, row


@router.post("/comments", status_code=204)
async def comment(background: BackgroundTasks, body: Comment, context=Depends(writable), db: AsyncSession = Depends(get_db)):
    actor, item, row = context
    db.add(WorkspaceComment(
        id=uuid4(), workspace_id=item.workspace_id, work_item_id=item.id,
        author_id=actor.user_id, body=body.body, created_at=now_utc(),
    ))
    await notify(db, item, actor, "comment", f"새 댓글: {_title(row)}", background=background)
    await db.commit()
    return Response(status_code=204)


@router.delete("/comments/{comment_id}", status_code=204)
async def delete_comment(comment_id: UUID, context=Depends(writable), db: AsyncSession = Depends(get_db)):
    actor, item, _ = context
    removed = await db.scalar(delete(WorkspaceComment).where(
        WorkspaceComment.workspace_id == item.workspace_id, WorkspaceComment.work_item_id == item.id,
        WorkspaceComment.author_id == actor.user_id, WorkspaceComment.id == comment_id,
    ).returning(WorkspaceComment.id))
    if not removed:
        raise HTTPException(404, "삭제할 댓글을 찾을 수 없습니다.")
    await db.commit()
    return Response(status_code=204)


@router.put("/favorite", status_code=204)
async def favorite(body: Favorite, context=Depends(writable), db: AsyncSession = Depends(get_db)):
    actor, item, _ = context
    if body.favorite:
        await db.execute(insert(WorkspaceFavorite).values(
            id=uuid4(), workspace_id=item.workspace_id, work_item_id=item.id,
            user_id=actor.user_id, created_at=now_utc(),
        ).on_conflict_do_nothing(constraint="uq_workspace_favorite_user_item"))
    else:
        await db.execute(delete(WorkspaceFavorite).where(
            WorkspaceFavorite.workspace_id == item.workspace_id, WorkspaceFavorite.work_item_id == item.id,
            WorkspaceFavorite.user_id == actor.user_id,
        ))
    await db.commit()
    return Response(status_code=204)


@router.patch("/notifications/{notification_id}/read", status_code=204)
async def mark_read(notification_id: UUID, context=Depends(writable), db: AsyncSession = Depends(get_db)):
    actor, item, _ = context
    found = await db.scalar(update(WorkspaceNotification).where(
        WorkspaceNotification.workspace_id == item.workspace_id, WorkspaceNotification.work_item_id == item.id,
        WorkspaceNotification.user_id == actor.user_id, WorkspaceNotification.id == notification_id,
    ).values(read=True).returning(WorkspaceNotification.id))
    if not found:
        raise HTTPException(404, "알림을 찾을 수 없습니다.")
    await db.commit()
    return Response(status_code=204)


async def shareable(workspace_id: UUID, record_id: UUID, kind: Kind, user: User = Depends(get_current_user),
                    db: AsyncSession = Depends(get_db)):
    await lock_organization(db, workspace_id)
    actor = await require_membership(db, workspace_id, user.id, for_update=True)
    item, row = await _lock_record(db, actor, kind, record_id)
    if not item.creator_is(actor.id) or item.visibility not in ("private", "user"):
        raise HTTPException(403, "작성자의 나만 보기 또는 지정 사용자 기록에서만 공유를 관리할 수 있습니다.")
    return actor, item, row


@router.put("/recipients/{user_id}", status_code=204)
async def grant(background: BackgroundTasks, user_id: UUID, context=Depends(shareable), db: AsyncSession = Depends(get_db)):
    actor, item, row = context
    target = await require_membership(db, item.workspace_id, user_id)
    if target.role == "guest" or user_id == actor.user_id:
        raise HTTPException(403, "공유할 수 없는 대상입니다.")
    if not await db.get(RecordRecipient, (item.workspace_id, item.id, user_id)):
        item.visibility = "user"
        db.add(RecordRecipient(workspace_id=item.workspace_id, work_item_id=item.id,
                               user_id=user_id, can_complete=False))
        await notify(db, item, actor, "share", f"새 공유: {_title(row)}", target=user_id, background=background)
    await db.commit()
    return Response(status_code=204)


@router.delete("/recipients/{user_id}", status_code=204)
async def revoke(user_id: UUID, context=Depends(shareable), db: AsyncSession = Depends(get_db)):
    _, item, _ = context
    await remove_grants(db, item.workspace_id, item_id=item.id, user_id=user_id)
    await db.commit()
    return Response(status_code=204)
