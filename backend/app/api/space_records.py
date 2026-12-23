"""Workspace records reference the original detail rows; only their owners can import them."""

import datetime as dt
from collections import defaultdict
from typing import Literal
from uuid import UUID

from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Response
from pydantic import BaseModel, Field, model_validator
from sqlalchemy import case, or_, select, tuple_
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm.attributes import flag_modified
from sqlalchemy.orm import aliased

from app.core.deps import get_current_user
from app.core.timezone import kst_today, now_utc, to_kst
from app.db import get_db
from app.models.comment import ItemComment
from app.models.favorite import ItemFavorite
from app.models.link import WorkLink
from app.models.migration_map import MigrationMap
from app.models.notification import Notification
from app.models.scm import ScmItemLink, ScmRepoLink
from app.models.share import Share
from app.models.space_work import RecordRecipient, WorkItem, WorkspaceLink
from app.models.user import User
from app.models.work import Goal, Issue, WorkSummary
from app.models.workspace import Membership, Organization, PersonalWorkspace
from app.services.space_history import attach_history, can_complete_shared, save_history, take_history
from app.services.record_collaboration import notify, remove_grants
from app.services.work_access import RelatedWork, WorkScope, assign_collection, creation_member, new_item, visible_to
from app.services.work_relations import add_relations, attach_collections, attach_relations
from app.services.workspaces import lock_organization, membership_is_current, require_membership

router = APIRouter(prefix="/api/workspaces/{workspace_id}", tags=["workspace records"])
Kind = Literal["summary", "issue", "goal"]
DETAILS = {"summary": WorkSummary, "issue": Issue, "goal": Goal}


class NewRecord(WorkScope):
    kind: Kind
    title: str = Field(min_length=1, max_length=200)
    body: str | None = Field(default=None, max_length=10000)
    date: dt.date | None = None


class RecordUpdate(BaseModel, extra="forbid"):
    done: bool | None = None
    resolution: str | None = Field(default=None, max_length=4000)
    collection_id: UUID | None = None
    related: list[RelatedWork] = Field(default_factory=list, max_length=30)

    @model_validator(mode="after")
    def check_fields(self):
        fields = self.model_fields_set
        if not fields or ("done" in fields and self.done is None) or ("resolution" in fields and self.done is None):
            raise ValueError("변경할 기록 속성을 확인해 주세요.")
        return self


async def current_member(workspace_id: UUID, user: User = Depends(get_current_user),
                         db: AsyncSession = Depends(get_db)) -> Membership:
    return await require_membership(db, workspace_id, user.id, for_update=True)


async def personal_owner(member: Membership = Depends(current_member), db: AsyncSession = Depends(get_db)):
    personal = await db.get(PersonalWorkspace, member.workspace_id)
    if not personal or personal.owner_user_id != member.user_id or member.role != "owner":
        raise HTTPException(403, "본인 개인 공간에서만 기존 자료를 옮길 수 있습니다.")
    return member


def _title(row):
    return row.title or (row.summary.strip()[:80] if isinstance(row, WorkSummary) else "") or "제목 없음"


def _out(member, item, row, legacy):
    if item.kind == "summary":
        date, body, status = row.work_date, row.summary, "recorded"
    else:
        date = row.target_date if item.kind == "goal" else to_kst(row.opened_at).date()
        body, status = row.description, row.status
    mine = item.creator_is(member.id) and member.role != "guest"
    result = dict(id=row.id, kind=item.kind, title=_title(row), body=body, date=date, status=status,
                  visibility=item.visibility, mine=mine, legacy=bool(legacy),
                  collection_id=item.collection_id, completed_at=None, activity_at=item.created_at)
    if item.kind == "issue" and row.status == "resolved":
        result["completed_at"] = row.resolved_at
    if item.kind == "goal" and row.status == "achieved":
        result["completed_at"] = row.achieved_at
    if mine and item.visibility in ("private", "user"):
        result["recipients"] = []
    if item.kind != "summary":
        result["resolution"] = row.resolution
    return result


