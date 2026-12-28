-- Simpan password asli peserta agar kartu ujian dapat mencetak kredensial login.
-- Login tetap memakai password_hash.

ALTER TABLE users ADD COLUMN IF NOT EXISTS plain_password TEXT;
