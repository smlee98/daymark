"""Manually distributed account codes issued by a root administrator."""

import datetime as dt
import re
import secrets
import uuid
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from pydantic import BaseModel, ConfigDict
from sqlalchemy import select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.deps import require_root
from app.core.ratelimit import client_ip
from app.core.timezone import now_utc
from app.db import get_db
from app.models.account_code import AccountCode
from app.models.user import ROLE_ROOT, STATUS_ACTIVE, User
from app.services import audit
from app.services.account_codes import code_digest, lock_admin_action
from app.services.installation import installation_options

router = APIRouter(prefix="/api/admin/account-codes", tags=["account-admin"])

_TTL = {
    "invite": dt.timedelta(days=1),
    "reset": dt.timedelta(minutes=30),
    "email": dt.timedelta(hours=1),
}
_MAIL_ATOM = r"[a-z0-9!#$%&'*+/=?^`{|}~_-]+"
_MAIL_LOCAL = re.compile(rf"{_MAIL_ATOM}(?:\.{_MAIL_ATOM})*")
_DOMAIN_LABEL = re.compile(r"[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?")


class CodeIn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    kind: Literal["invite", "reset", "email"]
    user_id: uuid.UUID | None = None
    email: str | None = None


class CodeOut(BaseModel):
    code: str
    expires_at: dt.datetime


def _normalize_email(raw: str) -> str:
    address = raw.strip()
    email = address.lower()
    local, _, domain = email.rpartition("@")
    labels = domain.split(".")
    if (
        not address.isascii() or len(email) > 254 or len(local) > 64 or not _MAIL_LOCAL.fullmatch(local)
        or len(labels) < 2 or not all(_DOMAIN_LABEL.fullmatch(part) for part in labels)
    ):
        raise HTTPException(status_code=400, detail="사용할 이메일 주소를 정확히 입력해 주세요.")
    return email


@router.post("", response_model=CodeOut)
async def issue_account_code(
    body: CodeIn,
    request: Request,
    response: Response,
    actor: User = Depends(require_root),
    db: AsyncSession = Depends(get_db),
) -> CodeOut:
    target_id = body.user_id
    target = await lock_admin_action(db, actor, target_id, root_only=True)
    email = None

    if body.kind == "invite":
        if target_id is not None or body.email is not None:
            raise HTTPException(status_code=400, detail="초대 코드에는 대상 계정이나 이메일을 입력하지 않아요.")
        if (await installation_options(db))["registration"] != "invite":
            raise HTTPException(status_code=409, detail="초대 전용 가입 설정에서만 초대 코드를 발급할 수 있어요.")
    else:
        if target_id is None:
            raise HTTPException(status_code=400, detail="코드를 받을 계정을 선택해 주세요.")
        if target_id == actor.id:
            raise HTTPException(status_code=403, detail="본인에게 이 코드를 발급할 수 없어요.")
        if target is None or target.status != STATUS_ACTIVE or not target.login_id:
            raise HTTPException(status_code=404, detail="아이디로 전환한 활성 계정을 선택해 주세요.")

        if body.kind == "reset":
            if target.role == ROLE_ROOT:
                raise HTTPException(status_code=403, detail="최고관리자에게 재설정 코드를 발급할 수 없어요.")
            if body.email is not None:
                raise HTTPException(status_code=400, detail="재설정 코드에는 이메일을 입력하지 않아요.")
        else:
            email = _normalize_email(body.email or "")
            owner = await db.scalar(select(User.id).where(User.email == email))
            if owner is not None:
                raise HTTPException(status_code=409, detail="이미 등록된 이메일 주소예요.")

    now = now_utc()
    raw = secrets.token_urlsafe(32)
    expires_at = now + _TTL[body.kind]
    if target_id is not None:
        await db.execute(
            update(AccountCode)
            .where(
                AccountCode.user_id == target_id, AccountCode.kind == body.kind,
                AccountCode.consumed_at.is_(None),
            )
            .values(consumed_at=now)
        )
    db.add(AccountCode(
        kind=body.kind, code_hash=code_digest(raw), issued_by=actor.id,
        user_id=target_id, email=email, expires_at=expires_at, created_at=now,
    ))
    await audit.log(
        db, "account.code.issue", actor=actor, target=str(target_id) if target_id else None,
        detail=body.kind, ip=client_ip(request),
    )
    await db.commit()
    response.headers["Cache-Control"] = "no-store"
    return CodeOut(code=raw, expires_at=expires_at)
