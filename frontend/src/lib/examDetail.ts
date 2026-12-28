import { apiFetch } from "@/src/lib/api";
import type {
  ApiErrorResponse,
  ExamDetail,
  UpdateExamResponse,
  UpdateQuestionResponse,
} from "@/src/types/cbt";
import type { QuestionType } from "@/src/types/cbt";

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

export async function fetchExamDetail(examId: string): Promise<ExamDetail> {
  const response = await apiFetch(`/proctor/exams/${examId}/detail`);
  const body: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    throw new Error(getErrorMessage(body, "Gagal mengambil detail mapel."));
  }
  return body as ExamDetail;
}

export type UpdateExamPayload = {
  title: string;
  target_major: string | null;
  duration_minutes: number;
  start_time: string;
};

export async function updateExamMetadata(
  examId: string,
  payload: UpdateExamPayload,
): Promise<UpdateExamResponse> {
  const response = await apiFetch(`/proctor/exams/${examId}`, {
    method: "PUT",
    body: JSON.stringify(payload),
  });
  const body: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    throw new Error(getErrorMessage(body, "Gagal menyimpan pengaturan mapel."));
  }
  return body as UpdateExamResponse;
}

export type UpdateQuestionPayload = {
  question_type: QuestionType;
  content_html: string;
  option_a: string | null;
  option_b: string | null;
  option_c: string | null;
  option_d: string | null;
  option_e: string | null;
  correct_answer: string | null;
};

export async function updateExamQuestion(
  examId: string,
  questionId: string,
  payload: UpdateQuestionPayload,
): Promise<UpdateQuestionResponse> {
  const response = await apiFetch(
    `/proctor/exams/${examId}/questions/${questionId}`,
    {
      method: "PUT",
      body: JSON.stringify(payload),
    },
  );
  const body: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    throw new Error(getErrorMessage(body, "Gagal menyimpan soal."));
  }
  return body as UpdateQuestionResponse;
}

/** Ubah ISO ke nilai `datetime-local` (zona waktu browser). */
export function toDatetimeLocalInput(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return "";
  }
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export function fromDatetimeLocalInput(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    throw new Error("Waktu mulai ujian tidak valid.");
  }
  return date.toISOString();
}

const IMAGE_MIME = new Set(["image/png", "image/jpeg", "image/webp"]);

export async function readQuestionImageDataUrl(file: File): Promise<string> {
  if (!IMAGE_MIME.has(file.type)) {
    throw new Error("Gambar harus berformat PNG, JPG, atau WEBP.");
  }
  const maxBytes = 2 * 1024 * 1024;
  if (file.size > maxBytes) {
    throw new Error("Ukuran gambar maksimal 2 MB.");
  }
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") {
        resolve(reader.result);
      } else {
        reject(new Error("Gagal membaca file gambar."));
      }
    };
    reader.onerror = () => reject(new Error("Gagal membaca file gambar."));
    reader.readAsDataURL(file);
  });
}

export function appendImageToContentHtml(
  contentHtml: string,
  dataUrl: string,
): string {
  const img = `<p><img src="${dataUrl}" alt="Gambar soal" style="max-width:100%;height:auto;" /></p>`;
  const trimmed = contentHtml.trim();
  return trimmed ? `${trimmed}\n${img}` : img;
}