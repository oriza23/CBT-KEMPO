#!/usr/bin/env bash
# Backup database CBT KEMPO ke file .sql.gz bertimestamp.
set -euo pipefail

BACKUP_DIR="${CBT_BACKUP_DIR:-/var/backups/cbt-kempo}"
DB_NAME="${CBT_DB_NAME:-cbt_smk}"
RETENTION_DAYS="${CBT_BACKUP_RETENTION_DAYS:-14}"
LOG_FILE="${CBT_BACKUP_LOG:-/var/log/cbt-db-backup.log}"
LOCK_FILE="/var/run/cbt-db-backup.lock"
STAMP="$(date +%Y%m%d_%H%M%S)"
TARGET="${BACKUP_DIR}/cbt_smk_${STAMP}.sql.gz"

log() {
  printf '%s %s\n' "$(date -Is)" "$*" | tee -a "${LOG_FILE}"
}

fail() {
  log "ERROR: $*"
  exit 1
}

if [[ "${EUID}" -ne 0 ]]; then
  fail "Jalankan sebagai root: sudo bash deploy/backup-db.sh"
fi

command -v pg_dump >/dev/null 2>&1 || fail "pg_dump tidak ditemukan"
command -v gzip >/dev/null 2>&1 || fail "gzip tidak ditemukan"

mkdir -p "${BACKUP_DIR}"
chmod 700 "${BACKUP_DIR}"
touch "${LOG_FILE}"
chmod 600 "${LOG_FILE}"

exec 9>"${LOCK_FILE}"
if ! flock -n 9; then
  fail "Backup lain sedang berjalan"
fi

TMP_FILE="${TARGET}.tmp"
cleanup() {
  rm -f "${TMP_FILE}"
}
trap cleanup EXIT

log "Mulai backup database ${DB_NAME}"
if ! sudo -u postgres pg_dump --no-owner --no-acl --dbname="${DB_NAME}" | gzip -c > "${TMP_FILE}"; then
  fail "pg_dump gagal"
fi

if [[ ! -s "${TMP_FILE}" ]]; then
  fail "File backup kosong"
fi

mv "${TMP_FILE}" "${TARGET}"
chmod 600 "${TARGET}"
trap - EXIT

DELETED=0
while IFS= read -r old_file; do
  rm -f "${old_file}"
  DELETED=$((DELETED + 1))
done < <(find "${BACKUP_DIR}" -type f -name 'cbt_smk_*.sql.gz' -mtime "+${RETENTION_DAYS}" -print)

SIZE="$(du -h "${TARGET}" | awk '{print $1}')"
log "Backup selesai: ${TARGET} (${SIZE}); hapus ${DELETED} file lebih lama dari ${RETENTION_DAYS} hari"
