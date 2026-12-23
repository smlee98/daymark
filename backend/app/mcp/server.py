"""원격 MCP 서버. Streamable HTTP, Bearer 인증.

- 인증: 기존 계정 토큰과 단일 공간 전용 토큰을 도구별로 구분
- 사용자 도구는 모두 순수 CRUD (서버 LLM 미사용, D14)
- read-before-write 원칙(D11): 기록 전 list_* 로 기존 항목 확인하도록 각 도구 설명에 명시
"""

import datetime as dt
import re
import uuid
from urllib.parse import urlsplit

from mcp.server.fastmcp import Context, FastMCP
from mcp.server.transport_security import TransportSecuritySettings
from sqlalchemy import func, select

from app.api import space_records, space_tasks
from app.config import Settings, get_settings
from app.core.timezone import kst_today, now_utc
from app.db import SessionLocal
from app.mcp import guide
from app.models.user import STATUS_ACTIVE, User
from app.models.work import SOURCE_CLAUDE, Goal, Issue, WorkSummary
from app.services import cleanup as cleanup_svc
from app.services import identity
from app.services import links as links_svc
from app.services import notifications as notif_svc
from app.services import reports as reports_svc
from app.services import scm_creds, scm_links
from app.services import shares as shares_svc
from app.services import workspace_tokens
from app.services.scm import ScmError

# 안내문은 MCP 서버가 메모리로 보유(파일 영속). 시작 시 파일/기본값을 적재한다.
guide.load()

def _origin_parts(url: str | None) -> tuple[str, list[str]] | None:
    if not url:
        return None
    try:
        parts = urlsplit(url)
        if (parts.scheme not in ("http", "https") or not parts.hostname
                or not re.fullmatch(r"[A-Za-z0-9.\[\]:-]+", parts.netloc)):
            return None
        port = parts.port
    except ValueError:
        return None
    if port == 0:
        return None
    hostname = f"[{parts.hostname}]" if ":" in parts.hostname else parts.hostname
    default_port = 443 if parts.scheme == "https" else 80
    # Browsers omit default ports from origins, but some HTTP clients send them in Host.
    authorities = [f"{hostname}:{port or default_port}"]
    if port in (None, default_port):
        authorities.append(hostname)
    return parts.scheme, authorities


def _transport_security(settings: Settings) -> TransportSecuritySettings:
    # Keep local tooling on arbitrary loopback ports, not arbitrary network hosts.
    hosts = [value for host in ("localhost", "127.0.0.1", "[::1]") for value in (host, f"{host}:*")]
    origins = [f"http://{host}" for host in hosts]
    api = _origin_parts(settings.public_api_url)
    ui = _origin_parts(settings.public_base_url)
    if api:
        hosts.extend(api[1])
    for endpoint in (api, ui):
        if endpoint:
            scheme, authorities = endpoint
            origins.extend(f"{scheme}://{authority}" for authority in authorities)
    return TransportSecuritySettings(
        enable_dns_rebinding_protection=True,
        allowed_hosts=list(dict.fromkeys(hosts)),
        allowed_origins=list(dict.fromkeys(origins)),
    )


def _make_mcp(name: str, instructions: str) -> FastMCP:
    return FastMCP(
        name,
        stateless_http=True,
        instructions=instructions,
        transport_security=_transport_security(get_settings()),
    )


# 스코프별 MCP 서버 + 스코프별 안내문: mcp=둘 다(합본)/work=업무/git=형상관리.
# 업무 도구는 @mcp.tool() 로, Git 도구는 연동이 허용된 설치에서만 파일 끝에서 등록한다.
def _work_instructions(*, combined=False) -> str:
    legacy = guide.combined() if combined and get_settings().scm_enabled else guide.current("work")
    return ("공간 MCP 토큰은 workspace_whoami로 공간과 권한을 확인한 뒤 workspace_ 도구만 사용하세요. "
            "작성은 나만 보기로 새 기록·할 일을 추가하는 기능입니다. 다음 안내는 기존 계정 토큰용입니다.\n\n"
            + legacy)


mcp = _make_mcp("work-manager", _work_instructions(combined=True))
mcp_work = _make_mcp("work-manager-work", _work_instructions())
mcp_git = _make_mcp("work-manager-git", guide.current("git"))


def refresh_instructions() -> None:
    """관리자가 안내문을 수정하면 호출 — 실행 중인 MCP 서버 3개의 instructions를 스코프별로 즉시 교체한다.
    다음에 연결(initialize)하는 Claude Code 세션부터 새 안내문을 받는다(재시작 불필요)."""
    for m, text in ((mcp, _work_instructions(combined=True)), (mcp_work, _work_instructions()),
                    (mcp_git, guide.current("git"))):
        try:
            m._mcp_server.instructions = text
        except AttributeError:
            pass