def _scoped(member, kind):
    model = DETAILS[kind]
    legacy = select(MigrationMap.legacy_uuid).where(
        MigrationMap.work_item_id == WorkItem.id, MigrationMap.legacy_kind == kind,
        MigrationMap.legacy_uuid == model.id, MigrationMap.state == "mapped",
    ).exists()
    return (
        select(WorkItem, model, legacy)
        .join(model, model.work_item_id == WorkItem.id)
        .where(WorkItem.workspace_id == member.workspace_id, WorkItem.kind == kind, visible_to(member))
        .execution_options(workspace_records=True)
    )


@router.get("/records")
async def list_records(member: Membership = Depends(current_member), db: AsyncSession = Depends(get_db)):
    return await records_for_member(db, member, include_collaboration=True)


async def records_for_member(db, member, *, include_collaboration):
    rows = []
    for kind in DETAILS:
        rows.extend((await db.execute(_scoped(member, kind))).all())
    rows.sort(key=lambda r: (r[0].created_at, r[0].id), reverse=True)
    records = {row[0].id: _out(member, *row) for row in rows}
    if records:
        if include_collaboration:
            await attach_history(db, member, records)
        # History uses separate statements. Do not return later comments if a
        # recipient was removed between the first record query and this one.
        visible = set(await db.scalars(select(WorkItem.id).where(
            WorkItem.workspace_id == member.workspace_id, WorkItem.id.in_(records), visible_to(member),
        )))
        records = {key: value for key, value in records.items() if key in visible}
        await attach_collections(db, member, records)
        if include_collaboration:
            await attach_relations(db, member, records)
    return list(records.values())


class HiddenPreference(BaseModel, extra="forbid"):
    hidden: bool = Field(strict=True)


def _received(member, kind):
    model = DETAILS[kind]
    return (select(RecordRecipient, model)
            .select_from(RecordRecipient)
            .join(WorkItem, (WorkItem.id == RecordRecipient.work_item_id)
                  & (WorkItem.workspace_id == RecordRecipient.workspace_id))
            .join(model, model.work_item_id == WorkItem.id)
            .where(RecordRecipient.workspace_id == member.workspace_id, RecordRecipient.user_id == member.user_id,
                   WorkItem.kind == kind, WorkItem.visibility == "user")
            .execution_options(workspace_records=True))


@router.get("/hidden-records")
async def hidden_records(member: Membership = Depends(current_member), db: AsyncSession = Depends(get_db)):
    if member.role == "guest":
        return []
    records = []
    for kind in DETAILS:
        stmt = _received(member, kind).where(RecordRecipient.hidden.is_(True)).order_by(WorkItem.created_at.desc())
        for _, row in await db.execute(stmt):
            records.append(dict(kind=kind, id=row.id, title=_title(row)))
    return records


@router.patch("/records/{record_id}/hidden", status_code=204)
async def hide_received(record_id: UUID, kind: Kind, body: HiddenPreference,
                        member: Membership = Depends(current_member), db: AsyncSession = Depends(get_db)):
    if member.role == "guest":
        raise HTTPException(403, "게스트는 공유 설정을 변경할 수 없습니다.")
    stmt = _received(member, kind).where(DETAILS[kind].id == record_id)
    # Serialize with comments, notifications and revocation before changing the live grant.
    if not await db.scalar(stmt.with_for_update(of=WorkItem)):
        raise HTTPException(404, "받은 공유 기록을 찾을 수 없습니다.")
    grant = await db.scalar(stmt.with_for_update(of=RecordRecipient))
    if not grant:
        raise HTTPException(404, "받은 공유 기록을 찾을 수 없습니다.")
    grant.hidden = body.hidden
    await db.commit()
    return Response(status_code=204)


@router.post("/records", status_code=201)
async def create_record(background: BackgroundTasks, workspace_id: UUID, body: NewRecord, user: User = Depends(get_current_user),
                        db: AsyncSession = Depends(get_db)):
    member = await creation_member(db, workspace_id, user.id, body)
    return await add_record(db, member, body, background)


