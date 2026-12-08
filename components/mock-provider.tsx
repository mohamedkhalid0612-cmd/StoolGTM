"use client";

import { applyMockQuery, isMockMode, loadMockDb } from "@/lib/ui/mocks/state";

declare global {
  interface Window {
    __stoolgtmMockInstalled?: boolean;
  }
}

/**
 * Dev-only: when NEXT_PUBLIC_UI_MOCK=1, answer same-origin /api/* requests with the msw handlers (no service worker needed,
 * ERR-FE-002) so screens can be built, tested and screenshotted with sample data. In every normal build the flag is unset and
 * nothing here runs.
 *
 * Installed when this module loads in the browser, before anything renders: the sample session is restored from
 * sessionStorage at once (sign-in and sign-out write it), `fetch` is wrapped at once, and only /api requests wait until the
 * handlers and any `?mock-seed=` data are ready. Pages therefore render straight away, as in production, and Lighthouse
 * scores the page, not the sample-data loader (CR-012 AC71, owner 2026-12-08).
 */
function installMockApi(): void {
  if (window.__stoolgtmMockInstalled) return;
  window.__stoolgtmMockInstalled = true;
  loadMockDb();
  const realFetch = window.fetch.bind(window);
  const respond = (async () => {
    const [{ getResponse }, { createHandlers }] = await Promise.all([import("msw"), import("@/lib/ui/mocks/handlers")]);
    await applyMockQuery();
    const handlers = createHandlers();
    return (request: Request) => getResponse(handlers, request);
  })();
  window.fetch = async (input, init) => {
    const request = new Request(input, init);
    const url = new URL(request.url, window.location.href);
    if (url.origin === window.location.origin && url.pathname.startsWith("/api/")) {
      const response = await (await respond)(request);
      if (response) return response;
    }
    return realFetch(input, init);
  };
}

if (typeof window !== "undefined" && isMockMode()) installMockApi();

/** Kept as the place the mock API is installed from (imported by the root providers); it renders its children unchanged. */
export function MockProvider({ children }: { children: React.ReactNode }) {
  return <>{children}</>;
}
