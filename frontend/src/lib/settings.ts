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
      existing?.remove();
      continue;
    }

    const link = existing ?? document.createElement("link");
    link.rel = rel;
    link.type = "image/png";
    link.href = iconHref;
    if (!existing) {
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