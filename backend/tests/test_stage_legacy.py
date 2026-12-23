"""Exercise staging with transaction-local tables and synthetic identifiers only."""

from uuid import uuid4

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from app.db import engine
from app.stage_legacy import report, stage


async def test_stage_legacy_discards_no_source_and_does_not_overwrite_reviewed_rows():
    same_id, existing_id, mapped_to, fresh_id = (uuid4() for _ in range(4))
    try:
        async with engine.begin() as conn:
            for table in ("work_summaries", "issues", "goals"):
                await conn.execute(text(
                    f"CREATE TEMP TABLE {table} (id uuid PRIMARY KEY, work_item_id uuid) ON COMMIT DROP"
                ))
                await conn.execute(text(f"INSERT INTO {table} VALUES (:id)"), {"id": same_id})
            await conn.execute(text(
                "CREATE TEMP TABLE migration_map (LIKE public.migration_map INCLUDING ALL) ON COMMIT DROP"
            ))
            await conn.execute(
                text("INSERT INTO work_summaries VALUES (:id, :item)"), {"id": existing_id, "item": mapped_to},
            )
            await conn.execute(
                text("INSERT INTO work_summaries VALUES (:id, :item)"), {"id": fresh_id, "item": uuid4()},
            )
            # LIKE does not copy foreign keys: the mapped target can be synthetic as well.
            await conn.execute(text(
                "INSERT INTO migration_map VALUES ('summary', :id, 'mapped', :target)"
            ), {"id": existing_id, "target": mapped_to})
            async with AsyncSession(bind=conn) as db:
                assert (await report(db))["summary"] == {
                    "source": 2, "mapped": 1, "awaiting_review": 0, "unstaged": 1,
                }
                await stage(db)
                await stage(db)
                assert await report(db) == {
                    "summary": {"source": 2, "mapped": 1, "awaiting_review": 1, "unstaged": 0},
                    "issue": {"source": 1, "mapped": 0, "awaiting_review": 1, "unstaged": 0},
                    "goal": {"source": 1, "mapped": 0, "awaiting_review": 1, "unstaged": 0},
                }
                assert set((await db.execute(text(
                    "SELECT legacy_kind, legacy_uuid, state, work_item_id FROM migration_map"
                ))).all()) == {
                    ("summary", existing_id, "mapped", mapped_to),
                    ("summary", same_id, "awaiting_review", None),
                    ("issue", same_id, "awaiting_review", None),
                    ("goal", same_id, "awaiting_review", None),
                }
    finally:
        await engine.dispose()
