export const AUTH_TOKEN_KEY = "cbt_token";
export const AUTH_USER_KEY = "cbt_user";
const LOGIN_PATH = "/login";
const SUPERVISOR_LOGIN_PATH = "/supervisor/login";

/**
 * Base URL API yang mengikuti cara akses saat ini.
 * Port 3000 memakai backend langsung di 8080; akses tanpa port memakai `/api`.
 */
export function getApiBaseUrl(): string {
  if (typeof window !== "undefined") {
    if (window.location.port === "3000") {
      return `${window.location.protocol}//${window.location.hostname}:8080/api`;
    }

    return "/api";
  }

  return "http://127.0.0.1:8080/api";
}

function buildUrl(path: string): string {
  if (/^https?:\/\//i.test(path)) {
    return path;
  }

  const normalizedPath = path.startsWith("/") ? path : `/${path}`;
  return `${getApiBaseUrl()}${normalizedPath}`;
}

function getStoredToken(): string | null {
  if (typeof window === "undefined") {
    return null;
  }

  const token = localStorage.getItem(AUTH_TOKEN_KEY)?.trim();
  return token ? token : null;
}

/** Hapus token, data user, dan kunci `cbt_*` lain dari localStorage. */
export function clearAuthStorage(): void {
  if (typeof window === "undefined") {
    return;
  }

  const keysToRemove: string[] = [];
  for (let index = 0; index < localStorage.length; index += 1) {
    const key = localStorage.key(index);
    if (key?.startsWith("cbt_")) {
      keysToRemove.push(key);
    }
  }

  for (const key of keysToRemove) {
    localStorage.removeItem(key);
  }

  localStorage.removeItem(AUTH_TOKEN_KEY);
  localStorage.removeItem(AUTH_USER_KEY);
  window.dispatchEvent(new Event("cbt-auth-changed"));
}

function redirectToLogin(): void {
  if (typeof window === "undefined") {
    return;
  }

  clearAuthStorage();

  const pathname = window.location.pathname;
  const loginPath = pathname.startsWith("/supervisor")
    ? SUPERVISOR_LOGIN_PATH
    : LOGIN_PATH;

  if (pathname !== loginPath) {
    window.location.href = loginPath;
  }
}

/**
 * Wrapper `fetch` untuk API CBT.
 * Menambahkan JWT dari localStorage dan mengarahkan ke `/login` jika backend mengembalikan 401.
 */
export async function apiFetch(
  path: string,
  options: RequestInit = {},
  config: { timeoutMs?: number } = {},
): Promise<Response> {
  const headers = new Headers(options.headers);
  const token = getStoredToken();

  if (token && !headers.has("Authorization")) {
    headers.set("Authorization", `Bearer ${token}`);
  }

  if (
    options.body != null &&
    !(options.body instanceof FormData) &&
    !headers.has("Content-Type")
  ) {
    headers.set("Content-Type", "application/json");
  }

  const controller = new AbortController();
  const timeoutId = setTimeout(
    () => controller.abort(),
    config.timeoutMs ?? 10_000,
  );
  const abortFromCaller = () => controller.abort();
  options.signal?.addEventListener("abort", abortFromCaller);

  try {
    const response = await fetch(buildUrl(path), {
      ...options,
      headers,
      signal: controller.signal,
    });

    if (response.status === 401) {
      redirectToLogin();
    }

    return response;
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") {
      throw new Error(
        "Server ujian tidak merespons. Pastikan backend sedang berjalan.",
      );
    }
    throw new Error(
      "Tidak dapat terhubung ke server ujian. Periksa koneksi atau pastikan backend sedang berjalan.",
    );
  } finally {
    clearTimeout(timeoutId);
    options.signal?.removeEventListener("abort", abortFromCaller);
  }
}
