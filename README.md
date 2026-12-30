# CBT KEMPO

Aplikasi **Computer Based Test** untuk SMK dengan tampilan dan alur mirip TKA/ANBK. Backend memakai Rust + Axum + PostgreSQL, frontend memakai Next.js 16 dan React 19.

## Fitur utama

- Tampilan ujian bergaya **TKA/ANBK**: login siswa, konfirmasi token, timer, daftar soal, ragu-ragu, dan kumpulkan jawaban
- **Import bank soal** dari Excel dan Word
- **Edit soal** per mapel, termasuk pratinjau PG dan essay
- **Force Finish** per siswa atau seluruh sesi dari panel proktor
- **Branding & favicon dinamis**: nama sekolah, logo, dan favicon bisa diubah dari panel proktor
- **Manajemen proktor** dan akses pengawas ruangan
- Token ujian global, filter jurusan, serta zona waktu aplikasi (WIB/WITA/WIT)
- **Cek & Update Software via Web** dari tab Pengaturan admin, memakai file `VERSION`
- **Absensi & Kartu** di panel proktor: daftar hadir per mapel dan kartu peserta siap cetak A4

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
