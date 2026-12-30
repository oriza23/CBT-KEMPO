import type { Metadata } from "next";

import Providers from "@/src/components/Providers";
import "./globals.css";

export const metadata: Metadata = {
  title: "CBT SMK",
  description: "Computer Based Test SMK (Mirip TKA)",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="id">
      <body className="anbk-page-bg min-h-screen text-slate-800 antialiased">
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
