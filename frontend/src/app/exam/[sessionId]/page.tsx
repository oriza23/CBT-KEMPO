"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  Suspense,
} from "react";
import { useParams, useRouter } from "next/navigation";
import {
  ChevronLeft,
  ChevronRight,
  LayoutGrid,
  User,
  X,
} from "lucide-react";

import AppBrand from "@/src/components/AppBrand";
import {
  ExamWatermark,
  FullscreenGate,
  LockedScreen,
  ViolationWarning,
} from "@/src/components/exam/AntiCheatOverlays";
import CbtGradientHeader from "@/src/components/CbtGradientHeader";
import { useAppSettings } from "@/src/components/AppSettingsProvider";
import {
  apiFetch,
  clearAuthStorage,
} from "@/src/lib/api";
import { scheduleEffectTask } from "@/src/lib/scheduleEffect";
import { useUrlState } from "@/src/lib/useUrlState";
import { useAntiCheat } from "@/src/lib/useAntiCheat";
import { useAuthGuard, useClientUser } from "@/src/lib/useClientAuth";
import { cleanQuestionHtml } from "@/src/lib/questionHtml";
import type {
  ApiErrorResponse,
  Question,
  SessionQuestionsResponse,
  User as CbtUser,
} from "@/src/types/cbt";

const OPTION_LABELS = ["A", "B", "C", "D", "E"] as const;
const FONT_SIZES = {
  small: "text-sm leading-7",
  medium: "text-base leading-8",
  large: "text-lg leading-9",
} as const;

type FontSize = keyof typeof FONT_SIZES;
type SaveStatus = "idle" | "saving" | "saved" | "error";
type FinishReason = "manual" | "timeout";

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

function padTime(value: number): string {
  return String(value).padStart(2, "0");
}

function formatRemaining(ms: number): string {
  const totalSeconds = Math.max(0, Math.floor(ms / 1000));
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  return `${padTime(hours)}:${padTime(minutes)}:${padTime(seconds)}`;
}

function stripHtml(html: string): string {
  return html.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim();
}

function isAnswered(question: Question): boolean {
  if (question.question_type === "essay") {
    return Boolean(question.essay_answer?.trim());
  }
  return Boolean(question.selected_option);
}

function saveStatusLabel(status: SaveStatus): string {
  if (status === "saving") return "Menyimpan jawaban...";
  if (status === "saved") return "Jawaban tersimpan otomatis";
  if (status === "error") return "Gagal menyimpan jawaban";
  return "Siap menyimpan jawaban";
}

export default function ExamPage() {
  return (
    <Suspense
      fallback={
        <main className="flex min-h-screen items-center justify-center anbk-page-bg px-4">
          <p className="text-sm text-slate-600">Memuat soal ujian...</p>
        </main>
      }
    >
      <ExamPageContent />
    </Suspense>
  );
}

