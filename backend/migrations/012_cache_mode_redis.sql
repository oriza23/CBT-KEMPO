-- Mode cache hanya pure | redis. Nilai lama memory dipetakan ke redis.
INSERT INTO app_settings (key, value, updated_at)
VALUES ('cache_mode', 'redis', NOW())
ON CONFLICT (key) DO NOTHING;

UPDATE app_settings
SET value = 'redis', updated_at = NOW()
WHERE key = 'cache_mode' AND value = 'memory';
