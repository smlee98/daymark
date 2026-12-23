"""회귀: 테스트 DB 설정은 운영·개발 DB로 대체될 수 없다."""

import pytest

from tests.conftest import select_test_database


APP_DB = "postgresql+asyncpg://app@localhost/work_manager"


@pytest.mark.parametrize(
    "target",
    [
        None,
        "",
        "not-a-url",
        "sqlite+aiosqlite:///work_manager_test",
        "postgresql+asyncpg://test@localhost/work_manager",
        "postgresql+asyncpg://test@/work_manager_test",
        "postgresql+asyncpg://app@127.0.0.1:5433/work_manager_test",
        "postgresql+asyncpg://test@localhost/work_manager_test?database=work_manager",
    ],
)
def test_explicit_dedicated_target_required(target):
    with pytest.raises(pytest.UsageError):
        select_test_database(target, APP_DB)


def test_database_name_must_differ_even_if_both_end_in_test():
    with pytest.raises(pytest.UsageError):
        select_test_database(
            "postgresql+asyncpg://test@127.0.0.1:5433/work_manager_test",
            "postgresql+asyncpg://app@localhost/work_manager_test",
        )


def test_accepts_dedicated_test_role_and_database():
    target = select_test_database("postgresql+asyncpg://tests@localhost:5433/work_manager_test", APP_DB)
    assert (target.username, target.port, target.database) == ("tests", 5433, "work_manager_test")
