"""Operator-only insert and aggregate report for the legacy review queue."""

import argparse
import asyncio
import json

from sqlalchemy import and_, func, literal, or_, select, union_all
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.ext.asyncio import AsyncSession

from app.db import SessionLocal, engine
from app.models.migration_map import MigrationMap
from app.models.work import Goal, Issue, WorkSummary

_SOURCES = {"summary": WorkSummary, "issue": Issue, "goal": Goal}


async def stage(db: AsyncSession) -> None:
    """Only enqueue absent keys. Never change state, targets, or legacy rows."""
    for kind, source in _SOURCES.items():
        await db.execute(
            insert(MigrationMap)
            .from_select(
                ["legacy_kind", "legacy_uuid"],
                select(literal(kind), source.id).where(source.work_item_id.is_(None)),
            )
            .on_conflict_do_nothing(index_elements=[MigrationMap.legacy_kind, MigrationMap.legacy_uuid])
        )


async def report(db: AsyncSession) -> dict[str, dict[str, int]]:
    def counts(kind, source):
        return select(
            literal(kind).label("kind"),
            func.count().label("source"),
            func.count().filter(MigrationMap.state == "mapped").label("mapped"),
            func.count().filter(MigrationMap.state == "awaiting_review").label("awaiting_review"),
            func.count().filter(MigrationMap.legacy_uuid.is_(None)).label("unstaged"),
        ).select_from(source).outerjoin(
            MigrationMap,
            and_(MigrationMap.legacy_kind == kind, MigrationMap.legacy_uuid == source.id),
        ).where(or_(source.work_item_id.is_(None), MigrationMap.legacy_uuid.is_not(None)))

    stmt = union_all(*(counts(kind, source) for kind, source in _SOURCES.items()))
    rows = (await db.execute(stmt.execution_options(workspace_records=True))).mappings()
    return {row["kind"]: {key: row[key] for key in ("source", "mapped", "awaiting_review", "unstaged")} for row in rows}


async def main() -> None:
    parser = argparse.ArgumentParser(description="기존 업무 이관 검토 대기열과 건수를 확인합니다.")
    parser.add_argument("--apply", action="store_true", help="누락된 원본 식별자를 대기열에 추가합니다.")
    args = parser.parse_args()
    try:
        async with SessionLocal.begin() as db:
            if args.apply:
                await stage(db)
            counts = await report(db)
    except SQLAlchemyError:
        raise SystemExit("이관 현황 조회에 실패했습니다. DB 설정과 최신 마이그레이션을 확인하세요.") from None
    finally:
        await engine.dispose()
    print(json.dumps(counts, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    asyncio.run(main())
