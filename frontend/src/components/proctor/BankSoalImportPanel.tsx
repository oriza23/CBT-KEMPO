"use client";

import { useCallback, useEffect, useState, type DragEvent } from "react";
import Link from "next/link";
import {
  Download,
  FileText,
  FileUp,
  Pencil,
  RefreshCw,
  Trash2,
  X,
} from "lucide-react";

import { apiFetch } from "@/src/lib/api";
import ShuffleToggles, {
  type ShuffleSettings,
} from "@/src/components/proctor/ShuffleToggles";
import { scheduleEffectTask } from "@/src/lib/scheduleEffect";
import {
  downloadExcelBankTemplate,
  getExcelBankWarnings,
  parseExcelBankFile,
  type ParsedExcelBank,
} from "@/src/lib/excelBankImport";
import {
  parseWordBankFile,
  type ParsedWordBank,
} from "@/src/lib/wordBankImport";
import { cleanQuestionHtml } from "@/src/lib/questionHtml";
import { downloadWordBankTemplate } from "@/src/lib/wordBankTemplate";
import { useAppSettings } from "@/src/components/AppSettingsProvider";
import { fetchExamSummaries } from "@/src/lib/examSummaries";
import { formatLocalTime } from "@/src/lib/settings";
import type {
  ApiErrorResponse,
  DeleteExamResponse,
  ExamSummary,
  ExcelImportSummary,
  WordImportSummary,
} from "@/src/types/cbt";

export type BankSoalImportPanelProps = {
  /** Jika diisi, tabel mapel mengikuti data dari parent (sinkron tab Monitoring). */
  examSummaries?: ExamSummary[];
  isLoadingExamSummaries?: boolean;
  isRefreshingExamSummaries?: boolean;
  onRefreshExamSummaries?: (silent?: boolean) => Promise<void>;
};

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

