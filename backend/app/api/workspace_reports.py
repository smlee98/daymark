"""Private, non-AI DOCX exports. Only immutable source references are persisted."""

import hashlib
import json
import re
from io import BytesIO
from uuid import UUID

from docx import Document
from fastapi import APIRouter, Depends, HTTPException, Response
from pydantic import BaseModel
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from starlette.concurrency import run_in_threadpool

from app.api.space_records import current_member
from app.api.workspace_insights import _visible
from app.core.timezone import to_kst
from app.db import get_db
from app.models.workspace import Membership
from app.models.workspace_report import WorkspaceReport, WorkspaceReportSource
from app.services.organization_lifecycle import log_member_action
from app.services.workspaces import require_membership

router = APIRouter(prefix="/api/workspaces/{workspace_id}/reports", tags=["workspace reports"])
MAX_ITEMS = 1000
KINDS = {"summary": "업무 요약", "issue": "이슈", "goal": "목표", "task": "할 일"}
STATUS = {"open": "미완료", "done": "완료", "recorded": "기록", "in_progress": "진행 중",
          "resolved": "해결", "closed": "종료", "active": "진행 중", "achieved": "달성", "dropped": "중단"}


class ReportRequest(BaseModel, extra="forbid"):
    """The client cannot supply sources, a different user, or a visibility override."""


async def reporter(member: Membership = Depends(current_member)):
    if member.role == "guest":
        raise HTTPException(403, "게스트는 보고서를 사용할 수 없습니다.")
    return member


def _owned(member):
    return select(WorkspaceReport).where(
        WorkspaceReport.workspace_id == member.workspace_id, WorkspaceReport.membership_id == member.id,
        WorkspaceReport.invalidated_at.is_(None),
    )


async def _sources(db, member, report=None):
    items = _visible(member, titles_only=True).c
    stmt = select(items.work_item_id, items.kind, items.title, items.status)
    if report is not None:
        stmt = stmt.where(items.work_item_id.in_(select(WorkspaceReportSource.work_item_id).where(
            WorkspaceReportSource.workspace_id == member.workspace_id, WorkspaceReportSource.report_id == report.id,
        )))
    stmt = stmt.order_by(items.created_at.desc(), items.work_item_id).limit(MAX_ITEMS + 1)
    rows = (await db.execute(stmt.execution_options(workspace_records=True))).all()
    # A lost source, a changed title/status or a missing mapping invalidates the whole file.
    data = [(str(r.work_item_id), r.kind, r.title, r.status) for r in rows]
    digest = hashlib.sha256(json.dumps(data, ensure_ascii=False).encode()).hexdigest()
    if report is not None and digest != report.digest:
        raise HTTPException(409, "원본 또는 열람 권한이 바뀌었습니다. 다시 생성해 주세요.")
    return rows, digest


def _summary(rows):
    counts = {kind: {"total": 0, "completed": 0} for kind in KINDS}
    for row in rows:
        counts[row.kind]["total"] += 1
        counts[row.kind]["completed"] += int(row.status in ("done", "resolved", "achieved"))
    return dict(total=len(rows), completed=sum(c["completed"] for c in counts.values()), by_kind=counts)


def _render(created_at, rows):
    doc = Document()
    doc.add_heading("공간 업무 보고서", level=0)
    doc.add_paragraph(f"생성 기준: {to_kst(created_at):%Y-%m-%d %H:%M %Z} · 본인 열람 범위")
    summary = _summary(rows)
    doc.add_paragraph(f"전체 {summary['total']}건 · 완료 {summary['completed']}건")
    for kind, label in KINDS.items():
        counts = summary["by_kind"][kind]
        if not counts["total"]:
            continue
        doc.add_heading(f"{label} · {counts['total']}건", level=1)
        for row in rows:
            if row.kind == kind:
                title = re.sub(r"[\x00-\x1f\ufffe\uffff]", " ", row.title)
                doc.add_paragraph(f"[{STATUS.get(row.status, row.status)}] {title}", style="List Bullet")
    output = BytesIO()
    doc.save(output)
    return output.getvalue()


@router.get("")
async def recent(member: Membership = Depends(reporter), db: AsyncSession = Depends(get_db)):
    stmt = _owned(member).order_by(WorkspaceReport.created_at.desc(), WorkspaceReport.id.desc()).limit(20)
    return [dict(id=row.id, created_at=row.created_at) for row in await db.scalars(stmt)]


@router.post("", status_code=201)
async def generate(body: ReportRequest, member: Membership = Depends(reporter), db: AsyncSession = Depends(get_db)):
    rows, digest = await _sources(db, member)
    if not rows:
        raise HTTPException(409, "보고서에 포함할 업무가 없습니다.")
    if len(rows) > MAX_ITEMS:
        raise HTTPException(413, "보고서는 최대 1,000건까지 지원합니다.")
    report = WorkspaceReport(workspace_id=member.workspace_id, membership_id=member.id, digest=digest)
    db.add(report)
    await db.flush()
    db.add_all(WorkspaceReportSource(workspace_id=member.workspace_id, report_id=report.id,
                                     work_item_id=row.work_item_id) for row in rows)
    await log_member_action(db, member, "report_created")
    await db.commit()
    return dict(id=report.id, created_at=report.created_at, **_summary(rows))


@router.get("/{report_id}/download")
async def download(report_id: UUID, member: Membership = Depends(reporter), db: AsyncSession = Depends(get_db)):
    report = await db.scalar(_owned(member).where(WorkspaceReport.id == report_id))
    if not report:
        raise HTTPException(404, "보고서를 찾을 수 없습니다.")
    rows, _ = await _sources(db, member, report)
    content = await run_in_threadpool(_render, report.created_at, rows)
    # Rendering can take time. Check again before releasing bytes or logging success.
    await require_membership(db, member.workspace_id, member.user_id)
    await _sources(db, member, report)
    await log_member_action(db, member, "report_downloaded")
    await db.commit()
    return Response(content, media_type="application/vnd.openxmlformats-officedocument.wordprocessingml.document",
                    headers={"Cache-Control": "private, no-store",
                             "Content-Disposition": f'attachment; filename="workspace-{report_id}.docx"'})
