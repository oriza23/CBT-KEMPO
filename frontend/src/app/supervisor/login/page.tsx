"use client";

import { FormEvent, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowLeft, ClipboardCheck } from "lucide-react";

import AppBrand from "@/src/components/AppBrand";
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
    <main className="flex min-h-screen flex-col bg-slate-100">
      <header className="bg-blue-800 px-4 pb-16 pt-6 text-white shadow-sm sm:pb-20 sm:pt-10">
        <div className="relative mx-auto flex max-w-lg flex-col items-center justify-center gap-2 text-center">
          <AppBrand
            theme="dark"
            size="login"
            subtitle="Pengawas Ruangan"
            fallbackIcon={ClipboardCheck}
            className="flex-col items-center justify-center gap-2 text-center"
            titleClassName="text-xl sm:text-2xl md:text-3xl"
            logoClassName="h-14 w-14 sm:h-16 sm:w-16 md:h-20 md:w-20 max-w-[80px] object-contain bg-transparent shrink-0 drop-shadow-sm"
          />
        </div>
      </header>

      <div className="relative z-10 mx-auto flex justify-center px-4 pb-16">
        <section className="-mt-10 w-full max-w-md rounded-xl bg-white p-6 shadow-md sm:-mt-12 sm:p-8">
          <div className="mb-6 text-center">
            <h1 className="text-2xl font-bold text-slate-900">
              Login Pengawas
            </h1>
            <p className="mt-2 text-sm text-slate-600">
              Masukkan ID Login Pengawas untuk ujian yang sedang aktif.
            </p>
          </div>

          {error ? (
            <div
              role="alert"
              className="mb-5 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm font-medium text-red-700"
            >
              {error}
            </div>
          ) : null}

          <form className="space-y-5" onSubmit={handleSubmit} noValidate>
            <div>
              <label
                htmlFor="supervisor-code"
                className="mb-2 block text-sm font-semibold text-slate-700"
              >
                ID Login Pengawas
              </label>
              <input
                id="supervisor-code"
                name="supervisor-code"
                type="text"
                autoComplete="off"
                value={code}
                onChange={(event) => setCode(event.target.value)}
                className="h-12 w-full rounded-lg border border-slate-300 bg-white px-4 text-base text-slate-900 outline-none transition focus:border-blue-600 focus:ring-2 focus:ring-blue-100"
                placeholder="contoh: tkj-tr331"
                disabled={isSubmitting}
              />
            </div>

            <button
              type="submit"
              disabled={isSubmitting}
              className="flex h-12 w-full items-center justify-center rounded-lg bg-blue-700 text-base font-bold tracking-wide text-white transition hover:bg-blue-800 disabled:cursor-not-allowed disabled:bg-blue-400"
            >
              {isSubmitting ? "MEMPROSES..." : "MASUK"}
            </button>
          </form>

          <div className="mt-6 border-t border-slate-100 pt-4">
            <Link
              href="/login"
              className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-blue-600 px-4 py-2.5 font-medium text-white transition hover:bg-blue-700"
            >
              <ArrowLeft className="h-4 w-4" aria-hidden="true" />
              Kembali ke Login
            </Link>
          </div>
        </section>
      </div>
    </main>
  );
}
