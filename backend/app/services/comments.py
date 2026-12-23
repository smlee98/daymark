"""항목 댓글 서비스. 참여자(소유자 + 공유받은 사람)만 조회/작성. 작성 시 다른 참여자에게 알림."""

import uuid

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.comment import ItemComment
from app.services import shares as shares_svc

KINDS = ("summary", "issue", "goal")


async def _require_participant(db: AsyncSession, kind: str, item_id: uuid.UUID, user_id: uuid.UUID):
    if kind not in KINDS:
        raise ValueError("kind는 summary|issue|goal 중 하나여야 합니다")
    obj = await shares_svc.get_participant_item(db, kind, item_id, user_id)
    if obj is None:
        raise ValueError("항목이 없거나 권한이 없습니다(소유자 또는 공유받은 사람만)")
    return obj


def _out(c: ItemComment, names: dict) -> dict:
    return {
        "id": str(c.id),
        "author_id": str(c.author_id),
        "author_name": names.get(c.author_id, "(삭제됨)"),
        "body": c.body,
        "created_at": c.created_at.isoformat(),
    }


async def list_comments(db: AsyncSession, kind: str, item_id: uuid.UUID, user_id: uuid.UUID) -> list[dict]:
    await _require_participant(db, kind, item_id, user_id)
    rows = (
        await db.execute(
            select(ItemComment)
            .where(ItemComment.kind == kind, ItemComment.item_id == item_id)
            .order_by(ItemComment.created_at)
        )
    ).scalars().all()
    names = await shares_svc.display_names(db, {c.author_id for c in rows})
    return [_out(c, names) for c in rows]


async def add_comment(db: AsyncSession, kind: str, item_id: uuid.UUID, user_id: uuid.UUID, body: str) -> dict:
    obj = await _require_participant(db, kind, item_id, user_id)
    body = (body or "").strip()
    if not body:
        raise ValueError("댓글 내용을 입력하세요")
    c = ItemComment(kind=kind, item_id=item_id, author_id=user_id, body=body)
    db.add(c)
    await db.flush()
    # 다른 참여자에게 알림
    names = await shares_svc.display_names(db, {user_id})
    label = shares_svc.KIND_LABEL.get(kind, kind)
    title = getattr(obj, "title", None) or "(제목 없음)"
    await shares_svc.notify_participants(
        db, kind, item_id, obj.user_id, user_id,
        "share_comment",
        f"{label} 댓글: {title}",
        f"{names.get(user_id, '누군가')}: {body[:120]}",
    )
    return _out(c, names)
