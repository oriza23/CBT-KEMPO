"use client";

import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { useRouter } from "next/navigation";

import { AUTH_TOKEN_KEY, AUTH_USER_KEY, clearAuthStorage } from "@/src/lib/api";
import { scheduleEffectTask } from "@/src/lib/scheduleEffect";

export const AUTH_CHANGED_EVENT = "cbt-auth-changed";

function subscribe(onStoreChange: () => void) {
  window.addEventListener("storage", onStoreChange);
  window.addEventListener(AUTH_CHANGED_EVENT, onStoreChange);
  return () => {
    window.removeEventListener("storage", onStoreChange);
    window.removeEventListener(AUTH_CHANGED_EVENT, onStoreChange);
  };
}

function getTokenSnapshot(): string | null {
  return localStorage.getItem(AUTH_TOKEN_KEY)?.trim() || null;
}

function getRawUserSnapshot(): string | null {
  return localStorage.getItem(AUTH_USER_KEY);
}

function getServerSnapshot(): null {
  return null;
}

export function notifyAuthChanged(): void {
  if (typeof window === "undefined") {
    return;
  }
  window.dispatchEvent(new Event(AUTH_CHANGED_EVENT));
}

export function useClientToken(): string | null {
  return useSyncExternalStore(subscribe, getTokenSnapshot, getServerSnapshot);
}

export function useClientUser<T>(): T | null {
  const raw = useSyncExternalStore(
    subscribe,
    getRawUserSnapshot,
    getServerSnapshot,
  );

  return useMemo(() => {
    if (!raw) {
      return null;
    }
    try {
      return JSON.parse(raw) as T;
    } catch {
      return null;
    }
  }, [raw]);
}

export function useClientStorageItem(key: string): string | null {
  return useSyncExternalStore(
    subscribe,
    () => localStorage.getItem(key),
    getServerSnapshot,
  );
}

type AuthArea = "student" | "proctor" | "supervisor";

const AREA_ROLES: Record<AuthArea, readonly string[] | null> = {
  student: null,
  proctor: ["admin", "proctor"],
  supervisor: ["supervisor"],
};

/**
 * Penjaga halaman terproteksi.
 *
 * Saat hydration, `useClientToken()` masih `null` walau sesi tersimpan, jadi keputusan
 * redirect dibaca langsung dari localStorage di dalam effect. Tidak ada pemanggilan
 * server di sini: logout otomatis hanya terjadi bila API menjawab 401 (lihat apiFetch).
 */
export function useAuthGuard(area: AuthArea): { isAuthChecking: boolean } {
  const router = useRouter();
  const token = useClientToken();
  const [isAuthChecking, setIsAuthChecking] = useState(true);

  useEffect(() => {
    return scheduleEffectTask(() => {
      const loginPath = area === "supervisor" ? "/supervisor/login" : "/login";
      const rawUser = getRawUserSnapshot();
      if (!getTokenSnapshot() || !rawUser) {
        router.replace(loginPath);
        return;
      }

      let role = "";
      try {
        role = String((JSON.parse(rawUser) as { role?: unknown } | null)?.role ?? "");
      } catch {
        clearAuthStorage();
        router.replace(loginPath);
        return;
      }

      const allowedRoles = AREA_ROLES[area];
      if (allowedRoles && !allowedRoles.includes(role)) {
        // Salah area (mis. siswa membuka /supervisor): arahkan tanpa menghapus sesinya.
        router.replace(loginPath);
        return;
      }

      setIsAuthChecking(false);
    });
  }, [area, router, token]);

  return { isAuthChecking };
}
