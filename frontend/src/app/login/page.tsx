"use client";

import { FormEvent, useState } from "react";
import { useRouter } from "next/navigation";
import { Eye, EyeOff, Lock, User } from "lucide-react";

import AppBrand from "@/src/components/AppBrand";
import { useAppSettings } from "@/src/components/AppSettingsProvider";
import { apiFetch, AUTH_TOKEN_KEY, AUTH_USER_KEY } from "@/src/lib/api";
import { notifyAuthChanged } from "@/src/lib/useClientAuth";
import type { ApiErrorResponse, LoginResponse } from "@/src/types/cbt";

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
  "w-full rounded-lg border border-slate-300 bg-white py-2.5 pl-10 text-sm text-slate-900 placeholder:text-slate-400 outline-none transition-colors focus:border-[#1565c0] focus:ring-2 focus:ring-blue-200 disabled:cursor-not-allowed disabled:bg-slate-50";

export default function LoginPage() {
  const router = useRouter();
  const { settings } = useAppSettings();
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);

    const trimmedUsername = username.trim();
    if (!trimmedUsername || !password) {
      setError("Username / NISN dan password wajib diisi.");
      return;
    }

    setIsSubmitting(true);

    try {
      const response = await apiFetch("/auth/login", {
        method: "POST",
        body: JSON.stringify({
          username: trimmedUsername,
          password,
        }),
      });

      const payload: unknown = await response.json().catch(() => null);

      if (!response.ok) {
        setError(
          getErrorMessage(
            payload,
            "Login gagal. Periksa kembali akun Anda lalu coba lagi.",
          ),
        );
        return;
      }

      const data = payload as LoginResponse;
      if (!data?.token || !data?.user) {
        setError("Response login tidak valid. Silakan coba lagi.");
        return;
      }

      localStorage.setItem(AUTH_TOKEN_KEY, data.token);
      localStorage.setItem(AUTH_USER_KEY, JSON.stringify(data.user));
      notifyAuthChanged();
      if (data.user.role === "admin" || data.user.role === "proctor") {
        router.push("/proctor");
      } else {
        router.push("/dashboard");
      }
    } catch {
      setError(
        "Tidak dapat terhubung ke server ujian. Periksa koneksi lalu coba lagi.",
      );
    } finally {
      setIsSubmitting(false);
    }
  }

  const currentYear = new Date().getFullYear();

  return (
    <main
      className="relative flex min-h-screen flex-col overflow-hidden bg-[#f4f6f9] bg-[radial-gradient(#cbd5e1_1px,transparent_1px)] bg-[length:22px_22px]"
    >
      {/* Header biru gradasi khas ANBK / TKA */}
      <header className="relative overflow-hidden bg-gradient-to-br from-[#0d47a1] via-[#1565c0] to-[#0b3c91] px-4 pb-20 pt-8 text-white shadow-md sm:pb-24 sm:pt-12">
        <svg
          className="pointer-events-none absolute inset-0 h-full w-full opacity-[0.12]"
          viewBox="0 0 800 300"
          preserveAspectRatio="xMidYMid slice"
          xmlns="http://www.w3.org/2000/svg"
          aria-hidden="true"
        >
          <g fill="none" stroke="#ffffff" strokeWidth="1.2">
            <circle cx="700" cy="40" r="120" />
            <circle cx="700" cy="40" r="180" />
            <circle cx="90" cy="280" r="90" />
            <path d="M0 240 L120 120 L240 240" />
            <path d="M-40 180 L80 60 M560 320 L820 60" />
          </g>
        </svg>

        <div className="relative z-10 mx-auto flex max-w-xl justify-center">
          <AppBrand
            theme="dark"
            size="banner"
            className="flex-col items-center gap-3 text-center"
            titleClassName="text-lg font-bold sm:text-2xl"
            subtitleClassName="text-xs sm:text-sm"
          />
        </div>
      </header>

      {/* Kartu login mengambang di atas batas header */}
      <div className="relative z-10 -mt-12 flex flex-1 justify-center px-4 pb-10 sm:-mt-16">
        <section className="w-full max-w-md self-start rounded-xl border border-slate-200/80 bg-white p-6 shadow-xl sm:p-8">
          <div className="text-center">
            <h1 className="text-2xl font-bold text-slate-800">Selamat Datang</h1>
            <p className="mb-6 mt-2 text-sm leading-relaxed text-slate-500">
              Silakan login dengan menggunakan username dan password yang anda
              miliki
            </p>
          </div>

          <form className="space-y-4" onSubmit={handleSubmit} noValidate>
            <div>
              <label
                htmlFor="username"
                className="mb-1.5 block text-xs font-semibold text-slate-600"
              >
                Username
              </label>
              <div className="relative">
                <User
                  className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400"
                  aria-hidden="true"
                />
                <input
                  id="username"
                  name="username"
                  type="text"
                  autoComplete="username"
                  placeholder="Masukkan Username"
                  value={username}
                  onChange={(event) => setUsername(event.target.value)}
                  className={`${inputClass} pr-3`}
                  disabled={isSubmitting}
                />
              </div>
            </div>

            <div>
              <label
                htmlFor="password"
                className="mb-1.5 block text-xs font-semibold text-slate-600"
              >
                Password
              </label>
              <div className="relative">
                <Lock
                  className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400"
                  aria-hidden="true"
                />
                <input
                  id="password"
                  name="password"
                  type={showPassword ? "text" : "password"}
                  autoComplete="current-password"
                  placeholder="Masukkan Password"
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                  className={`${inputClass} pr-10`}
                  disabled={isSubmitting}
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((current) => !current)}
                  className="absolute inset-y-0 right-0 flex w-10 items-center justify-center text-slate-400 transition hover:text-slate-600"
                  aria-label={
                    showPassword ? "Sembunyikan password" : "Tampilkan password"
                  }
                  disabled={isSubmitting}
                >
                  {showPassword ? (
                    <EyeOff className="h-4 w-4" aria-hidden="true" />
                  ) : (
                    <Eye className="h-4 w-4" aria-hidden="true" />
                  )}
                </button>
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
              className="w-full rounded-lg bg-[#007bff] py-2.5 text-sm font-semibold text-white shadow-sm transition-colors hover:bg-[#0069d9] disabled:cursor-not-allowed disabled:opacity-70"
            >
              {isSubmitting ? "Memproses..." : "Login"}
            </button>
          </form>
        </section>
      </div>

      <footer className="relative z-10 px-4 pb-6 text-center text-xs text-slate-500">
        © {currentYear} {settings.app_title}
      </footer>
    </main>
  );
}
