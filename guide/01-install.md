# 01. 로컬 개발 설치

개발 PC에서 소스로 실행하는 방법입니다. 외부망을 끈 서버에 이미지를 반입하는 경우에는 [서버 배포](05-deploy.md)를 따르세요.

| 실행 방식 | 환경 파일 | 기본 웹 / API / DB 포트 |
|---|---|---|
| Windows 로컬, Docker 없이 | `backend/.env` | 3000 / 14800 / 5432 |
| 소스에서 Compose 빌드 | 루트 `.env` | 14500 / 14800 / 14999 |

기본 API 포트가 같으므로 두 스택을 동시에 실행하지 않습니다. **새 환경 파일은 신규 설치에서만 생성**합니다. 기존 설치는 설정 파일, 기존 `APP_SECRET`, DB와 MCP 안내문을 안전하게 보관하고, 환경을 교체하기 전에 복원본으로 먼저 시험하세요.

## 설정 파일 사전 검사

백엔드 의존성을 설치하고 환경 파일을 준비한 뒤, **해당 파일을 보관하는 신뢰할 수 있는 환경**에서 실행합니다. 아래 PowerShell 예시는 저장소 루트에서 시작합니다. 로컬 실행 방식에 맞는 한 줄만 선택하세요.

```powershell
cd backend
.\.venv\Scripts\python.exe -m app.preflight .env --target windows --new     # Windows
.\.venv\Scripts\python.exe -m app.preflight ../.env --target compose --new  # 소스 Compose
```

`--target windows`는 `dev.ps1`의 로컬 DB와 고정 포트를, `--target compose`는 컨테이너의 `db:5432` 및 호스트 포트 중복을 검사합니다. 이 검사는 포트를 실제로 사용 중인 프로세스까지 확인하지 않습니다. 별도 DB 등 제공된 구성과 다른 설치에서는 `--target` 없이 공통 설정만 검사하세요.

