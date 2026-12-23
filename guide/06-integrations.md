# 선택 연동과 회귀 테스트

[아이디·비밀번호 계정 및 기존 PIN 전환](07-accounts.md)을 지원한다. 외부 프로젝트 관리 연동은 제공하지 않는다. 기존 설치의 관련 테이블·설정 열은 데이터 보존을 위해 남겨 두었고 과거 알림은 목록과 미확인 수에서 제외한다. 과거 리비전을 삭제하거나 DB를 초기화할 필요가 없다.

## 어떤 설정을 바꾸나

로컬 백엔드는 `backend/.env`, Compose는 루트 `.env`, 배포는 `deploy/.env`를 읽는다. 기존 파일을 예제로 덮어쓰지 않는다. 환경변수를 바꾼 뒤에는 해당 백엔드 프로세스 또는 컨테이너를 새 설정으로 기동해야 한다. 이미 지정한 URL은 자동 변경되지 않는다.

신규 로컬·Compose 설치용 예제에서는 SCM과 LLM을 끕니다. 기존 설정 파일은 덮어쓰지 않습니다. 키가 없는 기존 설치의 호환 기본값은 true입니다. Google·GitHub 로그인은 저장소 연동과 무관합니다.

| 키 | 기본 동작 | 사용법 |
|---|---|---|
| `SCM_ENABLED` | 예제 false | false면 Git API·웹훅·Git MCP 도구를 중지한다. true여도 관리자 주소가 없으면 형상관리 메뉴가 없으며, 개인 인증까지 등록해야 Git 보드가 보인다. |
| `LLM_ENABLED` | 예제 false | false면 모델 목록과 AI 생성만 중지한다. 기본 보고서와 조회는 가능하다. |
| `LLM_PROVIDER` | openai | OpenAI 호환은 `openai`, Ollama 기본 API는 `ollama`를 지정한다. |
| `LLM_BASE_URL` | 빈 값 | 미설정이면 AI를 호출하지 않는다. OpenAI 호환은 끝의 /v1을 생략할 수 있다. Ollama는 /api 앞까지 입력한다. |
| `LLM_API_KEY` | 빈 값 | OpenAI 호환 인증이 필요할 때만 지정한다. 키 사용 시 루프백 외에는 HTTPS가 필요하다. |
| `LLM_ALLOW_REPORT_DATA` | false | 모델 목록 조회와 별개로 AI 보고서 전송을 허용한다. |
| `REPORT_TEMPLATE` | standard | 표준은 본문 포함, 요약(`brief`)은 기간과 항목별 건수만 사용한다. |
| `REPORT_SCHEDULE_MODE` | off | 기존 관리자 보고서 예약: off 중지, basic 외부 호출 없음, ai 전송 허용 및 모델 선택 필요. |
| `REPORT_WEEKLY_HOUR` / `REPORT_MONTHLY_HOUR` | 18 / 21 | 일요일 / 월말 당일 실행 시작 시각(KST, 0~23). |
| `MCP_ENABLED` | true | false면 설치 전체에서 MCP 경로와 관리 기능을 중지한다. true일 때 설치 관리자의 허용과 내 계정의 **MCP 사용**이 모두 필요하다. 신규 계정은 꺼져 있다. |
| `PUBLIC_API_URL` | 미지정 | MCP 클라이언트나 GitLab이 실제로 접근하는 주소. 예: 로컬 전용 `http://127.0.0.1:14800`. 다른 기기에서는 해당 기기에서 접근 가능한 주소로 지정한다. 미설정이면 가이드가 주소를 추측하지 않는다. |

모든 외부 연동을 사용하지 않는 설치 예시:

```dotenv
SCM_ENABLED=false
LLM_ENABLED=false
MCP_ENABLED=false
LLM_BASE_URL=
NOTIFY_SMTP_HOST=
NOTIFY_WEBHOOK_URL=
PUBLIC_API_URL=
```

[기능 상태 API](../backend/app/api/features.py)는 로그인 후 설치 허용·구성·사용자 연결·관리 권한을 제공한다. 실제 공급자 접속 성공을 보장하는 헬스체크가 아니다. 관리자 설정의 모델, 작성 지침, Git 주소, 웹훅은 각각 조회하며 실패한 부분만 재시도한다. GitLab에 새로 자동 등록하는 웹훅은 인증서 검증을 사용한다.

## GitLab 또는 GitHub.com 연결

