"use client";

import { useEffect, useState } from "react";
import { isMockMode } from "@/lib/ui/mocks/state";

/**
 * Dev-only: when NEXT_PUBLIC_UI_MOCK=1, start the msw service worker before rendering so screens can be built
 * and screenshotted before WS-BE merges. In every normal build the flag is unset and children render at once.
 */
export function MockProvider({ children }: { children: React.ReactNode }) {
  const mock = isMockMode();
  const [ready, setReady] = useState(!mock);

  useEffect(() => {
    if (!mock) return;
    let cancelled = false;
    (async () => {
      const [{ setupWorker }, { createHandlers }, { loadMockDb }] = await Promise.all([
        import("msw/browser"),
        import("@/lib/ui/mocks/handlers"),
        import("@/lib/ui/mocks/state"),
      ]);
      loadMockDb();
      await setupWorker(...createHandlers()).start({ onUnhandledRequest: "bypass", quiet: true });
      if (!cancelled) setReady(true);
    })();
    return () => {
      cancelled = true;
    };
  }, [mock]);

  return ready ? <>{children}</> : <p className="p-6 text-sm text-muted-aa">Starting sample data…</p>;
}
