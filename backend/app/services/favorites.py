"""중요(★) 즐겨찾기 서비스 — 이슈/목표를 중요 표시(참여자=소유자+공유받은 사람 가능)."""

import uuid

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.favorite import ItemFavorite
from app.models.work import Goal, Issue
from app.services import shares as shares_svc

KINDS = ("issue", "goal")


async def favorite_ids(db: AsyncSession, user_id: uuid.UUID, kind: str) -> set[uuid.UUID]:
    rows = (
        await db.execute(
            select(ItemFavorite.item_id).where(ItemFavorite.user_id == user_id, ItemFavorite.kind == kind)
        )
    ).scalars().all()
    return set(rows)


async def set_favorite(db: AsyncSession, user_id: uuid.UUID, kind: str, item_id: uuid.UUID, favorite: bool) -> bool:
    if kind not in KINDS:
        raise ValueError("kind는 issue|goal")
    obj = await shares_svc.get_participant_item(db, kind, item_id, user_id)
    if obj is None:
        raise ValueError("항목이 없거나 권한이 없습니다(소유자 또는 공유받은 사람만)")
    existing = (
        await db.execute(
            select(ItemFavorite).where(
                ItemFavorite.user_id == user_id, ItemFavorite.kind == kind, ItemFavorite.item_id == item_id
            )
        )
    ).scalar_one_or_none()
    if favorite and existing is None:
        db.add(ItemFavorite(user_id=user_id, kind=kind, item_id=item_id))
    elif not favorite and existing is not None:
        await db.delete(existing)
    await db.flush()
    return favorite


async def list_favorites(db: AsyncSession, user_id: uuid.UUID, kind: str) -> list[dict]:
    """중요 표시된 항목 요약(보드 상단 칩용). 삭제된 항목은 제외, 소유자 표시이름 포함."""
    if kind not in KINDS:
        raise ValueError("kind는 issue|goal")
    ids = await favorite_ids(db, user_id, kind)
    if not ids:
        return []
    model = Issue if kind == "issue" else Goal
    rows = (await db.execute(select(model).where(model.id.in_(ids)))).scalars().all()
    owner_names = await shares_svc.display_names(db, {r.user_id for r in rows if r.user_id != user_id})
    out = []
    for r in rows:
        out.append({
            "id": str(r.id),
            "title": r.title,
            "status": r.status,
            "owner_name": owner_names.get(r.user_id),  # None=본인 항목
        })
    out.sort(key=lambda x: x["title"])
    return out
