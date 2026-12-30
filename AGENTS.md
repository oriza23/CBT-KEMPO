# Catatan untuk agen AI

## Penomoran versi

Sebelum menaikkan versi, baca angka terakhir di file `VERSION`. Jangan mulai dari `1.0.0` atau menebak nomor baru.

Format: `MAJOR.MINOR.PATCH` (angka ke-1, ke-2, ke-3).

- Update besar: naikkan angka ke-2, lalu set angka ke-3 ke `0`. Contoh: `1.2.0` → `1.3.0`
- Update kecil: naikkan angka ke-3 saja. Contoh: `1.2.0` → `1.2.1`

Update besar mencakup fitur baru, perubahan alur penting, atau perubahan yang terasa oleh pengguna. Update kecil mencakup perbaikan bug, penyesuaian teks, atau perubahan kecil lain.

Setelah menaikkan versi, samakan juga `FALLBACK_VERSION` di `backend/src/handlers/system.rs`.

## Baseline keamanan

Setiap update fitur wajib menjaga patch keamanan yang sudah ada. Jangan downgrade Next.js `16.5.3`, React `19.2.9`, atau mengganti `xlsx` SheetJS `0.20.3` dari CDN. Node.js wajib `>=22.13.0` LTS. Jangan jalankan `npm audit fix --force`. Jika dependensi atau alur auth/upload berubah, selaraskan `frontend/package.json`, lockfile, `deploy/install.sh`, `deploy/update.sh`, dan produksi.
