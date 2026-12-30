# Deployment CBT KEMPO

Script `deploy/install.sh` memasang production stack secara otomatis: pembaruan paket sistem, PostgreSQL, Rust, Node.js 22 LTS (minimal 20.9 untuk Next.js 16), Nginx, migrasi SQL, build backend/frontend, systemd, dan reverse proxy port 80.

Frontend yang dipasang mengikuti `frontend/package.json`: Next.js 16.5.3, React 19.2.9, dan SheetJS xlsx 0.20.3.

## Instalasi

```bash
sudo bash deploy/install.sh
```

Opsional, jika ingin memakai password database sendiri:

```bash
sudo DB_PASSWORD='password-anda' bash deploy/install.sh
```

`deploy/auto-install.sh` memanggil skrip yang sama agar perintah lama tetap berjalan.

Target OS: Ubuntu 22.04 / 24.04+ dan Debian 12+. Setelah selesai, buka `http://IP-SERVER/login`.

## Cek status dan log

```bash
systemctl status cbt-backend cbt-frontend nginx postgresql
journalctl -u cbt-backend -f
journalctl -u cbt-frontend -f
```

File environment backend ada di `backend/.env`.