# ---------------- 인증 ----------------
async def _auth(ctx: Context, db) -> User:
    if not get_settings().mcp_enabled:
        raise ValueError("이 설치에서 MCP가 비활성화되어 있습니다.")
    # 사용중지 토글은 DB(app_settings.mcp_enabled)에 둔다 — 멀티워커에서 모든 워커가 동일하게 본다.
    settings_row = await reports_svc.get_settings_row(db)
    if not settings_row.mcp_enabled:
        raise ValueError("MCP 서버가 관리자에 의해 일시 중지되었습니다. 잠시 후 다시 시도하세요.")
    req = ctx.request_context.request
    # Unscoped account tokens must not silently fall back to legacy data when
    # a caller expects a particular workspace.
    if req is not None and ("x-workspace-id" in req.headers or "workspace_id" in getattr(req, "query_params", {})):
        raise ValueError("기존 MCP 토큰으로 공간을 지정할 수 없습니다.")
    auth = req.headers.get("authorization") if req is not None else None
    if not auth or not auth.lower().startswith("bearer "):
        raise ValueError("인증 토큰이 필요합니다 (Authorization: Bearer <8자리 토큰>)")
    token = auth.split(" ", 1)[1].strip()
    if token.startswith(workspace_tokens.PREFIX):
        raise ValueError("공간 토큰은 workspace_ 도구에서만 사용할 수 있습니다.")
    user = await identity.get_by_token(db, token)
    if user is None or user.status != STATUS_ACTIVE or not user.mcp_opted_in:
        raise ValueError("유효하지 않은 토큰입니다")
    user.last_active_at = now_utc()
    await db.commit()
    return user


async def _auth_scm(ctx: Context, db) -> User:
    if not get_settings().scm_enabled:
        raise ValueError("형상관리 연동이 비활성화되어 있습니다.")
    return await _auth(ctx, db)


def _parse_date(s: str | None) -> dt.date | None:
    return dt.date.fromisoformat(s) if s else None


# ---------------- serializers ----------------
def _summary(s: WorkSummary) -> dict:
    return {
        "id": str(s.id),
        "work_date": s.work_date.isoformat(),
        "title": s.title,
        "summary": s.summary,
        "source": s.source,
    }


def _issue(i: Issue) -> dict:
    return {
        "id": str(i.id),
        "title": i.title,
        "status": i.status,
        "priority": i.priority,
        "description": i.description,
        "resolution": i.resolution,
    }


def _goal(g: Goal) -> dict:
    return {
        "id": str(g.id),
        "title": g.title,
        "status": g.status,
        "target_date": g.target_date.isoformat() if g.target_date else None,
        "description": g.description,
    }


# ================= 사용자 도구 =================
@mcp.tool()
async def whoami(ctx: Context) -> dict:
    """현재 토큰의 사용자 정보(표시 이름·권한)를 확인한다."""
    async with SessionLocal() as db:
        user = await _auth(ctx, db)
        dn = await identity.display_name(db, user)
        return {"display_name": dn, "name": user.name, "role": user.role}


@mcp.tool()
async def list_summaries(ctx: Context, work_date: str | None = None, limit: int = 20) -> list[dict]:
    """업무 요약 목록을 조회한다. 새 요약을 기록하기 전에 먼저 호출해
    기존 항목/중복을 확인할 것(read-before-write).
    work_date: YYYY-MM-DD(선택, 해당 날짜만 필터). 미지정 시 최근 순 전체."""
    async with SessionLocal() as db:
        user = await _auth(ctx, db)
        stmt = select(WorkSummary).where(WorkSummary.user_id == user.id)
        d = _parse_date(work_date)
        if d:
            stmt = stmt.where(WorkSummary.work_date == d)
        stmt = stmt.order_by(WorkSummary.created_at.desc()).limit(min(limit, 100))
        rows = (await db.execute(stmt)).scalars().all()
        result = [_summary(s) for s in rows]
        # 공유받은(숨김 제외) 업무 — 읽기 전용
        for sd in await shares_svc.received(db, user.id, "summary"):
            if d and sd["work_date"] != work_date:
                continue
            result.append({
                "id": sd["id"], "work_date": sd["work_date"], "title": sd["title"],
                "summary": sd["summary"], "source": sd["source"],
                "shared": True, "shared_from": sd["owner_name"],
            })
        return result


