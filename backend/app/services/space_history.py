"""Move legacy history atomically and expose it only via scoped records."""

from dataclasses import dataclass, field
from uuid import UUID

from fastapi import HTTPException
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.comment import ItemComment
from app.models.favorite import ItemFavorite
from app.models.notification import Notification
from app.models.share import Share
from app.models.space_history import WorkspaceComment, WorkspaceFavorite, WorkspaceNotification, WorkspaceShare
from app.models.space_work import RecordRecipient, WorkItem
from app.models.user import User
from app.models.workspace import Membership
from app.services.workspaces import membership_is_current


@dataclass
class _History:
    comments: list[ItemComment] = field(default_factory=list)
    favorites: list[ItemFavorite] = field(default_factory=list)
    notifications: list[Notification] = field(default_factory=list)
    shares: list[Share] = field(default_factory=list)


async def take_history(
    db: AsyncSession, kind: str, record_id: UUID, allowed_users: set[UUID],
    approved: tuple[Share, ...] = (),
) -> _History:
    # Caller locks the legacy detail first. Legacy reference triggers take a
    # conflicting lock when adding references, so no new dependent row can slip in.
    async def lock_rows(model, kind_column):
        stmt = select(model).where(kind_column == kind, model.item_id == record_id)
        return list(await db.scalars(stmt.order_by(model.id).with_for_update().execution_options(populate_existing=True)))

    expected = {(s.id, s.owner_id, s.recipient_id, s.hidden) for s in approved}
    shares = await lock_rows(Share, Share.kind)
    # A refresh can mutate the supplied ORM object; take the actual approval
    # from the caller's allowed user set too, and recheck hidden preferences.
    if ({(s.id, s.owner_id, s.recipient_id, s.hidden) for s in shares} != expected
            or any(s.owner_id not in allowed_users or s.recipient_id not in allowed_users for s in shares)):
        raise HTTPException(409, "공유 대상이 변경되었습니다. 다시 검토해 주세요.")

    history = _History(
        comments=await lock_rows(ItemComment, ItemComment.kind),
        favorites=await lock_rows(ItemFavorite, ItemFavorite.kind),
        notifications=await lock_rows(Notification, Notification.item_kind),
        shares=shares,
    )
    if any(row.author_id not in allowed_users for row in history.comments) or any(
        row.user_id not in allowed_users for row in (*history.favorites, *history.notifications)
    ):
        raise HTTPException(409, "현재 참여자가 아닌 사용자의 이력이 있어 이전할 수 없습니다.")
    for row in (*shares, *history.comments, *history.favorites, *history.notifications):
        await db.delete(row)
    await db.flush()
    return history


def save_history(db: AsyncSession, item: WorkItem, history: _History) -> None:
    def common(row):
        return dict(id=row.id, created_at=row.created_at, work_item_id=item.id, workspace_id=item.workspace_id)

    for row in history.shares:
        db.add(WorkspaceShare(**common(row), owner_id=row.owner_id, recipient_id=row.recipient_id, hidden=row.hidden))
    db.add_all(WorkspaceComment(**common(row), author_id=row.author_id, body=row.body) for row in history.comments)
    db.add_all(WorkspaceFavorite(**common(row), user_id=row.user_id) for row in history.favorites)
    db.add_all(WorkspaceNotification(
        **common(row), user_id=row.user_id, type=row.type, title=row.title, body=row.body, link=row.link, read=row.read,
    ) for row in history.notifications)


async def can_complete_shared(db: AsyncSession, member: Membership, item: WorkItem) -> bool:
    if item.workspace_id != member.workspace_id or item.visibility != "user" or member.role == "guest":
        return False
    grant = await db.get(RecordRecipient, (member.workspace_id, item.id, member.user_id))
    return bool(grant and not grant.hidden and grant.can_complete)


async def attach_history(db: AsyncSession, member: Membership, records: dict[UUID, dict]) -> None:
    if not records:
        return

    async def query(model, *filters):
        stmt = select(model).where(
            model.workspace_id == member.workspace_id, model.work_item_id.in_(records), *filters,
        ).order_by(model.created_at, model.id)
        return list(await db.scalars(stmt))

    def history(row):
        return records[row.work_item_id].setdefault("history", dict(comments=[], favorite=False, notifications=[]))

    comments = await query(WorkspaceComment)
    grants = await db.execute(
        select(RecordRecipient, User.name)
        .join(Membership, (Membership.workspace_id == RecordRecipient.workspace_id)
              & (Membership.user_id == RecordRecipient.user_id))
        .join(User, User.id == Membership.user_id)
        .where(RecordRecipient.workspace_id == member.workspace_id, RecordRecipient.work_item_id.in_(records),
               Membership.role != "guest", *membership_is_current())
        .order_by(User.name, User.id)
    )
    ids = {row.author_id for row in comments}
    names = dict((await db.execute(select(User.id, User.name).where(User.id.in_(ids)))).all()) if ids else {}
    for row, name in grants:
        record = records[row.work_item_id]
        if record["visibility"] != "user":
            continue
        if record["mine"]:
            record["recipients"].append(dict(user_id=row.user_id, name=name))
        if row.can_complete and (record["mine"] or row.user_id == member.user_id):
            history(row)["recipient_name"] = name
        if (row.can_complete and row.user_id == member.user_id and member.role != "guest"
                and record["status"] in {"open", "in_progress", "active"}
                and record["kind"] in {"issue", "goal"}):
            record["can_complete"] = True
    for row in comments:
        history(row)["comments"].append(dict(
            id=row.id, author_id=row.author_id, author_name=names.get(row.author_id, "(알 수 없음)"),
            body=row.body, created_at=row.created_at,
        ))
    for row in await query(WorkspaceFavorite, WorkspaceFavorite.user_id == member.user_id):
        history(row)["favorite"] = True
    for row in await query(WorkspaceNotification, WorkspaceNotification.user_id == member.user_id):
        history(row)["notifications"].append(dict(
            id=row.id, title=row.title, body=row.body, read=row.read, created_at=row.created_at,
        ))