async def add_record(db, member, body, background: BackgroundTasks | None = None):
    # Non-HTTP callers (MCP) create private records without a response task queue.
    if body.visibility == "user" and background is None:
        raise ValueError("Direct shares require a delivery queue")
    item = await new_item(db, member, body.kind, body)
    fields = dict(work_item_id=item.id, user_id=member.user_id, title=body.title)
    if body.kind == "summary":
        row = WorkSummary(**fields, work_date=body.date or kst_today(), summary=body.body or body.title)
    elif body.kind == "goal":
        row = Goal(**fields, target_date=body.date, description=body.body)
    else:
        row = Issue(**fields, description=body.body)
    db.add(row)
    if body.visibility == "user":
        await notify(db, item, member, "share", f"새 공유: {body.title}", target=body.target_id, background=background)
    await db.flush()
    await add_relations(db, member, item, body.related)
    result = _out(member, item, row, False)
    await attach_relations(db, member, {item.id: result})
    if body.visibility == "user":
        await attach_history(db, member, {item.id: result})
    await db.commit()
    return result


@router.patch("/records/{record_id}")
async def toggle(background: BackgroundTasks, record_id: UUID, body: RecordUpdate, member: Membership = Depends(current_member),
                 db: AsyncSession = Depends(get_db), kind: Kind | None = None):
    editing = "collection_id" in body.model_fields_set or "related" in body.model_fields_set
    if body.done is not None and kind == "summary":
        raise HTTPException(422, "업무일지에는 완료 상태가 없습니다.")
    matches = []
    if member.role != "guest":
        for key in ([kind] if kind else (["issue", "goal"] if body.done is not None else DETAILS)):
            model = DETAILS[key]
            stmt = _scoped(member, key).where(model.id == record_id)
            for match in await db.execute(stmt.with_for_update(of=(WorkItem, model), key_share=True)):
                item = match[0]
                if item.creator_is(member.id) or (
                    not editing and body.done and await can_complete_shared(db, member, item)
                ):
                    matches.append(match)
    if not matches:
        raise HTTPException(404, "변경할 수 있는 항목이 없습니다.")
    if len(matches) != 1:
        raise HTTPException(409, "항목 종류를 지정해 주세요.")
    item, row, legacy = matches[0]
    if "collection_id" in body.model_fields_set:
        await assign_collection(db, member, item, body.collection_id)
    await add_relations(db, member, item, body.related)
    if body.done is not None:
        issue = item.kind == "issue"
        done, initial = ("resolved", "open") if issue else ("achieved", "active")
        if row.status not in (initial, done, "in_progress" if issue else initial):
            raise HTTPException(409, "종료하거나 중단한 항목은 변경할 수 없습니다.")
        if (row.status == done) != body.done:
            row.status = done if body.done else initial
            row.resolution = ((body.resolution or "").strip() or None) if body.done else None
            prefix = "resolved" if issue else "achieved"
            setattr(row, prefix + "_at", now_utc() if body.done else None)
            setattr(row, prefix + "_by", member.user_id if body.done else None)
            action = ("이슈 해결" if issue else "목표 달성") if body.done else "다시 열기"
            await notify(db, item, member, "complete" if body.done else "reopen", f"{action}: {_title(row)}", background=background)
    result = _out(member, item, row, legacy)
    await attach_collections(db, member, {item.id: result})
    await attach_relations(db, member, {item.id: result})
    await db.commit()
    return result


@router.delete("/records/{record_id}/share", status_code=204)
async def revoke_share(record_id: UUID, kind: Kind, member: Membership = Depends(current_member),
                       db: AsyncSession = Depends(get_db)):
    stmt = _scoped(member, kind).where(
        DETAILS[kind].id == record_id, WorkItem.creator_is(member.id),
        WorkItem.visibility == "user",
    ).with_for_update(of=WorkItem)
    match = (await db.execute(stmt)).one_or_none()
    if member.role == "guest" or not match or not match[2]:
        raise HTTPException(404, "해제할 공유를 찾을 수 없습니다.")
    item = match[0]
    await remove_grants(db, member.workspace_id, item_id=item.id)
    await db.commit()
    return Response(status_code=204)


