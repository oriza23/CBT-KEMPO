#!/usr/bin/env bash
set -euo pipefail

export HOME="${HOME:-/root}"
export PATH="/usr/local/bin:$HOME/.cargo/bin:/usr/local/bin:$PATH"

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_DIR="$(cd "${SCRIPT_DIR}/.." && pwd)"
BACKEND_DIR="${PROJECT_DIR}/backend"
FRONTEND_DIR="${PROJECT_DIR}/frontend"
ENV_FILE="${BACKEND_DIR}/.env"
LOG_FILE="/var/log/cbt-update.log"
LOCK_FILE="/var/run/cbt-update.lock"
BRANCH="${CBT_UPDATE_BRANCH:-main}"
# Di luar folder frontend agar cadangan tidak ikut diperiksa saat `next build`.
ROLLBACK_DIR="${PROJECT_DIR}/.update-rollback"
FRONTEND_STOPPED=0
PREV_VERSION=""

mkdir -p "$(dirname "${LOG_FILE}")"
touch "${LOG_FILE}"
exec > >(tee -a "${LOG_FILE}") 2>&1

write_status() {
  printf '\n%s\n' "$1"
}

fail() {
  printf 'Error: %s\n' "$*"
  write_status "FAILED"
  exit 1
}

cleanup() {
  rm -f "${LOCK_FILE}"
}

# >>> rollback-frontend
# Simpan build yang sedang dipakai (hanya jika utuh) sebelum dependensi diganti.
backup_frontend() {
  [[ -f "${FRONTEND_DIR}/.next/BUILD_ID" && -d "${FRONTEND_DIR}/node_modules" ]] || return 0
  rm -rf "${ROLLBACK_DIR}"
  mkdir -p "${ROLLBACK_DIR}"
  mv "${FRONTEND_DIR}/.next" "${ROLLBACK_DIR}/.next"
  mv "${FRONTEND_DIR}/node_modules" "${ROLLBACK_DIR}/node_modules"
}

# Update gagal setelah frontend dimatikan: kembalikan build lama lalu nyalakan lagi.
restore_frontend() {
  [[ "${FRONTEND_STOPPED}" == "1" ]] || return 0
  local item
  for item in .next node_modules; do
    if [[ -d "${ROLLBACK_DIR}/${item}" ]]; then
      rm -rf "${FRONTEND_DIR:?}/${item}"
      mv "${ROLLBACK_DIR}/${item}" "${FRONTEND_DIR}/${item}"
    fi
  done
  if [[ -f "${FRONTEND_DIR}/.next/BUILD_ID" ]]; then
    printf 'Update gagal: frontend versi sebelumnya dinyalakan kembali.\n'
  else
    printf 'PERINGATAN: tidak ada build frontend yang utuh. Jalankan ulang: bash %s/update.sh\n' "${SCRIPT_DIR}"
  fi
  systemctl start cbt-frontend || printf 'PERINGATAN: cbt-frontend gagal dinyalakan.\n'
}
# <<< rollback-frontend

# Panel membaca file VERSION untuk menentukan ada tidaknya pembaruan. Bila update gagal,
# tulis kembali versi lama agar tombol Update tetap aktif untuk dicoba ulang.
restore_version() {
  [[ -n "${PREV_VERSION}" ]] || return 0
  printf '%s\n' "${PREV_VERSION}" > "${PROJECT_DIR}/VERSION"
  printf 'Update gagal: versi tetap tercatat %s.\n' "${PREV_VERSION}"
}

on_error() {
  local exit_code=$?
  if [[ "${exit_code}" -ne 0 ]]; then
    restore_frontend || true
    restore_version || true
    write_status "FAILED"
  fi
  cleanup
  exit "${exit_code}"
}

if [[ -f "${LOCK_FILE}" ]]; then
  existing_pid="$(cat "${LOCK_FILE}" 2>/dev/null || true)"
  if [[ -n "${existing_pid}" ]] && kill -0 "${existing_pid}" 2>/dev/null; then
    printf 'Update lain masih berjalan (PID %s).\n' "${existing_pid}"
    write_status "FAILED"
    exit 1
  fi
fi

printf '%s\n' "$$" > "${LOCK_FILE}"
trap on_error EXIT

: > "${LOG_FILE}"
printf '=== CBT KEMPO update dimulai: %s ===\n' "$(date -Is)"
printf 'Project root: %s\n' "${PROJECT_DIR}"
write_status "RUNNING"

if [[ "${EUID}" -ne 0 ]]; then
  fail "Script update harus dijalankan sebagai root."
fi