@mcp.tool()
async def add_work_summary(
    ctx: Context,
    summary: str,
    title: str | None = None,
    raw_input: str | None = None,
    work_date: str | None = None,
) -> dict:
    """업무 요약 항목을 추가한다(하루 다건 허용, 업무마다 1회). 먼저 list_summaries 로 기존 항목을
    확인하고, 같은 내용이면 추가 대신 update_summary 로 갱신할 것.
    title: 업무명(선택이나 권장). '[솔루션명] 업무명' 형태.
    summary: 그 업무의 상세를 결과 중심 '보고형 문장'으로. 구어체 서술('~했다')이 아니라 명사형 종결
    ('~함/~완료/~수행/~개선/~확인'). 마크다운 금지(일반 텍스트), 전문용어·코드/오류번호 금지, 쉬운 우리말.
    work_date: YYYY-MM-DD(미지정 시 KST 오늘). raw_input: 정리 전 원문 보관용(선택)."""
    async with SessionLocal() as db:
        user = await _auth(ctx, db)
        obj = WorkSummary(
            user_id=user.id,
            work_date=_parse_date(work_date) or kst_today(),
            title=title,
            summary=summary,
            raw_input=raw_input,
            source=SOURCE_CLAUDE,
        )
        db.add(obj)
        await db.commit()
        await db.refresh(obj)
        return _summary(obj)


@mcp.tool()
async def update_summary(
    ctx: Context,
    summary_id: str,
    summary: str | None = None,
    title: str | None = None,
    work_date: str | None = None,
) -> dict:
    """기존 업무 요약 항목을 수정한다."""
    async with SessionLocal() as db:
        user = await _auth(ctx, db)
        obj = await _get(db, WorkSummary, summary_id, user.id)
        if summary is not None:
            obj.summary = summary
        if title is not None:
            obj.title = title
        if work_date is not None:
            obj.work_date = _parse_date(work_date)
        await db.commit()
        await db.refresh(obj)
        return _summary(obj)


@mcp.tool()
async def delete_summary(ctx: Context, summary_id: str) -> dict:
    """업무 요약 항목을 삭제한다."""
    async with SessionLocal() as db:
        user = await _auth(ctx, db)
        obj = await _get(db, WorkSummary, summary_id, user.id)
        await db.delete(obj)
        await cleanup_svc.purge_item(db, "summary", _uid(summary_id))
        await db.commit()
        return {"deleted": summary_id}


@mcp.tool()
async def list_issues(ctx: Context, status: str | None = None, limit: int = 50) -> list[dict]:
    """핵심 이슈 목록을 조회한다. 이슈 생성 전 먼저 호출해 중복을 확인할 것."""
    async with SessionLocal() as db:
        user = await _auth(ctx, db)
        stmt = select(Issue).where(Issue.user_id == user.id)
        if status:
            stmt = stmt.where(Issue.status == status)
        stmt = stmt.order_by(Issue.created_at.desc()).limit(min(limit, 100))
        rows = (await db.execute(stmt)).scalars().all()
        result = [_issue(i) for i in rows]
        for sd in await shares_svc.received(db, user.id, "issue"):
            if status and sd["status"] != status:
                continue
            result.append({
                "id": sd["id"], "title": sd["title"], "status": sd["status"], "priority": sd["priority"],
                "description": sd["description"], "resolution": sd["resolution"],
                "shared": True, "shared_from": sd["owner_name"],
            })
        return result


@mcp.tool()
async def create_issue(
    ctx: Context, title: str, description: str | None = None, priority: str = "medium"
) -> dict:
    """핵심 이슈를 생성한다. priority: low|medium|high|critical. 먼저 list_issues 로 중복 확인."""
    async with SessionLocal() as db:
        user = await _auth(ctx, db)
        obj = Issue(
            user_id=user.id, title=title, description=description, priority=priority, opened_at=now_utc()
        )
        db.add(obj)
        await db.commit()
        await db.refresh(obj)
        return _issue(obj)


@mcp.tool()
async def update_issue(
    ctx: Context,
    issue_id: str,
    title: str | None = None,
    description: str | None = None,
    status: str | None = None,
    priority: str | None = None,
) -> dict:
    """이슈를 수정한다. status: open|in_progress|resolved|closed."""
    async with SessionLocal() as db:
        user = await _auth(ctx, db)
        obj = await _get(db, Issue, issue_id, user.id)
        for field, val in (("title", title), ("description", description), ("status", status), ("priority", priority)):
            if val is not None:
                setattr(obj, field, val)
        if status == "resolved" and obj.resolved_at is None:
            obj.resolved_at = now_utc()
            obj.resolved_by = user.id
        await db.commit()
        await db.refresh(obj)
        return _issue(obj)


@mcp.tool()
async def resolve_issue(ctx: Context, issue_id: str, resolution: str) -> dict:
    """이슈를 해결 처리한다(status=resolved, 해결 내용 기록). 공유받은 이슈도 해결 가능(참여자에게 알림)."""
    async with SessionLocal() as db:
        user = await _auth(ctx, db)
        obj = await shares_svc.get_participant_item(db, "issue", _uid(issue_id), user.id)
        if obj is None:
            raise ValueError("해당 항목을 찾을 수 없습니다(소유자 또는 공유받은 사람만)")
        obj.status = "resolved"
        obj.resolution = resolution
        obj.resolved_at = now_utc()
        obj.resolved_by = user.id
        names = await shares_svc.display_names(db, {user.id})
        await shares_svc.notify_participants(
            db, "issue", obj.id, obj.user_id, user.id, "share_resolved",
            f"이슈 해결: {obj.title}",
            f"{names.get(user.id, '누군가')}님이 해결했습니다: {resolution[:120]}",
        )
        await db.commit()
        await db.refresh(obj)
        return _issue(obj)