def _hold_checks(kind, model, *, workspace_id=None):
    # Never silently move another participant's history into a private space.
    def outsider(column):
        other = column != model.user_id
        if workspace_id is None:
            return other
        audience = select(other_share.recipient_id).where(
            other_share.kind == kind, other_share.item_id == model.id,
        ).correlate(model)
        return other & column.not_in(audience)

    other_share = aliased(Share)
    shares = select(other_share.id).where(other_share.kind == kind, other_share.item_id == model.id)
    links = select(WorkLink.id).where(or_(
        (WorkLink.a_kind == kind) & (WorkLink.a_id == model.id),
        (WorkLink.b_kind == kind) & (WorkLink.b_id == model.id),
    ))
    if workspace_id is not None:
        # Hidden recipients keep a grant; an ineligible one blocks the whole record.
        eligible = (select(Membership.user_id).join(User, User.id == Membership.user_id)
                    .where(Membership.workspace_id == workspace_id, Membership.role != "guest",
                           *membership_is_current()).correlate(None))
        shares = shares.where(or_(
            other_share.owner_id != model.user_id,
            other_share.recipient_id == model.user_id, other_share.recipient_id.not_in(eligible),
        ))
    # Own links are checked as a complete component during both review flows.
    links = links.where(WorkLink.user_id != model.user_id)
    scm = or_(*(select(ref.id).where(ref.kind == kind, ref.item_id == model.id).exists()
                for ref in (ScmItemLink, ScmRepoLink)))
    history = or_(
        select(ItemFavorite.id).where(ItemFavorite.kind == kind, ItemFavorite.item_id == model.id,
                                      outsider(ItemFavorite.user_id)).exists(),
        select(ItemComment.id).where(ItemComment.kind == kind, ItemComment.item_id == model.id,
                                     outsider(ItemComment.author_id)).exists(),
        select(Notification.id).where(Notification.item_kind == kind, Notification.item_id == model.id,
                                      outsider(Notification.user_id)).exists(),
    )
    return dict(shared=shares.exists(), foreign_link=links.exists(), git=scm, history=history)


def _hold_reason(kind, model, *, workspace_id=None):
    checks = _hold_checks(kind, model, workspace_id=workspace_id)
    share_reason = ("공유 중인 기록은 개인 공간으로 이전할 수 없어요." if workspace_id is None
                    else "이 조직에서 공유를 유지할 수 없는 수신자가 있어요.")
    return case(
        (checks["shared"], share_reason),
        (checks["foreign_link"], "다른 사용자가 소유한 연결이 있어요."),
        (checks["git"], "Git과 연결된 기록이에요."),
        (checks["history"], "현재 작성자와 공유 대상 외의 사용자 이력이 남아 있어요."),
    )


MAX_BUNDLE = 100
MAX_LINKS = MAX_BUNDLE * (MAX_BUNDLE - 1) // 2


class ReviewRef(BaseModel):
    kind: Kind
    id: UUID
    title: str


class Confirmation(BaseModel):
    bundle: list[ReviewRef] | None = Field(default=None, max_length=MAX_BUNDLE)
    link_ids: list[UUID] = Field(default_factory=list, max_length=MAX_LINKS)


def _reference(record):
    return {field: record[field] for field in ("kind", "id", "title")}


def _endpoints(link):
    return (link.a_kind, link.a_id), (link.b_kind, link.b_id)


def _group_reviews(items, links, *, shared=False):
    graph = defaultdict(set)
    edges = defaultdict(list)
    for link in links:
        a, b = _endpoints(link)
        graph[a].add(b)
        graph[b].add(a)
        edges[a].append(link.id)

    visited = set()
    for key in items:
        if key in visited:
            continue
        group, pending = set(), [key]
        blocked = False
        while pending:
            node = pending.pop()
            if node in group:
                continue
            group.add(node)
            blocked |= node not in items or items[node]["blocked"] or node in graph[node]
            pending.extend(graph[node] - group)
        visited.update(group)
        blocked |= len(group) > MAX_BUNDLE
        if blocked:
            # Report only a category, never another record's title, repository or participant.
            cause = next((items[node]["reason"] for node in sorted(group)
                          if node in items and items[node].get("reason")), None)
            if len(group) > MAX_BUNDLE:
                reason = f"연결된 기록이 {MAX_BUNDLE}건을 넘어요."
            elif cause:
                reason = "함께 이전할 기록이 보류됐어요. " + cause
            else:
                reason = "연결된 기록이나 연결 상태를 확인해 주세요."
            for node in group:
                if node in items:
                    items[node]["blocked"] = True
                    items[node].setdefault("reason", reason)
            continue
        if len(group) == 1:
            continue
        bundle = []
        for node in sorted(group):
            item = items[node]
            ref = _reference(item)
            if shared and item.get("private"):
                ref.update(private=True, recipients=[])
            elif shared:
                ref["recipients"] = item.get("recipients") or [
                    {field: item[field] for field in ("recipient_id", "share_id", "recipient_name", "hidden")
                     if field in item}
                ]
            bundle.append(ref)
        link_ids = sorted(edge for node in group for edge in edges[node])
        for node in group:
            items[node].update(bundle=bundle, link_ids=link_ids)


