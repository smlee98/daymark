"""인앱 알림 서비스 + SCM 할당 매칭."""

import datetime as dt
import re
import uuid

from sqlalchemy import func, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.timezone import now_utc
from app.models.notification import Notification
from app.models.scm import ScmCredential
from app.services.scm_creds import connection

TYPE_ASSIGNED = "scm_issue_assigned"
TYPE_MENTION = "scm_mentioned"
# Preserve retired integration rows, but do not show them or count them as unread.
_RETIRED_TYPES = ("pms_issue_assigned", "pms_mentioned")
# @사용자명 멘션 추출(GitLab username 후보). 과추출돼도 매칭 실패 시 무시되므로 안전.
_MENTION_RE = re.compile(r"@([A-Za-z0-9][A-Za-z0-9_.\-]*)")


def visible_in_app():
    return Notification.type.not_in(_RETIRED_TYPES)


async def create(
    db: AsyncSession, user_id: uuid.UUID, type_: str, title: str, body: str | None = None, link: str | None = None,
    item_kind: str | None = None, item_id: uuid.UUID | None = None,
) -> Notification:
    n = Notification(user_id=user_id, type=type_, title=title, body=body, link=link, item_kind=item_kind, item_id=item_id)
    db.add(n)
    await db.flush()
    return n


async def _recent_exists(db: AsyncSession, user_id: uuid.UUID, type_: str, link: str | None, window_sec: int) -> bool:
    """최근 window_sec 초 내 같은 (user, type, link) 알림이 있으면 True (중복 방지)."""
    if not link:
        return False
    cutoff = now_utc() - dt.timedelta(seconds=window_sec)
    stmt = (
        select(Notification.id)
        .where(
            Notification.user_id == user_id,
            Notification.type == type_,
            Notification.link == link,
            Notification.created_at >= cutoff,
        )
        .limit(1)
    )
    return (await db.execute(stmt)).first() is not None


async def create_unique(
    db: AsyncSession, user_id: uuid.UUID, type_: str, title: str,
    body: str | None = None, link: str | None = None, window_sec: int = 180,
    item_kind: str | None = None, item_id: uuid.UUID | None = None,
) -> Notification | None:
    """앱/MCP 경로와 웹훅 경로가 같은 사건을 두 번 알리지 않도록, 최근 동일 알림이 있으면 건너뛴다."""
    if await _recent_exists(db, user_id, type_, link, window_sec):
        return None
    return await create(db, user_id, type_, title, body, link, item_kind=item_kind, item_id=item_id)


async def unread_count(db: AsyncSession, user_id: uuid.UUID) -> int:
    stmt = select(func.count()).select_from(Notification).where(
        Notification.user_id == user_id, Notification.read.is_(False), visible_in_app()
    )
    return int((await db.execute(stmt)).scalar_one())


async def mark_read(db: AsyncSession, user_id: uuid.UUID, notif_id: uuid.UUID) -> bool:
    n = (
        await db.execute(
            select(Notification).where(Notification.id == notif_id, Notification.user_id == user_id, visible_in_app())
        )
    ).scalar_one_or_none()
    if n is None:
        return False
    n.read = True
    await db.flush()
    return True


async def mark_all_read(db: AsyncSession, user_id: uuid.UUID) -> int:
    res = await db.execute(
        update(Notification).where(Notification.user_id == user_id, Notification.read.is_(False), visible_in_app())
        .values(read=True)
    )
    return res.rowcount or 0


async def user_id_by_scm_username(db: AsyncSession, username: str) -> uuid.UUID | None:
    if not username:
        return None
    return (
        await db.execute(select(ScmCredential.user_id).where(ScmCredential.username == username, ScmCredential.connection == await connection(db)))
    ).scalar_one_or_none()


async def notify_issue_assignees(db: AsyncSession, actor_id: uuid.UUID, issue: dict, prior_usernames: set[str]) -> int:
    """이슈 결과(issue['assignees']=GitLab username 목록) 중 '새로' 할당된 사람이 우리 사용자면 알림 생성.
    본인(actor) 자신에게는 보내지 않는다."""
    new = set(issue.get("assignees") or []) - set(prior_usernames or set())
    title = issue.get("title") or "(제목 없음)"
    link = issue.get("web_url")
    sent = 0
    for uname in new:
        uid = await user_id_by_scm_username(db, uname)
        if uid and uid != actor_id:
            n = await create_unique(
                db, uid, TYPE_ASSIGNED,
                f"GitLab 이슈 할당: {title}",
                f"'{title}' 이슈에 회원님이 담당자로 지정되었습니다.",
                link,
            )
            if n is not None:
                sent += 1
    return sent


def extract_mentions(text: str) -> set[str]:
    """본문에서 @사용자명 멘션을 추출한다(GitLab username 후보)."""
    if not text:
        return set()
    return {m.group(1) for m in _MENTION_RE.finditer(text)}


async def _notify_match(
    db: AsyncSession, username: str | None, actor_username: str | None,
    type_: str, title: str, body: str, link: str | None,
) -> bool:
    """username 이 우리 사용자와 매칭되면(본인 아니면) 알림 생성. 생성했으면 True."""
    if not username or (actor_username and username == actor_username):
        return False
    uid = await user_id_by_scm_username(db, username)
    if uid is None:
        return False
    return (await create_unique(db, uid, type_, title, body, link)) is not None


async def handle_webhook(db: AsyncSession, payload: dict) -> int:
    """GitLab 웹훅 페이로드를 받아 담당자 지정/멘션 대상 우리 사용자에게 알림을 만든다.
    반환: 생성한 알림 수. (시크릿 검증은 호출측 엔드포인트에서 끝낸 상태)
    - Issue Hook: changes.assignees 로 새로 추가된 담당자만 알림(없으면 현재 담당자 전체).
    - Note Hook:  본문 @멘션 추출해 알림. 둘 다 이벤트 발생자(actor) 본인에겐 보내지 않는다."""
    kind = payload.get("object_kind")
    actor = ((payload.get("user") or {}).get("username")) or None
    sent = 0

    if kind == "issue":
        obj = payload.get("object_attributes") or {}
        title = obj.get("title") or "(제목 없음)"
        link = obj.get("url")
        ch = (payload.get("changes") or {}).get("assignees") or {}
        cur = ch.get("current")
        if cur is not None:
            prev_names = {a.get("username") for a in (ch.get("previous") or [])}
            names = [a.get("username") for a in cur if a.get("username") not in prev_names]
        else:
            names = [a.get("username") for a in (payload.get("assignees") or [])]
        body = f"'{title}' 이슈에 회원님이 담당자로 지정되었습니다."
        for uname in {n for n in names if n}:
            if await _notify_match(db, uname, actor, TYPE_ASSIGNED, f"GitLab 이슈 할당: {title}", body, link):
                sent += 1

    elif kind == "note":
        obj = payload.get("object_attributes") or {}
        text = obj.get("note") or ""
        link = obj.get("url")
        item = payload.get("issue") or payload.get("merge_request") or {}
        title = item.get("title") or "(항목)"
        body = f"{actor or '누군가'}님이 회원님을 언급했습니다: {text[:120]}"
        for uname in extract_mentions(text):
            if await _notify_match(db, uname, actor, TYPE_MENTION, f"GitLab 멘션: {title}", body, link):
                sent += 1

    return sent
