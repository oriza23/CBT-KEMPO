-- Mode performa/caching disimpan di app_settings (tabel key-value).
-- Default instalasi baru: redis. Nilai lama memory dikonversi oleh 012.
INSERT INTO app_settings (key, value, updated_at)
VALUES ('cache_mode', 'redis', NOW())
ON CONFLICT (key) DO NOTHING;
