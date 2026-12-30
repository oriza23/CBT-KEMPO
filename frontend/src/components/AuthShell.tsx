"use client";

import type { ReactNode } from "react";
import type { LucideIcon } from "lucide-react";

import AppBrand from "@/src/components/AppBrand";
import { useAppSettings } from "@/src/components/AppSettingsProvider";

type AuthShellProps = {
  title: string;
  description: string;
  children: ReactNode;
  subtitle?: string;
  fallbackIcon?: LucideIcon;
};

/**
 * Kerangka halaman login bergaya ANBK / TKA Pusmendik:
 * header biru gradasi dengan logo + app_title/app_subtitle dinamis,
 * kartu putih yang mengambang di atas batas header, dan footer hak cipta.
 */
export default function AuthShell({
  title,
  description,
  children,
  subtitle,
  fallbackIcon,
}: AuthShellProps) {
  const { settings } = useAppSettings();
  const currentYear = new Date().getFullYear();

  return (
    <main className="anbk-page-bg relative flex min-h-screen flex-col overflow-hidden">
      <header className="anbk-header-bg px-4 pb-20 pt-8 text-white shadow-md sm:pb-24 sm:pt-12">
        <div className="relative z-10 mx-auto flex max-w-xl justify-center">
          <AppBrand
            theme="dark"
            size="banner"
            subtitle={subtitle}
            fallbackIcon={fallbackIcon}
            className="flex-col items-center gap-3 text-center"
            titleClassName="text-lg font-bold sm:text-2xl"
            subtitleClassName="text-xs sm:text-sm"
          />
        </div>
      </header>

      <div className="relative z-10 -mt-12 flex flex-1 justify-center px-4 pb-10 sm:-mt-16">
        <section className="cbt-card w-full max-w-md self-start p-6 sm:p-8">
          <div className="text-center">
            <h1 className="text-2xl font-bold text-slate-800">{title}</h1>
            <p className="mb-6 mt-2 text-sm leading-relaxed text-slate-500">
              {description}
            </p>
          </div>

          {children}
        </section>
      </div>

      <footer className="relative z-10 px-4 pb-6 text-center text-xs text-slate-500">
        © {currentYear} {settings.app_title}
      </footer>
    </main>
  );
}
