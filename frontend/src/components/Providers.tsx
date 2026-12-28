"use client";

import type { ReactNode } from "react";

import { AppSettingsProvider } from "@/src/components/AppSettingsProvider";

export default function Providers({ children }: { children: ReactNode }) {
  return <AppSettingsProvider>{children}</AppSettingsProvider>;
}