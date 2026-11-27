#!/usr/bin/env bash
set -euo pipefail

# Replaces placeholder domain references (`app.yourdomain.com` / `api.yourdomain.com`
# and local dev URLs in manifest/env files) cleanly across Nginx, deployment scripts,
# TON Connect manifest, and `.env` files without touching third-party URLs.

usage() {
  echo "Usage: $0 <base-domain>" >&2
  echo "Example: $0 toncompute.io" >&2
  exit 1
}

if [[ "$#" -ne 1 ]]; then
  usage
fi

RAW_DOMAIN="$1"
DOMAIN="$(printf '%s' "${RAW_DOMAIN}" | tr '[:upper:]' '[:lower:]')"

if [[ "${DOMAIN}" == *"://"* || "${DOMAIN}" == *"/"* || "${DOMAIN}" == *":"* || "${DOMAIN}" == *" "* ]]; then
  echo "[error] Invalid domain '${RAW_DOMAIN}': pass bare domain without protocol, port, or slash (e.g. toncompute.io)." >&2
  exit 1
fi

if ! printf '%s' "${DOMAIN}" | grep -Eq '^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$'; then
  echo "[error] '${RAW_DOMAIN}' is not a valid domain name (example: toncompute.io)." >&2
  exit 1
fi

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "${SCRIPT_DIR}/.." && pwd)"

APP_HOST="app.${DOMAIN}"
API_HOST="api.${DOMAIN}"

rewrite_in_place() {
  local target="$1"
  local expr="$2"
  local tmp
  tmp="$(mktemp)"
  sed -E "${expr}" "${target}" > "${tmp}"
  if ! cmp -s "${target}" "${tmp}"; then
    cat "${tmp}" > "${target}"
    rm -f "${tmp}"
    return 0
  fi
  rm -f "${tmp}"
  return 1
}

MODIFIED=()

FRONTEND_CONF="infrastructure/nginx/frontend.conf"
if rewrite_in_place "${REPO_ROOT}/${FRONTEND_CONF}" "
  s#^(    server_name )app\.[^;]+;#\1${APP_HOST};#;
  s#app\.yourdomain\.com#${APP_HOST}#g
"; then
  MODIFIED+=("${FRONTEND_CONF}")
fi

BACKEND_CONF="infrastructure/nginx/backend.conf"
if rewrite_in_place "${REPO_ROOT}/${BACKEND_CONF}" "
  s#^(    server_name )api\.[^;]+;#\1${API_HOST};#;
  s#^(.*Access-Control-Allow-Origin \")https://app\.[^\"]+(\".*)#\1https://${APP_HOST}\2#;
  s#app\.yourdomain\.com#${APP_HOST}#g;
  s#api\.yourdomain\.com#${API_HOST}#g
"; then
  MODIFIED+=("${BACKEND_CONF}")
fi

DEPLOY_SH="infrastructure/deploy-vps.sh"
if rewrite_in_place "${REPO_ROOT}/${DEPLOY_SH}" "
  s#(certbot --nginx -d )app\.[^ ]+( -d )api\.[^ ]+#\1${APP_HOST}\2${API_HOST}#;
  s#app\.yourdomain\.com#${APP_HOST}#g;
  s#api\.yourdomain\.com#${API_HOST}#g
"; then
  MODIFIED+=("${DEPLOY_SH}")
fi

MANIFEST_REL="frontend/public/tonconnect-manifest.json"
MANIFEST_PATH="${REPO_ROOT}/${MANIFEST_REL}"
if [[ ! -f "${MANIFEST_PATH}" ]]; then
  echo "[error] Expected file not found: ${MANIFEST_PATH}" >&2
  exit 1
fi
if rewrite_in_place "${MANIFEST_PATH}" "
  s#https?://(127\.0\.0\.1:5173|localhost:3000|app\.[a-z0-9.-]+\.[a-z]{2,})#https://${APP_HOST}#g
"; then
  MODIFIED+=("${MANIFEST_REL}")
fi

for env_rel in ".env.example" ".env"; do
  env_path="${REPO_ROOT}/${env_rel}"
  [[ -f "${env_path}" ]] || continue
  if rewrite_in_place "${env_path}" "
    s#^(FRONTEND_URL=).*#\1https://${APP_HOST}#;
    s#^(TONCONNECT_MANIFEST_URL=).*#\1https://${APP_HOST}/tonconnect-manifest.json#;
    s#^(NEXT_PUBLIC_TONCONNECT_MANIFEST_URL=).*#\1https://${APP_HOST}/tonconnect-manifest.json#;
    s#^(NEXT_PUBLIC_API_URL=).*#\1https://${API_HOST}#;
    s#^(NEXT_PUBLIC_WS_URL=).*#\1wss://${API_HOST}#;
    s#^(WS_URL=).*#\1wss://${API_HOST}#;
    s#app\.yourdomain\.com#${APP_HOST}#g;
    s#api\.yourdomain\.com#${API_HOST}#g
  "; then
    MODIFIED+=("${env_rel}")
  fi
done

echo "Configured domain: ${DOMAIN}"
if [[ "${#MODIFIED[@]}" -eq 0 ]]; then
  echo "No files changed (already configured for ${DOMAIN})."
else
  echo "Updated files:"
  for item in "${MODIFIED[@]}"; do
    echo "  - ${item}"
  done
fi

if command -v git >/dev/null 2>&1 && git -C "${REPO_ROOT}" rev-parse --is-inside-work-tree >/dev/null 2>&1; then
  echo ""
  git -C "${REPO_ROOT}" diff --stat || true
fi

echo ""
echo "Create these DNS A records pointing to your VPS public IPv4 address:"
echo "  Type: A   Name: app   Host: ${APP_HOST}   Value: <YOUR_VPS_IP>   TTL: Auto/300"
echo "  Type: A   Name: api   Host: ${API_HOST}   Value: <YOUR_VPS_IP>   TTL: Auto/300"
echo ""
echo "Verify DNS propagation before requesting TLS certs:"
echo "  dig +short ${APP_HOST} A && dig +short ${API_HOST} A"
