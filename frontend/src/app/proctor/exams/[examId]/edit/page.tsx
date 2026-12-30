"use client";

import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowLeft,
  ImagePlus,
  Loader2,
  Lock,
  Save,
} from "lucide-react";

import AppBrand from "@/src/components/AppBrand";
import CbtGradientHeader from "@/src/components/CbtGradientHeader";
import { useAppSettings } from "@/src/components/AppSettingsProvider";
import { cleanQuestionHtml } from "@/src/lib/questionHtml";
import ShuffleToggles, {
  type ShuffleSettings,
} from "@/src/components/proctor/ShuffleToggles";
import {
  appendImageToContentHtml,
  fetchExamDetail,
  readQuestionImageDataUrl,
  updateExamMetadata,
  updateExamQuestion,
  type UpdateQuestionPayload,
} from "@/src/lib/examDetail";
import {
  formatLocalTime,
  fromDatetimeLocalInTimezone,
  toDatetimeLocalInTimezone,
} from "@/src/lib/settings";
import { apiFetch, clearAuthStorage } from "@/src/lib/api";
import { scheduleEffectTask } from "@/src/lib/scheduleEffect";
import { useAuthGuard, useClientUser } from "@/src/lib/useClientAuth";
import type {
  ExamDetail,
  ExamDetailQuestion,
  QuestionType,
  User,
} from "@/src/types/cbt";

type QuestionDraft = ExamDetailQuestion;

function isProctorUser(user: User): boolean {
  return user.role === "admin" || user.role === "proctor";
}

function emptyToNull(value: string): string | null {
  const trimmed = value.trim();
  return trimmed ? trimmed : null;
}

