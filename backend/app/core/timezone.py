"""KST(Asia/Seoul) 기준 비즈니스 날짜 유틸.

DB 저장은 UTC, 날짜 버킷팅/표시는 KST. 직접 datetime.now()로 날짜를 만들지 말고
이 모듈을 경유한다.
"""

import datetime as dt
from zoneinfo import ZoneInfo

from app.config import get_settings

_KST = ZoneInfo(get_settings().tz_business)


def kst_tz() -> ZoneInfo:
    return _KST


def now_utc() -> dt.datetime:
    return dt.datetime.now(dt.timezone.utc)


def to_kst(d: dt.datetime) -> dt.datetime:
    if d.tzinfo is None:
        d = d.replace(tzinfo=dt.timezone.utc)
    return d.astimezone(_KST)


def kst_today() -> dt.date:
    return to_kst(now_utc()).date()
