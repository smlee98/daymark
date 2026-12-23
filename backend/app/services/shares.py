"""항목 공유 서비스.

- 소유자만 항목을 공유/해제. 공유받은 사람은 숨김 가능.
- 공유받은 사람(참여자)은 이슈 해결/목표 달성 처리와 댓글 작성이 가능(편집/삭제는 소유자만).
- 숨김(hidden=True) 항목은 받은 목록/현황에서 제외(알림도 제외).
"""

import datetime as dt
import uuid

from sqlalchemy import and_, func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.share import Share
from app.services.legacy_access import legacy_peer_ids
from app.models.user import User
from app.models.work import Goal, Issue, WorkSummary
from app.services import notifications as notif_svc

KIND_MODEL = {"summary": WorkSummary, "issue": Issue, "goal": Goal}
KIND_LABEL = {"summary": "업무", "issue": "이슈", "goal": "목표"}


async def has_legacy_archive(db: AsyncSession, user_id: uuid.UUID) -> bool:
    """Own or received legacy data only; a stale grant is not a record."""
    own = []
    received = []
    for kind, model in KIND_MODEL.items():
        own.append(select(model.id).where(model.work_item_id.is_(None), model.user_id == user_id).exists())
        received.append(select(Share.id).join(model, model.id == Share.item_id).where(
            Share.recipient_id == user_id, Share.kind == kind, Share.owner_id == model.user_id,
            model.work_item_id.is_(None),
        ).exists())
    return bool(await db.scalar(select(or_(*own, *received))))


async def _name_counts(db: AsyncSession) -> dict[str, int]:
    rows = await db.execute(select(User.name, func.count()).group_by(User.name))
    return {n: c for n, c in rows.all()}


def _display(user: User, counts: dict[str, int]) -> str:
    return user.name if counts.get(user.name, 1) <= 1 else f"{user.name}#{user.name_ordinal}"


async def display_names(db: AsyncSession, ids: set[uuid.UUID]) -> dict[uuid.UUID, str]:
    """user_id → 표시이름(동명이인 #순번) 일괄 매핑. (해결자/달성자/댓글 작성자 표시용)"""
    ids = {i for i in ids if i}
    if not ids:
        return {}
    counts = await _name_counts(db)
    users = (await db.execute(select(User).where(User.id.in_(ids)))).scalars().all()
    return {u.id: _display(u, counts) for u in users}


async def get_participant_item(db: AsyncSession, kind: str, item_id: uuid.UUID, user_id: uuid.UUID):
    """참여자(소유자 또는 공유받은 사람)로서 항목 조회. 권한 없으면 None.
    공유받은 사람은 숨김 여부와 무관하게 참여자다(숨김은 표시 옵션일 뿐)."""
    model = KIND_MODEL.get(kind)
    if model is None:
        return None
    obj = (await db.execute(select(model).where(model.id == item_id))).scalar_one_or_none()
    if obj is None:
        return None
    if obj.user_id == user_id:
        return obj
    sh = (
        await db.execute(
            select(Share.id).where(Share.kind == kind, Share.item_id == item_id, Share.recipient_id == user_id)
        )
    ).first()
    return obj if sh is not None else None


async def notify_participants(
    db: AsyncSession, kind: str, item_id: uuid.UUID, owner_id: uuid.UUID, actor_id: uuid.UUID,
    type_: str, title: str, body: str | None = None,
) -> int:
    """공유 참여자(소유자 + 숨기지 않은 수신자)에게 알림. 행위자 본인은 제외."""
    targets: set[uuid.UUID] = {owner_id}
    rows = (
        await db.execute(
            select(Share.recipient_id).where(
                Share.kind == kind, Share.item_id == item_id, Share.hidden.is_(False)
            )
        )
    ).scalars().all()
    targets.update(rows)
    targets.discard(actor_id)
    for uid in targets:
        await notif_svc.create(db, uid, type_, title, body, item_kind=kind, item_id=item_id)
    return len(targets)


