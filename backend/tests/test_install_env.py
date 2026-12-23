"""No server, production environment or Docker engine required."""
import subprocess
import sys
from pathlib import Path

import pytest
from dotenv import dotenv_values

ROOT = Path(__file__).resolve().parents[2]
pytestmark = pytest.mark.skipif(not (ROOT / "deploy").is_dir(), reason="Host-only deployment files")


@pytest.mark.parametrize("mode,path", [("windows", "backend"), ("compose", "."), ("prod", "deploy")])
def test_fresh_env_is_independent_and_never_overwrites(tmp_path, mode, path):
    for folder in ["deploy", "backend"]:
        (tmp_path / folder).mkdir()
    for file in [".env.example", "deploy/.env.prod.example", "deploy/init_env.py"]:
        (tmp_path / file).write_bytes((ROOT / file).read_bytes())
    cmd = [sys.executable, str(tmp_path / "deploy/init_env.py"), mode]
    first = subprocess.run(cmd, capture_output=True, check=True)
    target = tmp_path / path / ".env"
    saved = target.read_bytes()
    settings = dotenv_values(target, interpolate=False)
    assert settings["APP_SECRET"] != settings["SETUP_TOKEN"]
    for key in ("APP_SECRET", "SETUP_TOKEN", "POSTGRES_PASSWORD"):
        assert len(settings[key]) >= 32
        assert settings[key].encode() not in first.stdout + first.stderr
    host = "127.0.0.1" if mode == "windows" else "db"
    assert settings["DATABASE_URL"] == f"postgresql+asyncpg://workmgr:{settings['POSTGRES_PASSWORD']}@{host}:5432/work_manager"
    assert not settings["ROOT_ADMIN_PASSWORD"]
    assert settings["SOCIAL_PROVIDERS"] == "google,github"
    assert subprocess.run(cmd, capture_output=True).returncode != 0
    assert target.read_bytes() == saved
    check = [sys.executable, "-m", "app.preflight", str(target), "--new"]
    profile = "windows" if mode == "windows" else "compose"
    check.extend(["--target", profile])
    if mode == "prod":
        assert subprocess.run(check, capture_output=True).returncode != 0
        target.write_bytes(saved.replace(b"work.example.invalid", b"work.example.org"))
    result = subprocess.run(check, capture_output=True)
    assert result.returncode == 0, result.stdout + result.stderr
    assert b"Social: off" in result.stdout
    assert settings["APP_SECRET"].encode() not in result.stdout + result.stderr
    mismatch = subprocess.run(check[:-1] + ["compose" if profile == "windows" else "windows"], capture_output=True)
    assert mismatch.returncode == 1 and b"DATABASE_URL" in mismatch.stdout
    assert settings["POSTGRES_PASSWORD"].encode() not in mismatch.stdout + mismatch.stderr
    if profile == "windows":
        target.write_bytes(saved.replace(b"FRONTEND_PORT=3000", b"FRONTEND_PORT=3001"))
        result = subprocess.run(check, capture_output=True)
        assert result.returncode == 1 and b"FRONTEND_PORT" in result.stdout


def test_release_check_isolated_from_host(tmp_path, monkeypatch, capsys):
    from app.preflight import check_file

    path = tmp_path / "candidate.env"
    monkeypatch.setenv("SOCIAL_GOOGLE_CLIENT_SECRET", "host-secret")
    values = {
        "DATABASE_URL": "postgresql+asyncpg://user:private@db:5432/sample",
        "APP_SECRET": "private" * 6, "PUBLIC_BASE_URL": "https://app.example.org",
        "SOCIAL_GOOGLE_CLIENT_ID": "client", "SOCIAL_GITHUB_CLIENT_ID": "client",
        "SOCIAL_GITHUB_CLIENT_SECRET": "private", "SOCIAL_MICROSOFT_CLIENT_ID": "client",
        "SOCIAL_MICROSOFT_CLIENT_SECRET": "private",
    }

    def run(new=False):
        path.write_text("".join(f"{k}={v}\n" for k, v in values.items()))
        ok = check_file(path, new=new)
        output = capsys.readouterr().out
        assert "private" not in output and "host-secret" not in output
        return ok, output

    ok, output = run()
    assert not ok and "SOCIAL_GOOGLE" in output
    values["SOCIAL_GOOGLE_CLIENT_SECRET"] = "private"
    ok, output = run()
    assert ok and "Social: google,github\n" in output
    values["PUBLIC_BASE_URL"] = "http://app.example.org"
    assert not run()[0]
    values["PUBLIC_BASE_URL"] = "http://localhost:3000"
    assert run()[0]
    assert not run(new=True)[0]
    values["SOCIAL_PROVIDERS"] = ""
    ok, output = run()
    assert ok and "Social: off" in output
    for key, bad in [
        ("DATABASE_URL", "postgresql+asyncpg://user:private@db:bad/db"),
        ("APP_SECRET", "private"), ("PUBLIC_BASE_URL", "https://private@example.org"),
        ("PUBLIC_API_URL", "https://example.org/?private"), ("TZ_BUSINESS", "bad/private"),
        ("SOCIAL_PROVIDERS", "google,typo"), ("NOTIFY_SMTP_PORT", "private"),
        ("POSTGRES_PASSWORD", "wrong-private"),
        ("NOTIFY_SMTP_HOST", "mail.example.org"), ("NOTIFY_WEBHOOK_URL", "http://private.example.org"),
        ("FRONTEND_PORT", "70000"), ("UVICORN_WORKERS", "0"),
    ]:
        previous = values.get(key, "")
        values[key] = bad
        ok, output = run()
        assert not ok and key in output
        if previous:
            values[key] = previous
        else:
            del values[key]
    path.write_text("APP_SECRET=private\nAPP_SECRET=private\n")
    assert not check_file(path, new=False)
    assert "private" not in capsys.readouterr().out


def test_check_compose_db_and_published_ports(tmp_path, capsys):
    from app.preflight import check_file

    path = tmp_path / "candidate.env"
    values = {
        "DATABASE_URL": "postgresql+asyncpg://user:local-only@db:5432/sample",
        "APP_SECRET": "local-only" * 5, "PUBLIC_BASE_URL": "https://app.example.org",
        "POSTGRES_DB": "sample", "POSTGRES_USER": "user", "POSTGRES_PASSWORD": "local-only",
    }

    def probe(**changes):
        config = {**values, **changes}
        path.write_text("".join(f"{k}={v}\n" for k, v in config.items() if v is not None))
        valid = check_file(path, new=False, target="compose")
        output = capsys.readouterr().out
        assert "local-only" not in output
        return valid, output

    assert probe()[0]
    for key, value in [
        ("BACKEND_PORT", "14500"), ("POSTGRES_PORT", "14800"), ("POSTGRES_USER", None),
        ("DATABASE_URL", values["DATABASE_URL"].replace(":5432", ":14999")),
        ("DATABASE_URL", values["DATABASE_URL"] + "?host=127.0.0.1"),
    ]:
        ok, output = probe(**{key: value})
        assert not ok and key in output
    assert probe(FRONTEND_PORT="18080", BACKEND_PORT="18081")[0]
