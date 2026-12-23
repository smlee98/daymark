"""관리자 보고서/설정 API. require_admin."""

import datetime as dt
import io
import uuid
import zipfile

from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.deps import require_admin
from app.core.integrations import require_llm_available
from app.core.periods import PERIODS, period_bounds
from app.core.ratelimit import client_ip
from app.core.timezone import kst_today
from app.db import get_db
from app.models.report import AppSettings, Report
from app.models.user import STATUS_ACTIVE, User
from app.services import audit
from app.schemas.report import (
    GenerateReportIn,
    ModelsOut,
    ReportOut,
    SettingsOut,
    SettingsUpdate,
)
from app.services import llm, reports
from app.services.legacy_access import legacy_user_ids
from app.services import shares as shares_svc

router = APIRouter(prefix="/api/admin", tags=["reports"], dependencies=[Depends(require_admin)])

_DOCX_MIME = "application/vnd.openxmlformats-officedocument.wordprocessingml.document"


def _to_out(r: Report) -> ReportOut:
    return ReportOut(
        id=r.id,
        user_id=r.user_id,
        period_type=r.period_type,
        period_start=r.period_start,
        period_end=r.period_end,
        content_md=r.content_md,
        model=r.model,
        generated_at=r.generated_at,
        has_docx=r.docx is not None,
    )


@router.get("/llm/models", response_model=ModelsOut, dependencies=[Depends(require_llm_available)])
async def llm_models(db: AsyncSession = Depends(get_db)) -> ModelsOut:
    row = await reports.get_settings_row(db)
    await db.commit()
    try:
        models = await llm.list_models()
    except Exception as e:
        raise HTTPException(status_code=502, detail="LLM 서버의 모델 목록을 불러오지 못했습니다.") from e
    return ModelsOut(models=models, default_model=row.default_model)


def _settings_out(row) -> SettingsOut:
    prompt = (row.report_prompt or "").strip()
    return SettingsOut(
        report_options=reports.report_options(row.default_model),
        default_model=row.default_model,
        report_prompt=prompt or reports.DEFAULT_REPORT_PROMPT,
        report_prompt_is_default=not prompt,
    )


@router.get("/settings", response_model=SettingsOut)
async def get_settings(db: AsyncSession = Depends(get_db)) -> SettingsOut:
    row = await reports.get_settings_row(db)
    await db.commit()
    return _settings_out(row)


@router.put("/settings", response_model=SettingsOut)
async def put_settings(body: SettingsUpdate, db: AsyncSession = Depends(get_db)) -> SettingsOut:
    row = await reports.get_settings_row(db)
    if "default_model" in body.model_fields_set:
        row.default_model = (body.default_model or "").strip() or None
    if body.report_prompt is not None:
        # 빈 문자열/기본값과 동일하면 NULL로 저장(기본값 사용)
        p = body.report_prompt.strip()
        row.report_prompt = None if (not p or p == reports.DEFAULT_REPORT_PROMPT.strip()) else p
    await db.commit()
    return _settings_out(row)


@router.post("/reports/generate", response_model=ReportOut, dependencies=[Depends(require_llm_available)])
async def generate_report(
    body: GenerateReportIn,
    request: Request,
    actor: User = Depends(require_admin),
    db: AsyncSession = Depends(get_db),
) -> ReportOut:
    return await _generate(body, request, actor, db, ai=True)


@router.post("/reports/basic", response_model=ReportOut)
async def generate_basic_report(
    body: GenerateReportIn,
    request: Request,
    actor: User = Depends(require_admin),
    db: AsyncSession = Depends(get_db),
) -> ReportOut:
    return await _generate(body, request, actor, db, ai=False)


async def _generate(body, request, actor, db, *, ai: bool) -> ReportOut:
    if body.period_type not in PERIODS:
        raise HTTPException(status_code=400, detail=f"period_type must be one of {PERIODS}")
    user = (await db.execute(select(User).where(User.id == body.user_id, User.id.in_(legacy_user_ids())))).scalar_one_or_none()
    if user is None:
        raise HTTPException(status_code=404, detail="사용자를 찾을 수 없습니다")

    model = None
    if ai:
        model = (await reports.get_settings_row(db)).default_model
        if not reports.report_options(model).allow_report_data:
            raise HTTPException(403, "AI 보고서 데이터 전송이 허용되지 않았습니다.")
        if not model:
            raise HTTPException(409, "설정에서 AI 모델을 먼저 선택하세요.")
    try:
        report = await reports.generate(
            db, user, body.period_type, body.period_start, model, body.force, template=body.template
        )
    except HTTPException:
        raise
    except Exception:
        message = "AI 보고서를 생성하지 못했습니다." if ai else "기본 보고서를 생성하지 못했습니다."
        raise HTTPException(502 if ai else 500, detail=message) from None

    await audit.log(
        db,
        "report.generate",
        actor=actor,
        target=str(report.id),
        detail=f"user={body.user_id} {body.period_type} ai={ai} force={body.force}",
        ip=client_ip(request),
    )
    await db.commit()
    return _to_out(report)


