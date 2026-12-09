"use client";

import { Inter } from "next/font/google";
import "./globals.css";
import { LogoMark } from "@/components/shell/Wordmark";
import { ErrorBox } from "@/components/ui/ErrorBox";

// global-error replaces the root layout, so it brings its own document, styles and font (Next.js 16 error.md).
const inter = Inter({ subsets: ["latin"], variable: "--font-inter", display: "swap", axes: ["opsz"] });

/**
 * Whole-app error page, used only when even the top bar cannot be shown (shell board row 13, "If even the bar cannot be
 * shown"): logo mark and the error box with "StoolGTM could not be shown. Try again." Technical details are never shown.
 */
export default function GlobalError({ retry }: { error: unknown; retry: () => void }) {
  return (
    <html lang="en" className={inter.variable}>
      <body className="antialiased">
        <title>Something went wrong · StoolGTM</title>
        <main id="main" className="flex min-h-dvh flex-col items-center justify-center gap-3.5 bg-canvas px-4 py-12">
          <LogoMark />
          <ErrorBox titleAs="h1" message="StoolGTM could not be shown. Try again." onRetry={() => retry()} />
        </main>
      </body>
    </html>
  );
}
