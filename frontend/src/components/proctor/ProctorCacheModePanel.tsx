"use client";

import { useEffect, useMemo, useState } from "react";
import { Gauge, Trash2 } from "lucide-react";

import { useAppSettings } from "@/src/components/AppSettingsProvider";
import { apiFetch } from "@/src/lib/api";
import { fetchExamSummaries } from "@/src/lib/examSummaries";
import { scheduleEffectTask } from "@/src/lib/scheduleEffect";
import type { ApiErrorResponse } from "@/src/types/cbt";

type CacheMode = "pure" | "memory" | "redis";
type ConfirmAction = "apply" | "clear";

type CacheSettings = {
  cache_mode: CacheMode;
  effective_cache_mode: CacheMode;
  redis_available: boolean;
};

const MODE_OPTIONS: Array<{
  value: CacheMode;
  title: string;
  description: string;
  recommended?: boolean;
}> = [
  {
    value: "pure",
    title: "Normal (Pure Database)",
    description:
      "Cocok untuk ujian kecil (< 100 siswa) atau testing/debugging.",
  },
  {
    value: "memory",
    title: "Turbo (In-Memory Cache)",
    description:
      "Direkomendasikan untuk ujian massal (200–500+ siswa).",
    recommended: true,
  },
  {
    value: "redis",
    title: "Redis External (Opsional)",
    description:
      "Menggunakan layanan Redis jika tersedia (otomatis fallback ke Turbo In-Memory jika Redis mati).",
  },
];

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

function isCacheMode(value: unknown): value is CacheMode {
  return value === "pure" || value === "memory" || value === "redis";
}

function modeLabel(mode: CacheMode): string {
  if (mode === "pure") return "Normal (Pure Database)";
  if (mode === "redis") return "Redis External";
  return "Turbo (In-Memory)";
}

async function fetchCacheSettings(): Promise<CacheSettings> {
  const response = await apiFetch("/proctor/settings");
  const body: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    throw new Error(getErrorMessage(body, "Gagal memuat mode cache."));
  }
  const payload = body as Partial<CacheSettings>;
  return {
    cache_mode: isCacheMode(payload.cache_mode) ? payload.cache_mode : "memory",
    effective_cache_mode: isCacheMode(payload.effective_cache_mode)
      ? payload.effective_cache_mode
      : "memory",
    redis_available: Boolean(payload.redis_available),
  };
}

