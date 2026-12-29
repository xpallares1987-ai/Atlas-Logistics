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
EXPECTED_UID_GID="${EXPECTED_UID_GID:-1000:1000}"
STRICT_OWNERSHIP="${STRICT_OWNERSHIP:-false}"
STAMP="atlas-backup-$(date -u +%Y-%m-%dT%H-%M-%SZ)"
DEST_DIR="${BACKUP_ROOT}/${STAMP}"
TMP_DB_IN_CONTAINER="/tmp/${STAMP}.db"

if ! [[ "${RETENTION_DAYS}" =~ ^[0-9]+$ ]]; then
  echo "ERROR: RETENTION_DAYS must be a non-negative integer (got '${RETENTION_DAYS}')." >&2
  exit 1
fi

check_ownership() {
  local target="$1"
  local actual
  actual="$(docker exec "${CONTAINER_NAME}" stat -c '%u:%g' "${target}" 2>/dev/null || echo "unknown")"
  if [[ "${actual}" != "${EXPECTED_UID_GID}" ]]; then
    echo "[backup] WARN: ${target} owner is '${actual}' (expected '${EXPECTED_UID_GID}')." >&2
    if [[ "${STRICT_OWNERSHIP}" == "true" ]]; then
      echo "ERROR: Aborting because STRICT_OWNERSHIP=true." >&2
      exit 1
    fi
  else
    echo "[backup] Ownership OK: ${target} (${actual})"
  fi
}

mkdir -p "${DEST_DIR}"

cleanup_remote() {
  docker exec "${CONTAINER_NAME}" rm -f "${TMP_DB_IN_CONTAINER}" >/dev/null 2>&1 || true
}
trap cleanup_remote EXIT

check_ownership "/app/data"
check_ownership "/app/uploads"

echo "[backup] Taking atomic VACUUM INTO snapshot and running PRAGMA integrity_check on ${CONTAINER_NAME}:${DB_PATH_IN_CONTAINER}..."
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
    const snap = createClient({ url: `file:${process.env.DB_DST}` });
    try {
      const res = await snap.execute("PRAGMA integrity_check;");
      const rows = res.rows.map((r) => String(Object.values(r)[0] ?? ""));
      if (rows.length !== 1 || rows[0] !== "ok") {
        console.error(`ERROR: PRAGMA integrity_check failed: ${rows.join("; ")}`);
        process.exit(1);
      }
    } finally {
      snap.close();
    }
  '

CONTAINER_SHA="$(docker exec "${CONTAINER_NAME}" sha256sum "${TMP_DB_IN_CONTAINER}" | awk '{print $1}')"
docker cp "${CONTAINER_NAME}:${TMP_DB_IN_CONTAINER}" "${DEST_DIR}/prod.db"
cleanup_remote

# Verify SQLite 3 magic header and copy fidelity before accepting snapshot
HEADER_CHECK="$(head -c 15 "${DEST_DIR}/prod.db")"
if [[ "${HEADER_CHECK}" != "SQLite format 3" ]]; then
  echo "ERROR: Snapshot header check failed for ${DEST_DIR}/prod.db" >&2
  rm -rf "${DEST_DIR}"
  exit 1
fi
HOST_SHA="$(sha256sum "${DEST_DIR}/prod.db" | awk '{print $1}')"
if [[ "${HOST_SHA}" != "${CONTAINER_SHA}" ]]; then
  echo "ERROR: Snapshot SHA-256 mismatch after docker cp (container=${CONTAINER_SHA}, host=${HOST_SHA})" >&2
  rm -rf "${DEST_DIR}"
  exit 1
fi

echo "[backup] Archiving /app/uploads from ${CONTAINER_NAME}..."
docker exec "${CONTAINER_NAME}" tar -czf - -C /app uploads > "${DEST_DIR}/uploads.tar.gz"
tar -tzf "${DEST_DIR}/uploads.tar.gz" >/dev/null

echo "[backup] Writing and verifying SHA-256 manifest..."
(
  cd "${DEST_DIR}"
  sha256sum prod.db uploads.tar.gz > checksums.sha256
  sha256sum -c checksums.sha256
)

echo "[backup] Pruning backups older than ${RETENTION_DAYS} days in ${BACKUP_ROOT}..."
find "${BACKUP_ROOT}" -mindepth 1 -maxdepth 1 -type d -name 'atlas-backup-*' -mtime "+${RETENTION_DAYS}" -exec rm -rf {} +

if [[ -n "${RSYNC_TARGET}" ]]; then
  echo "[backup] Syncing ${BACKUP_ROOT}/ -> ${RSYNC_TARGET}/..."
  rsync -az --delete "${BACKUP_ROOT}/" "${RSYNC_TARGET}/"
fi

echo "[backup] Complete: ${DEST_DIR}"
