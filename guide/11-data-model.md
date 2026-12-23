# 공간과 업무의 관계 / Workspace data model

프로젝트에 속한 업무를 그 프로젝트 전원에게 공개해야 할까? Daymark에서는 **분류**와 **읽기 권한**을 별도로 저장한다. 예를 들어 결제 프로젝트로 분류한 개인 메모는 본인이 공유하기 전까지 다른 참여자에게 공개되지 않는다.

이 그림은 공간 기반 업무의 주요 테이블만 나타낸다. 이전 계정 기록, 인증, 외부 연동, 감사 로그는 생략했다.

```mermaid
erDiagram
    users ||--o{ memberships : joins
    workspaces ||--o{ memberships : has
    workspaces ||--o{ projects : contains
    memberships ||--o{ work_items : creates
    projects o|--o{ work_items : classifies
    projects o|--o{ work_items : audience
    work_items ||--o| tasks : extends
    work_items ||--o{ record_recipients : shared_with
    memberships ||--o{ record_recipients : receives
    work_items ||--o{ workspace_links : endpoint_a
    work_items ||--o{ workspace_links : endpoint_b
```

- **공간 경계** — `memberships`는 공간과 사용자의 조합을 고유하게 유지한다. `work_items`가 작성자를 참조할 때는 `workspace_id`와 `creator_membership_id`를 함께 검사한다.
- **분류와 공개 범위** — `collection_id`는 정리할 프로젝트다. `visibility`가 `project`인 경우에만 `project_id`에 공유 대상 프로젝트를 둔다. 공간 간 연결은 복합 외래 키로 제한하고, 요청자의 권한은 API에서 별도로 검증한다.
- **원본과 연결** — 완료한 할 일에서 새 업무일지를 작성해도 원본을 덮어쓰지 않는다. 두 항목은 각각 공개 범위를 가지며 `workspace_links`의 두 끝점은 같은 공간에 속한다.

**In brief:** Workspace membership identifies the creator. A project used for filing (`collection_id`) does not grant access. A project audience (`project_id`) applies only to project-visible items. Links connect two items in one workspace without merging their access rules.

모델: [공간과 멤버십](../backend/app/models/workspace.py) · [프로젝트와 팀](../backend/app/models/groups.py) · [업무와 연결](../backend/app/models/space_work.py)