function QuestionEditorCard({
  examId,
  question,
  onSaved,
}: {
  examId: string;
  question: QuestionDraft;
  onSaved: (message: string) => void;
}) {
  const [draft, setDraft] = useState<QuestionDraft>(question);
  const [draftSource, setDraftSource] = useState(question);
  const [isSaving, setIsSaving] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);
  const imageInputRef = useRef<HTMLInputElement>(null);

  if (question !== draftSource) {
    setDraftSource(question);
    setDraft(question);
  }

  const isEssay = draft.question_type === "essay";

  async function handleInsertImage(file: File) {
    setLocalError(null);
    try {
      const dataUrl = await readQuestionImageDataUrl(file);
      setDraft((prev) => ({
        ...prev,
        content_html: appendImageToContentHtml(prev.content_html, dataUrl),
      }));
    } catch (caught) {
      setLocalError(
        caught instanceof Error ? caught.message : "Gagal menyisipkan gambar.",
      );
    }
  }

  async function handleSaveQuestion() {
    setIsSaving(true);
    setLocalError(null);
    try {
      const payload: UpdateQuestionPayload = {
        question_type: draft.question_type,
        content_html: draft.content_html,
        option_a: isEssay ? null : draft.option_a,
        option_b: isEssay ? null : draft.option_b,
        option_c: isEssay ? null : draft.option_c,
        option_d: isEssay ? null : draft.option_d,
        option_e: isEssay ? null : draft.option_e,
        correct_answer: emptyToNull(draft.correct_answer ?? ""),
      };
      await updateExamQuestion(examId, draft.id, payload);
      onSaved(`Soal #${draft.question_number} tersimpan.`);
    } catch (caught) {
      setLocalError(
        caught instanceof Error ? caught.message : "Gagal menyimpan soal.",
      );
    } finally {
      setIsSaving(false);
    }
  }

  function setOption(
    key: "option_a" | "option_b" | "option_c" | "option_d" | "option_e",
    value: string,
  ) {
    setDraft((prev) => ({ ...prev, [key]: value }));
  }

  return (
    <article className="cbt-card p-5">
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="text-base font-bold text-slate-900">
          Soal #{draft.question_number}
        </h3>
        <span
          className={`inline-flex rounded-full px-2 py-0.5 text-[10px] font-bold uppercase ${
            isEssay ? "bg-orange-100 text-orange-800" : "bg-blue-100 text-blue-800"
          }`}
        >
          {isEssay ? "Essay" : "PG"}
        </span>
      </div>

      <div className="mt-4 grid gap-4 lg:grid-cols-2">
        <div className="space-y-3">
          <label className="block text-xs font-bold uppercase text-slate-500">
            Tipe Soal
            <select
              value={draft.question_type}
              onChange={(event) => {
                const question_type = event.target.value as QuestionType;
                setDraft((prev) => ({
                  ...prev,
                  question_type,
                  ...(question_type === "essay"
                    ? {
                        option_a: null,
                        option_b: null,
                        option_c: null,
                        option_d: null,
                        option_e: null,
                      }
                    : {}),
                }));
              }}
              className="mt-1 block w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            >
              <option value="multiple_choice">Pilihan Ganda</option>
              <option value="essay">Essay</option>
            </select>
          </label>

          <div>
            <p className="text-xs font-bold uppercase text-slate-500">
              Isi Soal (HTML)
            </p>
            <textarea
              value={draft.content_html}
              onChange={(event) =>
                setDraft((prev) => ({
                  ...prev,
                  content_html: event.target.value,
                }))
              }
              rows={8}
              className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-sm"
              placeholder="HTML soal (teks, gambar base64, dll.)"
            />
            <div className="mt-2 flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => imageInputRef.current?.click()}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                <ImagePlus className="h-3.5 w-3.5" aria-hidden />
                Sisipkan Gambar
              </button>
              <input
                ref={imageInputRef}
                type="file"
                accept="image/png,image/jpeg,image/webp"
                className="sr-only"
                onChange={(event) => {
                  const file = event.target.files?.[0];
                  if (file) void handleInsertImage(file);
                  event.target.value = "";
                }}
              />
            </div>
          </div>

          {!isEssay ? (
            <div className="space-y-2">
              <p className="text-xs font-bold uppercase text-slate-500">
                Opsi Jawaban
              </p>
              {(
                [
                  ["A", "option_a"],
                  ["B", "option_b"],
                  ["C", "option_c"],
                  ["D", "option_d"],
                  ["E", "option_e"],
                ] as const
              ).map(([label, key]) => (
                <label key={key} className="block text-sm text-slate-700">
                  <span className="font-semibold">{label}.</span>
                  <textarea
                    value={draft[key] ?? ""}
                    onChange={(event) => setOption(key, event.target.value)}
                    rows={2}
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  />
                </label>
              ))}
              <label className="block text-xs font-bold uppercase text-slate-500">
                Kunci Jawaban
                <select
                  value={(draft.correct_answer ?? "").toUpperCase()}
                  onChange={(event) =>
                    setDraft((prev) => ({
                      ...prev,
                      correct_answer: event.target.value,
                    }))
                  }
                  className="mt-1 block w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                >
                  <option value="">— Pilih —</option>
                  {(["A", "B", "C", "D", "E"] as const).map((letter) => (
                    <option key={letter} value={letter}>
                      {letter}
                    </option>
                  ))}
                </select>
              </label>
            </div>
          ) : (
            <label className="block text-xs font-bold uppercase text-slate-500">
              Kunci / Pedoman Penilaian (opsional)
              <textarea
                value={draft.correct_answer ?? ""}
                onChange={(event) =>
                  setDraft((prev) => ({
                    ...prev,
                    correct_answer: event.target.value,
                  }))
                }
                rows={3}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </label>
          )}

          {localError ? (
            <p className="text-sm font-medium text-red-600" role="alert">
              {localError}
            </p>
          ) : null}

          <button
            type="button"
            onClick={() => void handleSaveQuestion()}
            disabled={isSaving}
            className="cbt-btn-primary inline-flex h-10 items-center gap-2 rounded-md px-4 text-sm font-bold"
          >
            {isSaving ? (
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
            ) : (
              <Save className="h-4 w-4" aria-hidden />
            )}
            Simpan Soal #{draft.question_number}
          </button>
        </div>

        <div>
          <p className="text-xs font-bold uppercase text-slate-500">Preview</p>
          <div className="mt-2 min-h-[200px] rounded-lg border border-slate-200 bg-slate-50 p-4">
            <div
              className="prose prose-sm max-w-none overflow-x-auto text-slate-800 [&_img]:h-auto [&_img]:max-w-full"
              dangerouslySetInnerHTML={{
                __html: cleanQuestionHtml(
                  draft.content_html,
                  draft.question_type,
                ),
              }}
            />
            {!isEssay ? (
              <ul className="mt-4 space-y-1 text-sm text-slate-700">
                {draft.option_a ? <li>A. {draft.option_a}</li> : null}
                {draft.option_b ? <li>B. {draft.option_b}</li> : null}
                {draft.option_c ? <li>C. {draft.option_c}</li> : null}
                {draft.option_d ? <li>D. {draft.option_d}</li> : null}
                {draft.option_e ? <li>E. {draft.option_e}</li> : null}
              </ul>
            ) : null}
          </div>
        </div>
      </div>
    </article>
  );
}

