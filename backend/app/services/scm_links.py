"""업무/이슈/목표 ↔ 등록 레포(scm_repos) / Git 이슈·마일스톤(scm_item_links) 연결 서비스. 본인 스코프."""

import uuid

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.scm import ScmItemLink, ScmRepo, ScmRepoLink
from app.services.links import KIND_MODEL
from app.services.scm_creds import connection


async def _owned_item(db: AsyncSession, user_id, kind: str, item_id: uuid.UUID) -> bool:
    model = KIND_MODEL.get(kind)
    if model is None:
        return False
    res = await db.execute(select(model.id).where(model.id == item_id, model.user_id == user_id))
    return res.first() is not None


def _repo_out(link: ScmRepoLink, repo: ScmRepo) -> dict:
    return {
        "link_id": str(link.id),
        "repo_id": str(repo.id),
        "project_id": repo.project_id,
        "path": repo.path,
        "name": repo.name,
        "web_url": repo.web_url,
        "favorite": repo.favorite,
    }


async def repos_for_item(db: AsyncSession, user_id, kind: str, item_id: uuid.UUID) -> list[dict]:
    rows = (
        await db.execute(
            select(ScmRepoLink, ScmRepo)
            .join(ScmRepo, ScmRepo.id == ScmRepoLink.repo_id)
            .where(ScmRepo.connection == await connection(db), ScmRepoLink.user_id == user_id, ScmRepoLink.kind == kind, ScmRepoLink.item_id == item_id)
            .order_by(ScmRepo.favorite.desc(), ScmRepo.path)
        )
    ).all()
    return [_repo_out(link, repo) for link, repo in rows]


async def add_link(db: AsyncSession, user_id, kind: str, item_id: uuid.UUID, project_id: str) -> dict:
    if kind not in KIND_MODEL:
        raise ValueError("kind는 summary|issue|goal 중 하나여야 합니다")
    if not await _owned_item(db, user_id, kind, item_id):
        raise ValueError("연결할 항목을 찾을 수 없습니다(본인 항목만 가능)")
    repo = (
        await db.execute(
            select(ScmRepo).where(ScmRepo.user_id == user_id, ScmRepo.connection == await connection(db), ScmRepo.project_id == str(project_id))
        )
    ).scalar_one_or_none()
    if repo is None:
        raise ValueError("등록된 레포가 아닙니다. 먼저 '내 레포'에 추가하세요.")
    existing = (
        await db.execute(
            select(ScmRepoLink).where(
                ScmRepoLink.kind == kind, ScmRepoLink.item_id == item_id, ScmRepoLink.repo_id == repo.id
            )
        )
    ).scalar_one_or_none()
    if existing is None:
        existing = ScmRepoLink(user_id=user_id, kind=kind, item_id=item_id, repo_id=repo.id)
        db.add(existing)
        await db.flush()
    return _repo_out(existing, repo)


async def remove_link(db: AsyncSession, user_id, link_id: uuid.UUID) -> bool:
    link = (
        await db.execute(
            select(ScmRepoLink).join(ScmRepo).where(ScmRepo.connection == await connection(db), ScmRepoLink.id == link_id, ScmRepoLink.user_id == user_id)
        )
    ).scalar_one_or_none()
    if link is None:
        return False
    await db.delete(link)
    return True


# ---------------- Git 이슈·마일스톤 연결 (scm_item_links) ----------------
def _item_link_out(link: ScmItemLink) -> dict:
    return {
        "link_id": str(link.id),
        "project_id": link.project_id,
        "target_type": link.target_type,
        "target_iid": link.target_iid,
        "title": link.title,
        "web_url": link.web_url,
    }


async def git_links_for_item(db: AsyncSession, user_id, kind: str, item_id: uuid.UUID) -> list[dict]:
    rows = (
        await db.execute(
            select(ScmItemLink)
            .where(ScmItemLink.connection == await connection(db), ScmItemLink.user_id == user_id, ScmItemLink.kind == kind, ScmItemLink.item_id == item_id)
            .order_by(ScmItemLink.created_at)
        )
    ).scalars().all()
    return [_item_link_out(x) for x in rows]


async def add_git_link(
    db: AsyncSession, user_id, kind: str, item_id: uuid.UUID,
    project_id: str, target_type: str, target_iid: int, title: str | None, web_url: str | None,
) -> dict:
    if kind not in KIND_MODEL:
        raise ValueError("kind는 summary|issue|goal 중 하나여야 합니다")
    if target_type not in ("issue", "milestone"):
        raise ValueError("target_type은 issue|milestone")
    if not await _owned_item(db, user_id, kind, item_id):
        raise ValueError("연결할 항목을 찾을 수 없습니다(본인 항목만 가능)")
    repo = (
        await db.execute(
            select(ScmRepo.id).where(ScmRepo.user_id == user_id, ScmRepo.connection == await connection(db), ScmRepo.project_id == str(project_id))
        )
    ).first()
    if repo is None:
        raise ValueError("등록된 레포가 아닙니다. 먼저 '내 레포'에 추가하세요.")
    existing = (
        await db.execute(
            select(ScmItemLink).where(
                ScmItemLink.kind == kind, ScmItemLink.item_id == item_id,
                ScmItemLink.connection == await connection(db), ScmItemLink.project_id == str(project_id),
                ScmItemLink.target_type == target_type, ScmItemLink.target_iid == target_iid,
            )
        )
    ).scalar_one_or_none()
    if existing is None:
        existing = ScmItemLink(
            connection=await connection(db),
            user_id=user_id, kind=kind, item_id=item_id, project_id=str(project_id),
            target_type=target_type, target_iid=target_iid, title=title, web_url=web_url,
        )
        db.add(existing)
        await db.flush()
    return _item_link_out(existing)


async def remove_git_link(db: AsyncSession, user_id, link_id: uuid.UUID) -> bool:
    link = (
        await db.execute(
            select(ScmItemLink).where(ScmItemLink.id == link_id, ScmItemLink.connection == await connection(db), ScmItemLink.user_id == user_id)
        )
    ).scalar_one_or_none()
    if link is None:
        return False
    await db.delete(link)
    return True
