#!/usr/bin/env bash
# 대상 서버(Docker 또는 Podman)에서 실행: 이미지 load → 스택 기동.
# 사전: COMMANDS.md의 지정 파일이 이 위치에 있고, .env 가 작성되어 있어야 함.
# 엔진 강제 지정:  ENGINE=podman bash load-run.sh
set -euo pipefail
cd "$(cd "$(dirname "$0")" && pwd)"
if (( $# > 1 )) || [[ $# == 1 && $1 != --check ]]; then
  echo "Usage: bash load-run.sh [--check]" >&2
  exit 2
fi

# --- 컨테이너 엔진 자동 감지 (override: ENGINE=podman) ---
ENGINE="${ENGINE:-}"
if [ -z "$ENGINE" ]; then
  if command -v docker >/dev/null 2>&1; then ENGINE=docker
  elif command -v podman >/dev/null 2>&1; then ENGINE=podman
  else echo "ERROR: docker/podman 둘 다 없습니다."; exit 1; fi
fi

echo "[1/4] 설정 및 이미지 확인"
if [ ! -f .env ]; then
  echo "  ERROR: .env 가 없습니다. '.env.prod.example' 를 '.env' 로 복사 후 값을 채우세요."
  echo "         cp .env.prod.example .env && \$EDITOR .env"
  exit 1
fi

archives=()
for image in backend frontend postgres; do
  archive="images/$image.tar.gz"
  if [[ ! -s "$archive" ]]; then archive="images/$image.tar"; fi
  test -s "$archive" || { echo "Missing images/$image.tar.gz or .tar" >&2; exit 1; }
  archives+=("${archive#images/}")
done
if [[ ! -s images/SHA256SUMS ]]; then
  echo "Missing images/SHA256SUMS. Transfer the manifest from the build machine." >&2
  exit 1
fi
# Hash only the three selected files; never accept paths from a transferred manifest.
if ! (cd images && sha256sum -b "${archives[@]}" | cmp -s - SHA256SUMS); then
  echo "Image checksum mismatch. Re-transfer all three archives and SHA256SUMS." >&2
  exit 1
fi
case "$ENGINE" in
  docker) COMPOSE="docker compose" ;;
  podman)
    if podman compose version >/dev/null 2>&1; then
      COMPOSE="podman compose"
    elif command -v podman-compose >/dev/null 2>&1; then
      COMPOSE="podman-compose"
    else
      echo "ERROR: 'podman compose' 또는 'podman-compose' 가 필요합니다."; exit 1
    fi ;;
  *) echo "ENGINE must be docker or podman" >&2; exit 2 ;;
esac
echo "엔진: $ENGINE / compose: $COMPOSE"
$COMPOSE -f docker-compose.prod.yml config >/dev/null
if [[ ${1:-} == --check ]]; then
  echo "Checks passed. No images loaded or services changed."
  exit 0
fi

echo "[2/4] 이미지 load"
for archive in "${archives[@]}"; do
  $ENGINE load -i "images/$archive"
done

echo "[3/4] 스택 (재)기동 — 새 이미지 확실히 반영"
# podman-compose는 'up -d'만으론 갱신 이미지를 반영 못 하므로 down 후 up.
# down 은 컨테이너만 제거(named volume pgdata 보존 → 데이터 유지). 첫 실행이면 no-op.
$COMPOSE -f docker-compose.prod.yml down
$COMPOSE -f docker-compose.prod.yml up -d

echo "[4/4] 상태"
$COMPOSE -f docker-compose.prod.yml ps

echo
echo "헬스체크: 서버의 BACKEND_PORT(기본 14800)에서 /health 확인"
echo "UI·MCP: 이 설치에서 지정한 외부 접속 주소를 사용하세요. 최초 설정은 guide/07-accounts.md를 참고하세요."