async def _lock_details(db, member, keys):
    # On confirmation lock only the requested rows, then read associations in
    # a fresh statement. 0032's reference triggers also lock these detail rows.
    locked = {}
    if keys is not None:
        for kind, model in DETAILS.items():
            ids = [oid for k, oid in keys if k == kind]
            if ids:
                rows = await db.scalars(select(model).where(
                    model.user_id == member.user_id, model.work_item_id.is_(None), model.id.in_(ids),
                ).order_by(model.id).with_for_update())
                locked.update({(kind, row.id): row for row in rows})

    return locked


async def _review_plan(db, member, keys=None):
    locked = await _lock_details(db, member, keys)
    items = {}
    for kind, model in DETAILS.items():
        stmt = select(model, _hold_reason(kind, model)).where(
            model.user_id == member.user_id, model.work_item_id.is_(None),
        ).order_by(model.created_at.desc())
        if keys is not None:
            ids = [oid for k, oid in locked if k == kind]
            if not ids:
                continue
            stmt = stmt.where(model.id.in_(ids))
        for row, reason in await db.execute(stmt):
            items[kind, row.id] = dict(kind=kind, id=row.id, title=_title(row), blocked=bool(reason))
            if reason:
                items[kind, row.id]["reason"] = reason

    links = await _review_links(db, member, locked if keys is not None else None)
    _group_reviews(items, links)
    return items, locked, links


async def _review_links(db, member, locked):
    stmt = select(WorkLink).where(WorkLink.user_id == member.user_id)
    if locked is not None:
        stmt = stmt.where(or_(
            tuple_(WorkLink.a_kind, WorkLink.a_id).in_(list(locked)),
            tuple_(WorkLink.b_kind, WorkLink.b_id).in_(list(locked)),
        )).order_by(WorkLink.id).with_for_update()
    return (await db.scalars(stmt)).all()


@router.get("/review")
async def review(member: Membership = Depends(personal_owner), db: AsyncSession = Depends(get_db)):
    items, _, _ = await _review_plan(db, member)
    return list(items.values())


async def _move_detail(db, member, kind, row, shares=()):
    allowed = {member.user_id}
    scope = WorkScope()
    if shares:
        allowed.update(s.recipient_id for s in shares)
        scope = WorkScope(visibility="user", target_id=shares[0].recipient_id)
    history = await take_history(db, kind, row.id, allowed, shares)
    await db.execute(insert(MigrationMap).values(legacy_kind=kind, legacy_uuid=row.id).on_conflict_do_nothing())
    mapping = await db.get(MigrationMap, (kind, row.id), with_for_update=True)
    if mapping.state != "awaiting_review":
        raise HTTPException(409, "이미 처리된 항목입니다.")
    item = await new_item(db, member, kind, scope, imported_share=bool(shares),
                          hidden=bool(shares and shares[0].hidden))
    # new_item creates the initial user grant; all other locked recipients
    # inherit the same completion rights, never a workspace-wide grant.
    db.add_all(RecordRecipient(workspace_id=member.workspace_id, work_item_id=item.id,
                               user_id=s.recipient_id, can_complete=True, hidden=s.hidden) for s in shares[1:])
    save_history(db, item, history)
    item.created_at = row.created_at
    row.work_item_id = item.id
    flag_modified(row, "updated_at")  # Preserve the source edit time.
    mapping.state, mapping.work_item_id = "mapped", item.id
    return item


@router.post("/review/{kind}/{record_id}")
async def import_record(kind: Kind, record_id: UUID, body: Confirmation | None = None,
                        member: Membership = Depends(personal_owner), db: AsyncSession = Depends(get_db)):
    anchor = (kind, record_id)
    bundle = body.bundle if body else None
    confirmed = {(ref.kind, ref.id): ref.title for ref in bundle or []}
    keys = set(confirmed) | {anchor}
    items, locked, links = await _review_plan(db, member, keys)
    if anchor not in items:
        raise HTTPException(404, "이관 가능한 항목이 없습니다.")
    selected = items[anchor]
    expected = {(ref["kind"], ref["id"]): ref["title"] for ref in selected.get("bundle", [])}
    approved_links = sorted(body.link_ids) if body else []
    if (selected["blocked"] or confirmed != expected or len(confirmed) != len(bundle or [])
            or approved_links != selected.get("link_ids", [])):
        raise HTTPException(409, "이전 대상이나 연결 상태가 변경되었습니다. 다시 검토해 주세요.")

    return await _move_group(db, member, anchor, locked, links, {})


