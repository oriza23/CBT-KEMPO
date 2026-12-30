"use client";

import { useEffect, useMemo, useState, type ChangeEvent } from "react";
import { ImageIcon, Trash2 } from "lucide-react";

import { useAppSettings } from "@/src/components/AppSettingsProvider";
import { apiFetch } from "@/src/lib/api";
import {
  createFaviconPngDataUrl,
  formatNowInTimezone,
  TIMEZONE_OPTIONS,
} from "@/src/lib/settings";
import type { ApiErrorResponse, AppSettings } from "@/src/types/cbt";

const MAX_LOGO_BYTES = 1_048_576;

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

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") {
        resolve(reader.result);
      } else {
        reject(new Error("Gagal membaca file logo."));
      }
    };
    reader.onerror = () => reject(new Error("Gagal membaca file logo."));
    reader.readAsDataURL(file);
  });
}

async function persistSettings(
  payload: Pick<
    AppSettings,
    "app_title" | "app_subtitle" | "app_logo_url" | "app_favicon_url" | "app_timezone"
  >,
): Promise<AppSettings> {
  const response = await apiFetch("/proctor/settings", {
    method: "PUT",
    body: JSON.stringify({
      app_title: payload.app_title.trim(),
      app_subtitle: payload.app_subtitle.trim(),
      app_logo_url: payload.app_logo_url.trim(),
      app_favicon_url: payload.app_favicon_url.trim(),
      app_timezone: payload.app_timezone,
    }),
  });
  const body: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    throw new Error(
      getErrorMessage(body, "Gagal menyimpan pengaturan aplikasi."),
    );
  }
  return body as AppSettings;
}

