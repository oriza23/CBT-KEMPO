"use client";

import { Suspense, useCallback, useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import {
  BookOpen,
  Check,
  ClipboardCheck,
  ClipboardList,
  Copy,
  Download,
  ExternalLink,
  KeyRound,
  LogOut,
  MonitorPlay,
  Pause,
  Play,
  RefreshCw,
  Search,
  Settings,
  StopCircle,
  Users,
  X,
} from "lucide-react";

import AppBrand from "@/src/components/AppBrand";
import ViolationBadge from "@/src/components/ViolationBadge";
import CbtGradientHeader from "@/src/components/CbtGradientHeader";
import { useAppSettings } from "@/src/components/AppSettingsProvider";
import ProctorCacheModePanel from "@/src/components/proctor/ProctorCacheModePanel";
import ProctorSettingsPanel from "@/src/components/proctor/ProctorSettingsPanel";
import ProctorTimeSyncPanel from "@/src/components/proctor/ProctorTimeSyncPanel";
import ProctorStaffManagementPanel from "@/src/components/proctor/ProctorStaffManagementPanel";
import ProctorUpdatePanel from "@/src/components/proctor/ProctorUpdatePanel";
import ProctorAttendancePanel from "@/src/components/proctor/ProctorAttendancePanel";
import BankSoalImportPanel from "@/src/components/proctor/BankSoalImportPanel";
import { apiFetch, clearAuthStorage } from "@/src/lib/api";
import { useUrlState } from "@/src/lib/useUrlState";
import { scheduleEffectTask } from "@/src/lib/scheduleEffect";
import { useAuthGuard, useClientUser } from "@/src/lib/useClientAuth";
import {
  fetchExamSummaries,
  formatExamMonitoringLabel,
} from "@/src/lib/examSummaries";
import { formatAutoFinishTime, formatLocalTime } from "@/src/lib/settings";
import type {
  ApiErrorResponse,
  ExamSummary,
  ForceFinishAllResponse,
  ForceFinishSessionResponse,
  MonitoringRow,
  ProctorMessageResponse,
  ProctorSessionStatus,
  ProctorToggleResponse,
  ProctorTokenResponse,
  User,
} from "@/src/types/cbt";

type ProctorTab = "monitoring" | "bank" | "attendance" | "settings";
type StatusFilter = "all" | ProctorSessionStatus;

// Nama tab pada URL (`?tab=`). `import` dan `kartu` diterima sebagai alias.
const TAB_SLUGS: Record<ProctorTab, string> = {
  monitoring: "monitoring",
  bank: "bank-soal",
  attendance: "absensi",
  settings: "pengaturan",
};
const TAB_BY_SLUG: Record<string, ProctorTab> = {
  monitoring: "monitoring",
  "bank-soal": "bank",
  import: "bank",
  absensi: "attendance",
  kartu: "attendance",
  pengaturan: "settings",
};
const STATUS_FILTERS: readonly string[] = [
  "all",
  "belum_mulai",
  "ongoing",
  "finished",
];

const REFRESH_INTERVAL_MS = 10_000;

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

function getCaughtErrorMessage(error: unknown, fallback: string): string {
  if (error instanceof Error && error.message.trim()) {
    return error.message;
  }
  return fallback;
}

function isProctorUser(user: User): boolean {
  return user.role === "admin" || user.role === "proctor";
}

function statusLabel(status: ProctorSessionStatus): string {
  if (status === "ongoing") return "Mengerjakan";
  if (status === "finished") return "Selesai";
  return "Belum Mulai";
}

function statusBadgeClass(status: ProctorSessionStatus): string {
  if (status === "ongoing") {
    return "bg-blue-100 text-blue-800";
  }
  if (status === "finished") {
    return "bg-green-100 text-green-800";
  }
  return "bg-slate-100 text-slate-700";
}

function formatScore(score: string | number | null | undefined): string {
  if (score === null || score === undefined || score === "") {
    return "—";
  }
  const numeric = Number(score);
  if (!Number.isFinite(numeric)) {
    return String(score);
  }
  return numeric.toFixed(2).replace(/\.00$/, "");
}

export default function ProctorPage() {
  return (
    <Suspense
      fallback={
        <main className="flex min-h-screen items-center justify-center anbk-page-bg px-4">
          <p className="text-sm text-slate-600">Memuat panel proktor...</p>
        </main>
      }
    >
      <ProctorPageContent />
    </Suspense>
  );
}

function ProctorPageContent() {
  const router = useRouter();
  const { settings } = useAppSettings();
  useAuthGuard("proctor");
  const storedUser = useClientUser<User>();
  const user = storedUser && isProctorUser(storedUser) ? storedUser : null;
  const [tabSlug, setTabSlug] = useUrlState("tab");
  const activeTab = TAB_BY_SLUG[tabSlug] ?? "monitoring";
  const setActiveTab = (tab: ProctorTab) => setTabSlug(TAB_SLUGS[tab]);
  const [examSummaries, setExamSummaries] = useState<ExamSummary[]>([]);
  const [isLoadingExamSummaries, setIsLoadingExamSummaries] = useState(false);
  const [isRefreshingExamSummaries, setIsRefreshingExamSummaries] =
    useState(false);
  const [globalToken, setGlobalToken] = useState("");
  const [nextRotationAt, setNextRotationAt] = useState<string | null>(null);
  const [rotationMinutes, setRotationMinutes] = useState<number>(15);
  // null = ikut nilai dari server; terisi saat admin sedang mengetik.
  const [rotationDraft, setRotationDraft] = useState<string | null>(null);
  const [isSavingRotation, setIsSavingRotation] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [selectedExamId, setSelectedExamId] = useUrlState("examId");
  const [rows, setRows] = useState<MonitoringRow[]>([]);
  const [search, setSearch] = useUrlState("q");
  const [statusParam, setStatusFilter] = useUrlState("status", "all");
  const statusFilter = (
    STATUS_FILTERS.includes(statusParam) ? statusParam : "all"
  ) as StatusFilter;
  const [pageError, setPageError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionMessage, setActionMessage] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [refreshPaused, setRefreshPaused] = useState(false);
  const [isLoggingOut, setIsLoggingOut] = useState(false);
  const [isReleasingToken, setIsReleasingToken] = useState(false);
  const [tokenCopied, setTokenCopied] = useState(false);
  const [isTogglingExam, setIsTogglingExam] = useState(false);
  const [isExporting, setIsExporting] = useState(false);
  const [copiedSupervisor, setCopiedSupervisor] = useState<
    "id" | "wa" | "link" | null
  >(null);
  const [resettingUserId, setResettingUserId] = useState<string | null>(null);
  const [unlockingSessionId, setUnlockingSessionId] = useState<string | null>(null);
  const [forcingSessionId, setForcingSessionId] = useState<string | null>(null);
  const [showForceFinishAllModal, setShowForceFinishAllModal] = useState(false);
  const [isForceFinishingAll, setIsForceFinishingAll] = useState(false);
  const [lastRefreshedAt, setLastRefreshedAt] = useState<Date | null>(null);

  const selectedExam = useMemo(
    () => examSummaries.find((exam) => exam.id === selectedExamId) ?? null,
    [examSummaries, selectedExamId],
  );

  const supervisorLoginUrl =
    typeof window !== "undefined"
      ? `${window.location.origin}/supervisor/login`
      : "/supervisor/login";

  const loadGlobalToken = useCallback(async () => {
    try {
      const response = await apiFetch("/proctor/token");
      const payload: unknown = await response.json().catch(() => null);

      if (!response.ok) {
        throw new Error(getErrorMessage(payload, "Gagal mengambil token ujian."));
      }

      const data = payload as ProctorTokenResponse;
      if (!data?.token) {
        throw new Error("Data token ujian tidak valid.");
      }

      setGlobalToken(data.token);
      setNextRotationAt(data.next_rotation_at ?? null);
      if (typeof data.rotation_minutes === "number") {
        setRotationMinutes(data.rotation_minutes);
      }
      return data.token;
    } catch (error) {
      throw new Error(
        getCaughtErrorMessage(
          error,
          "Tidak dapat terhubung ke server ujian. Pastikan backend sedang berjalan.",
        ),
      );
    }
  }, []);

  const loadExamSummaries = useCallback(
    async (preferredExamId?: string, silent = false) => {
      if (!silent) {
        setIsLoadingExamSummaries(true);
      } else {
        setIsRefreshingExamSummaries(true);
      }

      try {
        const nextSummaries = await fetchExamSummaries();
        setExamSummaries(nextSummaries);

        setSelectedExamId((current) => {
          const preferred = preferredExamId || current;
          if (
            preferred &&
            nextSummaries.some((exam) => exam.id === preferred)
          ) {
            return preferred;
          }
          const firstActive = nextSummaries.find((exam) => exam.is_active);
          return firstActive?.id || nextSummaries[0]?.id || "";
        });

        return nextSummaries;
      } catch (error) {
        throw new Error(
          getCaughtErrorMessage(
            error,
            "Tidak dapat terhubung ke server ujian. Pastikan backend sedang berjalan.",
          ),
        );
      } finally {
        setIsLoadingExamSummaries(false);
        setIsRefreshingExamSummaries(false);
      }
    },
    [setSelectedExamId],
  );

  const loadMonitoring = useCallback(async (examId: string, silent = false) => {
    if (!silent) {
      setIsRefreshing(true);
    }

    try {
      const query = examId ? `?exam_id=${encodeURIComponent(examId)}` : "";
      const response = await apiFetch(`/proctor/monitoring${query}`);
      const payload: unknown = await response.json().catch(() => null);

      if (!response.ok) {
        throw new Error(
          getErrorMessage(payload, "Gagal mengambil data monitoring peserta."),
        );
      }
      if (!Array.isArray(payload)) {
        throw new Error("Data monitoring tidak valid.");
      }

      setRows(payload as MonitoringRow[]);
      setLastRefreshedAt(new Date());
      if (!silent) {
        setPageError(null);
      }
    } catch (error) {
      if (!silent) {
        setPageError(
          getCaughtErrorMessage(
            error,
            "Gagal mengambil data monitoring peserta.",
          ),
        );
      }
      throw error;
    } finally {
      if (!silent) {
        setIsRefreshing(false);
      }
    }
  }, []);


  useEffect(() => {
    if (!user) {
      return;
    }

    let cancelled = false;

    async function bootstrap() {
      try {
        const [nextSummaries] = await Promise.all([
          loadExamSummaries(),
          loadGlobalToken(),
        ]);
        if (cancelled) return;
        const urlExamId = new URLSearchParams(window.location.search).get(
          "examId",
        );
        const initialExamId =
          nextSummaries.find((exam) => exam.id === urlExamId)?.id ||
          nextSummaries.find((exam) => exam.is_active)?.id ||
          nextSummaries[0]?.id ||
          "";
        if (initialExamId) {
          await loadMonitoring(initialExamId);
        } else {
          setRows([]);
        }
      } catch (error) {
        if (!cancelled) {
          setPageError(
            getCaughtErrorMessage(
              error,
              "Tidak dapat terhubung ke server ujian. Pastikan backend sedang berjalan.",
            ),
          );
        }
      } finally {
        if (!cancelled) {
          setIsLoading(false);
        }
      }
    }

    const cancelSchedule = scheduleEffectTask(() => {
      void bootstrap();
    });

    return () => {
      cancelled = true;
      cancelSchedule();
    };
  }, [loadExamSummaries, loadGlobalToken, loadMonitoring, user]);

  useEffect(() => {
    if (!user || isLoading || activeTab !== "monitoring") {
      return;
    }

    return scheduleEffectTask(() => {
      void loadExamSummaries(selectedExamId, true).catch(() => {
        // Kesalahan sudah ditangani di bootstrap atau aksi manual.
      });
    });
  }, [activeTab, isLoading, loadExamSummaries, selectedExamId, user]);

  useEffect(() => {
    if (!selectedExamId || !user || isLoading) {
      return;
    }

    return scheduleEffectTask(() => {
      void loadMonitoring(selectedExamId).catch(() => {
        // Pesan error sudah ditampilkan oleh loadMonitoring.
      });
    });
  }, [isLoading, loadMonitoring, selectedExamId, user]);

  useEffect(() => {
    if (!user || !selectedExamId || refreshPaused) {
      return;
    }

    const timer = window.setInterval(() => {
      void loadExamSummaries(selectedExamId, true).catch(() => {
        // Tetap tampilkan ringkasan terakhir jika gagal.
      });
      void loadMonitoring(selectedExamId, true).catch(() => {
        // Biarkan data terakhir tetap tampil jika refresh latar belakang gagal.
      });
    }, REFRESH_INTERVAL_MS);

    return () => window.clearInterval(timer);
  }, [loadExamSummaries, loadMonitoring, refreshPaused, selectedExamId, user]);

  useEffect(() => {
    const timer = window.setInterval(() => {
      setNowMs(Date.now());
    }, 1000);
    return () => window.clearInterval(timer);
  }, []);

  const tokenCountdown = useMemo(() => {
    if (!nextRotationAt) {
      return "--:--";
    }
    const remainingMs = new Date(nextRotationAt).getTime() - nowMs;
    const remainingSeconds = Math.max(0, Math.ceil(remainingMs / 1000));
    const minutes = Math.floor(remainingSeconds / 60);
    const seconds = remainingSeconds % 60;
    return `${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
  }, [nextRotationAt, nowMs]);

  useEffect(() => {
    if (!nextRotationAt) {
      return;
    }
    const remainingMs = new Date(nextRotationAt).getTime() - nowMs;
    if (remainingMs > 0) {
      return;
    }
    return scheduleEffectTask(() => {
      void loadGlobalToken().catch(() => {
        // Token lama tetap ditampilkan jika pengambilan ulang gagal.
      });
    });
  }, [loadGlobalToken, nextRotationAt, nowMs]);

  const stats = useMemo(
    () => ({
      total: selectedExam?.student_count ?? 0,
      ongoing: selectedExam?.in_progress_count ?? 0,
      notStarted: selectedExam?.not_started_count ?? 0,
      finished: selectedExam?.finished_count ?? 0,
    }),
    [selectedExam],
  );

  const monitoringRows = useMemo(
    () => (selectedExamId ? rows : []),
    [rows, selectedExamId],
  );

  const ongoingRowCount = useMemo(
    () =>
      monitoringRows.filter((row) => row.session_status === "ongoing").length,
    [monitoringRows],
  );

  async function refreshMonitoringAndStats(silent = true) {
    if (!selectedExamId) return;
    await Promise.all([
      loadExamSummaries(selectedExamId, silent),
      loadMonitoring(selectedExamId, silent),
    ]);
  }

  const filteredRows = useMemo(() => {
    const keyword = search.trim().toLowerCase();
    return monitoringRows.filter((row) => {
      const matchesStatus =
        statusFilter === "all" || row.session_status === statusFilter;
      if (!matchesStatus) return false;
      if (!keyword) return true;

      const haystack = [row.full_name, row.nisn || "", row.class_name || ""]
        .join(" ")
        .toLowerCase();
      return haystack.includes(keyword);
    });
  }, [monitoringRows, search, statusFilter]);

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

  async function handleSaveRotation() {
    const minutes = Number(rotationDraft ?? rotationMinutes);
    if (!Number.isInteger(minutes) || minutes < 1 || minutes > 1440) {
      setActionError("Durasi rotasi token harus antara 1 sampai 1440 menit.");
      return;
    }

    setActionError(null);
    setActionMessage(null);
    setIsSavingRotation(true);

    try {
      const response = await apiFetch("/proctor/token/rotation", {
        method: "PUT",
        body: JSON.stringify({ minutes }),
      });
      const payload: unknown = await response.json().catch(() => null);
      if (!response.ok) {
        setActionError(getErrorMessage(payload, "Gagal menyimpan durasi rotasi token."));
        return;
      }

      const data = payload as ProctorTokenResponse;
      setGlobalToken(data.token);
      setNextRotationAt(data.next_rotation_at ?? null);
      setRotationMinutes(data.rotation_minutes ?? minutes);
      setRotationDraft(null);
      setActionMessage(`Durasi rotasi token diatur ke ${data.rotation_minutes ?? minutes} menit.`);
    } catch (error) {
      setActionError(
        getCaughtErrorMessage(
          error,
          "Tidak dapat terhubung ke server ujian. Pastikan backend sedang berjalan.",
        ),
      );
    } finally {
      setIsSavingRotation(false);
    }
  }

  async function handleReleaseToken() {
    setActionError(null);
    setActionMessage(null);
    setIsReleasingToken(true);

    try {
      const response = await apiFetch("/proctor/token/regenerate", {
        method: "POST",
      });
      const payload: unknown = await response.json().catch(() => null);
      if (!response.ok) {
        setActionError(getErrorMessage(payload, "Gagal merilis token baru."));
        return;
      }

      const data = payload as ProctorTokenResponse;
      if (!data?.token) {
        setActionError("Data token ujian tidak valid.");
        return;
      }

      setGlobalToken(data.token);
      setNextRotationAt(data.next_rotation_at ?? null);
      setActionMessage(`Token baru dirilis: ${data.token}`);
    } catch (error) {
      setActionError(
        getCaughtErrorMessage(
          error,
          "Tidak dapat terhubung ke server ujian. Pastikan backend sedang berjalan.",
        ),
      );
    } finally {
      setIsReleasingToken(false);
    }
  }

  function supervisorWaMessage(exam: ExamSummary): string {
    const code = exam.exam_code?.trim();
    return [
      "*Akses Pengawas Ujian CBT SMK*",
      `Mapel: ${exam.title}${code ? ` (${code})` : ""}`,
      `Link Login: ${supervisorLoginUrl}`,
      `ID Pengawas: ${exam.supervisor_code || "-"}`,
    ].join("\n");
  }

  async function copyTextToClipboard(
    text: string,
    onSuccess: () => void,
    onFailure: () => void,
  ) {
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
        onSuccess();
        return;
      }
    } catch {
      // Lanjut ke fallback jika izin clipboard ditolak.
    }

    try {
      const helper = document.createElement("textarea");
      helper.value = text;
      helper.setAttribute("readonly", "");
      helper.style.position = "fixed";
      helper.style.left = "-9999px";
      document.body.appendChild(helper);
      helper.select();
      const copied = document.execCommand("copy");
      document.body.removeChild(helper);
      if (!copied) {
        throw new Error("copy-failed");
      }
      onSuccess();
    } catch {
      onFailure();
    }
  }

  async function handleCopyToken() {
    const token = globalToken.trim();
    if (!token) return;

    await copyTextToClipboard(
      token,
      () => {
        setTokenCopied(true);
        setActionError(null);
        window.setTimeout(() => setTokenCopied(false), 2000);
      },
      () => {
        setActionError("Gagal menyalin token. Salin secara manual.");
      },
    );
  }

  async function copySupervisorText(kind: "id" | "wa" | "link") {
    if (kind !== "link" && !selectedExam?.supervisor_code) return;
    const text =
      kind === "id"
        ? selectedExam?.supervisor_code || ""
        : kind === "link"
          ? supervisorLoginUrl
          : selectedExam
            ? supervisorWaMessage(selectedExam)
            : "";
    if (!text) return;

    const markCopied = () => {
      setCopiedSupervisor(kind);
      setActionError(null);
      setActionMessage(
        kind === "id"
          ? "ID pengawas berhasil disalin."
          : kind === "link"
            ? "Link login pengawas berhasil disalin."
            : "Pesan WhatsApp pengawas berhasil disalin.",
      );
      window.setTimeout(() => setCopiedSupervisor(null), 2000);
    };

    await copyTextToClipboard(
      text,
      markCopied,
      () => setActionError("Gagal menyalin. Salin secara manual."),
    );
  }

  async function handleToggleExam() {
    if (!selectedExam) return;
    setActionError(null);
    setActionMessage(null);
    setIsTogglingExam(true);

    try {
      const response = await apiFetch(`/proctor/exams/${selectedExam.id}/toggle`, {
        method: "PATCH",
      });
      const payload: unknown = await response.json().catch(() => null);
      if (!response.ok) {
        setActionError(getErrorMessage(payload, "Gagal mengubah status ujian."));
        return;
      }

      const data = payload as ProctorToggleResponse;
      await loadExamSummaries(selectedExam.id, true);
      void loadMonitoring(selectedExam.id, true);
      setActionMessage(
        data.is_active ? "Ujian berhasil diaktifkan." : "Ujian berhasil dinonaktifkan.",
      );
    } catch (error) {
      setActionError(
        getCaughtErrorMessage(
          error,
          "Tidak dapat terhubung ke server ujian. Pastikan backend sedang berjalan.",
        ),
      );
    } finally {
      setIsTogglingExam(false);
    }
  }

  async function handleExportScores() {
    if (!selectedExam) return;
    setActionError(null);
    setActionMessage(null);
    setIsExporting(true);

    try {
      const response = await apiFetch(
        `/proctor/exams/${selectedExam.id}/export-scores`,
      );
      if (!response.ok) {
        const payload: unknown = await response.json().catch(() => null);
        setActionError(getErrorMessage(payload, "Gagal mengekspor nilai."));
        return;
      }

      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = `rekap-nilai-${selectedExam.title || selectedExam.id}.csv`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
      setActionMessage("Rekap nilai CSV berhasil diunduh.");
    } catch (error) {
      setActionError(
        getCaughtErrorMessage(
          error,
          "Tidak dapat terhubung ke server ujian. Pastikan backend sedang berjalan.",
        ),
      );
    } finally {
      setIsExporting(false);
    }
  }

  async function handleForceFinish(row: MonitoringRow) {
    if (!selectedExamId || !row.session_id) return;

    const confirmed = window.confirm(
      `Hentikan paksa ujian ${row.full_name}? Jawaban yang sudah tersimpan akan dinilai dan sesi akan diselesaikan.`,
    );
    if (!confirmed) return;

    setActionError(null);
    setActionMessage(null);
    setForcingSessionId(row.session_id);

    try {
      const response = await apiFetch(
        `/proctor/exams/${selectedExamId}/sessions/${row.session_id}/force-finish`,
        { method: "POST" },
      );
      const payload: unknown = await response.json().catch(() => null);
      if (!response.ok) {
        setActionError(
          getErrorMessage(payload, "Gagal menghentikan paksa ujian siswa."),
        );
        return;
      }

      const data = payload as ForceFinishSessionResponse;
      await refreshMonitoringAndStats(true);
      setActionMessage(
        `${row.full_name} dihentikan paksa. Skor: ${formatScore(data.score)}.`,
      );
    } catch (error) {
      setActionError(
        getCaughtErrorMessage(
          error,
          "Tidak dapat terhubung ke server ujian. Pastikan backend sedang berjalan.",
        ),
      );
    } finally {
      setForcingSessionId(null);
    }
  }

  async function handleForceFinishAll() {
    if (!selectedExamId || ongoingRowCount <= 0) return;

    setIsForceFinishingAll(true);
    setActionError(null);
    setActionMessage(null);

    try {
      const response = await apiFetch(
        `/proctor/exams/${selectedExamId}/force-finish-all`,
        { method: "POST" },
      );
      const payload: unknown = await response.json().catch(() => null);
      if (!response.ok) {
        setActionError(
          getErrorMessage(payload, "Gagal menghentikan paksa seluruh sesi."),
        );
        return;
      }

      const data = payload as ForceFinishAllResponse;
      setShowForceFinishAllModal(false);
      await refreshMonitoringAndStats(true);
      setActionMessage(
        `${data.forced_count} siswa berhasil dihentikan paksa pada mapel ini.`,
      );
    } catch (error) {
      setActionError(
        getCaughtErrorMessage(
          error,
          "Tidak dapat terhubung ke server ujian. Pastikan backend sedang berjalan.",
        ),
      );
    } finally {
      setIsForceFinishingAll(false);
    }
  }

  async function handleUnlock(row: MonitoringRow) {
    if (!row.session_id) return;
    const confirmed = window.confirm(
      `Buka kunci ujian ${row.full_name}?\n\n` +
        `Total pelanggaran: ${row.total_violations}×\n` +
        `Sudah pernah dibuka: ${row.unlock_count}×\n` +
        `Alasan terakhir: ${row.last_violation_reason ?? "-"}\n\n` +
        "Hitungan menuju kunci kembali ke 0; total tetap tersimpan.",
    );
    if (!confirmed) return;

    setActionError(null);
    setActionMessage(null);
    setUnlockingSessionId(row.session_id);

    try {
      const response = await apiFetch(`/proctor/sessions/${row.session_id}/unlock`, {
        method: "POST",
      });
      const payload: unknown = await response.json().catch(() => null);
      if (!response.ok) {
        setActionError(getErrorMessage(payload, "Gagal membuka kunci ujian."));
        return;
      }
      setRows((current) =>
        current.map((item) =>
          item.session_id === row.session_id
            ? {
                ...item,
                is_locked: false,
                violation_count: 0,
                unlock_count: item.unlock_count + 1,
              }
            : item,
        ),
      );
      setActionMessage(`Kunci ujian ${row.full_name} sudah dibuka.`);
    } catch (error) {
      setActionError(
        getCaughtErrorMessage(
          error,
          "Tidak dapat terhubung ke server ujian. Pastikan backend sedang berjalan.",
        ),
      );
    } finally {
      setUnlockingSessionId(null);
    }
  }

  async function handleResetLogin(row: MonitoringRow) {
    const confirmed = window.confirm(
      `Reset login ${row.full_name}? Siswa dapat masuk lagi di perangkat lain.`,
    );
    if (!confirmed) return;

    setActionError(null);
    setActionMessage(null);
    setResettingUserId(row.user_id);

    try {
      const response = await apiFetch(`/proctor/users/${row.user_id}/reset-login`, {
        method: "POST",
      });
      const payload: unknown = await response.json().catch(() => null);
      if (!response.ok) {
        setActionError(getErrorMessage(payload, "Gagal mereset login siswa."));
        return;
      }

      const data = payload as ProctorMessageResponse;
      setRows((current) =>
        current.map((item) =>
          item.user_id === row.user_id ? { ...item, is_logged_in: false } : item,
        ),
      );
      setActionMessage(data.message || "Login siswa berhasil direset.");
    } catch (error) {
      setActionError(
        getCaughtErrorMessage(
          error,
          "Tidak dapat terhubung ke server ujian. Pastikan backend sedang berjalan.",
        ),
      );
    } finally {
      setResettingUserId(null);
    }
  }

  if (!user || isLoading) {
    return (
      <main className="flex min-h-screen items-center justify-center anbk-page-bg px-4">
        <p className="text-sm text-slate-600">Memuat panel proktor...</p>
      </main>
    );
  }

  const questionTotal = selectedExam?.question_count ?? 0;

  return (
    <main className="min-h-screen anbk-page-bg print:bg-white">
      <CbtGradientHeader padding="compact" printHidden>
        <div className="mx-auto flex w-full max-w-7xl items-center justify-between gap-2 sm:gap-3">
          <AppBrand
            theme="dark"
            size="compact"
            subtitle="Panel Proktor"
            fallbackIcon={ClipboardCheck}
            className="min-w-0 flex-1"
          />

          <div className="flex shrink-0 items-center justify-end gap-2 sm:gap-3">
            <p className="hidden truncate text-sm font-medium sm:inline sm:max-w-none">
              {user.full_name}
              <span className="ml-2 rounded-full bg-white/20 px-2 py-0.5 text-xs uppercase tracking-wide">
                {user.role}
              </span>
            </p>
            <p className="max-w-[110px] truncate text-[11px] font-medium sm:hidden">
              {user.full_name}
            </p>
            <button
              type="button"
              onClick={() => void handleLogout()}
              disabled={isLoggingOut}
              className="cbt-header-logout inline-flex h-10 items-center gap-2 rounded-md px-3 text-sm font-semibold"
            >
              <LogOut className="h-4 w-4" aria-hidden="true" />
              {isLoggingOut ? "Keluar..." : "Logout"}
            </button>
          </div>
        </div>
      </CbtGradientHeader>

      <div className="mx-auto grid w-full max-w-7xl grid-cols-1 gap-4 px-4 py-6 print:block print:max-w-none print:px-0 print:py-0 lg:grid-cols-[240px_minmax(0,1fr)] lg:gap-6">
        <aside className="cbt-card h-fit p-3 print:hidden">
          <p className="hidden px-3 pb-2 text-xs font-bold uppercase tracking-wide text-slate-500 lg:block">
            Navigasi
          </p>
          <nav className="flex gap-2 overflow-x-auto lg:flex-col lg:space-y-1 lg:overflow-visible">
            <button
              type="button"
              onClick={() => setActiveTab("monitoring")}
              className={`flex shrink-0 items-center gap-2 rounded-lg px-3 py-2.5 text-left text-sm font-semibold transition lg:w-full ${
                activeTab === "monitoring"
                  ? "cbt-nav-active"
                  : "text-slate-700 hover:bg-slate-100"
              }`}
            >
              <MonitorPlay className="h-4 w-4" aria-hidden="true" />
              Monitoring & Token
            </button>
            <button
              type="button"
              onClick={() => setActiveTab("bank")}
              className={`flex shrink-0 items-center gap-2 rounded-lg px-3 py-2.5 text-left text-sm font-semibold transition lg:w-full ${
                activeTab === "bank"
                  ? "cbt-nav-active"
                  : "text-slate-700 hover:bg-slate-100"
              }`}
            >
              <BookOpen className="h-4 w-4" aria-hidden="true" />
              Bank Soal / Import
            </button>
            <button
              type="button"
              onClick={() => setActiveTab("attendance")}
              className={`flex shrink-0 items-center gap-2 rounded-lg px-3 py-2.5 text-left text-sm font-semibold transition lg:w-full ${
                activeTab === "attendance"
                  ? "cbt-nav-active"
                  : "text-slate-700 hover:bg-slate-100"
              }`}
            >
              <ClipboardList className="h-4 w-4" aria-hidden="true" />
              Absensi & Kartu
            </button>
            <button
              type="button"
              onClick={() => setActiveTab("settings")}
              className={`flex shrink-0 items-center gap-2 rounded-lg px-3 py-2.5 text-left text-sm font-semibold transition lg:w-full ${
                activeTab === "settings"
                  ? "cbt-nav-active"
                  : "text-slate-700 hover:bg-slate-100"
              }`}
            >
              <Settings className="h-4 w-4" aria-hidden="true" />
              Pengaturan
            </button>
          </nav>
        </aside>

        <div className="min-w-0 space-y-6">
          {activeTab === "monitoring" ? (
            <section className="rounded-xl border border-blue-100 bg-blue-50 px-6 py-8 text-center shadow-md">
              <p className="text-xs font-bold uppercase tracking-[0.3em] text-blue-800">
                Token Ujian
              </p>
              <p className="mt-3 break-all font-mono text-2xl font-black uppercase tracking-[0.18em] text-blue-950 sm:text-5xl sm:tracking-[0.45em]">
                {globalToken || "------"}
              </p>
              <p className="mt-3 text-sm text-blue-900">
                Token ini berlaku untuk semua ujian yang aktif.
              </p>
              <p className="mt-2 font-mono text-sm font-bold text-blue-950">
                Otomatis ganti dalam: {tokenCountdown}
              </p>
              <div className="mt-5 flex flex-wrap items-center justify-center gap-2 text-sm text-blue-950">
                <label htmlFor="token-rotation-minutes" className="font-semibold">
                  Ganti token otomatis setiap
                </label>
                <input
                  id="token-rotation-minutes"
                  type="number"
                  min={1}
                  max={1440}
                  inputMode="numeric"
                  value={rotationDraft ?? String(rotationMinutes)}
                  onChange={(event) => setRotationDraft(event.target.value)}
                  className="w-24 rounded-lg border border-blue-200 bg-white px-3 py-2 text-center font-bold text-blue-950"
                />
                <span className="font-semibold">menit</span>
                <button
                  type="button"
                  onClick={() => void handleSaveRotation()}
                  disabled={isSavingRotation}
                  className="cbt-btn-primary inline-flex items-center rounded-md px-4 py-2 text-sm font-bold"
                >
                  {isSavingRotation ? "Menyimpan..." : "Simpan Durasi"}
                </button>
              </div>
              <p className="mt-2 text-xs text-blue-900">
                Rentang 1–1440 menit. Tombol &quot;Rilis Token Baru&quot; tetap bisa dipakai kapan saja.
              </p>
              <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
                <button
                  type="button"
                  onClick={() => void handleCopyToken()}
                  disabled={!globalToken.trim()}
                  className="flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-4 py-2.5 font-medium text-slate-700 transition hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {tokenCopied ? (
                    <Check className="h-4 w-4 text-green-600" aria-hidden="true" />
                  ) : (
                    <Copy className="h-4 w-4" aria-hidden="true" />
                  )}
                  {tokenCopied ? "Tersalin!" : "Salin Token"}
                </button>
                <button
                  type="button"
                  onClick={() => void handleReleaseToken()}
                  disabled={isReleasingToken}
                  className="cbt-btn-primary inline-flex items-center gap-2 rounded-md px-5 py-2.5 text-sm font-bold"
                >
                  <KeyRound className="h-4 w-4" aria-hidden="true" />
                  {isReleasingToken ? "Merilis..." : "Rilis Token Baru"}
                </button>
              </div>
              {actionError ? (
                <div
                  role="alert"
                  className="mt-4 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm font-medium text-red-700"
                >
                  {actionError}
                </div>
              ) : null}
              {actionMessage ? (
                <div className="mt-4 rounded-lg border border-green-200 bg-green-50 px-4 py-3 text-sm font-medium text-green-800">
                  {actionMessage}
                </div>
              ) : null}
            </section>
          ) : null}

          {pageError ? (
            <div
              role="alert"
              className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm font-medium text-red-700"
            >
              {pageError}
            </div>
          ) : null}

          {activeTab === "monitoring" ? (
            <>
              <section className="cbt-card p-6">
                <div className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
                  <div className="w-full lg:max-w-md">
                    <label
                      htmlFor="exam-select"
                      className="mb-2 block text-sm font-semibold text-slate-700"
                    >
                      Pilih Ujian
                    </label>
                    {examSummaries.length === 0 ? (
                      <p className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-950">
                        Belum ada mata pelajaran. Silakan upload Excel &amp; Word
                        di menu Bank Soal / Import.
                      </p>
                    ) : (
                      <select
                        id="exam-select"
                        value={selectedExamId}
                        onChange={(event) =>
                          setSelectedExamId(event.target.value)
                        }
                        className="h-12 w-full rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-900 outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-100"
                      >
                        {examSummaries.map((exam) => (
                          <option key={exam.id} value={exam.id}>
                            {formatExamMonitoringLabel(exam)}
                          </option>
                        ))}
                      </select>
                    )}
                    {selectedExam?.end_time ? (
                      <p className="mt-2 text-xs font-semibold text-slate-600">
                        Berakhir Otomatis:{" "}
                        {formatAutoFinishTime(
                          selectedExam.end_time,
                          settings.app_timezone,
                        )}
                      </p>
                    ) : null}
                  </div>

                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() => void handleToggleExam()}
                      disabled={!selectedExam || isTogglingExam}
                      className={`inline-flex h-11 items-center rounded-lg px-4 text-sm font-bold text-white transition disabled:cursor-not-allowed disabled:opacity-60 ${
                        selectedExam?.is_active
                          ? "bg-amber-600 hover:bg-amber-700"
                          : "bg-green-700 hover:bg-green-800"
                      }`}
                    >
                      {isTogglingExam
                        ? "Memproses..."
                        : selectedExam?.is_active
                          ? "Nonaktifkan Ujian"
                          : "Aktifkan Ujian"}
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleExportScores()}
                      disabled={!selectedExam || isExporting}
                      className="inline-flex h-11 items-center gap-2 cbt-btn-primary rounded-lg px-4 text-sm font-bold"
                    >
                      <Download className="h-4 w-4" aria-hidden="true" />
                      {isExporting ? "Mengunduh..." : "Export Nilai (CSV)"}
                    </button>
                  </div>
                </div>

                <div className="mt-5 rounded-xl border border-slate-200 bg-slate-50 px-4 py-4">
                  <p className="text-xs font-bold uppercase tracking-wide text-slate-500">
                    ID Login Pengawas
                  </p>
                  <div className="mt-2 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                    <p className="font-mono text-2xl font-black tracking-wide text-slate-900">
                      {selectedExam?.supervisor_code || "Belum tersedia"}
                    </p>
                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        onClick={() => void copySupervisorText("id")}
                        disabled={!selectedExam?.supervisor_code}
                        className="inline-flex h-10 items-center gap-2 rounded-lg border border-slate-300 bg-white px-3 text-sm font-semibold text-slate-700 hover:bg-slate-100 disabled:opacity-60"
                      >
                        <Copy className="h-4 w-4" aria-hidden="true" />
                        {copiedSupervisor === "id" ? "Tersalin" : "Salin ID"}
                      </button>
                      <button
                        type="button"
                        onClick={() => void copySupervisorText("wa")}
                        disabled={!selectedExam?.supervisor_code}
                        className="inline-flex h-10 items-center gap-2 rounded-lg bg-green-700 px-3 text-sm font-semibold text-white hover:bg-green-800 disabled:opacity-60"
                      >
                        <Copy className="h-4 w-4" aria-hidden="true" />
                        {copiedSupervisor === "wa" ? "Tersalin" : "Salin Pesan WA"}
                      </button>
                    </div>
                  </div>
                  <div className="mt-4 flex flex-col gap-3 rounded-lg border border-slate-200 bg-white px-3 py-3 sm:flex-row sm:items-center sm:justify-between">
                    <a
                      href={supervisorLoginUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 text-sm font-semibold text-blue-700 underline decoration-blue-300 underline-offset-2 hover:text-blue-800 hover:decoration-blue-700"
                    >
                      Link Login Pengawas
                      <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                    </a>
                    <div className="flex flex-wrap gap-2">
                      <a
                        href={supervisorLoginUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex h-9 items-center gap-2 rounded-lg border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-100"
                      >
                        <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                        Buka
                      </a>
                      <button
                        type="button"
                        onClick={() => void copySupervisorText("link")}
                        className="inline-flex h-9 items-center gap-2 rounded-lg border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-100"
                      >
                        <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                        {copiedSupervisor === "link" ? "Tersalin" : "Salin Link"}
                      </button>
                    </div>
                  </div>
                  <p className="mt-2 text-xs text-slate-500">
                    ID ini tetap sama saat ujian diaktifkan atau dinonaktifkan.
                    Pengawas hanya bisa masuk jika ujian sedang aktif.
                  </p>
                </div>
              </section>

              <section className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
                {[
                  { label: "Total Siswa", value: stats.total, icon: Users },
                  {
                    label: "Sedang Mengerjakan",
                    value: stats.ongoing,
                    icon: MonitorPlay,
                  },
                  {
                    label: "Belum Login",
                    value: stats.notStarted,
                    icon: KeyRound,
                  },
                  { label: "Selesai", value: stats.finished, icon: ClipboardCheck },
                ].map((card) => (
                  <article
                    key={card.label}
                    className="cbt-card p-4"
                  >
                    <div className="flex items-center justify-between">
                      <p className="text-sm font-semibold text-slate-600">
                        {card.label}
                      </p>
                      <card.icon className="h-4 w-4 text-blue-700" aria-hidden="true" />
                    </div>
                    <p className="mt-3 text-3xl font-black text-slate-900">
                      {card.value}
                    </p>
                  </article>
                ))}
              </section>

              <section className="cbt-card overflow-hidden">
                <div className="flex flex-col gap-4 border-b border-slate-200 px-6 py-4 lg:flex-row lg:items-center lg:justify-between">
                  <div>
                    <h2 className="text-lg font-bold text-slate-900">
                      Monitoring Peserta
                    </h2>
                    <p className="mt-1 text-xs text-slate-500">
                      {refreshPaused
                        ? "Refresh otomatis dijeda."
                        : "Data diperbarui otomatis setiap 10 detik."}
                      {lastRefreshedAt
                        ? ` Terakhir: ${lastRefreshedAt.toLocaleTimeString("id-ID")}`
                        : ""}
                    </p>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() => setRefreshPaused((current) => !current)}
                      className="inline-flex h-10 items-center gap-2 rounded-lg border border-slate-300 px-3 text-sm font-semibold text-slate-700 hover:bg-slate-50"
                    >
                      {refreshPaused ? (
                        <Play className="h-4 w-4" aria-hidden="true" />
                      ) : (
                        <Pause className="h-4 w-4" aria-hidden="true" />
                      )}
                      {refreshPaused ? "Resume Refresh" : "Pause Refresh"}
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        selectedExamId
                          ? void loadMonitoring(selectedExamId).catch(() => {
                              // Pesan error sudah ditampilkan oleh loadMonitoring.
                            })
                          : undefined
                      }
                      disabled={!selectedExamId || isRefreshing}
                      className="inline-flex h-10 items-center gap-2 rounded-lg border border-slate-300 px-3 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-60"
                    >
                      <RefreshCw
                        className={`h-4 w-4 ${isRefreshing ? "animate-spin" : ""}`}
                        aria-hidden="true"
                      />
                      Refresh
                    </button>
                    <button
                      type="button"
                      onClick={() => setShowForceFinishAllModal(true)}
                      disabled={
                        !selectedExamId ||
                        ongoingRowCount < 1 ||
                        isForceFinishingAll
                      }
                      className="inline-flex h-10 items-center gap-2 rounded-lg border border-orange-300 bg-orange-600 px-3 text-sm font-bold text-white hover:bg-orange-700 disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      <StopCircle className="h-4 w-4" aria-hidden="true" />
                      Force Finish All
                    </button>
                  </div>
                </div>

                <div className="grid gap-3 px-6 py-4 md:grid-cols-[minmax(0,1fr)_220px]">
                  <label className="relative block">
                    <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                    <input
                      type="search"
                      value={search}
                      onChange={(event) => setSearch(event.target.value)}
                      placeholder="Cari nama, NISN, atau kelas"
                      className="h-11 w-full rounded-lg border border-slate-300 pl-10 pr-3 text-sm outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-100"
                    />
                  </label>
                  <select
                    value={statusFilter}
                    onChange={(event) =>
                      setStatusFilter(event.target.value as StatusFilter)
                    }
                    className="h-11 rounded-lg border border-slate-300 px-3 text-sm outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-100"
                  >
                    <option value="all">Semua status</option>
                    <option value="belum_mulai">Belum Mulai</option>
                    <option value="ongoing">Mengerjakan</option>
                    <option value="finished">Selesai</option>
                  </select>
                </div>

                <div className="overflow-x-auto">
                  <table className="min-w-full text-left text-sm">
                    <thead className="bg-slate-50 text-xs font-bold uppercase tracking-wide text-slate-500">
                      <tr>
                        <th className="px-4 py-3">No</th>
                        <th className="px-4 py-3">NISN</th>
                        <th className="px-4 py-3">Nama Siswa</th>
                        <th className="px-4 py-3">Kelas</th>
                        <th className="px-4 py-3">Status Login</th>
                        <th className="px-4 py-3">Status Ujian</th>
                        <th className="px-4 py-3">Progres Jawaban</th>
                        <th className="px-4 py-3">Pelanggaran</th>
                        <th className="px-4 py-3">Nilai</th>
                        <th className="px-4 py-3">Waktu Mulai</th>
                        <th className="px-4 py-3">Aksi</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {filteredRows.length === 0 ? (
                        <tr>
                          <td
                            colSpan={11}
                            className="px-4 py-8 text-center text-slate-500"
                          >
                            Tidak ada peserta yang sesuai filter.
                          </td>
                        </tr>
                      ) : (
                        filteredRows.map((row, index) => (
                          <tr key={row.user_id} className="hover:bg-slate-50">
                            <td className="px-4 py-3 text-slate-600">{index + 1}</td>
                            <td className="px-4 py-3 font-medium text-slate-800">
                              {row.nisn || "-"}
                            </td>
                            <td className="px-4 py-3 font-semibold text-slate-900">
                              {row.full_name}
                            </td>
                            <td className="px-4 py-3 text-slate-700">
                              {row.class_name || "-"}
                            </td>
                            <td className="px-4 py-3">
                              <span className="inline-flex items-center gap-2">
                                <span
                                  className={`h-2.5 w-2.5 rounded-full ${
                                    row.is_logged_in ? "bg-green-500" : "bg-slate-300"
                                  }`}
                                  aria-hidden="true"
                                />
                                {row.is_logged_in ? "Login" : "Offline"}
                              </span>
                            </td>
                            <td className="px-4 py-3">
                              <span
                                className={`inline-flex rounded-full px-2.5 py-1 text-xs font-bold ${statusBadgeClass(
                                  row.session_status,
                                )}`}
                              >
                                {statusLabel(row.session_status)}
                              </span>
                            </td>
                            <td className="px-4 py-3 font-mono text-slate-800">
                              {row.answered_count}/{questionTotal}
                            </td>
                            <td className="px-4 py-3">
                              <ViolationBadge
                                hasSession={row.session_id !== null}
                                count={row.violation_count}
                                max={row.max_violations}
                                isLocked={row.is_locked}
                                reason={row.last_violation_reason}
                                total={row.total_violations}
                                unlockCount={row.unlock_count}
                              />
                            </td>
                            <td className="px-4 py-3 font-semibold text-slate-900">
                              {row.session_status === "finished"
                                ? formatScore(row.score)
                                : "—"}
                            </td>
                            <td className="px-4 py-3 text-xs text-slate-700">
                              {row.start_time
                                ? formatLocalTime(
                                    row.start_time,
                                    settings.app_timezone,
                                  )
                                : "-"}
                            </td>
                            <td className="px-4 py-3">
                              <div className="flex flex-wrap gap-2">
                                {row.is_locked &&
                                row.session_status === "ongoing" &&
                                row.session_id ? (
                                  <button
                                    type="button"
                                    onClick={() => void handleUnlock(row)}
                                    disabled={unlockingSessionId === row.session_id}
                                    className="rounded-lg bg-green-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-green-700 disabled:opacity-60"
                                  >
                                    {unlockingSessionId === row.session_id
                                      ? "Membuka..."
                                      : "Buka Kunci"}
                                  </button>
                                ) : null}
                                {row.session_status === "ongoing" &&
                                row.session_id ? (
                                  <button
                                    type="button"
                                    onClick={() => void handleForceFinish(row)}
                                    disabled={
                                      forcingSessionId === row.session_id
                                    }
                                    className="rounded-lg border border-orange-300 bg-orange-50 px-3 py-1.5 text-xs font-bold text-orange-900 hover:bg-orange-100 disabled:opacity-60"
                                  >
                                    {forcingSessionId === row.session_id
                                      ? "Menghentikan..."
                                      : "Force Finish"}
                                  </button>
                                ) : null}
                                <button
                                  type="button"
                                  onClick={() => void handleResetLogin(row)}
                                  disabled={resettingUserId === row.user_id}
                                  className="rounded-lg border border-red-200 px-3 py-1.5 text-xs font-bold text-red-700 hover:bg-red-50 disabled:opacity-60"
                                >
                                  {resettingUserId === row.user_id
                                    ? "Mereset..."
                                    : "Reset Login"}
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

              {showForceFinishAllModal && selectedExam ? (
                <div
                  className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4"
                  role="dialog"
                  aria-modal="true"
                  aria-labelledby="force-finish-all-title"
                >
                  <div className="w-full max-w-md cbt-card p-6">
                    <div className="flex items-start justify-between gap-3">
                      <h2
                        id="force-finish-all-title"
                        className="text-lg font-bold text-slate-900"
                      >
                        Force Finish All
                      </h2>
                      <button
                        type="button"
                        onClick={() => setShowForceFinishAllModal(false)}
                        disabled={isForceFinishingAll}
                        className="rounded-lg p-1 text-slate-500 hover:bg-slate-100"
                        aria-label="Tutup"
                      >
                        <X className="h-5 w-5" aria-hidden="true" />
                      </button>
                    </div>
                    <p className="mt-3 text-sm text-slate-700">
                      Anda akan menghentikan paksa{" "}
                      <strong>{ongoingRowCount}</strong> siswa yang sedang
                      mengerjakan mapel{" "}
                      <strong>{selectedExam.title}</strong>
                      {selectedExam.exam_code
                        ? ` (${selectedExam.exam_code})`
                        : ""}
                      . Skor dihitung dari jawaban yang sudah tersimpan.
                    </p>
                    <p className="mt-2 text-xs font-medium text-slate-500">
                      Mapel lain tidak akan terpengaruh — hanya sesi dengan exam
                      ID mapel yang dipilih.
                    </p>
                    <div className="mt-6 flex flex-wrap justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => setShowForceFinishAllModal(false)}
                        disabled={isForceFinishingAll}
                        className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-60"
                      >
                        Batal
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleForceFinishAll()}
                        disabled={isForceFinishingAll}
                        className="inline-flex items-center gap-2 rounded-lg bg-orange-600 px-4 py-2 text-sm font-bold text-white hover:bg-orange-700 disabled:opacity-60"
                      >
                        <StopCircle className="h-4 w-4" aria-hidden="true" />
                        {isForceFinishingAll
                          ? "Memproses..."
                          : "Ya, Hentikan Semua"}
                      </button>
                    </div>
                  </div>
                </div>
              ) : null}
            </>
          ) : activeTab === "bank" ? (
            <BankSoalImportPanel
              examSummaries={examSummaries}
              isLoadingExamSummaries={isLoadingExamSummaries}
              isRefreshingExamSummaries={isRefreshingExamSummaries}
              onRefreshExamSummaries={async (silent) => {
                await loadExamSummaries(selectedExamId, silent);
              }}
            />
          ) : activeTab === "attendance" ? (
            <ProctorAttendancePanel examSummaries={examSummaries} />
          ) : (
            <>
              <ProctorCacheModePanel />
              <div className="mt-6">
                <ProctorSettingsPanel />
              </div>
              <div className="mt-6">
                <ProctorTimeSyncPanel canSync={user?.role === "admin"} />
              </div>
              {user ? (
                <ProctorStaffManagementPanel currentUserId={user.id} />
              ) : null}
              {user?.role === "admin" ? <ProctorUpdatePanel /> : null}
            </>
          )}
        </div>
      </div>
    </main>
  );
}
