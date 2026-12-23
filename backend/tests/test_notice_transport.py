"""Keep optional notice traffic generic and routed by installation policy only."""

import json
import smtplib
from unittest.mock import MagicMock

import pytest

from app.config import get_settings
from app.services import notice_transport as transport

RECIPIENT = "worker+notices@example.test"


@pytest.fixture
def settings(monkeypatch):
    settings = get_settings()
    for key, value in {
        "notify_smtp_host": "smtp.example.test",
        "notify_smtp_from": "reminders@example.test",
        "notify_smtp_username": "smtp-user",
        "notify_smtp_password": "smtp-private",
        "notify_webhook_url": "https://events.example.test/path",
    }.items():
        monkeypatch.setattr(settings, key, value)
    return settings


@pytest.mark.parametrize("address", [
    "worker@example.test,other@example.test", "Name <worker@example.test>",
    "worker@example.test\r\nCc: other@example.test", ["worker@example.test"],
])
async def test_email_requires_one_verified_mailbox(settings, monkeypatch, address):
    smtp = MagicMock()
    monkeypatch.setattr(transport.smtplib, "SMTP", smtp)
    assert not transport.available("email", address)
    with pytest.raises(RuntimeError):
        await transport.send("email", address)
    smtp.assert_not_called()


async def test_email_uses_tls_before_auth_or_delivery(settings, monkeypatch):
    smtp = MagicMock()
    monkeypatch.setattr(transport.smtplib, "SMTP", smtp)
    session = smtp.return_value.__enter__.return_value
    assert transport.available("email", RECIPIENT)
    assert not transport.available("email", None)
    await transport.send("email", RECIPIENT)
    assert [call[0] for call in session.method_calls] == ["ehlo", "starttls", "ehlo", "login", "send_message"]
    assert smtp.call_args.kwargs["timeout"] > 0
    assert session.starttls.call_args.kwargs["context"].check_hostname
    assert session.send_message.call_args.kwargs["to_addrs"] == ["worker+notices@example.test"]
    message = session.send_message.call_args.args[0]
    assert message.get_content().strip() == "새 알림이 있습니다. 앱에서 알림을 확인하세요."
    assert RECIPIENT not in message.get_content()

    session.reset_mock()
    session.starttls.side_effect = smtplib.SMTPNotSupportedError("provider-private-error")
    with pytest.raises(RuntimeError) as error:
        await transport.send("email", RECIPIENT)
    assert "provider-private-error" not in str(error.value)
    session.login.assert_not_called()
    session.send_message.assert_not_called()


@pytest.mark.parametrize("url", [
    "", "http://events.example.test/path", "https://key@events.example.test/path",
    "https://events.example.test/path?key=value", "https://events.example.test/path#private",
])
async def test_webhook_requires_fixed_https_endpoint(settings, monkeypatch, url):
    monkeypatch.setattr(settings, "notify_webhook_url", url)
    connection = MagicMock()
    monkeypatch.setattr(transport, "HTTPSConnection", connection)
    assert not transport.available("webhook", RECIPIENT)
    with pytest.raises(RuntimeError):
        await transport.send("webhook", RECIPIENT)
    connection.assert_not_called()


async def test_webhook_has_generic_payload_and_never_follows_redirects(settings, monkeypatch):
    connection = MagicMock()
    monkeypatch.setattr(transport, "HTTPSConnection", connection)
    session = connection.return_value
    response = session.getresponse.return_value.__enter__.return_value
    response.status = 204
    assert transport.available("webhook", RECIPIENT)
    await transport.send("webhook", RECIPIENT)
    request = session.request.call_args
    assert request.args == ("POST", "/path")
    assert json.loads(request.kwargs["body"]) == {
        "event": "workspace.notice", "message": "새 알림이 있습니다. 앱에서 알림을 확인하세요.",
    }
    assert connection.call_args.kwargs["context"].check_hostname
    session.close.assert_called_once()
    response.status = 307
    response.getheader.return_value = "https://redirect.example.test/private"
    with pytest.raises(RuntimeError) as error:
        await transport.send("webhook", RECIPIENT)
    assert "private" not in str(error.value)
    assert connection.call_count == 2
    assert session.request.call_count == 2
    assert session.close.call_count == 2
