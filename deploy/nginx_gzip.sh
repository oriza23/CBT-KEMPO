# Dipakai install.sh dan update.sh.
# Gzip hanya pelengkap, jadi tidak boleh menggagalkan instalasi atau update.
install_nginx_gzip() {
  local main_conf="${1:-/etc/nginx/nginx.conf}"
  local dest="${2:-/etc/nginx/conf.d/cbt-gzip.conf}"
  local name value

  # Hanya tulis directive yang belum diatur di nginx.conf, karena Nginx menolak duplikat.
  while read -r name value; do
    grep -qE "^[[:space:]]*${name}[[:space:]]" "${main_conf}" && continue
    printf '%s %s;\n' "${name}" "${value}"
  done > "${dest}" <<'EOF'
gzip on
gzip_vary on
gzip_proxied any
gzip_comp_level 5
gzip_min_length 256
gzip_types application/json application/javascript text/css text/plain application/xml text/javascript
EOF

  if ! nginx -t >/dev/null 2>&1; then
    rm -f "${dest}"
    printf 'PERINGATAN: pengaturan gzip tambahan dilewati karena bentrok dengan konfigurasi Nginx server ini.\n'
  fi
}
