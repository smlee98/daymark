"""Drive a production frontend against real ASGI routes, without listening on a port."""

import asyncio
import json
import os
from pathlib import Path
import secrets
import subprocess

import httpx

from app.config import get_settings
from tests.conftest import select_test_database


async def run():
    target = select_test_database(os.environ.get("TEST_DATABASE_URL"), get_settings().database_url)
    if target.host != "127.0.0.1" or not target.database.endswith("flow_test"):
        raise SystemExit("Use a dedicated, migrated loopback database ending in flow_test.")
    os.environ.update(
        DATABASE_URL=target.render_as_string(hide_password=False), APP_SECRET=secrets.token_urlsafe(48),
        SETUP_TOKEN=secrets.token_urlsafe(40), ROOT_ADMIN_LOGIN_ID="", ROOT_ADMIN_PASSWORD="", ROOT_ADMIN_PIN="",
        REGISTRATION_MODE="open", SCM_ENABLED="false", LLM_ENABLED="false", MCP_ENABLED="false",
        REPORT_SCHEDULE_MODE="off", NOTIFY_SMTP_HOST="", NOTIFY_WEBHOOK_URL="", SOCIAL_PROVIDERS="",
    )
    get_settings.cache_clear()
    from app.main import app, engine

    script = Path(__file__).resolve().parents[2] / "frontend/tests/browser-flow.cjs"
    env = {k: v for k, v in os.environ.items() if k not in {
        "DATABASE_URL", "TEST_DATABASE_URL", "PGPASSWORD", "APP_SECRET",
    }}
    try:
        async with app.router.lifespan_context(app):
            async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as client:
                with subprocess.Popen(["node", str(script)], env=env, stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                                      text=True, encoding="utf-8") as node:
                    try:
                        for line in node.stdout:
                            req = json.loads(line)
                            if not req["path"].startswith("/api/"):
                                raise ValueError("Only API requests are supported")
                            response = await client.request(req["method"], req["path"], headers=req["headers"],
                                                            content=req["body"].encode())
                            reply = dict(id=req["id"], status=response.status_code, body=response.text)
                            node.stdin.write(json.dumps(reply) + "\n")
                            node.stdin.flush()
                        if node.wait(timeout=10):
                            raise SystemExit("Browser flow failed")
                    finally:
                        if node.poll() is None:
                            node.terminate()
    finally:
        await engine.dispose()


if __name__ == "__main__":
    asyncio.run(run())