async def _move_group(db, member, anchor, locked, links, audiences):
    # Remove legacy edges before 0032 checks for remaining dependencies. One
    # transaction restores them on any mapping, detail or new-edge failure.
    for link in links:
        await db.delete(link)
    await db.flush()
    moved = {key: await _move_detail(db, member, key[0], row, audiences.get(key, ()))
             for key, row in locked.items()}
    for link in links:
        a, b = sorted(moved[key].id for key in _endpoints(link))
        db.add(WorkspaceLink(id=link.id, workspace_id=member.workspace_id,
                             a_id=a, b_id=b, created_at=link.created_at))
    await db.commit()
    return _out(member, moved[anchor], locked[anchor], True)


class ApprovedRecipient(BaseModel, extra="forbid"):
    recipient_id: UUID
    share_id: UUID
    hidden: bool = Field(default=False, strict=True)


def _matches_recipients(approved, shares):
    return (len(approved) == len(shares)
            and {(r.recipient_id, r.share_id, r.hidden) for r in approved}
            == {(s.recipient_id, s.id, s.hidden) for s in shares})


class SharedRef(ReviewRef, extra="forbid"):
    recipients: list[ApprovedRecipient]
    private: bool = Field(default=False, strict=True)


class SharedBundle(BaseModel, extra="forbid"):
    bundle: list[SharedRef] = Field(min_length=2, max_length=MAX_BUNDLE)
    link_ids: list[UUID] = Field(min_length=1, max_length=MAX_LINKS)

    def matches(self, selected, audiences):
        expected = {(ref["kind"], ref["id"]): ref["title"] for ref in selected.get("bundle", [])}
        approved = {(ref.kind, ref.id): ref.title for ref in self.bundle}
        if (len(approved) != len(self.bundle) or approved != expected
                or sorted(self.link_ids) != selected.get("link_ids")):
            return False
        for ref in self.bundle:
            shares = audiences[ref.kind, ref.id]
            if ref.private != (not shares) or not _matches_recipients(ref.recipients, shares):
                return False
        return True


class SharedConfirmation(BaseModel, extra="forbid"):
    title: str
    hidden: bool = Field(default=False, strict=True)
    recipient_id: UUID | None = None
    share_id: UUID | None = None
    recipients: list[ApprovedRecipient] | None = None

    def matches(self, shares):
        if self.recipients is None:
            return len(shares) == 1 and _matches_recipients([self], shares)
        return (self.recipient_id is None and self.share_id is None and not self.hidden
                and len(shares) >= 2 and _matches_recipients(self.recipients, shares))


def _shared_candidates(member, kind):
    model = DETAILS[kind]
    return (
        select(model, Share, User.name, _hold_reason(kind, model, workspace_id=member.workspace_id))
        .select_from(model)
        .join(Share, (Share.kind == kind) & (Share.item_id == model.id))
        .join(User, User.id == Share.recipient_id)
        .where(
            model.user_id == member.user_id, model.work_item_id.is_(None),
        )
    )


@router.get("/shared-review")
async def shared_review(member: Membership = Depends(current_member), db: AsyncSession = Depends(get_db)):
    if member.role == "guest" or not await db.get(Organization, member.workspace_id):
        raise HTTPException(403, "조직 구성원만 공유 기록을 이전할 수 있습니다.")
    items, _, _ = await _shared_plan(db, member)
    return [item for item in items.values() if not item["blocked"] and not item.get("private")]


@router.get("/shared-review/holds")
async def shared_holds(member: Membership = Depends(current_member), db: AsyncSession = Depends(get_db)):
    if member.role == "guest" or not await db.get(Organization, member.workspace_id):
        raise HTTPException(403, "조직 구성원만 공유 기록을 검토할 수 있습니다.")
    items, _, _ = await _shared_plan(db, member)
    return [dict(**_reference(item), reason=item.get("reason", "연결된 기록이나 묶음 크기를 확인해 주세요."))
            for item in items.values() if item["blocked"] and not item.get("private")]


