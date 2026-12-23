"""Local reporting must never imply permission to send work to an AI server."""

import asyncio
import datetime as dt
from unittest.mock import AsyncMock

import pytest

from app.config import get_settings
from app.db import SessionLocal
from app.services import llm, report_scheduler as scheduler, reports
from tests.test_accounts import signup
from tests.test_workspaces import create

BASE = "/api/admin/reports"


@pytest.fixture
async def policy(monkeypatch):
    settings = get_settings()
    monkeypatch.setattr(settings, "llm_enabled", False)
    monkeypatch.setattr(settings, "llm_base_url", "https://provider.invalid")
    monkeypatch.setattr(settings, "llm_allow_report_data", False)
    monkeypatch.setattr(settings, "report_schedule_mode", "off")
    monkeypatch.setattr(settings, "report_template", "standard")
    monkeypatch.setattr(llm, "chat", AsyncMock(return_value="AI 완료"))
    async with SessionLocal.begin() as db:
        row = await reports.get_settings_row(db)
        previous = row.default_model, row.last_weekly_report_anchor, row.last_monthly_report_anchor
        row.default_model = "test-model"
        row.last_weekly_report_anchor = row.last_monthly_report_anchor = None
    try:
        yield settings
    finally:
        async with SessionLocal.begin() as db:
            row = await reports.get_settings_row(db)
            row.default_model, row.last_weekly_report_anchor, row.last_monthly_report_anchor = previous


async def test_basic_docx_with_ai_disabled_and_no_cross_scope_data(client, root_headers, policy):
    from tests.test_space_records import personal
    user, account = await signup(client)
    await create(client, user, "/api/issues", title="OriginalIssue")
    await create(client, user, await personal(client, user) + "/records", kind="issue", title="PrivateSpaceIssue")
    data = dict(user_id=account["id"], period_type="monthly", period_start="2026-05-18")
    assert (await client.post(BASE + "/basic", headers=user, json=data)).status_code == 403
    result = await create(client, root_headers, BASE + "/basic", **data)
    assert result["model"] == "기본 · 표준" and result["has_docx"]
    assert "OriginalIssue" in result["content_md"] and "PrivateSpaceIssue" not in result["content_md"]
    docx = await client.get(BASE + "/" + result["id"] + "/download.docx", headers=root_headers)
    assert docx.content.startswith(b"PK")
    cached = await create(client, root_headers, BASE + "/basic", template="brief", **data)
    assert cached == result
    brief = await create(client, root_headers, BASE + "/basic", template="brief", force=True, **data)
    assert "OriginalIssue" not in brief["content_md"] and "미해결 이슈 1건" in brief["content_md"]
    assert brief["id"] == result["id"]
    llm.chat.assert_not_awaited()


async def test_ai_policy_is_enforced_and_counts_only_template(client, root_headers, policy):
    policy.llm_enabled = True
    user, account = await signup(client)
    await create(client, user, "/api/issues", title="IssueMarker")
    data = dict(user_id=account["id"], period_type="weekly", period_start="2026-06-14")
    url = BASE + "/generate"
    response = await client.post(url, headers=root_headers, json=data)
    assert response.status_code == 403
    llm.chat.assert_not_awaited()
    policy.llm_allow_report_data = True
    options = (await client.get(BASE + "/overview", headers=root_headers)).json()["report_options"]
    assert options["ai_ready"] and options["schedule_mode"] == "off"
    await create(client, root_headers, url, **data, template="brief")
    sent = llm.chat.await_args.args[1][1]["content"]
    assert "미해결 이슈 1건" in sent and "IssueMarker" not in sent
    await create(client, root_headers, url, **data, force=True)
    sent = llm.chat.await_args.args[1][1]["content"]
    assert "IssueMarker" in sent and account["display_name"] not in sent
    llm.chat.side_effect = RuntimeError("provider-private-message")
    failed = await client.post(url, headers=root_headers, json={**data, "force": True})
    assert failed.status_code == 502 and "provider-private-message" not in failed.text
    saved = await create(client, root_headers, BASE + "/basic", **data)
    assert saved["model"] == "test-model" and saved["content_md"].strip() == "AI 완료"


async def test_schedule_claims_each_period_once_and_skips_disallowed_ai(client, policy, monkeypatch):
    run = AsyncMock()
    monkeypatch.setattr(scheduler, "generate_for_all", run)
    # 2026-05-31 is both a Sunday and the final day of the month.
    monkeypatch.setattr(scheduler, "now_utc", lambda: dt.datetime(2026, 5, 31, 10, tzinfo=dt.timezone.utc))
    policy.report_weekly_hour = 19
    policy.report_monthly_hour = 20
    policy.llm_enabled = True
    policy.report_schedule_mode = "ai"
    await scheduler.check_due()
    run.assert_not_awaited()
    async with SessionLocal.begin() as db:
        (await reports.get_settings_row(db)).default_model = None
    policy.report_schedule_mode = "basic"
    await asyncio.gather(scheduler.check_due(), scheduler.check_due())
    run.assert_awaited_once_with("weekly", dt.date(2026, 5, 25))
    policy.report_monthly_hour = 19
    await scheduler.check_due()
    await scheduler.check_due()
    assert run.await_count == 2
    run.assert_awaited_with("monthly", dt.date(2026, 5, 1))
