"""scm_repos.favorite — 즐겨찾기(우선 표시)

Revision ID: 0012_scm_repo_favorite
Revises: 0011_scm_repos
Create Date: 2026-06-09
"""
from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

revision: str = "0012_scm_repo_favorite"
down_revision: Union[str, None] = "0011_scm_repos"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column(
        "scm_repos",
        sa.Column("favorite", sa.Boolean(), nullable=False, server_default=sa.false()),
    )


def downgrade() -> None:
    op.drop_column("scm_repos", "favorite")
