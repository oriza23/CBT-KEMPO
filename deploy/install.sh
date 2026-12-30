#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_DIR="$(cd "${SCRIPT_DIR}/.." && pwd)"
BACKEND_DIR="${PROJECT_DIR}/backend"
FRONTEND_DIR="${PROJECT_DIR}/frontend"
ENV_FILE="${BACKEND_DIR}/.env"
ENV_EXAMPLE="${BACKEND_DIR}/.env.example"
BACKEND_PORT="8080"
FRONTEND_PORT="3000"

log() {
  printf '\n==> %s\n' "$*"
}

fail() {
  printf 'Error: %s\n' "$*" >&2
  exit 1
}

require_root() {
  if [[ "${EUID}" -ne 0 ]]; then
    fail "Jalankan script ini sebagai root: sudo bash deploy/install.sh"
  fi
}

require_project_layout() {
  [[ -d "${BACKEND_DIR}" ]] || fail "Folder backend tidak ditemukan di ${PROJECT_DIR}"
  [[ -d "${FRONTEND_DIR}" ]] || fail "Folder frontend tidak ditemukan di ${PROJECT_DIR}"
  [[ -f "${BACKEND_DIR}/Cargo.toml" ]] || fail "backend/Cargo.toml tidak ditemukan"
  [[ -f "${FRONTEND_DIR}/package.json" ]] || fail "frontend/package.json tidak ditemukan"
  [[ -d "${BACKEND_DIR}/migrations" ]] || fail "backend/migrations tidak ditemukan"
}

require_supported_os() {
  [[ -f /etc/os-release ]] || fail "Tidak dapat mendeteksi sistem operasi."
  # shellcheck disable=SC1091
  . /etc/os-release

  case "${ID}" in
    ubuntu)
      if [[ "$(printf '%s\n' "22.04" "${VERSION_ID}" | sort -V | head -n1)" != "22.04" ]]; then
        fail "Ubuntu ${VERSION_ID} tidak didukung. Gunakan Ubuntu 22.04 / 24.04+."
      fi
      ;;
    debian)
      local debian_major="${VERSION_ID%%.*}"
      if (( debian_major < 12 )); then
        fail "Debian ${VERSION_ID} tidak didukung. Gunakan Debian 12+."
      fi
      ;;
    *)
      fail "OS ${PRETTY_NAME:-$ID} tidak didukung. Gunakan Ubuntu 22.04 / 24.04+ atau Debian 12+."
      ;;
  esac
}

