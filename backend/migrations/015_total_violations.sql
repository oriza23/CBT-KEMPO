-- Riwayat kumulatif: tidak ikut di-reset saat kunci dibuka.
ALTER TABLE exam_sessions
    ADD COLUMN IF NOT EXISTS total_violations INT NOT NULL DEFAULT 0;

UPDATE exam_sessions
SET total_violations = violation_count
WHERE total_violations < violation_count;
