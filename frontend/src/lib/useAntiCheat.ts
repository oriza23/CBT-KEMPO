"use client";

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";

import { apiFetch } from "@/src/lib/api";
import type { ViolationState } from "@/src/types/cbt";

const BLUR_DEBOUNCE_MS = 1500;
const DUPLICATE_WINDOW_MS = 1500;
const LOCK_POLL_MS = 5000;

export const VIOLATION_REASONS = {
  hidden: "Pindah tab / keluar aplikasi",
  blur: "Keluar dari jendela ujian",
  fullscreen: "Keluar fullscreen",
} as const;

function subscribeFullscreen(callback: () => void): () => void {
  document.addEventListener("fullscreenchange", callback);
  return () => document.removeEventListener("fullscreenchange", callback);
}

/** Desktop/laptop (mouse) yang mendukung Fullscreen API. Ponsel/tablet tidak dipaksa fullscreen. */
function canUseFullscreen(): boolean {
  return (
    document.fullscreenEnabled === true &&
    window.matchMedia("(hover: hover) and (pointer: fine)").matches
  );
}

type Options = {
  sessionId: string | undefined;
  /** Hanya `true` untuk role siswa yang soalnya sudah tampil dan belum mengumpulkan. */
  enabled: boolean;
  /** `true` saat ujian sedang/sudah dikumpulkan. */
  isSuppressed: () => boolean;
  /** Kirim jawaban yang belum terkirim sebelum pelanggaran dicatat (server menolak setelah terkunci). */
  beforeReport: () => Promise<void>;
  onUnlocked: () => void;
  onSessionFinished: () => void;
};

/**
 * Hanya dipakai oleh halaman ujian siswa. Semua listener dipasang saat `active`
 * dan dilepas begitu sesi selesai atau halaman ditinggalkan.
 */
