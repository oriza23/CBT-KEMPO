-- Identitas aplikasi & zona waktu (disimpan di app_settings).

INSERT INTO app_settings (key, value)
VALUES
    ('app_title', 'CBT SMK'),
    ('app_subtitle', 'CBT Application'),
    ('app_logo_url', ''),
    ('app_timezone', 'Asia/Makassar')
ON CONFLICT (key) DO NOTHING;