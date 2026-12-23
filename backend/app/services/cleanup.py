"""항목(이슈/목표/업무) 삭제 시 polymorphic 참조 일괄 정리.

이슈/목표/업무는 여러 테이블이 (kind, item_id)로 참조하지만 FK CASCADE가 없다
(polymorphic). 항목을 지울 때 남는 orphan(공유·댓글·중요·연결·알림)을 함께 제거한다.
"""

import uuid

from sqlalchemy import and_, delete, or_
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.comment import ItemComment
from app.models.favorite import ItemFavorite
from app.models.link import WorkLink
from app.models.notification import Notification
from app.models.scm import ScmItemLink, ScmRepoLink
from app.models.share import Share


async def purge_item(db: AsyncSession, kind: str, item_id: uuid.UUID) -> None:
    """kind=summary|issue|goal 항목의 모든 연관 데이터 삭제. commit은 호출측에서."""
    await db.execute(delete(Share).where(Share.kind == kind, Share.item_id == item_id))
    await db.execute(delete(ItemComment).where(ItemComment.kind == kind, ItemComment.item_id == item_id))
    await db.execute(delete(ItemFavorite).where(ItemFavorite.kind == kind, ItemFavorite.item_id == item_id))
    await db.execute(delete(ScmRepoLink).where(ScmRepoLink.kind == kind, ScmRepoLink.item_id == item_id))
    await db.execute(delete(ScmItemLink).where(ScmItemLink.kind == kind, ScmItemLink.item_id == item_id))
    await db.execute(
        delete(WorkLink).where(
            or_(
                and_(WorkLink.a_kind == kind, WorkLink.a_id == item_id),
                and_(WorkLink.b_kind == kind, WorkLink.b_id == item_id),
            )
        )
    )
    await db.execute(delete(Notification).where(Notification.item_kind == kind, Notification.item_id == item_id))