기존 설치는 **`--new`를 생략**합니다. 이 옵션은 초기 관리자 생성 또는 설치 키 구성이 유효한지 추가로 검사할 뿐, 계정을 만들지 않습니다. 오프라인 이미지 설치는 [배포 사전 검사](../deploy/README.md#3-신규-설정-파일-확인-기동)를 따릅니다. 운영 환경 파일을 개발 PC로 가져오지 마세요.

- 종료 코드 0은 파일 검사 통과, 1은 수정이 필요한 상태입니다. 출력은 설정 이름과 활성화 가능한 소셜 제공자만 표시합니다. 예시 주소 `work.example.invalid`는 실제 웹 주소로 교체하세요. 기존 `APP_SECRET`은 검사 통과를 위해 임의로 교체하지 마세요.
- 입력은 **직접 값을 지정한 단일 UTF-8 파일**입니다. 중복 키와 `${...}` 치환은 허용하지 않습니다. 셸 변수나 다른 환경 파일을 합치지 않으므로 실제 실행 시 덮어쓰는 값은 별도 확인합니다.
- DB 접속, 포트 점유, 외부 인증 성공, 메일 발송을 시험하지 않습니다. Windows는 `dev.cmd on -DryRun`으로 전용 클러스터와 포트를 추가로 확인합니다.
- 설치 후 **설정 → 연동 가이드**는 MCP를 사용하거나 Git 웹훅 안내를 제공할 수 있을 때만 표시됩니다. GitHub만 설정하고 MCP를 끈 경우에는 **형상관리**에서 연결 상태를 확인하세요. 메뉴가 없는 것은 설치 오류가 아닙니다.

## Windows 로컬 개발 (Docker 없이)

PowerShell 7(`pwsh`), Python 3.12, Node.js 20.9 이상(24 권장)과 npm, PostgreSQL 16 클라이언트·서버 바이너리를 준비합니다. 루트에서 실행합니다. 최초 의존성 설치에는 인터넷이나 패키지 캐시가 필요합니다.

```powershell
py -3.12 -m venv backend/.venv
.\backend\.venv\Scripts\python.exe -m pip install -r backend/requirements.txt
npm.cmd --prefix frontend ci
# 신규 설치만: 기존 backend/.env가 있으면 생성을 거부
py -3.12 deploy/init_env.py windows
```

전용 클러스터가 이미 있으면 초기화와 앱 역할·DB 생성을 모두 건너뜁니다. 새 PC에서는 설치된 PostgreSQL 16의 bin 경로를 확인하세요. 런처는 기본적으로 사용자 로컬 설치 후 Program Files 순으로 찾습니다. 다른 PostgreSQL이 5432를 쓰면 임의로 중지하거나 초기화하지 마세요.

```powershell
$env:WORK_MANAGER_PG_BIN = "$env:ProgramFiles\PostgreSQL\16\bin"  # 실제 위치에 맞춤
$bin = $env:WORK_MANAGER_PG_BIN
$pg = "$env:LOCALAPPDATA\WorkManager\postgresql16"
if (Test-Path "$pg\data") { throw "기존 클러스터를 확인하세요." }
if (Get-NetTCPConnection -LocalPort 5432 -State Listen -ErrorAction SilentlyContinue) { throw "5432 사용 중" }
# postgres 관리용 암호는 앱 암호와 별도로 안전하게 보관
& "$bin\initdb.exe" -D "$pg\data" -U postgres -A scram-sha-256 -W -E UTF8 --locale=C
if ($LASTEXITCODE) { throw "초기화 실패" }
& "$bin\pg_ctl.exe" start -D "$pg\data" -l "$pg\server.log" -o "-h 127.0.0.1 -p 5432" -w
if ($LASTEXITCODE) { throw "전용 DB 시작 실패" }
try {
    # 새 역할 암호에 backend/.env의 POSTGRES_PASSWORD, 접속 암호에는 postgres 관리 암호 입력
    & "$bin\createuser.exe" -h 127.0.0.1 -p 5432 -U postgres -P -S -D -R workmgr
    if ($LASTEXITCODE) { throw "앱 역할 생성 실패" }
    & "$bin\createdb.exe" -h 127.0.0.1 -p 5432 -U postgres -O workmgr work_manager
    if ($LASTEXITCODE) { throw "앱 DB 생성 실패" }
} finally {
    & "$bin\pg_ctl.exe" stop -D "$pg\data" -m fast -w
}
```

환경 파일 사전 검사 후 아래 명령을 저장소 루트에서 실행합니다.

| 명령 | 용도 |
|---|---|
| `.\dev.cmd on -DryRun` | 환경·전용 DB 파일·포트 검사. 서비스 실행이나 DB 변경 없음 |
| `.\dev.cmd on` | PostgreSQL → 백엔드 → 프론트엔드 시작 |
| `.\dev.cmd status` | 관리 중인 PID와 포트 확인, 로그 위치 출력 |
| `.\dev.cmd off` / `.\dev.cmd restart` | 개발 스택 종료 / 재시작 |

웹은 `http://127.0.0.1:3000`, API 점검은 `http://127.0.0.1:14800/health`입니다. 신규 설치는 [최초 관리자 설정](07-accounts.md#신규-설치)을 완료합니다. 설치 마법사를 택했다면 `/setup`에서 설정을 끝낸 뒤 `backend/.env`의 `SETUP_TOKEN`만 비우고 다음 재시작에 반영하세요. `APP_SECRET`은 보존합니다.

런처가 전용 DB에 스키마 변경을 적용할 때는 `%LOCALAPPDATA%\WorkManager\local\backups`에 사전 덤프를 보관합니다. 이 자동 덤프는 설정·MCP 안내문까지 포함한 [운영 백업](05-deploy.md#업데이트-전-백업과-격리-복원)이 아닙니다.

## Compose 개발 설치

Docker와 Compose가 필요합니다. 아래 명령은 저장소 루트에서 실행합니다. 백엔드는 로컬 소스를 마운트하고 다시 읽으므로 이 경로를 운영 배포용으로 사용하지 않습니다.

1. **신규 설치만** `python3 deploy/init_env.py compose`로 루트 `.env`를 생성합니다(Windows: `py -3.12 deploy/init_env.py compose`). Python을 사용할 수 없다면 기존 파일이 없는 경우에만 루트 `.env.example`을 복사해 값을 직접 지정합니다.
2. `POSTGRES_PASSWORD`와 `DATABASE_URL`의 암호를 일치시키고, DB 호스트는 컨테이너 내부 주소 `db:5432`를 사용합니다. `APP_SECRET`과 [최초 관리자 설정 방식](07-accounts.md#신규-설치)을 확인합니다.
3. `docker compose config --quiet`가 통과한 뒤 `docker compose up --build -d`로 기동합니다. 백엔드가 기동 시 마이그레이션을 적용합니다.
4. `docker compose ps`에서 DB·백엔드 상태를 확인합니다. 기본 웹 주소는 `http://127.0.0.1:14500`이고 `http://127.0.0.1:14800/health`의 응답은 `{"status":"ok","db":true}`입니다. 신규 설치에서만 관리자 설정을 마칩니다.
5. `docker compose stop`은 데이터 보존 상태로 중지하고, `docker compose up -d`로 다시 시작합니다. `docker compose down`은 컨테이너를 제거하지만 볼륨을 보존합니다. 데이터 삭제 옵션 `-v`는 사용하지 않습니다.

브라우저의 `/api/*` 요청은 웹에서 백엔드로 전달됩니다. 로컬 DB와 웹·API는 기본적으로 루프백에만 바인딩합니다. 외부 접근을 열어야 하는 경우에는 [운영 배포의 접속 기준](../deploy/README.md#3-신규-설정-파일-확인-기동)을 따르세요.

## 개발 검증과 다음 단계

- [격리 테스트 DB와 프론트엔드 통합 검사](06-integrations.md): 개발용 원본 DB나 운영 DB에서 테스트하지 않습니다.
- [연동 설정](06-integrations.md): Git, AI, SMTP 등은 선택 사항입니다. 연동을 끈 설치에서도 일반 로그인·기록 작성은 동작해야 합니다.
- [백업·복구와 운영 인계](05-deploy.md#업데이트-전-백업과-격리-복원): 운영 스택과 DB를 교체하기 전에 별도 환경에서 복원합니다.
