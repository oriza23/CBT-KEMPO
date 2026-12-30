import type { AppSettings } from "@/src/types/cbt";

export const DEFAULT_APP_SETTINGS: AppSettings = {
  app_title: "CBT SMK",
  app_subtitle: "CBT Application",
  app_logo_url: "",
  app_favicon_url: "",
  app_timezone: "Asia/Makassar",
};

export function createFaviconPngDataUrl(sourceDataUrl: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => {
      const canvas = document.createElement("canvas");
      canvas.width = 64;
      canvas.height = 64;
      const context = canvas.getContext("2d");
      if (!context) {
        reject(new Error("Canvas tidak tersedia untuk membuat favicon."));
        return;
      }

      context.clearRect(0, 0, 64, 64);
      const scale = Math.min(64 / image.width, 64 / image.height);
      const width = image.width * scale;
      const height = image.height * scale;
      const offsetX = (64 - width) / 2;
      const offsetY = (64 - height) / 2;
      context.drawImage(image, offsetX, offsetY, width, height);
      resolve(canvas.toDataURL("image/png"));
    };
    image.onerror = () => reject(new Error("Gagal memuat gambar logo."));
    image.src = sourceDataUrl;
  });
}

export function applyDocumentBranding(settings: AppSettings): void {
  if (typeof document === "undefined") {
    return;
  }

  const title = `${settings.app_title} - ${settings.app_subtitle}`.trim();
  if (title) {
    document.title = title;
  }

  const iconHref =
    settings.app_favicon_url?.trim() || settings.app_logo_url?.trim() || "";

  for (const rel of ["icon", "shortcut icon"] as const) {
    const existing = document.querySelector<HTMLLinkElement>(
      `link[rel="${rel}"]`,
    );

    if (!iconHref) {
      // Hanya hapus link buatan sendiri. Menghapus <link> milik React/Next.js
      // membuat navigasi berikutnya crash (halaman blank).
      if (existing?.dataset.cbtIcon) existing.remove();
      continue;
    }

    const link = existing ?? document.createElement("link");
    link.rel = rel;
    link.type = "image/png";
    link.href = iconHref;
    if (!existing) {
      link.dataset.cbtIcon = "true";
      document.head.appendChild(link);
    }
  }
}

export const TIMEZONE_OPTIONS = [
  {
    value: "Asia/Jakarta",
    label: "WIB (Asia/Jakarta — UTC+7)",
  },
  {
    value: "Asia/Makassar",
    label: "WITA (Asia/Makassar — UTC+8)",
  },
  {
    value: "Asia/Jayapura",
    label: "WIT (Asia/Jayapura — UTC+9)",
  },
] as const;

export function timezoneAbbrev(timezone: string): string {
  if (timezone === "Asia/Jakarta") return "WIB";
  if (timezone === "Asia/Jayapura") return "WIT";
  return "WITA";
}

export function formatLocalTime(isoString: string, timezone: string): string {
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) {
    return "-";
  }

  const formatted = new Intl.DateTimeFormat("id-ID", {
    timeZone: timezone,
    day: "numeric",
    month: "long",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(date);

  return `${formatted} ${timezoneAbbrev(timezone)}`;
}

export function formatAutoFinishTime(isoString: string, timezone: string): string {
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) {
    return "-";
  }

  const formatted = new Intl.DateTimeFormat("id-ID", {
    timeZone: timezone,
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(date);

  return `${formatted} ${timezoneAbbrev(timezone)}`;
}

export function formatLocalTimeRange(
  startIso: string,
  endIso: string,
  timezone: string,
): string {
  return `${formatLocalTime(startIso, timezone)} — ${formatLocalTime(
    endIso,
    timezone,
  )}`;
}

function pad2(value: number): string {
  return String(value).padStart(2, "0");
}

function zonedParts(date: Date, timezone: string) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(date);

  const read = (type: Intl.DateTimeFormatPartTypes) =>
    Number(parts.find((part) => part.type === type)?.value ?? "0");

  return {
    year: read("year"),
    month: read("month"),
    day: read("day"),
    hour: read("hour"),
    minute: read("minute"),
  };
}

/** Ubah ISO ke nilai `datetime-local` sesuai zona waktu sekolah. */
export function toDatetimeLocalInTimezone(iso: string, timezone: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return "";
  }
  const parts = zonedParts(date, timezone);
  return `${parts.year}-${pad2(parts.month)}-${pad2(parts.day)}T${pad2(parts.hour)}:${pad2(parts.minute)}`;
}

/** Ubah waktu lokal sekolah (`YYYY-MM-DDTHH:mm`) menjadi ISO UTC. */
export function fromDatetimeLocalInTimezone(
  value: string,
  timezone: string,
): string {
  const match = value
    .trim()
    .match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/);
  if (!match) {
    throw new Error("Waktu mulai ujian tidak valid.");
  }

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const hour = Number(match[4]);
  const minute = Number(match[5]);
  const desired = Date.UTC(year, month - 1, day, hour, minute);
  let utc = desired;

  for (let attempt = 0; attempt < 4; attempt += 1) {
    const parts = zonedParts(new Date(utc), timezone);
    const displayed = Date.UTC(
      parts.year,
      parts.month - 1,
      parts.day,
      parts.hour,
      parts.minute,
    );
    const delta = desired - displayed;
    if (delta === 0) {
      break;
    }
    utc += delta;
  }

  return new Date(utc).toISOString();
}

export function formatNowInTimezone(timezone: string, at: Date = new Date()): string {
  return formatLocalTime(at.toISOString(), timezone);
}

export function formatEstimatedExamEnd(
  durationMinutes: number,
  timezone: string,
  from: Date = new Date(),
): string {
  const end = new Date(from.getTime() + durationMinutes * 60_000);
  return formatLocalTime(end.toISOString(), timezone);
}