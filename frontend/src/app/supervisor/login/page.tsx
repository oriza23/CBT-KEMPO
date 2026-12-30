"use client";

import { FormEvent, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowLeft, ClipboardCheck } from "lucide-react";

import AppBrand from "@/src/components/AppBrand";
import CbtGradientHeader from "@/src/components/CbtGradientHeader";
import CbtPageBackground from "@/src/components/CbtPageBackground";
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
    <CbtPageBackground>
      <CbtGradientHeader padding="hero">
        <div className="mx-auto flex max-w-lg flex-col items-center justify-center gap-2 text-center">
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
      </CbtGradientHeader>

      <div className="relative z-10 mx-auto flex justify-center px-4 pb-16">
        <section className="cbt-card -mt-10 w-full max-w-[400px] p-6 sm:-mt-12 sm:p-9">
          <div className="text-center">
            <h1 className="text-2xl font-bold text-slate-800">Login Pengawas</h1>
            <p className="mb-6 mt-2 text-xs leading-relaxed text-slate-500">
              Masukkan ID Login Pengawas untuk ujian yang sedang aktif.
            </p>
          </div>

          {error ? (
            <div
              role="alert"
              className="mb-5 rounded-md border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs font-medium text-red-700"
            >
              {error}
            </div>
          ) : null}

          <form className="space-y-4" onSubmit={handleSubmit} noValidate>
            <div>
              <label
                htmlFor="supervisor-code"
                className="mb-1.5 block text-xs font-medium text-slate-600"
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
                className="cbt-input w-full px-3.5 py-2.5 text-sm text-slate-900 focus:ring-2 focus:ring-blue-100"
                placeholder="contoh: tkj-tr331"
                disabled={isSubmitting}
              />
            </div>

            <button
              type="submit"
              disabled={isSubmitting}
              className="cbt-btn-primary flex h-11 w-full items-center justify-center rounded-md text-sm font-semibold tracking-wide"
            >
              {isSubmitting ? "Memproses..." : "Masuk"}
            </button>
          </form>

          <div className="mt-6 border-t border-slate-100 pt-4">
            <Link
              href="/login"
              className="cbt-btn-primary inline-flex w-full items-center justify-center gap-2 rounded-md px-4 py-2.5 text-sm font-semibold"
            >
              <ArrowLeft className="h-4 w-4" aria-hidden="true" />
              Kembali ke Login
            </Link>
          </div>
        </section>
      </div>
    </CbtPageBackground>
  );
}