def _item_dict(kind: str, obj) -> dict:
    if kind == "summary":
        return {
            "id": str(obj.id), "work_date": obj.work_date.isoformat(), "title": obj.title,
            "summary": obj.summary, "source": obj.source, "created_at": obj.created_at.isoformat(),
        }
    if kind == "issue":
        return {
            "id": str(obj.id), "title": obj.title, "description": obj.description, "status": obj.status,
            "priority": obj.priority, "resolution": obj.resolution, "created_at": obj.created_at.isoformat(),
            "resolved_by": obj.resolved_by,
        }
    return {
        "id": str(obj.id), "title": obj.title, "description": obj.description,
        "target_date": obj.target_date.isoformat() if obj.target_date else None,
        "status": obj.status, "resolution": obj.resolution, "created_at": obj.created_at.isoformat(),
        "achieved_by": obj.achieved_by,
    }


async def share(db: AsyncSession, owner_id: uuid.UUID, kind: str, item_id: uuid.UUID, recipient_id: uuid.UUID) -> Share:
    if kind not in KIND_MODEL:
        raise ValueError("kind는 summary|issue|goal 중 하나여야 합니다")
    if recipient_id == owner_id:
        raise ValueError("자기 자신에게는 공유할 수 없습니다")
    model = KIND_MODEL[kind]
    owns = (await db.execute(select(model.id).where(model.id == item_id, model.user_id == owner_id))).first()
    if owns is None:
        raise ValueError("본인 항목만 공유할 수 있습니다")
    rec = (await db.execute(select(User.id).where(
        User.id == recipient_id, User.status == "active", User.id.in_(legacy_peer_ids(owner_id)),
    ))).first()
    if rec is None:
        raise ValueError("공유 대상 사용자를 찾을 수 없습니다")
    existing = (
        await db.execute(
            select(Share).where(Share.kind == kind, Share.item_id == item_id, Share.recipient_id == recipient_id)
        )
    ).scalar_one_or_none()
    if existing:
        return existing
    s = Share(kind=kind, item_id=item_id, owner_id=owner_id, recipient_id=recipient_id)
    db.add(s)
    await db.flush()
    # 공유받은 사람에게 종 알림
    obj = (await db.execute(select(model).where(model.id == item_id))).scalar_one_or_none()
    names = await display_names(db, {owner_id})
    label = KIND_LABEL.get(kind, kind)
    title = getattr(obj, "title", None) or getattr(obj, "summary", "")[:40] or "(제목 없음)"
    await notif_svc.create(
        db, recipient_id, "share_received",
        f"{label} 공유: {title}",
        f"{names.get(owner_id, '누군가')}님이 {label}를 공유했습니다.",
        item_kind=kind, item_id=item_id,
    )
    return s


async def recipients_of(db: AsyncSession, owner_id: uuid.UUID, kind: str, item_id: uuid.UUID) -> list[dict]:
    """소유자가 보는 '이 항목을 공유한 대상' 목록."""
    rows = (
        await db.execute(
            select(Share).where(Share.owner_id == owner_id, Share.kind == kind, Share.item_id == item_id)
        )
    ).scalars().all()
    if not rows:
        return []
    counts = await _name_counts(db)
    out = []
    for s in rows:
        u = (await db.execute(select(User).where(User.id == s.recipient_id))).scalar_one_or_none()
        out.append({"share_id": str(s.id), "user_id": str(s.recipient_id), "display_name": _display(u, counts) if u else "(삭제됨)"})
    return out


async def unshare(db: AsyncSession, owner_id: uuid.UUID, share_id: uuid.UUID) -> bool:
    s = (await db.execute(select(Share).where(Share.id == share_id, Share.owner_id == owner_id))).scalar_one_or_none()
    if s is None:
        return False
    await db.delete(s)
    return True


async def set_hidden(db: AsyncSession, recipient_id: uuid.UUID, share_id: uuid.UUID, hidden: bool) -> bool:
    s = (await db.execute(select(Share).where(Share.id == share_id, Share.recipient_id == recipient_id))).scalar_one_or_none()
    if s is None:
        return False
    s.hidden = hidden
    return True


