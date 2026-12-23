"""커서 기반 페이지네이션.

정렬: created_at DESC, id DESC (keyset). 커서는 마지막 항목의 (created_at, id)를
base64로 인코딩한 불투명 문자열.
"""

import base64
import datetime as dt
import json
import uuid

from sqlalchemy import tuple_
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.sql import Select, select

DEFAULT_LIMIT = 20
MAX_LIMIT = 100


def clamp_limit(limit: int | None) -> int:
    if not limit or limit < 1:
        return DEFAULT_LIMIT
    return min(limit, MAX_LIMIT)


def encode_cursor(created_at: dt.datetime, row_id: uuid.UUID) -> str:
    raw = json.dumps({"c": created_at.isoformat(), "i": str(row_id)})
    return base64.urlsafe_b64encode(raw.encode()).decode()


def decode_cursor(cursor: str) -> tuple[dt.datetime, uuid.UUID]:
    raw = json.loads(base64.urlsafe_b64decode(cursor.encode()))
    return dt.datetime.fromisoformat(raw["c"]), uuid.UUID(raw["i"])


async def paginate(
    db: AsyncSession,
    model,
    *,
    user_id: uuid.UUID,
    limit: int | None = None,
    cursor: str | None = None,
    extra=None,
) -> tuple[list, str | None]:
    n = clamp_limit(limit)
    stmt: Select = select(model).where(model.user_id == user_id)
    if extra is not None:
        for cond in extra:
            stmt = stmt.where(cond)
    if cursor:
        c_at, c_id = decode_cursor(cursor)
        stmt = stmt.where(tuple_(model.created_at, model.id) < tuple_(c_at, c_id))
    stmt = stmt.order_by(model.created_at.desc(), model.id.desc()).limit(n + 1)

    rows = list((await db.execute(stmt)).scalars().all())
    has_more = len(rows) > n
    items = rows[:n]
    next_cursor = (
        encode_cursor(items[-1].created_at, items[-1].id) if has_more and items else None
    )
    return items, next_cursor
