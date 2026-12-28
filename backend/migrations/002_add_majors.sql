-- Pengelompokan jurusan siswa dan kategori mapel ujian.

ALTER TABLE users
    ADD COLUMN IF NOT EXISTS major VARCHAR(20);

ALTER TABLE exams
    ADD COLUMN IF NOT EXISTS category VARCHAR(20) NOT NULL DEFAULT 'normatif';

ALTER TABLE exams
    ADD COLUMN IF NOT EXISTS target_major VARCHAR(20);

ALTER TABLE exams
    DROP CONSTRAINT IF EXISTS exams_category_check;

ALTER TABLE exams
    ADD CONSTRAINT exams_category_check
    CHECK (category IN ('normatif', 'produktif'));

CREATE INDEX IF NOT EXISTS idx_users_major ON users (major);
CREATE INDEX IF NOT EXISTS idx_exams_category ON exams (category);
CREATE INDEX IF NOT EXISTS idx_exams_target_major ON exams (target_major);
