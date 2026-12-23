"""Workspace preferences govern future deliveries without changing record access."""

from unittest.mock import AsyncMock, call
from app.config import get_settings
from tests.test_accounts import issue_code

from app.services import notice_transport
from tests.test_record_collaboration import assert_denied, collaborators, endpoint, visible
from tests.test_space_records import personal, rows
from tests.test_workspaces import create


DEFAULTS = {"in_app": True, "email": False, "webhook": False}
UNCONFIGURED = {**DEFAULTS, "email_available": False, "webhook_available": False}


async def test_preferences_are_private_to_member_and_workspace(client, collaborators, root_headers, monkeypatch):
    monkeypatch.setattr(notice_transport, "available", lambda channel, user_id: False)
    space, _, (first, account), (second, _), _ = collaborators
    prefs = space + "/notification-preferences"
    assert (await client.get(prefs, headers=first)).json() == UNCONFIGURED
    assert_denied(await client.get(prefs, headers=root_headers))
    assert_denied(await client.put(prefs, headers=root_headers, json=DEFAULTS))

    # No caller-controlled account or destination, coerced booleans, or partial update.
    for invalid in (
        {**DEFAULTS, "user_id": account["id"]},
        {**DEFAULTS, "in_app": "false"},
        {"in_app": False},
        {**DEFAULTS, "email": True},
        {**DEFAULTS, "webhook": True},
    ):
        response = await client.put(prefs, headers=first, json=invalid)
        assert response.status_code == 422, response.text
    assert (await client.get(prefs, headers=first)).json() == UNCONFIGURED

    saved = await client.put(prefs, headers=first, json={**DEFAULTS, "in_app": False})
    assert saved.status_code == 200, saved.text
    assert saved.json() == {**UNCONFIGURED, "in_app": False}
    assert (await client.get(prefs, headers=first)).json() == saved.json()
    assert (await client.get(prefs, headers=second)).json() == UNCONFIGURED
    own_space = await personal(client, first)
    assert (await client.get(own_space + "/notification-preferences", headers=first)).json() == UNCONFIGURED


async def test_in_app_preference_preserves_saved_notices_and_record_access(client, collaborators):
    space, (author, _), (first, account), (second, other), _ = collaborators
    record = await create(client, author, space + "/records", kind="goal", title="알림 선택",
                          visibility="user", target_id=account["id"])
    inbox = space + "/inbox"
    [saved] = await rows(client, first, inbox)
    prefs = space + "/notification-preferences"
    assert (await client.put(prefs, headers=first, json={**DEFAULTS, "in_app": False})).is_success

    assert (await client.put(endpoint(space, record, f"/recipients/{other['id']}"), headers=author)).status_code == 204
    comments = endpoint(space, record, "/comments")
    assert (await client.post(comments, headers=author, json={"body": "인앱 끈 뒤 새 댓글"})).status_code == 204
    assert await rows(client, first, inbox) == [saved]
    assert len(await rows(client, second, inbox)) == 2
    assert await visible(client, first, space, record) is not None

    assert (await client.put(prefs, headers=first, json=DEFAULTS)).is_success
    assert (await client.post(comments, headers=author, json={"body": "인앱 다시 켠 뒤 새 댓글"})).status_code == 204
    assert len(await rows(client, first, inbox)) == 2  # No backfill for the muted comment.


async def test_external_preference_sends_after_commit_and_failure_is_isolated(client, collaborators, monkeypatch, root_headers):
    space, (author, _), (first, account), (second, other), (uninvolved, _) = collaborators
    record = await create(client, author, space + "/records", kind="issue", title="공유 내용")
    recipient = account["id"] + "@example.invalid"
    settings = get_settings()
    monkeypatch.setattr(settings, "notify_smtp_host", "smtp.example.invalid")
    monkeypatch.setattr(settings, "notify_smtp_from", "app@example.invalid")
    monkeypatch.setattr(settings, "notify_smtp_username", "")
    monkeypatch.setattr(settings, "notify_smtp_password", "")
    monkeypatch.setattr(settings, "notify_webhook_url", "https://events.example.invalid/notice")
    prefs = space + "/notification-preferences"
    assert not (await client.get(prefs, headers=first)).json()["email_available"]
    code = await issue_code(client, root_headers, "email", user_id=account["id"], email=recipient)
    verified = await client.post("/api/auth/verify-email", headers=first, json={"code": code})
    verified.raise_for_status()
    committed = []

    async def send(channel, email):
        # A separate API request/session can see the grant only if it was committed.
        committed.append(await visible(client, first, space, record))
        if channel == "email":
            raise RuntimeError("mock transport failed")

    delivery = AsyncMock(side_effect=send)
    monkeypatch.setattr(notice_transport, "send", delivery)
    chosen = {"in_app": False, "email": True, "webhook": True}
    saved = await client.put(prefs, headers=first, json=chosen)
    assert saved.status_code == 200, saved.text
    assert saved.json() == {**chosen, "email_available": True, "webhook_available": True}
    delivery.assert_not_awaited()

    grant = endpoint(space, record, f"/recipients/{account['id']}")
    assert (await client.put(grant, headers=author)).status_code == 204
    assert (await client.put(grant, headers=author)).status_code == 204  # Same grant is idempotent.
    assert (await client.put(endpoint(space, record, f"/recipients/{other['id']}"), headers=author)).status_code == 204
    comments = endpoint(space, record, "/comments")
    assert_denied(await client.post(comments, headers=uninvolved, json={"body": "알림이 생기지 않음"}))
    assert (await client.post(comments, headers=author, json={"body": "새 댓글"})).status_code == 204

    assert delivery.await_count == 4
    delivery.assert_has_awaits([call("email", recipient), call("webhook", None)] * 2, any_order=True)
    assert len(committed) == 4 and all(row and row["id"] == record["id"] for row in committed)
    assert await rows(client, first, space + "/inbox") == []
    assert len(await rows(client, second, space + "/inbox")) == 2

async def test_pending_notice_rechecks_consent_access_and_rejoin(client, collaborators, monkeypatch):
    from app.services import record_collaboration
    from tests.test_workspaces import invite

    space, (author, _), (first, account), _, _ = collaborators
    prefs = space + "/notification-preferences"
    monkeypatch.setattr(notice_transport, "available", lambda channel, user_id: True)
    send = AsyncMock()
    monkeypatch.setattr(notice_transport, "send", send)
    deliver = record_collaboration._deliver
    queued = AsyncMock()
    monkeypatch.setattr(record_collaboration, "_deliver", queued)
    enabled = {**DEFAULTS, "email": True}
    assert (await client.put(prefs, headers=first, json=enabled)).is_success
    record = await create(client, author, space + "/records", kind="issue", title="Pending",
                          visibility="user", target_id=account["id"])
    queued.assert_awaited_once()
    args = queued.await_args.args
    assert (await client.put(prefs, headers=first, json=DEFAULTS)).is_success
    await deliver(*args)
    send.assert_not_awaited()
    assert (await client.put(prefs, headers=first, json=enabled)).is_success
    assert (await client.delete(endpoint(space, record, "/recipients/" + account["id"]), headers=author)).is_success
    await deliver(*args)
    send.assert_not_awaited()
    assert (await client.delete(space + "/members/" + account["id"], headers=author)).is_success
    await invite(client, author, space, first, account)
    assert (await client.get(prefs, headers=first)).json() == {
        **DEFAULTS, "email_available": True, "webhook_available": True,
    }
