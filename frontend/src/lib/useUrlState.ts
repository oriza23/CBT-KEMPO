"use client";

import { useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";

/**
 * State yang bertahan saat halaman di-refresh karena disalin ke query string.
 * Nilai awal dibaca dari `?key=`; setiap perubahan ditulis balik lewat
 * `history.replaceState` (tanpa reload, scroll, atau entri riwayat baru).
 * Nilai yang sama dengan `fallback` tidak ditulis agar URL tetap pendek.
 *
 * Komponen pemakai harus berada di bawah `<Suspense>` (syarat `useSearchParams`).
 */
export function useUrlState(key: string, fallback = "") {
  const searchParams = useSearchParams();
  const [value, setValue] = useState(() => searchParams.get(key) ?? fallback);

  useEffect(() => {
    const url = new URL(window.location.href);
    const next = value === fallback ? null : value;
    if (url.searchParams.get(key) === next) return;

    if (next === null) {
      url.searchParams.delete(key);
    } else {
      url.searchParams.set(key, next);
    }
    window.history.replaceState(null, "", url);
  }, [fallback, key, value]);

  return [value, setValue] as const;
}