[[ -d "${BACKEND_DIR}" ]] || fail "Folder backend tidak ditemukan di ${PROJECT_DIR}"
[[ -d "${FRONTEND_DIR}" ]] || fail "Folder frontend tidak ditemukan di ${PROJECT_DIR}"
[[ -d "${PROJECT_DIR}/.git" ]] || fail "Folder ${PROJECT_DIR} bukan repository git. Clone dari GitHub CBT-KEMPO agar update web bisa berjalan."
[[ -f "${ENV_FILE}" ]] || fail "backend/.env tidak ditemukan"
if ! grep -qE '^REDIS_URL=' "${ENV_FILE}"; then
  printf '\nREDIS_URL=redis://127.0.0.1:6379\n' >> "${ENV_FILE}"
fi

node_version() {
  if ! command -v node >/dev/null 2>&1; then
    printf '0.0.0'
    return
  fi
  node -v | sed 's/^v//'
}

node_meets_next16() {
  local version
  version="$(node_version)"
  [[ "$(printf '%s\n' "22.13.0" "${version}" | sort -V | head -n1)" == "22.13.0" ]]
}

read_installed_package_version() {
  local package_dir="$1"
  node -p "JSON.parse(require('fs').readFileSync('./node_modules/${package_dir}/package.json','utf8')).version"
}

printf '\n==> Memperbarui paket sistem\n'
export DEBIAN_FRONTEND=noninteractive
apt-get update
apt-get upgrade -y

if ! node_meets_next16; then
  printf 'Node.js %s di bawah baseline 22.13, memasang Node.js 22 LTS\n' "$(node -v 2>/dev/null || echo tidak-ada)"
  curl -fsSL https://deb.nodesource.com/setup_22.x | bash -
  apt-get install -y nodejs
  hash -r
fi
node_meets_next16 || fail "Baseline membutuhkan Node.js >= 22.13. Versi saat ini: $(node -v 2>/dev/null || echo tidak ada)"
printf 'Node.js: %s\n' "$(node -v)"

printf '\n==> Memastikan redis-server standby\n'
if ! command -v redis-server >/dev/null 2>&1; then
  apt-get install -y redis-server
fi
systemctl enable --now redis-server
redis-cli ping | grep -q PONG || fail "Redis tidak merespons PING"

read_env_value() {
  local key="$1"
  local file="$2"
  local line
  line="$(grep -E "^${key}=" "${file}" | tail -n1 || true)"
  printf '%s' "${line#*=}"
}

urldecode() {
  local raw="${1//+/ }"
  printf '%b' "${raw//%/\\x}"
}

DATABASE_URL="$(read_env_value "DATABASE_URL" "${ENV_FILE}")"
[[ -n "${DATABASE_URL}" ]] || fail "DATABASE_URL kosong di backend/.env"

