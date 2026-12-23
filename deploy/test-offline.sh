#!/usr/bin/env bash
# Exercise the distribution scripts without a container engine or real .env.
set -euo pipefail
cd "$(dirname "$0")"
tmp=$(mktemp -d)
trap 'rm -rf -- "$tmp"' EXIT
cp build-save.sh load-run.sh docker-compose.prod.yml "$tmp/"
cd "$tmp"
touch .env
cat >docker <<'MOCK'
#!/usr/bin/env bash
echo "$*" >> "$LOG"
case "$1" in
  save) echo "$2" ;;
  load) gzip -t "$3" ;;
  compose) [[ "$3" = docker-compose.prod.yml ]] ;;
  build|pull) ;;
  *) exit 2 ;;
esac
MOCK
chmod +x docker
export PATH="$PWD:$PATH" LOG="$PWD/calls" ENGINE=docker
[[ $(command -v docker) == "$PWD/docker" ]]
bash build-save.sh >/dev/null
check_rejected() {
  : > "$LOG"
  if bash load-run.sh >result 2>&1 || [[ -s "$LOG" ]]; then
    echo "Expected rejection before engine calls: $1" >&2
    exit 1
  fi
}
cp images/frontend.tar.gz good
echo damaged >> images/frontend.tar.gz
check_rejected corrupted
cp good images/frontend.tar.gz
mv images/SHA256SUMS original
check_rejected missing
head -n 2 original > images/SHA256SUMS
check_rejected incomplete
mv original images/SHA256SUMS
mkdir -p backup
mv images/backend.tar.gz backup/
check_rejected missing-archive
mv backup/backend.tar.gz images/
if bash load-run.sh --typo >result 2>&1 || [[ -s "$LOG" ]]; then exit 1; fi
bash load-run.sh --check >/dev/null
[[ $(wc -l < "$LOG") -eq 1 ]]
grep -qx 'compose -f docker-compose.prod.yml config' "$LOG"
bash load-run.sh >/dev/null
[[ $(grep -c '^load ' "$LOG") -eq 3 ]]
grep -qx 'compose -f docker-compose.prod.yml up -d' "$LOG"
echo 'Offline packaging, rejection, check-only and mock deployment passed.'
