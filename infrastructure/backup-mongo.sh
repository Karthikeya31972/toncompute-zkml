#!/usr/bin/env bash
set -euo pipefail

# Idempotent MongoDB backup script for TONCompute zkML Docker Compose stack.
# Writes gzip-compressed archives to ./backups/ with 0600 permissions and prunes
# backups older than 7 days.

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "${SCRIPT_DIR}/.." && pwd)"
BACKUP_DIR="${REPO_ROOT}/backups"
RETENTION_DAYS=7

if ! command -v docker >/dev/null 2>&1; then
  echo "[error] Docker CLI is not installed." >&2
  exit 1
fi
if ! docker compose version >/dev/null 2>&1; then
  echo "[error] Docker Compose v2 plugin ('docker compose') is required." >&2
  exit 1
fi

mkdir -p "${BACKUP_DIR}"
UTC_STAMP="$(date -u +%Y%m%d-%H%M%S)"
ARCHIVE_PATH="${BACKUP_DIR}/mongo-${UTC_STAMP}.archive.gz"
TMP_PATH="${ARCHIVE_PATH}.tmp"

cleanup() {
  rm -f "${TMP_PATH}"
}
trap cleanup EXIT

echo "[backup] Dumping MongoDB from Docker Compose service 'mongo'..."
(
  cd "${REPO_ROOT}"
  docker compose exec -T mongo mongodump --archive --gzip > "${TMP_PATH}"
)

chmod 600 "${TMP_PATH}"
mv "${TMP_PATH}" "${ARCHIVE_PATH}"

echo "[backup] Pruning backups older than ${RETENTION_DAYS} days..."
find "${BACKUP_DIR}" -maxdepth 1 -type f -name 'mongo-*.archive.gz' -mtime +"${RETENTION_DAYS}" -delete

ARCHIVE_SIZE="$(wc -c < "${ARCHIVE_PATH}" | tr -d ' ')"
echo "[backup] Saved ${ARCHIVE_PATH} (${ARCHIVE_SIZE} bytes, mode 600)."
echo ""
echo "Schedule daily backups at 03:00 UTC via crontab -e:"
echo "  CRON_TZ=UTC"
echo "  0 3 * * * cd ${REPO_ROOT} && /usr/bin/env bash infrastructure/backup-mongo.sh >> /var/log/toncompute-mongo-backup.log 2>&1"
