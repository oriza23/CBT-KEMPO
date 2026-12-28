-- Token global memakai app_settings.updated_at sebagai waktu rotasi terakhir.
ALTER TABLE app_settings
    ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ DEFAULT NOW();

UPDATE app_settings
SET updated_at = NOW()
WHERE key = 'global_exam_token'
  AND updated_at IS NULL;
