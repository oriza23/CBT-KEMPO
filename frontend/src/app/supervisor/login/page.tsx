"use client";

import { FormEvent, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowLeft, ClipboardCheck, KeyRound } from "lucide-react";

import AuthShell from "@/src/components/AuthShell";
import { apiFetch, AUTH_TOKEN_KEY, AUTH_USER_KEY } from "@/src/lib/api";
import { notifyAuthChanged } from "@/src/lib/useClientAuth";
import type {
  ApiErrorResponse,
  SupervisorLoginResponse,
} from "@/src/types/cbt";

const SUPERVISOR_EXAM_KEY = "cbt_supervisor_exam";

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

const inputClass =
  "w-full rounded-lg border border-slate-300 bg-white py-2.5 pl-10 pr-3 text-sm text-slate-900 placeholder:text-slate-400 outline-none transition-colors focus:border-[#1565c0] focus:ring-2 focus:ring-blue-200 disabled:cursor-not-allowed disabled:bg-slate-50";

export default function SupervisorLoginPage() {
  const router = useRouter();
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);

    const trimmedCode = code.trim().toLowerCase();
    if (!trimmedCode) {
      setError("ID Login Pengawas wajib diisi.");
      return;
    }

    setIsSubmitting(true);

    try {
      const response = await apiFetch("/supervisor/login", {
        method: "POST",
        body: JSON.stringify({ code: trimmedCode }),
      });
      const payload: unknown = await response.json().catch(() => null);

      if (!response.ok) {
        setError(
          getErrorMessage(
            payload,
            "Login pengawas gagal. Periksa kembali ID Anda.",
          ),
        );
        return;
      }

      const data = payload as SupervisorLoginResponse;
      if (!data?.token || !data?.exam) {
        setError("Response login pengawas tidak valid. Silakan coba lagi.");
        return;
      }

      localStorage.setItem(AUTH_TOKEN_KEY, data.token);
      localStorage.setItem(AUTH_USER_KEY, JSON.stringify({ role: "supervisor" }));
      localStorage.setItem(SUPERVISOR_EXAM_KEY, JSON.stringify(data.exam));
      notifyAuthChanged();
      router.push("/supervisor");
    } catch (caught) {
      setError(
        caught instanceof Error && caught.message.trim()
          ? caught.message
          : "Tidak dapat terhubung ke server ujian. Periksa koneksi lalu coba lagi.",
      );
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <AuthShell
      title="Login Pengawas"
      description="Masukkan ID Login Pengawas untuk ujian yang sedang aktif."
      subtitle="Pengawas Ruangan"
      fallbackIcon={ClipboardCheck}
    >
      <form className="space-y-4" onSubmit={handleSubmit} noValidate>
        <div>
          <label
            htmlFor="supervisor-code"
            className="mb-1.5 block text-xs font-semibold text-slate-600"
          >
            ID Login Pengawas
          </label>
          <div className="relative">
            <KeyRound
              className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400"
              aria-hidden="true"
            />
            <input
              id="supervisor-code"
              name="supervisor-code"
              type="text"
              autoComplete="off"
              value={code}
              onChange={(event) => setCode(event.target.value)}
              className={inputClass}
              placeholder="contoh: tkj-tr331"
              disabled={isSubmitting}
            />
          </div>
        </div>

        {error ? (
          <div
            role="alert"
            className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700"
          >
            {error}
          </div>
        ) : null}

        <button
          type="submit"
          disabled={isSubmitting}
          className="w-full rounded-lg bg-[#007bff] py-2.5 text-sm font-semibold tracking-wide text-white shadow-sm transition-colors hover:bg-[#0069d9] disabled:cursor-not-allowed disabled:opacity-70"
        >
          {isSubmitting ? "Memproses..." : "Masuk"}
        </button>
      </form>

      <div className="mt-6 border-t border-slate-100 pt-4">
        <Link
          href="/login"
          className="inline-flex w-full items-center justify-center gap-2 rounded-lg py-2 text-sm font-semibold text-[#007bff] transition-colors hover:bg-blue-50 hover:text-[#0069d9]"
        >
          <ArrowLeft className="h-4 w-4" aria-hidden="true" />
          Kembali ke Login
        </Link>
      </div>
    </AuthShell>
  );
}
