#!/usr/bin/env bash
# Deteksi CPU/RAM lalu terapkan profil tuning PostgreSQL, pool backend, dan Node.js.
set -euo pipefail

log() {
  printf '\n==> %s\n' "$*"
}

fail() {
  printf 'Error: %s\n' "$*" >&2
  exit 1
}

require_root() {
  if [[ "${EUID}" -ne 0 ]]; then
    fail "Jalankan script ini sebagai root: sudo bash deploy/tune.sh"
  fi
}

detect_hardware() {
  CPU_CORES="$(nproc)"
  RAM_MB="$(free -m | awk '/^Mem:/{print $2}')"
  [[ "${CPU_CORES}" =~ ^[0-9]+$ ]] || fail "Gagal membaca jumlah CPU"
  [[ "${RAM_MB}" =~ ^[0-9]+$ ]] || fail "Gagal membaca total RAM"
}

select_profile() {
  if (( RAM_MB <= 2500 )); then
    PROFILE_NAME="2GB"
    PG_SHARED_BUFFERS="256MB"
    PG_EFFECTIVE_CACHE="1GB"
    PG_WORK_MEM="4MB"
    PG_MAINT_MEM="64MB"
    PG_MAX_CONN="60"
    DB_MAX_CONNECTIONS="15"
    DB_MIN_CONNECTIONS="2"
    NODE_MAX_MB="384"
  elif (( RAM_MB <= 4500 )); then
    PROFILE_NAME="4GB"
    PG_SHARED_BUFFERS="512MB"
    PG_EFFECTIVE_CACHE="2GB"
    PG_WORK_MEM="8MB"
    PG_MAINT_MEM="128MB"
    PG_MAX_CONN="80"
    DB_MAX_CONNECTIONS="25"
    DB_MIN_CONNECTIONS="4"
    NODE_MAX_MB="512"
  elif (( RAM_MB <= 9000 )); then
    PROFILE_NAME="8GB"
    PG_SHARED_BUFFERS="1GB"
    PG_EFFECTIVE_CACHE="4GB"
    PG_WORK_MEM="8MB"
    PG_MAINT_MEM="128MB"
    PG_MAX_CONN="100"
    DB_MAX_CONNECTIONS="35"
    DB_MIN_CONNECTIONS="5"
    NODE_MAX_MB="512"
  elif (( RAM_MB <= 18000 )); then
    PROFILE_NAME="16GB"
    PG_SHARED_BUFFERS="2GB"
    PG_EFFECTIVE_CACHE="8GB"
    PG_WORK_MEM="16MB"
    PG_MAINT_MEM="256MB"
    PG_MAX_CONN="150"
    DB_MAX_CONNECTIONS="50"
    DB_MIN_CONNECTIONS="8"
    NODE_MAX_MB="768"
  else
    PROFILE_NAME="32GB+"
    PG_SHARED_BUFFERS="4GB"
    PG_EFFECTIVE_CACHE="16GB"
    PG_WORK_MEM="32MB"
    PG_MAINT_MEM="512MB"
    PG_MAX_CONN="200"
    DB_MAX_CONNECTIONS="60"
    DB_MIN_CONNECTIONS="10"
    NODE_MAX_MB="1024"
  fi
}

set_pg_conf_value() {
  local file="$1"
  local key="$2"
  local value="$3"

  if grep -qE "^[[:space:]]*#?[[:space:]]*${key}[[:space:]]*=" "${file}"; then
    sed -i -E "0,/^[[:space:]]*#?[[:space:]]*${key}[[:space:]]*=.*/s|^[[:space:]]*#?[[:space:]]*${key}[[:space:]]*=.*|${key} = ${value}|" "${file}"
  else
    printf '\n%s = %s\n' "${key}" "${value}" >> "${file}"
  fi
}

upsert_unit_line() {
  local file="$1"
  local match="$2"
  local line="$3"

  if grep -qE "${match}" "${file}"; then
    sed -i -E "s|${match}.*|${line}|" "${file}"
  elif grep -qE '^\[Install\]' "${file}"; then
    sed -i "/^\[Install\]/i ${line}\n" "${file}"
  else
    printf '%s\n' "${line}" >> "${file}"
  fi
}