async def received(db: AsyncSession, recipient_id: uuid.UUID, kind: str, include_hidden: bool = False) -> list[dict]:
    """나에게 공유된 항목 목록(읽기전용). 기본은 숨김 제외."""
    if kind not in KIND_MODEL:
        raise ValueError("kind는 summary|issue|goal 중 하나여야 합니다")
    conds = [Share.recipient_id == recipient_id, Share.kind == kind]
    if not include_hidden:
        conds.append(Share.hidden.is_(False))
    shares = (await db.execute(select(Share).where(and_(*conds)))).scalars().all()
    if not shares:
        return []
    counts = await _name_counts(db)
    model = KIND_MODEL[kind]
    out = []
    for s in shares:
        obj = (await db.execute(select(model).where(model.id == s.item_id))).scalar_one_or_none()
        if obj is None:
            continue
        owner = (await db.execute(select(User).where(User.id == s.owner_id))).scalar_one_or_none()
        d = _item_dict(kind, obj)
        d.update({"share_id": str(s.id), "owner_name": _display(owner, counts) if owner else "(삭제됨)", "hidden": s.hidden})
        out.append(d)
    # 처리자(해결/달성) UUID → 표시이름
    resolver_ids = {d.get("resolved_by") or d.get("achieved_by") for d in out}
    names = await display_names(db, resolver_ids)
    for d in out:
        rid = d.pop("resolved_by", None) or d.pop("achieved_by", None)
        d.pop("achieved_by", None)
        d["resolved_by_name"] = names.get(rid)
    return out


async def shared_by_me(db: AsyncSession, owner_id: uuid.UUID, kind: str | None = None) -> list[dict]:
    """내가 공유한 항목 목록(협업관리 '보낸 일'용) — 항목별로 수신자·상태·처리자 묶음.
    kind=None이면 issue+goal+summary 전부."""
    kinds = [kind] if kind in KIND_MODEL else list(KIND_MODEL.keys())
    counts = await _name_counts(db)
    out: list[dict] = []
    for k in kinds:
        model = KIND_MODEL[k]
        shares = (
            await db.execute(select(Share).where(Share.owner_id == owner_id, Share.kind == k))
        ).scalars().all()
        # item_id별 그룹
        by_item: dict[uuid.UUID, list[Share]] = {}
        for s in shares:
            by_item.setdefault(s.item_id, []).append(s)
        if not by_item:
            continue
        objs = {
            o.id: o
            for o in (await db.execute(select(model).where(model.id.in_(by_item.keys())))).scalars().all()
        }
        # 수신자 이름
        rec_ids = {s.recipient_id for grp in by_item.values() for s in grp}
        rec_names = await display_names(db, rec_ids)
        for item_id, grp in by_item.items():
            obj = objs.get(item_id)
            if obj is None:
                continue
            d = _item_dict(k, obj)
            d["kind"] = k
            d["recipients"] = [
                {"share_id": str(s.id), "name": rec_names.get(s.recipient_id, "(삭제됨)"), "hidden": s.hidden}
                for s in grp
            ]
            # 처리자 이름
            rid = d.pop("resolved_by", None) or d.pop("achieved_by", None)
            d.pop("achieved_by", None)
            if rid:
                nm = await display_names(db, {rid})
                d["resolved_by_name"] = nm.get(rid)
            out.append(d)
    return out


async def visible_shared_items(db: AsyncSession, recipient_id: uuid.UUID, kind: str) -> list:
    """현황/목록 합산용: 나에게 공유된(숨김 제외) 실제 항목 객체 리스트."""
    model = KIND_MODEL[kind]
    ids = (
        await db.execute(
            select(Share.item_id).where(
                Share.recipient_id == recipient_id, Share.kind == kind, Share.hidden.is_(False)
            )
        )
    ).scalars().all()
    if not ids:
        return []
    return list((await db.execute(select(model).where(model.id.in_(ids)))).scalars().all())
