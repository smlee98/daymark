# 05. 서버 배포와 운영 인계

인터넷이 제한된 서버에 **이미지**를 반입해 실행합니다. [오프라인 배포](../deploy/README.md)에서 빌드·반입·설정·기동 순서와 명령을 확인하세요. 기존 설치는 아래 절차로 먼저 복구 지점을 준비합니다. 로컬 개발 서버는 [개발 설치](01-install.md)를 따릅니다.

| 설치 유형 | 기동 전 | 기동 직후 |
|---|---|---|
| 신규 | 새 설치용 설정, 포트·주소, 비밀값 보관, 초기 관리자 방식 확인 | 최초 관리자 생성, 로그인·한글 업무 작성, 재기동 후 저장 확인 |
| 기존 | 쓰기 중지, 백업·복원 시험, 버전·엔진·Compose 프로젝트·볼륨 확인 | 로그인·권한·기존 기록과 이관 대조, 이상 없을 때만 쓰기 재개 |

## 업데이트 전 백업과 격리 복원

1. 유지보수 시간과 복구 담당자를 정하고 사용자 쓰기, 외부 유입, 예약 작업을 중단합니다. 전환 대상 DB·볼륨과 기존 배포 버전을 기록하세요.
2. DB 덤프 외에 **기존 이미지 묶음, Compose 파일, 기존 `.env`와 `APP_SECRET`, MCP 안내문을 보관하는 `appdata` 볼륨**을 별도 보호 경로에 보관합니다. 기본 안내문 경로는 컨테이너의 `/data/mcp_guide.txt`, `/data/mcp_guide_git.txt`입니다. DB 덤프에는 안내문이 들어가지 않습니다. 저장 경로나 볼륨이 변경된 설치는 실제 구성을 따릅니다.
3. 원본과 분리된 PostgreSQL 16과 앱을 준비해 덤프를 복원합니다. 같은 `APP_SECRET`을 사용하되, 실제 외부 발송·예약은 끕니다. 로그인·권한·기록 표본을 확인하고 그 복원본에서 업그레이드와 [이관 대조](08-workspaces.md)를 먼저 시험합니다.
4. 검사에 성공한 버전으로만 운영 업데이트를 진행합니다. 기존 `.env`와 엔진·Compose 프로젝트·볼륨을 그대로 사용합니다. 마이그레이션은 기동 시 적용되므로 기존 DB를 그대로 둔 채 이미지 파일만 되돌리는 것을 복구 절차로 삼지 않습니다.

### PostgreSQL 덤프와 복원 예시

아래 Bash 명령은 대상 서버의 배포 폴더에서 실행합니다. 예시의 `docker compose`는 배포에 사용한 것과 같은 명령이어야 합니다. 소스 Compose 개발 스택을 보관할 때는 저장소 루트에서 `-f docker-compose.prod.yml`만 제거합니다. 백업 경로는 저장 공간과 접근 권한을 확인한 보호 위치로 바꾸세요.

```bash
set -eu
umask 077
backup_dir="$HOME/work-manager-$(date +%Y%m%d-%H%M%S)"
mkdir -- "$backup_dir"
backup="$backup_dir/database.dump"
docker compose -f docker-compose.prod.yml exec -T db sh -c 'pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Fc' > "$backup.partial"
docker compose -f docker-compose.prod.yml exec -T db pg_restore --exit-on-error -f /dev/null < "$backup.partial"
mv -- "$backup.partial" "$backup"
```

위 검사는 덤프를 읽을 수 있는지 확인할 뿐 복원 결과를 검증하지 않습니다. 별도 테스트 호스트에 PostgreSQL 클라이언트와 복원용 역할을 준비하고 `RESTORE_HOST`, `RESTORE_PORT`, `RESTORE_USER`, `backup`에 검증 환경의 값을 지정합니다. **설치 DB의 주소를 지정하지 않으며** 아래 새 DB가 이미 있으면 명령을 중단합니다.

```bash
set -eu
: "${RESTORE_HOST:?격리 호스트 지정}" "${RESTORE_PORT:?격리 포트 지정}" "${RESTORE_USER:?복원 전용 역할 지정}" "${backup:?덤프 파일 경로 지정}"
createdb -h "$RESTORE_HOST" -p "$RESTORE_PORT" -U "$RESTORE_USER" restore_test
pg_restore -h "$RESTORE_HOST" -p "$RESTORE_PORT" -U "$RESTORE_USER" --exit-on-error --single-transaction --no-owner --no-privileges -d restore_test "$backup"
```

복원본의 스키마 리비전, 계정·공간·업무 건수, 표본 ID와 비공개 범위를 원본과 비교합니다. 로그인이나 권한 검증 없이 정상 복구로 판정하지 않습니다.

## 운영 인계

- **기본 확인:** 실제 주소에서 로그인·업무 작성, API 헬스와 재기동 후 저장 상태를 확인합니다. 미사용 연동 없이도 기본 업무를 할 수 있어야 합니다.
- **공개 범위:** HTTPS 프록시를 거친 클라이언트 접속을 확인합니다. 내부 포트와 DB는 외부에서 접근할 수 없어야 합니다. [원격 MCP](02-mcp-connect.md)는 필요한 설치에서만 제공합니다.
- **담당자와 증거:** 설치·검증·복구 담당자, 설치 버전, DB 리비전, 이미지 체크섬, 검사 결과와 백업 식별자를 [출시 전 점검표](09-release-checklist.md)에 남깁니다. 비밀값·개인정보는 넣지 않습니다.
- **중단 조건:** 로그인·권한·데이터 대조 실패, 복원 시험 실패 또는 필수 검사 미확인이면 배포하지 않습니다. 장애 시 원본을 덮어쓰지 말고 [중단 및 복구 기준](09-release-checklist.md#중단-및-복구)을 따릅니다. 정상 중지·재생성에도 볼륨 삭제 옵션은 사용하지 않습니다.
