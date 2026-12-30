"use client";

import { useCallback, useEffect, useState } from "react";
import { Download, RefreshCw } from "lucide-react";

import { apiFetch } from "@/src/lib/api";
import { scheduleEffectTask } from "@/src/lib/scheduleEffect";
import type {
  ApiErrorResponse,
  SystemUpdateStartResponse,
  SystemUpdateStatusResponse,
  SystemVersionResponse,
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

// Pemeriksaan versi memanggil GitHub dari server; batas default 10 detik sering terlampaui.
const GITHUB_CHECK_TIMEOUT_MS = 30_000;

function formatVersion(version: string): string {
  const trimmed = version.trim();
  if (!trimmed) return "v-";
  return trimmed.startsWith("v") ? trimmed : `v${trimmed}`;
}

export default function ProctorUpdatePanel() {
  const [versionInfo, setVersionInfo] = useState<SystemVersionResponse | null>(
    null,
  );
  const [error, setError] = useState<string | null>(null);
  const [isChecking, setIsChecking] = useState(true);
  const [isStarting, setIsStarting] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);
  const [showLog, setShowLog] = useState(false);
  const [updateStatus, setUpdateStatus] =
    useState<SystemUpdateStatusResponse | null>(null);

  const checkVersion = useCallback(async () => {
    setIsChecking(true);
    setError(null);
    try {
      // Endpoint ini mengambil data dari GitHub; koneksi server bisa lambat, jadi beri waktu lebih.
      const response = await apiFetch("/proctor/system/version", {}, { timeoutMs: GITHUB_CHECK_TIMEOUT_MS });
      const body: unknown = await response.json().catch(() => null);
      if (!response.ok) {
        throw new Error(
          getErrorMessage(body, "Gagal memeriksa versi perangkat lunak."),
        );
      }
      setVersionInfo(body as SystemVersionResponse);
    } catch (caught) {
      setError(
        caught instanceof Error && caught.message.trim()
          ? caught.message
          : "Tidak dapat terhubung ke server saat memeriksa pembaruan.",
      );
    } finally {
      setIsChecking(false);
    }
  }, []);

  const loadUpdateStatus = useCallback(async () => {
    const response = await apiFetch(
      "/proctor/system/update-status",
      {},
      { timeoutMs: GITHUB_CHECK_TIMEOUT_MS },
    );
    const body: unknown = await response.json().catch(() => null);
    if (!response.ok) {
      throw new Error(
        getErrorMessage(body, "Gagal membaca status update."),
      );
    }
    const status = body as SystemUpdateStatusResponse;
    setUpdateStatus(status);
    return status;
  }, []);

  useEffect(() => {
    return scheduleEffectTask(() => {
      void checkVersion();
    });
  }, [checkVersion]);

  useEffect(() => {
    if (!showLog) return;

    let cancelled = false;
    let pollTimer: number | undefined;
    let reloadTimer: number | undefined;
    let waitingForRestart = false;
    let reloadScheduled = false;

    const markRestarting = (log?: string) => {
      setError(null);
      setUpdateStatus((prev) => ({
        status: "Selesai — Memulai ulang server...",
        log: log ?? prev?.log ?? "Server sedang restart...",
      }));
    };

    const scheduleReload = (log?: string) => {
      if (cancelled || reloadScheduled) return;
      reloadScheduled = true;
      markRestarting(log);
      reloadTimer = window.setTimeout(() => {
        window.location.reload();
      }, 4000);
    };

    const schedulePoll = (delayMs: number) => {
      pollTimer = window.setTimeout(() => {
        void poll();
      }, delayMs);
    };

    const poll = async () => {
      if (cancelled || reloadScheduled) return;

      try {
        const status = await loadUpdateStatus();
        if (cancelled || reloadScheduled) return;

        const log = status.log ?? "";
        const restarting =
          status.status === "DONE" ||
          /(^|\n)DONE(\n|$)/.test(log) ||
          log.includes("==> Restart service");

        if (status.status === "FAILED") {
          return;
        }

        if (restarting || waitingForRestart) {
          scheduleReload(log);
          return;
        }

        schedulePoll(3000);
      } catch {
        if (cancelled || reloadScheduled) return;
        waitingForRestart = true;
        markRestarting();
        schedulePoll(2000);
      }
    };

    void poll();

    return () => {
      cancelled = true;
      if (pollTimer) window.clearTimeout(pollTimer);
      if (reloadTimer) window.clearTimeout(reloadTimer);
    };
  }, [loadUpdateStatus, showLog]);

  async function startUpdate() {
    setIsStarting(true);
    setError(null);
    try {
      const response = await apiFetch("/proctor/system/update", {
        method: "POST",
      });
      const body: unknown = await response.json().catch(() => null);
      if (!response.ok) {
        throw new Error(getErrorMessage(body, "Gagal memulai proses update."));
      }
      const started = body as SystemUpdateStartResponse;
      if (!started.started) {
        throw new Error(started.message || "Proses update tidak dimulai.");
      }
      setShowConfirm(false);
      setShowLog(true);
      setUpdateStatus({
        status: "RUNNING",
        log: "Proses update dimulai di latar belakang...",
      });
    } catch (caught) {
      setError(
        caught instanceof Error && caught.message.trim()
          ? caught.message
          : "Tidak dapat terhubung ke server saat memulai update.",
      );
    } finally {
      setIsStarting(false);
    }
  }

  const currentVersion = versionInfo?.current_version ?? "";
  const latestVersion = versionInfo?.latest_version ?? "";
  const hasUpdate = Boolean(versionInfo?.has_update);
  const updateFinished =
    updateStatus?.status === "DONE" ||
    updateStatus?.status === "FAILED" ||
    updateStatus?.status === "Selesai — Memulai ulang server...";

  return (
    <section className="rounded-xl bg-white p-6 shadow-md">
      <h2 className="text-lg font-bold text-slate-900">
        Pembaruan Perangkat Lunak (Update)
      </h2>
      <p className="mt-1 text-sm text-slate-600">
        Cek versi terbaru dari repository GitHub CBT-KEMPO, lalu jalankan
        pembaruan langsung dari panel admin.
      </p>

      {error ? (
        <div
          role="alert"
          className="mt-4 rounded-md border border-red-200 bg-red-50 px-4 py-3 text-sm font-medium text-red-700"
        >
          {error}
        </div>
      ) : null}

      <div className="mt-6 grid gap-4 sm:grid-cols-2">
        <div className="rounded-xl border border-slate-200 bg-slate-50 px-4 py-4">
          <p className="text-xs font-bold uppercase tracking-wide text-slate-500">
            Versi Saat Ini
          </p>
          <p className="mt-2 inline-flex rounded-full cbt-btn-primary px-4 py-1.5 text-lg font-black">
            {formatVersion(currentVersion || "...")}
          </p>
          {versionInfo?.last_commit_message ? (
            <p className="mt-3 text-sm text-slate-600">
              {versionInfo.last_commit_message}
            </p>
          ) : null}
        </div>

        <div className="rounded-xl border border-slate-200 bg-slate-50 px-4 py-4">
          <p className="text-xs font-bold uppercase tracking-wide text-slate-500">
            Versi Terbaru di GitHub
          </p>
          <p
            className={`mt-2 inline-flex rounded-full px-4 py-1.5 text-lg font-black text-white ${
              hasUpdate ? "bg-orange-500" : "bg-green-600"
            }`}
          >
            {latestVersion
              ? hasUpdate
                ? `${formatVersion(latestVersion)} Tersedia`
                : formatVersion(latestVersion)
              : "v-"}
          </p>
          {hasUpdate && versionInfo?.latest_commit_message ? (
            <p className="mt-3 text-sm text-slate-600">
              {versionInfo.latest_commit_message}
            </p>
          ) : (
            <p className="mt-3 text-sm text-slate-600">
              {versionInfo
                ? "Perangkat lunak sudah memakai versi terbaru."
                : "Belum ada data versi."}
            </p>
          )}
        </div>
      </div>

      <div className="mt-6 flex flex-wrap gap-3">
        <button
          type="button"
          onClick={() => void checkVersion()}
          disabled={isChecking}
          className="inline-flex h-11 items-center gap-2 rounded-lg border border-slate-300 bg-white px-4 text-sm font-semibold text-slate-700 transition hover:bg-slate-50 disabled:opacity-60"
        >
          <RefreshCw
            className={`h-4 w-4 ${isChecking ? "animate-spin" : ""}`}
            aria-hidden="true"
          />
          {isChecking ? "Memeriksa..." : "Cek Pembaruan"}
        </button>
        <button
          type="button"
          onClick={() => setShowConfirm(true)}
          disabled={!hasUpdate || isStarting}
          className="inline-flex h-11 items-center gap-2 rounded-md cbt-btn-primary px-4 text-sm font-semibold disabled:cursor-not-allowed disabled:bg-slate-300"
        >
          <Download className="h-4 w-4" aria-hidden="true" />
          {latestVersion
            ? `Update ke ${formatVersion(latestVersion)}`
            : "Update"}
        </button>
      </div>

      {showConfirm ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 px-4">
          <div className="w-full max-w-md rounded-xl bg-white p-6 shadow-xl">
            <h3 className="text-lg font-bold text-slate-900">
              Konfirmasi Update
            </h3>
            <p className="mt-2 text-sm leading-relaxed text-slate-600">
              Aplikasi akan mengambil kode terbaru dari GitHub, membangun ulang
              backend dan frontend, lalu merestart layanan. Ujian yang sedang
              berlangsung dapat terputus. Lanjutkan?
            </p>
            <div className="mt-6 flex justify-end gap-3">
              <button
                type="button"
                onClick={() => setShowConfirm(false)}
                className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-semibold text-slate-700"
              >
                Batal
              </button>
              <button
                type="button"
                onClick={() => void startUpdate()}
                disabled={isStarting}
                className="rounded-md cbt-btn-primary px-4 py-2 text-sm font-semibold disabled:opacity-60"
              >
                {isStarting ? "Memulai..." : "Ya, Update Sekarang"}
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {showLog ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 px-4">
          <div className="flex max-h-[85vh] w-full max-w-2xl flex-col rounded-xl bg-white p-6 shadow-xl">
            <h3 className="text-lg font-bold text-slate-900">
              Log Proses Update
            </h3>
            <p className="mt-1 text-sm text-slate-600">
              Status:{" "}
              <span className="font-semibold">
                {updateStatus?.status ?? "RUNNING"}
              </span>
            </p>
            <pre className="mt-4 min-h-[220px] flex-1 overflow-auto rounded-lg bg-slate-950 p-4 text-xs leading-relaxed text-slate-100">
              {updateStatus?.log?.trim() || "Menunggu log update..."}
            </pre>
            <div className="mt-4 flex justify-end gap-3">
              {updateFinished ? (
                <button
                  type="button"
                  onClick={() => window.location.reload()}
                  className="rounded-md cbt-btn-primary px-4 py-2 text-sm font-semibold"
                >
                  Muat Ulang Halaman
                </button>
              ) : (
                <p className="text-sm text-slate-500">
                  {updateStatus?.status === "Selesai — Memulai ulang server..."
                    ? "Halaman akan dimuat ulang otomatis..."
                    : "Memantau log setiap 3 detik..."}
                </p>
              )}
            </div>
          </div>
        </div>
      ) : null}
    </section>
  );
}
