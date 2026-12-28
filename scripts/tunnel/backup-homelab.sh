#!/usr/bin/env bash
# @file backup-homelab.sh
# @description Daily online backup for the 24/7 Linux Docker Compose Atlas-Logistics host.
# Takes an atomic SQLite WAL snapshot via `VACUUM INTO`, archives `/app/uploads`, writes a
# SHA-256 manifest, prunes backups older than RETENTION_DAYS (default 14), and optionally
# syncs the backup root to a remote NAS or workstation over rsync.
# @module scripts/tunnel
# @see docs/runbooks/homelab-linux-migration.md

set -euo pipefail

CONTAINER_NAME="${CONTAINER_NAME:-atlas-backend-prod}"
DB_PATH_IN_CONTAINER="${DB_PATH_IN_CONTAINER:-/app/data/prod.db}"
BACKUP_ROOT="${BACKUP_ROOT:-/var/backups/atlas-logistics}"
RETENTION_DAYS="${RETENTION_DAYS:-14}"
RSYNC_TARGET="${RSYNC_TARGET:-}"
STAMP="atlas-backup-$(date -u +%Y-%m-%dT%H-%M-%SZ)"
DEST_DIR="${BACKUP_ROOT}/${STAMP}"
TMP_DB_IN_CONTAINER="/tmp/${STAMP}.db"

if ! [[ "${RETENTION_DAYS}" =~ ^[0-9]+$ ]]; then
  echo "ERROR: RETENTION_DAYS must be a non-negative integer (got '${RETENTION_DAYS}')." >&2
  exit 1
fi

mkdir -p "${DEST_DIR}"

cleanup_remote() {
  docker exec "${CONTAINER_NAME}" rm -f "${TMP_DB_IN_CONTAINER}" >/dev/null 2>&1 || true
}
trap cleanup_remote EXIT

echo "[backup] Taking atomic VACUUM INTO snapshot from ${CONTAINER_NAME}:${DB_PATH_IN_CONTAINER}..."
docker exec -e DB_SRC="${DB_PATH_IN_CONTAINER}" -e DB_DST="${TMP_DB_IN_CONTAINER}" "${CONTAINER_NAME}" \
  node --input-type=module -e '
    import { createClient } from "@libsql/client";
    const client = createClient({ url: `file:${process.env.DB_SRC}` });
    try {
      await client.execute("PRAGMA busy_timeout = 5000;");
      const dst = process.env.DB_DST.replace(/'\''/g, "'\'''\''");
      await client.execute(`VACUUM INTO '\''${dst}'\''`);
    } finally {
      client.close();
    }
  '

docker cp "${CONTAINER_NAME}:${TMP_DB_IN_CONTAINER}" "${DEST_DIR}/prod.db"
cleanup_remote

# Verify SQLite 3 magic header before accepting snapshot
HEADER_CHECK="$(head -c 15 "${DEST_DIR}/prod.db")"
if [[ "${HEADER_CHECK}" != "SQLite format 3" ]]; then
  echo "ERROR: Snapshot header check failed for ${DEST_DIR}/prod.db" >&2
  rm -rf "${DEST_DIR}"
  exit 1
fi

echo "[backup] Archiving /app/uploads from ${CONTAINER_NAME}..."
docker exec "${CONTAINER_NAME}" tar -czf - -C /app uploads > "${DEST_DIR}/uploads.tar.gz"

echo "[backup] Writing SHA-256 manifest..."
(
  cd "${DEST_DIR}"
  sha256sum prod.db uploads.tar.gz > checksums.sha256
)

echo "[backup] Pruning backups older than ${RETENTION_DAYS} days in ${BACKUP_ROOT}..."
find "${BACKUP_ROOT}" -mindepth 1 -maxdepth 1 -type d -name 'atlas-backup-*' -mtime "+${RETENTION_DAYS}" -exec rm -rf {} +

if [[ -n "${RSYNC_TARGET}" ]]; then
  echo "[backup] Syncing ${BACKUP_ROOT}/ -> ${RSYNC_TARGET}/..."
  rsync -az --delete "${BACKUP_ROOT}/" "${RSYNC_TARGET}/"
fi

echo "[backup] Complete: ${DEST_DIR}"
