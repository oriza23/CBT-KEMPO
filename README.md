# CBT KEMPO

Aplikasi **Computer Based Test** untuk SMK dengan tampilan dan alur mirip TKA/ANBK. Backend memakai Rust + Axum + PostgreSQL, frontend memakai Next.js 16 dan React 19.

## Fitur utama

- Tampilan ujian bergaya **TKA/ANBK**: login siswa, konfirmasi token, timer, daftar soal, ragu-ragu, dan kumpulkan jawaban
- **Import bank soal** dari Excel dan Word
- **Acak soal & acak jawaban** per mapel: urutan berbeda tiap siswa dan tetap sama setelah refresh; penilaian memakai huruf asli opsi. Opsi seperti "Semua jawaban benar" atau "A dan B benar" membuat soal itu tidak diacak opsinya
- **Edit soal** per mapel, termasuk pratinjau PG dan essay
- **Force Finish** per siswa atau seluruh sesi dari panel proktor
- **Branding & favicon dinamis**: nama sekolah, logo, dan favicon bisa diubah dari panel proktor
- **Manajemen proktor** dan akses pengawas ruangan
- Token ujian global, filter jurusan, serta zona waktu aplikasi (WIB/WITA/WIT)
- **Cek & Update Software via Web** dari tab Pengaturan admin, memakai file `VERSION`
- **Absensi & Kartu** di panel proktor: daftar hadir per mapel dan kartu peserta siap cetak A4
- **Mode Performa & Caching**: Normal (Pure Database) atau Caching by Redis, bisa diganti dari tab Pengaturan tanpa restart layanan
- **Gambar soal terkompresi**: unggahan soal dan logo dikompres otomatis, disimpan sebagai file, dan dimuat lazy di halaman ujian
- **Backup database otomatis**: dump `.sql.gz` bertimestamp di `/var/backups/cbt-kempo`, retensi 14 hari

## Auto-install (Ubuntu / Proxmox LXC)

Jalankan sebagai root di server Ubuntu 22.04 / 24.04+ atau Debian 12+:

```bash
sudo apt install git -y
git clone https://github.com/oriza23/CBT-KEMPO.git && cd CBT-KEMPO && sudo bash deploy/install.sh
```

Setelah selesai, buka:

- Login siswa: `http://IP-SERVER/login`
- Panel proktor: `http://IP-SERVER/proctor`
- Login pengawas: `http://IP-SERVER/supervisor/login`

Akun seed default:

- Proktor: `admin` / `admin123`
- Siswa: `siswa1` / `siswa123`

Ganti password default dan `JWT_SECRET` di `backend/.env` sebelum dipakai di produksi.

## ⚙️ Auto-Tuning Hardware (RAM & CPU)

Saat instalasi pertama (`deploy/install.sh`), sistem otomatis mendeteksi jumlah CPU dan total RAM server untuk menyesuaikan konfigurasi PostgreSQL, pool backend Rust (`DB_MAX_CONNECTIONS`), dan batas memori Node.js (`NODE_OPTIONS`) agar optimal dan hemat RAM.

> **Keuntungan Tambahan:** Kapan pun Anda menambah atau mengurangi RAM/CPU di Proxmox/VPS (misalnya dari 8 GB diturunkan ke 4 GB, atau dinaikkan ke 16 GB), Anda tidak perlu mengedit file konfigurasi satu per satu lagi. Cukup jalankan 1 perintah:
>
> ```bash
> sudo bash /root/CBT-KEMPO/deploy/tune.sh
> ```
>
> Script akan otomatis mendeteksi kapasitas baru, menyesuaikan konfigurasi PostgreSQL, `cbt-backend.service`, dan `cbt-frontend.service`, lalu me-restart layanan yang relevan.

Profil dipilih dari total RAM (`free -m`). Jumlah core CPU ikut dicatat di ringkasan script.

| Profil | Total RAM | `shared_buffers` | `effective_cache_size` | `work_mem` | `maintenance_work_mem` | `max_connections` | Pool backend | Node.js |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 2GB | ≤ 2 GB (≤ 2500 MB) | 256MB | 1GB | 4MB | 64MB | 60 | max 15 / min 2 | `--max-old-space-size=384` |
| 4GB | 3–4 GB (2501–4500 MB) | 512MB | 2GB | 8MB | 128MB | 80 | max 25 / min 4 | `--max-old-space-size=512` |
| 8GB | 5–8 GB (4501–9000 MB) | 1GB | 4GB | 8MB | 128MB | 100 | max 35 / min 5 | `--max-old-space-size=512` |
| 16GB | 9–16 GB (9001–18000 MB) | 2GB | 8GB | 16MB | 256MB | 150 | max 50 / min 8 | `--max-old-space-size=768` |
| 32GB+ | > 16 GB (> 18000 MB) | 4GB | 16GB | 32MB | 512MB | 200 | max 60 / min 10 | `--max-old-space-size=1024` |

## ⚡ Mode Performa & Caching (Normal / Redis)

`redis-server` sudah otomatis terpasang dan siap pakai (*standby*) sejak instalasi pertama via `deploy/install.sh`. Konfigurasinya hemat RAM: hanya mendengarkan `127.0.0.1`, batas memori `256mb`, kebijakan `allkeys-lru`, dan tanpa snapshot RDB maupun AOF. Backend membaca `REDIS_URL=redis://127.0.0.1:6379` ketika mode cache adalah `redis`.

Proktor atau admin dapat mengatur mode performa kapan saja langsung dari tab **Pengaturan** di Panel Proktor, tanpa me-restart service:

- **Normal (Pure Database):** semua data dibaca langsung dari PostgreSQL tanpa cache. Cocok untuk testing atau ujian kecil.
- **Caching by Redis:** memakai `redis-server` untuk cache soal dan token login saat ujian massal. Jika Redis mati, backend tidak error 500; cache dilewati dan data dibaca dari PostgreSQL.

Sebelum mode diterapkan atau cache dibersihkan, panel menampilkan dialog konfirmasi. Peringatan itu mengingatkan agar perubahan tidak dilakukan saat ujian sedang berlangsung, dan menampilkan jumlah siswa yang sedang mengerjakan jika ada.

## Backup database

`deploy/install.sh` dan `deploy/update.sh` memasang cron backup:

- `06:30`, `12:15`, dan `17:30` setiap hari
- File: `/var/backups/cbt-kempo/cbt_smk_YYYYMMDD_HHMMSS.sql.gz`
- Retensi: 14 hari
- Log: `/var/log/cbt-db-backup.log`

Backup manual:

```bash
sudo bash /root/CBT-KEMPO/deploy/backup-db.sh
```

Restore jika diperlukan:

```bash
sudo systemctl stop cbt-backend
gunzip -c /var/backups/cbt-kempo/cbt_smk_YYYYMMDD_HHMMSS.sql.gz | sudo -u postgres psql -d cbt_smk
sudo systemctl start cbt-backend
```

## Struktur proyek

- `backend/` — API Rust (port 8080)
- `frontend/` — Next.js (port 3000)
- `deploy/` — skrip instalasi, systemd, dan Nginx

Nginx di port 80 meneruskan `/api/` ke backend dan `/` ke frontend.

## Pengembangan lokal

```bash
cp backend/.env.example backend/.env
cp frontend/.env.local.example frontend/.env.local

cd backend && cargo run
cd frontend && npm install && npm run dev
```

Salin nilai contoh dari `backend/.env.example` dan `frontend/.env.example`. Jangan commit file `.env` yang berisi password atau secret asli.
