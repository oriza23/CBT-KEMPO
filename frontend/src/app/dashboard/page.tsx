"use client";

import {
  FormEvent,
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useState,
} from "react";
import { useRouter, useSearchParams } from "next/navigation";
import {
  ArrowLeft,
  CheckCircle2,
  Info,
  LogOut,
  RefreshCw,
  User,
} from "lucide-react";

import AppBrand from "@/src/components/AppBrand";
import { useAppSettings } from "@/src/components/AppSettingsProvider";
import {
  apiFetch,
  AUTH_USER_KEY,
  clearAuthStorage,
} from "@/src/lib/api";
import { scheduleEffectTask } from "@/src/lib/scheduleEffect";
import { useClientToken, useClientUser } from "@/src/lib/useClientAuth";
import {
  formatEstimatedExamEnd,
  formatNowInTimezone,
} from "@/src/lib/settings";
import type {
  ApiErrorResponse,
  Exam,
  ExamSession,
  ExamSessionStatus,
  User as CbtUser,
} from "@/src/types/cbt";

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

function statusLabel(status: ExamSessionStatus): string {
  if (status === "finished") return "Selesai";
  if (status === "ongoing") return "Lanjutkan Tes";
  return "Tes Baru";
}

function examDisplayName(exam: Exam): string {
  if (exam.title.trim() && exam.title !== exam.subject) {
    return `${exam.subject} — ${exam.title}`;
  }
  return exam.subject;
}

export default function DashboardPage() {
  return (
    <Suspense
      fallback={
        <main className="flex min-h-screen items-center justify-center bg-[#f4f6f9] px-4">
          <p className="text-sm text-slate-600">Memuat konfirmasi tes...</p>
        </main>
      }
    >
      <DashboardPageContent />
    </Suspense>
  );
}

function DashboardPageContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const finishedVisit = searchParams.get("finished") === "1";
  const { settings } = useAppSettings();
  const token = useClientToken();
  const user = useClientUser<CbtUser>();
  const [exams, setExams] = useState<Exam[]>([]);
  const [selectedExamId, setSelectedExamId] = useState<string | null>(null);
  const [tokens, setTokens] = useState<Record<string, string>>({});
  const [pageError, setPageError] = useState<string | null>(null);
  const [examError, setExamError] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [startingExamId, setStartingExamId] = useState<string | null>(null);
  const [isLoggingOut, setIsLoggingOut] = useState(false);
  const [isReloadingExams, setIsReloadingExams] = useState(false);
  const [now, setNow] = useState(() => new Date());

  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 30_000);
    return () => window.clearInterval(timer);
  }, []);

  const loadExams = useCallback(async (silent = false) => {
    if (!silent) {
      setIsReloadingExams(true);
    }

    try {
      const response = await apiFetch("/exams/active");
      const payload: unknown = await response.json().catch(() => null);

      if (!response.ok) {
        setPageError(
          getErrorMessage(payload, "Gagal mengambil daftar ujian aktif."),
        );
        return;
      }

      if (!Array.isArray(payload)) {
        setPageError("Data ujian aktif tidak valid.");
        return;
      }

      setExams(payload as Exam[]);
      setPageError(null);
    } catch {
      setPageError(
        "Tidak dapat terhubung ke server ujian. Periksa koneksi lalu coba lagi.",
      );
    } finally {
      if (!silent) {
        setIsReloadingExams(false);
      }
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    const rawUser = localStorage.getItem(AUTH_USER_KEY);
    if (!token || !rawUser) {
      router.replace("/login");
      return;
    }

    try {
      JSON.parse(rawUser);
    } catch {
      clearAuthStorage();
      router.replace("/login");
      return;
    }

    return scheduleEffectTask(() => {
      void loadExams(true);
    });
  }, [loadExams, router, token]);

  const resolvedSelectedExamId = useMemo(() => {
    if (exams.length === 0) {
      return null;
    }
    if (selectedExamId && exams.some((exam) => exam.id === selectedExamId)) {
      return selectedExamId;
    }
    return exams[0].id;
  }, [exams, selectedExamId]);

  const selectedExam = useMemo(
    () => exams.find((exam) => exam.id === resolvedSelectedExamId) ?? null,
    [exams, resolvedSelectedExamId],
  );

  const examTimeSummary = useMemo(() => {
    if (!selectedExam) return null;
    const tz = settings.app_timezone;
    return {
      nowLabel: formatNowInTimezone(tz, now),
      endLabel: formatEstimatedExamEnd(selectedExam.duration_minutes, tz, now),
    };
  }, [now, selectedExam, settings.app_timezone]);

  const identityLabel = useMemo(() => {
    if (!user) return "";
    const nisn = user.nisn?.trim() || "-";
    return `${nisn} - ${user.full_name}`;
  }, [user]);

  async function handleLogout() {
    setIsLoggingOut(true);
    try {
      await apiFetch("/auth/logout", { method: "POST" });
    } catch {
      // Tetap hapus sesi lokal meskipun server tidak merespons.
    } finally {
      clearAuthStorage();
      router.replace("/login");
    }
  }

  async function handleStartExam(event: FormEvent<HTMLFormElement>, exam: Exam) {
    event.preventDefault();
    setExamError(null);

    const token = (tokens[exam.id] || "").trim().toUpperCase();
    if (!token) {
      setExamError("Token ujian wajib diisi.");
      return;
    }

    setStartingExamId(exam.id);

    try {
      const response = await apiFetch("/exams/start", {
        method: "POST",
        body: JSON.stringify({
          exam_id: exam.id,
          token,
        }),
      });
      const payload: unknown = await response.json().catch(() => null);

      if (!response.ok) {
        setExamError(
          getErrorMessage(payload, "Token ujian tidak valid. Periksa kembali token Anda."),
        );
        return;
      }

      const data = payload as ExamSession;
      if (!data?.session_id) {
        setExamError("Response mulai ujian tidak valid. Silakan coba lagi.");
        return;
      }

      router.push(`/exam/${data.session_id}`);
    } catch {
      setExamError(
        "Tidak dapat terhubung ke server ujian. Periksa koneksi lalu coba lagi.",
      );
    } finally {
      setStartingExamId(null);
    }
  }

  if (!user || isLoading) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-[#f4f6f9] px-4">
        <p className="text-sm text-slate-600">Memuat konfirmasi tes...</p>
      </main>
    );
  }

  return (
    <main className="min-h-screen bg-[#f4f6f9]">
      <header className="relative overflow-hidden bg-gradient-to-r from-[#0b4bb3] via-[#1c5cb8] to-[#003b99] px-4 pb-16 pt-4 sm:pb-20 sm:pt-6">
        <div
          className="absolute -left-6 top-0 h-full w-36 skew-x-[-18deg] bg-blue-400/20"
          aria-hidden="true"
        />
        <div
          className="absolute -left-2 top-6 h-24 w-20 skew-x-[-18deg] bg-blue-300/10 sm:h-28 sm:w-24"
          aria-hidden="true"
        />

        <div className="relative mx-auto flex w-full max-w-5xl items-center justify-between gap-2 sm:gap-4 sm:px-2">
          <AppBrand
            theme="dark"
            size="compact"
            subtitle={settings.app_subtitle.toUpperCase()}
            className="min-w-0 flex-1 flex-row items-center"
          />

          <div className="flex shrink-0 items-center justify-end gap-2">
            <p className="hidden max-w-[200px] truncate text-right text-xs font-medium text-white sm:inline sm:max-w-none sm:text-sm">
              {identityLabel}
            </p>
            <p className="max-w-[110px] truncate text-right text-[11px] font-medium text-white sm:hidden">
              {user.full_name}
            </p>
            <div
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-sky-300/25 text-white sm:h-10 sm:w-10"
              aria-hidden="true"
            >
              <User className="h-4 w-4 sm:h-5 sm:w-5" />
            </div>
            <button
              type="button"
              onClick={() => void handleLogout()}
              disabled={isLoggingOut}
              className="inline-flex h-8 items-center gap-1.5 rounded-md border border-white/35 bg-white/10 px-2.5 text-[11px] font-semibold text-white transition hover:bg-white/20 disabled:cursor-not-allowed disabled:opacity-70 sm:h-9 sm:px-3 sm:text-xs"
            >
              <LogOut className="h-3.5 w-3.5 sm:h-4 sm:w-4" aria-hidden="true" />
              {isLoggingOut ? "Keluar..." : "Logout"}
            </button>
          </div>
        </div>
      </header>

      <div className="relative z-10 px-4 pb-12 pt-0 sm:pb-16">
        <section className="relative z-10 mx-auto -mt-10 w-full max-w-[540px] rounded-xl bg-white p-5 shadow-lg sm:-mt-16 sm:p-10">
          {exams.length > 0 ? (
            <h1 className="mb-6 text-2xl font-normal text-slate-800">
              Konfirmasi Tes
            </h1>
          ) : null}

          {pageError ? (
            <div
              role="alert"
              className="mb-5 rounded-md border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs font-medium text-red-700"
            >
              {pageError}
            </div>
          ) : null}

          {finishedVisit && exams.length > 0 && !pageError ? (
            <div className="mb-6 flex gap-3 rounded-lg border border-green-200 bg-green-50 px-4 py-3 text-sm text-green-900">
              <CheckCircle2
                className="mt-0.5 h-5 w-5 shrink-0 text-green-600"
                aria-hidden="true"
              />
              <p>
                <span className="font-bold">Terima kasih!</span> Jawaban ujian
                Anda telah dikumpulkan. Anda dapat memulai ujian lain di bawah
                jika tersedia.
              </p>
            </div>
          ) : null}

          {exams.length === 0 && !pageError ? (
            <InactiveExamCard
              variant={finishedVisit ? "thank-you" : "idle"}
              onReload={() => void loadExams()}
              onLogout={() => void handleLogout()}
              isReloading={isReloadingExams}
              isLoggingOut={isLoggingOut}
            />
          ) : null}

          {exams.length > 1 ? (
            <div className="mb-6 flex flex-wrap gap-2 border-b border-slate-100 pb-4">
              {exams.map((exam) => {
                const isActive = exam.id === resolvedSelectedExamId;
                return (
                  <button
                    key={exam.id}
                    type="button"
                    onClick={() => {
                      setSelectedExamId(exam.id);
                      setExamError(null);
                    }}
                    className={`rounded-full px-3.5 py-1.5 text-xs font-semibold transition ${
                      isActive
                        ? "bg-[#2563eb] text-white shadow-sm"
                        : "bg-slate-100 text-slate-600 hover:bg-slate-200"
                    }`}
                  >
                    {exam.subject}
                  </button>
                );
              })}
            </div>
          ) : null}

          {selectedExam ? (
            <article>
              {examError ? (
                <div
                  role="alert"
                  className="mb-5 rounded-md border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs font-medium text-red-700"
                >
                  {examError}
                </div>
              ) : null}

              <dl>
                <DetailRow label="Nama Tes" value={examDisplayName(selectedExam)} />
                <DetailRow
                  label="Status Tes"
                  value={statusLabel(selectedExam.session_status)}
                />
                {examTimeSummary ? (
                  <>
                    <DetailRow
                      label="Waktu Login / Saat Ini"
                      value={examTimeSummary.nowLabel}
                    />
                    <DetailRow
                      label="Perkiraan Selesai Ujian"
                      value={examTimeSummary.endLabel}
                    />
                  </>
                ) : null}
                <DetailRow
                  label="Alokasi Waktu Tes"
                  value={`${selectedExam.duration_minutes} Menit`}
                />
              </dl>

              {selectedExam.session_status !== "finished" ? (
                <form
                  className="mt-2"
                  onSubmit={(event) => void handleStartExam(event, selectedExam)}
                >
                  <div className="border-b border-slate-200 py-3">
                    <dt className="text-[11px] font-bold text-slate-700">
                      Token
                    </dt>
                    <dd className="mt-2">
                      <label htmlFor={`exam-token-${selectedExam.id}`} className="sr-only">
                        Token ujian
                      </label>
                      <input
                        id={`exam-token-${selectedExam.id}`}
                        name={`exam-token-${selectedExam.id}`}
                        type="text"
                        inputMode="text"
                        autoComplete="off"
                        maxLength={10}
                        value={tokens[selectedExam.id] || ""}
                        onChange={(event) =>
                          setTokens((current) => ({
                            ...current,
                            [selectedExam.id]: event.target.value
                              .toUpperCase()
                              .replace(/\s+/g, ""),
                          }))
                        }
                        className="w-full rounded-md border border-slate-300 px-3.5 py-2.5 text-center font-mono text-sm font-semibold uppercase tracking-[0.18em] text-slate-800 outline-none transition focus:border-[#2563eb] focus:ring-2 focus:ring-blue-100 sm:tracking-[0.35em]"
                        placeholder="MASUKKAN TOKEN"
                        disabled={startingExamId === selectedExam.id}
                      />
                    </dd>
                  </div>

                  <button
                    type="submit"
                    disabled={startingExamId === selectedExam.id}
                    className="mt-6 w-full rounded-full bg-[#2563eb] py-3 text-sm font-medium text-white transition-colors hover:bg-[#1d4ed8] disabled:cursor-not-allowed disabled:bg-blue-300"
                  >
                    {startingExamId === selectedExam.id
                      ? "Memproses..."
                      : selectedExam.session_status === "ongoing"
                        ? "Lanjutkan"
                        : "Mulai"}
                  </button>
                </form>
              ) : null}
            </article>
          ) : null}

        </section>
      </div>
    </main>
  );
}