export default function ProctorSettingsPanel() {
  const { settings, applySettings, refresh } = useAppSettings();
  const [form, setForm] = useState<AppSettings>(settings);
  const [formSource, setFormSource] = useState(settings);
  const [logoPreview, setLogoPreview] = useState(settings.app_logo_url);
  const [faviconPreview, setFaviconPreview] = useState(settings.app_favicon_url);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [isUploadingLogo, setIsUploadingLogo] = useState(false);
  const [clockTick, setClockTick] = useState(0);

  if (settings !== formSource) {
    setFormSource(settings);
    setForm(settings);
    setLogoPreview(settings.app_logo_url);
    setFaviconPreview(settings.app_favicon_url);
  }

  useEffect(() => {
    const timer = window.setInterval(() => {
      setClockTick((current) => current + 1);
    }, 1000);
    return () => window.clearInterval(timer);
  }, []);

  const clockNow = useMemo(() => {
    void clockTick;
    return formatNowInTimezone(form.app_timezone);
  }, [clockTick, form.app_timezone]);

  const timezoneLabel = useMemo(
    () =>
      TIMEZONE_OPTIONS.find((option) => option.value === form.app_timezone)
        ?.label ?? form.app_timezone,
    [form.app_timezone],
  );

  async function handleLogoChange(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;

    setError(null);
    setSuccess(null);

    if (!["image/png", "image/jpeg", "image/webp"].includes(file.type)) {
      setError("Logo harus berformat PNG, JPG, atau WEBP.");
      return;
    }
    if (file.size > MAX_LOGO_BYTES) {
      setError("Ukuran logo melebihi 1 MB.");
      return;
    }

    setIsUploadingLogo(true);
    try {
      const logoDataUrl = await readFileAsDataUrl(file);
      const faviconDataUrl = await createFaviconPngDataUrl(logoDataUrl);
      const next = await persistSettings({
        app_title: form.app_title,
        app_subtitle: form.app_subtitle,
        app_timezone: form.app_timezone,
        app_logo_url: logoDataUrl,
        app_favicon_url: faviconDataUrl,
      });

      applySettings(next);
      setForm(next);
      setLogoPreview(next.app_logo_url);
      setFaviconPreview(next.app_favicon_url);
      setSuccess("Logo sekolah dan favicon berhasil diperbarui.");
      await refresh();
    } catch (caught) {
      setError(
        caught instanceof Error && caught.message.trim()
          ? caught.message
          : "Tidak dapat terhubung ke server saat mengunggah logo.",
      );
    } finally {
      setIsUploadingLogo(false);
    }
  }

  function handleRemoveLogo() {
    setLogoPreview("");
    setFaviconPreview("");
    setForm((current) => ({
      ...current,
      app_logo_url: "",
      app_favicon_url: "",
    }));
    setSuccess(null);
    setError(null);
  }

  async function handleSave() {
    setError(null);
    setSuccess(null);
    setIsSaving(true);

    try {
      const next = await persistSettings({
        app_title: form.app_title,
        app_subtitle: form.app_subtitle,
        app_timezone: form.app_timezone,
        app_logo_url: logoPreview,
        app_favicon_url: faviconPreview,
      });

      applySettings(next);
      setForm(next);
      setLogoPreview(next.app_logo_url);
      setFaviconPreview(next.app_favicon_url);
      setSuccess("Pengaturan aplikasi berhasil disimpan.");
      await refresh();
    } catch (caught) {
      setError(
        caught instanceof Error && caught.message.trim()
          ? caught.message
          : "Tidak dapat terhubung ke server saat menyimpan pengaturan.",
      );
    } finally {
      setIsSaving(false);
    }
  }

  return (
    <section className="rounded-xl bg-white p-6 shadow-md">
      <h2 className="text-lg font-bold text-slate-900">Pengaturan Aplikasi</h2>
      <p className="mt-1 text-sm text-slate-600">
        Atur identitas sekolah dan zona waktu yang dipakai di seluruh tampilan
        ujian.
      </p>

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

      <ul className="mt-6 space-y-6">
        <li>
          <p className="text-sm font-semibold text-slate-800">Logo Sekolah</p>
          {settings.app_logo_missing ? (
            <p
              role="alert"
              className="mt-2 rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-800"
            >
              Logo tersimpan, tetapi file gambarnya tidak ditemukan di server
              ini sehingga tidak ditampilkan. Silakan upload ulang logo sekolah
              di bawah ini.
            </p>
          ) : null}
          <div className="mt-3 flex flex-col gap-4 sm:flex-row sm:items-center">
            <div className="flex h-28 min-w-[7rem] items-center justify-center bg-transparent px-2">
              {logoPreview ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={logoPreview}
                  alt="Preview logo sekolah"
                  className="max-h-24 w-auto bg-transparent object-contain"
                />
              ) : (
                <ImageIcon className="h-10 w-10 text-slate-400" aria-hidden />
              )}
            </div>
            <div className="flex flex-wrap gap-2">
              <label className="inline-flex h-10 cursor-pointer items-center rounded-md cbt-btn-primary px-4 text-sm font-semibold">
                {isUploadingLogo ? "Mengunggah..." : "Pilih Gambar"}
                <input
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  className="sr-only"
                  disabled={isUploadingLogo || isSaving}
                  onChange={(event) => void handleLogoChange(event)}
                />
              </label>
              <button
                type="button"
                onClick={handleRemoveLogo}
                disabled={!logoPreview || isSaving}
                className="inline-flex h-10 items-center gap-2 rounded-lg border border-slate-300 px-4 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-60"
              >
                <Trash2 className="h-4 w-4" aria-hidden />
                Hapus Logo
              </button>
            </div>
          </div>
          <p className="mt-2 text-xs text-slate-500">
            PNG, JPG, atau WEBP. Maksimal 1 MB. Logo transparan tidak akan
            dipotong atau dibulatkan.
          </p>
        </li>

        <li>
          <label
            htmlFor="app-title"
            className="block text-sm font-semibold text-slate-800"
          >
            Judul Aplikasi
          </label>
          <input
            id="app-title"
            type="text"
            value={form.app_title}
            onChange={(event) =>
              setForm((current) => ({
                ...current,
                app_title: event.target.value,
              }))
            }
            className="mt-2 h-11 w-full rounded-lg border border-slate-300 px-3 text-sm outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-100"
          />
        </li>

        <li>
          <label
            htmlFor="app-subtitle"
            className="block text-sm font-semibold text-slate-800"
          >
            Subjudul Aplikasi
          </label>
          <input
            id="app-subtitle"
            type="text"
            value={form.app_subtitle}
            onChange={(event) =>
              setForm((current) => ({
                ...current,
                app_subtitle: event.target.value,
              }))
            }
            className="mt-2 h-11 w-full rounded-lg border border-slate-300 px-3 text-sm outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-100"
          />
        </li>

        <li>
          <label
            htmlFor="app-timezone"
            className="block text-sm font-semibold text-slate-800"
          >
            Zona Waktu Setempat
          </label>
          <select
            id="app-timezone"
            value={form.app_timezone}
            onChange={(event) =>
              setForm((current) => ({
                ...current,
                app_timezone: event.target.value,
              }))
            }
            className="mt-2 h-11 w-full rounded-lg border border-slate-300 px-3 text-sm outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-100"
          >
            {TIMEZONE_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
          <p className="mt-2 text-xs text-slate-500">{timezoneLabel}</p>
          <p className="mt-3 rounded-lg border border-blue-100 bg-blue-50 px-4 py-3 text-sm text-blue-900">
            Preview jam saat ini:{" "}
            <span className="font-semibold tabular-nums">{clockNow}</span>
          </p>
        </li>
      </ul>

      <button
        type="button"
        onClick={() => void handleSave()}
        disabled={isSaving || isUploadingLogo}
        className="mt-8 inline-flex h-11 items-center rounded-md cbt-btn-primary px-5 text-sm font-bold"
      >
        {isSaving ? "Menyimpan..." : "Simpan Pengaturan"}
      </button>
    </section>
  );
}