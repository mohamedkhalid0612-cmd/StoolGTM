"use client";

import { LogoMark } from "@/components/shell/Wordmark";
import { ErrorBox } from "@/components/ui/ErrorBox";

/**
 * A page outside the app frame (sign-in, landing, onboarding, the session check) that fails while rendering: the logo mark
 * and the error box on the canvas (shell board row 13, choice A words). Pages inside the app use
 * app/(ui)/(protected)/(app)/error.tsx, which keeps the top bar.
 */
export default function RootError({ retry }: { error: unknown; retry: () => void }) {
  return (
    <main id="main" className="flex min-h-dvh flex-col items-center justify-center gap-3.5 bg-canvas px-4 py-12">
      <LogoMark />
      <ErrorBox titleAs="h1" onRetry={() => retry()} />
    </main>
  );
}
