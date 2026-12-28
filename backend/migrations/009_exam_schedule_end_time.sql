-- Indeks untuk pemindaian auto force finish berdasarkan batas akhir mapel.
CREATE INDEX IF NOT EXISTS idx_exams_end_time ON exams (end_time);
