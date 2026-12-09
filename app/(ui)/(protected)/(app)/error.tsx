"use client";

import { ErrorBox } from "@/components/ui/ErrorBox";

/**
 * A page inside the app that fails while rendering (shell board row 13, page-choices App frame row 10, choice A): the top
 * bar stays, and the page area shows the centred error box with "Try again". `retry` re-fetches and re-renders the page
 * (Next.js 16.3+). Technical details are never shown.
 */
export default function AppError({ retry }: { error: unknown; retry: () => void }) {
  return (
    <div className="flex min-h-[350px] items-center justify-center">
      <ErrorBox onRetry={() => retry()} />
    </div>
  );
}