@mcp.tool()
async def delete_issue(ctx: Context, issue_id: str) -> dict:
    """이슈를 삭제한다."""
    async with SessionLocal() as db:
        user = await _auth(ctx, db)
        obj = await _get(db, Issue, issue_id, user.id)
        await db.delete(obj)
        await cleanup_svc.purge_item(db, "issue", _uid(issue_id))
        await db.commit()
        return {"deleted": issue_id}


@mcp.tool()
async def list_goals(ctx: Context, status: str | None = None) -> list[dict]:
    """목표 목록을 조회한다. 목표 등록 전 먼저 호출해 중복을 확인할 것."""
    async with SessionLocal() as db:
        user = await _auth(ctx, db)
        stmt = select(Goal).where(Goal.user_id == user.id)
        if status:
            stmt = stmt.where(Goal.status == status)
        stmt = stmt.order_by(Goal.created_at.desc()).limit(100)
        rows = (await db.execute(stmt)).scalars().all()
        result = [_goal(g) for g in rows]
        for sd in await shares_svc.received(db, user.id, "goal"):
            if status and sd["status"] != status:
                continue
            result.append({
                "id": sd["id"], "title": sd["title"], "status": sd["status"],
                "target_date": sd["target_date"], "description": sd["description"],
                "shared": True, "shared_from": sd["owner_name"],
            })
        return result


@mcp.tool()
async def set_goal(
    ctx: Context, title: str, description: str | None = None, target_date: str | None = None
) -> dict:
    """목표를 등록한다. target_date: YYYY-MM-DD(선택)."""
    async with SessionLocal() as db:
        user = await _auth(ctx, db)
        obj = Goal(
            user_id=user.id, title=title, description=description, target_date=_parse_date(target_date)
        )
        db.add(obj)
        await db.commit()
        await db.refresh(obj)
        return _goal(obj)


@mcp.tool()
async def update_goal(
    ctx: Context,
    goal_id: str,
    title: str | None = None,
    description: str | None = None,
    target_date: str | None = None,
    status: str | None = None,
) -> dict:
    """목표를 수정한다. status: active|achieved|dropped."""
    async with SessionLocal() as db:
        user = await _auth(ctx, db)
        obj = await _get(db, Goal, goal_id, user.id)
        if title is not None:
            obj.title = title
        if description is not None:
            obj.description = description
        if target_date is not None:
            obj.target_date = _parse_date(target_date)
        if status is not None:
            obj.status = status
            if status == "achieved" and obj.achieved_at is None:
                obj.achieved_at = now_utc()
                obj.achieved_by = user.id
        await db.commit()
        await db.refresh(obj)
        return _goal(obj)


@mcp.tool()
async def complete_goal(ctx: Context, goal_id: str, resolution: str | None = None) -> dict:
    """목표를 달성 처리한다(status=achieved). resolution=어떻게 달성했는지(선택).
    공유받은 목표도 달성 처리 가능(참여자에게 알림)."""
    async with SessionLocal() as db:
        user = await _auth(ctx, db)
        obj = await shares_svc.get_participant_item(db, "goal", _uid(goal_id), user.id)
        if obj is None:
            raise ValueError("해당 항목을 찾을 수 없습니다(소유자 또는 공유받은 사람만)")
        obj.status = "achieved"
        obj.achieved_at = now_utc()
        obj.achieved_by = user.id
        if resolution and resolution.strip():
            obj.resolution = resolution.strip()
        names = await shares_svc.display_names(db, {user.id})
        await shares_svc.notify_participants(
            db, "goal", obj.id, obj.user_id, user.id, "share_achieved",
            f"목표 달성: {obj.title}",
            f"{names.get(user.id, '누군가')}님이 달성 처리했습니다." + (f" — {resolution.strip()[:120]}" if resolution and resolution.strip() else ""),
        )
        await db.commit()
        await db.refresh(obj)
        return _goal(obj)


