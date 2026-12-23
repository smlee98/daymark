"""Read-only reconciliation of a quiescent legacy migration rehearsal."""

import argparse
import asyncio
from collections import defaultdict
import hashlib
import json
from pathlib import Path

from sqlalchemy import select, text
from sqlalchemy.exc import SQLAlchemyError

from app.api.space_records import DETAILS, _group_reviews, _hold_checks
from app.db import SessionLocal, engine
from app.models.link import WorkLink
from app.stage_legacy import report


async def _personal_counts(db, counts):
    # Apply the same whole-component holds as personal review, without loading titles.
    owners, links = defaultdict(dict), defaultdict(list)
    reasons = {}
    for kind, model in DETAILS.items():
        counts[kind].update(personal_ready=0, personal_held=0)
        checks = _hold_checks(kind, model)
        reasons[kind] = dict.fromkeys([*checks, "bundle"], 0)
        stmt = select(model.id, model.user_id, *checks.values()).where(model.work_item_id.is_(None))
        for oid, user, *flags in await db.execute(stmt):
            for name, active in zip(checks, flags, strict=True):
                if active:
                    reasons[kind][name] += 1
            owners[user][kind, oid] = dict(kind=kind, id=oid, title="", blocked=any(flags))
    for link in await db.scalars(select(WorkLink)):
        links[link.user_id].append(link)
    for user, items in owners.items():
        direct = {key for key, item in items.items() if item["blocked"]}
        _group_reviews(items, links[user])
        for key, item in items.items():
            if item["blocked"] and key not in direct:
                reasons[item["kind"]]["bundle"] += 1
            counts[item["kind"]]["personal_held" if item["blocked"] else "personal_ready"] += 1
    return reasons


# Only application-owned model/table names are interpolated into these queries.
_DETAILS = " UNION ALL ".join(
    f"SELECT '{kind}' AS kind, id, user_id, work_item_id, scope_version FROM {model.__tablename__}"
    for kind, model in DETAILS.items()
)
_INVALID = f"""
WITH details AS ({_DETAILS})
SELECT count(*) FROM details d
FULL JOIN migration_map m ON (d.kind, d.id) = (m.legacy_kind, m.legacy_uuid)
LEFT JOIN work_items w ON w.id = d.work_item_id
LEFT JOIN memberships u ON u.id = w.creator_membership_id
WHERE d.id IS NULL
   OR (d.work_item_id IS NOT NULL AND d.scope_version = 0 AND m.legacy_uuid IS NOT NULL)
   OR ((d.scope_version > 0 OR m.legacy_uuid IS NOT NULL) AND (
       d.work_item_id IS DISTINCT FROM m.work_item_id
       OR (d.scope_version > 0 AND m.state IS DISTINCT FROM 'mapped')
       OR (m.state = 'mapped' AND (w.kind IS DISTINCT FROM d.kind OR u.user_id IS DISTINCT FROM d.user_id))
   ))
"""

# Workspace UUID order can reverse the endpoints. Compare unordered original keys.
_LINKS = """
WITH edges AS (
    SELECT id, created_at, a_kind || ':' || a_id AS a, b_kind || ':' || b_id AS b FROM work_links
    UNION ALL
    SELECT l.id, l.created_at, a.legacy_kind || ':' || a.legacy_uuid, b.legacy_kind || ':' || b.legacy_uuid
    FROM workspace_links l JOIN migration_map a ON a.work_item_id = l.a_id
                           JOIN migration_map b ON b.work_item_id = l.b_id
)
SELECT jsonb_build_array(id, created_at, least(a,b), greatest(a,b))::text FROM edges ORDER BY id, 1
"""


def _history(source, target, kind):
    return f"""
        SELECT jsonb_build_array(x.{kind}, x.item_id, to_jsonb(x) - '{kind}' - 'item_id')::text
        FROM {source} x WHERE x.{kind} IN ('issue','summary','goal') AND x.item_id IS NOT NULL
        UNION ALL
        SELECT jsonb_build_array(m.legacy_kind, m.legacy_uuid, to_jsonb(x) - 'workspace_id' - 'work_item_id')::text
        FROM {target} x JOIN migration_map m ON m.work_item_id = x.work_item_id
        ORDER BY 1
    """


async def _fingerprint(db, sql):
    digest = hashlib.sha256()
    count = 0
    async for value in await db.stream_scalars(text(sql)):
        digest.update(value.encode("utf-8"))
        digest.update(b"\n")
        count += 1
    return {"count": count, "sha256": digest.hexdigest()}


async def snapshot(db):
    counts = await report(db)
    reasons = await _personal_counts(db, counts)
    queries = {
        kind: f"""SELECT (to_jsonb(r) - 'scope_version' - 'work_item_id')::text FROM {model.__tablename__} r
                  WHERE work_item_id IS NULL OR scope_version > 0 ORDER BY id"""
        for kind, model in DETAILS.items()
    }
    queries.update(
        links=_LINKS,
        shares=_history("shares", "workspace_shares", "kind"),
        comments=_history("item_comments", "workspace_comments", "kind"),
        favorites=_history("item_favorites", "workspace_favorites", "kind"),
        notifications=_history("notifications", "workspace_notifications", "item_kind"),
        scm_item_links="SELECT to_jsonb(x)::text FROM scm_item_links x ORDER BY 1",
        scm_repo_links="SELECT to_jsonb(x)::text FROM scm_repo_links x ORDER BY 1",
    )
    inventory = {name: await _fingerprint(db, sql) for name, sql in queries.items()}
    invalid = await db.scalar(text(_INVALID))
    balanced = all(
        inventory[kind]["count"] == c["source"] == c["mapped"] + c["personal_ready"] + c["personal_held"]
        == c["mapped"] + c["awaiting_review"] + c["unstaged"]
        for kind, c in counts.items()
    )
    return dict(version=1, counts=counts, personal_hold_reasons=reasons, inventory=inventory,
                invalid_mappings=invalid, balanced=balanced)


def changes(before, after):
    if not isinstance(before, dict) or before.get("version") != after["version"] or not isinstance(
        before.get("inventory"), dict
    ) or before["inventory"].keys() != after["inventory"].keys():
        raise ValueError("incompatible snapshot")
    return [k for k, value in after["inventory"].items() if before["inventory"][k] != value]


async def main():
    parser = argparse.ArgumentParser(description="이관 전후 원본·연결·이력을 읽기 전용으로 대조합니다.")
    parser.add_argument("--compare", type=Path, help="이전 JSON 보고서")
    args = parser.parse_args()
    try:
        async with SessionLocal.begin() as db:
            await db.execute(text("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY"))
            await db.execute(text("SET LOCAL TIME ZONE 'UTC'"))
            result = await snapshot(db)
        if args.compare:
            before = json.loads(args.compare.read_text(encoding="utf-8-sig"))
            result["changed"] = changes(before, result)
            result["baseline_ok"] = before.get("ok") is True
    except (ValueError, OSError, SQLAlchemyError):
        raise SystemExit("대조 실패: DB 설정·스키마와 이전 보고서 형식을 확인하세요.") from None
    finally:
        await engine.dispose()
    result["ok"] = (result["balanced"] and not result["invalid_mappings"]
                    and not result.get("changed") and result.get("baseline_ok", True))
    print(json.dumps(result, indent=2))
    if not result["ok"]:
        raise SystemExit(1)


if __name__ == "__main__":
    asyncio.run(main())