async def _shared_plan(db, member, locked=None):
    items = {}
    audiences = {}
    links = await _review_links(db, member, locked)
    linked = {key for link in links for key in _endpoints(link)}
    for kind, model in DETAILS.items():
        stmt = _shared_candidates(member, kind).order_by(model.created_at.desc(), model.id, Share.id)
        if locked is not None:
            ids = [oid for k, oid in locked if k == kind]
            if not ids:
                continue
            stmt = stmt.where(model.id.in_(ids)).with_for_update(of=(Share, User))
        grouped = defaultdict(list)
        for row, share, name, reason in await db.execute(stmt):
            if reason:
                items[kind, row.id] = dict(kind=kind, id=row.id, title=_title(row), blocked=True, reason=reason)
            else:
                grouped[row].append((share, name))
        for row, entries in grouped.items():
            audiences[kind, row.id] = tuple(share for share, _ in entries)
            recipients = [dict(share_id=s.id, recipient_id=s.recipient_id, recipient_name=name,
                               **({"hidden": True} if s.hidden else {}))
                          for s, name in entries]
            audience = recipients[0] if len(recipients) == 1 else dict(
                share_id=None, recipient_id=None, recipient_name=None, recipients=recipients,
            )
            items[kind, row.id] = dict(kind=kind, id=row.id, title=_title(row), blocked=False, **audience)
        # Only an explicitly confirmed linked component may bring private
        # records into an organization. Never offer a private anchor.
        missing = [oid for k, oid in linked if k == kind and (k, oid) not in items
                   and (locked is None or (k, oid) in locked)]
        if missing:
            private = select(model, _hold_reason(kind, model)).where(
                model.user_id == member.user_id, model.work_item_id.is_(None), model.id.in_(missing),
            )
            for row, reason in await db.execute(private):
                items[kind, row.id] = dict(kind=kind, id=row.id, title=_title(row), blocked=bool(reason), private=True)
                if reason:
                    items[kind, row.id]["reason"] = reason
                audiences[kind, row.id] = ()
    _group_reviews(items, links, shared=True)
    return items, audiences, links


@router.post("/shared-review/{kind}/{record_id}")
async def import_shared(workspace_id: UUID, kind: Kind, record_id: UUID, body: SharedConfirmation | SharedBundle,
                        user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)):
    # Use the same lock order as membership removal. A record can be eligible in
    # several organizations; only the explicitly selected space may receive it.
    await lock_organization(db, workspace_id)
    member = await require_membership(db, workspace_id, user.id, for_update=True)
    if member.role == "guest":
        raise HTTPException(403, "게스트는 공유 기록을 이전할 수 없습니다.")
    anchor = (kind, record_id)
    keys = {anchor}
    if isinstance(body, SharedBundle):
        keys.update((ref.kind, ref.id) for ref in body.bundle)
    locked = await _lock_details(db, member, keys)
    if anchor not in locked:
        raise HTTPException(404, "이관 가능한 항목이 없습니다.")
    items, audiences, links = await _shared_plan(db, member, locked)
    selected = items.get(anchor)
    valid = selected is not None and not selected["blocked"] and not selected.get("private")
    if valid and isinstance(body, SharedBundle):
        valid = body.matches(selected, audiences)
    elif valid:
        valid = not links and body.title == selected["title"] and body.matches(audiences[anchor])
    if valid:
        # Recheck the entire audience after waiting for the source/user locks.
        recipients = {s.recipient_id for shares in audiences.values() for s in shares}
        current = await db.scalars(
            select(Membership.user_id).join(User, User.id == Membership.user_id)
            .where(Membership.workspace_id == workspace_id, Membership.user_id.in_(recipients),
                   Membership.role != "guest", *membership_is_current())
            .order_by(Membership.user_id).with_for_update(of=Membership)
        )
        valid = set(current) == recipients
    if not valid:
        raise HTTPException(409, "공유 대상이나 기록, 연결이 변경되었습니다. 다시 검토해 주세요.")
    return await _move_group(db, member, anchor, locked, links, audiences)
