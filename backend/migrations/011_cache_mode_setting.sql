-- Mode performa/caching disimpan di app_settings (tabel key-value).
-- Nilai: pure | memory | redis. Default memory (Turbo In-Memory).
INSERT INTO app_settings (key, value, updated_at)
VALUES ('cache_mode', 'memory')
ON CONFLICT (key) DO NOTHING;
