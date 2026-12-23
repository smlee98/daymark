#!/bin/sh
# 프로덕션 기동: DB 준비 대기 → 마이그레이션 → 서버 실행.
# depends_on(service_healthy)을 무시하는 compose 구현(podman-compose 등)에서도 안전하도록 자체 대기.
set -e

echo "[entrypoint] DB 연결 대기 (db:5432)..."
retries=60
until python -c "import socket; socket.create_connection(('db', 5432), 2)" 2>/dev/null; do
  retries=$((retries - 1))
  if [ "$retries" -le 0 ]; then echo "[entrypoint] DB 연결 시간 초과" >&2; exit 1; fi
  sleep 1
done

echo "[entrypoint] 마이그레이션 적용 (alembic upgrade head)"
alembic upgrade head

# 워커 수는 UVICORN_WORKERS(.env)로 조정. 기본 1. MCP 동시 세션이 많으면 2~4 권장.
# (멀티워커여도 MCP 사용중지 토글은 DB, 안내문은 파일 mtime 재적재로 워커 간 일관성 유지)
WORKERS="${UVICORN_WORKERS:-1}"
echo "[entrypoint] 서버 시작 (uvicorn, workers=${WORKERS})"
exec uvicorn app.main:app --host 0.0.0.0 --port 8000 --workers "${WORKERS}"