1. 설치에서 `SCM_ENABLED=true`를 적용하고 최고관리자가 설치 설정의 **Git 공급자**에서 하나를 선택합니다. GitLab은 설치 주소를 직접 입력합니다. GitHub는 `https://github.com` 고정이며 Enterprise Server 주소는 지원하지 않습니다.
2. **형상관리**에서 표시된 공급자와 주소를 확인하고 본인 개인 액세스 토큰(PAT)을 연결합니다. GitHub 소셜 로그인과 별개입니다. GitHub 토큰은 필요한 저장소에 한해 메타데이터와 이슈 읽기 권한을 사용하세요. GitLab은 조회 시 `read_api`, 쓰기 시 `api`와 해당 프로젝트 권한이 필요합니다.
3. **레포 추가**에서 저장소를 등록하고 **Git 보드**에서 확인합니다. 즐겨찾기·저장소 등록·해제는 이 앱의 개인 설정입니다. 토큰 연결 해제는 현재 공급자·주소에 저장한 토큰만 삭제하며, 공급자에서 토큰을 폐기하거나 저장소 자체를 삭제하지 않습니다. 저장소 등록을 해제하면 해당 저장소 등록에 종속된 로컬 연결도 제거될 수 있습니다.
4. 다른 공급자나 다른 GitLab 주소로 바꾸면 같은 숫자 ID라도 토큰·등록 저장소·업무 연결을 공유하지 않습니다. 원래 공급자와 동일한 주소를 다시 선택하면 남아 있는 개인 연결을 사용합니다. 설정 변경 중 열려 있던 화면은 새로고침하세요.

| 기능 | GitLab | GitHub.com |
|---|---|---|
| 저장소 및 이슈·댓글·마일스톤 조회 | 지원 | 지원 |
| 열린 이슈를 선택한 공간에 비공개로 복사 | 지원 | 지원 |
| 이슈 작성·수정·댓글 등록, 마일스톤 변경 | 권한에 따라 지원 | 지원 안 함 |
| 위키·담당자 후보·웹훅 | 권한에 따라 지원 | 지원 안 함 |