export default function ProctorCacheModePanel() {
  const { settings, loading: settingsLoading } = useAppSettings();
  const [cacheSettings, setCacheSettings] = useState<CacheSettings>({
    cache_mode: "memory",
    effective_cache_mode: "memory",
    redis_available: false,
  });
  const [selectedMode, setSelectedMode] = useState<CacheMode>("memory");
  const [inProgressCount, setInProgressCount] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [confirmAction, setConfirmAction] = useState<ConfirmAction | null>(null);

  useEffect(() => {
    return scheduleEffectTask(() => {
      void (async () => {
        try {
          const [nextCache, summaries] = await Promise.all([
            fetchCacheSettings(),
            fetchExamSummaries(),
          ]);
          setCacheSettings(nextCache);
          setSelectedMode(nextCache.cache_mode);
          setInProgressCount(
            summaries.reduce((total, exam) => total + exam.in_progress_count, 0),
          );
        } catch (caught) {
          setError(
            caught instanceof Error && caught.message.trim()
              ? caught.message
              : "Tidak dapat memuat status cache.",
          );
        }
      })();
    });
  }, []);

  const activeBadge = useMemo(() => {
    const effective = cacheSettings.effective_cache_mode;
    if (
      cacheSettings.cache_mode === "redis" &&
      effective === "memory" &&
      !cacheSettings.redis_available
    ) {
      return "Aktif: Turbo (In-Memory) — fallback Redis";
    }
    return `Aktif: ${modeLabel(effective)}`;
  }, [cacheSettings]);

  async function refreshInProgressCount() {
    try {
      const summaries = await fetchExamSummaries();
      setInProgressCount(
        summaries.reduce((total, exam) => total + exam.in_progress_count, 0),
      );
    } catch {
      // Peringatan monitoring bersifat tambahan; aksi cache tetap bisa dikonfirmasi.
    }
  }

  async function openConfirm(action: ConfirmAction) {
    setError(null);
    setSuccess(null);
    await refreshInProgressCount();
    setConfirmAction(action);
  }

  async function applySelectedMode() {
    if (settingsLoading) {
      setError("Pengaturan aplikasi masih dimuat. Coba lagi sebentar.");
      setConfirmAction(null);
      return;
    }

    setIsSaving(true);
    setError(null);
    setSuccess(null);
    try {
      const response = await apiFetch("/proctor/settings", {
        method: "PUT",
        body: JSON.stringify({
          app_title: settings.app_title,
          app_subtitle: settings.app_subtitle,
          app_logo_url: settings.app_logo_url,
          app_favicon_url: settings.app_favicon_url,
          app_timezone: settings.app_timezone,
          cache_mode: selectedMode,
        }),
      });
      const body: unknown = await response.json().catch(() => null);
      if (!response.ok) {
        throw new Error(getErrorMessage(body, "Gagal menerapkan mode cache."));
      }
      const next = await fetchCacheSettings();
      setCacheSettings(next);
      setSelectedMode(next.cache_mode);
      setSuccess("Mode performa berhasil diterapkan tanpa restart layanan.");
    } catch (caught) {
      setError(
        caught instanceof Error && caught.message.trim()
          ? caught.message
          : "Tidak dapat terhubung ke server saat menerapkan mode cache.",
      );
    } finally {
      setIsSaving(false);
      setConfirmAction(null);
    }
  }

  async function clearCacheNow() {
    setIsSaving(true);
    setError(null);
    setSuccess(null);
    try {
      const response = await apiFetch("/proctor/cache/clear", {
        method: "POST",
      });
      const body: unknown = await response.json().catch(() => null);
      if (!response.ok) {
        throw new Error(getErrorMessage(body, "Gagal membersihkan cache."));
      }
      const payload = body as Partial<CacheSettings>;
      setCacheSettings({
        cache_mode: isCacheMode(payload.cache_mode)
          ? payload.cache_mode
          : cacheSettings.cache_mode,
        effective_cache_mode: isCacheMode(payload.effective_cache_mode)
          ? payload.effective_cache_mode
          : cacheSettings.effective_cache_mode,
        redis_available: Boolean(payload.redis_available),
      });
      setSuccess("Cache runtime berhasil dibersihkan.");
    } catch (caught) {
      setError(
        caught instanceof Error && caught.message.trim()
          ? caught.message
          : "Tidak dapat terhubung ke server saat membersihkan cache.",
      );
    } finally {
      setIsSaving(false);
      setConfirmAction(null);
    }
  }

  return (
    <section className="rounded-xl bg-white p-6 shadow-md">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="flex items-center gap-2 text-lg font-bold text-slate-900">
            <Gauge className="h-5 w-5 text-[#0b4bb3]" aria-hidden />
            Mode Performa & Caching
          </h2>
          <p className="mt-1 text-sm text-slate-600">
            Ganti mode cache secara langsung tanpa me-restart layanan. Perubahan
            berlaku seketika di backend.
          </p>
        </div>
        <span className="inline-flex rounded-full bg-blue-50 px-3 py-1 text-xs font-semibold text-[#003b99]">
          {activeBadge}
        </span>
      </div>

      {error ? (
        <div
          role="alert"
          className="mt-4 rounded-md border border-red-200 bg-red-50 px-4 py-3 text-sm font-medium text-red-700"
        >
          {error}
        </div>
      ) : null}

      {success ? (
        <div className="mt-4 rounded-md border border-green-200 bg-green-50 px-4 py-3 text-sm font-medium text-green-800">
          {success}
        </div>
      ) : null}

      <fieldset className="mt-6 space-y-3">
        <legend className="sr-only">Pilihan mode cache</legend>
        {MODE_OPTIONS.map((option) => {
          const checked = selectedMode === option.value;
          return (
            <label
              key={option.value}
              className={`flex cursor-pointer gap-3 rounded-lg border px-4 py-3 ${
                checked
                  ? "border-[#0b4bb3] bg-blue-50"
                  : "border-slate-200 bg-white hover:bg-slate-50"
              }`}
            >
              <input
                type="radio"
                name="cache-mode"
                value={option.value}
                checked={checked}
                onChange={() => setSelectedMode(option.value)}
                className="mt-1"
              />
              <span>
                <span className="flex flex-wrap items-center gap-2 text-sm font-semibold text-slate-900">
                  {option.title}
                  {option.recommended ? (
                    <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-[11px] font-bold text-emerald-800">
                      Direkomendasikan
                    </span>
                  ) : null}
                </span>
                <span className="mt-1 block text-sm text-slate-600">
                  {option.description}
                </span>
              </span>
            </label>
          );
        })}
      </fieldset>

      <div className="mt-6 flex flex-wrap gap-3">
        <button
          type="button"
          onClick={() => void openConfirm("apply")}
          disabled={isSaving}
          className="inline-flex h-11 items-center rounded-md cbt-btn-primary px-5 text-sm font-bold"
        >
          Simpan & Terapkan Mode
        </button>
        <button
          type="button"
          onClick={() => void openConfirm("clear")}
          disabled={isSaving}
          className="inline-flex h-11 items-center gap-2 rounded-lg border border-slate-300 px-4 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-60"
        >
          <Trash2 className="h-4 w-4" aria-hidden />
          Bersihkan Cache Sekarang
        </button>
      </div>

      {confirmAction ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 px-4">
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="cache-confirm-title"
            className="w-full max-w-lg rounded-xl bg-white p-6 shadow-xl"
          >
            <h3
              id="cache-confirm-title"
              className="text-lg font-bold text-slate-900"
            >
              Konfirmasi perubahan cache
            </h3>
            <div className="mt-4 rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-950">
              Mengubah mode cache atau membersihkan cache saat ujian berlangsung
              dapat menyebabkan lonjakan sementara beban database (terutama jika
              beralih ke mode Normal/Pure). Sesi siswa tidak akan terputus,
              tetapi disarankan melakukan perubahan ini sebelum atau sesudah
              ujian.
            </div>
            {inProgressCount > 0 ? (
              <div className="mt-3 rounded-lg border border-red-300 bg-red-50 px-4 py-3 text-sm font-semibold text-red-800">
                Saat ini terdeteksi {inProgressCount} siswa sedang mengerjakan
                ujian!
              </div>
            ) : null}
            <div className="mt-6 flex flex-wrap justify-end gap-3">
              <button
                type="button"
                autoFocus
                onClick={() => setConfirmAction(null)}
                disabled={isSaving}
                className="inline-flex h-11 items-center rounded-lg border border-slate-300 px-4 text-sm font-semibold text-slate-700 hover:bg-slate-50"
              >
                Batal
              </button>
              <button
                type="button"
                onClick={() =>
                  void (confirmAction === "apply"
                    ? applySelectedMode()
                    : clearCacheNow())
                }
                disabled={isSaving}
                className="inline-flex h-11 items-center rounded-md bg-red-600 px-4 text-sm font-bold text-white hover:bg-red-700 disabled:opacity-60"
              >
                {isSaving ? "Menerapkan..." : "Ya, Tetap Terapkan"}
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </section>
  );
}
