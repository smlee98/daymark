"""보고서 생성/캐시 서비스. 캐시 키 (user, period_type, period_start)."""

import datetime as dt
import re

from fastapi import HTTPException
from sqlalchemy import select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import get_settings
from app.core.integrations import llm_available
from app.core.timezone import now_utc
from app.schemas.report import ReportOptions
from app.core.periods import kst_utc_range, period_bounds
from app.models.report import AppSettings, Report
from app.models.user import User
from app.models.work import Goal, Issue, WorkSummary
from app.services import docx_report, identity, llm
from app.services.legacy_access import legacy_user_ids

_PERIOD_LABEL = {"daily": "일간", "weekly": "주간", "monthly": "월간"}

# 보고서 작성 시스템 프롬프트 기본값. 관리자가 설정에서 비워두면 이 값을 사용(app_settings.report_prompt).
DEFAULT_REPORT_PROMPT = (
    "당신은 팀의 업무 보고서를 작성하는 도우미입니다. 주어진 업무 데이터를 바탕으로 "
    "한국어 '개조식' 업무 보고서를 작성합니다.\n"
    "작성 규칙(반드시 준수):\n"
    "1) 마크다운 문법을 절대 쓰지 마세요. #, *, **, 백틱(`), 표, 링크 등 일체 금지. 일반 텍스트로만 작성합니다.\n"
    "2) 개조식으로 작성: 각 항목은 한 줄에 하나씩, 간결한 명사형(예: '~ 완료', '~ 진행 중')으로 끝맺습니다.\n"
    "3) 섹션 제목은 번호와 제목만 사용: '1. 업무 요약', '2. 핵심 이슈', '3. 목표 진행', '4. 총평'.\n"
    "4) 항목 머리기호는 'ㅇ' 를 쓰고, 하위 항목은 두 칸 들여쓰기 후 '-' 를 씁니다.\n"
    "5) 전문용어·약어·영문 고유명사·코드/식별자 대신, 처음 보는 사람도 이해할 수 있는 쉬운 우리말로 풀어 씁니다.\n"
    "   업무 제목 앞의 [솔루션명/업무명] 표시는 어떤 솔루션/업무인지 구분용이므로 그대로 살려 분류에 활용합니다.\n"
    "6) 사실 기반으로 과장 없이 간결하게. '4. 총평'은 2~3줄로 진행 상황을 요약합니다."
)


def report_options(model: str | None) -> ReportOptions:
    config = get_settings()
    return ReportOptions(
        provider=config.llm_provider, allow_report_data=config.llm_allow_report_data,
        ai_ready=llm_available() and config.llm_allow_report_data and bool(model),
        schedule_mode=config.report_schedule_mode, weekly_hour=config.report_weekly_hour,
        monthly_hour=config.report_monthly_hour, template=config.report_template,
    )


def _to_plain(text: str) -> str:
    """모델이 혹시 마크다운을 섞어도 일반 개조식 텍스트로 정제(강조/제목/불릿 기호 정리)."""
    out: list[str] = []
    for raw in text.splitlines():
        line = raw.replace("**", "").replace("__", "").replace("`", "")
        m = re.match(r"^\s*#{1,6}\s+(.*)$", line)  # '## 제목' → '제목'
        if m:
            line = m.group(1)
        line = re.sub(r"^(\s*)[*+]\s+", r"\1- ", line)  # '* 항목' → '- 항목'
        out.append(line.rstrip())
    return "\n".join(out).strip() + "\n"


async def get_settings_row(db: AsyncSession) -> AppSettings:
    row = await db.get(AppSettings, 1)
    if row is None:
        # The independent settings panels can all be the first reader on a new install.
        await db.execute(insert(AppSettings).values(id=1).on_conflict_do_nothing(index_elements=["id"]))
        row = (await db.execute(select(AppSettings).where(AppSettings.id == 1))).scalar_one()
    return row


async def get_cached(db: AsyncSession, user_id, period_type: str, period_start: dt.date) -> Report | None:
    return (
        await db.execute(
            select(Report).where(
                Report.user_id == user_id,
                Report.user_id.in_(legacy_user_ids()),
                Report.period_type == period_type,
                Report.period_start == period_start,
            )
        )
    ).scalar_one_or_none()


