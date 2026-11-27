#!/usr/bin/env bash
set -euo pipefail

# Idempotent helper to provision a dedicated SSH deploy key on the Ubuntu VPS
# for GitHub Actions CI/CD (`.github/workflows/deploy.yml`).

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "${SCRIPT_DIR}/.." && pwd)"

SSH_DIR="${HOME}/.ssh"
KEY_PATH="${SSH_DIR}/toncompute_github_deploy"
PUB_KEY_PATH="${KEY_PATH}.pub"
AUTH_KEYS="${SSH_DIR}/authorized_keys"

mkdir -p "${SSH_DIR}"
chmod 700 "${SSH_DIR}"

if [[ ! -f "${KEY_PATH}" ]]; then
  echo "[ssh] Generating Ed25519 deploy keypair at ${KEY_PATH}..."
  ssh-keygen -t ed25519 -N "" -C "toncompute-github-actions" -f "${KEY_PATH}" >/dev/null
else
  echo "[ssh] Reusing existing deploy keypair at ${KEY_PATH}."
fi

chmod 600 "${KEY_PATH}"
chmod 644 "${PUB_KEY_PATH}"

touch "${AUTH_KEYS}"
chmod 600 "${AUTH_KEYS}"

PUB_KEY_CONTENT="$(tr -d '\r\n' < "${PUB_KEY_PATH}")"
if ! grep -qxF "${PUB_KEY_CONTENT}" "${AUTH_KEYS}"; then
  printf '%s\n' "${PUB_KEY_CONTENT}" >> "${AUTH_KEYS}"
  echo "[ssh] Authorized ${PUB_KEY_PATH} in ${AUTH_KEYS}."
else
  echo "[ssh] Public key already present in ${AUTH_KEYS}."
fi

echo ""
echo "GitHub Actions Secrets (Settings -> Secrets and variables -> Actions):"
echo "  VPS_HOST    = <your-vps-public-ipv4-or-hostname>"
echo "  VPS_USER    = $(id -un)"
echo "  VPS_APP_DIR = ${REPO_ROOT}"
echo "  VPS_PORT    = 22"
echo ""
echo "Display the private key to copy into VPS_SSH_KEY (do not commit to Git):"
echo "  cat ${KEY_PATH}"
