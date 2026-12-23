"""Optional outbound reminders. Only the local app displays workspace notice content."""

import asyncio
import json
import re
import smtplib
import ssl
from email.message import EmailMessage
from http.client import HTTPException, HTTPSConnection
from urllib.parse import SplitResult, urlsplit

from app.config import Settings, get_settings

_SUBJECT = "새 업무 공간 알림"
_BODY = "새 알림이 있습니다. 앱에서 알림을 확인하세요."
_TIMEOUT = 5
_MAILBOX = re.compile(
    r"[A-Za-z0-9_+%-]+(?:\.[A-Za-z0-9_+%-]+)*@"
    r"[A-Za-z0-9](?:[-A-Za-z0-9]*[A-Za-z0-9])?"
    r"(?:\.[A-Za-z0-9](?:[-A-Za-z0-9]*[A-Za-z0-9])?)+"
)


def _mailbox(value: object) -> bool:
    return (isinstance(value, str) and len(value) <= 254 and len(value.split("@", 1)[0]) <= 64
            and _MAILBOX.fullmatch(value) is not None)


def _recipient(config: Settings, email: str | None) -> str | None:
    if (
        not re.fullmatch(r"(?:[A-Za-z0-9.-]+|[A-Fa-f0-9:]+)", config.notify_smtp_host)
        or not _mailbox(config.notify_smtp_from)
        or bool(config.notify_smtp_username) != bool(config.notify_smtp_password)
    ):
        return None
    return email if _mailbox(email) else None


def _webhook(config: Settings) -> SplitResult | None:
    value = config.notify_webhook_url
    try:
        url = urlsplit(value)
        if (
            url.scheme != "https" or not url.hostname or url.port == 0
            or not re.fullmatch(r"[A-Za-z0-9.\[\]:-]+", url.netloc)
            or not re.fullmatch(r"[A-Za-z0-9._~/%-]*", url.path)
            or any(c.isspace() or ord(c) < 32 or c in "\\?#" for c in value)
        ):
            return None
    except ValueError:
        return None
    return url


def available(channel: str, email: str | None, *, config: Settings | None = None) -> bool:
    if config is None:
        config = get_settings()
    if channel == "email":
        return _recipient(config, email) is not None
    if channel == "webhook":
        return _webhook(config) is not None
    return False


def _send_email(config: Settings, recipient: str) -> None:
    message = EmailMessage()
    message["From"] = config.notify_smtp_from
    message["To"] = recipient
    message["Subject"] = _SUBJECT
    message.set_content(_BODY)
    with smtplib.SMTP(config.notify_smtp_host, config.notify_smtp_port, timeout=_TIMEOUT) as smtp:
        smtp.ehlo()
        smtp.starttls(context=ssl.create_default_context())
        smtp.ehlo()
        if config.notify_smtp_username:
            smtp.login(config.notify_smtp_username, config.notify_smtp_password)
        smtp.send_message(message, from_addr=config.notify_smtp_from, to_addrs=[recipient])


async def send(channel: str, email: str | None) -> None:
    """Send a generic reminder to an installation destination, never to an event URL."""
    config = get_settings()
    try:
        if channel == "email" and (address := _recipient(config, email)) is not None:
            await asyncio.to_thread(_send_email, config, address)
            return
        if channel == "webhook" and (url := _webhook(config)) is not None:
            await asyncio.to_thread(_send_webhook, url)
            return
    except (OSError, HTTPException, ValueError):
        raise RuntimeError("알림 전송에 실패했습니다.") from None
    raise RuntimeError("알림 전송 채널을 사용할 수 없습니다.")


def _send_webhook(url: SplitResult) -> None:
    # Direct HTTPS: no redirects, environment proxy or access logging of the URL.
    connection = HTTPSConnection(url.hostname, url.port, timeout=_TIMEOUT, context=ssl.create_default_context())
    try:
        data = json.dumps({"event": "workspace.notice", "message": _BODY}).encode("utf-8")
        connection.request("POST", url.path or "/", body=data, headers={"Content-Type": "application/json"})
        with connection.getresponse() as response:
            if not 200 <= response.status < 300:
                raise RuntimeError("알림 전송에 실패했습니다.")
    finally:
        connection.close()