@router.get("/reports/overview")
async def reports_overview(month: str | None = Query(None), db: AsyncSession = Depends(get_db)) -> dict:
    """월별 보고서 현황 — 해당 월의 주차(월요일 시작)들과 월간에 대해, 사용자별 생성 여부.
    month: YYYY-MM (기본: KST 현재 월)."""
    today = kst_today()
    try:
        y, m = (int(x) for x in month.split("-")) if month else (today.year, today.month)
        first = dt.date(y, m, 1)
    except (ValueError, AttributeError):
        raise HTTPException(status_code=400, detail="month는 YYYY-MM 형식")
    _, month_end = period_bounds("monthly", first)

    # 그 월에 속한 월요일들 = 주차 앵커
    mondays = [first + dt.timedelta(days=i) for i in range((month_end - first).days + 1)
               if (first + dt.timedelta(days=i)).weekday() == 0]

    users = (
        await db.execute(select(User).where(User.status == STATUS_ACTIVE, User.id.in_(legacy_user_ids())).order_by(User.name, User.name_ordinal))
    ).scalars().all()
    names = await shares_svc.display_names(db, {u.id for u in users})

    # docx 바이트는 로드하지 않는다(존재 여부만)
    anchors = mondays + [first]
    rows = (
        await db.execute(
            select(Report.id, Report.user_id, Report.period_type, Report.period_start,
                   Report.generated_at, Report.model, Report.docx.isnot(None))
            .where(Report.user_id.in_(legacy_user_ids()), Report.period_start.in_(anchors), Report.period_type.in_(["weekly", "monthly"]))
        )
    ).all()
    by_key: dict[tuple, dict] = {}
    for rid_, uid, ptype, pstart, gen_at, model_, has_docx in rows:
        by_key[(ptype, pstart, uid)] = {
            "report_id": str(rid_), "generated_at": gen_at.isoformat(), "model": model_, "has_docx": has_docx,
        }

    def section(ptype: str, anchor: dt.date) -> dict:
        s, e = period_bounds(ptype, anchor)
        return {
            "period_start": s.isoformat(),
            "period_end": e.isoformat(),
            "reports": {str(u.id): by_key.get((ptype, s, u.id)) for u in users},
        }

    return {
        "report_options": reports.report_options(await db.scalar(
            select(AppSettings.default_model).where(AppSettings.id == 1)
        )),
        "month": f"{y:04d}-{m:02d}",
        "users": [{"user_id": str(u.id), "display_name": names.get(u.id, u.name)} for u in users],
        "weeks": [{**section("weekly", mo), "label": f"{i + 1}주차"} for i, mo in enumerate(mondays)],
        "monthly": section("monthly", first),
    }


@router.get("/reports/download-bulk")
async def download_bulk(
    period_type: str = Query(...),
    period_start: dt.date = Query(...),
    db: AsyncSession = Depends(get_db),
) -> Response:
    """해당 기간(주차/월)의 모든 사용자 보고서 DOCX 를 ZIP 으로 일괄 다운로드."""
    if period_type not in ("weekly", "monthly"):
        raise HTTPException(status_code=400, detail="period_type은 weekly|monthly")
    start, _end = period_bounds(period_type, period_start)
    rows = (
        await db.execute(
            select(Report).where(
                Report.user_id.in_(legacy_user_ids()), Report.period_type == period_type, Report.period_start == start, Report.docx.isnot(None)
            )
        )
    ).scalars().all()
    if not rows:
        raise HTTPException(status_code=404, detail="해당 기간에 생성된 보고서(DOCX)가 없습니다")
    names = await shares_svc.display_names(db, {r.user_id for r in rows})
    label = "주간" if period_type == "weekly" else "월간"

    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as zf:
        for r in rows:
            uname = (names.get(r.user_id) or "사용자").replace("/", "_").replace("\\", "_")
            zf.writestr(f"{uname}_{label}_{start.isoformat()}.docx", bytes(r.docx))
    fname_ascii = f"{period_type}_reports_{start.isoformat()}.zip"
    return Response(
        content=buf.getvalue(),
        media_type="application/zip",
        headers={"Cache-Control": "private, no-store", "Content-Disposition": f'attachment; filename="{fname_ascii}"'},
    )


@router.get("/reports/{rid}", response_model=ReportOut)
async def get_report(rid: uuid.UUID, db: AsyncSession = Depends(get_db)) -> ReportOut:
    r = (await db.execute(select(Report).where(Report.id == rid, Report.user_id.in_(legacy_user_ids())))).scalar_one_or_none()
    if r is None:
        raise HTTPException(status_code=404, detail="보고서를 찾을 수 없습니다")
    return _to_out(r)


@router.get("/reports/{rid}/download.docx")
async def download_docx(rid: uuid.UUID, db: AsyncSession = Depends(get_db)) -> Response:
    r = (await db.execute(select(Report).where(Report.id == rid, Report.user_id.in_(legacy_user_ids())))).scalar_one_or_none()
    if r is None or r.docx is None:
        raise HTTPException(status_code=404, detail="DOCX를 찾을 수 없습니다")
    fname = f"report_{r.period_type}_{r.period_start.isoformat()}.docx"
    return Response(
        content=bytes(r.docx),
        media_type=_DOCX_MIME,
        headers={"Cache-Control": "private, no-store", "Content-Disposition": f'attachment; filename="{fname}"'},
    )
