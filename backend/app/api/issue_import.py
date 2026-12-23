"""Review and copy one page of open Git issues. Never write to the provider."""

import hmac
import json
from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, ConfigDict, Field, field_validator
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import get_settings
from app.core.deps import get_current_user
from app.core.integrations import require_scm_enabled
from app.db import get_db
from app.models.report import AppSettings
from app.models.scm import ScmCredential, ScmRepo
from app.models.space_work import WorkspaceIssueImport
from app.models.user import User
from app.models.work import Issue
from app.services import scm_creds
from app.services.scm import ScmError
from app.services.work_access import WorkScope, new_item
from app.services.workspaces import require_membership

router = APIRouter(prefix="/api/workspaces/{workspace_id}/issue-import",
                   tags=["issue import"], dependencies=[Depends(require_scm_enabled)])
PAGE_SIZE = 10
IssueNumber = Annotated[int, Field(gt=0, le=9007199254740991)]
STALE = "저장소 또는 이슈 내용이 바뀌었습니다. 다시 미리보기 해 주세요."


class Source(BaseModel):
    model_config = ConfigDict(strict=True, extra="forbid")
    project_id: str = Field(pattern=r"^[1-9][0-9]{0,19}$")
    page: int = Field(default=1, ge=1, le=1000000)


class Selection(Source):
    snapshot: str = Field(pattern=r"^[0-9a-f]{64}$")
    iids: list[IssueNumber] = Field(min_length=1, max_length=PAGE_SIZE)

    @field_validator("iids")
    @classmethod
    def unique(cls, ids):
        if len(set(ids)) != len(ids):
            raise ValueError("같은 이슈를 두 번 선택할 수 없습니다.")
        return ids


class RemoteIssue(BaseModel):
    model_config = ConfigDict(strict=True)
    iid: IssueNumber
    title: str = Field(min_length=1, max_length=300)
    description: str | None = Field(default=None, max_length=100000)


def _parse_page(result, source):
    rows = result["items"]
    if not isinstance(rows, list) or len(rows) > PAGE_SIZE:
        raise ValueError
    items = {}
    for row in rows:
        if str(row["project_id"]) != source.project_id or row["state"] != "opened":
            raise ValueError
        item = RemoteIssue.model_validate(row)
        if item.iid in items or not item.title.strip() or "\x00" in item.title or "\x00" in (item.description or ""):
            raise ValueError
        items[item.iid] = item
    next_page = result.get("next_page")
    if next_page is not None and (type(next_page) is not int or not source.page < next_page <= 1000000):
        raise ValueError
    return items, next_page


async def _member(db, workspace_id, user_id, *, lock=False):
    member = await require_membership(db, workspace_id, user_id, for_update=lock)
    if member.role == "guest":
        raise HTTPException(403, "게스트는 이슈를 가져올 수 없습니다.")
    return member


async def _review(db: AsyncSession, workspace_id: UUID, user_id: UUID, source: Source):
    await _member(db, workspace_id, user_id)
    repo = await scm_creds.get_repo(db, user_id, source.project_id)
    credential = await scm_creds.get_credential(db, user_id)
    if not repo or not credential:
        raise HTTPException(404, "내 저장소와 Git 연결 상태를 확인해 주세요.")
    kind, url = await scm_creds.scm_config(db)
    connection, repo_id = repo.connection, repo.id
    credential_id, version = credential.id, credential.updated_at
    try:
        provider, pat = await scm_creds.provider_and_pat(db, user_id)
        # Release the DB connection before making the external request.
        await db.commit()
        result = await provider.list_issues(pat, scope="all", state="opened", project_id=source.project_id,
                                            page=source.page, per_page=PAGE_SIZE)
        items, next_page = _parse_page(result, source)
    except ScmError as exc:
        status = exc.status if exc.status in (403, 404, 429) else 502
        raise HTTPException(status, "Git 저장소 접근 권한과 연결 상태를 확인해 주세요.") from None
    except (ValueError, TypeError, KeyError, AttributeError):
        raise HTTPException(502, "Git 이슈 목록의 형식이나 크기를 확인해 주세요.") from None

    # Serialize concurrent confirms per membership, not across the whole workspace.
    member = await _member(db, workspace_id, user_id, lock=True)
    config = await db.scalar(select(AppSettings.id).where(
        AppSettings.id == 1, AppSettings.scm_type == kind, AppSettings.scm_base_url == url,
    ).with_for_update(read=True))
    active = await db.scalar(select(ScmCredential.id).where(
        ScmCredential.id == credential_id, ScmCredential.updated_at == version,
    ).with_for_update(read=True))
    registered = await db.scalar(select(ScmRepo.id).where(ScmRepo.id == repo_id).with_for_update(read=True))
    if not (config and active and registered):
        raise HTTPException(409, STALE)

    # Bind the exact preview to its source and destination. Imported flags are
    # deliberately excluded so retries can skip previously committed copies.
    payload = json.dumps([str(workspace_id), str(member.id), connection, str(repo_id),
                          str(credential_id), version.isoformat(), source.project_id, source.page,
                          [item.model_dump() for item in items.values()]], separators=(",", ":"))
    snapshot = hmac.digest(get_settings().app_secret.encode(), b"workspace-issue-import:" + payload.encode(),
                           "sha256").hex()
    key = dict(workspace_id=workspace_id, membership_id=member.id, connection=connection,
               project_id=source.project_id)
    imported = set(await db.scalars(select(WorkspaceIssueImport.iid).filter_by(**key).where(
        WorkspaceIssueImport.iid.in_(items.keys()))))
    return member, key, dict(provider=kind, snapshot=snapshot, next_page=next_page, items=[
        dict(**item.model_dump(), imported=item.iid in imported) for item in items.values()
    ])


@router.post("/preview")
async def preview(workspace_id: UUID, body: Source, user: User = Depends(get_current_user),
                  db: AsyncSession = Depends(get_db)):
    _, _, review = await _review(db, workspace_id, user.id, body)
    return review


@router.post("/confirm")
async def confirm(workspace_id: UUID, body: Selection, user: User = Depends(get_current_user),
                  db: AsyncSession = Depends(get_db)):
    member, key, review = await _review(db, workspace_id, user.id, body)
    items = {item["iid"]: item for item in review["items"]}
    if not hmac.compare_digest(review["snapshot"], body.snapshot) or not set(body.iids).issubset(items):
        raise HTTPException(409, STALE)
    created = 0
    for iid in body.iids:
        row = items[iid]
        if row["imported"]:
            continue
        item = await new_item(db, member, "issue", WorkScope())
        db.add(Issue(work_item_id=item.id, user_id=member.user_id,
                     title=row["title"], description=row["description"]))
        db.add(WorkspaceIssueImport(**key, iid=iid, work_item_id=item.id))
        created += 1
    await db.commit()
    return {"created": created, "skipped": len(body.iids) - created}
