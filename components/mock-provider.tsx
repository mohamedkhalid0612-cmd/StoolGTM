"use client";

import { useEffect, useState } from "react";
import { isMockMode } from "@/lib/ui/mocks/state";

declare global {
  interface Window {
    __stoolgtmMockInstalled?: boolean;
  }
}

/**
 * Dev-only: when NEXT_PUBLIC_UI_MOCK=1, answer same-origin /api/* requests with the msw handlers (no service
 * worker needed) so screens can be built and screenshotted before WS-BE merges. In every normal build the flag
 * is unset and children render at once.
 */
export function MockProvider({ children }: { children: React.ReactNode }) {
  const mock = isMockMode();
  const [ready, setReady] = useState(!mock);

  useEffect(() => {
    if (!mock) return;
    let cancelled = false;
    (async () => {
      if (!window.__stoolgtmMockInstalled) {
        const [{ getResponse }, { createHandlers }, { loadMockDb, applyMockQuery }] = await Promise.all([
          import("msw"),
          import("@/lib/ui/mocks/handlers"),
          import("@/lib/ui/mocks/state"),
        ]);
        loadMockDb();
        await applyMockQuery();
        const handlers = createHandlers();
        const realFetch = window.fetch.bind(window);
        window.fetch = async (input, init) => {
          const request = new Request(input, init);
          const url = new URL(request.url, window.location.href);
          if (url.origin === window.location.origin && url.pathname.startsWith("/api/")) {
            const response = await getResponse(handlers, request);
            if (response) return response;
          }
          return realFetch(input, init);
        };
        window.__stoolgtmMockInstalled = true;
      }
      if (!cancelled) setReady(true);
    })();
    return () => {
      cancelled = true;
    };
  }, [mock]);

  return ready ? <>{children}</> : <p className="p-6 text-sm text-muted-aa">Starting sample data…</p>;
}
