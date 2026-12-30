"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";

import { apiFetch } from "@/src/lib/api";
import { scheduleEffectTask } from "@/src/lib/scheduleEffect";
import { applyDocumentBranding, DEFAULT_APP_SETTINGS } from "@/src/lib/settings";
import type { AppSettings } from "@/src/types/cbt";

type AppSettingsContextValue = {
  settings: AppSettings;
  loading: boolean;
  refresh: () => Promise<void>;
  applySettings: (next: AppSettings) => void;
};

const AppSettingsContext = createContext<AppSettingsContextValue | null>(null);

export function AppSettingsProvider({ children }: { children: ReactNode }) {
  const [settings, setSettings] = useState<AppSettings>(DEFAULT_APP_SETTINGS);
  const [loading, setLoading] = useState(true);

  const refresh = useCallback(async () => {
    try {
      const response = await apiFetch("/settings");
      const payload: unknown = await response.json().catch(() => null);
      if (response.ok && payload && typeof payload === "object") {
        setSettings({ ...DEFAULT_APP_SETTINGS, ...(payload as AppSettings) });
      }
    } catch {
      // Tetap gunakan nilai default jika server belum siap.
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    return scheduleEffectTask(() => {
      void refresh();
    });
  }, [refresh]);

  useEffect(() => {
    applyDocumentBranding(settings);
  }, [settings]);

  const value = useMemo(
    () => ({
      settings,
      loading,
      refresh,
      applySettings: setSettings,
    }),
    [loading, refresh, settings],
  );

  return (
    <AppSettingsContext.Provider value={value}>
      {children}
    </AppSettingsContext.Provider>
  );
}

export function useAppSettings(): AppSettingsContextValue {
  const context = useContext(AppSettingsContext);
  if (!context) {
    throw new Error("useAppSettings harus dipakai di dalam AppSettingsProvider");
  }
  return context;
}