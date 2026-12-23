"""SCM 설정/자격증명 서비스 — app_settings(플랫폼·주소) + 사용자별 PAT(암호화)."""

import uuid

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core import security
from app.models.scm import ScmCredential, ScmRepo
from app.services import reports as reports_svc
from app.services.scm import ScmError, ScmProvider, connection_key, get_provider


async def scm_config(db: AsyncSession) -> tuple[str | None, str | None]:
    """(scm_type, base_url) — root가 설정한 형상관리 플랫폼/주소."""
    # Pin the server for a transaction, including calls after remote verification.
    transaction = db.sync_session.get_transaction()
    snapshot = db.info.get("scm_snapshot")
    if transaction is not None and snapshot and snapshot[0] is transaction:
        return snapshot[1]
    row = await reports_svc.get_settings_row(db)
    config = row.scm_type, row.scm_base_url
    db.info["scm_snapshot"] = (db.sync_session.get_transaction(), config)
    return config


async def connection(db: AsyncSession) -> str:
    return connection_key(*await scm_config(db))


async def provider(db: AsyncSession) -> ScmProvider:
    scm_type, base_url = await scm_config(db)
    return get_provider(scm_type, base_url)  # 미설정 시 ScmError


async def get_credential(db: AsyncSession, user_id: uuid.UUID) -> ScmCredential | None:
    return (
        await db.execute(select(ScmCredential).where(ScmCredential.user_id == user_id, ScmCredential.connection == await connection(db)))
    ).scalar_one_or_none()


async def get_pat(db: AsyncSession, user_id: uuid.UUID) -> str:
    cred = await get_credential(db, user_id)
    if cred is None:
        raise ScmError(400, "형상관리 PAT가 등록되어 있지 않습니다. 먼저 PAT를 등록하세요.")
    return security.decrypt_secret(cred.pat_enc)


async def provider_and_pat(db: AsyncSession, user_id: uuid.UUID) -> tuple[ScmProvider, str]:
    return await provider(db), await get_pat(db, user_id)


async def save_credential(db: AsyncSession, user_id: uuid.UUID, pat: str, username: str | None) -> ScmCredential:
    cred = await get_credential(db, user_id)
    enc = security.encrypt_secret(pat)
    if cred is None:
        cred = ScmCredential(connection=await connection(db), user_id=user_id, pat_enc=enc, username=username)
        db.add(cred)
    else:
        cred.pat_enc = enc
        cred.username = username
    await db.flush()
    return cred


async def delete_credential(db: AsyncSession, user_id: uuid.UUID) -> bool:
    cred = await get_credential(db, user_id)
    if cred is None:
        return False
    await db.delete(cred)
    return True


# ---------------- 등록 레포(내 레포) ----------------
def _repo_out(r: ScmRepo) -> dict:
    return {
        "project_id": r.project_id,
        "path": r.path,
        "name": r.name,
        "web_url": r.web_url,
        "favorite": r.favorite,
        "webhook_on": r.webhook_id is not None,
    }


async def get_repo(db: AsyncSession, user_id: uuid.UUID, project_id: str) -> ScmRepo | None:
    return (
        await db.execute(
            select(ScmRepo).where(ScmRepo.user_id == user_id, ScmRepo.connection == await connection(db), ScmRepo.project_id == str(project_id))
        )
    ).scalar_one_or_none()


async def list_repos(db: AsyncSession, user_id: uuid.UUID) -> list[ScmRepo]:
    # 즐겨찾기 우선, 그 다음 등록순
    return list(
        (
            await db.execute(
                select(ScmRepo)
                .where(ScmRepo.user_id == user_id, ScmRepo.connection == await connection(db))
                .order_by(ScmRepo.favorite.desc(), ScmRepo.created_at)
            )
        ).scalars().all()
    )


async def set_favorite(db: AsyncSession, user_id: uuid.UUID, project_id: str, favorite: bool) -> bool:
    repo = await get_repo(db, user_id, project_id)
    if repo is None:
        return False
    repo.favorite = favorite
    await db.flush()
    return True


async def add_repo(db: AsyncSession, user_id: uuid.UUID, project_id: str, path: str | None, name: str | None, web_url: str | None) -> ScmRepo:
    existing = await get_repo(db, user_id, project_id)
    if existing is not None:
        existing.path, existing.name, existing.web_url = path, name, web_url
        await db.flush()
        return existing
    repo = ScmRepo(connection=await connection(db), user_id=user_id, project_id=str(project_id), path=path, name=name, web_url=web_url)
    db.add(repo)
    await db.flush()
    return repo


async def remove_repo(db: AsyncSession, user_id: uuid.UUID, project_id: str) -> bool:
    repo = await get_repo(db, user_id, project_id)
    if repo is None:
        return False
    await db.delete(repo)
    return True
