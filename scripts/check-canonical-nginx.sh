#!/bin/bash
# Build the canonical redirect config and ask nginx itself whether it is valid.
# In CI this uses the nginx 1.24 image. Locally it uses that image when Docker
# is available, otherwise the nginx binary on this machine.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
WORK="$(mktemp -d)"
CID=""

cleanup() {
  if [[ -n "$CID" ]]; then
    docker rm -f "$CID" >/dev/null 2>&1 || true
  fi
  rm -rf -- "$WORK"
}
trap cleanup EXIT

use_docker=0
if [[ -n "${CI:-}" ]]; then
  if ! command -v docker >/dev/null 2>&1; then
    echo "В CI нет docker, проверка nginx не запущена." >&2
    exit 1
  fi
  use_docker=1
elif command -v docker >/dev/null 2>&1; then
  use_docker=1
elif ! command -v nginx >/dev/null 2>&1; then
  echo "Нет docker и нет nginx, проверку конфига запустить нельзя." >&2
  exit 1
fi

if [[ "$use_docker" -eq 1 ]]; then
  python3 "$ROOT/scripts/canonical_nginx.py" --fixtures "$WORK" docker
else
  python3 "$ROOT/scripts/canonical_nginx.py" --fixtures "$WORK" local
  # nginx -t opens the listen ports. A non-root run cannot open 80 and 443,
  # so the local check uses high ports. The text of the server blocks is the same.
  for conf in "$WORK"/*.conf; do
    sed -i \
      -e 's/listen 80 default_server;/listen 127.0.0.1:18080 default_server;/' \
      -e 's/listen \[::\]:80;/listen [::]:18080;/' \
      -e 's/listen 443 ssl http2;/listen 127.0.0.1:18443 ssl http2;/g' \
      -e 's/listen 80;/listen 127.0.0.1:18080;/' \
      "$conf"
  done
fi

nginx_test() {
  local conf="$1"
  if [[ "$use_docker" -eq 1 ]]; then
    docker run --rm --entrypoint nginx \
      -v "$conf:/etc/nginx/nginx.conf:ro" \
      -v "$WORK/certs:/etc/nginx/certs:ro" \
      nginx:1.24-alpine -t
  else
    nginx -t -c "$conf"
  fi
}

nginx_test "$WORK/redirect.conf"
nginx_test "$WORK/certbot.conf"
if nginx_test "$WORK/duplicate-default.conf"; then
  echo "nginx принял два default_server, проверка ненадёжна." >&2
  exit 1
fi

if [[ "$use_docker" -ne 1 ]]; then
  echo "nginx -t принял канонический конфиг."
  exit 0
fi

mkdir -p "$WORK/web/.well-known/acme-challenge"
printf 'ok' > "$WORK/web/.well-known/acme-challenge/token"
HTTP_PORT="${STROYKA_NGINX_TEST_HTTP_PORT:-18080}"
HTTPS_PORT="${STROYKA_NGINX_TEST_HTTPS_PORT:-18443}"
CID="$(docker run -d --entrypoint nginx \
  -p "127.0.0.1:${HTTP_PORT}:80" \
  -p "127.0.0.1:${HTTPS_PORT}:443" \
  -v "$WORK/redirect.conf:/etc/nginx/nginx.conf:ro" \
  -v "$WORK/certs:/etc/nginx/certs:ro" \
  -v "$WORK/web:/var/www/html:ro" \
  nginx:1.24-alpine -c /etc/nginx/nginx.conf)"

ready=0
for _ in 1 2 3 4 5 6 7 8 9 10 11 12 13 14 15; do
  code="$(curl -s -o /dev/null -w '%{http_code}' --max-time 1 -H 'Host: example.com' "http://127.0.0.1:${HTTP_PORT}/" || true)"
  if [[ "$code" != "000" && -n "$code" ]]; then
    ready=1
    break
  fi
  sleep 0.3
done
if [[ "$ready" -ne 1 ]]; then
  echo "Проверочный nginx не открыл порт." >&2
  docker logs "$CID" >&2 || true
  exit 1
fi

status="$(curl -sS -o /dev/null -w '%{http_code}' --max-redirs 0 -H 'Host: stroyka26.pro' "http://127.0.0.1:${HTTP_PORT}/")"
location="$(curl -sS -o /dev/null -w '%{redirect_url}' --max-redirs 0 -H 'Host: stroyka26.pro' "http://127.0.0.1:${HTTP_PORT}/")"
[[ "$status" == "301" && "$location" == "https://stroyka26.pro/" ]]

status="$(curl -sS -o /dev/null -w '%{http_code}' --max-redirs 0 -H 'Host: www.stroyka26.pro' "http://127.0.0.1:${HTTP_PORT}/pricing?plan=1")"
location="$(curl -sS -o /dev/null -w '%{redirect_url}' --max-redirs 0 -H 'Host: www.stroyka26.pro' "http://127.0.0.1:${HTTP_PORT}/pricing?plan=1")"
[[ "$status" == "301" && "$location" == "https://stroyka26.pro/pricing?plan=1" ]]

status="$(curl -sS -o /dev/null -w '%{http_code}' --max-redirs 0 -H 'Host: example.com' "http://127.0.0.1:${HTTP_PORT}/")"
[[ "$status" == "500" ]]

acme="$(curl -sS -o /dev/null -w '%{http_code}' --max-redirs 0 -H 'Host: stroyka26.pro' "http://127.0.0.1:${HTTP_PORT}/.well-known/acme-challenge/token")"
[[ "$acme" == "200" ]]

status="$(curl -k -sS -o /dev/null -w '%{http_code}' --max-redirs 0 --resolve "www.stroyka26.pro:${HTTPS_PORT}:127.0.0.1" "https://www.stroyka26.pro:${HTTPS_PORT}/")"
location="$(curl -k -sS -o /dev/null -w '%{redirect_url}' --max-redirs 0 --resolve "www.stroyka26.pro:${HTTPS_PORT}:127.0.0.1" "https://www.stroyka26.pro:${HTTPS_PORT}/")"
[[ "$status" == "301" && "$location" == "https://stroyka26.pro/" ]]

echo "nginx принял канонический конфиг и проверил редиректы."
