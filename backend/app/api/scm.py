"""형상관리(SCM) 연동 API.

- 설정(플랫폼/주소): GET=require_admin, PUT=require_root (root가 등록).
- 사용자별 PAT 등록/확인/삭제 + 읽기(프로젝트/이슈) : 본인.
GitHub.com은 조회와 로컬 저장소 관리만 지원한다.
"""

import asyncio
import secrets
import uuid
from urllib.parse import urlsplit

from fastapi import APIRouter, Depends, HTTPException, Query, Request
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.deps import get_current_user, require_admin, require_root
from app.core.integrations import require_scm_enabled
from app.core.ratelimit import client_ip
from app.db import get_db
from app.models.user import User
from app.schemas.scm import ScmCredentialIn, ScmCredentialOut, ScmSettingsOut, ScmSettingsUpdate
from app.services import audit, notifications as notif_svc, scm_creds, scm_links
from app.services import reports as reports_svc
from app.services.scm import SUPPORTED, ScmError, capabilities, get_provider

admin_router = APIRouter(
    prefix="/api/admin/scm", tags=["scm-admin"],
    dependencies=[Depends(require_admin), Depends(require_scm_enabled)],
)
router = APIRouter(prefix="/api/me/scm", tags=["scm"], dependencies=[Depends(require_scm_enabled)])
# 공개 라우터(GitLab 이 호출): JWT 인증 없음. X-Gitlab-Token 헤더로 검증한다.
webhook_router = APIRouter(prefix="/api/scm", tags=["scm-webhook"], dependencies=[Depends(require_scm_enabled)])


def _err(e: ScmError) -> HTTPException:
    status = e.status if 400 <= e.status < 600 else 502
    return HTTPException(status_code=status, detail=e.message)


# ---------------- 관리자 설정 (플랫폼/주소) ----------------
@admin_router.get("/settings", response_model=ScmSettingsOut)
async def get_scm_settings(db: AsyncSession = Depends(get_db)) -> ScmSettingsOut:
    row = await reports_svc.get_settings_row(db)
    await db.commit()
    return ScmSettingsOut(scm_type=row.scm_type, scm_base_url=row.scm_base_url, supported=list(SUPPORTED))


@admin_router.put("/settings", response_model=ScmSettingsOut, dependencies=[Depends(require_root)])
async def put_scm_settings(
    body: ScmSettingsUpdate,
    request: Request,
    actor: User = Depends(require_root),
    db: AsyncSession = Depends(get_db),
) -> ScmSettingsOut:
    scm_type = (body.scm_type or "").strip().lower() or None
    base_url = (body.scm_base_url or "").strip().rstrip("/") or None
    if scm_type and scm_type not in SUPPORTED:
        raise HTTPException(status_code=400, detail=f"지원하지 않는 형상관리 종류입니다. 가능: {', '.join(SUPPORTED)}")
    if not scm_type:
        base_url = None
    elif scm_type == "github":
        if base_url and base_url != "https://github.com":
            raise HTTPException(400, "GitHub.com 주소만 지원합니다.")
        base_url = "https://github.com"
    else:
        try:
            url = urlsplit(base_url or "")
            if (not base_url or len(base_url) > 300 or url.scheme not in ("http", "https") or not url.hostname
                    or url.username is not None or url.port == 0 or url.query or url.fragment
                    or any(c.isspace() or c == chr(92) for c in base_url)):
                raise ValueError
        except ValueError:
            raise HTTPException(400, "인증 정보나 쿼리가 없는 GitLab 서버 주소를 입력하세요.") from None
    row = await reports_svc.get_settings_row(db)
    if scm_type == "gitlab" and row.scm_webhook_source != base_url:
        row.scm_webhook_secret = row.scm_webhook_url = row.scm_webhook_source = None
    row.scm_type = scm_type
    row.scm_base_url = base_url
    await audit.log(db, "scm.settings.update", actor=actor, detail=f"{scm_type} {base_url}", ip=client_ip(request))
    await db.commit()
    return ScmSettingsOut(scm_type=row.scm_type, scm_base_url=row.scm_base_url, supported=list(SUPPORTED))


