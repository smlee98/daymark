# 프론트엔드 구조와 컴포넌트 배치

새 코드는 **해당 기능 가까이** 둡니다. 다른 기능에서도 쓰이고 업무 규칙에 의존하지 않을 때만 공용 코드로 옮깁니다. 아직 쓰지 않는 레이어를 미리 만들지 않습니다.

| 위치 (`frontend/` 기준) | 책임 | 예시 |
|---|---|---|
| `app/` | 공개 경로, 레이아웃, 메타데이터와 화면 진입 | `(auth)/login`, `(main)/workspaces`, `admin/users/[id]` |
| `features/<기능>/components/` | 해당 기능의 화면, 목록, 폼과 사용자 상호작용 | [업무 홈](../frontend/features/workspace/components/workspace-home.tsx) |
| `features/<기능>/hooks/` | 조회·상태·브라우저 저장과 같은 동작 | [할 일 보기·필터](../frontend/features/task/hooks/use-task-views.ts) |
| `features/<기능>/api/` | API 경로, 요청 본문, 응답 타입 | [할 일 요청](../frontend/features/task/api/tasks.ts), [SCM 이슈 요청](../frontend/features/scm/api/issue-api.ts) |
| `features/<기능>/lib/` | 화면 없이 사용할 수 있는 모델·검증·변환 | [기존 업무 이전 검토](../frontend/features/workspace/lib/legacy-review.ts) |
| `components/ui/` | shadcn/ui 레지스트리 컴포넌트 | Button, Input, Alert, Select, Dialog |
| `components/shared/` · `components/layout/` | 공용 표시 패턴 · 화면 골격과 메뉴 조합 | Pager, AccountStatus · AppShell |
| `hooks/` · `lib/` | 공용 훅 · API 클라이언트, 날짜, URL 등 공통 코드 | useMe, useFeatures, useSpaceList, api, cn |
| `providers/` | 상태를 소유할 범위와 생명주기 | [업무 공간 쿼리 캐시](../frontend/providers/workspace-query-provider.tsx) |

## 업무 탐색

- `/workspaces`와 호환 주소 `/dashboard?tab=…`는 같은 WorkspaceScreen을 렌더링합니다. [메뉴와 URL 해석](../frontend/features/workspace/lib/work-navigation.ts), [계정 기록 주소](../frontend/lib/workspace-navigation.ts), [공통 화면](../frontend/features/workspace/components/workspace-manager.tsx)을 함께 확인합니다.
- 메뉴는 업무 종류를, 본문 탭은 조회 범위를 선택합니다. 계정 기록의 `space`는 돌아갈 위치일 뿐 공유 권한이 아닙니다. 공간 일지 달력에서 계정용 API를 호출하지 않습니다. 기록 이전은 설정에서만 확정합니다.

## 변경 시 지킬 기준

