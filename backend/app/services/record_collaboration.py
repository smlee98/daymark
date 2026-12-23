"""Direct grants and personal alerts for space records, not legacy inboxes."""

import logging
from uuid import UUID, uuid4

from sqlalchemy import delete, or_, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.timezone import now_utc
from app.db import SessionLocal
from app.models.space_history import WorkspaceNotification
from app.models.space_work import RecordRecipient, WorkItem
from app.models.user import User
from app.models.workspace import Membership
from app.services import notice_transport
from app.services.work_access import visible_to
from app.services.workspaces import membership_is_current, require_membership


async def _deliver(workspace_id: UUID, item_id: UUID, user_id: UUID, channel: str):
    # Background tasks run after a successful response. Recheck consent and
    # access in a new session, and release the connection before network I/O.
    try:
        async with SessionLocal() as db:
            member = await require_membership(db, workspace_id, user_id)
            opted_in = member.notify_email if channel == "email" else member.notify_webhook
            if not opted_in or member.role == "guest":
                return
            if not await db.scalar(select(WorkItem.id).where(
                WorkItem.workspace_id == workspace_id, WorkItem.id == item_id, visible_to(member),
            )):
                return
            email = await db.scalar(select(User.email).where(User.id == user_id)) if channel == "email" else None
        if notice_transport.available(channel, email):
            await notice_transport.send(channel, email)
    except Exception:
        # A failed channel must not abort subsequent deliveries or leak destinations.
        logging.getLogger(__name__).warning("Workspace notice delivery skipped (%s)", channel)


async def notify(db: AsyncSession, item: WorkItem, actor: Membership, event: str, title: str,
                 *, background, target: UUID | None = None):
    # Never broadcast a comment or a completion to the whole organization.
    direct = select(RecordRecipient.user_id).where(
        RecordRecipient.workspace_id == item.workspace_id, RecordRecipient.work_item_id == item.id,
        RecordRecipient.hidden.is_(False),
    )
    audience = Membership.user_id == target if target else or_(
        (Membership.id == item.creator_membership_id) & item.creator_access, Membership.user_id.in_(direct),
    )
    users = await db.scalars(select(Membership).join(User, User.id == Membership.user_id).where(
        Membership.workspace_id == item.workspace_id, Membership.user_id != actor.user_id,
        Membership.role != "guest", *membership_is_current(), audience,
    ))
    for member in users:
        if member.notify_in_app:
            db.add(WorkspaceNotification(
                id=uuid4(), workspace_id=item.workspace_id, work_item_id=item.id, user_id=member.user_id,
                type=event, title=title, read=False, created_at=now_utc(),
            ))
        for channel, opted_in in (("email", member.notify_email), ("webhook", member.notify_webhook)):
            if opted_in:
                background.add_task(_deliver, item.workspace_id, item.id, member.user_id, channel)


async def remove_grants(db: AsyncSession, workspace_id: UUID, *, item_id: UUID | None = None,
                        user_id: UUID | None = None):
    """Caller holds the organization or record lock. Last removal restores private visibility."""
    if item_id is None and user_id is None:
        raise ValueError("Specify a record or a departing user")
    stmt = delete(RecordRecipient).where(RecordRecipient.workspace_id == workspace_id)
    if item_id is not None:
        stmt = stmt.where(RecordRecipient.work_item_id == item_id)
    if user_id is not None:
        stmt = stmt.where(RecordRecipient.user_id == user_id)
    affected = list(await db.scalars(stmt.returning(RecordRecipient.work_item_id)))
    if affected:
        remaining = select(RecordRecipient.user_id).where(
            RecordRecipient.workspace_id == workspace_id, RecordRecipient.work_item_id == WorkItem.id,
        ).exists()
        await db.execute(update(WorkItem).where(
            WorkItem.workspace_id == workspace_id, WorkItem.id.in_(affected), ~remaining,
        ).values(visibility="private").execution_options(synchronize_session=False))
