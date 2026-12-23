"""Windows launcher guards. No app PostgreSQL connection or child processes."""

from types import SimpleNamespace
from unittest.mock import AsyncMock, Mock

import pytest

import dev_database as dev


LOCAL = "postgresql+asyncpg://workmgr@127.0.0.1:5432/work_manager"


@pytest.mark.parametrize("url", [
    LOCAL.replace("127.0.0.1", "db"),
    LOCAL.replace("workmgr", "postgres"),
    LOCAL.replace("5432", "14999"),
    LOCAL + "_test",
    LOCAL + "?host=other",
])
def test_launcher_refuses_other_database(monkeypatch, url):
    monkeypatch.setattr(dev, "get_settings", lambda: SimpleNamespace(database_url=url))
    with pytest.raises(SystemExit):
        dev.local_url()


def test_launcher_backup_required_before_migration(monkeypatch, tmp_path):
    monkeypatch.setattr(dev, "get_settings", lambda: SimpleNamespace(database_url=LOCAL))
    monkeypatch.setattr(dev, "revision", AsyncMock(return_value="previous"))
    monkeypatch.setattr(dev.ScriptDirectory, "from_config", lambda config: Mock(get_current_head=lambda: "head"))
    upgrade = Mock()
    monkeypatch.setattr(dev.command, "upgrade", upgrade)
    dump = Mock(return_value=SimpleNamespace(returncode=1))
    monkeypatch.setattr(dev.subprocess, "run", dump)
    with pytest.raises(SystemExit, match="백업 실패"):
        dev.prepare(tmp_path / "pg_dump", tmp_path)
    upgrade.assert_not_called()
    monkeypatch.setattr(dev, "revision", AsyncMock(return_value="head"))
    dev.prepare(tmp_path / "pg_dump", tmp_path)
    dump.assert_called_once()
    upgrade.assert_not_called()


@pytest.mark.parametrize("valid", [False, True])
def test_launcher_reads_archive_before_upgrade(monkeypatch, tmp_path, valid):
    monkeypatch.setattr(dev, "get_settings", lambda: SimpleNamespace(database_url=LOCAL))
    monkeypatch.setattr(dev, "revision", AsyncMock(return_value="previous"))
    monkeypatch.setattr(dev.ScriptDirectory, "from_config", lambda config: Mock(get_current_head=lambda: "head"))
    calls = []

    def run(args, **kwargs):
        if args[0].endswith("pg_dump.exe"):
            calls.append("dump")
            dev.Path(args[-1]).write_bytes(b"synthetic")
            return SimpleNamespace(returncode=0)
        assert args[0].endswith("pg_restore.exe") and "-d" not in args
        assert dev.Path(args[-1]).read_bytes() == b"synthetic"
        calls.append("read")
        return SimpleNamespace(returncode=int(not valid))

    monkeypatch.setattr(dev.subprocess, "run", run)
    monkeypatch.setattr(dev.command, "upgrade", lambda *_: calls.append("upgrade"))
    if valid:
        dev.prepare(tmp_path / "pg_dump.exe", tmp_path)
        assert calls == ["dump", "read", "upgrade"]
        assert len(list(tmp_path.glob("*.dump"))) == 1
    else:
        with pytest.raises(SystemExit, match="검증 실패"):
            dev.prepare(tmp_path / "pg_dump.exe", tmp_path)
        assert calls == ["dump", "read"]
        assert not list(tmp_path.glob("*.dump"))
