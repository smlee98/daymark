"""항목 연결(매핑) 서비스. 요약/이슈/목표를 무방향 연결. 모두 본인 스코프."""

import uuid

from sqlalchemy import and_, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.link import WorkLink
from app.models.work import Goal, Issue, WorkSummary

KIND_MODEL = {"summary": WorkSummary, "issue": Issue, "goal": Goal}
KIND_LABEL = {"summary": "업무", "issue": "이슈", "goal": "목표"}


def _canon(ak: str, aid: uuid.UUID, bk: str, bid: uuid.UUID):
    """무방향 정규화: (kind, id 문자열) 사전순으로 a<=b 보장."""
    if (ak, str(aid)) <= (bk, str(bid)):
        return ak, aid, bk, bid
    return bk, bid, ak, aid


async def _owned(db: AsyncSession, user_id, kind: str, oid: uuid.UUID) -> bool:
    model = KIND_MODEL[kind]
    res = await db.execute(select(model.id).where(model.id == oid, model.user_id == user_id))
    return res.first() is not None


async def _resolve(db: AsyncSession, kind: str, oid: uuid.UUID) -> dict:
    """연결된 항목의 표시 정보."""
    model = KIND_MODEL[kind]
    obj = (await db.execute(select(model).where(model.id == oid))).scalar_one_or_none()
    if obj is None:
        return {"kind": kind, "id": str(oid), "label": "(삭제됨)", "status": None}
    if kind == "summary":
        label = obj.title or (obj.summary[:40] + ("…" if len(obj.summary) > 40 else ""))
        status = obj.work_date.isoformat()
    elif kind == "issue":
        label = obj.title
        status = obj.status
    else:
        label = obj.title
        status = obj.status
    return {"kind": kind, "id": str(oid), "label": label, "status": status}


async def create_link(db, user_id, ak, aid, bk, bid) -> WorkLink:
    if ak not in KIND_MODEL or bk not in KIND_MODEL:
        raise ValueError("kind는 summary|issue|goal 중 하나여야 합니다")
    if (ak, str(aid)) == (bk, str(bid)):
        raise ValueError("같은 항목끼리는 연결할 수 없습니다")
    for k, i in ((ak, aid), (bk, bid)):
        if not await _owned(db, user_id, k, i):
            raise ValueError("연결할 항목을 찾을 수 없습니다(본인 항목만 가능)")

    a_kind, a_id, b_kind, b_id = _canon(ak, aid, bk, bid)
    existing = (
        await db.execute(
            select(WorkLink).where(
                WorkLink.user_id == user_id,
                WorkLink.a_kind == a_kind, WorkLink.a_id == a_id,
                WorkLink.b_kind == b_kind, WorkLink.b_id == b_id,
            )
        )
    ).scalar_one_or_none()
    if existing:
        return existing
    link = WorkLink(user_id=user_id, a_kind=a_kind, a_id=a_id, b_kind=b_kind, b_id=b_id)
    db.add(link)
    await db.flush()
    return link


async def delete_link(db, user_id, link_id: uuid.UUID) -> bool:
    link = (
        await db.execute(select(WorkLink).where(WorkLink.id == link_id, WorkLink.user_id == user_id))
    ).scalar_one_or_none()
    if link is None:
        return False
    await db.delete(link)
    return True


async def links_for(db, user_id, kind: str, oid: uuid.UUID) -> list[dict]:
    """해당 항목에 연결된 다른 항목 목록(연결 id 포함)."""
    if kind not in KIND_MODEL:
        raise ValueError("kind는 summary|issue|goal 중 하나여야 합니다")
    stmt = select(WorkLink).where(
        WorkLink.user_id == user_id,
        or_(
            and_(WorkLink.a_kind == kind, WorkLink.a_id == oid),
            and_(WorkLink.b_kind == kind, WorkLink.b_id == oid),
        ),
    )
    links = (await db.execute(stmt)).scalars().all()
    out = []
    for link in links:
        if link.a_kind == kind and str(link.a_id) == str(oid):
            ok, oid2 = link.b_kind, link.b_id
        else:
            ok, oid2 = link.a_kind, link.a_id
        info = await _resolve(db, ok, oid2)
        out.append({"link_id": str(link.id), **info})
    return out
