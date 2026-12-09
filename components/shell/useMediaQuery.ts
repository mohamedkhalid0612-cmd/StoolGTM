"use client";

import { useSyncExternalStore } from "react";

/** The bar's tablet breakpoint (Tailwind `md`): below it the screen is a phone. */
export const WIDE_QUERY = "(min-width: 768px)";

function subscribe(cb: () => void): () => void {
  const m = window.matchMedia(WIDE_QUERY);
  m.addEventListener("change", cb);
  return () => m.removeEventListener("change", cb);
}

/** True from 768 px (a popover under the bell, a box for search); false on a phone (a full-width panel, the whole screen). */
export function useIsWide(): boolean {
  return useSyncExternalStore(
    subscribe,
    () => window.matchMedia(WIDE_QUERY).matches,
    () => true,
  );
}
