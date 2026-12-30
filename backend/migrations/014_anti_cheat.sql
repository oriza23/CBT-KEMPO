ALTER TABLE exam_sessions
    ADD COLUMN IF NOT EXISTS violation_count INT NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS last_violation_reason TEXT,
    ADD COLUMN IF NOT EXISTS last_violation_at TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS is_locked BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN IF NOT EXISTS unlock_count INT NOT NULL DEFAULT 0;

INSERT INTO app_settings (key, value, updated_at)
VALUES ('max_violations', '3', NOW())
ON CONFLICT (key) DO NOTHING;
