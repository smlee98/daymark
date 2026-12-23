"""Local installation operator only: recover a known active root by UUID."""

import argparse
import asyncio
import sys
import uuid
from getpass import getpass

from fastapi import HTTPException
from pydantic import TypeAdapter, ValidationError
from sqlalchemy.ext.asyncio import AsyncSession

from app.db import SessionLocal, engine
from app.models.user import ROLE_ROOT, STATUS_ACTIVE
from app.schemas.auth import LoginId, Password
from app.services import audit, identity
from app.services.account_codes import lock_user, revoke_codes


async def recover(db: AsyncSession, uid: uuid.UUID, login_id: str, password: str) -> None:
    login_id = TypeAdapter(LoginId).validate_python(login_id)
    password = TypeAdapter(Password).validate_python(password)
    user = await lock_user(db, uid)
    if user is None or user.role != ROLE_ROOT or user.status != STATUS_ACTIVE:
        raise ValueError("활성 최고관리자만 복구할 수 있습니다.")
    if user.login_id and user.login_id != login_id:
        raise ValueError("기존 아이디와 일치하지 않습니다.")
    user.login_id = login_id
    await identity.replace_password(db, user, password)
    await revoke_codes(db, uid, issued=True)
    await audit.log(db, "root.recover", target=str(uid), detail="local operator")


async def main() -> None:
    parser = argparse.ArgumentParser(description="설치 운영자 전용 최고관리자 비밀번호 복구")
    parser.add_argument("user_id", type=uuid.UUID)
    parser.add_argument("login_id", help="기존 아이디 또는 PIN 계정에 부여할 새 아이디")
    args = parser.parse_args()
    if not sys.stdin.isatty():
        raise SystemExit("대화형 터미널에서 실행하세요.")
    print(f"대상 DB: {engine.url.host}/{engine.url.database} · 계정: {args.user_id}")
    password = getpass("새 비밀번호: ")
    if password != getpass("새 비밀번호 확인: "):
        raise SystemExit("입력한 비밀번호가 다릅니다.")
    try:
        async with SessionLocal.begin() as db:
            await recover(db, args.user_id, args.login_id, password)
    except ValidationError:
        raise SystemExit("아이디 형식 또는 비밀번호 길이(12~128자)를 확인하세요.") from None
    except HTTPException as exc:
        raise SystemExit(exc.detail) from None
    except ValueError as exc:
        raise SystemExit(str(exc)) from None
    finally:
        await engine.dispose()
    print("최고관리자 비밀번호를 재설정했습니다. 기존 웹 세션과 미사용 발급 코드를 폐기했습니다.")


if __name__ == "__main__":
    asyncio.run(main())
