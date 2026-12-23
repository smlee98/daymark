"""보고서 자동생성 스케줄러 + 전 사용자 일괄 생성.

- 매주 일요일 설정 시각(KST, 기본 18시): 그 주(월~일) 주간보고서를 전 사용자 대상으로 자동 생성.
- 매월 말일 설정 시각(KST, 기본 21시): 그 달 월간보고서를 전 사용자 대상으로 자동 생성.
- 멀티워커 안전: app_settings.last_*_report_anchor 를 원자적 UPDATE 로 클레임 —
  같은 앵커는 한 워커(한 번)만 실행. 해당 시간대에 서버가 꺼져 있었다면 그 회차는
  건너뛰며(다음 회차는 정상), 관리자 화면의 '전체 생성' 버튼으로 수동 보충 가능.
- 생성은 사용자별 순차 처리(LLM 부하 제어). 캐시가 있으면 건너뛴다(D8).
"""

import asyncio
import datetime as dt

from sqlalchemy import or_, select, update

from app.config import get_settings
from app.core.integrations import llm_available
from app.core.periods import period_bounds
from app.core.timezone import now_utc, to_kst
from app.db import SessionLocal
from app.models.report import AppSettings
from app.models.user import STATUS_ACTIVE, User
from app.services import audit, reports
from app.services.legacy_access import legacy_user_ids

CHECK_INTERVAL_SEC = 60


def enabled() -> bool:
    config = get_settings()
    return config.report_schedule_mode == "basic" or (
        config.report_schedule_mode == "ai" and llm_available() and config.llm_allow_report_data
    )


def _log(msg: str) -> None:
    print(f"[report-scheduler] {msg}", flush=True)


async def generate_for_all(period_type: str, anchor: dt.date, actor: User | None = None) -> dict:
    """전 활성 사용자 보고서 순차 생성. 사용자별 독립 세션(한 명 실패해도 계속).
    반환: {created, cached, failed, skipped?}."""
    if not enabled():
        return {"created": 0, "cached": 0, "failed": 0, "skipped": "integration_unavailable"}
    start, _end = period_bounds(period_type, anchor)
    async with SessionLocal() as db:
        row = await reports.get_settings_row(db)
        ai = get_settings().report_schedule_mode == "ai"
        model = row.default_model if ai else None
        await db.commit()
        if ai and not model:
            _log(f"{period_type} {start} 건너뜀 — LLM 모델 미설정")
            return {"created": 0, "cached": 0, "failed": 0, "skipped": "no_model"}
        user_ids = list(
            (await db.execute(select(User.id).where(User.status == STATUS_ACTIVE, User.id.in_(legacy_user_ids())))).scalars().all()
        )

    created = cached = failed = 0
    for uid in user_ids:
        async with SessionLocal() as db:
            user = (await db.execute(select(User).where(User.id == uid, User.id.in_(legacy_user_ids())))).scalar_one_or_none()
            if user is None:
                continue
            try:
                if await reports.get_cached(db, user.id, period_type, start) is not None:
                    cached += 1
                    continue
                report = await reports.generate(db, user, period_type, start, model, force=False)
                await audit.log(
                    db, "report.generate", actor=actor, target=str(report.id),
                    detail=f"user={uid} {period_type} {start} (일괄{'·자동' if actor is None else ''})",
                )
                await db.commit()
                created += 1
            except Exception as e:  # noqa: BLE001 — 한 사용자 실패가 전체를 막지 않게
                await db.rollback()
                failed += 1
                _log(f"{period_type} {start} user={uid} 실패: {type(e).__name__}")
    _log(f"{period_type} {start} 완료 — 생성 {created}, 캐시 {cached}, 실패 {failed}")
    return {"created": created, "cached": cached, "failed": failed}


async def _claim(column, anchor: dt.date) -> bool:
    """같은 앵커를 한 번만 실행하도록 원자적 클레임(여러 워커 중 1개만 True)."""
    async with SessionLocal() as db:
        await reports.get_settings_row(db)
        claim = update(AppSettings).where(
            AppSettings.id == 1, or_(column.is_(None), column != anchor)
        )
        if get_settings().report_schedule_mode == "ai":
            claim = claim.where(AppSettings.default_model.is_not(None), AppSettings.default_model != "")
        res = await db.execute(claim.values(**{column.key: anchor}))
        await db.commit()
        return (res.rowcount or 0) > 0


def _last_day_of_month(d: dt.date) -> dt.date:
    nxt = d.replace(year=d.year + 1, month=1, day=1) if d.month == 12 else d.replace(month=d.month + 1, day=1)
    return nxt - dt.timedelta(days=1)


async def check_due() -> None:
    if not enabled():
        return
    now_k = to_kst(now_utc())
    today = now_k.date()
    # 주간: 일요일 설정 시각 이후(그날 안) — 앵커는 그 주 월요일
    if today.weekday() == 6 and now_k.hour >= get_settings().report_weekly_hour:
        anchor = today - dt.timedelta(days=6)
        if await _claim(AppSettings.last_weekly_report_anchor, anchor):
            _log(f"주간 자동생성 시작 — 주 시작 {anchor}")
            await generate_for_all("weekly", anchor)
    # 월간: 말일 설정 시각 이후(그날 안) — 앵커는 그 달 1일
    if today == _last_day_of_month(today) and now_k.hour >= get_settings().report_monthly_hour:
        anchor = today.replace(day=1)
        if await _claim(AppSettings.last_monthly_report_anchor, anchor):
            _log(f"월간 자동생성 시작 — 월 {anchor}")
            await generate_for_all("monthly", anchor)


async def scheduler_loop() -> None:
    """lifespan에서 백그라운드 태스크로 가동. 1분 주기로 실행 시각 확인."""
    _log("가동")
    while True:
        try:
            await check_due()
        except asyncio.CancelledError:
            raise
        except Exception as e:  # noqa: BLE001
            _log(f"체크 오류(다음 주기 재시도): {type(e).__name__}")
        await asyncio.sleep(CHECK_INTERVAL_SEC)
