"""기간(일/주/월) 경계 계산 (KST 기준).

- daily: 해당 날짜
- weekly: 월요일~일요일(ISO week)
- monthly: 해당 월 1일~말일
"""

import datetime as dt

from app.core.timezone import kst_tz

PERIODS = ("daily", "weekly", "monthly")


def period_bounds(period_type: str, anchor: dt.date) -> tuple[dt.date, dt.date]:
    if period_type == "daily":
        return anchor, anchor
    if period_type == "weekly":
        start = anchor - dt.timedelta(days=anchor.weekday())  # Monday
        return start, start + dt.timedelta(days=6)
    if period_type == "monthly":
        start = anchor.replace(day=1)
        nxt = start.replace(year=start.year + 1, month=1) if start.month == 12 else start.replace(month=start.month + 1)
        return start, nxt - dt.timedelta(days=1)
    raise ValueError(f"period_type must be one of {PERIODS}")


def kst_utc_range(start: dt.date, end: dt.date) -> tuple[dt.datetime, dt.datetime]:
    """KST 날짜 구간 [start, end] → UTC datetime 반개구간 [start_utc, end_excl_utc)."""
    tz = kst_tz()
    start_dt = dt.datetime.combine(start, dt.time.min, tzinfo=tz)
    end_excl = dt.datetime.combine(end + dt.timedelta(days=1), dt.time.min, tzinfo=tz)
    return start_dt.astimezone(dt.timezone.utc), end_excl.astimezone(dt.timezone.utc)