async def _gather(db: AsyncSession, user: User, start: dt.date, end: dt.date, *, brief: bool) -> str:
    start_utc, end_utc = kst_utc_range(start, end)

    summaries = (
        await db.execute(
            select(WorkSummary)
            .where(WorkSummary.user_id == user.id, WorkSummary.work_date >= start, WorkSummary.work_date <= end)
            .order_by(WorkSummary.work_date)
        )
    ).scalars().all()

    # 미해결 이슈: 기간과 무관하게 항상 이월(현 상황에 계속 노출)
    open_issues = (
        await db.execute(
            select(Issue)
            .where(Issue.user_id == user.id, Issue.status.in_(("open", "in_progress")))
            .order_by(Issue.priority, Issue.opened_at)
        )
    ).scalars().all()
    # 이 기간에 해결된 이슈만(이전에 해결된 건 제외)
    resolved_issues = (
        await db.execute(
            select(Issue)
            .where(Issue.user_id == user.id, Issue.resolved_at >= start_utc, Issue.resolved_at < end_utc)
            .order_by(Issue.resolved_at)
        )
    ).scalars().all()

    # 미달성(진행 중) 목표: 항상 이월
    active_goals = (
        await db.execute(
            select(Goal).where(Goal.user_id == user.id, Goal.status == "active").order_by(Goal.target_date)
        )
    ).scalars().all()
    # 이 기간에 달성된 목표만
    achieved_goals = (
        await db.execute(
            select(Goal)
            .where(Goal.user_id == user.id, Goal.achieved_at >= start_utc, Goal.achieved_at < end_utc)
            .order_by(Goal.achieved_at)
        )
    ).scalars().all()

    if brief:
        return "\n".join([
            f"업무 요약 {len(summaries)}건",
            f"미해결 이슈 {len(open_issues)}건",
            f"해결한 이슈 {len(resolved_issues)}건",
            f"진행 중 목표 {len(active_goals)}건",
            f"달성한 목표 {len(achieved_goals)}건",
        ])

    lines: list[str] = []
    lines.append("[업무 요약]")
    if summaries:
        for s in summaries:
            t = f"{s.title}: " if s.title else ""
            lines.append(f"- ({s.work_date.isoformat()}) {t}{s.summary}")
    else:
        lines.append("- (없음)")

    lines.append("")
    lines.append("[미해결 이슈 - 이월(계속 추적)]")
    if open_issues:
        for i in open_issues:
            d = f" - {i.description}" if i.description else ""
            lines.append(f"- ({i.priority}) {i.title}{d}")
    else:
        lines.append("- (없음)")

    lines.append("")
    lines.append("[이 기간에 해결한 이슈]")
    if resolved_issues:
        for i in resolved_issues:
            r = f" / 해결: {i.resolution}" if i.resolution else ""
            lines.append(f"- {i.title}{r}")
    else:
        lines.append("- (없음)")

    lines.append("")
    lines.append("[진행 중 목표 - 이월]")
    if active_goals:
        for g in active_goals:
            d = f" (목표일 {g.target_date.isoformat()})" if g.target_date else ""
            lines.append(f"- {g.title}{d}")
    else:
        lines.append("- (없음)")

    lines.append("")
    lines.append("[이 기간에 달성한 목표]")
    if achieved_goals:
        for g in achieved_goals:
            lines.append(f"- {g.title}")
    else:
        lines.append("- (없음)")

    return "\n".join(lines)


async def _require_legacy_source(db, user_id):
    if not await db.scalar(legacy_user_ids().where(User.id == user_id)):
        raise HTTPException(404, "기존 보고서 대상이 아닙니다. 공간별 통계를 확인해 주세요.")


async def generate(
    db: AsyncSession,
    user: User,
    period_type: str,
    anchor: dt.date,
    model: str | None,
    force: bool = False,
    *,
    template: str | None = None,
) -> Report:
    start, end = period_bounds(period_type, anchor)
    await _require_legacy_source(db, user.id)
    existing = await get_cached(db, user.id, period_type, start)
    if existing is not None and not force:
        return existing  # 캐시 반환, LLM 미호출 (D8)

    options = report_options(model)
    if model is not None and not options.ai_ready:
        raise HTTPException(403, "이 설치에서 AI 보고서 전송을 허용하지 않았습니다.")
    brief = (template or options.template) == "brief"
    display = await identity.display_name(db, user)
    data_text = await _gather(db, user, start, end, brief=brief)
    if model is None:
        model = "기본 · 요약" if brief else "기본 · 표준"
        content = data_text
    else:
        row = await get_settings_row(db)
        prompt = (row.report_prompt or "").strip() or DEFAULT_REPORT_PROMPT
        instruction = ("집계 건수만 간결하게 정리하고 세부 내용을 추정하지 마세요." if brief else
                       "아래 업무 데이터로 개조식 보고서를 작성하세요.")
        # User identity belongs in the local document only.
        messages = [
            {"role": "system", "content": prompt},
            {"role": "user", "content": f"기간: {start} ~ {end} ({_PERIOD_LABEL[period_type]})\n"
             f"{instruction}\n\n{data_text}"},
        ]
        await _require_legacy_source(db, user.id)
        content = _to_plain(await llm.chat(model, messages))
    await _require_legacy_source(db, user.id)
    docx_bytes = docx_report.render(
        display_name=display,
        period_type=period_type,
        period_start=start,
        period_end=end,
        content_md=content,
        model=model,
    )

    if existing is not None:
        existing.generated_at = now_utc()
        existing.content_md = content
        existing.model = model
        existing.docx = docx_bytes
        existing.period_end = end
        report = existing
    else:
        report = Report(
            user_id=user.id,
            period_type=period_type,
            period_start=start,
            period_end=end,
            content_md=content,
            model=model,
            docx=docx_bytes,
        )
        db.add(report)
    await db.commit()
    await db.refresh(report)
    return report
