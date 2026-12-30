"use client";

import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { CheckCircle2, Clock, Copy, Database, Monitor, RefreshCw, Server, TriangleAlert } from "lucide-react";

import { useAppSettings } from "@/src/components/AppSettingsProvider";
import { apiFetch } from "@/src/lib/api";
import { TIMEZONE_OPTIONS } from "@/src/lib/settings";
import type { ApiErrorResponse, ProctorTimeStatus, ProctorTimeSyncResponse } from "@/src/types/cbt";

const AUTO_REFRESH_MS = 60_000;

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

function formatClock(epochMs: number, timezone: string): { time: string; date: string } {
  const date = new Date(epochMs);
  const time = new Intl.DateTimeFormat("id-ID", {
    timeZone: timezone,
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  }).format(date);
  const day = new Intl.DateTimeFormat("id-ID", {
    timeZone: timezone,
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
  }).format(date);
  return { time, date: day };
}

function timezoneLabel(value: string): string {
  return TIMEZONE_OPTIONS.find((option) => option.value === value)?.label ?? value;
}

type ClockBoxProps = {
  icon: React.ReactNode;
  title: string;
  subtitle: string;
  epochMs: number | null;
  /** Zona asli sumber jam (mis. OS = UTC). */
  timezone: string | null;
  /** Zona aplikasi: semua jam ditampilkan di sini agar mudah dibandingkan. */
  displayTimezone: string;
  matches: boolean;
};

function ClockBox({ icon, title, subtitle, epochMs, timezone, displayTimezone, matches }: ClockBoxProps) {
  const clock = epochMs !== null ? formatClock(epochMs, displayTimezone) : null;
  return (
    <div
      className={`rounded-xl border p-4 ${
        matches ? "border-emerald-200 bg-emerald-50/50" : "border-amber-200 bg-amber-50/50"
      }`}
    >
      <div className="flex items-center gap-2 text-sm font-bold text-slate-800">
        {icon}
        {title}
      </div>
      <p className="mt-1 text-xs text-slate-500">{subtitle}</p>
      <p className="mt-3 font-mono text-3xl font-black tracking-tight text-slate-900">
        {clock ? clock.time : "--:--:--"}
      </p>
      <p className="mt-1 text-xs text-slate-600">{clock ? clock.date : "Memuat..."}</p>
      <p
        className={`mt-3 inline-flex rounded-full bg-white px-2.5 py-1 text-xs font-semibold ring-1 ${
          matches ? "text-emerald-800 ring-emerald-200" : "text-amber-900 ring-amber-300"
        }`}
      >
        Zona asli: {timezone ? timezoneLabel(timezone) : "belum terbaca"}
      </p>
    </div>
  );
}

