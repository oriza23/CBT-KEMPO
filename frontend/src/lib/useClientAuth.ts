"use client";

import { useMemo, useSyncExternalStore } from "react";

import { AUTH_TOKEN_KEY, AUTH_USER_KEY } from "@/src/lib/api";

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