@mcp.tool()
async def get_work_status(ctx: Context) -> dict:
    """전체 업무 상태 집계(요약/이슈/목표 카운트). 분석은 호출하는 Claude Code가 수행."""
    async with SessionLocal() as db:
        user = await _auth(ctx, db)

        async def _count(model, *conds):
            stmt = select(func.count()).select_from(model).where(model.user_id == user.id, *conds)
            return int((await db.execute(stmt)).scalar_one())

        # 공유받은(숨김 제외) 항목도 현황에 포함
        today = kst_today()
        sh_sum = await shares_svc.visible_shared_items(db, user.id, "summary")
        sh_iss = await shares_svc.visible_shared_items(db, user.id, "issue")
        sh_goal = await shares_svc.visible_shared_items(db, user.id, "goal")

        return {
            "summaries_total": await _count(WorkSummary) + len(sh_sum),
            "summaries_today": await _count(WorkSummary, WorkSummary.work_date == today)
            + sum(1 for s in sh_sum if s.work_date == today),
            "issues_open": await _count(Issue, Issue.status == "open") + sum(1 for i in sh_iss if i.status == "open"),
            "issues_in_progress": await _count(Issue, Issue.status == "in_progress")
            + sum(1 for i in sh_iss if i.status == "in_progress"),
            "issues_resolved": await _count(Issue, Issue.status == "resolved")
            + sum(1 for i in sh_iss if i.status == "resolved"),
            "goals_active": await _count(Goal, Goal.status == "active") + sum(1 for g in sh_goal if g.status == "active"),
            "goals_achieved": await _count(Goal, Goal.status == "achieved")
            + sum(1 for g in sh_goal if g.status == "achieved"),
            "shared_in": len(sh_sum) + len(sh_iss) + len(sh_goal),
        }


@mcp.tool()
async def link_items(ctx: Context, from_kind: str, from_id: str, to_kind: str, to_id: str) -> dict:
    """업무/이슈/목표 두 항목을 서로 연결한다(무방향, 선택적). kind: summary|issue|goal.
    흐름 예: 이슈 발생→목표 설정→업무 수행 처럼 관련된 항목끼리 묶어두면 맥락 파악이 쉬워진다.
    id 는 해당 list_* 결과의 id 를 쓴다."""
    async with SessionLocal() as db:
        user = await _auth(ctx, db)
        await links_svc.create_link(db, user.id, from_kind, _uid(from_id), to_kind, _uid(to_id))
        await db.commit()
        return {"linked": await links_svc.links_for(db, user.id, from_kind, _uid(from_id))}


@mcp.tool()
async def list_links(ctx: Context, kind: str, item_id: str) -> list[dict]:
    """한 항목에 연결된 다른 항목들을 조회한다. kind: summary|issue|goal, item_id: 해당 항목 id."""
    async with SessionLocal() as db:
        user = await _auth(ctx, db)
        return await links_svc.links_for(db, user.id, kind, _uid(item_id))


@mcp.tool()
async def unlink_items(ctx: Context, link_id: str) -> dict:
    """항목 간 연결을 해제한다. link_id 는 list_links 결과의 link_id."""
    async with SessionLocal() as db:
        user = await _auth(ctx, db)
        ok = await links_svc.delete_link(db, user.id, _uid(link_id))
        await db.commit()
        return {"deleted": link_id, "ok": ok}


# ================= 형상관리(SCM, 예: GitLab) — 읽기 (Phase A) =================
# 본인이 등록한 PAT로 동작한다. PAT 권한(스코프/프로젝트) 범위에서만 조회된다.
async def scm_whoami(ctx: Context) -> dict:
    """형상관리(GitLab 등) 연결 확인 — 등록한 PAT의 사용자 정보. PAT 미등록/무효면 안내 메시지."""
    async with SessionLocal() as db:
        user = await _auth_scm(ctx, db)
        try:
            provider, pat = await scm_creds.provider_and_pat(db, user.id)
            return await provider.whoami(pat)
        except ScmError as e:
            raise ValueError(e.message)


async def scm_list_my_repos(ctx: Context) -> list[dict]:
    """사용자가 '내 레포'로 등록한 형상관리 레포(작업 대상) 목록. 형상관리 작업은 반드시 이 레포들 안에서만 한다.
    전체 레포를 나열하거나 등록되지 않은 레포를 다루지 말 것(레포 등록은 사용자가 웹에서 직접 한다).
    각 항목의 project_id 로 scm_list_issues / scm_get_issue 를 호출한다."""
    async with SessionLocal() as db:
        user = await _auth_scm(ctx, db)
        repos = await scm_creds.list_repos(db, user.id)
        return [
            {"project_id": r.project_id, "path": r.path, "name": r.name, "web_url": r.web_url}
            for r in repos
        ]


async def scm_list_issues(
    ctx: Context,
    scope: str = "assigned_to_me",
    state: str = "opened",
    project_id: str | None = None,
    search: str | None = None,
    page: int = 1,
) -> list[dict]:
    """형상관리 이슈 목록. project_id 는 scm_list_my_repos 의 등록 레포 id 를 쓰는 것을 권장(그 레포의 이슈).
    project_id 미지정 시 전역이지만 scope 로 본인 관련만(assigned_to_me|created_by_me) 좁혀서 쓴다. state: opened|closed|all.
    각 항목의 project_id, iid 로 scm_get_issue 호출 가능. 등록되지 않은 레포 전체를 훑지 말 것."""
    async with SessionLocal() as db:
        user = await _auth_scm(ctx, db)
        try:
            provider, pat = await scm_creds.provider_and_pat(db, user.id)
            return (
                await provider.list_issues(
                    pat, scope=scope, state=state, project_id=project_id, search=search, page=page
                )
            )["items"]
        except ScmError as e:
            raise ValueError(e.message)


