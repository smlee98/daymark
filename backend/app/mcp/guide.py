"""MCP 업무기록/형상관리 안내문(가이드) 보관소.

스코프별 안내문을 2개 운영한다: work(업무기록) / git(형상관리). DB가 아니라 MCP 서버가
메모리로 들고 있고 관리자가 UI에서 수정하면 즉시(다음 세션부터) 반영, 파일에 영속한다.
- /work 서버 ← work, /git 서버 ← git, /mcp(둘 다) ← work + git(합본).
멀티워커(uvicorn --workers) 일관성: 안내문은 파일 mtime 변화를 감지(maybe_reload)해 워커 간
최신으로 맞추고, 사용 중지/재개(enabled)는 app_settings.mcp_enabled(DB)에 둔다(이 모듈 밖).
"""

import os

from app.config import get_settings

KINDS = ("work", "git")

# ── 업무기록(work) 기본 안내문 ──
DEFAULT_GUIDE = """\
Daymark(work-manager). 개발자 본인의 업무를 '업무 요약 / 핵심 이슈 / 목표'로 기록·공유한다.

[기본 원칙]
- 처음 연결 시 whoami 로 누구로 인증됐는지 확인한다.
- 기록·수정(add/create/set/update/resolve/complete/delete) 전에 반드시 먼저
  list_summaries / list_issues / list_goals 로 기존 항목을 확인한다(read-before-write).
  같은 내용이 이미 있으면 새로 추가하지 말고 update_* 로 갱신한다.

["오늘 업무 정리" 요청 처리 권장 절차]
1) get_work_status 와 list_summaries(work_date=오늘)로 현재 상태·중복 확인
2) 오늘 한 일을 주제/작업 단위로 나눠 add_work_summary 로 여러 건 기록(하루 다건 허용).
   각 항목은 '업무명(title) + 상세(summary)' 구조로, 업무마다 별도 항목으로 나눠 기록한다.
   여러 업무를 정리하면 다음과 같은 형태가 된다(번호는 항목 구분용 — 실제로는 항목마다 add_work_summary 1회):
     1. [솔루션명] 업무명
        상세 내용(보고형 문장)
     2. [솔루션명] 업무명
        상세 내용(보고형 문장)
   title 에는 업무명을, summary 에는 무엇을 어떻게 처리했는지 결과 중심으로 적는다.
3) 발생한 문제·결정은 create_issue, 끝낸 이슈는 resolve_issue(해결 내용 포함),
   목표는 set_goal/complete_goal 로 반영한다.
4) (선택) 서로 관련된 업무·이슈·목표는 link_items 로 연결해 맥락을 남긴다
   (예: 이슈→목표→업무). 연결 확인은 list_links, 해제는 unlink_items.
5) 마지막에 get_work_status 로 최종 상태를 확인해 사용자에게 보고한다.

[작성 스타일 — 모든 제목/요약/설명/해결내용에 반드시 적용]
- 제목(title) 앞에는 어떤 솔루션/업무인지 대괄호로 표시한다: [솔루션명/업무명] 으로 시작.
  예: "[WM] 보고서 생성 오류 수정", "[현행분석] 화면 데이터 미표시 해결", "[가기공] 전처리 점검".
  무슨 솔루션/어떤 업무인지 제목만 봐도 한눈에 구분되게 한다.
- 마크다운 문법을 쓰지 않는다(#, *, **, 백틱, 표, 링크 금지). 일반 텍스트로만 쓴다.
- 고유명사·전문용어·약어·영문 제품명·코드/식별자/오류번호를 쓰지 않는다.
  꼭 필요하면 처음 보는 사람도 이해할 수 있게 쉬운 우리말로 풀어서 쓴다.
  (예: "FastMCP 421 에러 수정" → "팀원이 접속되지 않던 문제 해결")
- 보고형 문장으로 쓴다. 일기·구어체 서술('~했다', '~를 고쳤어요')이 아니라, 보고서처럼 명사형으로
  끝맺는다('~함', '~완료', '~수행', '~개선', '~확인'). 결과 중심으로 간결하게.
  (예: "버그를 고쳤다" → "화면 오류 수정 완료", "테스트를 했다" → "검증 서버에서 동작 확인")
- 이 기록은 비개발 관리자도 본다. 보고형이되 전문용어 없이, 누구나 이해할 수 있게 쉬운 우리말로 쓴다.

[형식 규약]
- 모든 날짜는 YYYY-MM-DD. work_date/target_date 미지정 시 한국시간(KST) 오늘 기준.
- 이슈 priority: low|medium|high|critical, status: open|in_progress|resolved|closed
- 목표 status: active|achieved|dropped
- update/delete/resolve/complete 의 *_id 인자는 해당 list_* 결과의 id 값을 사용한다.
- 오류는 도구 에러 메시지로 반환되므로 메시지를 읽고 교정한다.

[범위] 본인 데이터를 다룬다. 목록·현황에는 다른 사용자가 나에게 '공유'한 항목도 함께 나오는데
(각 항목에 shared=true, shared_from=공유한사람 으로 표시) 수정/삭제/연결은 소유자만 가능하지만,
공유받은 이슈의 해결(resolve_issue)과 공유받은 목표의 달성(complete_goal)은 가능하다 — 처리하면
공유 참여자(소유자·다른 수신자)에게 알림이 간다. 공유받은 항목을 보기 싫으면 웹에서 숨길 수 있고,
숨기면 이 현황에서도 제외된다.
보고서 생성·LLM 기능은 제공하지 않는다(관리자 웹에서 수행). 업로드할 내용은 클로드코드가 세션 맥락을 읽어 정리한 결과를 넣는다.
"""

