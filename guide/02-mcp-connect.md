# 02. Claude Code(MCP) 연결 — 개발자

Claude Code에 Daymark(원격 MCP 서버)를 등록하면, 자연어로 "오늘 업무 정리해줘"라고만 해도
Claude Code가 업무 요약·핵심 이슈·목표를 시스템에 자동 기록합니다.

> **로컬 Compose 예시**
> - 웹 UI: `http://localhost:14500`
> - MCP 엔드포인트: `http://localhost:14800/mcp`
>
> 다른 장치에서 사용하려면 운영자가 백엔드의 `PUBLIC_API_URL`을 클라이언트가 접속하는 API 주소로, `PUBLIC_BASE_URL`을 웹 주소로 설정하고 재시작하세요. 프록시는 원래 Host와 포트를 유지해야 합니다. 421이 발생하면 실제 접속 주소와 설정을 비교하세요.

---

## 사전 준비
- 설치에서 MCP를 허용한 뒤 **설정 → 내 계정 관리 → MCP 사용**을 켭니다. 새 계정은 기본으로 꺼져 있습니다.
- 로컬에 **Claude Code** 설치 (`claude --version`)
- 사용 중인 설치에서 `http://localhost:14500` 접속 가능

---

## 1) 내 토큰(8자리) 확인
**설정 → 연동 가이드 → Claude Code 연동**에서 도구 범위를 선택한 뒤 **등록 명령 보기**를 누르면 토큰이 포함된 명령을 확인할 수 있습니다. 가이드에 들어가는 것만으로는 토큰을 조회하지 않습니다. Git 계정을 연결한 경우에만 Git 범위를 선택할 수 있습니다.

**등록 명령 복사** 후 본인 터미널에서만 사용하세요. **등록 명령 숨기기**를 누르거나 도구 범위·탭을 바꾸면 화면에서 사라집니다. 클립보드와 터미널 기록에 남은 사본까지 삭제되지는 않습니다. 공간별 업무를 연결하려면 [공간별 MCP 연결](08-workspaces.md#공간별-mcp-연결)을 이용하세요.

계정을 처음 만들거나 PIN 계정을 전환하려면 [계정 안내](07-accounts.md)를 참고하세요. 토큰은 외부에 공개하지 마세요.

토큰이 노출됐다면 **내 계정 → MCP 토큰 재발급**을 선택하고 도구에 다시 등록합니다. 이전 토큰은 즉시 만료됩니다.

---

## 2) Claude Code에 MCP 등록
발급받은 토큰을 `<토큰>` 자리에 넣어 실행합니다.
```bash
claude mcp add --transport http work-manager http://localhost:14800/mcp \
  --header "Authorization: Bearer <토큰>"
```
- 기본 등록 범위는 **명령을 실행한 폴더(프로젝트, local scope)** 입니다.
- 어느 폴더에서든 쓰려면 `--scope user` 를 추가하세요:
  ```bash
  claude mcp add --scope user --transport http work-manager http://localhost:14800/mcp \
    --header "Authorization: Bearer <토큰>"
  ```

---

## 3) 연결 확인

로컬 격리 환경에서 Python 클라이언트로 확인하려면 백엔드 가상환경에서 `python mcp_client_test.py`를 실행합니다. 기본 대상은 `localhost:14800/mcp`이며 포트는 `--port`로 바꿉니다. 테스트 계정 토큰은 프롬프트에서만 입력하세요. 기본 검사는 도구 목록과 본인 정보·업무 상태를 조회하고 잘못된 토큰의 거부 여부를 출력합니다. `--write`를 지정하면 실제로 이슈·일지·목표가 생성되므로 폐기할 테스트 데이터에만 사용하세요.
```bash
claude mcp list
# work-manager: http://localhost:14800/mcp (HTTP) - ✓ Connected
```
`✓ Connected` 가 보이면 성공입니다. (도구는 **새 Claude Code 세션**에서 인식됩니다)

---

## 4) 사용하기
Claude Code 세션에서 자연어로 지시하면 됩니다.
- "오늘 업무 정리해서 올려줘"
- "내 열린 이슈 보여줘"
- "방금 끝낸 'DB 커넥션 풀' 이슈 해결 처리해줘. 해결 내용: pool_pre_ping 적용"
- "이번 분기 목표로 '신규 API 안정화' 등록해줘 (목표일 2026-06-30)"

Claude Code를 쓰지 않은 작업도 텍스트로 주면 동일하게 올라갑니다:
- "어제 회의 결정사항 정리해서 업무로 올려줘: (내용 붙여넣기)"

### 서버가 에이전트에게 주는 기본 지침
연결 시 서버가 사용 지침(instructions)을 전달하여 Claude Code가 다음을 따릅니다.
- 기록 전 먼저 기존 항목 조회(중복 방지, read-before-write)
- 하루 업무를 **주제별 여러 건**으로 나눠 기록
- 날짜는 `YYYY-MM-DD`, 미지정 시 한국시간(KST) 오늘
- **작성 스타일(중요)**: 기록 글은 **마크다운 없이 일반 텍스트**, **고유명사·전문용어·코드/오류번호 없이**, **비개발 관리자도 한눈에 이해할 평이한 우리말**로. (예: "FastMCP 421 에러 수정" → "팀원이 접속되지 않던 문제 해결")

---

## 5) 제공 도구 (15종)
| 분류 | 도구 |
|------|------|
| 확인 | `whoami`, `get_work_status` |
| 업무 요약 | `list_summaries`, `add_work_summary`, `update_summary`, `delete_summary` |
| 핵심 이슈 | `list_issues`, `create_issue`, `update_issue`, `resolve_issue`, `delete_issue` |
| 목표 | `list_goals`, `set_goal`, `update_goal`, `complete_goal` |

- 값 규약: 이슈 `priority` = low/medium/high/critical, `status` = open/in_progress/resolved/closed · 목표 `status` = active/achieved/dropped
- 본인 데이터만 접근 가능하며, 보고서·LLM 기능은 제공하지 않습니다(관리자 웹에서 수행).

---

## 6) 토큰 교체 / 해제
```bash
# 다른 토큰으로 다시 등록
claude mcp remove work-manager
claude mcp add --transport http work-manager http://localhost:14800/mcp \
  --header "Authorization: Bearer <새 토큰>"
```

---

## 7) 문제 해결
| 증상 | 원인 / 조치 |
|------|-------------|
| `claude mcp list`에 안 보임 | 등록한 폴더와 다른 곳에서 실행 중. 같은 폴더에서 실행하거나 `--scope user`로 다시 등록 |
| `✓ Connected` 안 뜸 / timeout | 백엔드 미기동·네트워크. 브라우저로 `http://localhost:14800/health` → `{"status":"ok","db":true}` 확인, 네트워크/방화벽 점검 |
| 도구 호출 시 "유효하지 않은 토큰" | 토큰 오타·회전됨 → UI "내 토큰"에서 확인 후 재등록 |
| 도구가 안 보임 | MCP 등록 후 **새 세션**에서 인식. Claude Code 재시작 |
| 비활성(disabled) 계정 | 관리자에게 문의(활성화 필요) |

---

## 참고
- 웹 UI(`http://localhost:14500`)에서도 동일한 데이터로 업무를 직접 보고/편집할 수 있습니다 → [03-user-guide.md](./03-user-guide.md)
- 관리자 권한(승격)·보고서·사용자 관리는 [04-admin-guide.md](./04-admin-guide.md)