export default function ProctorExamEditPage() {
  const router = useRouter();
  const params = useParams<{ examId: string }>();
  const examId = params.examId;
  const { settings } = useAppSettings();

  useAuthGuard("proctor");
  const storedUser = useClientUser<User>();
  const user = storedUser && isProctorUser(storedUser) ? storedUser : null;
  const [detail, setDetail] = useState<ExamDetail | null>(null);
  const [title, setTitle] = useState("");
  const [targetMajor, setTargetMajor] = useState("");
  const [durationMinutes, setDurationMinutes] = useState(60);
  const [startLocal, setStartLocal] = useState("");
  const [shuffle, setShuffle] = useState<ShuffleSettings>({
    shuffle_questions: true,
    shuffle_options: true,
  });
  const [isLoading, setIsLoading] = useState(true);
  const [isSavingMeta, setIsSavingMeta] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  const loadDetail = useCallback(async () => {
    if (!examId) return;
    setIsLoading(true);
    setError(null);
    try {
      const data = await fetchExamDetail(examId);
      setDetail(data);
      setTitle(data.title);
      setTargetMajor(data.target_major ?? "");
      setDurationMinutes(data.duration_minutes);
      setShuffle({
        shuffle_questions: data.shuffle_questions,
        shuffle_options: data.shuffle_options,
      });
      setStartLocal(
        toDatetimeLocalInTimezone(data.start_time, settings.app_timezone),
      );
    } catch (caught) {
      setError(
        caught instanceof Error ? caught.message : "Gagal memuat data mapel.",
      );
    } finally {
      setIsLoading(false);
    }
  }, [examId, settings.app_timezone]);


  useEffect(() => {
    if (!user || !examId) return;
    return scheduleEffectTask(() => {
      void loadDetail();
    });
  }, [user, examId, loadDetail]);

  const examCodeLabel = useMemo(
    () => detail?.exam_code?.trim() || "—",
    [detail?.exam_code],
  );

  const endPreview = useMemo(() => {
    if (!startLocal || durationMinutes <= 0) {
      return "—";
    }
    try {
      const startIso = fromDatetimeLocalInTimezone(
        startLocal,
        settings.app_timezone,
      );
      const endIso = new Date(
        new Date(startIso).getTime() + durationMinutes * 60_000,
      ).toISOString();
      return formatLocalTime(endIso, settings.app_timezone);
    } catch {
      return "—";
    }
  }, [durationMinutes, settings.app_timezone, startLocal]);

  async function handleSaveMetadata() {
    if (!examId) return;
    setIsSavingMeta(true);
    setError(null);
    setSuccess(null);
    try {
      const start_time = fromDatetimeLocalInTimezone(
        startLocal,
        settings.app_timezone,
      );
      const end_time = new Date(
        new Date(start_time).getTime() + durationMinutes * 60_000,
      ).toISOString();
      const updated = await updateExamMetadata(examId, {
        title: title.trim(),
        target_major: emptyToNull(targetMajor),
        duration_minutes: durationMinutes,
        start_time,
        end_time,
        ...shuffle,
      });
      setDetail((prev) =>
        prev
          ? {
              ...prev,
              title: updated.title,
              target_major: updated.target_major,
              duration_minutes: updated.duration_minutes,
              start_time: updated.start_time,
              end_time: updated.end_time,
            }
          : prev,
      );
      setStartLocal(
        toDatetimeLocalInTimezone(updated.start_time, settings.app_timezone),
      );
      setSuccess("Pengaturan mapel tersimpan.");
    } catch (caught) {
      setError(
        caught instanceof Error
          ? caught.message
          : "Gagal menyimpan pengaturan mapel.",
      );
    } finally {
      setIsSavingMeta(false);
    }
  }

  if (!user) {
    return (
      <div className="flex min-h-screen items-center justify-center anbk-page-bg text-slate-600">
        Memeriksa sesi...
      </div>
    );
  }

  return (
    <div className="min-h-screen anbk-page-bg">
      <CbtGradientHeader padding="compact">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-2">
          <AppBrand
            theme="dark"
            size="compact"
            className="min-w-0 flex-1"
            logoClassName="h-9 w-auto bg-transparent object-contain"
            titleClassName="font-bold text-white"
            subtitleClassName="text-blue-100"
          />
          <button
            type="button"
            onClick={async () => {
              await apiFetch("/auth/logout", { method: "POST" }).catch(() => null);
              clearAuthStorage();
              router.push("/login");
            }}
            className="cbt-header-logout rounded-md px-3.5 py-1.5 text-sm font-semibold"
          >
            Keluar
          </button>
        </div>
      </CbtGradientHeader>

      <main className="mx-auto max-w-6xl space-y-6 px-4 py-8">
        <div className="flex flex-wrap items-center gap-3">
          <Link
            href="/proctor?tab=bank-soal"
            className="inline-flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50"
          >
            <ArrowLeft className="h-4 w-4" aria-hidden />
            Kembali ke Bank Soal
          </Link>
          <h1 className="text-xl font-bold text-slate-900">Edit Mapel &amp; Soal</h1>
        </div>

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

        {isLoading ? (
          <p className="flex items-center gap-2 text-slate-600">
            <Loader2 className="h-5 w-5 animate-spin" aria-hidden />
            Memuat data mapel...
          </p>
        ) : detail ? (
          <>
            <section className="cbt-card p-6">
              <h2 className="text-lg font-bold text-slate-900">
                Pengaturan Mapel &amp; Waktu Ujian
              </h2>

              <div className="mt-5 grid gap-4 md:grid-cols-2">
                <div className="md:col-span-2">
                  <label className="block text-xs font-bold uppercase text-slate-500">
                    Kode Mapel
                  </label>
                  <div className="relative mt-1">
                    <input
                      type="text"
                      value={examCodeLabel}
                      disabled
                      className="w-full rounded-lg border border-slate-200 bg-[#f4f6f9] px-3 py-2 pr-10 font-mono text-sm text-slate-700"
                    />
                    <Lock
                      className="absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400"
                      aria-hidden
                    />
                  </div>
                  <p className="mt-1 text-xs text-slate-500">
                    Kode dikunci agar tetap sinkron dengan data soal &amp; file
                    import.
                  </p>
                </div>

                <label className="block text-xs font-bold uppercase text-slate-500">
                  Nama Mapel
                  <input
                    type="text"
                    value={title}
                    onChange={(event) => setTitle(event.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  />
                </label>

                <label className="block text-xs font-bold uppercase text-slate-500">
                  Target Jurusan
                  <input
                    type="text"
                    value={targetMajor}
                    onChange={(event) => setTargetMajor(event.target.value)}
                    placeholder="Kosong = semua jurusan"
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  />
                </label>

                <label className="block text-xs font-bold uppercase text-slate-500">
                  Durasi Ujian (menit)
                  <input
                    type="number"
                    min={1}
                    value={durationMinutes}
                    onChange={(event) =>
                      setDurationMinutes(Number(event.target.value) || 0)
                    }
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  />
                </label>

                <label className="block text-xs font-bold uppercase text-slate-500">
                  Waktu Mulai Ujian (Tanggal, Jam, Tahun)
                  <input
                    type="datetime-local"
                    value={startLocal}
                    onChange={(event) => setStartLocal(event.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  />
                  <span className="mt-1 block text-xs font-normal normal-case text-slate-500">
                    Mengikuti zona waktu sekolah ({settings.app_timezone}).
                  </span>
                </label>

                <label className="block text-xs font-bold uppercase text-slate-500 md:col-span-2">
                  Batas Akhir Ujian (Auto Force Finish)
                  <input
                    type="text"
                    value={endPreview}
                    readOnly
                    className="mt-1 w-full rounded-lg border border-slate-200 bg-[#f4f6f9] px-3 py-2 text-sm text-slate-700"
                  />
                  <span className="mt-1 block text-xs font-normal normal-case text-slate-500">
                    Dihitung otomatis dari waktu mulai + durasi menit. Saat batas
                    ini tercapai, semua sesi mapel ini diselesaikan otomatis.
                  </span>
                </label>
              </div>

              <div className="mt-5 rounded-lg border border-slate-200 bg-slate-50 px-4 py-3">
                <p className="text-xs font-bold uppercase text-slate-500">
                  Pengacakan per Siswa
                </p>
                <ShuffleToggles
                  value={shuffle}
                  onChange={(patch) =>
                    setShuffle((prev) => ({ ...prev, ...patch }))
                  }
                  className="mt-2 flex flex-col gap-2 sm:flex-row sm:gap-6"
                />
                <p className="mt-2 text-xs text-slate-500">
                  Atur sebelum ujian dimulai. Matikan bila soal berkelompok
                  (satu bacaan untuk beberapa nomor) atau urutan jawaban harus
                  baku. Opsi seperti &quot;Semua jawaban benar&quot; atau &quot;A
                  dan B benar&quot; otomatis tidak diacak.
                </p>
              </div>

              <button
                type="button"
                onClick={() => void handleSaveMetadata()}
                disabled={isSavingMeta}
                className="cbt-btn-primary mt-6 inline-flex h-11 items-center gap-2 rounded-md px-5 text-sm font-bold"
              >
                {isSavingMeta ? (
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
                ) : (
                  <Save className="h-4 w-4" aria-hidden />
                )}
                Simpan Pengaturan Mapel
              </button>
            </section>

            <section className="space-y-4">
              <div>
                <h2 className="text-lg font-bold text-slate-900">
                  Daftar &amp; Editor Soal
                </h2>
                <p className="mt-1 text-sm text-slate-600">
                  {detail.questions.length} soal — edit lalu simpan per nomor.
                </p>
              </div>

              {detail.questions.length === 0 ? (
                <p className="rounded-xl border border-dashed border-slate-300 bg-white px-6 py-10 text-center text-sm text-slate-500">
                  Belum ada soal. Impor Excel/Word atau tambahkan soal melalui
                  bank soal.
                </p>
              ) : (
                detail.questions.map((question) => (
                  <QuestionEditorCard
                    key={question.id}
                    examId={examId}
                    question={question}
                    onSaved={(message) => {
                      setSuccess(message);
                      setError(null);
                    }}
                  />
                ))
              )}
            </section>
          </>
        ) : null}
      </main>
    </div>
  );
}