function InactiveExamCard({
  variant,
  onReload,
  onLogout,
  isReloading,
  isLoggingOut,
}: {
  variant: "thank-you" | "idle";
  onReload: () => void;
  onLogout: () => void;
  isReloading: boolean;
  isLoggingOut: boolean;
}) {
  const isThankYou = variant === "thank-you";

  return (
    <div className="py-4 text-center">
      <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-slate-50">
        {isThankYou ? (
          <CheckCircle2
            className="h-8 w-8 text-green-600"
            aria-hidden="true"
          />
        ) : (
          <Info className="h-8 w-8 text-blue-600" aria-hidden="true" />
        )}
      </div>
      <h2 className="mt-4 text-xl font-bold text-slate-900">
        {isThankYou
          ? "Terima Kasih! Ujian Telah Selesai"
          : "Ujian Selesai / Tidak Ada Ujian Aktif"}
      </h2>
      <p className="mx-auto mt-3 max-w-md text-sm leading-relaxed text-slate-600">
        {isThankYou
          ? "Jawaban Anda telah berhasil dikumpulkan. Silakan kembali ke halaman login atau hubungi proktor jika membutuhkan bantuan."
          : "Anda tidak memiliki jadwal ujian yang aktif saat ini. Silakan kembali ke halaman login atau hubungi proktor jika membutuhkan bantuan."}
      </p>
      <div className="mt-8 flex flex-col items-stretch gap-3 sm:flex-row sm:justify-center">
        <button
          type="button"
          onClick={onLogout}
          disabled={isLoggingOut}
          className="inline-flex items-center justify-center gap-2 rounded-lg bg-blue-600 px-4 py-2.5 font-medium text-white transition hover:bg-blue-700 disabled:cursor-not-allowed disabled:bg-blue-400"
        >
          <ArrowLeft className="h-4 w-4" aria-hidden="true" />
          {isLoggingOut ? "Keluar..." : "Kembali ke Login"}
        </button>
        <button
          type="button"
          onClick={onReload}
          disabled={isReloading}
          className="inline-flex items-center justify-center gap-2 rounded-full border border-slate-300 bg-white px-6 py-3 text-sm font-semibold text-slate-700 transition hover:bg-slate-50 disabled:opacity-60"
        >
          <RefreshCw
            className={`h-4 w-4 ${isReloading ? "animate-spin" : ""}`}
            aria-hidden="true"
          />
          {isReloading ? "Memuat..." : "Muat Ulang"}
        </button>
      </div>
    </div>
  );
}

function DetailRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="border-b border-slate-200 py-3">
      <dt className="text-[11px] font-bold text-slate-700">{label}</dt>
      <dd className="mt-1 text-base text-slate-800">{value}</dd>
    </div>
  );
}