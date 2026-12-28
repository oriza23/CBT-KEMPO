import { apiFetch } from "@/src/lib/api";
import type { ApiErrorResponse, ExamSummary } from "@/src/types/cbt";

function getErrorMessage(payload: unknown, fallback: string): string {
  if (
    payload &&
    typeof payload === "object" &&
    "message" in payload &&
    typeof (payload as ApiErrorResponse).message === "string"
  ) {
    return (payload as ApiErrorResponse).message;
  }
  return fallback;
}

export async function fetchExamSummaries(): Promise<ExamSummary[]> {
  const response = await apiFetch("/proctor/exams/summary");
  const body: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    throw new Error(getErrorMessage(body, "Gagal memuat daftar mapel."));
  }
  return Array.isArray(body) ? (body as ExamSummary[]) : [];
}

export function formatExamMonitoringLabel(exam: ExamSummary): string {
  const code = exam.exam_code?.trim() || "—";
  const status = exam.is_active ? "Aktif" : "Nonaktif";
  return `${code} ${exam.title} — (${exam.question_count} soal • ${exam.student_count} siswa) — ${status}`;
}