urlencode() {
  local raw="$1"
  local encoded=""
  local i char hex
  for (( i = 0; i < ${#raw}; i++ )); do
    char="${raw:i:1}"
    case "${char}" in
      [a-zA-Z0-9.~_-]) encoded+="${char}" ;;
      *)
        printf -v hex '%%%02X' "'${char}"
        encoded+="${hex}"
        ;;
    esac
  done
  printf '%s' "${encoded}"
}

urldecode() {
  local raw="${1//+/ }"
  printf '%b' "${raw//%/\\x}"
}

read_env_value() {
  local key="$1"
  local file="$2"
  local line
  line="$(grep -E "^${key}=" "${file}" | tail -n1 || true)"
  printf '%s' "${line#*=}"
}

parse_database_url() {
  local database_url="$1"
  local without_scheme="${database_url#*://}"
  local userinfo="${without_scheme%%@*}"
  local hostpart="${without_scheme#*@}"
  local db_and_query="${hostpart#*/}"

  DB_USER="$(urldecode "${userinfo%%:*}")"
  if [[ "${userinfo}" == *:* ]]; then
    DB_PASSWORD_EFFECTIVE="$(urldecode "${userinfo#*:}")"
  else
    DB_PASSWORD_EFFECTIVE=""
  fi
  DB_NAME="${db_and_query%%\?*}"
  DB_NAME="${DB_NAME%%/*}"

  [[ -n "${DB_USER}" ]] || fail "User database tidak terbaca dari DATABASE_URL"
  [[ -n "${DB_NAME}" ]] || fail "Nama database tidak terbaca dari DATABASE_URL"
}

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

read_frontend_dep_version() {
  local package_name="$1"
  node -p "require('./package.json').dependencies['${package_name}'] || ''"
}

read_installed_package_version() {
  local package_dir="$1"
  node -p "JSON.parse(require('fs').readFileSync('./node_modules/${package_dir}/package.json','utf8')).version"
}

load_rust_env() {
  if [[ -f "${HOME}/.cargo/env" ]]; then
    # shellcheck disable=SC1091
    . "${HOME}/.cargo/env"
  fi
  export PATH="${HOME}/.cargo/bin:${PATH}"
}

detect_server_ip() {
  local ip=""
  ip="$(hostname -I 2>/dev/null | awk '{print $1}')"
  if [[ -z "${ip}" ]]; then
    ip="$(ip -4 -o addr show scope global 2>/dev/null | awk '{print $4}' | cut -d/ -f1 | head -n1 || true)"
  fi
  if [[ -z "${ip}" ]]; then
    ip="127.0.0.1"
  fi
  printf '%s' "${ip}"
}

install_base_packages() {
  log "Memperbarui indeks paket sistem"
  export DEBIAN_FRONTEND=noninteractive
  apt-get update

  log "Memasang pembaruan paket sistem"
  apt-get upgrade -y

  log "Menginstal dependensi dasar"
  apt-get install -y \
    curl \
    wget \
    git \
    build-essential \
    pkg-config \
    libssl-dev \
    ca-certificates \
    gnupg \
    openssl \
    sudo \
    gzip \
    apt-transport-https \
    redis-server
}

configure_redis_standby() {
  local conf="/etc/redis/redis.conf"
  [[ -f "${conf}" ]] || fail "File ${conf} tidak ditemukan setelah instalasi redis-server"

  set_redis_directive() {
    local key="$1"
    local value="$2"
    if grep -qE "^[[:space:]]*${key}[[:space:]]" "${conf}"; then
      sed -i -E "s|^[[:space:]]*${key}[[:space:]].*|${key} ${value}|" "${conf}"
    else
      printf '%s %s\n' "${key}" "${value}" >> "${conf}"
    fi
  }

  log "Menyetel Redis standby (localhost, maxmemory 256mb, tanpa snapshot)"
  set_redis_directive "bind" "127.0.0.1 -::1"
  set_redis_directive "supervised" "systemd"
  set_redis_directive "maxmemory" "256mb"
  set_redis_directive "maxmemory-policy" "allkeys-lru"
  set_redis_directive "appendonly" "no"
  sed -i -E 's/^[[:space:]]*save[[:space:]]+[0-9].*/# &/' "${conf}"
  if grep -qE '^[[:space:]]*save[[:space:]]+""' "${conf}"; then
    sed -i -E 's|^[[:space:]]*save[[:space:]]+""|save ""|' "${conf}"
  else
    printf 'save ""\n' >> "${conf}"
  fi

  systemctl enable --now redis-server
  systemctl restart redis-server
  redis-cli ping | grep -q PONG || fail "Redis tidak merespons PING setelah konfigurasi"
}

prepare_backend_env() {
  if [[ -f "${ENV_FILE}" ]]; then
    log "backend/.env sudah ada, file tidak ditimpa"
  else
    [[ -f "${ENV_EXAMPLE}" ]] || fail "backend/.env.example tidak ditemukan"
    log "Membuat backend/.env dari .env.example"
    cp "${ENV_EXAMPLE}" "${ENV_FILE}"
    chmod 600 "${ENV_FILE}"
  fi

  local database_url jwt_secret port encoded_password
  local bind_host db_max db_min upload_dir redis_url
  database_url="$(read_env_value "DATABASE_URL" "${ENV_FILE}")"
  jwt_secret="$(read_env_value "JWT_SECRET" "${ENV_FILE}")"
  port="$(read_env_value "PORT" "${ENV_FILE}")"
  bind_host="$(read_env_value "BIND_HOST" "${ENV_FILE}")"
  db_max="$(read_env_value "DB_MAX_CONNECTIONS" "${ENV_FILE}")"
  db_min="$(read_env_value "DB_MIN_CONNECTIONS" "${ENV_FILE}")"
  upload_dir="$(read_env_value "CBT_UPLOAD_DIR" "${ENV_FILE}")"
  redis_url="$(read_env_value "REDIS_URL" "${ENV_FILE}")"

  [[ -n "${database_url}" ]] || fail "DATABASE_URL kosong di ${ENV_FILE}"
  parse_database_url "${database_url}"

  if [[ -n "${DB_PASSWORD:-}" ]]; then
    DB_PASSWORD_EFFECTIVE="${DB_PASSWORD}"
    log "Menggunakan DB_PASSWORD dari environment"
  fi

  [[ -n "${DB_PASSWORD_EFFECTIVE}" ]] || fail "Password database kosong. Isi DATABASE_URL atau set DB_PASSWORD."

  if [[ -z "${jwt_secret}" || "${jwt_secret}" == "ganti-dengan-secret-yang-panjang-dan-acak" ]]; then
    jwt_secret="$(openssl rand -hex 32)"
    log "JWT_SECRET acak dibuat untuk backend/.env"
  fi

  [[ -n "${port}" ]] || port="${BACKEND_PORT}"
  [[ -n "${bind_host}" ]] || bind_host="127.0.0.1"
  [[ -n "${db_max}" ]] || db_max="35"
  [[ -n "${db_min}" ]] || db_min="5"
  [[ -n "${upload_dir}" ]] || upload_dir="/var/www/cbt-uploads"
  [[ -n "${redis_url}" ]] || redis_url="redis://127.0.0.1:6379"
  encoded_password="$(urlencode "${DB_PASSWORD_EFFECTIVE}")"

  cat > "${ENV_FILE}" <<EOF
DATABASE_URL=postgres://${DB_USER}:${encoded_password}@127.0.0.1:5432/${DB_NAME}
JWT_SECRET=${jwt_secret}
PORT=${port}
BIND_HOST=${bind_host}
DB_MAX_CONNECTIONS=${db_max}
DB_MIN_CONNECTIONS=${db_min}
CBT_UPLOAD_DIR=${upload_dir}
REDIS_URL=${redis_url}
EOF
  chmod 600 "${ENV_FILE}"
}

setup_postgresql() {
  log "Menginstal dan mengaktifkan PostgreSQL"
  apt-get install -y postgresql postgresql-contrib postgresql-client
  systemctl enable --now postgresql

  local escaped_password="${DB_PASSWORD_EFFECTIVE//\'/\'\'}"
  local escaped_user="${DB_USER//\'/\'\'}"
  local escaped_db="${DB_NAME//\'/\'\'}"

  if ! sudo -u postgres psql -tAc "SELECT 1 FROM pg_roles WHERE rolname='${escaped_user}'" | grep -q 1; then
    sudo -u postgres psql -v ON_ERROR_STOP=1 -c "CREATE USER \"${DB_USER}\" WITH PASSWORD '${escaped_password}';"
    log "User database ${DB_USER} dibuat"
  else
    sudo -u postgres psql -v ON_ERROR_STOP=1 -c "ALTER USER \"${DB_USER}\" WITH PASSWORD '${escaped_password}';"
    log "User database ${DB_USER} sudah ada, password diselaraskan"
  fi

  if ! sudo -u postgres psql -tAc "SELECT 1 FROM pg_database WHERE datname='${escaped_db}'" | grep -q 1; then
    sudo -u postgres psql -v ON_ERROR_STOP=1 -c "CREATE DATABASE \"${DB_NAME}\" OWNER \"${DB_USER}\";"
    log "Database ${DB_NAME} dibuat"
  else
    log "Database ${DB_NAME} sudah ada"
  fi

  sudo -u postgres psql -v ON_ERROR_STOP=1 -d "${DB_NAME}" -c "GRANT ALL ON SCHEMA public TO \"${DB_USER}\";"
  sudo -u postgres psql -v ON_ERROR_STOP=1 -d "${DB_NAME}" -c "ALTER SCHEMA public OWNER TO \"${DB_USER}\";"
}

install_rust() {
  load_rust_env
  if command -v cargo >/dev/null 2>&1; then
    log "Rust/cargo sudah tersedia: $(cargo -V)"
    return
  fi

  log "Menginstal Rust melalui rustup"
  curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh -s -- -y
  load_rust_env
  command -v cargo >/dev/null 2>&1 || fail "Instalasi Rust gagal, cargo tidak ditemukan"
}

install_nodejs() {
  export PATH="/usr/local/bin:${PATH}"
  hash -r

  if node_meets_next16; then
    log "Node.js sudah tersedia untuk baseline Node 22 LTS: $(node -v)"
    return
  fi

  log "Menginstal Node.js 22 LTS (minimal 22.13)"
  curl -fsSL https://deb.nodesource.com/setup_22.x | bash -
  apt-get install -y nodejs
  hash -r
  node_meets_next16 || fail "Node.js 22.13+ gagal dipasang. Versi saat ini: $(node -v 2>/dev/null || echo tidak ada)"
  log "Node.js terpasang: $(node -v)"
}

install_nginx() {
  log "Menginstal dan mengaktifkan Nginx"
  apt-get install -y nginx
  systemctl enable --now nginx
  mkdir -p /var/www/cbt-uploads
  chmod 755 /var/www/cbt-uploads
}

install_db_backup() {
  log "Menyiapkan backup database otomatis"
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
}

table_exists() {
  local table_name="$1"
  PGPASSWORD="${DB_PASSWORD_EFFECTIVE}" psql \
    -h 127.0.0.1 \
    -U "${DB_USER}" \
    -d "${DB_NAME}" \
    -tAc "SELECT 1 FROM information_schema.tables WHERE table_schema='public' AND table_name='${table_name}'" \
    | grep -q 1
}

run_migrations() {
  log "Menjalankan migrasi SQL ke database ${DB_NAME}"
  local migration
  shopt -s nullglob
  local migrations=("${BACKEND_DIR}/migrations/"*.sql)
  shopt -u nullglob
  (( ${#migrations[@]} > 0 )) || fail "Tidak ada file migrasi di backend/migrations"

  IFS=$'\n' migrations=($(printf '%s\n' "${migrations[@]}" | sort))
  unset IFS

  PGPASSWORD="${DB_PASSWORD_EFFECTIVE}" psql \
    -h 127.0.0.1 \
    -U "${DB_USER}" \
    -d "${DB_NAME}" \
    -v ON_ERROR_STOP=1 \
    -c "CREATE TABLE IF NOT EXISTS schema_migrations (filename TEXT PRIMARY KEY, applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW());"

  local schema_ready=0
  if table_exists "users"; then
    schema_ready=1
    log "Skema inti sudah ada, migrasi lanjutan tetap dijalankan"
  fi

  local applied_count
  applied_count="$(PGPASSWORD="${DB_PASSWORD_EFFECTIVE}" psql \
    -h 127.0.0.1 \
    -U "${DB_USER}" \
    -d "${DB_NAME}" \
    -tAc "SELECT COUNT(*) FROM schema_migrations")"

  if [[ "${applied_count}" == "0" && "${schema_ready}" == "1" ]]; then
    log "Instalasi lama terdeteksi, menandai migrasi lama dan tetap menjalankan 012"
    for migration in "${migrations[@]}"; do
      local base
      base="$(basename "${migration}")"
      if [[ "${base}" == "012_cache_mode_redis.sql" ]]; then
        continue
      fi
      PGPASSWORD="${DB_PASSWORD_EFFECTIVE}" psql \
        -h 127.0.0.1 \
        -U "${DB_USER}" \
        -d "${DB_NAME}" \
        -v ON_ERROR_STOP=1 \
        -c "INSERT INTO schema_migrations (filename) VALUES ('${base}') ON CONFLICT DO NOTHING;"
    done
  fi

  for migration in "${migrations[@]}"; do
    local base
    local already
    base="$(basename "${migration}")"
    already="$(PGPASSWORD="${DB_PASSWORD_EFFECTIVE}" psql \
      -h 127.0.0.1 \
      -U "${DB_USER}" \
      -d "${DB_NAME}" \
      -tAc "SELECT 1 FROM schema_migrations WHERE filename='${base}'" || true)"
    if [[ "${already}" == "1" ]]; then
      log "Lewati ${base} (sudah dijalankan)"
      continue
    fi
    if (( schema_ready == 1 )) && [[ "${base}" == "001_init_schema.sql" ]]; then
      log "Lewati ${base} karena tabel users sudah ada"
      PGPASSWORD="${DB_PASSWORD_EFFECTIVE}" psql \
        -h 127.0.0.1 \
        -U "${DB_USER}" \
        -d "${DB_NAME}" \
        -v ON_ERROR_STOP=1 \
        -c "INSERT INTO schema_migrations (filename) VALUES ('${base}') ON CONFLICT DO NOTHING;"
      continue
    fi

    log "Migrasi ${base}"
    PGPASSWORD="${DB_PASSWORD_EFFECTIVE}" psql \
      -h 127.0.0.1 \
      -U "${DB_USER}" \
      -d "${DB_NAME}" \
      -v ON_ERROR_STOP=1 \
      -f "${migration}"
    PGPASSWORD="${DB_PASSWORD_EFFECTIVE}" psql \
      -h 127.0.0.1 \
      -U "${DB_USER}" \
      -d "${DB_NAME}" \
      -v ON_ERROR_STOP=1 \
      -c "INSERT INTO schema_migrations (filename) VALUES ('${base}') ON CONFLICT DO NOTHING;"
  done

  log "Memastikan kolom questions.correct_answer bertipe TEXT"
  PGPASSWORD="${DB_PASSWORD_EFFECTIVE}" psql \
    -h 127.0.0.1 \
    -U "${DB_USER}" \
    -d "${DB_NAME}" \
    -v ON_ERROR_STOP=1 \
    -c "ALTER TABLE questions ALTER COLUMN correct_answer TYPE TEXT;"
}

build_backend() {
  log "Build backend Rust mode release"
  load_rust_env
  cd "${BACKEND_DIR}"
  cargo build --release
  [[ -x "${BACKEND_DIR}/target/release/cbt-smk-backend" ]] || fail "Binary cbt-smk-backend tidak ditemukan setelah build"
  [[ -x "${BACKEND_DIR}/target/release/seed" ]] || fail "Binary seed tidak ditemukan setelah build"
}

run_seed() {
  log "Menjalankan seed akun default"
  cd "${BACKEND_DIR}"
  ./target/release/seed
}

setup_frontend_env() {
  if [[ ! -f "${FRONTEND_DIR}/.env.production" && ! -f "${FRONTEND_DIR}/.env.local" ]]; then
    if [[ -f "${FRONTEND_DIR}/.env.example" ]]; then
      cp "${FRONTEND_DIR}/.env.example" "${FRONTEND_DIR}/.env.production"
    else
      echo "NEXT_PUBLIC_API_URL=/api" > "${FRONTEND_DIR}/.env.production"
    fi
    log "frontend/.env.production dibuat dengan NEXT_PUBLIC_API_URL=/api"
  fi
}

build_frontend() {
  log "Install dependensi dan build frontend Next.js"
  log "Menghentikan service frontend jika sudah berjalan"
  systemctl stop cbt-frontend 2>/dev/null || true

  cd "${FRONTEND_DIR}"
  export PATH="/usr/local/bin:${PATH}"
  hash -r
  node_meets_next16 || fail "Baseline membutuhkan Node.js >= 22.13. Versi saat ini: $(node -v 2>/dev/null || echo tidak ada)"

  if [[ -f package-lock.json ]]; then
    if ! npm ci; then
      log "npm ci gagal, mencoba npm install"
      npm install
    fi
  else
    npm install
  fi

  verify_frontend_stack

  log "Menghapus folder build lama frontend/.next"
  rm -rf .next
  npm run build
  [[ -f "${FRONTEND_DIR}/.next/BUILD_ID" ]] || fail "Build Next.js gagal, frontend/.next/BUILD_ID tidak ditemukan"
}

verify_frontend_stack() {
  local expected_next expected_react expected_xlsx
  local installed_next installed_react installed_xlsx

  expected_next="$(read_frontend_dep_version next)"
  expected_react="$(read_frontend_dep_version react)"
  expected_xlsx="0.20.3"
  installed_next="$(read_installed_package_version next)"
  installed_react="$(read_installed_package_version react)"
  installed_xlsx="$(read_installed_package_version xlsx)"

  [[ "${installed_next}" == "${expected_next}" ]] || fail "Next.js terpasang ${installed_next}, diharapkan ${expected_next}"
  [[ "${installed_react}" == "${expected_react}" ]] || fail "React terpasang ${installed_react}, diharapkan ${expected_react}"
  [[ "${installed_xlsx}" == "${expected_xlsx}" ]] || fail "Paket xlsx terpasang ${installed_xlsx}, diharapkan ${expected_xlsx} dari CDN SheetJS"
  log "Stack frontend: Next.js ${installed_next}, React ${installed_react}, xlsx ${installed_xlsx}"
}

write_systemd_units() {
  log "Menulis service systemd"
  local npm_bin
  npm_bin="$(command -v npm)"
  [[ -n "${npm_bin}" ]] || fail "npm tidak ditemukan"

  cat > /etc/systemd/system/cbt-backend.service <<EOF
[Unit]
Description=CBT KEMPO Backend (Rust/Axum)
After=network.target postgresql.service redis-server.service
Wants=postgresql.service redis-server.service

[Service]
Type=simple
WorkingDirectory=${BACKEND_DIR}
EnvironmentFile=${ENV_FILE}
ExecStart=${BACKEND_DIR}/target/release/cbt-smk-backend
Restart=always
RestartSec=5
KillSignal=SIGINT
TimeoutStopSec=20
LimitNOFILE=65535

[Install]
WantedBy=multi-user.target
EOF

  cat > /etc/systemd/system/cbt-frontend.service <<EOF
[Unit]
Description=CBT KEMPO Frontend (Next.js)
After=network.target cbt-backend.service
Wants=cbt-backend.service

[Service]
Type=simple
WorkingDirectory=${FRONTEND_DIR}
Environment=NODE_ENV=production
Environment=PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin
ExecStart=${npm_bin} run start -- -p ${FRONTEND_PORT} -H 127.0.0.1
Restart=always
RestartSec=5
TimeoutStopSec=20

[Install]
WantedBy=multi-user.target
EOF
}

write_nginx_config() {
  log "Menulis konfigurasi Nginx"
  cat > /etc/nginx/sites-available/cbt-kempo <<'EOF'
server {
    listen 80;
    listen [::]:80;
    server_name _;

    server_tokens off;
    client_max_body_size 25M;

    add_header X-Frame-Options "SAMEORIGIN" always;
    add_header X-Content-Type-Options "nosniff" always;
    add_header Referrer-Policy "strict-origin-when-cross-origin" always;
    add_header Permissions-Policy "camera=(), microphone=(), geolocation=()" always;
    add_header X-XSS-Protection "0" always;

    location ~ /\. {
        deny all;
        access_log off;
        log_not_found off;
    }

    location ~* \.(env|git|sql|bak)$ {
        deny all;
        access_log off;
        log_not_found off;
    }

    location /api/ {
        proxy_pass http://127.0.0.1:8080/api/;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_hide_header X-Powered-By;
        proxy_read_timeout 60s;
    }

    location /_next/static/ {
        proxy_pass http://127.0.0.1:3000/_next/static/;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_hide_header X-Powered-By;
        expires 365d;
        access_log off;
    }

    location /uploads/ {
        alias /var/www/cbt-uploads/;
        expires 7d;
        add_header Cache-Control "public, max-age=604800, immutable";
        access_log off;
    }

    location / {
        proxy_pass http://127.0.0.1:3000/;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection "upgrade";
        proxy_hide_header X-Powered-By;
        proxy_read_timeout 60s;
    }
}
EOF

  ln -sfn /etc/nginx/sites-available/cbt-kempo /etc/nginx/sites-enabled/cbt-kempo
  rm -f /etc/nginx/sites-enabled/default
  rm -f /etc/nginx/sites-enabled/cbt-smk
  if [[ -f "${SCRIPT_DIR}/nginx-gzip.conf" ]]; then
    cp "${SCRIPT_DIR}/nginx-gzip.conf" /etc/nginx/conf.d/cbt-gzip.conf
  fi
  nginx -t
  systemctl reload nginx
  verify_uploads_served
}

# Uji nyata: tulis file probe, minta lewat Nginx, pastikan HTTP 200 (bukan 404 dari Next.js).
verify_uploads_served() {
  local upload_dir="/var/www/cbt-uploads"
  local probe code
  mkdir -p "${upload_dir}"
  chmod 755 "${upload_dir}"
  probe="selftest-$(date +%s)-${RANDOM}.txt"
  printf 'ok\n' > "${upload_dir}/${probe}"
  chmod 644 "${upload_dir}/${probe}"
  code="$(curl -s -o /dev/null -w '%{http_code}' "http://127.0.0.1/uploads/${probe}" || true)"
  rm -f "${upload_dir}/${probe}"
  if [[ "${code}" == "200" ]]; then
    log "Uji /uploads/ berhasil (HTTP 200)"
  else
    printf 'PERINGATAN: uji /uploads/ mengembalikan HTTP %s (diharapkan 200). Periksa %s dan location /uploads/ di Nginx.\n' "${code}" "${upload_dir}" >&2
  fi
}

enable_services() {
  log "Mengaktifkan service backend dan frontend"
  systemctl daemon-reload
  systemctl enable --now cbt-backend cbt-frontend
  systemctl restart cbt-backend cbt-frontend
}

print_summary() {
  local server_ip
  server_ip="$(detect_server_ip)"

  cat <<EOF

============================================================
 Instalasi CBT KEMPO selesai
============================================================
 IP server              : ${server_ip}
 Login Siswa            : http://${server_ip}/login
 Panel Proktor          : http://${server_ip}/proctor
 Login Pengawas         : http://${server_ip}/supervisor/login
 File environment       : ${ENV_FILE}
 Project root           : ${PROJECT_DIR}

 Akun seed default:
   admin  / admin123
   siswa1 / siswa123

 Backup database        : /var/backups/cbt-kempo (cron 06:30, 12:15, 17:30; retensi 14 hari)

 Status layanan:
EOF
  systemctl --no-pager --full status cbt-backend cbt-frontend nginx postgresql redis-server || true
  cat <<'EOF'

 Cek log:
   journalctl -u cbt-backend -f
   journalctl -u cbt-frontend -f
============================================================
EOF
}

main() {
  require_root
  require_supported_os
  require_project_layout

  log "Project root terdeteksi: ${PROJECT_DIR}"

  install_base_packages
  configure_redis_standby
  prepare_backend_env
  setup_postgresql
  install_rust
  install_nodejs
  install_nginx
  run_migrations
  build_backend
  run_seed
  setup_frontend_env
  build_frontend
  write_systemd_units
  write_nginx_config
  enable_services
  log "Menyetel PostgreSQL, pool backend, dan Node.js sesuai hardware"
  bash "${SCRIPT_DIR}/tune.sh"
  install_db_backup
  print_summary
}

main "$@"
