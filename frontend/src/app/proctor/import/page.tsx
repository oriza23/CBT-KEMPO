"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowLeft, ClipboardCheck, LogOut } from "lucide-react";

import CbtGradientHeader from "@/src/components/CbtGradientHeader";
import BankSoalImportPanel from "@/src/components/proctor/BankSoalImportPanel";
import { apiFetch, AUTH_USER_KEY, clearAuthStorage } from "@/src/lib/api";
import { useClientToken, useClientUser } from "@/src/lib/useClientAuth";
import type { User } from "@/src/types/cbt";

function isProctorUser(user: User): boolean {
  return user.role === "admin" || user.role === "proctor";
}

export default function ProctorImportPage() {
  const router = useRouter();
  const token = useClientToken();
  const user = useClientUser<User>();
  const [isLoggingOut, setIsLoggingOut] = useState(false);

  useEffect(() => {
    const rawUser = localStorage.getItem(AUTH_USER_KEY);
    if (!token || !rawUser) {
      router.replace("/login");
      return;
    }

    try {
      const parsed = JSON.parse(rawUser) as User;
      if (!isProctorUser(parsed)) {
        router.replace("/login");
      }
    } catch {
      clearAuthStorage();
      router.replace("/login");
    }
  }, [router, token]);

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
      <main className="flex min-h-screen items-center justify-center bg-[#f4f6f9] px-4">
        <p className="text-sm text-slate-600">Memuat halaman impor soal...</p>
      </main>
    );
  }

  return (
    <main className="min-h-screen bg-[#f4f6f9]">
      <CbtGradientHeader padding="compact">
        <div className="mx-auto flex w-full max-w-7xl flex-wrap items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-3">
            <ClipboardCheck className="h-8 w-8 shrink-0" aria-hidden="true" />
            <div className="min-w-0">
              <p className="text-sm font-semibold uppercase tracking-wide">
                CBT SMK
              </p>
              <p className="text-xs text-blue-100">Import Bank Soal</p>
            </div>
          </div>

          <div className="flex min-w-0 flex-wrap items-center justify-end gap-2">
            <p className="max-w-[140px] truncate text-sm font-medium sm:max-w-none">{user.full_name}</p>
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
          href="/proctor"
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