async def scm_get_issue(ctx: Context, project_id: str, issue_iid: int) -> dict:
    """형상관리 이슈 단건 상세. project_id, issue_iid 는 scm_list_issues 결과의 값을 쓴다."""
    async with SessionLocal() as db:
        user = await _auth_scm(ctx, db)
        try:
            provider, pat = await scm_creds.provider_and_pat(db, user.id)
            return await provider.get_issue(pat, project_id, issue_iid)
        except ScmError as e:
            raise ValueError(e.message)


# ===== 형상관리 이슈 쓰기 (Phase B) — PAT 스코프(api)·프로젝트 권한 필요 =====
async def scm_list_members(ctx: Context, project_id: str, query: str | None = None) -> list[dict]:
    """프로젝트 멤버(활성) 목록. 담당자 지정용 — 각 멤버 id 를 scm_create_issue/scm_update_issue 의 assignee_ids 에 넣는다."""
    async with SessionLocal() as db:
        user = await _auth_scm(ctx, db)
        try:
            provider, pat = await scm_creds.provider_and_pat(db, user.id)
            return await provider.list_members(pat, project_id, query)
        except ScmError as e:
            raise ValueError(e.message)


async def scm_create_issue(
    ctx: Context, project_id: str, title: str, description: str | None = None, labels: str | None = None,
    assignee_ids: list[int] | None = None, milestone_id: int | None = None, due_date: str | None = None,
) -> dict:
    """형상관리 이슈를 생성한다. project_id는 등록 레포(scm_list_my_repos) id. labels는 콤마 구분 문자열(선택).
    assignee_ids는 담당자(scm_list_members의 id) 목록(선택, 우리 사용자면 앱 알림). milestone_id는 마일스톤
    (scm_list_milestones의 id), due_date는 마감일(YYYY-MM-DD). 먼저 scm_list_issues로 중복 확인할 것."""
    async with SessionLocal() as db:
        user = await _auth_scm(ctx, db)
        try:
            provider, pat = await scm_creds.provider_and_pat(db, user.id)
            issue = await provider.create_issue(
                pat, project_id, title, description, labels, assignee_ids, milestone_id=milestone_id, due_date=due_date
            )
        except ScmError as e:
            raise ValueError(e.message)
        await notif_svc.notify_issue_assignees(db, user.id, issue, set())
        await db.commit()
        return issue


async def scm_update_issue(
    ctx: Context,
    project_id: str,
    issue_iid: int,
    title: str | None = None,
    description: str | None = None,
    labels: str | None = None,
    assignee_ids: list[int] | None = None,
    milestone_id: int | None = None,
    due_date: str | None = None,
) -> dict:
    """형상관리 이슈를 수정한다(제목/본문/라벨/담당자/마일스톤/마감일). assignee_ids 지정 시 담당자 교체 + 매칭 사용자 알림.
    milestone_id 0=마일스톤 해제, due_date ''=마감일 해제. 상태 변경은 scm_set_issue_state 를 쓴다."""
    async with SessionLocal() as db:
        user = await _auth_scm(ctx, db)
        try:
            provider, pat = await scm_creds.provider_and_pat(db, user.id)
            prior: set[str] = set()
            if assignee_ids is not None:
                try:
                    prior = set((await provider.get_issue(pat, project_id, issue_iid)).get("assignees") or [])
                except ScmError:
                    prior = set()
            issue = await provider.update_issue(
                pat, project_id, issue_iid, title=title, description=description, labels=labels,
                assignee_ids=assignee_ids, milestone_id=milestone_id, due_date=due_date,
            )
        except ScmError as e:
            raise ValueError(e.message)
        if assignee_ids is not None:
            await notif_svc.notify_issue_assignees(db, user.id, issue, prior)
        await db.commit()
        return issue


async def scm_set_issue_state(ctx: Context, project_id: str, issue_iid: int, action: str) -> dict:
    """형상관리 이슈 상태를 변경한다. action: close(닫기) | reopen(다시 열기)."""
    if action not in ("close", "reopen"):
        raise ValueError("action은 close 또는 reopen 이어야 합니다")
    async with SessionLocal() as db:
        user = await _auth_scm(ctx, db)
        try:
            provider, pat = await scm_creds.provider_and_pat(db, user.id)
            return await provider.update_issue(pat, project_id, issue_iid, state_event=action)
        except ScmError as e:
            raise ValueError(e.message)