export function useAntiCheat(options: Options) {
  const { sessionId, enabled } = options;
  const [sessionEnded, setSessionEnded] = useState(false);
  const active = enabled && !sessionEnded;
  const [violationCount, setViolationCount] = useState(0);
  const [maxViolations, setMaxViolations] = useState(3);
  const [isLocked, setIsLocked] = useState(false);
  const [warningReason, setWarningReason] = useState<string | null>(null);
  const [hasEnteredFullscreen, setHasEnteredFullscreen] = useState(false);
  const [fullscreenFailed, setFullscreenFailed] = useState(false);
  const [isCheckingLock, setIsCheckingLock] = useState(false);

  const isFullscreen = useSyncExternalStore(
    subscribeFullscreen,
    () => document.fullscreenElement !== null,
    () => false,
  );
  const fullscreenSupported = useSyncExternalStore(
    () => () => {},
    canUseFullscreen,
    () => false,
  );

  const optionsRef = useRef(options);
  const lockedRef = useRef(isLocked);
  const enteredFullscreenRef = useRef(false);

  useEffect(() => {
    optionsRef.current = options;
    lockedRef.current = isLocked;
  });

  const endSession = useCallback(() => {
    setSessionEnded(true);
    setWarningReason(null);
    optionsRef.current.onSessionFinished();
  }, []);

  const applyState = useCallback((state: ViolationState) => {
    setViolationCount(state.violation_count);
    setMaxViolations(state.max_violations);
    setIsLocked(state.is_locked);
    lockedRef.current = state.is_locked;
  }, []);

  const refreshStatus = useCallback(async () => {
    if (!sessionId) return;
    try {
      const response = await apiFetch(`/student/exam/${sessionId}/status`);
      if (!response.ok) return;
      const state = (await response.json()) as ViolationState;
      const wasLocked = lockedRef.current;
      applyState(state);
      if (state.session_status !== "ongoing") {
        endSession();
      } else if (wasLocked && !state.is_locked) {
        setWarningReason(null);
        optionsRef.current.onUnlocked();
      }
    } catch {
      // Coba lagi pada polling berikutnya.
    }
  }, [applyState, endSession, sessionId]);

  const checkLockNow = useCallback(async () => {
    setIsCheckingLock(true);
    await refreshStatus();
    setIsCheckingLock(false);
  }, [refreshStatus]);

  useEffect(() => {
    if (!active || !isLocked) return;
    const timer = window.setInterval(() => void refreshStatus(), LOCK_POLL_MS);
    return () => window.clearInterval(timer);
  }, [active, isLocked, refreshStatus]);

  // Meninggalkan halaman ujian selalu keluar dari layar penuh.
  useEffect(() => {
    return () => {
      if (enteredFullscreenRef.current && document.fullscreenElement) {
        void document.exitFullscreen().catch(() => undefined);
      }
    };
  }, []);

  useEffect(() => {
    if (!active || !sessionId) return;

    let blurTimer: number | null = null;
    let lastReportAt = 0;
    let isAway = false;
    let isUnloading = false;
    let pendingReason: string | null = null;

    const inactive = () =>
      isUnloading || lockedRef.current || optionsRef.current.isSuppressed();

    async function send(reason: string) {
      try {
        await optionsRef.current.beforeReport();
        // keepalive: permintaan tetap terkirim walau tab sudah di latar belakang.
        const response = await apiFetch(`/student/exam/${sessionId}/violation`, {
          method: "POST",
          body: JSON.stringify({ reason }),
          keepalive: true,
        });
        if (!response.ok) return;
        const state = (await response.json()) as ViolationState;
        pendingReason = null;
        applyState(state);
        // Sesi sudah ditutup (mis. dihentikan proktor): bukan pelanggaran, matikan anti-cheat.
        if (state.session_status !== "ongoing") {
          endSession();
          return;
        }
        setWarningReason(reason);
      } catch {
        // Jaringan putus: kirim ulang saat siswa kembali ke halaman.
        pendingReason = reason;
      }
    }

    function report(reason: string) {
      if (inactive()) return;
      const now = Date.now();
      if (now - lastReportAt < DUPLICATE_WINDOW_MS) return;
      lastReportAt = now;
      void send(reason);
    }

    function clearBlurTimer() {
      if (blurTimer !== null) {
        window.clearTimeout(blurTimer);
        blurTimer = null;
      }
    }

    /** Satu kali "pergi" dihitung satu pelanggaran, sampai siswa kembali. */
    function reportAway(reason: string) {
      if (isAway) return;
      isAway = true;
      report(reason);
    }

    function handleReturn() {
      clearBlurTimer();
      isAway = false;
      if (pendingReason && !inactive()) void send(pendingReason);
    }

    function handleVisibility() {
      if (document.hidden) {
        clearBlurTimer();
        reportAway(VIOLATION_REASONS.hidden);
      } else {
        handleReturn();
      }
    }

    function handleBlur() {
      if (blurTimer !== null) return;
      blurTimer = window.setTimeout(() => {
        blurTimer = null;
        if (!document.hidden && document.hasFocus()) return;
        reportAway(VIOLATION_REASONS.blur);
      }, BLUR_DEBOUNCE_MS);
    }

    function handleFullscreenChange() {
      if (document.fullscreenElement) {
        enteredFullscreenRef.current = true;
        setHasEnteredFullscreen(true);
      } else if (enteredFullscreenRef.current) {
        report(VIOLATION_REASONS.fullscreen);
      }
    }

    // Refresh/tutup halaman memicu `visibilitychange` juga; jangan dihitung.
    const markUnloading = () => {
      isUnloading = true;
    };
    const markShown = () => {
      isUnloading = false;
    };

    document.addEventListener("visibilitychange", handleVisibility);
    document.addEventListener("fullscreenchange", handleFullscreenChange);
    window.addEventListener("blur", handleBlur);
    window.addEventListener("focus", handleReturn);
    window.addEventListener("pagehide", markUnloading);
    window.addEventListener("pageshow", markShown);

    return () => {
      clearBlurTimer();
      document.removeEventListener("visibilitychange", handleVisibility);
      document.removeEventListener("fullscreenchange", handleFullscreenChange);
      window.removeEventListener("blur", handleBlur);
      window.removeEventListener("focus", handleReturn);
      window.removeEventListener("pagehide", markUnloading);
      window.removeEventListener("pageshow", markShown);
    };
  }, [active, applyState, endSession, sessionId]);

  // Blokir salin, potong, tempel, klik kanan, seret, dan pintasan developer tools.
  useEffect(() => {
    if (!active) return;

    const block = (event: Event) => event.preventDefault();
    function handleKeyDown(event: KeyboardEvent) {
      const key = event.key.toLowerCase();
      const ctrl = event.ctrlKey || event.metaKey;
      const blocked =
        event.key === "F12" ||
        (ctrl && ["c", "x", "v", "u", "s", "p"].includes(key)) ||
        (ctrl && event.shiftKey && ["i", "j", "c"].includes(key)) ||
        (event.metaKey && event.altKey && ["i", "j", "c", "u"].includes(key));
      if (blocked) {
        event.preventDefault();
        event.stopPropagation();
      }
    }

    const events = ["copy", "cut", "paste", "contextmenu", "dragstart", "drop"];
    events.forEach((name) => document.addEventListener(name, block, true));
    document.addEventListener("keydown", handleKeyDown, true);
    return () => {
      events.forEach((name) => document.removeEventListener(name, block, true));
      document.removeEventListener("keydown", handleKeyDown, true);
    };
  }, [active]);

  const enterFullscreen = useCallback(async () => {
    try {
      await document.documentElement.requestFullscreen();
      enteredFullscreenRef.current = true;
      setHasEnteredFullscreen(true);
    } catch {
      // Browser menolak: jangan sampai siswa tidak bisa mengerjakan ujian.
      setFullscreenFailed(true);
    }
  }, []);

  const dismissWarning = useCallback(() => setWarningReason(null), []);

  return {
    active,
    violationCount,
    maxViolations,
    isLocked: active && isLocked,
    warningReason: active ? warningReason : null,
    dismissWarning,
    needsFullscreen:
      active && !isLocked && fullscreenSupported && !isFullscreen && !fullscreenFailed,
    hasEnteredFullscreen,
    enterFullscreen,
    applyState,
    refreshStatus,
    checkLockNow,
    isCheckingLock,
  };
}
