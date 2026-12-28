-- Token ujian global untuk semua ujian aktif.

CREATE TABLE IF NOT EXISTS app_settings (
    key VARCHAR(50) PRIMARY KEY,
    value TEXT NOT NULL,
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

INSERT INTO app_settings (key, value)
VALUES ('global_exam_token', 'SMK2026')
ON CONFLICT DO NOTHING;
