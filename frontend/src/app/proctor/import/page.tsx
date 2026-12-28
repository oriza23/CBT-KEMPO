"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowLeft, ClipboardCheck, LogOut } from "lucide-react";

import BankSoalImportPanel from "@/src/components/proctor/BankSoalImportPanel";
import {
  apiFetch,
  AUTH_TOKEN_KEY,
  AUTH_USER_KEY,
  clearAuthStorage,
} from "@/src/lib/api";
import type { User } from "@/src/types/cbt";

function isProctorUser(user: User): boolean {
  return user.role === "admin" || user.role === "proctor";
}

export default function ProctorImportPage() {
  const router = useRouter();
  const [user, setUser] = useState<User | null>(null);
  const [isLoggingOut, setIsLoggingOut] = useState(false);

  useEffect(() => {
    const token = localStorage.getItem(AUTH_TOKEN_KEY);
    const rawUser = localStorage.getItem(AUTH_USER_KEY);

    if (!token || !rawUser) {
      router.replace("/login");
      return;
    }

    try {
      const parsed = JSON.parse(rawUser) as User;
      if (!isProctorUser(parsed)) {
        router.replace("/login");
        return;
      }
      setUser(parsed);
    } catch {
      clearAuthStorage();
      router.replace("/login");
    }
  }, [router]);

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

  if (!user) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-slate-100 px-4">
        <p className="text-sm text-slate-600">Memuat halaman impor soal...</p>
      </main>
    );
  }

  return (
    <main className="min-h-screen bg-slate-100">
      <header className="bg-blue-900 text-white shadow-sm">
        <div className="mx-auto flex w-full max-w-7xl flex-wrap items-center justify-between gap-2 px-4 py-4">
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
              className="inline-flex h-10 items-center gap-2 rounded-lg border border-blue-300 px-3 text-sm font-semibold text-white transition hover:bg-blue-800 disabled:cursor-not-allowed disabled:opacity-70"
            >
              <LogOut className="h-4 w-4" aria-hidden="true" />
              {isLoggingOut ? "Keluar..." : "Logout"}
            </button>
          </div>
        </div>
      </header>

      <div className="mx-auto w-full max-w-7xl space-y-4 px-4 py-6">
        <Link
          href="/proctor"
          className="inline-flex items-center gap-2 text-sm font-semibold text-blue-800 hover:text-blue-950"
        >
          <ArrowLeft className="h-4 w-4" aria-hidden="true" />
          Kembali ke Panel Proktor
        </Link>
        <BankSoalImportPanel />
      </div>
    </main>
  );
}
