# Daymark — 가이드

Daymark 사용·운영 가이드입니다. MCP·GitLab·GitHub·LLM은 선택 사항입니다.

처음 설치한다면 [로컬 설치](01-install.md)를, 기존 설치를 업그레이드한다면 [계정 전환과 복구](07-accounts.md)를 먼저 확인하세요.

## 문서 목록
| 문서 | 대상 | 내용 |
|------|------|------|
| [01-install.md](./01-install.md) | 운영자 | 설치·기동·포트·마이그레이션·백업·중지 |
| [02-mcp-connect.md](./02-mcp-connect.md) | 개발자 | Claude Code에 MCP 연결·사용법·도구 목록·문제해결 |
| [03-user-guide.md](./03-user-guide.md) | 사용자 | 가입/로그인·업무 CRUD·내 계정 |
| [04-admin-guide.md](./04-admin-guide.md) | 관리자 | 대시보드·사용자/권한/토큰 관리·보고서·감사 로그 |
| [05-deploy.md](./05-deploy.md) | 운영자 | 기존 서버 오프라인(이미지 tar) 배포 |
| [06-integrations.md](./06-integrations.md) | 운영자·개발자 | 선택 연동과 테스트 DB 격리 |
| [07-accounts.md](./07-accounts.md) | 사용자·운영자 | 계정 전환·가입 정책·최고관리자 복구 |
| [08-workspaces.md](./08-workspaces.md) | 사용자·운영자 | 공간 전환·초대·할 일 공개 범위·이관 현황 |
| [09-release-checklist.md](./09-release-checklist.md) | 운영자·검증 담당자 | 출시 전 점검·중단 기준·복구 절차 |
| [10-frontend.md](./10-frontend.md) | 개발자 | 기능별 코드 배치, 디자인 시스템, 구조 검사 |
| [11-data-model.md](./11-data-model.md) | 개발자 | 공간·멤버십·프로젝트와 업무 항목의 관계 |

## 한눈에 보기 (로컬 Compose)
- **접속(웹 UI)**: `http://localhost:14500`
- **API/MCP 엔드포인트**: `http://localhost:14800` (헬스 `/health`, 문서 `/docs`, MCP `/mcp`)
- **사용 흐름**: 로그인 → 업무 기록 → 대시보드에서 확인. 외부 도구 연결은 선택입니다.
- [프로젝트 구조와 설계](../README.md#구조와-설계) · [로고와 브랜드 파일](brand/README.md)

> 포트(14500/14800/14999)는 호스트의 기존 점유 포트를 피해 선택된 값이며 `.env`에서 변경 가능합니다.