GitHub 저장소·이슈 검색은 현재 API 페이지에 적용됩니다. 검색 결과가 없어도 다음 페이지를 확인하세요. PR은 이슈에서 제외하며 댓글과 마일스톤은 각각 첫 100건까지만 가져옵니다. GitHub 원격 변경 요청은 MCP를 포함해 거부합니다. 연결만으로 자료가 이전되지는 않습니다. [업무 홈의 Git 이슈 가져오기](08-workspaces.md#git-이슈-가져오기)에서 복사할 이슈를 직접 선택하세요.

**기존 설치 업그레이드**: 백업 후 기존 백엔드 쓰기를 멈추고 0042를 적용합니다. 0041에서 사용하던 GitLab 주소가 실제 토큰 발급 서버와 일치하는지 먼저 확인하세요. 주소가 누락된 기존 데이터는 `unbound`로 보존하고 새 연결에서 자동으로 사용하지 않습니다. 다른 GitLab 서버로 바꾸면 기존 서버의 웹훅 설정을 재사용하지 않으므로 이전 훅을 정리하고 새로 설정하세요. 분리된 자료를 이전 스키마에 안전하게 합칠 수 없으면 다운그레이드를 차단합니다. 이 경우 호환되는 백업 복원 절차를 따르세요.

브라우저와 백엔드를 함께 업데이트하세요. 토큰 등록 API는 조회한 `scm_type`과 `base_url`을 함께 요구하고, 현재 설정과 다르면 외부 검증 전에 409를 반환합니다. 실제 계정과 조직 정책에 따른 접속은 배포 환경에서 각각 확인하세요.

## 백엔드 검증

테스트는 실제 PostgreSQL에 합성 데이터를 쓴다. 앱 DB와 **이름·역할이 모두 다른** 전용 DB를 준비한다. 예: 역할 `workmgr_test`, DB `work_manager_test`. 테스트 역할은 해당 DB 소유자이며 관리자 권한이 없어야 한다. 비밀번호를 소스나 셸 이력에 기록하지 않는다.

1. `backend`에서 가상환경을 사용한다. 별도 비밀 설정을 통해 셸의 `TEST_DATABASE_URL`에 전용 `postgresql+asyncpg://<테스트역할>:<암호>@<호스트>:<포트>/<이름>_test`를 지정한다. URL 쿼리 옵션은 쓰지 않는다.
2. `python -m pytest --collect-only -q`로 설정 검사를 먼저 통과한다. TEST_DATABASE_URL이 없거나 앱 DB·역할을 재사용하면 중단된다.
3. **최초 및 리비전 변경 시**, 전용 DB에만 최신 스키마를 적용한다. 아래 PowerShell 예시는 현재 셸의 앱 DATABASE_URL을 바꾸지 않는다.

```powershell
python -c "import os; from app.config import get_settings; from tests.conftest import select_test_database; from alembic.config import Config; from alembic import command; target=select_test_database(os.getenv('TEST_DATABASE_URL'),get_settings().database_url); os.environ['DATABASE_URL']=target.render_as_string(hide_password=False); get_settings.cache_clear(); command.upgrade(Config('alembic.ini'),'head')"
```

4. `python -m pytest -q` 실행. 앱 서버를 열지 않고 ASGI 요청을 보낸다. 테스트 DB에는 합성 사용자가 남으므로 개발·운영 DB를 지정하지 않는다.

## 프론트엔드 검증

- [shadcn/ui](https://ui.shadcn.com/docs/theming)의 radix-nova 구성요소와 [라이선스](../frontend/components/ui/LICENSE.md)를 [로컬 UI 폴더](../frontend/components/ui/)에 둔다. 제품 색상·서체·포커스와 반경은 [전역 CSS](../frontend/app/globals.css)에서 관리한다.
- 별도 복사본의 `frontend`에서 `npm ci`, `npx tsc --noEmit --incremental false`, `npm run build`를 실행한다. 개발 서버와 빌드가 같은 .next 디렉터리를 공유하지 않게 한다.
- 브라우저 회귀 검사는 [settings.cjs](../frontend/tests/settings.cjs)를 사용한다. 서버 없이 검사하려면 BUILD_DIR에 빌드된 .next의 절대 경로를 지정한다. Playwright가 설치된 경로를 Node의 NODE_PATH로 설정하고 `node tests/settings.cjs`를 실행한다. 선택 변수: BASE_URL(기본 127.0.0.1:3000), CHROMIUM_PATH, SCREENSHOT_DIR. 모든 API를 모의 처리한다. 실제 GitLab·LLM 서버나 관리자 계정은 필요하지 않다.

- 같은 격리 빌드로 `node tests/home-dashboard.cjs`에서 날짜별 작성·조직 요약 필터, `node tests/project-detail.cjs`에서 프로젝트 현황·연결된 상세 간 이동·모바일 본문 스크롤, `node tests/workspaces.cjs`에서 프로젝트·공간·모바일 전환, `node tests/work-links.cjs`에서 오늘 날짜 기본값·업무 연결·일지 편집과 되돌리기를 확인한다. 사용자별 MCP 설정은 `node tests/accounts.cjs`와 `node tests/mcp.cjs`로 확인한다.

## 관리자 보고서 설정과 업그레이드

기존 설치도 새 설정이 없으면 **AI 자료 전송과 예약이 중지**된다. 설정 변경 후 백엔드를 재시작한다. AI를 쓸 때는 서버 주소와 공급자를 확인한 다음 관리자 설정에서 모델을 선택한다. 표준 템플릿에는 업무에 적힌 개인정보도 포함될 수 있다. 전송 승인을 받지 않았다면 기본 보고서를 사용한다.

예약을 켜면 매번 화면 확인 없이 설정한 방식과 템플릿으로 기존 업무 대상 활성 계정의 누락분만 생성한다. 해당 날짜가 지나면 자동 보충하지 않는다. 실패했거나 놓친 회차는 관리자 보고서에서 직접 생성한다. 다른 방식으로 만든 보고서도 같은 사용자·기간이면 재사용하므로 변경하려면 재생성한다. 업무 홈의 공간 보고서에는 이 설정이 적용되지 않는다.

## 공간 협업 알림

0043 마이그레이션 후 기존 구성원과 새 구성원 모두 인앱만 켜진다. 외부 발송에는 아래 설치 설정과 **업무 홈 → 공간 알림 → 알림 수신 설정**에서 각 구성원이 해당 공간에 저장한 동의가 모두 필요하다. 외부 설정이 없으면 인앱만 사용한다. 화면의 사용 가능 여부는 설정 형식 검사 결과이며 연결 성공을 의미하지 않는다.

- **이메일**: `NOTIFY_SMTP_HOST`, `NOTIFY_SMTP_PORT`(기본 587), `NOTIFY_SMTP_FROM`을 지정한다. 인증이 필요하면 `NOTIFY_SMTP_USERNAME`과 `NOTIFY_SMTP_PASSWORD`를 함께 지정한다. 서버 인증서 검증과 STARTTLS가 필수다. 수신자는 [계정 확인 절차](07-accounts.md)를 거친 현재 이메일 한 개다. 표시 이름 없는 단일 ASCII 주소를 사용한다.
- **Webhook**: `NOTIFY_WEBHOOK_URL`은 설치 전체에서 공유하는 HTTPS 수신 주소다. 사용자 정보·쿼리·프래그먼트가 있는 주소나 리다이렉트는 지원하지 않는다. GitLab에서 이 앱으로 들어오는 웹훅과 무관하다. 주소는 비밀로 보관한다. JSON POST 예: `{"event":"workspace.notice","message":"새 알림이 있습니다. 앱에서 알림을 확인하세요."}`. 2xx가 성공이다. 여러 구성원이 수신에 동의하면 같은 사건에도 수신자별 요청이 발생할 수 있다.
- 외부 메시지에는 업무 제목, 본문, 링크, 공간명, 사용자 식별자를 넣지 않는다. 이메일 발송에는 발신·수신 주소가 쓰인다. 수신처는 알림 발생 시점과 횟수를 알 수 있다. 설치 주소를 바꾸면 기존 채널 선택이 유지되므로 대상 변경을 미리 안내한다.
- 커밋 후 백그라운드에서 현재 구성원 자격, 기록 접근 권한과 동의를 다시 확인한다. 실패해도 기록 저장이나 다른 채널을 취소하지 않는다. 영속 큐나 자동 재시도는 없으므로 프로세스 종료나 발송 실패 시 누락될 수 있다. 중요 알림은 인앱을 함께 켠다.

배포 전 테스트 공간에서 확인된 주소와 테스트용 수신처를 사용한다. 공유·댓글 발송, 채널 끄기, 접근 회수, SMTP 거부와 Webhook 오류 시 업무 저장 및 다른 채널 동작을 각각 확인한다.

## Git 이슈 가져오기 운영 기준

- 백업 후 쓰기를 중단하고 0046까지 마이그레이션한 뒤 새 백엔드와 프론트엔드를 적용합니다. 데이터가 있는 경우 중복 방지 정보 손실을 막기 위해 0044의 직접 다운그레이드가 차단됩니다. 이전 버전으로 돌아가려면 배포 전 백업과 일치하는 코드를 함께 복원합니다.
- 사용자별 등록 저장소와 개인 토큰으로만 조회합니다. 미리보기와 확인 시 각각 같은 페이지를 읽습니다. 목록 순서·제목·본문이나 연결이 바뀌면 전체 선택을 다시 확인해야 합니다. 한 페이지에서 최대 10건, 제목은 300자, 본문은 100,000자까지 허용합니다. 규격을 벗어나면 페이지 전체를 거부하고 원문을 자르지 않습니다.
- 중복 기준은 공간·구성원·공급자와 서버 주소·저장소 ID·이슈 번호입니다. 저장소 등록이나 인증 정보를 삭제해도 복사본과 중복 방지 정보는 남습니다. 외부 시스템에 쓰거나 삭제를 전파하지 않습니다.
- 배포 전 테스트용 개인 토큰으로 공개·비공개 저장소, 원본 변경, 권한 회수, 연결 해제 및 재연결을 확인하세요. 자동 검사는 모의 공급자를 사용합니다.

## 실제 브라우저와 격리 API를 함께 검사하기

[브라우저 시나리오](../frontend/tests/browser-flow.cjs)는 빌드된 Next.js 화면을 사용하고, [테스트 실행기](../backend/tests/browser_flow.py)는 브라우저의 API 요청을 표준 입출력으로 전달받아 FastAPI와 PostgreSQL에서 처리합니다. 서버 포트는 열지 않습니다. 실제 프록시, TLS, 외부 서비스 연결 검사는 별도입니다.

1. 위의 전용 DB 준비 절차대로 앱과 이름·역할이 다른 **별도의 빈 DB**를 준비하세요. 호스트는 `127.0.0.1`, DB 이름은 `qa_flow_test`처럼 `flow_test`로 끝나야 합니다. `TEST_DATABASE_URL`에만 이 주소를 설정하고 최신 마이그레이션을 적용합니다. 운영 자료를 복제한 DB를 사용하지 마세요.
2. 별도 프론트 작업본에서 `npm run build` 후 `BUILD_DIR`에 해당 `.next`의 절대 경로를 설정하세요. Node에서 Playwright를 찾을 수 있어야 합니다. 필요하면 `NODE_PATH`와 `CHROMIUM_PATH`를 지정하세요. 관리자 상세 검사 전용 fixture를 넣지 않은 빌드를 사용합니다.
3. `backend`에서 가상환경으로 `python -m tests.browser_flow`를 실행하세요. 최초 실행에서만 공개 가입 방식으로 설치하고, 실행마다 임시 계정·조직과 비공개 이슈를 만듭니다. 합성 자료는 테스트 DB에 남습니다. 비밀번호와 앱 비밀키는 매번 임시 생성됩니다.

두 탭의 계정 전환·로그아웃, 비공개 이슈 재조회, 다른 조직의 기록과 관리자 API 접근 거부, 좁은 화면의 가로 넘침을 검사합니다. 기존 브라우저 모의 검사와 달리 업무 API 응답을 가짜로 만들지 않습니다.