# ---------------- 웹훅 (직접 할당/멘션도 알림) ----------------
@admin_router.get("/webhook")
async def get_webhook(db: AsyncSession = Depends(get_db)) -> dict:
    """웹훅 시크릿/URL 조회(관리자). 시크릿은 GitLab 웹훅 등록에 입력해야 하므로 노출한다."""
    row = await reports_svc.get_settings_row(db)
    if row.scm_type == "github":
        raise HTTPException(400, "GitHub 웹훅은 지원하지 않습니다.")
    await db.commit()
    if not row.scm_type or row.scm_webhook_source != row.scm_base_url:
        return {"configured": False, "secret": None, "url": None}
    return {
        "configured": bool(row.scm_webhook_secret),
        "secret": row.scm_webhook_secret,
        "url": row.scm_webhook_url,
    }


@admin_router.post("/webhook", dependencies=[Depends(require_root)])
async def set_webhook(
    body: dict, request: Request, actor: User = Depends(require_root), db: AsyncSession = Depends(get_db)
) -> dict:
    """웹훅 시크릿 생성(없거나 regenerate=true 시 새로 발급) + 수신 URL 설정(root)."""
    row = await reports_svc.get_settings_row(db)
    if row.scm_type != "gitlab" or not row.scm_base_url:
        raise HTTPException(400, "GitLab을 먼저 설정하세요.")
    row.scm_webhook_source = row.scm_base_url
    if body.get("regenerate") or not row.scm_webhook_secret:
        row.scm_webhook_secret = secrets.token_urlsafe(24)
    if "url" in body:
        row.scm_webhook_url = (body.get("url") or "").strip() or None
    await audit.log(db, "scm.webhook.config", actor=actor, ip=client_ip(request))
    await db.commit()
    return {"configured": True, "secret": row.scm_webhook_secret, "url": row.scm_webhook_url}


@webhook_router.post("/webhook")
async def receive_webhook(request: Request, db: AsyncSession = Depends(get_db)) -> dict:
    """GitLab 웹훅 수신(공개). X-Gitlab-Token 으로 검증 후 담당자/멘션 알림을 생성한다."""
    row = await reports_svc.get_settings_row(db)
    secret = row.scm_webhook_secret
    token = request.headers.get("x-gitlab-token")
    if (row.scm_type != "gitlab" or not row.scm_base_url or row.scm_webhook_source != row.scm_base_url
            or not secret or not token or not secrets.compare_digest(token.encode(), secret.encode())):
        raise HTTPException(status_code=401, detail="invalid webhook token")
    try:
        payload = await request.json()
    except Exception:
        raise HTTPException(status_code=400, detail="invalid json")
    n = await notif_svc.handle_webhook(db, payload)
    await db.commit()
    return {"ok": True, "notified": n}


