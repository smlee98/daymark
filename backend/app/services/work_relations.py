"""Workspace graph independent of audience; both visible endpoints are required."""

from uuid import uuid4

from fastapi import HTTPException
from sqlalchemy import func, or_, select, union_all
from sqlalchemy.dialects.postgresql import insert

from app.core.timezone import now_utc
from app.models.groups import ProjectMember
from app.models.space_work import Task, WorkItem, WorkspaceLink
from app.models.work import Goal, Issue, WorkSummary
from app.services.work_access import visible_to


def _allowed_pair(a, b):
    return frozenset((a, b)) in (
        frozenset(("task", "issue")), frozenset(("summary", "task")), frozenset(("summary", "issue")),
    )


def _labels(member):
    statements = []
    for kind, detail, label in (
        ("task", Task, Task.title), ("issue", Issue, Issue.title), ("goal", Goal, Goal.title),
        ("summary", WorkSummary, func.coalesce(
            func.nullif(WorkSummary.title, ""), func.nullif(func.left(func.btrim(WorkSummary.summary), 80), ""),
            "제목 없음",
        )),
    ):
        item_fk = detail.id if kind == "task" else detail.work_item_id
        statements.append(select(WorkItem.id.label("item_id"), WorkItem.kind, detail.id.label("detail_id"),
                                 label.label("title"))
                          .join(detail, item_fk == WorkItem.id)
                          .where(WorkItem.workspace_id == member.workspace_id, WorkItem.kind == kind, visible_to(member)))
    return union_all(*statements).subquery()


async def add_relations(db, member, item, related):
    if not related:
        return
    ids = {(r.kind, r.id) for r in related}
    if any(not _allowed_pair(item.kind, kind) for kind, _ in ids):
        raise HTTPException(422, "연결할 수 없는 업무 종류입니다.")
    labels = _labels(member)
    rows = await db.execute(select(labels.c.kind, labels.c.detail_id, labels.c.item_id)
                            .where(labels.c.detail_id.in_({r.id for r in related}))
                            .execution_options(workspace_records=True))
    targets = {work_id for kind, ref_id, work_id in rows if (kind, ref_id) in ids}
    if len(targets) != len(ids):
        raise HTTPException(404, "연결할 업무를 찾을 수 없습니다.")
    pairs = sorted(tuple(sorted((item.id, target))) for target in targets)
    await db.execute(insert(WorkspaceLink).values([
        dict(id=uuid4(), workspace_id=member.workspace_id, a_id=a, b_id=b, created_at=now_utc()) for a, b in pairs
    ]).on_conflict_do_nothing(constraint="uq_workspace_link_pair"))


async def attach_collections(db, member, results):
    collection_ids = {item["collection_id"] for item in results.values() if item["collection_id"] is not None}
    if not collection_ids:
        return
    # A work item may be shared with someone who is not in its classification project.
    allowed = set(await db.scalars(select(ProjectMember.project_id).where(
        ProjectMember.workspace_id == member.workspace_id, ProjectMember.user_id == member.user_id,
        ProjectMember.project_id.in_(collection_ids),
    )))
    for item in results.values():
        if item["collection_id"] not in allowed:
            item["collection_id"] = None


async def attach_relations(db, member, results):
    if not results:
        return
    visible = select(WorkItem.id).where(WorkItem.workspace_id == member.workspace_id, visible_to(member))
    links = await db.execute(select(WorkspaceLink.a_id, WorkspaceLink.b_id).where(
        WorkspaceLink.workspace_id == member.workspace_id,
        or_(WorkspaceLink.a_id.in_(results), WorkspaceLink.b_id.in_(results)),
        WorkspaceLink.a_id.in_(visible), WorkspaceLink.b_id.in_(visible),
    ).order_by(WorkspaceLink.created_at, WorkspaceLink.id))
    edges = links.all()
    if not edges:
        return
    labels = _labels(member)
    neighbors = {key for edge in edges for key in edge}
    refs = {
        work_id: dict(kind=kind, id=detail_id, title=title)
        for work_id, kind, detail_id, title in await db.execute(select(labels)
            .where(labels.c.item_id.in_(neighbors)).execution_options(workspace_records=True))
    }
    for a_id, b_id in edges:
        if a_id in refs and b_id in refs:
            for source, target in ((a_id, b_id), (b_id, a_id)):
                if source in results:
                    results[source].setdefault("links", []).append(refs[target])
