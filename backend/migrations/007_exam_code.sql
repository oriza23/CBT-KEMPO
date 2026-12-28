-- Penghubung impor Excel (mapel) dan Word (naskah soal).

ALTER TABLE exams
    ADD COLUMN IF NOT EXISTS exam_code VARCHAR(30);

CREATE UNIQUE INDEX IF NOT EXISTS idx_exams_exam_code_unique
    ON exams (exam_code)
    WHERE exam_code IS NOT NULL AND BTRIM(exam_code) <> '';