# ---------------- 사용자 PAT ----------------
@router.get("/credential", response_model=ScmCredentialOut)
async def get_credential(
    verify: bool = Query(True),
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> ScmCredentialOut:
    scm_type, base_url = await scm_creds.scm_config(db)
    cred = await scm_creds.get_credential(db, user.id)
    username = cred.username if cred else None
    valid = True
    error = None
    # 저장된 PAT가 지금도 유효한지 실시간 검증(만료/철회 즉시 감지)
    if cred is not None and scm_type and base_url and verify:
        try:
            provider = get_provider(scm_type, base_url)
            me = await provider.whoami(await scm_creds.get_pat(db, user.id))
            username = me.get("username") or username
        except ScmError as e:
            valid = False
            error = e.message
    return ScmCredentialOut(
        capabilities=capabilities(scm_type),
        connected=cred is not None,
        valid=valid,
        error=error,
        username=username,
        scm_type=scm_type,
        base_url=base_url,
        configured=bool(scm_type and base_url),
    )


@router.post("/credential", response_model=ScmCredentialOut)
async def save_credential(
    body: ScmCredentialIn,
    request: Request,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> ScmCredentialOut:
    scm_type, base_url = await scm_creds.scm_config(db)
    if not (scm_type and base_url):
        raise HTTPException(status_code=400, detail="형상관리가 아직 설정되지 않았습니다(관리자 설정 필요).")
    if (body.scm_type, body.base_url) != (scm_type, base_url):
        raise HTTPException(409, "Git 설정이 변경됐습니다. 새로고침 후 다시 연결하세요.")
    pat = body.pat.strip()
    if not pat:
        raise HTTPException(status_code=400, detail="PAT를 입력하세요.")
    try:
        provider = get_provider(scm_type, base_url)
        me = await provider.whoami(pat)  # PAT 검증
    except ScmError as e:
        raise _err(e)
    prev = await scm_creds.get_credential(db, user.id)
    prev_username = prev.username if prev else None
    new_username = me.get("username")
    identity_changed = bool(prev_username and new_username and prev_username != new_username)
    await scm_creds.save_credential(db, user.id, pat, new_username)
    await audit.log(db, "scm.credential.save", actor=user, ip=client_ip(request))
    await db.commit()
    return ScmCredentialOut(
        capabilities=capabilities(scm_type),
        connected=True,
        valid=True,
        username=new_username,
        scm_type=scm_type,
        base_url=base_url,
        configured=True,
        identity_changed=identity_changed,
    )


@router.delete("/credential", status_code=204)
async def delete_credential(
    request: Request, user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)
):
    await scm_creds.delete_credential(db, user.id)
    await audit.log(db, "scm.credential.delete", actor=user, ip=client_ip(request))
    await db.commit()
    return None


# ---------------- 내 레포(등록) ----------------
@router.get("/repos")
async def list_repos(
    verify: bool = Query(False),
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> dict:
    repos = await scm_creds.list_repos(db, user.id)
    items = [scm_creds._repo_out(r) for r in repos]
    # verify=true: 각 레포 접근 가능 여부 + 열린 이슈 수를 동시 확인(배지 표시용)
    if verify and items:
        try:
            provider, pat = await scm_creds.provider_and_pat(db, user.id)
        except ScmError:
            provider = None
        if provider is not None:
            async def _chk(pid: str) -> tuple[bool, int | None]:
                try:
                    proj = await provider.get_project(pat, pid)
                    return True, proj.get("open_issues_count")
                except ScmError:
                    return False, None

            results = await asyncio.gather(*[_chk(it["project_id"]) for it in items])
            for it, (ok, issue_cnt) in zip(items, results):
                it["accessible"] = ok
                it["open_issues_count"] = issue_cnt
    return {"items": items}


@router.post("/repos")
async def add_repo(
    body: dict,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> dict:
    project_id = str(body.get("project_id") or "").strip()
    if not project_id:
        raise HTTPException(status_code=400, detail="project_id가 필요합니다.")
    try:
        provider, pat = await scm_creds.provider_and_pat(db, user.id)
        proj = await provider.get_project(pat, project_id)  # 권한·존재 검증 + 상세
    except ScmError as e:
        raise _err(e)
    repo = await scm_creds.add_repo(
        db, user.id, str(proj["id"]), proj.get("path"), proj.get("name"), proj.get("web_url")
    )
    await db.commit()
    return scm_creds._repo_out(repo)


@router.patch("/repos/{project_id}")
async def update_repo(
    project_id: str,
    body: dict,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> dict:
    """등록 레포 속성 변경(현재 favorite 토글)."""
    if "favorite" in body:
        ok = await scm_creds.set_favorite(db, user.id, project_id, bool(body["favorite"]))
        if not ok:
            raise HTTPException(status_code=404, detail="등록된 레포가 아닙니다.")
    await db.commit()
    return {"ok": True}


@router.delete("/repos/{project_id}", status_code=204)
async def remove_repo(
    project_id: str, user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)
):
    await scm_creds.remove_repo(db, user.id, project_id)
    await db.commit()
    return None


# ---------------- 레포 웹훅 (직접 할당/멘션 알림 자동 등록) ----------------
@router.post("/repos/{project_id}/webhook")
async def enable_repo_webhook(
    project_id: str, user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)
) -> dict:
    """레포에 GitLab 웹훅을 자동 등록(알림 켜기). PAT 스코프 api + 레포 maintainer 권한 필요.
    이미 같은 URL 훅이 있으면 재사용(중복 생성 방지)."""
    row = await reports_svc.get_settings_row(db)
    if row.scm_type != "gitlab" or row.scm_webhook_source != row.scm_base_url:
        raise HTTPException(400, "현재 연결에서는 웹훅을 사용할 수 없습니다.")
    if not (row.scm_webhook_secret and row.scm_webhook_url):
        raise HTTPException(status_code=400, detail="관리자가 웹훅 시크릿/URL을 먼저 설정해야 합니다(설정 화면).")
    repo = await scm_creds.get_repo(db, user.id, project_id)
    if repo is None:
        raise HTTPException(status_code=404, detail="등록된 내 레포가 아닙니다.")
    try:
        provider, pat = await scm_creds.provider_and_pat(db, user.id)
        hooks = await provider.list_hooks(pat, project_id)
        existing = next((h for h in hooks if h.get("url") == row.scm_webhook_url), None)
        if existing:
            hook_id = existing["id"]
        else:
            created = await provider.create_hook(pat, project_id, row.scm_webhook_url, row.scm_webhook_secret)
            hook_id = created["id"]
    except ScmError as e:
        if e.status == 403:
            raise HTTPException(
                status_code=403,
                detail="웹훅 등록 권한이 없습니다. 이 레포의 maintainer/owner 여야 하고 PAT 스코프는 api 여야 합니다. (또는 GitLab에서 수동 등록)",
            )
        raise _err(e)
    repo.webhook_id = hook_id
    await db.commit()
    return {"webhook_on": True, "webhook_id": hook_id}


@router.delete("/repos/{project_id}/webhook")
async def disable_repo_webhook(
    project_id: str, user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)
) -> dict:
    """레포 웹훅 제거(알림 끄기). GitLab에서 이미 없거나 권한 문제여도 로컬 상태는 끈다."""
    repo = await scm_creds.get_repo(db, user.id, project_id)
    if repo is None:
        raise HTTPException(status_code=404, detail="등록된 내 레포가 아닙니다.")
    if (await scm_creds.scm_config(db))[0] != "gitlab":
        raise HTTPException(400, "현재 연결에서는 웹훅을 사용할 수 없습니다.")
    if repo.webhook_id:
        try:
            provider, pat = await scm_creds.provider_and_pat(db, user.id)
            await provider.delete_hook(pat, project_id, repo.webhook_id)
        except ScmError:
            pass
    repo.webhook_id = None
    await db.commit()
    return {"webhook_on": False}


# ---------------- 업무/이슈/목표 ↔ Git 이슈·마일스톤 연결 ----------------
@router.get("/item-links")
async def list_item_links(
    kind: str = Query(...),
    item_id: uuid.UUID = Query(...),
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> dict:
    return {"items": await scm_links.git_links_for_item(db, user.id, kind, item_id)}


@router.post("/item-links")
async def add_item_link(
    body: dict, user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)
) -> dict:
    kind = (body.get("kind") or "").strip()
    project_id = str(body.get("project_id") or "").strip()
    target_type = (body.get("target_type") or "").strip()
    try:
        item_id = uuid.UUID(str(body.get("item_id")))
        target_iid = int(body.get("target_iid"))
    except (ValueError, TypeError):
        raise HTTPException(status_code=400, detail="item_id/target_iid 형식이 잘못되었습니다.")
    # 대상 존재 검증 + 제목/링크 캐시
    title = web_url = None
    try:
        provider, pat = await scm_creds.provider_and_pat(db, user.id)
        if target_type == "issue":
            d = await provider.get_issue(pat, project_id, target_iid)
            title, web_url = d.get("title"), d.get("web_url")
        elif target_type == "milestone":
            ms = (await provider.list_milestones(pat, project_id)).get("items", [])
            m = next((x for x in ms if x.get("id") == target_iid), None)
            if m is None:
                raise HTTPException(status_code=404, detail="마일스톤을 찾을 수 없습니다.")
            title, web_url = m.get("title"), m.get("web_url")
    except ScmError as e:
        raise _err(e)
    try:
        out = await scm_links.add_git_link(
            db, user.id, kind, item_id, project_id, target_type, target_iid, title, web_url
        )
        await db.commit()
        return out
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))