without_scheme="${DATABASE_URL#*://}"
userinfo="${without_scheme%%@*}"
hostpart="${without_scheme#*@}"
db_and_query="${hostpart#*/}"
DB_USER="$(urldecode "${userinfo%%:*}")"
if [[ "${userinfo}" == *:* ]]; then
  DB_PASSWORD="$(urldecode "${userinfo#*:}")"
else
  DB_PASSWORD=""
fi
DB_NAME="${db_and_query%%\?*}"
DB_NAME="${DB_NAME%%/*}"
[[ -n "${DB_USER}" && -n "${DB_NAME}" && -n "${DB_PASSWORD}" ]] || fail "DATABASE_URL tidak lengkap"

load_rust_env() {
  if [ -f "$HOME/.cargo/env" ]; then
    # shellcheck disable=SC1091
    source "$HOME/.cargo/env"
  fi
  export PATH="${HOME}/.cargo/bin:/usr/local/bin:${PATH}"
}

printf '\n==> Mengambil kode terbaru dari origin/%s\n' "${BRANCH}"
cd "${PROJECT_DIR}"
git -c "safe.directory=${PROJECT_DIR}" fetch origin "${BRANCH}"
PREV_VERSION="$(cat "${PROJECT_DIR}/VERSION" 2>/dev/null || true)"
git -c "safe.directory=${PROJECT_DIR}" reset --hard "origin/${BRANCH}"
printf 'Kode sekarang: %s\n' "$(git -c "safe.directory=${PROJECT_DIR}" log -1 --pretty='%h %s')"
if [[ -f "${PROJECT_DIR}/VERSION" ]]; then
  printf 'VERSION: %s\n' "$(tr -d '[:space:]' < "${PROJECT_DIR}/VERSION")"
fi

printf '\n==> Menjalankan migrasi database\n'
export PGPASSWORD="${DB_PASSWORD}"
psql -h 127.0.0.1 -U "${DB_USER}" -d "${DB_NAME}" -v ON_ERROR_STOP=1 <<'SQL'
CREATE TABLE IF NOT EXISTS schema_migrations (
    filename TEXT PRIMARY KEY,
    applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
SQL

applied_count="$(psql -h 127.0.0.1 -U "${DB_USER}" -d "${DB_NAME}" -tAc "SELECT COUNT(*) FROM schema_migrations")"
users_exist="$(psql -h 127.0.0.1 -U "${DB_USER}" -d "${DB_NAME}" -tAc "SELECT 1 FROM information_schema.tables WHERE table_schema='public' AND table_name='users'" || true)"

shopt -s nullglob
migrations=("${BACKEND_DIR}/migrations/"*.sql)
shopt -u nullglob
IFS=$'\n' migrations=($(printf '%s\n' "${migrations[@]}" | sort))
unset IFS

if [[ "${applied_count}" == "0" && "${users_exist}" == "1" ]]; then
  printf 'Instalasi lama terdeteksi, menandai migrasi yang sudah ada.\n'
  for migration in "${migrations[@]}"; do
    base="$(basename "${migration}")"
    # 012 harus tetap jalan di instalasi lama agar cache_mode memory dikonversi ke redis.
    if [[ "${base}" == "012_cache_mode_redis.sql" ]]; then
      continue
    fi
    psql -h 127.0.0.1 -U "${DB_USER}" -d "${DB_NAME}" -v ON_ERROR_STOP=1 \
      -c "INSERT INTO schema_migrations (filename) VALUES ('${base}') ON CONFLICT DO NOTHING;"
  done
fi

for migration in "${migrations[@]}"; do
  base="$(basename "${migration}")"
  already="$(psql -h 127.0.0.1 -U "${DB_USER}" -d "${DB_NAME}" -tAc "SELECT 1 FROM schema_migrations WHERE filename='${base}'" || true)"
  if [[ "${already}" == "1" ]]; then
    printf 'Lewati migrasi %s (sudah dijalankan)\n' "${base}"
    continue
  fi

  printf 'Migrasi %s\n' "${base}"
  if psql -h 127.0.0.1 -U "${DB_USER}" -d "${DB_NAME}" -v ON_ERROR_STOP=1 -f "${migration}"; then
    psql -h 127.0.0.1 -U "${DB_USER}" -d "${DB_NAME}" -v ON_ERROR_STOP=1 \
      -c "INSERT INTO schema_migrations (filename) VALUES ('${base}') ON CONFLICT DO NOTHING;"
  else
    printf 'Migrasi %s gagal atau sudah diterapkan, dilanjutkan.\n' "${base}"
  fi
done

printf 'Memastikan questions.correct_answer bertipe TEXT\n'
psql -h 127.0.0.1 -U "${DB_USER}" -d "${DB_NAME}" -v ON_ERROR_STOP=0 \
  -c "ALTER TABLE questions ALTER COLUMN correct_answer TYPE TEXT;" || true

printf '\n==> Build backend release\n'
load_rust_env
cd "${BACKEND_DIR}"
cargo build --release
[[ -x "${BACKEND_DIR}/target/release/cbt-smk-backend" ]] || fail "Binary backend tidak ditemukan setelah build"

printf '\n==> Install dan build frontend\n'
systemctl stop cbt-frontend 2>/dev/null || true
FRONTEND_STOPPED=1
backup_frontend
cd "${FRONTEND_DIR}"
if [[ -f package-lock.json ]]; then
  npm ci || npm install
else
  npm install
fi

expected_next="$(node -p "require('./package.json').dependencies.next")"
expected_react="$(node -p "require('./package.json').dependencies.react")"
installed_next="$(read_installed_package_version next)"
installed_react="$(read_installed_package_version react)"
installed_xlsx="$(read_installed_package_version xlsx)"
[[ "${installed_next}" == "${expected_next}" ]] || fail "Next.js terpasang ${installed_next}, diharapkan ${expected_next}"
[[ "${installed_react}" == "${expected_react}" ]] || fail "React terpasang ${installed_react}, diharapkan ${expected_react}"
[[ "${installed_xlsx}" == "0.20.3" ]] || fail "Paket xlsx terpasang ${installed_xlsx}, diharapkan 0.20.3"
printf 'Stack frontend: Next.js %s, React %s, xlsx %s\n' "${installed_next}" "${installed_react}" "${installed_xlsx}"

rm -rf .next
npm run build
[[ -f "${FRONTEND_DIR}/.next/BUILD_ID" ]] || fail "Build frontend gagal"

printf '\n==> Menyiapkan folder upload gambar dan Nginx /uploads/\n'
UPLOAD_DIR="/var/www/cbt-uploads"
UPLOAD_BACKUP_DIR="/var/backups/cbt-kempo/nginx"

# Folder upload harus ada dan bisa dibaca Nginx (www-data). Idempotent.
prepare_upload_dir() {
  mkdir -p "${UPLOAD_DIR}"
  chmod 755 "${UPLOAD_DIR}"
  find "${UPLOAD_DIR}" -type f -exec chmod 644 {} +
}

# Pasang `location /uploads/` ke SEMUA server aktif (sites-enabled) yang melayani `location /`.
# Sebelumnya hanya file bernama tertentu yang diperiksa, sehingga server aktif lain tidak
# pernah mendapat blok ini dan /uploads/ jatuh ke Next.js (404).
ensure_nginx_uploads_location() {
  local -a targets=()
  local -a modified=()
  local -a backups=()
  local link target conf backup i

  for link in /etc/nginx/sites-enabled/*; do
    [[ -e "${link}" ]] || continue
    target="$(readlink -f "${link}")"
    if grep -qE '^[[:space:]]*location / \{' "${target}"; then
      targets+=("${target}")
    fi
  done
  [[ ${#targets[@]} -gt 0 ]] || fail "Tidak ada konfigurasi Nginx aktif yang melayani location /"

  mkdir -p "${UPLOAD_BACKUP_DIR}"
  for conf in "${targets[@]}"; do
    if grep -qE '^[[:space:]]*location /uploads/ \{' "${conf}"; then
      printf 'location /uploads/ sudah ada di %s\n' "${conf}"
      continue
    fi
    backup="${UPLOAD_BACKUP_DIR}/$(basename "${conf}").$(date +%Y%m%d%H%M%S).bak"
    cp "${conf}" "${backup}"
    python3 "${SCRIPT_DIR}/nginx_add_uploads.py" "${conf}"
    modified+=("${conf}")
    backups+=("${backup}")
    printf 'location /uploads/ ditambahkan ke %s\n' "${conf}"
  done

  # shellcheck disable=SC1091
  source "${SCRIPT_DIR}/nginx_gzip.sh"
  install_nginx_gzip

  if ! nginx -t; then
    # Pulihkan file yang baru diubah agar Nginx tetap bisa dijalankan.
    for i in "${!modified[@]}"; do
      cp "${backups[$i]}" "${modified[$i]}"
    done
    fail "Konfigurasi Nginx tidak valid setelah menambah location /uploads/. File dipulihkan dari ${UPLOAD_BACKUP_DIR}"
  fi
}

# Uji nyata: tulis file probe, minta lewat Nginx, pastikan HTTP 200.
verify_uploads_served() {
  local probe code
  probe="selftest-$(date +%s)-${RANDOM}.txt"
  printf 'ok\n' > "${UPLOAD_DIR}/${probe}"
  chmod 644 "${UPLOAD_DIR}/${probe}"
  code="$(curl -s -o /dev/null -w '%{http_code}' "http://127.0.0.1/uploads/${probe}" || true)"
  rm -f "${UPLOAD_DIR}/${probe}"
  if [[ "${code}" == "200" ]]; then
    printf 'Uji /uploads/ berhasil (HTTP 200).\n'
  else
    printf 'PERINGATAN: uji /uploads/ mengembalikan HTTP %s (diharapkan 200). Periksa %s dan location /uploads/ di Nginx.\n' "${code}" "${UPLOAD_DIR}"
  fi
}

prepare_upload_dir
ensure_nginx_uploads_location
systemctl reload nginx
verify_uploads_served

printf '\n==> Menyiapkan backup database otomatis\n'
mkdir -p /var/backups/cbt-kempo
chmod 700 /var/backups/cbt-kempo
chmod 755 "${SCRIPT_DIR}/backup-db.sh"
cat > /etc/cron.d/cbt-kempo-backup <<EOF
SHELL=/bin/bash
PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin
30 6 * * * root ${SCRIPT_DIR}/backup-db.sh
15 12 * * * root ${SCRIPT_DIR}/backup-db.sh
30 17 * * * root ${SCRIPT_DIR}/backup-db.sh
EOF
chmod 644 /etc/cron.d/cbt-kempo-backup

printf '\n==> Restart service dijadwalkan...\n'
trap - EXIT
rm -rf "${ROLLBACK_DIR}"
cleanup
printf '\n=== CBT KEMPO update selesai: %s ===\n' "$(date -Is)"
write_status "DONE"

# Restart harus terlepas dari cgroup backend. Jika tidak, systemctl restart
# mematikan script ini sebelum status DONE sempat terbaca oleh browser.
if command -v systemd-run >/dev/null 2>&1; then
  systemd-run --no-block --collect --unit="cbt-kempo-restart-$(date +%s)" \
    /bin/bash -c 'sleep 1; systemctl restart cbt-backend cbt-frontend' \
    >/dev/null
else
  nohup bash -c 'sleep 1; systemctl restart cbt-backend cbt-frontend' \
    </dev/null >/dev/null 2>&1 &
  disown || true
fi

exit 0
