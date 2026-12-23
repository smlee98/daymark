"""Read one installation file without loading the host's credentials or contacting services."""

import argparse
import re
from pathlib import Path
from urllib.parse import urlsplit
from zoneinfo import ZoneInfo

from dotenv.parser import parse_stream
from pydantic import ValidationError
from sqlalchemy.engine import make_url
from sqlalchemy.exc import ArgumentError

from app.config import Settings, has_strong_app_secret, wizard_configured
from app.schemas.auth import PasswordAccount, RegisterIn
from app.services import notice_transport
from app.services.social import ENDPOINTS, configured_providers


class FileSettings(Settings):
    @classmethod
    def settings_customise_sources(cls, settings_cls, init_settings, **kwargs):
        return (init_settings,)


def read_values(path: Path) -> dict[str, str]:
    values = {}
    with path.open(encoding="utf-8-sig") as stream:
        for item in parse_stream(stream):
            if item.error or (item.key and item.value is None):
                raise ValueError
            if item.key:
                key = item.key.lower()
                if key in values or "${" in item.value:
                    raise ValueError
                values[key] = item.value
    return values


def check_file(path: Path, *, new: bool, target: str | None = None) -> bool:
    try:
        values = read_values(path)
        settings = FileSettings(_env_file=None, **{
            key: value for key, value in values.items() if key in Settings.model_fields
        })
    except ValidationError as exc:
        for error in exc.errors(include_input=False):
            print("Invalid:", str(error["loc"][0]).upper())
        return False
    except (OSError, ValueError):
        print("Invalid file: check UTF-8, syntax, duplicate keys and unresolved variables.")
        return False

    errors = []
    if not has_strong_app_secret(settings):
        errors.append("APP_SECRET")
    try:
        db = make_url(values.get("database_url", ""))
        if (db.drivername != "postgresql+asyncpg" or not db.host or not db.database
                or not db.username or not db.password or (db.port is not None and not 1 <= db.port <= 65535)):
            errors.append("DATABASE_URL")
        if target == "windows":
            # Keep this in sync with the database accepted by dev_database.local_url.
            if (db.host != "127.0.0.1" or db.port not in (None, 5432) or db.query
                    or db.username != "workmgr" or db.database != "work_manager"):
                errors.append("DATABASE_URL (Windows local database)")
        elif target == "compose":
            # The bundled Compose files use the service name, not the published host port.
            if db.host != "db" or db.port not in (None, 5432) or db.query:
                errors.append("DATABASE_URL (Compose db:5432)")
            for key in ("postgres_user", "postgres_password", "postgres_db"):
                if not values.get(key):
                    errors.append(key.upper())
        for key, expected in (("postgres_password", db.password), ("postgres_user", db.username),
                              ("postgres_db", db.database)):
            if key in values and values[key] != expected:
                errors.append(key.upper() + " / DATABASE_URL")
    except (ArgumentError, ValueError):
        errors.append("DATABASE_URL")
    try:
        ZoneInfo(settings.tz_business)
    except (KeyError, ValueError, OSError):
        errors.append("TZ_BUSINESS")
    try:
        origin = urlsplit(values.get("public_base_url", ""))
        if (origin.scheme not in ("http", "https") or not origin.hostname
                or origin.hostname.rstrip(".").endswith(".invalid") or origin.port == 0
                or not re.fullmatch(r"[A-Za-z0-9.\[\]:-]+", origin.netloc) or origin.netloc.endswith(":")
                or settings.public_base_url not in (origin.scheme + "://" + origin.netloc,
                                                     origin.scheme + "://" + origin.netloc + "/")):
            errors.append("PUBLIC_BASE_URL")
    except ValueError:
        errors.append("PUBLIC_BASE_URL")

    defaults = {
        "windows": {"frontend_port": 3000, "backend_port": 14800, "postgres_port": 5432},
        "compose": {"frontend_port": 14500, "backend_port": 14800, "postgres_port": 14999},
    }.get(target, {})
    used: dict[int, str] = {}
    for key in ("frontend_port", "backend_port", "postgres_port", "uvicorn_workers"):
        if key not in values and key not in defaults:
            continue
        raw = values[key] if key in values else str(defaults[key])
        if not re.fullmatch(r"[0-9]{1,5}", raw) or not 1 <= int(raw) <= 65535:
            errors.append(key.upper())
            continue
        if key in defaults:
            port = int(raw)
            if target == "windows" and port != defaults[key]:
                errors.append(key.upper() + " (fixed by dev.ps1)")
            if port in used:
                errors.append(used[port].upper() + " / " + key.upper() + " (port conflict)")
            used[port] = key

    if any((settings.notify_smtp_host, settings.notify_smtp_from, settings.notify_smtp_username,
            settings.notify_smtp_password)) and not notice_transport.available(
                "email", settings.notify_smtp_from, config=settings):
        errors.append("NOTIFY_SMTP_HOST / NOTIFY_SMTP_FROM / NOTIFY_SMTP_USERNAME / NOTIFY_SMTP_PASSWORD")
    if settings.notify_webhook_url and not notice_transport.available("webhook", None, config=settings):
        errors.append("NOTIFY_WEBHOOK_URL")

    if new:
        try:
            if settings.root_admin_login_id or settings.root_admin_password:
                PasswordAccount(name=settings.root_admin_name, login_id=settings.root_admin_login_id,
                                password=settings.root_admin_password)
            elif settings.legacy_login_enabled and settings.root_admin_pin not in ("", "000000"):
                RegisterIn(name=settings.root_admin_name, pin=settings.root_admin_pin)
            elif not wizard_configured(settings) or settings.setup_token == settings.app_secret:
                errors.append("SETUP_TOKEN")
        except ValidationError:
            errors.append("ROOT_ADMIN_LOGIN_ID / ROOT_ADMIN_PASSWORD / ROOT_ADMIN_NAME / ROOT_ADMIN_PIN")

    providers = configured_providers(settings)
    for name in {s.strip().lower() for s in settings.social_providers.split(",") if s.strip()}:
        if name not in ENDPOINTS:
            errors.append("SOCIAL_PROVIDERS")
            continue
        client_id = getattr(settings, f"social_{name}_client_id").strip()
        secret = getattr(settings, f"social_{name}_client_secret").strip()
        if bool(client_id) != bool(secret):
            errors.append(f"SOCIAL_{name.upper()}_CLIENT_ID / SOCIAL_{name.upper()}_CLIENT_SECRET")
        elif client_id and name not in providers:
            errors.append("PUBLIC_BASE_URL (social login requires HTTPS or local HTTP)")

    for error in sorted(set(errors)):
        print("Invalid:", error)
    if errors:
        return False
    print("Social:", ",".join(providers) or "off")
    print("File checks passed. No database or external services contacted.")
    return True


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("file", type=Path)
    parser.add_argument("--target", choices=("windows", "compose"),
                        help="Check database routing and published ports for the bundled launcher or Compose files.")
    parser.add_argument("--new", action="store_true", help="Require initial administrator setup.")
    args = parser.parse_args()
    raise SystemExit(0 if check_file(args.file, new=args.new, target=args.target) else 1)