@router.delete("/item-links/{link_id}", status_code=204)
async def remove_item_link(
    link_id: uuid.UUID, user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)
):
    ok = await scm_links.remove_git_link(db, user.id, link_id)
    if not ok:
        raise HTTPException(status_code=404, detail="연결을 찾을 수 없습니다.")
    await db.commit()
    return None


# ---------------- 업무/이슈/목표 ↔ 등록 레포 연결 ----------------
@router.get("/links")
async def list_repo_links(
    kind: str = Query(...),
    item_id: uuid.UUID = Query(...),
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> dict:
    return {"items": await scm_links.repos_for_item(db, user.id, kind, item_id)}


@router.post("/links")
async def add_repo_link(
    body: dict,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> dict:
    kind = str(body.get("kind") or "")
    item_id = body.get("item_id")
    project_id = str(body.get("project_id") or "")
    try:
        item_uuid = uuid.UUID(str(item_id))
    except (ValueError, TypeError):
        raise HTTPException(status_code=400, detail="item_id가 올바르지 않습니다.")
    try:
        out = await scm_links.add_link(db, user.id, kind, item_uuid, project_id)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    await db.commit()
    return out


@router.delete("/links/{link_id}", status_code=204)
async def remove_repo_link(
    link_id: uuid.UUID, user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)
):
    if not await scm_links.remove_link(db, user.id, link_id):
        raise HTTPException(404, "연결을 찾을 수 없습니다.")
    await db.commit()
    return None


# ---------------- 읽기 (프로젝트/이슈) ----------------
@router.get("/projects")
async def list_projects(
    search: str | None = Query(None),
    page: int = Query(1, ge=1),
    per_page: int = Query(20, ge=1, le=100),
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> dict:
    try:
        provider, pat = await scm_creds.provider_and_pat(db, user.id)
        return await provider.list_projects(pat, search=search, page=page, per_page=per_page)
    except ScmError as e:
        raise _err(e)


@router.get("/issues")
async def list_issues(
    scope: str = Query("assigned_to_me"),
    state: str = Query("opened"),
    project_id: str | None = Query(None),
    search: str | None = Query(None),
    page: int = Query(1, ge=1),
    per_page: int = Query(20, ge=1, le=100),
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> dict:
    try:
        provider, pat = await scm_creds.provider_and_pat(db, user.id)
        return await provider.list_issues(
            pat, scope=scope, state=state, project_id=project_id, search=search, page=page, per_page=per_page
        )
    except ScmError as e:
        raise _err(e)


@router.get("/issues/{project_id}/{issue_iid}")
async def get_issue(
    project_id: str,
    issue_iid: int,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> dict:
    try:
        provider, pat = await scm_creds.provider_and_pat(db, user.id)
        return await provider.get_issue(pat, project_id, issue_iid)
    except ScmError as e:
        raise _err(e)


# ---------------- 멤버 (담당자 지정용) ----------------
@router.get("/members")
async def list_members(
    project_id: str = Query(...),
    q: str | None = Query(None),
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> dict:
    try:
        provider, pat = await scm_creds.provider_and_pat(db, user.id)
        return {"items": await provider.list_members(pat, project_id, q)}
    except ScmError as e:
        raise _err(e)


# ---------------- 이슈 쓰기 (Phase B, PAT 스코프 api 필요) ----------------
def _ids(body: dict):
    v = body.get("assignee_ids")
    return [int(x) for x in v] if isinstance(v, list) else None


def _mid(body: dict):
    v = body.get("milestone_id")
    return int(v) if v is not None and v != "" else None


@router.post("/issues")
async def create_issue(
    body: dict, user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)
) -> dict:
    project_id = str(body.get("project_id") or "")
    title = (body.get("title") or "").strip()
    if not project_id or not title:
        raise HTTPException(status_code=400, detail="project_id와 title이 필요합니다.")
    try:
        provider, pat = await scm_creds.provider_and_pat(db, user.id)
        issue = await provider.create_issue(
            pat, project_id, title, body.get("description"), body.get("labels"), _ids(body),
            milestone_id=_mid(body), due_date=body.get("due_date") or None,
        )
    except ScmError as e:
        raise _err(e)
    await notif_svc.notify_issue_assignees(db, user.id, issue, prior_usernames=set())
    await db.commit()
    return issue


@router.put("/issues/{project_id}/{issue_iid}")
async def update_issue(
    project_id: str,
    issue_iid: int,
    body: dict,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> dict:
    assignee_ids = _ids(body)
    try:
        provider, pat = await scm_creds.provider_and_pat(db, user.id)
        prior: set[str] = set()
        if assignee_ids is not None:
            try:
                prior = set((await provider.get_issue(pat, project_id, issue_iid)).get("assignees") or [])
            except ScmError:
                prior = set()
        issue = await provider.update_issue(
            pat, project_id, issue_iid,
            title=body.get("title"), description=body.get("description"), labels=body.get("labels"),
            assignee_ids=assignee_ids, milestone_id=_mid(body), due_date=body.get("due_date"),
        )
    except ScmError as e:
        raise _err(e)
    if assignee_ids is not None:
        await notif_svc.notify_issue_assignees(db, user.id, issue, prior_usernames=prior)
    await db.commit()
    return issue


@router.post("/issues/{project_id}/{issue_iid}/state")
async def set_issue_state(
    project_id: str,
    issue_iid: int,
    body: dict,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> dict:
    action = body.get("action")
    if action not in ("close", "reopen"):
        raise HTTPException(status_code=400, detail="action은 close 또는 reopen 이어야 합니다.")
    try:
        provider, pat = await scm_creds.provider_and_pat(db, user.id)
        return await provider.update_issue(pat, project_id, issue_iid, state_event=action)
    except ScmError as e:
        raise _err(e)


@router.get("/issues/{project_id}/{issue_iid}/notes")
async def list_issue_notes(
    project_id: str,
    issue_iid: int,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> dict:
    try:
        provider, pat = await scm_creds.provider_and_pat(db, user.id)
        return {"items": await provider.list_notes(pat, project_id, issue_iid)}
    except ScmError as e:
        raise _err(e)


@router.post("/issues/{project_id}/{issue_iid}/notes")
async def add_issue_note(
    project_id: str,
    issue_iid: int,
    body: dict,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> dict:
    text = (body.get("body") or "").strip()
    if not text:
        raise HTTPException(status_code=400, detail="댓글 내용을 입력하세요.")
    try:
        provider, pat = await scm_creds.provider_and_pat(db, user.id)
        return await provider.comment_issue(pat, project_id, issue_iid, text)
    except ScmError as e:
        raise _err(e)


# ---------------- 마일스톤 (Phase C) ----------------
@router.get("/milestones")
async def list_milestones(
    project_id: str = Query(...),
    state: str | None = Query(None),
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> dict:
    try:
        provider, pat = await scm_creds.provider_and_pat(db, user.id)
        return await provider.list_milestones(pat, project_id, state)
    except ScmError as e:
        raise _err(e)


@router.post("/milestones")
async def upsert_milestone(
    body: dict, user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)
) -> dict:
    project_id = str(body.get("project_id") or "")
    if not project_id:
        raise HTTPException(status_code=400, detail="project_id가 필요합니다.")
    try:
        provider, pat = await scm_creds.provider_and_pat(db, user.id)
        return await provider.upsert_milestone(
            pat, project_id,
            title=body.get("title"), description=body.get("description"),
            due_date=body.get("due_date"), start_date=body.get("start_date"),
            milestone_id=body.get("milestone_id"), state_event=body.get("state_event"),
        )
    except ScmError as e:
        raise _err(e)


# ---------------- 위키 (Phase C) ----------------
@router.get("/wikis")
async def wikis(
    project_id: str = Query(...),
    slug: str | None = Query(None),
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> dict:
    """slug 지정 시 해당 페이지(본문 포함), 없으면 목록."""
    try:
        provider, pat = await scm_creds.provider_and_pat(db, user.id)
        if slug:
            return await provider.get_wiki(pat, project_id, slug)
        return {"items": await provider.list_wiki(pat, project_id)}
    except ScmError as e:
        raise _err(e)


@router.post("/wikis")
async def upsert_wiki(
    body: dict, user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)
) -> dict:
    """slug 있으면 수정, 없으면 생성."""
    project_id = str(body.get("project_id") or "")
    title = (body.get("title") or "").strip()
    content = body.get("content") or ""
    if not project_id or not title:
        raise HTTPException(status_code=400, detail="project_id와 title이 필요합니다.")
    try:
        provider, pat = await scm_creds.provider_and_pat(db, user.id)
        return await provider.upsert_wiki(pat, project_id, title, content, slug=body.get("slug"))
    except ScmError as e:
        raise _err(e)