export default function ProctorTimeSyncPanel({ canSync }: { canSync: boolean }) {
  const { settings, refresh } = useAppSettings();
  const [status, setStatus] = useState<ProctorTimeStatus | null>(null);
  const [fetchedAtMs, setFetchedAtMs] = useState<number>(0);
  const [nowMs, setNowMs] = useState<number>(0);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [targetOverride, setTargetOverride] = useState<string | null>(null);
  const targetTimezone = targetOverride ?? settings.app_timezone;
  const [isSyncing, setIsSyncing] = useState(false);
  const [syncMessage, setSyncMessage] = useState<string | null>(null);
  const [syncError, setSyncError] = useState<string | null>(null);
  const [manualCommand, setManualCommand] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  // Zona browser: tidak ada di server (SSR), jadi nilainya hanya dibaca di client.
  const websiteTimezone = useSyncExternalStore(
    () => () => {},
    () => Intl.DateTimeFormat().resolvedOptions().timeZone,
    () => "",
  );

  useEffect(() => {
    const tick = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(tick);
  }, []);

  const fetchStatus = useCallback(async () => {
    try {
      const response = await apiFetch("/proctor/time-status");
      const payload: unknown = await response.json().catch(() => null);
      if (!response.ok) {
        throw new Error(getErrorMessage(payload, "Gagal mengambil status waktu."));
      }
      setStatus(payload as ProctorTimeStatus);
      setFetchedAtMs(Date.now());
      setLoadError(null);
    } catch (error) {
      setLoadError(error instanceof Error ? error.message : "Gagal mengambil status waktu.");
    }
  }, []);

  async function handleRefresh() {
    setIsLoading(true);
    await fetchStatus();
    setIsLoading(false);
  }

  useEffect(() => {
    async function bootstrap() {
      await fetchStatus();
    }
    void bootstrap();
    const timer = window.setInterval(() => void fetchStatus(), AUTO_REFRESH_MS);
    return () => window.clearInterval(timer);
  }, [fetchStatus]);

  // Jam berjalan: nilai server + selisih waktu sejak status terakhir diambil.
  const elapsedMs = fetchedAtMs > 0 && nowMs > 0 ? Math.max(0, nowMs - fetchedAtMs) : 0;
  const osEpochMs = status ? new Date(status.os_time).getTime() + elapsedMs : null;
  const dbEpochMs = status ? new Date(status.db_time_iso).getTime() + elapsedMs : null;
  const websiteEpochMs = nowMs > 0 ? nowMs : null;

  const displayTimezone = status?.app_timezone ?? settings.app_timezone;
  const websiteMatches = !!status && websiteTimezone === status.app_timezone;
  const osMatches = !!status && status.os_timezone === status.app_timezone;
  const dbMatches = !!status && status.db_timezone === status.app_timezone;

  const badge = useMemo(() => {
    if (!status) return null;
    return status.is_synced
      ? { text: "Waktu Sinkron", className: "bg-emerald-100 text-emerald-800 ring-emerald-300", Icon: CheckCircle2 }
      : { text: "Perlu Sinkronisasi", className: "bg-amber-100 text-amber-900 ring-amber-300", Icon: TriangleAlert };
  }, [status]);

  async function handleSync() {
    if (!canSync) return;
    const label = timezoneLabel(targetTimezone);
    const confirmed = window.confirm(
      `Sinkronkan zona waktu OS server, database, dan aplikasi ke ${label}?`,
    );
    if (!confirmed) return;

    setIsSyncing(true);
    setSyncMessage(null);
    setSyncError(null);
    setManualCommand(null);
    try {
      const response = await apiFetch("/proctor/sync-timezone", {
        method: "POST",
        body: JSON.stringify({ timezone: targetTimezone }),
      });
      const payload: unknown = await response.json().catch(() => null);
      if (!response.ok) {
        throw new Error(getErrorMessage(payload, "Gagal menyinkronkan zona waktu."));
      }
      const data = payload as ProctorTimeSyncResponse;
      setStatus(data);
      setFetchedAtMs(Date.now());
      setLoadError(null);
      await refresh();

      if (data.os_updated) {
        setSyncMessage(`Database dan aplikasi sudah ke ${label}. OS server juga berhasil diubah.`);
      } else {
        setSyncMessage(`Database dan aplikasi sudah ke ${label}. Zona OS perlu diubah manual.`);
        setSyncError(data.os_message);
        setManualCommand(data.manual_command);
      }
    } catch (error) {
      setSyncError(error instanceof Error ? error.message : "Gagal menyinkronkan zona waktu.");
    } finally {
      setIsSyncing(false);
    }
  }

  async function handleCopyCommand() {
    if (!manualCommand) return;
    try {
      await navigator.clipboard.writeText(manualCommand);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
      setSyncError("Gagal menyalin perintah. Salin secara manual.");
    }
  }

  return (
    <section className="cbt-card p-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <h2 className="text-lg font-bold text-slate-900">Status &amp; Sinkronisasi Waktu</h2>
          <p className="mt-1 text-sm text-slate-600">
            Ketiga jam ditampilkan dalam zona aplikasi{" "}
            <strong>{timezoneLabel(displayTimezone)}</strong>. Jika sudah sinkron, angka jamnya sama persis.
          </p>
        </div>
        {badge ? (
          <span
            className={`inline-flex shrink-0 items-center gap-2 self-start rounded-full px-4 py-2 text-sm font-bold ring-1 ${badge.className}`}
          >
            <badge.Icon className="h-4 w-4" aria-hidden="true" />
            {badge.text}
          </span>
        ) : null}
      </div>

      {loadError ? (
        <div role="alert" className="mt-4 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm font-medium text-red-700">
          {loadError}
        </div>
      ) : null}

      <div className="mt-5 grid grid-cols-1 gap-4 md:grid-cols-3">
        <ClockBox
          icon={<Server className="h-4 w-4 text-blue-700" aria-hidden="true" />}
          title="OS Server (Linux)"
          subtitle="Jam sistem operasi server"
          epochMs={osEpochMs}
          timezone={status?.os_timezone ?? null}
          displayTimezone={displayTimezone}
          matches={osMatches}
        />
        <ClockBox
          icon={<Database className="h-4 w-4 text-blue-700" aria-hidden="true" />}
          title="Database (PostgreSQL)"
          subtitle={status ? `Selisih dengan server: ${status.clock_skew_seconds.toFixed(1)} dtk` : "Jam default database"}
          epochMs={dbEpochMs}
          timezone={status?.db_timezone ?? null}
          displayTimezone={displayTimezone}
          matches={dbMatches}
        />
        <ClockBox
          icon={<Monitor className="h-4 w-4 text-blue-700" aria-hidden="true" />}
          title="Website / Browser Ini"
          subtitle="Jam perangkat yang sedang membuka panel"
          epochMs={websiteEpochMs}
          timezone={websiteTimezone || null}
          displayTimezone={displayTimezone}
          matches={websiteMatches}
        />
      </div>

      <p className="mt-3 flex items-center gap-2 text-xs text-slate-500">
        <Clock className="h-3.5 w-3.5" aria-hidden="true" />
        Terakhir dicek:{" "}
        {status ? new Date(status.checked_at).toLocaleTimeString("id-ID") : "-"} · diperbarui otomatis tiap 1 menit
      </p>

      <div className="mt-5 flex flex-col gap-3 border-t border-slate-200 pt-5 sm:flex-row sm:flex-wrap sm:items-center">
        <label className="flex items-center gap-2 text-sm font-semibold text-slate-700">
          Zona target
          <select
            value={targetTimezone}
            onChange={(event) => setTargetOverride(event.target.value)}
            disabled={!canSync || isSyncing}
            className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-medium text-slate-800 disabled:opacity-60"
          >
            {TIMEZONE_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        </label>
        <button
          type="button"
          onClick={() => void handleRefresh()}
          disabled={isLoading}
          className="inline-flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-bold text-slate-700 hover:bg-slate-50 disabled:opacity-60"
        >
          <RefreshCw className={`h-4 w-4 ${isLoading ? "animate-spin" : ""}`} aria-hidden="true" />
          Refresh Status
        </button>
        <button
          type="button"
          onClick={() => void handleSync()}
          disabled={!canSync || isSyncing}
          title={canSync ? undefined : "Hanya admin yang bisa menyinkronkan zona waktu"}
          className="cbt-btn-primary inline-flex items-center rounded-md px-4 py-2 text-sm font-bold disabled:opacity-60"
        >
          {isSyncing ? "Menyinkronkan..." : `Sinkronkan Semua ke ${timezoneLabel(targetTimezone)}`}
        </button>
      </div>
      {!canSync ? (
        <p className="mt-2 text-xs text-slate-500">Hanya admin yang bisa menyinkronkan zona waktu server.</p>
      ) : null}

      {websiteTimezone && status && websiteTimezone !== status.app_timezone ? (
        <p className="mt-3 text-xs text-slate-500">
          Browser ini memakai zona {websiteTimezone}. Ini tidak memengaruhi server; yang disinkronkan hanya OS, database, dan aplikasi.
        </p>
      ) : null}

      {syncMessage ? (
        <div role="status" className="mt-4 rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm font-medium text-emerald-800">
          {syncMessage}
        </div>
      ) : null}
      {syncError ? (
        <div role="alert" className="mt-4 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm font-medium text-amber-900">
          {syncError}
        </div>
      ) : null}
      {manualCommand ? (
        <div className="mt-3 rounded-lg border border-slate-200 bg-slate-900 p-3">
          <p className="text-xs font-semibold text-slate-300">Jalankan di SSH sebagai root:</p>
          <div className="mt-2 flex items-center gap-2">
            <code className="min-w-0 flex-1 overflow-x-auto whitespace-nowrap font-mono text-xs text-emerald-300">
              {manualCommand}
            </code>
            <button
              type="button"
              onClick={() => void handleCopyCommand()}
              className="inline-flex shrink-0 items-center gap-1.5 rounded-md bg-slate-700 px-3 py-1.5 text-xs font-bold text-white hover:bg-slate-600"
            >
              <Copy className="h-3.5 w-3.5" aria-hidden="true" />
              {copied ? "Tersalin!" : "Salin"}
            </button>
          </div>
        </div>
      ) : null}
    </section>
  );
}
