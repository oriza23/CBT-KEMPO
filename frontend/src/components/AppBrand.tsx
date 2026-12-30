"use client";

import { useState } from "react";
import { GraduationCap } from "lucide-react";
import type { LucideIcon } from "lucide-react";

import { useAppSettings } from "@/src/components/AppSettingsProvider";

type AppBrandProps = {
  theme?: "light" | "dark";
  size?: "banner" | "compact" | "login";
  subtitle?: string | null;
  fallbackIcon?: LucideIcon;
  className?: string;
  logoClassName?: string;
  titleClassName?: string;
  subtitleClassName?: string;
};

export default function AppBrand({
  theme = "dark",
  size = "banner",
  subtitle,
  fallbackIcon: FallbackIcon = GraduationCap,
  className = "",
  logoClassName = "",
  titleClassName = "",
  subtitleClassName = "",
}: AppBrandProps) {
  const { settings } = useAppSettings();
  const logoUrl = settings.app_logo_url?.trim();
  // Jika file logo gagal dimuat (404/jaringan), pakai ikon fallback, bukan gambar rusak.
  const [failedLogoUrl, setFailedLogoUrl] = useState<string | null>(null);
  const showLogo = Boolean(logoUrl) && failedLogoUrl !== logoUrl;
  const displaySubtitle = subtitle ?? settings.app_subtitle;

  const isDark = theme === "dark";
  const logoSizeClass =
    size === "login"
      ? "h-14 w-14 max-w-[80px] shrink-0 sm:h-16 sm:w-16 md:h-20 md:w-20"
      : size === "compact"
        ? "h-9 w-9 sm:h-10 sm:w-10 max-w-[40px] object-contain bg-transparent shrink-0"
        : "h-12 w-auto shrink-0 sm:h-14";

  const fallbackSizeClass =
    size === "login"
      ? "h-14 w-14 max-w-[80px] sm:h-16 sm:w-16 md:h-20 md:w-20"
      : size === "compact"
        ? "h-9 w-9 sm:h-10 sm:w-10 shrink-0"
        : "h-10 w-10 sm:h-12 sm:w-12";

  const titleDefaultClass =
    size === "compact"
      ? "truncate whitespace-nowrap text-sm font-bold tracking-tight sm:text-base"
      : "break-words text-base font-bold tracking-tight sm:text-xl";

  const subtitleDefaultClass =
    size === "compact"
      ? "hidden truncate text-[11px] font-medium tracking-wide sm:block sm:text-xs"
      : "break-words text-[11px] font-medium tracking-wide sm:text-xs";

  return (
    <div className={`flex min-w-0 items-center gap-3 sm:gap-4 ${className}`}>
      {showLogo ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={logoUrl}
          alt={`Logo ${settings.app_title}`}
          onError={() => setFailedLogoUrl(logoUrl ?? null)}
          className={`${logoSizeClass} bg-transparent object-contain drop-shadow-sm ${logoClassName}`}
        />
      ) : (
        <div
          className={`flex shrink-0 items-center justify-center rounded-full border shadow-md backdrop-blur-sm ${fallbackSizeClass} ${
            isDark
              ? "border-white/25 bg-white/15"
              : "border-slate-200 bg-white"
          } ${logoClassName}`}
          aria-hidden="true"
        >
          <FallbackIcon
            className={`h-6 w-6 sm:h-7 sm:w-7 ${
              isDark ? "text-white" : "text-[#007bff]"
            }`}
          />
        </div>
      )}

      <div
        className={`min-w-0 flex-1 ${isDark ? "text-white" : "text-slate-900"}`}
      >
        <p className={`${titleDefaultClass} ${titleClassName}`}>
          {settings.app_title}
        </p>
        {displaySubtitle ? (
          <p
            className={`${subtitleDefaultClass} ${
              isDark ? "text-blue-100/90" : "text-slate-500"
            } ${subtitleClassName}`}
          >
            {displaySubtitle}
          </p>
        ) : null}
      </div>
    </div>
  );
}