export default function BankSoalImportPanel({
  examSummaries: controlledSummaries,
  isLoadingExamSummaries: controlledLoading,
  isRefreshingExamSummaries: controlledRefreshing,
  onRefreshExamSummaries,
}: BankSoalImportPanelProps = {}) {
  const isControlled = controlledSummaries !== undefined;
  const { settings } = useAppSettings();
  const [excelPreview, setExcelPreview] = useState<ParsedExcelBank | null>(null);
  const [excelWarnings, setExcelWarnings] = useState<string[]>([]);
  const [excelFileName, setExcelFileName] = useState<string | null>(null);
  const [wordPreview, setWordPreview] = useState<ParsedWordBank | null>(null);
  const [wordFileName, setWordFileName] = useState<string | null>(null);

  const [excelDragging, setExcelDragging] = useState(false);
  const [wordDragging, setWordDragging] = useState(false);

  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [isSavingExcel, setIsSavingExcel] = useState(false);
  const [importShuffle, setImportShuffle] = useState<ShuffleSettings>({
    shuffle_questions: true,
    shuffle_options: true,
  });
  const [savingShuffleId, setSavingShuffleId] = useState<string | null>(null);
  const [isSavingWord, setIsSavingWord] = useState(false);
  const [isDownloadingWordTemplate, setIsDownloadingWordTemplate] =
    useState(false);

  const [examSummaries, setExamSummaries] = useState<ExamSummary[]>([]);
  const [isLoadingSummaries, setIsLoadingSummaries] = useState(true);
  const [isRefreshingSummaries, setIsRefreshingSummaries] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<ExamSummary | null>(null);
  const [isDeletingExam, setIsDeletingExam] = useState(false);

  const loadExamSummaries = useCallback(
    async (silent = false) => {
      if (onRefreshExamSummaries) {
        await onRefreshExamSummaries(silent);
        return;
      }

      if (!silent) {
        setIsLoadingSummaries(true);
      } else {
        setIsRefreshingSummaries(true);
      }
      try {
        setExamSummaries(await fetchExamSummaries());
      } catch (caught) {
        setError(
          caught instanceof Error && caught.message.trim()
            ? caught.message
            : "Gagal memuat daftar mapel.",
        );
      } finally {
        setIsLoadingSummaries(false);
        setIsRefreshingSummaries(false);
      }
    },
    [onRefreshExamSummaries],
  );

  useEffect(() => {
    if (!isControlled) {
      return scheduleEffectTask(() => {
        void loadExamSummaries();
      });
    }
  }, [isControlled, loadExamSummaries]);

  const examSummariesList = controlledSummaries ?? examSummaries;
  const isLoadingSummariesView =
    controlledLoading ?? isLoadingSummaries;
  const isRefreshingSummariesView =
    controlledRefreshing ?? isRefreshingSummaries;

  async function handleDownloadWordTemplate() {
    setError(null);
    setIsDownloadingWordTemplate(true);
    try {
      await downloadWordBankTemplate();
    } catch {
      setError("Gagal membuat template Word. Coba lagi.");
    } finally {
      setIsDownloadingWordTemplate(false);
    }
  }

  async function handleExcelFile(file: File) {
    setError(null);
    setSuccess(null);
    if (!file.name.toLowerCase().endsWith(".xlsx")) {
      setError("File Excel harus berformat .xlsx.");
      setExcelPreview(null);
      setExcelWarnings([]);
      setExcelFileName(null);
      return;
    }

    try {
      const buffer = await file.arrayBuffer();
      const parsed = parseExcelBankFile(buffer, settings.app_timezone);
      setExcelPreview(parsed);
      setExcelWarnings(getExcelBankWarnings(parsed));
      setExcelFileName(file.name);
    } catch (caught) {
      setExcelPreview(null);
      setExcelWarnings([]);
      setExcelFileName(file.name);
      setError(
        caught instanceof Error ? caught.message : "Gagal membaca file Excel.",
      );
    }
  }

  async function handleWordFile(file: File) {
    setError(null);
    setSuccess(null);
    if (!file.name.toLowerCase().endsWith(".docx")) {
      setError("File Word harus berformat .docx.");
      setWordPreview(null);
      setWordFileName(null);
      return;
    }

    try {
      const parsed = await parseWordBankFile(file);
      setWordPreview(parsed);
      setWordFileName(file.name);
    } catch (caught) {
      setWordPreview(null);
      setWordFileName(file.name);
      setError(
        caught instanceof Error ? caught.message : "Gagal membaca file Word.",
      );
    }
  }

  function handleExcelDrop(event: DragEvent<HTMLLabelElement>) {
    event.preventDefault();
    setExcelDragging(false);
    const file = event.dataTransfer.files[0];
    if (file) void handleExcelFile(file);
  }

  function handleWordDrop(event: DragEvent<HTMLLabelElement>) {
    event.preventDefault();
    setWordDragging(false);
    const file = event.dataTransfer.files[0];
    if (file) void handleWordFile(file);
  }

  async function handleSaveExcel() {
    if (!excelPreview) {
      setError("Unggah dan periksa file Excel terlebih dahulu.");
      return;
    }

    setIsSavingExcel(true);
    setError(null);
    setSuccess(null);

    try {
      const response = await apiFetch("/proctor/import/excel-data", {
        method: "POST",
        body: JSON.stringify({
          exams: excelPreview.exams,
          students: excelPreview.students,
          answer_keys: excelPreview.answer_keys,
          ...importShuffle,
        }),
      });
      const body: unknown = await response.json().catch(() => null);
      if (!response.ok) {
        setError(getErrorMessage(body, "Gagal menyimpan data Excel."));
        return;
      }

      const summary = body as ExcelImportSummary;
      setSuccess(
        `Excel tersimpan: ${summary.exams_saved} mapel, ${summary.students_saved} siswa, ${summary.answer_keys_saved} kunci jawaban.`,
      );
      await loadExamSummaries(true);
    } catch {
      setError("Tidak dapat terhubung ke server saat menyimpan Excel.");
    } finally {
      setIsSavingExcel(false);
    }
  }

  async function handleSaveWord() {
    if (!wordPreview) {
      setError("Unggah dan periksa file Word terlebih dahulu.");
      return;
    }

    setIsSavingWord(true);
    setError(null);
    setSuccess(null);

    try {
      const response = await apiFetch("/proctor/import/word-questions", {
        method: "POST",
        body: JSON.stringify({
          exam_code: wordPreview.exam_code,
          questions: wordPreview.questions.map((item) => ({
            question_number: item.question_number,
            question_type: item.question_type,
            content_html: item.content_html,
            option_a: item.option_a,
            option_b: item.option_b,
            option_c: item.option_c,
            option_d: item.option_d,
            option_e: item.option_e,
          })),
        }),
      });
      const body: unknown = await response.json().catch(() => null);
      if (!response.ok) {
        setError(getErrorMessage(body, "Gagal menghubungkan soal Word."));
        return;
      }

      const summary = body as WordImportSummary;
      setSuccess(
        `Word (${summary.exam_code}): ${summary.updated_count} soal diperbarui, ${summary.inserted_count} soal baru.`,
      );
      await loadExamSummaries(true);
    } catch {
      setError("Tidak dapat terhubung ke server saat mengunggah Word.");
    } finally {
      setIsSavingWord(false);
    }
  }

  async function handleShuffleChange(
    examId: string,
    patch: Partial<ShuffleSettings>,
  ) {
    setSavingShuffleId(examId);
    setError(null);
    setSuccess(null);
    try {
      const response = await apiFetch(`/proctor/exams/${examId}/shuffle`, {
        method: "PATCH",
        body: JSON.stringify(patch),
      });
      const body: unknown = await response.json().catch(() => null);
      if (!response.ok) {
        setError(getErrorMessage(body, "Gagal menyimpan pengaturan acak."));
        return;
      }
      await loadExamSummaries(true);
    } catch {
      setError("Tidak dapat terhubung ke server saat menyimpan pengaturan.");
    } finally {
      setSavingShuffleId(null);
    }
  }

  async function handleConfirmDeleteExam() {
    if (!deleteTarget) return;

    setIsDeletingExam(true);
    setError(null);
    setSuccess(null);

    try {
      const response = await apiFetch(`/proctor/exams/${deleteTarget.id}`, {
        method: "DELETE",
      });
      const body: unknown = await response.json().catch(() => null);
      if (!response.ok) {
        setError(getErrorMessage(body, "Gagal menghapus mapel."));
        return;
      }

      const result = body as DeleteExamResponse;
      setDeleteTarget(null);
      setSuccess(
        `Mapel dihapus: ${result.deleted_questions} soal, ${result.deleted_sessions} sesi, ${result.deleted_students} akun siswa khusus mapel ini.`,
      );
      await loadExamSummaries(true);
    } catch {
      setError("Tidak dapat terhubung ke server saat menghapus mapel.");
    } finally {
      setIsDeletingExam(false);
    }
  }

  return (
    <div className="space-y-6">
      {error ? (
        <div
          role="alert"
          className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm font-medium text-red-700"
        >
          {error}
        </div>
      ) : null}
      {success ? (
        <div className="rounded-lg border border-green-200 bg-green-50 px-4 py-3 text-sm font-medium text-green-800">
          {success}
        </div>
      ) : null}

      <section className="cbt-card p-6">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
          <div>
            <h2 className="text-lg font-bold text-slate-900">
              Bank Soal: Excel + Word
            </h2>
            <p className="mt-1 text-sm text-slate-600">
              Hubungkan mapel, peserta, dan kunci jawaban via{" "}
              <code className="rounded bg-slate-100 px-1">kode_mapel</code>, lalu
              lengkapi naskah soal dari Word.
            </p>
          </div>
          <div className="flex shrink-0 flex-col gap-2.5 sm:flex-row">
            <button
              type="button"
              onClick={() => downloadExcelBankTemplate()}
              className="inline-flex h-11 w-full items-center justify-center gap-2 whitespace-nowrap rounded-lg border border-emerald-600 bg-emerald-600 px-4 text-sm font-bold text-white hover:bg-emerald-700 sm:w-auto"
            >
              <Download className="h-4 w-4" aria-hidden />
              Download Template Excel (.xlsx)
            </button>
            <button
              type="button"
              onClick={() => void handleDownloadWordTemplate()}
              disabled={isDownloadingWordTemplate}
              className="inline-flex h-11 w-full items-center justify-center gap-2 whitespace-nowrap cbt-btn-primary rounded-lg px-4 text-sm font-bold sm:w-auto"
            >
              <FileText className="h-4 w-4" aria-hidden />
              {isDownloadingWordTemplate
                ? "Menyiapkan..."
                : "Download Template Word (.docx)"}
            </button>
          </div>
        </div>

        <div className="mt-4 rounded-lg border border-blue-100 bg-blue-50 px-4 py-3 text-sm text-blue-950">
          <p className="flex items-center gap-2 font-semibold">
            <FileText className="h-4 w-4" aria-hidden />
            Panduan Format Word (.docx)
          </p>
          <ul className="mt-2 list-inside list-disc space-y-1 text-blue-900">
            <li>
              Baris pertama: <strong>KODE: MAT-X</strong> (sama dengan kolom{" "}
              <code className="rounded bg-white/70 px-1">kode_mapel</code> di
              Excel).
            </li>
            <li>
              Setiap soal diawali nomor <strong>1.</strong>, <strong>2.</strong>
              , dst.
            </li>
            <li>
              Opsi jawaban: <strong>A.</strong> s/d <strong>E.</strong> pada
              baris terpisah (gambar dan rumus di Word akan ikut terbaca).
            </li>
            <li>
              Baris petunjuk <strong>[CATATAN: ...]</strong> boleh diabaikan;
              parser tidak membacanya sebagai soal.
            </li>
            <li>
              Soal essay: tulis <strong>[ESSAY]</strong> tepat setelah nomor,
              tanpa opsi A–E (mis. <strong>3. [ESSAY] Jelaskan ...</strong>).
            </li>
          </ul>
        </div>

        <div className="mt-6 grid grid-cols-1 items-stretch gap-6 lg:grid-cols-2">
          <div className="flex h-full flex-col">
            <h3 className="text-sm font-bold text-slate-800">
              1. File Excel (.xlsx)
            </h3>
            <p className="mt-1 min-h-[4.25rem] text-xs text-slate-500">
              Sheet MAPEL (kolom <code className="rounded bg-slate-100 px-0.5">jumlah_soal</code>,{" "}
              <code className="rounded bg-slate-100 px-0.5">durasi_menit</code> — default 60 jika
              kosong, dan <code className="rounded bg-slate-100 px-0.5">waktu_mulai</code> opsional
              seperti <code className="rounded bg-slate-100 px-0.5">2026-12-28 08:00</code> sesuai
              zona waktu sekolah), PESERTA, dan KUNCI_JAWABAN.
            </p>
            <label
              onDragOver={(event) => {
                event.preventDefault();
                setExcelDragging(true);
              }}
              onDragLeave={() => setExcelDragging(false)}
              onDrop={handleExcelDrop}
              className={`mt-3 flex min-h-[150px] cursor-pointer flex-col items-center justify-center rounded-xl border-2 border-dashed px-4 py-8 text-center transition ${
                excelDragging
                  ? "border-blue-600 bg-blue-50"
                  : "border-slate-300 bg-slate-50 hover:border-blue-400"
              }`}
            >
              <FileUp className="h-7 w-7 text-blue-700" aria-hidden />
              <p className="mt-2 text-sm font-semibold text-slate-800">
                Tarik file Excel atau klik untuk memilih
              </p>
              <p className="mt-1 text-xs text-slate-500">
                {excelFileName ?? "Hanya .xlsx"}
              </p>
              <input
                type="file"
                accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
                className="sr-only"
                onChange={(event) => {
                  const file = event.target.files?.[0];
                  if (file) void handleExcelFile(file);
                  event.target.value = "";
                }}
              />
            </label>
            {excelPreview ? (
              <div className="mt-4 space-y-3">
                <p className="text-sm text-slate-700">
                  Preview:{" "}
                  <strong>{excelPreview.exams.length}</strong> mapel,{" "}
                  <strong>{excelPreview.students.length}</strong> siswa,{" "}
                  <strong>{excelPreview.answer_keys.length}</strong> kunci
                  jawaban.
                </p>
                {excelWarnings.length > 0 ? (
                  <div
                    role="status"
                    className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs font-medium text-amber-950"
                  >
                    {excelWarnings.map((warning) => (
                      <p key={warning}>{warning}</p>
                    ))}
                  </div>
                ) : null}
                <div className="overflow-x-auto rounded-lg border border-slate-200">
                  <table className="min-w-full text-left text-xs">
                    <thead className="bg-slate-50 font-bold uppercase text-slate-500">
                      <tr>
                        <th className="px-3 py-2">Kode</th>
                        <th className="px-3 py-2">Nama Mapel</th>
                        <th className="px-3 py-2">Jumlah Soal</th>
                        <th className="px-3 py-2">Durasi (Menit)</th>
                        <th className="px-3 py-2">Waktu Mulai</th>
                        <th className="px-3 py-2">Batas Akhir</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {excelPreview.exams.map((row) => (
                        <tr key={row.kode_mapel}>
                          <td className="px-3 py-2 font-mono">
                            {row.kode_mapel}
                          </td>
                          <td className="px-3 py-2">{row.nama_mapel}</td>
                          <td className="px-3 py-2 font-semibold">
                            {row.jumlah_soal || "—"}
                          </td>
                          <td className="px-3 py-2 font-semibold">
                            {row.durasi_menit}
                          </td>
                          <td className="px-3 py-2">
                            {row.waktu_mulai
                              ? formatLocalTime(row.waktu_mulai, settings.app_timezone)
                              : "Atur di Edit Mapel"}
                          </td>
                          <td className="px-3 py-2">
                            {row.waktu_mulai
                              ? formatLocalTime(
                                  new Date(
                                    new Date(row.waktu_mulai).getTime() +
                                      row.durasi_menit * 60_000,
                                  ).toISOString(),
                                  settings.app_timezone,
                                )
                              : "—"}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            ) : null}
            <div className="mt-auto pt-4">
              <button
                type="button"
                onClick={() => void handleSaveExcel()}
                disabled={!excelPreview || isSavingExcel}
                className="inline-flex h-11 w-full items-center justify-center rounded-md cbt-btn-primary text-sm font-bold"
              >
                {isSavingExcel ? "Menyimpan..." : "Simpan Data Excel"}
              </button>
            </div>
          </div>

          <div className="flex h-full flex-col">
            <h3 className="text-sm font-bold text-slate-800">
              2. File Word (.docx)
            </h3>
            <p className="mt-1 min-h-[4.25rem] text-xs text-slate-500">
              Naskah soal, gambar, dan rumus.
            </p>
            <label
              onDragOver={(event) => {
                event.preventDefault();
                setWordDragging(true);
              }}
              onDragLeave={() => setWordDragging(false)}
              onDrop={handleWordDrop}
              className={`mt-3 flex min-h-[150px] cursor-pointer flex-col items-center justify-center rounded-xl border-2 border-dashed px-4 py-8 text-center transition ${
                wordDragging
                  ? "border-blue-600 bg-blue-50"
                  : "border-slate-300 bg-slate-50 hover:border-blue-400"
              }`}
            >
              <FileUp className="h-7 w-7 text-blue-700" aria-hidden />
              <p className="mt-2 text-sm font-semibold text-slate-800">
                Tarik file Word atau klik untuk memilih
              </p>
              <p className="mt-1 text-xs text-slate-500">
                {wordFileName ?? "Hanya .docx"}
              </p>
              <input
                type="file"
                accept=".docx,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
                className="sr-only"
                onChange={(event) => {
                  const file = event.target.files?.[0];
                  if (file) void handleWordFile(file);
                  event.target.value = "";
                }}
              />
            </label>
            {wordPreview ? (
              <p className="mt-3 text-sm text-slate-700">
                Terdeteksi{" "}
                <span className="inline-flex rounded-full bg-emerald-100 px-2 py-0.5 text-xs font-bold text-emerald-800">
                  {wordPreview.exam_code}
                </span>{" "}
                — <strong>{wordPreview.questions.length}</strong> soal.
              </p>
            ) : null}
            <div className="mt-auto pt-4">
              <button
                type="button"
                onClick={() => void handleSaveWord()}
                disabled={!wordPreview || isSavingWord}
                className="inline-flex h-11 w-full items-center justify-center rounded-md cbt-btn-primary text-sm font-bold"
              >
                {isSavingWord ? "Mengunggah..." : "Upload & Hubungkan Soal Word"}
              </button>
            </div>
          </div>
        </div>

        <div className="mt-6 rounded-lg border border-slate-200 bg-slate-50 px-4 py-3">
          <p className="text-xs font-bold uppercase text-slate-500">
            Pengacakan untuk impor Excel
          </p>
          <ShuffleToggles
            value={importShuffle}
            onChange={(patch) =>
              setImportShuffle((prev) => ({ ...prev, ...patch }))
            }
            className="mt-2 flex flex-col gap-2 sm:flex-row sm:gap-6"
          />
          <p className="mt-2 text-xs text-slate-500">
            Dipakai saat &quot;Simpan Data Excel&quot; untuk mapel baru. Mapel
            yang sudah ada diatur lewat tabel di bawah.
          </p>
        </div>
      </section>

      {wordPreview && wordPreview.questions.length > 0 ? (
        <section className="overflow-hidden cbt-card">
          <div className="border-b border-slate-200 px-6 py-4">
            <h2 className="text-lg font-bold text-slate-900">Preview Soal</h2>
            <p className="mt-1 text-sm text-slate-600">
              Kode mapel{" "}
              <span className="font-semibold text-blue-700">
                {wordPreview.exam_code}
              </span>
            </p>
          </div>
          <div className="divide-y divide-slate-100">
            {wordPreview.questions.map((item) => (
              <article key={item.question_number} className="px-6 py-4">
                <div className="flex flex-wrap items-center gap-2">
                  <p className="text-xs font-bold uppercase tracking-wide text-slate-500">
                    Soal {item.question_number}
                  </p>
                  <span
                    className={`inline-flex rounded-full px-2 py-0.5 text-[10px] font-bold uppercase ${
                      item.question_type === "essay"
                        ? "bg-orange-100 text-orange-800"
                        : "bg-blue-100 text-blue-800"
                    }`}
                  >
                    {item.question_type === "essay" ? "Essay" : "PG"}
                  </span>
                </div>
                <div
                  className="prose prose-sm mt-2 max-w-none overflow-x-auto text-slate-800 [&_img]:h-auto [&_img]:max-w-full"
                  dangerouslySetInnerHTML={{
                    __html: cleanQuestionHtml(
                      item.content_html,
                      item.question_type,
                    ),
                  }}
                />
                <ul className="mt-3 space-y-1 text-sm text-slate-700">
                  {item.option_a ? <li>A. {item.option_a}</li> : null}
                  {item.option_b ? <li>B. {item.option_b}</li> : null}
                  {item.option_c ? <li>C. {item.option_c}</li> : null}
                  {item.option_d ? <li>D. {item.option_d}</li> : null}
                  {item.option_e ? <li>E. {item.option_e}</li> : null}
                </ul>
              </article>
            ))}
          </div>
        </section>
      ) : null}

      <section className="overflow-hidden cbt-card">
        <div className="flex flex-col gap-3 border-b border-slate-200 px-6 py-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2 className="text-lg font-bold text-slate-900">
              Daftar Mata Pelajaran (Mapel) &amp; Statistik
            </h2>
            <p className="mt-1 text-sm text-slate-600">
              Ringkasan real-time jumlah soal, siswa, dan progres ujian per mapel.
            </p>
          </div>
          <button
            type="button"
            onClick={() => void loadExamSummaries(true)}
            disabled={isRefreshingSummariesView}
            className="inline-flex h-9 items-center gap-2 self-start rounded-lg border border-slate-300 px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-60"
          >
            <RefreshCw
              className={`h-3.5 w-3.5 ${isRefreshingSummariesView ? "animate-spin" : ""}`}
              aria-hidden
            />
            Refresh
          </button>
        </div>

        <div className="overflow-x-auto">
          <table className="min-w-full text-left text-sm">
            <thead className="bg-slate-50 text-xs font-bold uppercase tracking-wide text-slate-500">
              <tr>
                <th className="px-4 py-3">Nama Mapel</th>
                <th className="px-4 py-3">Jumlah Soal</th>
                <th className="px-4 py-3">Jumlah Siswa</th>
                <th className="px-4 py-3">Status Mapel</th>
                <th className="px-4 py-3">Progres Siswa</th>
                <th className="px-4 py-3">Pengacakan</th>
                <th className="px-4 py-3">Aksi</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {isLoadingSummariesView ? (
                <tr>
                  <td
                    colSpan={7}
                    className="px-4 py-10 text-center text-slate-500"
                  >
                    Memuat daftar mapel...
                  </td>
                </tr>
              ) : examSummariesList.length === 0 ? (
                <tr>
                  <td
                    colSpan={7}
                    className="px-4 py-10 text-center text-slate-500"
                  >
                    Belum ada mapel. Unggah file Excel untuk menambahkan mapel.
                  </td>
                </tr>
              ) : (
                examSummariesList.map((exam) => (
                  <tr key={exam.id} className="bg-white">
                    <td className="px-4 py-3">
                      <p className="font-semibold text-slate-900">
                        {exam.title}
                      </p>
                      <div className="mt-1.5 flex flex-wrap gap-1.5">
                        {exam.exam_code ? (
                          <span className="inline-flex rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-bold uppercase text-slate-700">
                            {exam.exam_code}
                          </span>
                        ) : null}
                        <span className="inline-flex rounded-full bg-blue-50 px-2 py-0.5 text-[10px] font-semibold text-blue-800">
                          {exam.target_major?.trim()
                            ? exam.target_major
                            : "Semua Jurusan"}
                        </span>
                        {exam.supervisor_code ? (
                          <span className="inline-flex rounded-full bg-violet-50 px-2 py-0.5 text-[10px] font-semibold text-violet-800">
                            Pengawas: {exam.supervisor_code}
                          </span>
                        ) : null}
                      </div>
                    </td>
                    <td className="px-4 py-3 text-slate-800">
                      <span className="font-bold">{exam.question_count}</span>{" "}
                      <span className="text-slate-500">soal</span>
                    </td>
                    <td className="px-4 py-3 text-slate-800">
                      <span className="font-bold">{exam.student_count}</span>{" "}
                      <span className="text-slate-500">siswa</span>
                    </td>
                    <td className="px-4 py-3">
                      <span
                        className={`inline-flex rounded-full px-2.5 py-1 text-xs font-bold ${
                          exam.is_active
                            ? "bg-green-100 text-green-800"
                            : "bg-slate-100 text-slate-600"
                        }`}
                      >
                        {exam.is_active ? "Aktif" : "Nonaktif"}
                      </span>
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex flex-wrap gap-1.5">
                        <span className="inline-flex rounded-full bg-blue-100 px-2 py-0.5 text-[11px] font-semibold text-blue-800">
                          {exam.in_progress_count} Mengerjakan
                        </span>
                        <span className="inline-flex rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-semibold text-amber-900">
                          {exam.not_started_count} Belum Login
                        </span>
                        <span className="inline-flex rounded-full bg-green-100 px-2 py-0.5 text-[11px] font-semibold text-green-800">
                          {exam.finished_count} Selesai
                        </span>
                      </div>
                    </td>
                    <td className="px-4 py-3">
                      <ShuffleToggles
                        value={exam}
                        disabled={savingShuffleId === exam.id}
                        onChange={(patch) =>
                          void handleShuffleChange(exam.id, patch)
                        }
                        className="flex flex-col gap-1.5"
                      />
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex flex-wrap items-center gap-2">
                        <Link
                          href={`/proctor/exams/${exam.id}/edit`}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-amber-200 bg-amber-50 px-3 py-1.5 text-xs font-semibold text-amber-900 hover:bg-amber-100"
                        >
                          <Pencil className="h-3.5 w-3.5 text-blue-700" aria-hidden />
                          Edit
                        </Link>
                        <button
                          type="button"
                          onClick={() => setDeleteTarget(exam)}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-red-200 px-3 py-1.5 text-xs font-semibold text-red-700 hover:bg-red-50"
                        >
                          <Trash2 className="h-3.5 w-3.5" aria-hidden />
                          Hapus
                        </button>
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>

      {deleteTarget ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 px-4">
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="delete-exam-title"
            className="w-full max-w-lg cbt-card p-6"
          >
            <div className="flex items-start justify-between gap-3">
              <h3
                id="delete-exam-title"
                className="text-lg font-bold text-slate-900"
              >
                Hapus mapel permanen?
              </h3>
              <button
                type="button"
                onClick={() => setDeleteTarget(null)}
                className="rounded-lg p-1 text-slate-500 hover:bg-slate-100"
                aria-label="Tutup dialog"
              >
                <X className="h-5 w-5" aria-hidden />
              </button>
            </div>
            <p className="mt-3 text-sm text-slate-700">
              Anda akan menghapus mapel{" "}
              <strong>{deleteTarget.title}</strong>
              {deleteTarget.exam_code ? (
                <>
                  {" "}
                  (<code className="rounded bg-slate-100 px-1 text-xs">
                    {deleteTarget.exam_code}
                  </code>
                  )
                </>
              ) : null}
              .
            </p>
            <p className="mt-2 text-sm text-slate-600">
              Semua soal, jawaban siswa, sesi ujian, dan akun siswa yang hanya
              terikat pada mapel ini akan dihapus permanen. Mapel lain dan siswa
              yang masih terhubung ke mapel lain tidak akan terpengaruh.
            </p>
            <div className="mt-6 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setDeleteTarget(null)}
                disabled={isDeletingExam}
                className="h-10 rounded-lg border border-slate-300 px-4 text-sm font-semibold text-slate-700"
              >
                Batal
              </button>
              <button
                type="button"
                onClick={() => void handleConfirmDeleteExam()}
                disabled={isDeletingExam}
                className="h-10 rounded-lg bg-red-600 px-4 text-sm font-semibold text-white hover:bg-red-700 disabled:bg-red-400"
              >
                {isDeletingExam ? "Menghapus..." : "Ya, Hapus Permanen"}
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}