tune_postgresql() {
  local conf
  local found=0

  shopt -s nullglob
  for conf in /etc/postgresql/*/main/postgresql.conf; do
    found=1
    log "Menyetel PostgreSQL: ${conf}"
    set_pg_conf_value "${conf}" "shared_buffers" "${PG_SHARED_BUFFERS}"
    set_pg_conf_value "${conf}" "effective_cache_size" "${PG_EFFECTIVE_CACHE}"
    set_pg_conf_value "${conf}" "work_mem" "${PG_WORK_MEM}"
    set_pg_conf_value "${conf}" "maintenance_work_mem" "${PG_MAINT_MEM}"
    set_pg_conf_value "${conf}" "max_connections" "${PG_MAX_CONN}"
  done
  shopt -u nullglob

  if (( found == 0 )); then
    fail "File postgresql.conf tidak ditemukan di /etc/postgresql/*/main/"
  fi
}

tune_backend_unit() {
  local unit="/etc/systemd/system/cbt-backend.service"
  [[ -f "${unit}" ]] || return 0

  log "Menyetel ${unit}"
  upsert_unit_line "${unit}" '^Environment="DB_MAX_CONNECTIONS=' "Environment=\"DB_MAX_CONNECTIONS=${DB_MAX_CONNECTIONS}\""
  upsert_unit_line "${unit}" '^Environment="DB_MIN_CONNECTIONS=' "Environment=\"DB_MIN_CONNECTIONS=${DB_MIN_CONNECTIONS}\""
  upsert_unit_line "${unit}" '^LimitNOFILE=' "LimitNOFILE=65535"
}

tune_frontend_unit() {
  local unit="/etc/systemd/system/cbt-frontend.service"
  [[ -f "${unit}" ]] || return 0

  log "Menyetel ${unit}"
  upsert_unit_line "${unit}" '^Environment="NODE_OPTIONS=' "Environment=\"NODE_OPTIONS=--max-old-space-size=${NODE_MAX_MB}\""
}

reload_services() {
  systemctl daemon-reload

  if systemctl list-unit-files postgresql.service >/dev/null 2>&1 && systemctl cat postgresql.service >/dev/null 2>&1; then
    log "Restart postgresql"
    systemctl restart postgresql
  fi

  if systemctl cat cbt-backend.service >/dev/null 2>&1; then
    log "Restart cbt-backend"
    systemctl restart cbt-backend
  fi

  if systemctl cat cbt-frontend.service >/dev/null 2>&1; then
    log "Restart cbt-frontend"
    systemctl restart cbt-frontend
  fi
}

print_summary() {
  cat <<EOF

============================================================
 CBT-KEMPO auto-tuning selesai
============================================================
 Profil terdeteksi     : ${PROFILE_NAME}
 Total CPU             : ${CPU_CORES} core
 Total RAM             : ${RAM_MB} MB

 PostgreSQL
   shared_buffers      : ${PG_SHARED_BUFFERS}
   effective_cache_size: ${PG_EFFECTIVE_CACHE}
   work_mem            : ${PG_WORK_MEM}
   maintenance_work_mem: ${PG_MAINT_MEM}
   max_connections     : ${PG_MAX_CONN}

 Backend pool
   DB_MAX_CONNECTIONS  : ${DB_MAX_CONNECTIONS}
   DB_MIN_CONNECTIONS  : ${DB_MIN_CONNECTIONS}
   LimitNOFILE         : 65535

 Frontend Node.js
   NODE_OPTIONS        : --max-old-space-size=${NODE_MAX_MB}
============================================================
EOF
}

main() {
  require_root
  detect_hardware
  select_profile
  log "Profil ${PROFILE_NAME} dipilih untuk ${CPU_CORES} CPU / ${RAM_MB} MB RAM"
  tune_postgresql
  tune_backend_unit
  tune_frontend_unit
  reload_services
  print_summary
}

main "$@"
