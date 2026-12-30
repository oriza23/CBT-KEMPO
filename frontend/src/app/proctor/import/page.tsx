"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowLeft, ClipboardCheck, LogOut } from "lucide-react";

import AppBrand from "@/src/components/AppBrand";
import CbtGradientHeader from "@/src/components/CbtGradientHeader";
import BankSoalImportPanel from "@/src/components/proctor/BankSoalImportPanel";
import { apiFetch, clearAuthStorage } from "@/src/lib/api";
import { useAuthGuard, useClientUser } from "@/src/lib/useClientAuth";
import type { User } from "@/src/types/cbt";

function isProctorUser(user: User): boolean {
  return user.role === "admin" || user.role === "proctor";
}

export default function ProctorImportPage() {
  const router = useRouter();
  useAuthGuard("proctor");
  const user = useClientUser<User>();
  const [isLoggingOut, setIsLoggingOut] = useState(false);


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

  if (!user || !isProctorUser(user)) {
    return (
      <main className="flex min-h-screen items-center justify-center anbk-page-bg px-4">
        <p className="text-sm text-slate-600">Memuat halaman impor soal...</p>
      </main>
    );
  }

  return (
    <main className="min-h-screen anbk-page-bg">
      <CbtGradientHeader padding="compact">
        <div className="mx-auto flex w-full max-w-7xl items-center justify-between gap-2 sm:gap-3">
          <AppBrand
            theme="dark"
            size="compact"
            subtitle="Import Bank Soal"
            fallbackIcon={ClipboardCheck}
            className="min-w-0 flex-1"
          />

          <div className="flex shrink-0 items-center justify-end gap-2 sm:gap-3">
            <p className="hidden truncate text-sm font-medium sm:inline sm:max-w-none">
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

      <div className="mx-auto w-full max-w-7xl space-y-4 px-4 py-6">
        <Link
          href="/proctor?tab=bank-soal"
          className="inline-flex items-center gap-2 text-sm font-semibold text-[#0b3c91] hover:text-[#1565c0]"
        >
          <ArrowLeft className="h-4 w-4" aria-hidden="true" />
          Kembali ke Panel Proktor
        </Link>
        <BankSoalImportPanel />
      </div>
    </main>
  );
}
