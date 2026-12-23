"""First-run setup, restricted to an uninitialized installation and its operator."""

import hmac

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from pydantic import SecretStr
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import get_settings
from app.core.ratelimit import client_ip, rate_limit
from app.db import get_db
from app.models.user import ROLE_ROOT
from app.schemas.auth import PasswordAccount
from app.services import audit, identity, installation

router = APIRouter(prefix="/api/auth", tags=["setup"])


class SetupIn(PasswordAccount):
    setup_token: SecretStr
    registration: installation.Registration


def _require_pending(options: installation.InstallationOptions) -> None:
    if not options["setup_required"]:
        raise HTTPException(409, "이미 설정된 설치입니다.")


@router.post("/setup", status_code=201, dependencies=[Depends(rate_limit(max_calls=8, window=60.0))])
async def setup(body: SetupIn, request: Request, response: Response, db: AsyncSession = Depends(get_db)) -> dict:
    state = await installation.installation_options(db)
    _require_pending(state)
    candidate = body.setup_token.get_secret_value()
    if (
        not state["setup_available"] or not 32 <= len(candidate) <= 512
        or not hmac.compare_digest(candidate.encode(), get_settings().setup_token.encode())
    ):
        raise HTTPException(403, "초기 설정을 사용할 수 없거나 설치 코드가 올바르지 않습니다.")

    await installation.lock_installation(db)
    _require_pending(await installation.installation_options(db))
    user = await identity.create_password_user(db, body, role=ROLE_ROOT)
    installation.record_installation(db, body.registration)
    await audit.log(db, "installation.setup", actor=user, ip=client_ip(request))
    await db.commit()
    response.headers["Cache-Control"] = "no-store"
    return {"ok": True}