# ── 형상관리(git) 기본 안내문 ──
DEFAULT_GIT_GUIDE = """\
형상관리(GitLab 등) 연동 도구(scm_*). 본인이 등록한 PAT로 동작하며, 사용자가 '내 레포'로 등록한 레포만 다룬다.

[기본 원칙]
- 먼저 scm_whoami 로 연결/계정을 확인하고, scm_list_my_repos 로 작업 대상(등록 레포)을 파악한다.
- 전체 레포를 나열하거나 등록되지 않은 레포를 다루지 않는다(레포 등록은 사용자가 웹에서 한다).
- 쓰기(생성/수정/상태/댓글/마일스톤/위키)는 PAT 스코프 'api' 필요. 권한 부족(403)이면 에러 메시지를 읽고 사용자에게 안내한다.
- 기록/생성 전 scm_list_issues 등으로 중복을 확인한다(read-before-write).

[이슈]
- 조회: scm_list_issues(project_id, state=opened|closed|all, search), 상세 scm_get_issue.
- 생성/수정: scm_create_issue / scm_update_issue — title·description·labels(콤마)·assignee_ids·milestone_id·due_date(YYYY-MM-DD).
  담당자(assignee_ids)는 scm_list_members 의 id 를 쓴다. 담당자가 우리 사용자와 매칭되면 그 사람에게 인앱 알림이 자동 전송된다.
- 상태 변경: scm_set_issue_state(close|reopen). 댓글: scm_comment_issue, 목록 scm_list_issue_notes.

[마일스톤·위키]
- 마일스톤: scm_list_milestones / scm_create_milestone(start_date·due_date). 이슈는 milestone_id 로 연결한다.
- 위키: scm_list_wiki / scm_get_wiki / scm_upsert_wiki(slug 없으면 생성, slug 지정 시 수정).

[업무 연결] link_repo 로 등록 레포를 업무/이슈/목표 항목에 연결할 수 있다(list_repo_links, unlink_repo).

[범위] 본인 PAT 권한 내에서만 동작한다(GitLab이 실시간 강제). 등록 레포 밖이나 권한 밖 작업은 거부된다.
"""

_DEFAULTS = {"work": DEFAULT_GUIDE, "git": DEFAULT_GIT_GUIDE}
_guides = dict(_DEFAULTS)
# 각 안내문 파일의 마지막 적재 시점 mtime — 다른 워커가 저장해 파일이 바뀌면 감지해 재적재(멀티워커 일관성).
_mtimes: dict[str, float] = {}


def _path(kind: str) -> str:
    s = get_settings()
    return s.mcp_guide_file if kind == "work" else s.mcp_git_guide_file


def _read(kind: str) -> str:
    try:
        with open(_path(kind), encoding="utf-8") as f:
            txt = f.read().strip()
        return txt or _DEFAULTS[kind]
    except OSError:
        return _DEFAULTS[kind]


def _mtime(kind: str) -> float:
    try:
        return os.path.getmtime(_path(kind))
    except OSError:
        return 0.0


def load() -> None:
    """시작 시 호출: 파일이 있으면 그 내용을, 없으면 코드 기본값을 메모리에 적재(두 종류)."""
    for kind in KINDS:
        _guides[kind] = _read(kind)
        _mtimes[kind] = _mtime(kind)


def maybe_reload() -> bool:
    """안내문 파일이 (다른 워커 등에 의해) 바뀌었으면 재적재한다. 변경이 있었으면 True.
    멀티워커에서 한 워커가 저장한 안내문을 다른 워커도 다음 요청에 반영하기 위함이다."""
    changed = False
    for kind in KINDS:
        mt = _mtime(kind)
        if mt and _mtimes.get(kind) != mt:
            _guides[kind] = _read(kind)
            _mtimes[kind] = mt
            changed = True
    return changed


def _persist(kind: str, text: str) -> None:
    try:
        os.makedirs(os.path.dirname(_path(kind)) or ".", exist_ok=True)
        with open(_path(kind), "w", encoding="utf-8") as f:
            f.write(text)
        _mtimes[kind] = _mtime(kind)  # 저장한 워커는 재적재 불필요로 표시
    except OSError:
        pass  # 볼륨 없으면 메모리만 반영


def current(kind: str) -> str:
    return _guides.get(kind, _DEFAULTS.get(kind, ""))


def combined() -> str:
    """둘 다(/mcp) 서버용 합본 안내문."""
    return _guides["work"] + "\n\n====================\n\n" + _guides["git"]


def is_default(kind: str) -> bool:
    return _guides.get(kind, "").strip() == _DEFAULTS[kind].strip()


def save(kind: str, text: str) -> str:
    if kind not in KINDS:
        raise ValueError("kind는 work|git")
    _guides[kind] = (text or "").strip() or _DEFAULTS[kind]
    _persist(kind, _guides[kind])
    return _guides[kind]


def reset(kind: str) -> str:
    return save(kind, _DEFAULTS[kind])
