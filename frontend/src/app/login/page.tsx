"use client";

import { FormEvent, useState } from "react";
import { useRouter } from "next/navigation";
import { Eye, EyeOff } from "lucide-react";

import AppBrand from "@/src/components/AppBrand";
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

export default function LoginPage() {
  const router = useRouter();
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

  return (
    <main className="relative min-h-screen overflow-hidden bg-[#f4f6f9]">
      <div
        className="pointer-events-none absolute inset-x-0 bottom-0 h-[45%] opacity-[0.35]"
        aria-hidden="true"
      >
        <svg
          className="h-full w-full"
          viewBox="0 0 1440 320"
          preserveAspectRatio="none"
          xmlns="http://www.w3.org/2000/svg"
        >
          <defs>
            <pattern
              id="login-grid"
              width="48"
              height="48"
              patternUnits="userSpaceOnUse"
            >
              <path
                d="M 48 0 L 0 0 0 48"
                fill="none"
                stroke="#94a3b8"
                strokeWidth="0.5"
              />
              <circle cx="24" cy="24" r="1.25" fill="#64748b" opacity="0.45" />
            </pattern>
          </defs>
          <rect width="1440" height="320" fill="url(#login-grid)" />
          <path
            d="M0,240 C240,180 480,280 720,220 C960,160 1200,260 1440,200 L1440,320 L0,320 Z"
            fill="#e2e8f0"
            opacity="0.4"
          />
        </svg>
      </div>

      <div className="relative z-0">
        <header className="relative overflow-hidden bg-gradient-to-r from-[#003b99] via-[#0b4bb3] to-[#003b99] px-4 pb-16 pt-6 sm:pb-20 sm:pt-10">
          <div
            className="absolute -left-8 top-0 h-full w-40 skew-x-[-18deg] bg-blue-400/20 sm:w-52"
            aria-hidden="true"
          />
          <div
            className="absolute -left-4 top-8 h-32 w-24 skew-x-[-18deg] bg-blue-300/10 sm:h-40 sm:w-32"
            aria-hidden="true"
          />

          <div className="relative mx-auto flex max-w-lg flex-col items-center justify-center gap-2 text-center">
            <AppBrand
              theme="dark"
              size="login"
              className="flex-col items-center justify-center gap-2 text-center"
              titleClassName="text-xl sm:text-2xl md:text-3xl"
              logoClassName="h-14 w-14 sm:h-16 sm:w-16 md:h-20 md:w-20 max-w-[80px] object-contain bg-transparent shrink-0 drop-shadow-sm"
            />
          </div>
        </header>

        <div className="relative z-10 mx-auto flex justify-center px-4 pb-16">
          <section className="-mt-10 w-full max-w-[400px] rounded-2xl border border-slate-100 bg-white p-6 shadow-xl sm:-mt-12 sm:p-9">
            <div className="text-center">
              <h1 className="text-2xl font-bold text-slate-800">
                Selamat Datang
              </h1>
              <p className="mb-6 mt-2 text-xs leading-relaxed text-slate-500">
                Silahkan login dengan username dan password yang telah anda
                miliki.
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
                  htmlFor="username"
                  className="mb-1.5 block text-xs font-medium text-slate-600"
                >
                  Username
                </label>
                <input
                  id="username"
                  name="username"
                  type="text"
                  autoComplete="username"
                  value={username}
                  onChange={(event) => setUsername(event.target.value)}
                  className="w-full rounded-md border border-slate-300 px-3.5 py-2.5 text-sm text-slate-900 outline-none transition focus:border-[#0095ff] focus:ring-2 focus:ring-blue-100"
                  disabled={isSubmitting}
                />
              </div>

              <div>
                <label
                  htmlFor="password"
                  className="mb-1.5 block text-xs font-medium text-slate-600"
                >
                  Password
                </label>
                <div className="relative">
                  <input
                    id="password"
                    name="password"
                    type={showPassword ? "text" : "password"}
                    autoComplete="current-password"
                    value={password}
                    onChange={(event) => setPassword(event.target.value)}
                    className="w-full rounded-md border border-slate-300 px-3.5 py-2.5 pr-10 text-sm text-slate-900 outline-none transition focus:border-[#0095ff] focus:ring-2 focus:ring-blue-100"
                    disabled={isSubmitting}
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((current) => !current)}
                    className="absolute inset-y-0 right-0 flex w-10 items-center justify-center text-slate-400 transition hover:text-slate-600"
                    aria-label={
                      showPassword
                        ? "Sembunyikan password"
                        : "Tampilkan password"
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

              <button
                type="submit"
                disabled={isSubmitting}
                className="mt-2 w-full rounded-md bg-[#00a2ff] py-2.5 text-sm font-semibold text-white shadow-sm transition-colors hover:bg-[#008ce0] disabled:cursor-not-allowed disabled:bg-[#7dd3fc]"
              >
                {isSubmitting ? "Memproses..." : "Login"}
              </button>
            </form>
          </section>
        </div>
      </div>
    </main>
  );
}