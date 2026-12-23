"""baseline (빈 베이스라인)

Phase 0: 마이그레이션 체인 초기화. 실제 테이블은 Phase 1(users 등)부터 추가한다.

Revision ID: 0001_baseline
Revises:
Create Date: 2026-06-03

"""
from typing import Sequence, Union

from alembic import op  # noqa: F401
import sqlalchemy as sa  # noqa: F401

# revision identifiers, used by Alembic.
revision: str = "0001_baseline"
down_revision: Union[str, None] = None
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    pass


def downgrade() -> None:
    pass
