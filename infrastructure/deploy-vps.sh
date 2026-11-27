#!/usr/bin/env bash
set -euo pipefail

# Idempotent production VPS deployment script for TONCompute zkML.
# Checks Docker, Compose, and required secrets in `.env`, installs Nginx site
# configs, brings up the Compose stack, verifies /health, and prints Certbot instructions.

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "${SCRIPT_DIR}/.." && pwd)"
ENV_FILE="${REPO_ROOT}/.env"

NGINX_AVAIL_DIR="/etc/nginx/sites-available"
NGINX_ENABLED_DIR="/etc/nginx/sites-enabled"
FRONTEND_CONF_SRC="${SCRIPT_DIR}/nginx/frontend.conf"
BACKEND_CONF_SRC="${SCRIPT_DIR}/nginx/backend.conf"
FRONTEND_CONF_NAME="toncompute-frontend.conf"
BACKEND_CONF_NAME="toncompute-backend.conf"

if [[ "$(id -u)" -eq 0 ]]; then
  SUDO=""
elif command -v sudo >/dev/null 2>&1; then
  SUDO="sudo"
else
  echo "[error] Root privileges or sudo are required to update /etc/nginx." >&2
  exit 1
fi

require_cmd() {
  if ! command -v "$1" >/dev/null 2>&1; then
    echo "[error] Required command '$1' is not installed or not in PATH." >&2
    exit 1
  fi
}

echo "[1/5] Checking Docker, Docker Compose, and Nginx..."
require_cmd docker
if ! docker compose version >/dev/null 2>&1; then
  echo "[error] Docker Compose v2 plugin ('docker compose') is required." >&2
  exit 1
fi
require_cmd nginx
require_cmd curl

echo "[2/5] Validating production environment file (${ENV_FILE})..."
if [[ ! -f "${ENV_FILE}" ]]; then
  echo "[error] Missing '${ENV_FILE}'. Copy '.env.example' to '.env' and set secrets first." >&2
  exit 1
fi

read_env_var() {
  local key="$1"
  local line
  line="$(grep -E "^[[:space:]]*${key}=" "${ENV_FILE}" | tail -n 1 || true)"
  line="${line#*=}"
  line="${line%$'\r'}"
  # Trim surrounding single or double quotes and outer whitespace
  line="$(printf '%s' "${line}" | sed -e 's/^[[:space:]]*//' -e 's/[[:space:]]*$//' -e 's/^"//' -e 's/"$//' -e "s/^'//" -e "s/'$//")"
  printf '%s' "${line}"
}

for required_var in TELEGRAM_BOT_TOKEN TELEGRAM_WEBHOOK_SECRET ESCROW_CONTRACT_ADDRESS; do
  value="$(read_env_var "${required_var}")"
  if [[ -z "${value}" ]]; then
    echo "[error] '${required_var}' must be non-empty in ${ENV_FILE}." >&2
    exit 1
  fi
done

webhook_secret="$(read_env_var "TELEGRAM_WEBHOOK_SECRET")"
if [[ "${webhook_secret}" == "change-me-to-a-long-random-secret" ]]; then
  echo "[error] Replace placeholder TELEGRAM_WEBHOOK_SECRET in ${ENV_FILE} before deploying." >&2
  exit 1
fi

echo "[3/5] Installing Nginx virtual hosts cleanly..."
${SUDO} mkdir -p "${NGINX_AVAIL_DIR}" "${NGINX_ENABLED_DIR}"
${SUDO} install -m 0644 "${FRONTEND_CONF_SRC}" "${NGINX_AVAIL_DIR}/${FRONTEND_CONF_NAME}"
${SUDO} install -m 0644 "${BACKEND_CONF_SRC}" "${NGINX_AVAIL_DIR}/${BACKEND_CONF_NAME}"
${SUDO} ln -sfn "${NGINX_AVAIL_DIR}/${FRONTEND_CONF_NAME}" "${NGINX_ENABLED_DIR}/${FRONTEND_CONF_NAME}"
${SUDO} ln -sfn "${NGINX_AVAIL_DIR}/${BACKEND_CONF_NAME}" "${NGINX_ENABLED_DIR}/${BACKEND_CONF_NAME}"

${SUDO} nginx -t
${SUDO} systemctl reload nginx || ${SUDO} nginx -s reload

echo "[4/5] Building and starting Docker Compose services..."
(
  cd "${REPO_ROOT}"
  docker compose up -d --build
)

ports_table="$(cd "${REPO_ROOT}" && docker compose ps --format "table {{.Names}}\t{{.Ports}}")"
echo "${ports_table}"
if printf '%s\n' "${ports_table}" | grep -q '0\.0\.0\.0:'; then
  echo "[warn] Detected TONCompute container port published on 0.0.0.0: (Docker NAT bypasses UFW). Bind host ports to 127.0.0.1 only." >&2
  exit 1
fi

echo "[5/5] Verifying backend health check at http://127.0.0.1:5000/health..."
health_ok=0
for attempt in $(seq 1 30); do
  if curl -fsS "http://127.0.0.1:5000/health" >/dev/null 2>&1; then
    health_ok=1
    break
  fi
  sleep 2
done

if [[ "${health_ok}" -ne 1 ]]; then
  echo "[error] Backend failed health check on http://127.0.0.1:5000/health after 60s." >&2
  (cd "${REPO_ROOT}" && docker compose logs --tail=40 backend) || true
  exit 1
fi

echo ""
echo "Deployment complete: backend healthy and Nginx configs loaded."
echo "Next step — obtain TLS certificates over HTTPS:"
echo "  ${SUDO} certbot --nginx -d app.yourdomain.com -d api.yourdomain.com"
