"""Exercise reconciliation against real transfers, not just row counts."""

import json
from uuid import uuid4

import pytest
from sqlalchemy import text

from tests.test_shared_bundles import approval, linked_shares
from tests.test_space_records import personal
from tests.test_workspaces import create


async def test_reconcile_shared_bundle(client, linked_shares):
    from app.db import SessionLocal
    from app.reconcile_legacy import changes, snapshot

    author, _, workspace, issue, _, _, _, (recipient, _), *_ = linked_shares
    comment = await create(client, recipient, "/api/comments", kind="issue", item_id=issue["id"], body="비공개 댓글")
    await create(client, recipient, "/api/favorites", kind="issue", item_id=issue["id"], favorite=True)
    await create(client, author, "/api/issues", title="독립 개인 후보")
    async with SessionLocal() as db:
        before = await snapshot(db)
    assert before["balanced"]
    assert before["counts"]["issue"]["personal_ready"] >= 1
    assert "비공개 댓글" not in json.dumps(before, ensure_ascii=False)
    assert issue["id"] not in json.dumps(before)
    await create(client, author, await personal(client, author) + "/records", kind="issue", title="공간 신규")
    payload = await approval(client, author, workspace, issue)
    result = await client.post(f"{workspace}/shared-review/issue/{issue['id']}", headers=author, json=payload)
    assert result.is_success
    async with SessionLocal() as db:
        after = await snapshot(db)
        assert after["balanced"]
        assert after["invalid_mappings"] == before["invalid_mappings"]
        assert changes(before, after) == []
        for kind in ("issue", "goal"):
            old, new = before["counts"][kind], after["counts"][kind]
            assert new["mapped"] == old["mapped"] + 1
            assert new["personal_held"] == old["personal_held"] - 1
            assert new["source"] == old["source"]
        await db.execute(text("UPDATE workspace_comments SET body='변경' WHERE id=:id"), {"id": comment["id"]})
        altered = await snapshot(db)
        assert altered["inventory"]["comments"]["count"] == before["inventory"]["comments"]["count"]
        assert changes(before, altered) == ["comments"]
        await db.execute(text("DELETE FROM migration_map WHERE legacy_uuid=:id"), {"id": issue["id"]})
        broken = await snapshot(db)
        assert broken["invalid_mappings"] == after["invalid_mappings"] + 1
        assert not broken["balanced"]


async def test_reconcile_orphan_and_incompatible_baseline(client):
    from app.db import SessionLocal
    from app.reconcile_legacy import changes, snapshot

    async with SessionLocal() as db:
        before = await snapshot(db)
        await db.execute(text("INSERT INTO migration_map(legacy_kind, legacy_uuid) VALUES ('goal', :id)"),
                         {"id": uuid4()})
        after = await snapshot(db)
        assert after["invalid_mappings"] == before["invalid_mappings"] + 1
        with pytest.raises(ValueError):
            changes({"version": 0}, after)

async def test_recheck_overlapping_git_and_share_holds(client, linked_shares):
    from uuid import UUID

    from app.db import SessionLocal
    from app.models.scm import ScmItemLink
    from app.reconcile_legacy import snapshot
    from tests.test_space_records import link

    author, owner, _, issue, _, *_ = linked_shares
    private = await create(client, author, "/api/goals", title="연결 보류")
    await link(client, author, "issue", issue, "goal", private)
    async with SessionLocal() as db:
        before = await snapshot(db)
        ref = ScmItemLink(kind="issue", item_id=UUID(issue["id"]), user_id=UUID(owner["id"]),
                          project_id="private-scm-id", target_type="issue", target_iid=42)
        db.add(ref)
        await db.flush()
        held = await snapshot(db)
        assert held["counts"] == before["counts"]
        old = before["personal_hold_reasons"]["issue"]
        new = held["personal_hold_reasons"]["issue"]
        assert new["git"] == old["git"] + 1
        assert new["shared"] == old["shared"] >= 1
        assert held["personal_hold_reasons"]["goal"]["bundle"] >= 1
        assert "private-scm-id" not in json.dumps(held)
        await db.delete(ref)
        await db.flush()
        assert (await snapshot(db)) == before