async def scm_comment_issue(ctx: Context, project_id: str, issue_iid: int, body: str) -> dict:
    """형상관리 이슈에 댓글을 단다."""
    async with SessionLocal() as db:
        user = await _auth_scm(ctx, db)
        try:
            provider, pat = await scm_creds.provider_and_pat(db, user.id)
            return await provider.comment_issue(pat, project_id, issue_iid, body)
        except ScmError as e:
            raise ValueError(e.message)


async def scm_list_issue_notes(ctx: Context, project_id: str, issue_iid: int) -> list[dict]:
    """형상관리 이슈의 댓글(note) 목록(오래된 순)."""
    async with SessionLocal() as db:
        user = await _auth_scm(ctx, db)
        try:
            provider, pat = await scm_creds.provider_and_pat(db, user.id)
            return await provider.list_notes(pat, project_id, issue_iid)
        except ScmError as e:
            raise ValueError(e.message)


# ===== 형상관리 마일스톤 / 위키 (Phase C) =====
async def scm_list_milestones(ctx: Context, project_id: str, state: str | None = None) -> list[dict]:
    """형상관리 마일스톤 목록. project_id: 등록 레포 id, state: active|closed(선택)."""
    async with SessionLocal() as db:
        user = await _auth_scm(ctx, db)
        try:
            provider, pat = await scm_creds.provider_and_pat(db, user.id)
            return (await provider.list_milestones(pat, project_id, state))["items"]
        except ScmError as e:
            raise ValueError(e.message)


async def scm_create_milestone(
    ctx: Context, project_id: str, title: str, description: str | None = None, due_date: str | None = None, start_date: str | None = None
) -> dict:
    """형상관리 마일스톤을 생성한다. start_date/due_date: YYYY-MM-DD(선택). PAT 스코프 api 필요."""
    async with SessionLocal() as db:
        user = await _auth_scm(ctx, db)
        try:
            provider, pat = await scm_creds.provider_and_pat(db, user.id)
            return await provider.upsert_milestone(pat, project_id, title=title, description=description, due_date=due_date, start_date=start_date)
        except ScmError as e:
            raise ValueError(e.message)


async def scm_list_wiki(ctx: Context, project_id: str) -> list[dict]:
    """형상관리 위키 페이지 목록(본문 제외). 각 항목의 slug 로 scm_get_wiki 호출."""
    async with SessionLocal() as db:
        user = await _auth_scm(ctx, db)
        try:
            provider, pat = await scm_creds.provider_and_pat(db, user.id)
            return await provider.list_wiki(pat, project_id)
        except ScmError as e:
            raise ValueError(e.message)


async def scm_get_wiki(ctx: Context, project_id: str, slug: str) -> dict:
    """형상관리 위키 페이지 단건(본문 포함). slug 는 scm_list_wiki 결과의 값."""
    async with SessionLocal() as db:
        user = await _auth_scm(ctx, db)
        try:
            provider, pat = await scm_creds.provider_and_pat(db, user.id)
            return await provider.get_wiki(pat, project_id, slug)
        except ScmError as e:
            raise ValueError(e.message)


async def scm_upsert_wiki(ctx: Context, project_id: str, title: str, content: str, slug: str | None = None) -> dict:
    """형상관리 위키 페이지 생성(slug 없음) 또는 수정(slug 지정). PAT 스코프 api 필요."""
    async with SessionLocal() as db:
        user = await _auth_scm(ctx, db)
        try:
            provider, pat = await scm_creds.provider_and_pat(db, user.id)
            return await provider.upsert_wiki(pat, project_id, title, content, slug=slug)
        except ScmError as e:
            raise ValueError(e.message)


# ===== 형상관리 레포 ↔ 업무/이슈/목표 연결 =====
async def list_repo_links(ctx: Context, kind: str, item_id: str) -> list[dict]:
    """업무/이슈/목표에 연결된 형상관리 레포 목록. kind: summary|issue|goal, item_id: 해당 항목 id."""
    async with SessionLocal() as db:
        user = await _auth_scm(ctx, db)
        return await scm_links.repos_for_item(db, user.id, kind, _uid(item_id))


async def link_repo(ctx: Context, kind: str, item_id: str, project_id: str) -> dict:
    """업무/이슈/목표에 등록 레포를 연결한다(맥락 표시용). kind: summary|issue|goal,
    item_id: 해당 항목 id, project_id: scm_list_my_repos 의 등록 레포 id(미등록 레포는 먼저 등록 필요)."""
    async with SessionLocal() as db:
        user = await _auth_scm(ctx, db)
        try:
            out = await scm_links.add_link(db, user.id, kind, _uid(item_id), project_id)
        except ValueError as e:
            raise ValueError(str(e))
        await db.commit()
        return out


