"use client";

import { FormEvent, useState } from "react";
import { useRouter } from "next/navigation";
import { Eye, EyeOff, Lock, User } from "lucide-react";

import AuthShell from "@/src/components/AuthShell";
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
    <AuthShell
      title="Selamat Datang"
      description="Silakan login dengan menggunakan username dan password yang anda miliki"
    >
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
    </AuthShell>
  );
}
