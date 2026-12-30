"use client";

import { FormEvent, useState } from "react";
import { useRouter } from "next/navigation";
import { Eye, EyeOff } from "lucide-react";

import AppBrand from "@/src/components/AppBrand";
import CbtGradientHeader from "@/src/components/CbtGradientHeader";
import CbtPageBackground from "@/src/components/CbtPageBackground";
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
    <CbtPageBackground>
        <CbtGradientHeader padding="hero">
          <div className="mx-auto flex max-w-lg flex-col items-center justify-center gap-2 text-center">
            <AppBrand
              theme="dark"
              size="login"
              className="flex-col items-center justify-center gap-2 text-center"
              titleClassName="text-xl sm:text-2xl md:text-3xl"
              logoClassName="h-14 w-14 sm:h-16 sm:w-16 md:h-20 md:w-20 max-w-[80px] object-contain bg-transparent shrink-0 drop-shadow-sm"
            />
          </div>
        </CbtGradientHeader>

        <div className="relative z-10 mx-auto flex justify-center px-4 pb-16">
          <section className="cbt-card -mt-10 w-full max-w-[400px] p-6 sm:-mt-12 sm:p-9">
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
                  className="cbt-input w-full px-3.5 py-2.5 text-sm text-slate-900 focus:ring-2 focus:ring-blue-100"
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
                    className="cbt-input w-full px-3.5 py-2.5 pr-10 text-sm text-slate-900 focus:ring-2 focus:ring-blue-100"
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
                className="cbt-btn-primary mt-2 w-full rounded-md py-2.5 text-sm font-semibold shadow-sm"
              >
                {isSubmitting ? "Memproses..." : "Login"}
              </button>
            </form>
          </section>
        </div>
    </CbtPageBackground>
  );
}