- 파일은 `kebab-case`, 컴포넌트는 `PascalCase`, 훅은 `use...`로 명명합니다. TS 모듈은 `@/`로 가져옵니다. 이전 경로를 유지하기 위한 재수출 파일은 두지 않습니다.
- `(auth)`, `(main)`은 URL에 포함되지 않습니다. 라우트는 서버 컴포넌트를 기본으로 하고, 브라우저 상태가 필요한 화면 진입점에만 `"use client"`를 선언합니다. 그 아래로 가져온 일반 컴포넌트도 클라이언트에서 실행됩니다.
- 화면은 기능들을 조합할 수 있지만 공용 UI·공용 훅·공용 라이브러리는 기능 모듈이나 라우트를 가져오지 않습니다. 업무별 요청은 공통 [API 클라이언트](../frontend/lib/api.ts)를 사용해 인증 변경 검사와 오류 처리를 유지합니다.
- 업무 공간의 쿼리 캐시는 계정 기준으로 다시 생성합니다. 공간이나 역할 변경 시 상태 초기화, 게스트의 제한된 접근, 이전 업무 주소와 복귀 경로를 보존합니다. 필터 저장이 차단돼도 메모리에서 업무를 계속할 수 있어야 합니다.
- 제품 색상·서체는 [globals.css](../frontend/app/globals.css)의 CSS 변수와 `@theme inline`에서 관리합니다. Tailwind CSS 4는 CSS 우선 설정을 사용하므로 `tailwind.config.ts`를 만들지 않습니다. Pretendard와 IBM Plex Sans는 패키지에서 로컬로 제공합니다.
- 화면 모드는 [초기 스크립트](../frontend/lib/theme.ts)가 첫 렌더링 전에 적용합니다. [ThemeSync와 ThemeToggle](../frontend/components/shared/theme-toggle.tsx)이 기기 설정과 탭 간 변경을 반영합니다. 명시적으로 선택한 값만 브라우저의 `wm:theme`에 저장합니다. Dialog 등 포털에도 적용되도록 테마 변수는 `html`에서 정의합니다.
- 업무·관리 본문은 `wm-content wm-rails`로 남은 너비를 모두 채웁니다. 가로 여백은 화면 폭에 따라 16/24/32px입니다. 폼과 Dialog만 읽기 좋은 폭으로 제한합니다. 조작 요소의 테두리는 `--border`, 화면 구조를 나누는 1px 선은 `--line`, 사선 구분대는 `wm-stripe`를 사용합니다.
- [shadcn 설정](../frontend/components.json)은 `radix-nova`입니다. `components/ui`에는 공식 CLI로 생성한 원본만 둡니다. 원본 파일을 직접 편집하지 않습니다. 비순정 구현이면 제품 동작을 밖으로 분리하고 공식 생성본으로 교체합니다. 공용 조합은 `components/shared`, 업무 전용 조합은 `features`, 색·서체는 CSS 토큰에서 관리합니다. [공식 스킬](https://ui.shadcn.com/docs/skills)과 Radix 문서를 우선 확인하고 ReUI 등 외부 예제는 원본을 덮어쓰지 않도록 조합을 참고합니다. 선택 필드는 [FieldSelect](../frontend/components/shared/field-select.tsx), 모달은 [Dialog](../frontend/components/ui/dialog.tsx)를 사용합니다. 새 컴포넌트는 frontend에서 `npm exec -- shadcn add button --dry-run`처럼 변경 내역을 먼저 확인합니다.
- 업무와 설치 관리의 [탐색 레이아웃](../frontend/components/layout/navigation.tsx)은 shadcn [Sidebar](https://ui.shadcn.com/docs/components/radix/sidebar)와 모바일 Sheet를 조합합니다. 데스크톱은 기본 240px, 아이콘 보기 64px입니다. 모바일 Sheet는 중첩 모달과 메뉴 이동 후 포커스를 별도로 처리합니다.
- 순정 Sidebar가 설치하는 `hooks/use-mobile.ts`는 초기 화면 너비를 effect에서 읽습니다. 생성 파일을 직접 수정하지 않도록 이 파일에만 ESLint `react-hooks/set-state-in-effect`를 제외했습니다. 레지스트리에서 해당 초기화가 바뀌면 예외를 제거합니다.
- 데스크톱 콘텐츠는 [PageScroll](../frontend/components/layout/page-scroll.tsx) 안에서 남은 높이를 채웁니다. 업무 홈의 각 패널은 PanelScroll, 긴 업무 목록과 칸반 열은 ScrollArea를 사용합니다. [desktop.css](../frontend/components/layout/desktop.css)에서 좁거나 낮은 화면의 단일 흐름과 Radix의 내부 너비를 관리합니다. 빈 화면은 따로 뷰포트 높이를 계산하지 말고 남은 영역에 Empty를 배치합니다.
- 설정은 현재 공간의 `view=settings`에서 열고, 계정과 연동 가이드에는 `section=account`, `section=guide`를 사용합니다. 새 링크는 `settingsHref`로 만들며 기존 `/account`와 `/dashboard?tab=guide` 주소도 유지합니다.
- 검색 실행에는 [Command](https://ui.shadcn.com/docs/components/radix/command)를 씁니다. 공간 검색은 본문 일치까지 서버에서 판정하므로 `shouldFilter={false}`로 응답 순서와 결과를 보존합니다. 공간 전환은 공간 이름만 로컬에서 필터링합니다. 패널 전환에는 Tabs, 같은 목록의 조건 선택에는 ToggleGroup 기반 ViewFilter를 씁니다.
- **업무 캘린더 디자인 기준**: [shadcn-ui-big-calendar](https://github.com/list-jonas/shadcn-ui-big-calendar)와 [데모](https://shadcn-ui-big-calendar.vercel.app/)의 일정 중심 구성과 탐색 방식을 참고합니다. 원본 패키지·CSS를 복제하지 않고 순정 shadcn Calendar에 업무용 셀과 도구 모음을 조합합니다. 폼의 작은 날짜 선택기와 구분합니다.
  - 할 일·공간 업무일지·계정 기록 모두 기간 이동과 월/주/일/목록 전환, 전체 너비의 월요일 시작 7열 그리드를 공유합니다. 별도 빈 상세 열에 너비를 미리 할당하지 않습니다.
  - 날짜 칸에 제목이 보이는 일정 막대를 배치합니다. 연속 일정은 주 경계에서 나누고, 넘치는 건수는 그날 전체를 여는 동작으로 연결합니다. 좁은 화면은 읽기 어려운 제목 대신 날짜와 건수, 날짜별 목록을 제공합니다.
  - 오늘은 채운 날짜 숫자, 선택일은 옅은 면과 윤곽선으로 구분합니다. 색·타이포·구분선은 공통 테마의 라이트·다크 모드 토큰을 따릅니다. 시각 데이터가 없는 업무에 가짜 시간표나 시간 단위 이동 동작을 만들지 않습니다.
- 업무·저장소·Git 연결은 [LinkCandidates와 LinkActions](../frontend/components/shared/link-candidates.tsx)를 사용합니다. Command에서 검색·선택하고 별도 버튼으로 확정합니다. 검색 조건이 바뀌면 선택을 지우고 취소 시 원래 버튼으로 포커스를 돌려줍니다. 목록은 기본으로 표시하고, 서로 다른 목록을 오갈 때는 Tabs를 사용합니다.
- 단순 확인에는 [useConfirmation](../frontend/components/shared/confirmation.tsx)을 사용합니다. 작업을 소유한 컴포넌트에 `{dialog}`를 한 번 렌더링하고, `await ask(메시지)`가 참일 때만 변경을 요청합니다. Esc·취소·계정 전환·화면 종료는 승인으로 처리하지 않습니다. 입력이 필요한 경우에는 Dialog와 레이블이 있는 입력란을 사용합니다.
- 목록의 첫 로딩과 빈 결과는 [ListLoading·EmptyList](../frontend/components/shared/list-state.tsx)로 구분합니다. 설정 변경 성공은 [SuccessNotice](../frontend/components/shared/success-notice.tsx), 실패는 Alert로 알립니다. 입력 오류는 해당 필드의 `aria-invalid`와 `aria-describedby`로 연결합니다.
- Node.js 24 권장. frontend에서 `npm ci`, `npm run test:architecture`, `npm run lint`, `npm run build`를 실행합니다. Next.js 16 빌드는 ESLint를 대신 실행하지 않습니다.

## 검사

업무 홈 대시보드는 [격리 화면 검사](../frontend/tests/home-dashboard.cjs)로 검증합니다. 일반 배포 빌드와 Playwright를 준비하고 [브라우저 회귀 검사](06-integrations.md)와 동일한 환경 변수로 `node tests/home-dashboard.cjs`와 `node tests/workspaces.cjs`를 실행하세요. 전자는 요약의 한국 시간 날짜 경계·마감·목표 계산·게스트·조회 오류를, 후자는 전체 업무와 전용 메뉴의 동작을 검사합니다.

`frontend/`에서 아래 명령을 실행합니다. 빌드는 개발 서버와 산출물을 공유하지 않는 작업본에서 진행합니다.

```sh
npm run test:architecture
npm run lint -- --max-warnings=0
npx tsc --noEmit --incremental false
npm run build
```

구조 검사는 파일명, 공용 폴더의 의존 방향, import 별칭과 경로 대소문자를 확인합니다. 동작은 별도 [브라우저 회귀 검사](06-integrations.md)로 검증합니다. 특히 모달 닫기와 포커스 복귀, 좁은 화면, 계정 전환을 확인합니다.