function ExamPageContent() {
  const router = useRouter();
  const { settings } = useAppSettings();
  const params = useParams<{ sessionId: string }>();
  const sessionId = Array.isArray(params.sessionId)
    ? params.sessionId[0]
    : params.sessionId;

  const [questions, setQuestions] = useState<Question[]>([]);
  // Nomor soal yang sedang dibuka (mulai dari 1) disimpan di `?soal=`.
  const [soalParam, setSoalParam] = useUrlState("soal", "1");
  const currentIndex = Math.max(
    0,
    Math.min((Number.parseInt(soalParam, 10) || 1) - 1, questions.length - 1),
  );
  const [endTime, setEndTime] = useState<string | null>(null);
  const [clockOffset, setClockOffset] = useState(0);
  const [remainingMs, setRemainingMs] = useState(0);
  const [fontSize, setFontSize] = useState<FontSize>("medium");
  const [saveStatus, setSaveStatus] = useState<SaveStatus>("idle");
  const [pageError, setPageError] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [navOpen, setNavOpen] = useState(false);
  const [infoOpen, setInfoOpen] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [timeoutOpen, setTimeoutOpen] = useState(false);
  const [isFinishing, setIsFinishing] = useState(false);
  const [isFinished, setIsFinished] = useState(false);
  const [finishError, setFinishError] = useState<string | null>(null);
  const { isAuthChecking } = useAuthGuard("student");
  const storedUser = useClientUser<CbtUser>();
  const studentLabel = storedUser
    ? `${storedUser.nisn?.trim() || "-"} - ${storedUser.full_name}`
    : "";

  const questionsRef = useRef<Question[]>([]);
  const essayTimerRef = useRef<number | null>(null);
  const essayPendingIdRef = useRef<string | null>(null);
  const unsavedIdsRef = useRef(new Set<string>());
  const refreshStatusRef = useRef<(() => Promise<void>) | null>(null);
  const finishingRef = useRef(false);
  const timeoutTriggeredRef = useRef(false);

  useEffect(() => {
    questionsRef.current = questions;
  }, [questions]);

  const currentQuestion = questions[currentIndex] ?? null;

  const currentQuestionDisplayHtml = useMemo(() => {
    if (!currentQuestion) return "";
    return cleanQuestionHtml(
      currentQuestion.content_html,
      currentQuestion.question_type,
    )
      .replace(/<img\b(?![^>]*\bloading=)/gi, '<img loading="lazy" decoding="async"')
      // Gambar soal yang filenya hilang disembunyikan, bukan tampil sebagai ikon rusak.
      .replace(
        /<img\b(?![^>]*\bonerror=)/gi,
        "<img onerror=\"this.style.display='none'\"",
      );
  }, [currentQuestion]);

  const stats = useMemo(() => {
    const answered = questions.filter(isAnswered).length;
    const doubtful = questions.filter((question) => question.is_doubtful).length;
    const unanswered = questions.length - answered;
    return { answered, doubtful, unanswered };
  }, [questions]);

  const useSplitLayout = useMemo(() => {
    if (!currentQuestion) return false;
    if (currentQuestion.image_url) return true;
    return stripHtml(currentQuestionDisplayHtml).length > 280;
  }, [currentQuestion, currentQuestionDisplayHtml]);

  const persistAnswer = useCallback(
    async (questionId: string) => {
      if (!sessionId || finishingRef.current) return;

      const question = questionsRef.current.find((item) => item.id === questionId);
      if (!question) return;

      setSaveStatus("saving");
      unsavedIdsRef.current.add(questionId);
      try {
        const response = await apiFetch(`/exams/sessions/${sessionId}/answer`, {
          method: "POST",
          body: JSON.stringify({
            question_id: question.id,
            selected_option: question.selected_option,
            essay_answer: question.essay_answer,
            is_doubtful: question.is_doubtful,
          }),
        });
        const payload: unknown = await response.json().catch(() => null);
        if (!response.ok) {
          setSaveStatus("error");
          setPageError(
            getErrorMessage(payload, "Gagal menyimpan jawaban. Coba lagi."),
          );
          if (response.status === 403) void refreshStatusRef.current?.();
          return;
        }
        unsavedIdsRef.current.delete(questionId);
        setSaveStatus("saved");
      } catch {
        setSaveStatus("error");
        setPageError(
          "Tidak dapat terhubung ke server ujian. Jawaban belum tersimpan.",
        );
      }
    },
    [sessionId],
  );

  const flushEssaySave = useCallback(() => {
    if (essayTimerRef.current != null) {
      window.clearTimeout(essayTimerRef.current);
      essayTimerRef.current = null;
    }
    const question = questionsRef.current[currentIndex];
    if (question?.question_type === "essay") {
      void persistAnswer(question.id);
    }
  }, [currentIndex, persistAnswer]);

  const finishExam = useCallback(
    async (reason: FinishReason) => {
      if (!sessionId || finishingRef.current) return;

      flushEssaySave();
      finishingRef.current = true;
      setIsFinishing(true);
      setFinishError(null);

      try {
        const response = await apiFetch(`/exams/sessions/${sessionId}/finish`, {
          method: "POST",
        });
        const payload: unknown = await response.json().catch(() => null);
        if (!response.ok) {
          finishingRef.current = false;
          timeoutTriggeredRef.current = false;
          setIsFinishing(false);
          setFinishError(
            getErrorMessage(payload, "Gagal menyelesaikan ujian. Coba lagi."),
          );
          if (reason === "timeout") {
            setTimeoutOpen(true);
          }
          return;
        }

        setIsFinished(true);
        setConfirmOpen(false);
        setTimeoutOpen(false);
        router.replace("/dashboard?finished=1");
      } catch {
        finishingRef.current = false;
        timeoutTriggeredRef.current = false;
        setIsFinishing(false);
        setFinishError(
          "Tidak dapat terhubung ke server ujian. Ujian belum diselesaikan.",
        );
        if (reason === "timeout") {
          setTimeoutOpen(true);
        }
      }
    },
    [flushEssaySave, router, sessionId],
  );

  const flushPendingAnswer = useCallback(async () => {
    const questionId = essayPendingIdRef.current;
    if (essayTimerRef.current == null || !questionId) return;
    window.clearTimeout(essayTimerRef.current);
    essayTimerRef.current = null;
    await persistAnswer(questionId);
  }, [persistAnswer]);

  // Penjaga halaman menerima semua role, jadi role siswa diperiksa eksplisit di sini.
  const antiCheatEnabled =
    !isAuthChecking &&
    storedUser?.role === "student" &&
    !isLoading &&
    questions.length > 0 &&
    !isFinished;

  const {
    active: antiCheatActive,
    violationCount,
    maxViolations,
    isLocked,
    warningReason,
    dismissWarning,
    needsFullscreen,
    hasEnteredFullscreen,
    enterFullscreen,
    applyState,
    refreshStatus,
    checkLockNow,
    isCheckingLock,
  } = useAntiCheat({
    sessionId,
    enabled: antiCheatEnabled,
    isSuppressed: () => finishingRef.current || timeoutTriggeredRef.current,
    beforeReport: flushPendingAnswer,
    onUnlocked: () => {
      setPageError(null);
      for (const questionId of unsavedIdsRef.current) {
        void persistAnswer(questionId);
      }
    },
    onSessionFinished: () => router.replace("/dashboard?finished=1"),
  });

  useEffect(() => {
    refreshStatusRef.current = refreshStatus;
  }, [refreshStatus]);

  useEffect(() => {
    if (isAuthChecking) return;

    if (!sessionId) {
      return scheduleEffectTask(() => {
        setPageError("Sesi ujian tidak valid.");
        setIsLoading(false);
      });
    }

    async function loadQuestions() {
      try {
        const response = await apiFetch(
          `/exams/sessions/${sessionId}/questions`,
        );
        const payload: unknown = await response.json().catch(() => null);

        if (!response.ok) {
          setPageError(
            getErrorMessage(payload, "Gagal mengambil soal ujian."),
          );
          return;
        }

        const data = payload as SessionQuestionsResponse;
        if (!data?.questions || !data.end_time || !data.server_time) {
          setPageError("Data soal ujian tidak valid.");
          return;
        }

        const serverMs = Date.parse(data.server_time);
        const offset = Number.isNaN(serverMs) ? 0 : serverMs - Date.now();
        setClockOffset(offset);
        setEndTime(data.end_time);
        setQuestions(data.questions);
        applyState({
          violation_count: data.violation_count,
          max_violations: data.max_violations,
          is_locked: data.is_locked,
          session_status: "ongoing",
        });
      } catch {
        setPageError(
          "Tidak dapat terhubung ke server ujian. Periksa koneksi lalu coba lagi.",
        );
      } finally {
        setIsLoading(false);
      }
    }

    return scheduleEffectTask(() => {
      void loadQuestions();
    });
  }, [applyState, isAuthChecking, sessionId]);

  useEffect(() => {
    if (!endTime) return;

    const tick = () => {
      const endMs = Date.parse(endTime);
      const nowServer = Date.now() + clockOffset;
      const nextRemaining = Number.isNaN(endMs) ? 0 : endMs - nowServer;
      setRemainingMs(nextRemaining);

      if (nextRemaining <= 0 && !timeoutTriggeredRef.current) {
        timeoutTriggeredRef.current = true;
        void finishExam("timeout");
      }
    };

    tick();
    const timer = window.setInterval(tick, 250);
    return () => window.clearInterval(timer);
  }, [clockOffset, endTime, finishExam]);

  useEffect(() => {
    return () => {
      if (essayTimerRef.current != null) {
        window.clearTimeout(essayTimerRef.current);
      }
    };
  }, []);

  function updateQuestion(questionId: string, patch: Partial<Question>) {
    const next = questionsRef.current.map((question) =>
      question.id === questionId ? { ...question, ...patch } : question,
    );
    questionsRef.current = next;
    setQuestions(next);
  }

  function goToQuestion(index: number) {
    if (index < 0 || index >= questions.length || index === currentIndex) {
      setNavOpen(false);
      return;
    }
    flushEssaySave();
    setSoalParam(String(index + 1));
    setNavOpen(false);
  }

  function handleSelectOption(option: string) {
    if (!currentQuestion || finishingRef.current) return;
    updateQuestion(currentQuestion.id, { selected_option: option });
    void persistAnswer(currentQuestion.id);
  }

  function handleEssayChange(value: string) {
    if (!currentQuestion || finishingRef.current) return;
    updateQuestion(currentQuestion.id, { essay_answer: value });
    setSaveStatus("saving");

    if (essayTimerRef.current != null) {
      window.clearTimeout(essayTimerRef.current);
    }
    const questionId = currentQuestion.id;
    essayPendingIdRef.current = questionId;
    essayTimerRef.current = window.setTimeout(() => {
      essayTimerRef.current = null;
      void persistAnswer(questionId);
    }, 1000);
  }

  function handleToggleDoubtful() {
    if (!currentQuestion || finishingRef.current) return;
    updateQuestion(currentQuestion.id, {
      is_doubtful: !currentQuestion.is_doubtful,
    });
    void persistAnswer(currentQuestion.id);
  }

  function navBoxClass(question: Question, index: number): string {
    const active = index === currentIndex;
    let colors = "border border-slate-300 bg-white text-slate-700";
    if (question.is_doubtful) {
      colors = "border border-amber-400 bg-[#facc15] text-slate-900";
    } else if (isAnswered(question)) {
      colors = "border border-[#1565c0] bg-[#007bff] text-white";
    }
    const activeRing = active ? "border-[3px] border-[#0b3c91] shadow-sm" : "";
    return `flex h-10 items-center justify-center rounded-md text-sm font-bold transition ${colors} ${activeRing}`;
  }

  const optionButtons =
    currentQuestion?.question_type === "multiple_choice" ? (
      <div className="space-y-3">
        {currentQuestion.options.map(({ key, text }, index) => {
          // Huruf tampil selalu berurutan; yang disimpan tetap huruf asli opsi.
          const selected = currentQuestion.selected_option === key;
          return (
            <button
              key={key}
              type="button"
              onClick={() => handleSelectOption(key)}
              className={`flex w-full items-start gap-3 rounded-lg border px-4 py-3.5 text-left transition ${
                selected
                  ? "border-[#1565c0] bg-blue-50/80"
                  : "border-slate-200 bg-white hover:border-blue-300 hover:bg-slate-50"
              }`}
            >
              <span
                className={`mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-sm font-bold ${
                  selected
                    ? "bg-[#007bff] text-white"
                    : "border border-slate-300 bg-white text-slate-700"
                }`}
              >
                {OPTION_LABELS[index]}
              </span>
              <span className={`text-slate-800 ${FONT_SIZES[fontSize]}`}>{text}</span>
            </button>
          );
        })}
      </div>
    ) : (
      <textarea
        value={currentQuestion?.essay_answer ?? ""}
        onChange={(event) => handleEssayChange(event.target.value)}
        className={`cbt-input min-h-[240px] w-full select-text rounded-lg px-4 py-3 text-slate-900 focus:ring-2 focus:ring-blue-100 ${FONT_SIZES[fontSize]}`}
        placeholder="Ketik jawaban essay di sini"
      />
    );

  const stimulusBlock = currentQuestion ? (
    <div className={FONT_SIZES[fontSize]}>
      <div
        className="prose max-w-none overflow-x-auto text-slate-900 [&_img]:h-auto [&_img]:max-w-full"
        dangerouslySetInnerHTML={{ __html: currentQuestionDisplayHtml }}
      />
      {currentQuestion.image_url ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={currentQuestion.image_url}
          alt={`Gambar soal nomor ${currentQuestion.question_number}`}
          loading="lazy"
          decoding="async"
          onError={(event) => {
            event.currentTarget.style.display = "none";
          }}
          className="mt-4 h-auto max-h-[480px] w-full max-w-full rounded-lg object-contain"
        />
      ) : null}
    </div>
  ) : null;

  if (isLoading) {
    return (
      <main className="flex min-h-screen items-center justify-center anbk-page-bg px-4">
        <p className="text-sm text-slate-600">Memuat soal ujian...</p>
      </main>
    );
  }

  if (pageError && questions.length === 0) {
    return (
      <main className="flex min-h-screen items-center justify-center anbk-page-bg px-4">
        <section className="w-full max-w-lg cbt-card p-8">
          <h1 className="text-xl font-bold text-slate-900">Ujian tidak dapat dibuka</h1>
          <p className="mt-3 text-sm text-red-700">{pageError}</p>
          <button
            type="button"
            onClick={() => router.replace("/dashboard")}
            className="mt-6 inline-flex h-11 items-center justify-center rounded-full bg-[#007bff] px-6 text-sm font-semibold text-white"
          >
            Kembali ke Dashboard
          </button>
        </section>
      </main>
    );
  }

  const isBlocked = isLocked || needsFullscreen || warningReason !== null;
  const watermarkText =
    antiCheatActive && storedUser
      ? `${storedUser.username} • ${storedUser.full_name}`
      : "";

  return (
    <main
      className={`min-h-screen anbk-page-bg pb-28 ${antiCheatActive ? "select-none" : ""}`}
    >
      <div inert={isBlocked}>
      <div className="sticky top-0 z-40">
      <CbtGradientHeader padding="toolbar">
        <div className="mx-auto flex w-full max-w-7xl items-center justify-between gap-2 sm:px-2">
          <AppBrand
            theme="dark"
            size="compact"
            subtitle={settings.app_subtitle.toUpperCase()}
            className="min-w-0 flex-1"
          />

          <div className="flex shrink-0 items-center gap-2">
            <p className="hidden max-w-[260px] truncate text-right text-sm font-medium sm:inline">
              {studentLabel}
            </p>
            <p className="max-w-[110px] truncate text-right text-[11px] font-medium sm:hidden">
              {studentLabel}
            </p>
            <div
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-white/30 bg-white/15"
              aria-hidden="true"
            >
              <User className="h-4 w-4" />
            </div>
          </div>
        </div>
      </CbtGradientHeader>

      <div className="border-b border-slate-200 bg-white shadow-sm">
        <div className="mx-auto flex w-full max-w-7xl flex-col gap-3 px-4 py-3 sm:flex-row sm:items-center sm:justify-between sm:px-6">
          <div className="min-w-0">
            <p className="text-sm font-semibold text-slate-800">
              Soal nomor {currentQuestion?.question_number ?? "-"}
            </p>
            <div className="mt-1.5 flex flex-wrap items-center gap-2">
              <span className="text-xs text-slate-600">Ukuran font soal:</span>
              <div className="inline-flex items-center gap-1">
                {(
                  [
                    ["small", "text-xs"],
                    ["medium", "text-sm"],
                    ["large", "text-base"],
                  ] as const
                ).map(([size, textClass]) => (
                  <button
                    key={size}
                    type="button"
                    onClick={() => setFontSize(size)}
                    className={`flex h-8 w-8 items-center justify-center rounded border font-bold transition ${
                      fontSize === size
                        ? "border-[#1565c0] bg-blue-50 text-[#0069d9]"
                        : "border-slate-300 bg-white text-slate-600 hover:border-slate-400"
                    } ${textClass}`}
                    aria-label={`Ukuran font ${size}`}
                  >
                    A
                  </button>
                ))}
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 sm:justify-end">
            <button
              type="button"
              onClick={() => setInfoOpen(true)}
              className="rounded-full bg-[#007bff] px-3 py-2 text-[11px] font-semibold uppercase tracking-wide text-white transition hover:bg-[#0069d9] sm:px-3.5 sm:text-xs"
            >
              Informasi Soal
            </button>

            <div
              className={`rounded-md border px-3 py-2 ${
                remainingMs <= 5 * 60 * 1000
                  ? "border-red-300 bg-red-50"
                  : "border-slate-300 bg-white"
              }`}
            >
              <p className="text-[10px] font-medium text-slate-600 sm:text-xs">
                Sisa Waktu:{" "}
                <span
                  className={`font-mono text-sm font-bold tabular-nums sm:text-base ${
                    remainingMs <= 5 * 60 * 1000 ? "text-red-700" : "text-slate-900"
                  }`}
                >
                  {formatRemaining(remainingMs)}
                </span>
              </p>
            </div>

            <button
              type="button"
              onClick={() => setNavOpen((open) => !open)}
              className="inline-flex items-center gap-1.5 rounded-md bg-[#007bff] px-3 py-2 text-xs font-semibold text-white transition hover:bg-[#0069d9] sm:px-3.5"
            >
              <LayoutGrid className="h-4 w-4" aria-hidden="true" />
              Daftar Soal
            </button>
          </div>
        </div>
      </div>
      </div>

      <div className="mx-auto w-full max-w-7xl px-4 py-5 sm:px-6">
        <div className="relative">
        <ExamWatermark text={watermarkText} />
        <section className="overflow-x-auto cbt-card p-4 sm:p-8">
          {pageError ? (
            <div
              role="alert"
              className="mb-4 rounded-md border border-red-200 bg-red-50 px-4 py-3 text-sm font-medium text-red-700"
            >
              {pageError}
            </div>
          ) : null}

          {currentQuestion ? (
            useSplitLayout ? (
              <div className="grid gap-6 lg:grid-cols-2 lg:gap-8">
                <div className="lg:border-r lg:border-slate-200 lg:pr-8">
                  {stimulusBlock}
                </div>
                <div>
                  {currentQuestion.question_type === "multiple_choice" ? (
                    <p className={`mb-4 font-semibold text-slate-800 ${FONT_SIZES[fontSize]}`}>
                      Pilih jawaban yang paling tepat.
                    </p>
                  ) : null}
                  {optionButtons}
                </div>
              </div>
            ) : (
              <div>
                {stimulusBlock}
                <div className="mt-6">{optionButtons}</div>
              </div>
            )
          ) : (
            <p className="text-sm text-slate-600">Tidak ada soal pada sesi ini.</p>
          )}
        </section>
        </div>
      </div>

      <footer className="fixed inset-x-0 bottom-0 z-30 border-t border-slate-200 bg-white/95 backdrop-blur-sm">
        <div className="mx-auto flex w-full max-w-7xl items-center justify-between gap-1.5 px-3 py-2.5 sm:gap-3 sm:px-6 sm:py-3">
          <button
            type="button"
            onClick={() => goToQuestion(currentIndex - 1)}
            disabled={currentIndex === 0}
            className="inline-flex min-w-0 items-center gap-1 rounded-full bg-[#dc2626] px-3 py-2.5 text-xs font-semibold text-white transition hover:bg-[#b91c1c] disabled:cursor-not-allowed disabled:opacity-50 sm:gap-2 sm:px-5 sm:text-sm"
          >
            <span className="hidden h-6 w-6 items-center justify-center rounded-full bg-white/20 sm:flex">
              <ChevronLeft className="h-4 w-4" aria-hidden="true" />
            </span>
            <span className="truncate">Soal sebelumnya</span>
          </button>

          <button
            type="button"
            onClick={handleToggleDoubtful}
            className={`shrink-0 rounded-full px-3 py-2.5 text-xs font-medium transition sm:px-5 sm:text-sm ${
              currentQuestion?.is_doubtful
                ? "bg-[#eab308] text-slate-900"
                : "bg-[#facc15] text-slate-900 hover:bg-[#eab308]"
            }`}
          >
            Ragu-ragu
          </button>

          {currentIndex === questions.length - 1 ? (
            <button
              type="button"
              onClick={() => {
                flushEssaySave();
                setConfirmOpen(true);
              }}
              className="inline-flex min-w-0 items-center gap-1 rounded-full bg-[#16a34a] px-3 py-2.5 text-xs font-semibold text-white transition hover:bg-[#15803d] sm:gap-2 sm:px-5 sm:text-sm"
            >
              Selesai
            </button>
          ) : (
            <button
              type="button"
              onClick={() => goToQuestion(currentIndex + 1)}
              className="inline-flex min-w-0 items-center gap-1 rounded-full bg-[#007bff] px-3 py-2.5 text-xs font-semibold text-white transition hover:bg-[#0069d9] sm:gap-2 sm:px-5 sm:text-sm"
            >
              <span className="truncate">Soal berikutnya</span>
              <span className="hidden h-6 w-6 items-center justify-center rounded-full bg-white/20 sm:flex">
                <ChevronRight className="h-4 w-4" aria-hidden="true" />
              </span>
            </button>
          )}
        </div>
      </footer>

      </div>

      {navOpen ? (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4"
          onClick={() => setNavOpen(false)}
          role="presentation"
        >
          <div
            className="flex max-h-[85vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl bg-white shadow-2xl"
            role="dialog"
            aria-modal="true"
            aria-labelledby="daftar-soal-title"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3 border-b border-slate-200 px-6 py-4">
              <div>
                <h2
                  id="daftar-soal-title"
                  className="text-base font-bold text-slate-800"
                >
                  Daftar Soal
                </h2>
                <p className="mt-1 text-xs text-slate-500">
                  Sudah dijawab {stats.answered} · Ragu-ragu {stats.doubtful} ·
                  Belum dijawab {stats.unanswered}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setNavOpen(false)}
                className="rounded-md p-1 text-slate-500 hover:bg-slate-100"
                aria-label="Tutup daftar soal"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="grid grid-cols-5 gap-2.5 overflow-y-auto p-6 sm:grid-cols-6 md:grid-cols-8">
              {questions.map((question, index) => (
                <button
                  key={question.id}
                  type="button"
                  onClick={() => goToQuestion(index)}
                  className={navBoxClass(question, index)}
                >
                  {question.question_number}
                </button>
              ))}
            </div>

            <div className="flex flex-wrap items-center gap-4 border-t border-slate-200 bg-slate-50 px-6 py-4 text-xs text-slate-600">
              <p className="inline-flex items-center gap-2">
                <span className="inline-block h-4 w-4 rounded-sm border border-[#1565c0] bg-[#007bff]" />
                Sudah dijawab
              </p>
              <p className="inline-flex items-center gap-2">
                <span className="inline-block h-4 w-4 rounded-sm border border-amber-400 bg-[#facc15]" />
                Ragu-ragu
              </p>
              <p className="inline-flex items-center gap-2">
                <span className="inline-block h-4 w-4 rounded-sm border border-slate-300 bg-white" />
                Belum dijawab
              </p>
              <p className="inline-flex items-center gap-2">
                <span className="inline-block h-4 w-4 rounded-sm border-[3px] border-[#0b3c91] bg-white" />
                Soal aktif
              </p>
            </div>
          </div>
        </div>
      ) : null}

      {infoOpen ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/45 px-4">
          <button
            type="button"
            className="absolute inset-0 h-full w-full cursor-default"
            aria-label="Tutup informasi soal"
            onClick={() => setInfoOpen(false)}
          />
          <div className="relative z-10 w-full max-w-sm cbt-card p-6">
            <div className="mb-4 flex items-center justify-between">
              <h2 className="text-lg font-bold text-slate-900">Informasi Soal</h2>
              <button
                type="button"
                onClick={() => setInfoOpen(false)}
                className="rounded-md p-1 text-slate-500 hover:bg-slate-100"
                aria-label="Tutup informasi"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <dl className="space-y-3 text-sm">
              <div className="flex justify-between gap-4">
                <dt className="text-slate-600">Nomor soal</dt>
                <dd className="font-semibold text-slate-900">
                  {currentQuestion?.question_number ?? "-"}
                </dd>
              </div>
              <div className="flex justify-between gap-4">
                <dt className="text-slate-600">Jenis soal</dt>
                <dd className="font-semibold text-slate-900">
                  {currentQuestion?.question_type === "essay"
                    ? "Essay"
                    : "Pilihan Ganda"}
                </dd>
              </div>
              <div className="flex justify-between gap-4">
                <dt className="text-slate-600">Status simpan</dt>
                <dd
                  className={`font-semibold ${
                    saveStatus === "error"
                      ? "text-red-600"
                      : saveStatus === "saved"
                        ? "text-green-700"
                        : "text-slate-900"
                  }`}
                >
                  {saveStatusLabel(saveStatus)}
                </dd>
              </div>
            </dl>
          </div>
        </div>
      ) : null}

      {confirmOpen ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 px-4">
          <div className="w-full max-w-md cbt-card p-6">
            <h2 className="text-lg font-bold text-slate-900">Selesaikan ujian?</h2>
            <p className="mt-2 text-sm text-slate-600">
              Periksa ringkasan jawaban sebelum mengakhiri ujian.
            </p>
            <dl className="mt-4 space-y-2 text-sm">
              <div className="flex justify-between">
                <dt>Sudah dijawab</dt>
                <dd className="font-bold">{stats.answered}</dd>
              </div>
              <div className="flex justify-between">
                <dt>Ragu-ragu</dt>
                <dd className="font-bold">{stats.doubtful}</dd>
              </div>
              <div className="flex justify-between">
                <dt>Belum dijawab</dt>
                <dd className="font-bold">{stats.unanswered}</dd>
              </div>
            </dl>
            {finishError ? (
              <p className="mt-3 text-sm font-medium text-red-700">{finishError}</p>
            ) : null}
            <div className="mt-6 flex justify-end gap-3">
              <button
                type="button"
                onClick={() => setConfirmOpen(false)}
                disabled={isFinishing}
                className="h-10 rounded-full bg-slate-200 px-5 text-sm font-semibold text-slate-700"
              >
                Batal
              </button>
              <button
                type="button"
                onClick={() => void finishExam("manual")}
                disabled={isFinishing}
                className="h-10 rounded-full bg-[#16a34a] px-5 text-sm font-bold text-white disabled:bg-green-400"
              >
                {isFinishing ? "Mengirim..." : "Ya, Selesai"}
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {needsFullscreen ? (
        <FullscreenGate
          isReturning={hasEnteredFullscreen}
          onEnter={() => void enterFullscreen()}
        />
      ) : null}

      {warningReason !== null && !isLocked ? (
        <ViolationWarning
          count={violationCount}
          max={maxViolations}
          reason={warningReason}
          onClose={dismissWarning}
        />
      ) : null}

      {isLocked ? (
        <LockedScreen
          count={violationCount}
          max={maxViolations}
          remaining={formatRemaining(remainingMs)}
          isChecking={isCheckingLock}
          onCheck={() => void checkLockNow()}
        />
      ) : null}

      {timeoutOpen ? (
        <div className="fixed inset-0 z-[80] flex items-center justify-center bg-slate-900/50 px-4">
          <div className="w-full max-w-md cbt-card p-6 text-center">
            <h2 className="text-lg font-bold text-slate-900">Waktu Ujian Telah Habis</h2>
            <p className="mt-2 text-sm text-slate-600">
              Jawaban Anda sudah dikumpulkan secara otomatis.
            </p>
            {finishError ? (
              <p className="mt-3 text-sm font-medium text-red-700">{finishError}</p>
            ) : null}
            {finishError ? (
              <button
                type="button"
                onClick={() => {
                  timeoutTriggeredRef.current = true;
                  void finishExam("timeout");
                }}
                disabled={isFinishing}
                className="mt-6 mr-3 h-11 rounded-full bg-[#16a34a] px-5 text-sm font-bold text-white disabled:bg-green-400"
              >
                {isFinishing ? "Mengirim..." : "Coba Kumpulkan Lagi"}
              </button>
            ) : null}
            <button
              type="button"
              onClick={() => {
                clearAuthStorage();
                router.replace("/login");
              }}
              className="mt-6 h-11 rounded-full bg-[#007bff] px-5 text-sm font-bold text-white"
            >
              Kembali ke Login
            </button>
          </div>
        </div>
      ) : null}
    </main>
  );
}