#!/usr/bin/env bash
set -euo pipefail

# Idempotent Ubuntu VPS (22.04 / 24.04 / 26.04) bootstrap script for TONCompute zkML.
# Installs Docker Engine + Compose plugin from Docker's official APT repo,
# Nginx, UFW firewall, curl, git, and Snap-based Certbot.

if [[ "${EUID:-$(id -u)}" -ne 0 ]]; then
  echo "[error] Please run as root or with sudo: sudo $0" >&2
  exit 1
fi

export DEBIAN_FRONTEND=noninteractive

echo "[1/6] Checking OS compatibility..."
if [[ -f /etc/os-release ]]; then
  # shellcheck disable=SC1091
  source /etc/os-release
else
  echo "[error] /etc/os-release not found; unsupported Linux distribution." >&2
  exit 1
fi

if [[ "${ID:-}" != "ubuntu" ]]; then
  echo "[warn] Detected OS ID '${ID:-unknown}'; this script is designed for Ubuntu 22.04/24.04/26.04." >&2
fi

UBUNTU_SUITE="${UBUNTU_CODENAME:-${VERSION_CODENAME:-}}"
if [[ -z "${UBUNTU_SUITE}" ]]; then
  echo "[error] Could not determine Ubuntu codename from /etc/os-release." >&2
  exit 1
fi

echo "[2/6] Installing base packages, Nginx, UFW, curl, git, and snapd..."
apt-get update -y
apt-get install -y \
  ca-certificates \
  curl \
  git \
  gnupg \
  lsb-release \
  nginx \
  snapd \
  ufw

echo "[3/6] Installing Docker Engine and Docker Compose plugin from Docker APT repository..."
for legacy_pkg in docker.io docker-doc docker-compose docker-compose-v2 podman-docker; do
  if dpkg -s "${legacy_pkg}" >/dev/null 2>&1; then
    apt-get remove -y "${legacy_pkg}" || true
  fi
done

install -m 0755 -d /etc/apt/keyrings
curl -fsSL https://download.docker.com/linux/ubuntu/gpg -o /etc/apt/keyrings/docker.asc
chmod a+r /etc/apt/keyrings/docker.asc

ARCH="$(dpkg --print-architecture)"
cat >/etc/apt/sources.list.d/docker.list <<EOF
deb [arch=${ARCH} signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/ubuntu ${UBUNTU_SUITE} stable
EOF

apt-get update -y
apt-get install -y \
  docker-ce \
  docker-ce-cli \
  containerd.io \
  docker-buildx-plugin \
  docker-compose-plugin

systemctl enable --now docker
systemctl enable --now nginx

TARGET_USER="${SUDO_USER:-${USER:-}}"
ADDED_DOCKER_GROUP=0
if [[ -n "${TARGET_USER}" && "${TARGET_USER}" != "root" ]] && id "${TARGET_USER}" >/dev/null 2>&1; then
  if ! id -nG "${TARGET_USER}" | grep -qw docker; then
    usermod -aG docker "${TARGET_USER}"
    ADDED_DOCKER_GROUP=1
  fi
fi

echo "[4/6] Installing Certbot via Snap (removing any legacy apt certbot)..."
if dpkg -s certbot >/dev/null 2>&1 || dpkg -s python3-certbot-nginx >/dev/null 2>&1; then
  apt-get remove -y certbot python3-certbot-nginx || true
fi

systemctl enable --now snapd.socket >/dev/null 2>&1 || true
if ! snap list core >/dev/null 2>&1; then
  snap install core
else
  snap refresh core || true
fi

if ! snap list certbot >/dev/null 2>&1; then
  snap install --classic certbot
fi
ln -sf /snap/bin/certbot /usr/local/bin/certbot

echo "[5/6] Configuring UFW firewall (OpenSSH first, then Nginx Full)..."
ufw allow OpenSSH
ufw allow 'Nginx Full'
ufw default deny incoming
ufw default allow outgoing
ufw --force enable

echo "[6/6] Installed tool versions:"
docker --version
docker compose version
nginx -v 2>&1
certbot --version

echo ""
echo "Ubuntu VPS bootstrap complete."
if [[ "${ADDED_DOCKER_GROUP}" -eq 1 ]]; then
  echo "IMPORTANT: Added '${TARGET_USER}' to the 'docker' group."
  echo "Log out and log back in (or run 'newgrp docker') before running './infrastructure/deploy-vps.sh' without sudo."
fi
echo "Next steps:"
echo "  1. ./infrastructure/configure-domain.sh <your-domain>"
echo "  2. cp .env.example .env && nano .env"
echo "  3. ./infrastructure/deploy-vps.sh"
