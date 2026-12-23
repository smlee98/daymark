# <img src="./frontend/app/icon.svg" width="36" height="36" alt=""> Daymark

한국어 · [English](README.en.md)

**오늘 할 일을 정리하고, 끝낸 일은 업무일지에 남깁니다.** Daymark는 개인과 팀이 할 일·일정·이슈·목표를 한곳에서 관리하는 웹 기반 업무관리 도구입니다.

사내에서 쓰이던 업무 기록 도구를 바탕으로, 특정 조직의 인증이나 외부 시스템에 기대지 않아도 설치해 쓸 수 있도록 재설계했습니다. 이 문서는 소스로 **로컬에서 실행하는 방법**을 안내합니다. 공개 실행 인스턴스는 제공하지 않습니다.

**개발 기간** 2026.08–현재 · **1인 개발** — 화면 설계, 프론트엔드, API, 데이터베이스 및 테스트

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="guide/preview/daymark-dark.png">
  <img src="guide/preview/daymark-home.png" alt="Daymark 업무 홈에서 오늘 할 일, 마감 일정, 진행 중인 이슈와 목표를 확인하는 화면">
</picture>

[모바일 업무 홈](guide/preview/overview-360.png) · [공간 검색 동작 보기](guide/preview/daymark-search.gif) · [전체 화면으로 검색 결과 보기](guide/preview/dark-search-1440.png) — 모두 가상 업무 데이터를 사용했습니다.

<details>
<summary>칸반 · 캘린더 · 프로젝트 화면 보기</summary>

![상태별로 정리한 할 일](guide/preview/kanban.png)

![기간별 일정을 보여주는 월간 캘린더](guide/preview/schedule.png)

![진행 현황과 최근 활동을 모은 프로젝트 개요](guide/preview/project.png)

</details>

## 할 수 있는 일

- **하루 계획:** 업무 홈에서 날짜별 할 일, 마감, 진행 중인 이슈를 확인하고 월·주·일 캘린더로 일정을 살펴봅니다.
- **기록과 프로젝트:** 완료한 할 일이나 해결한 이슈에서 관련 업무일지 초안을 만들고, 기록을 프로젝트로 묶습니다.
- **개인과 조직 공간:** 개인 기록을 보관하거나 조직 공간에서 참여 역할에 따라 업무를 공유하고 협업합니다. 공간별 기본 보고서도 만들 수 있습니다.
- **선택 연동:** Google·GitHub 로그인, GitLab·GitHub 이슈 가져오기, MCP 도구 연결, LLM 보고서 생성을 설치에 맞게 선택합니다. 기본 로그인과 업무 기록에는 외부 계정이 필요하지 않습니다.

더 보기: [사용자 안내](guide/03-user-guide.md) · [업무 홈과 공간](guide/08-workspaces.md) · [Daymark 로고](guide/brand/README.md)

## 구조와 설계

```mermaid
flowchart LR
    Browser["브라우저"] --> Web["Next.js 16 · TypeScript"]
    Web -->|"/api/*"| API["FastAPI · Python 3.12"]
    API -->|"SQLAlchemy · asyncpg"| DB[("PostgreSQL 16")]
```

[공간과 업무 데이터의 관계도](guide/11-data-model.md) · [외부 구성 요소와 라이선스](THIRD_PARTY_NOTICES.md)

- **공간을 권한 경계로 사용합니다.** API에서 공간 참여 역할과 기록 접근을 확인하고, DB는 여러 업무·참여 관계가 같은 공간을 참조하도록 복합 외래 키로 제한합니다. [모델](backend/app/models/workspace.py) · [업무 제약](backend/app/models/space_work.py)
- **기존 설치는 재가입 대신 전환합니다.** Alembic으로 스키마를 업데이트하고, 기존 사용자의 ID와 기록 연결을 유지한 채 PIN 로그인을 아이디·비밀번호로 전환할 수 있습니다. [계정 전환과 복구](guide/07-accounts.md)
- **웹은 같은 주소에서 API를 호출합니다.** Next.js가 `/api/*`를 FastAPI로 프록시합니다. 프론트엔드는 App Router와 기능별 모듈로 구성하고, 공용 UI는 Tailwind CSS와 shadcn/ui를 사용합니다. [프론트엔드 구조](guide/10-frontend.md)

## 로컬에서 실행

**신규 설치용:** Docker Compose와 Python 3.12를 준비하고 저장소 루트에서 실행합니다.

```sh
python3 deploy/init_env.py compose
docker compose config --quiet
docker compose up --build -d
```

1. [웹 최초 설정](http://localhost:14500/setup)에서 새로 생성한 루트 `.env`의 `SETUP_TOKEN`을 사용해 관리자 계정을 만듭니다.
2. [API 상태](http://localhost:14800/health)에서 DB 연결을 확인합니다. Compose 백엔드가 기동할 때 DB 마이그레이션을 실행합니다.
3. 설치를 마치면 `SETUP_TOKEN`만 비우고 다음 기동에 반영합니다. `APP_SECRET`과 비공개 환경 파일은 보존합니다.

Windows의 Python 실행기가 기본인 경우 첫 줄의 `python3` 대신 `py -3.12`를 사용합니다. Docker 없이 실행하려면 [Windows 설치 가이드](guide/01-install.md#windows-로컬-개발-docker-없이)에서 전용 PostgreSQL 클러스터와 `dev.cmd`를 준비하세요. 두 실행 방식은 기본 API 포트를 공유합니다. 기존 설치에는 환경 파일을 재생성하지 말고 [업데이트 전 백업과 복원](guide/05-deploy.md#업데이트-전-백업과-격리-복원)을 먼저 확인하세요.

## 테스트와 참고 문서

- **프론트엔드:** [구조 검사·린트·타입 검사·빌드](guide/10-frontend.md#검사), [업무 홈 브라우저 테스트](frontend/tests/home-dashboard.cjs)
- **백엔드와 연동:** [전용 DB에서 API 테스트·브라우저 통합 검사 실행](guide/06-integrations.md). 운영 또는 개발 DB를 테스트 대상으로 사용하지 않습니다.
- **운영:** [MCP 연결](guide/02-mcp-connect.md) · [관리자 안내](guide/04-admin-guide.md) · [설치·배포·복구 점검표](guide/09-release-checklist.md)

| 경로 | 역할 |
| --- | --- |
| [`frontend/`](frontend/) | Next.js 웹 앱과 브라우저 테스트 |
| [`backend/`](backend/) | FastAPI, MCP 서버, Alembic과 API 테스트 |
| [`deploy/`](deploy/) | 환경 파일 생성, 컨테이너 운영 도구 |
| [`guide/`](guide/) | 설치·사용·운영 가이드 |
