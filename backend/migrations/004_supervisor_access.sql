-- ID login pengawas ruangan per ujian. Nullable agar ujian lama tetap valid.

ALTER TABLE exams
    ADD COLUMN IF NOT EXISTS supervisor_code VARCHAR(30);

CREATE UNIQUE INDEX IF NOT EXISTS idx_exams_supervisor_code
    ON exams (supervisor_code);
