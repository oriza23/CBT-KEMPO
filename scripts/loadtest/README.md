# Load test CBT-KEMPO

Skrip ini hanya untuk **staging atau lokal**. Jangan diarahkan ke produksi saat ujian berlangsung.

## Syarat

1. Pasang [k6](https://grafana.com/docs/k6/latest/set-up/install-k6/).
2. Siapkan akun siswa unik sebanyak target VU. Login siswa mengunci sesi di perangkat lain.
3. Siapkan ujian aktif, `EXAM_ID`, dan token ujian.
4. Salin `students.example.csv` menjadi `students.csv` lalu isi akun staging.

## Menjalankan

Dari root repo:

```bash
k6 run \
  -e BASE_URL=http://127.0.0.1 \
  -e EXAM_ID=ISI_UUID_UJIAN \
  -e EXAM_TOKEN=ISI_TOKEN \
  -e STUDENTS_CSV=scripts/loadtest/students.csv \
  -e TARGET_VUS=20 \
  -e ANSWER_COUNT=8 \
  -e THINK_SECONDS=3 \
  scripts/loadtest/exam-load.k6.js
```

Naikkan `TARGET_VUS` bertahap: 20 → 50 → 80 → 100. Berhenti jika `p(95)` login/soal melewati ambang atau error rate > 2%.

Setelah uji, reset login siswa dari panel proktor bila sesi masih terkunci.