async def unlink_repo(ctx: Context, link_id: str) -> dict:
    """업무/이슈/목표-레포 연결을 해제한다. link_id 는 list_repo_links 결과의 link_id."""
    async with SessionLocal() as db:
        user = await _auth_scm(ctx, db)
        ok = await scm_links.remove_link(db, user.id, _uid(link_id))
        await db.commit()
        return {"deleted": link_id, "ok": ok}


# ---------------- 내부 헬퍼 ----------------
def _uid(s: str) -> uuid.UUID:
    try:
        return uuid.UUID(s)
    except ValueError:
        raise ValueError("잘못된 id 형식")


async def _get(db, model, obj_id: str, user_id: uuid.UUID):
    try:
        oid = uuid.UUID(obj_id)
    except ValueError:
        raise ValueError("잘못된 id 형식")
    res = await db.execute(select(model).where(model.id == oid, model.user_id == user_id))
    obj = res.scalar_one_or_none()
    if obj is None:
        raise ValueError("해당 항목을 찾을 수 없습니다")
    return obj


@mcp.tool()
async def workspace_whoami(ctx: Context) -> dict:
    """공간 토큰에 지정된 공간 ID, 읽기·작성 범위와 만료 시각을 확인합니다."""
    async with SessionLocal() as db:
        member, token = await workspace_tokens.authenticate(ctx, db)
        return {"workspace_id": str(member.workspace_id), "scope": token.scope,
                "expires_at": token.expires_at.isoformat()}


@mcp.tool()
async def workspace_list_tasks(ctx: Context) -> list[dict]:
    """토큰에 지정된 공간에서 열람할 수 있는 할 일을 조회합니다."""
    async with SessionLocal() as db:
        member, _ = await workspace_tokens.authenticate(ctx, db)
        return await space_tasks.tasks_for_member(db, member)


@mcp.tool()
async def workspace_list_records(ctx: Context) -> list[dict]:
    """현재 공간의 업무 요약·이슈·목표를 조회합니다. 댓글, 공유 대상과 개인 알림은 제외합니다."""
    async with SessionLocal() as db:
        member, _ = await workspace_tokens.authenticate(ctx, db)
        records = await space_records.records_for_member(db, member, include_collaboration=False)
        fields = ("id", "kind", "title", "body", "date", "status", "visibility", "mine", "resolution")
        return [{key: row[key] for key in fields if key in row} for row in records]


@mcp.tool()
async def workspace_create_task(ctx: Context, title: str) -> dict:
    """workspace_list_tasks로 중복을 확인한 뒤 나만 보는 할 일을 추가합니다. 작성 권한이 필요합니다."""
    async with SessionLocal() as db:
        member, _ = await workspace_tokens.authenticate(ctx, db, write=True)
        return await space_tasks.add_task(db, member, space_tasks.NewTask(title=title))


@mcp.tool()
async def workspace_create_record(ctx: Context, kind: str, title: str, body: str | None = None) -> dict:
    """workspace_list_records 확인 후 나만 보는 summary, issue 또는 goal을 추가합니다. 작성 권한이 필요합니다."""
    async with SessionLocal() as db:
        member, _ = await workspace_tokens.authenticate(ctx, db, write=True)
        record = space_records.NewRecord(kind=kind, title=title, body=body)
        return await space_records.add_record(db, member, record)


# ---------------- 스코프별 도구 등록 ----------------
# 함수는 공유하고 등록만 분리한다. whoami 는 양쪽 스코프에 공통 포함(둘 다 서버는 @mcp.tool 로 이미 1회 등록됨).
_WORK_TOOLS = [
    workspace_whoami, workspace_list_tasks, workspace_list_records, workspace_create_task, workspace_create_record,
    whoami, list_summaries, add_work_summary, update_summary, delete_summary,
    list_issues, create_issue, update_issue, resolve_issue, delete_issue,
    list_goals, set_goal, update_goal, complete_goal, get_work_status,
    link_items, list_links, unlink_items,
]
_GIT_TOOLS = [
    whoami, scm_whoami, scm_list_my_repos, scm_list_issues, scm_get_issue, scm_list_members,
    scm_create_issue, scm_update_issue, scm_set_issue_state, scm_comment_issue, scm_list_issue_notes,
    scm_list_milestones, scm_create_milestone, scm_list_wiki, scm_get_wiki, scm_upsert_wiki,
    list_repo_links, link_repo, unlink_repo,
]
for _fn in _WORK_TOOLS:
    mcp_work.add_tool(_fn)
if get_settings().scm_enabled:
    for _fn in _GIT_TOOLS:
        mcp_git.add_tool(_fn)
        if _fn is not whoami:
            mcp.add_tool(_fn)

# FastAPI 에 마운트할 ASGI 앱 (3개 스코프)
mcp_app = mcp.streamable_http_app()
mcp_work_app = mcp_work.streamable_http_app()
mcp_git_app = mcp_git.streamable_http_app()
