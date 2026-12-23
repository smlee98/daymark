#!/usr/bin/env bash
# 빌드 머신에서 실행: 이미지 빌드 → deploy/images/*.tar.gz 로 저장.
# 산출물(deploy/COMMANDS.md에 명시한 파일)을 대상 서버로 옮긴 뒤 load-run.sh 실행.
# Podman 호환: 'localhost/' 접두 태그로 저장(짧은 이름의 docker.io 오해석 방지).
set -euo pipefail

HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$HERE/.." && pwd)"
OUT="$HERE/images"
mkdir -p "$OUT"

ENGINE="${ENGINE:-docker}"   # 빌드는 보통 docker. ENGINE=podman 도 가능.

echo "[1/4] backend 이미지 빌드"
$ENGINE build -t localhost/work-manager-backend:latest "$ROOT/backend"

echo "[2/4] frontend 이미지 빌드 (BACKEND_INTERNAL_URL 베이크)"
$ENGINE build -t localhost/work-manager-frontend:latest \
  --build-arg BACKEND_INTERNAL_URL=http://backend:8000 "$ROOT/frontend"

echo "[3/4] postgres 이미지 준비"
$ENGINE pull postgres:16-alpine

echo "[4/4] 이미지 저장 (gzip)"
rm -f "$OUT/SHA256SUMS"
$ENGINE save localhost/work-manager-backend:latest  | gzip > "$OUT/backend.tar.gz"
$ENGINE save localhost/work-manager-frontend:latest | gzip > "$OUT/frontend.tar.gz"
$ENGINE save postgres:16-alpine                     | gzip > "$OUT/postgres.tar.gz"
(cd "$OUT" && sha256sum -b backend.tar.gz frontend.tar.gz postgres.tar.gz > SHA256SUMS.tmp && mv SHA256SUMS.tmp SHA256SUMS)

echo
echo "완료. 저장된 이미지:"
ls -lh "$OUT"
echo
echo "다음: deploy/COMMANDS.md에 명시한 파일을 대상 서버로 복사 → 서버에서 'bash load-run.sh' 실행"
