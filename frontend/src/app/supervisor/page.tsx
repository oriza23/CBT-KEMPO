"use client";

import { Suspense, useCallback, useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import {
  ClipboardCheck,
  KeyRound,
  LogOut,
  MonitorPlay,
  RefreshCw,
  Search,
  Users,
} from "lucide-react";

import AppBrand from "@/src/components/AppBrand";
import ViolationBadge from "@/src/components/ViolationBadge";
import CbtGradientHeader from "@/src/components/CbtGradientHeader";
import { useAppSettings } from "@/src/components/AppSettingsProvider";
import { apiFetch, clearAuthStorage } from "@/src/lib/api";
import { scheduleEffectTask } from "@/src/lib/scheduleEffect";
import { useUrlState } from "@/src/lib/useUrlState";
import {
  useClientStorageItem,
  useAuthGuard,
} from "@/src/lib/useClientAuth";
import { formatLocalTime } from "@/src/lib/settings";
import type {
  ApiErrorResponse,
  ProctorSessionStatus,
  SupervisorDashboardResponse,
  SupervisorExam,
  SupervisorStudentRow,
} from "@/src/types/cbt";

const SUPERVISOR_EXAM_KEY = "cbt_supervisor_exam";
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

function statusLabel(status: ProctorSessionStatus): string {
  if (status === "ongoing") return "Mengerjakan";
  if (status === "finished") return "Selesai";
  return "Belum Mulai";
}

function statusBadgeClass(status: ProctorSessionStatus): string {
  if (status === "ongoing") return "bg-blue-100 text-blue-800";
  if (status === "finished") return "bg-green-100 text-green-800";
  return "bg-slate-100 text-slate-700";
}

export default function SupervisorDashboardPage() {
  return (
    <Suspense
      fallback={
        <main className="flex min-h-screen items-center justify-center anbk-page-bg px-4">
          <p className="text-sm text-slate-600">Memuat panel pengawas...</p>
        </main>
      }
    >
      <SupervisorDashboardPageContent />
    </Suspense>
  );
}

function SupervisorDashboardPageContent() {
  const router = useRouter();
  const { settings } = useAppSettings();
  const { isAuthChecking } = useAuthGuard("supervisor");
  const rawCachedExam = useClientStorageItem(SUPERVISOR_EXAM_KEY);
  const cachedExam = useMemo(() => {
    if (!rawCachedExam) {
      return null;
    }
    try {
      return JSON.parse(rawCachedExam) as SupervisorExam;
    } catch {
      return null;
    }
  }, [rawCachedExam]);
  const [liveExam, setExam] = useState<SupervisorExam | null>(null);
  const exam = liveExam ?? cachedExam;
  const [globalToken, setGlobalToken] = useState("");
  const [questionCount, setQuestionCount] = useState(0);
  const [students, setStudents] = useState<SupervisorStudentRow[]>([]);
  const [search, setSearch] = useUrlState("q");
  const [pageError, setPageError] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [isLoggingOut, setIsLoggingOut] = useState(false);
  const [resettingUserId, setResettingUserId] = useState<string | null>(null);
  const [unlockingSessionId, setUnlockingSessionId] = useState<string | null>(null);
  const [lastRefreshedAt, setLastRefreshedAt] = useState<Date | null>(null);

  const logoutToLogin = useCallback(() => {
    clearAuthStorage();
    router.replace("/supervisor/login");
  }, [router]);

  const loadDashboard = useCallback(
    async (silent = false) => {
      if (!silent) {
        setIsRefreshing(true);
      }

      try {
        const response = await apiFetch("/supervisor/dashboard");
        const payload: unknown = await response.json().catch(() => null);

        if (response.status === 403) {
          // Ditampilkan juga saat polling senyap; sesi tidak dihapus.
          setPageError(
            getErrorMessage(payload, "Akses pengawasan sedang ditutup."),
          );
        }
        if (!response.ok) {
          throw new Error(
            getErrorMessage(payload, "Gagal mengambil data pengawasan."),
          );
        }

        const data = payload as SupervisorDashboardResponse;
        if (!data?.exam || !Array.isArray(data.students)) {
          throw new Error("Data pengawasan tidak valid.");
        }

        setExam(data.exam);
        setGlobalToken(data.global_exam_token);
        setQuestionCount(data.question_count);
        setStudents(data.students);
        setLastRefreshedAt(new Date());
        setPageError(null);
        localStorage.setItem(SUPERVISOR_EXAM_KEY, JSON.stringify(data.exam));
      } catch (error) {
        if (!silent) {
          setPageError(
            error instanceof Error && error.message.trim()
              ? error.message
              : "Tidak dapat terhubung ke server ujian.",
          );
        }
        throw error;
      } finally {
        if (!silent) {
          setIsRefreshing(false);
        }
      }
    },
    [],
  );

  useEffect(() => {
    if (isAuthChecking) return;

    const rawExam = localStorage.getItem(SUPERVISOR_EXAM_KEY);
    if (rawExam) {
      try {
        JSON.parse(rawExam);
      } catch {
        localStorage.removeItem(SUPERVISOR_EXAM_KEY);
      }
    }

    let cancelled = false;

    async function bootstrap() {
      try {
        await loadDashboard();
      } catch {
        // Pesan error sudah ditampilkan oleh loadDashboard.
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
  }, [isAuthChecking, loadDashboard]);

  useEffect(() => {
    if (isLoading) {
      return;
    }

    const timer = window.setInterval(() => {
      void loadDashboard(true).catch(() => {
        // Biarkan data terakhir tampil jika refresh latar belakang gagal.
      });
    }, REFRESH_INTERVAL_MS);

    return () => window.clearInterval(timer);
  }, [isLoading, loadDashboard]);

  const stats = useMemo(() => {
    const totalSiswa = students.length;
    const sedangMengerjakan = students.filter(
      (row) => row.session_status === "ongoing",
    ).length;
    const selesai = students.filter(
      (row) => row.session_status === "finished",
    ).length;
    const belumLogin = Math.max(
      totalSiswa - sedangMengerjakan - selesai,
      0,
    );

    return {
      totalSiswa,
      sedangMengerjakan,
      belumLogin,
      selesai,
    };
  }, [students]);

  const filteredStudents = useMemo(() => {
    const keyword = search.trim().toLowerCase();
    if (!keyword) return students;
    return students.filter((row) => {
      const haystack = [row.full_name, row.nisn || "", row.class_name || ""]
        .join(" ")
        .toLowerCase();
      return haystack.includes(keyword);
    });
  }, [search, students]);

  async function handleLogout() {
    setIsLoggingOut(true);
    logoutToLogin();
  }

  async function handleResetLogin(row: SupervisorStudentRow) {
    setResettingUserId(row.user_id);
    setPageError(null);

    try {
      const response = await apiFetch(
        `/supervisor/users/${row.user_id}/reset-login`,
        { method: "POST" },
      );
      const payload: unknown = await response.json().catch(() => null);

      if (!response.ok) {
        setPageError(getErrorMessage(payload, "Gagal mereset login siswa."));
        return;
      }

      await loadDashboard(true);
    } catch (error) {
      setPageError(
        error instanceof Error && error.message.trim()
          ? error.message
          : "Tidak dapat terhubung ke server ujian.",
      );
    } finally {
      setResettingUserId(null);
    }
  }

  async function handleUnlock(row: SupervisorStudentRow) {
    if (!row.session_id) return;
    const confirmed = window.confirm(
      `Buka kunci ujian ${row.full_name}?\n\n` +
        `Total pelanggaran: ${row.total_violations}×\n` +
        `Sudah pernah dibuka: ${row.unlock_count}×\n` +
        `Alasan terakhir: ${row.last_violation_reason ?? "-"}\n\n` +
        "Hitungan menuju kunci kembali ke 0; total tetap tersimpan.",
    );
    if (!confirmed) return;

    setUnlockingSessionId(row.session_id);
    setPageError(null);

    try {
      const response = await apiFetch(
        `/supervisor/sessions/${row.session_id}/unlock`,
        { method: "POST" },
      );
      const payload: unknown = await response.json().catch(() => null);

      if (!response.ok) {
        setPageError(getErrorMessage(payload, "Gagal membuka kunci ujian."));
        return;
      }

      await loadDashboard(true);
    } catch (error) {
      setPageError(
        error instanceof Error && error.message.trim()
          ? error.message
          : "Tidak dapat terhubung ke server ujian.",
      );
    } finally {
      setUnlockingSessionId(null);
    }
  }

  if (isLoading) {
    return (
      <main className="flex min-h-screen items-center justify-center anbk-page-bg text-sm font-semibold text-slate-600">
        Memuat dashboard pengawas...
      </main>
    );
  }

  return (
    <main className="min-h-screen anbk-page-bg">
      <CbtGradientHeader padding="compact">
        <div className="mx-auto flex w-full max-w-6xl items-center justify-between gap-2">
          <AppBrand
            theme="dark"
            size="compact"
            subtitle={
              exam
                ? `${exam.subject} — ${exam.title}`
                : "Dashboard Pengawas"
            }
            fallbackIcon={ClipboardCheck}
            className="min-w-0 flex-1"
          />
          <button
            type="button"
            onClick={() => void handleLogout()}
            disabled={isLoggingOut}
            className="cbt-header-logout inline-flex h-10 shrink-0 items-center gap-2 rounded-md px-3 text-sm font-semibold"
          >
            <LogOut className="h-4 w-4" aria-hidden="true" />
            {isLoggingOut ? "Keluar..." : "Logout"}
          </button>
        </div>
      </CbtGradientHeader>

      <div className="mx-auto flex w-full max-w-6xl flex-col gap-6 px-4 py-6">
        {pageError ? (
          <div
            role="alert"
            className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm font-medium text-red-700"
          >
            {pageError}
          </div>
        ) : null}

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
        </section>

        <section className="grid grid-cols-2 gap-4 lg:grid-cols-4">
          {[
            { label: "Total Siswa", value: stats.totalSiswa, icon: Users },
            {
              label: "Sedang Mengerjakan",
              value: stats.sedangMengerjakan,
              icon: MonitorPlay,
            },
            { label: "Belum Login", value: stats.belumLogin, icon: KeyRound },
            { label: "Selesai", value: stats.selesai, icon: ClipboardCheck },
          ].map((card) => (
            <article
              key={card.label}
              className="cbt-card p-5"
            >
              <div className="flex items-start justify-between gap-2">
                <p className="text-xs font-medium text-slate-600">
                  {card.label}
                </p>
                <card.icon
                  className="h-4 w-4 shrink-0 text-blue-600"
                  aria-hidden="true"
                />
              </div>
              <p className="mt-3 text-3xl font-bold text-slate-900">
                {card.value}
              </p>
            </article>
          ))}
        </section>

        <section className="overflow-hidden cbt-card">
          <div className="flex flex-col gap-4 border-b border-slate-200 px-6 py-4 lg:flex-row lg:items-center lg:justify-between">
            <div>
              <h1 className="text-lg font-bold text-slate-900">
                Daftar Siswa Diawasi
              </h1>
              <p className="mt-1 text-xs text-slate-500">
                Data diperbarui otomatis setiap 10 detik.
                {lastRefreshedAt
                  ? ` Terakhir: ${lastRefreshedAt.toLocaleTimeString("id-ID")}`
                  : ""}
              </p>
            </div>
            <button
              type="button"
              onClick={() => void loadDashboard().catch(() => undefined)}
              disabled={isRefreshing}
              className="inline-flex h-10 items-center gap-2 rounded-lg border border-slate-300 px-3 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-60"
            >
              <RefreshCw
                className={`h-4 w-4 ${isRefreshing ? "animate-spin" : ""}`}
                aria-hidden="true"
              />
              Refresh
            </button>
          </div>

          <div className="px-6 py-4">
            <label className="relative block">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input
                type="search"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                placeholder="Cari nama atau NISN siswa"
                className="h-11 w-full rounded-lg border border-slate-300 pl-10 pr-3 text-sm outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-100"
              />
            </label>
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
                  <th className="px-4 py-3">Waktu Mulai</th>
                  <th className="px-4 py-3">Aksi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredStudents.length === 0 ? (
                  <tr>
                    <td
                      colSpan={10}
                      className="px-4 py-8 text-center text-slate-500"
                    >
                      Tidak ada siswa yang sesuai pencarian.
                    </td>
                  </tr>
                ) : (
                  filteredStudents.map((row, index) => (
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
                        {row.answered_count}/{questionCount}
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
                      <td className="px-4 py-3 text-xs text-slate-700">
                        {row.start_time
                          ? formatLocalTime(row.start_time, settings.app_timezone)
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
      </div>
    </main>
  );
}
