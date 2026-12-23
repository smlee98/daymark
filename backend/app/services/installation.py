"""Shared transaction boundary for automatic and interactive setup."""

from typing import Literal, TypedDict, cast

from sqlalchemy import select, text
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import get_settings, wizard_configured
from app.models.installation import Installation
from app.models.user import User

Registration = Literal["open", "invite", "closed"]


class InstallationOptions(TypedDict):
    setup_required: bool
    setup_available: bool
    registration: Registration


async def installation_options(db: AsyncSession) -> InstallationOptions:
    settings = get_settings()
    # A single snapshot prevents a concurrent setup from momentarily exposing
    # the environment's registration policy after a wizard commit.
    row_id = select(Installation.id).where(Installation.id == 1)
    registration = select(Installation.registration).where(Installation.id == 1).scalar_subquery()
    with_users = select(User.id).exists()
    complete, override = (await db.execute(select(row_id.exists() | with_users, registration))).one()
    return {
        "setup_required": not complete,
        "setup_available": not complete and wizard_configured(settings),
        "registration": cast(Registration, override or settings.registration_mode) if complete else "closed",
    }


async def lock_installation(db: AsyncSession) -> None:
    await db.execute(text("SELECT pg_advisory_xact_lock(714, 1)"))


def record_installation(db: AsyncSession, registration: Registration | None = None) -> None:
    db.add(Installation(id=1, registration=registration))
