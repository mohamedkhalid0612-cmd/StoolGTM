"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { CancellationView } from "@/lib/contracts/governance";
import { governanceApi } from "@/lib/ui/api-governance";
import { GOVERNANCE_CHANGED_EVENT } from "@/lib/ui/governance";

export interface CancellationModel {
  /** Null until the first answer. */
  view: CancellationView | null;
  error: string | null;
  reload: () => Promise<void>;
  /** Shows what the server just answered after a cancel or an undo, and tells the banner in the app layout to read again. */
  replace: (next: CancellationView) => void;
}

/** Reads the cancellation state (every role may read it). */
export function useCancellation(): CancellationModel {
  const [view, setView] = useState<CancellationView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const latest = useRef(0);

  const reload = useCallback(async () => {
    const ticket = ++latest.current;
    try {
      const next = await governanceApi.cancellation();
      if (ticket === latest.current) {
        setView(next);
        setError(null);
      }
    } catch (e) {
      if (ticket === latest.current) setError(e instanceof Error && e.message ? e.message : "Something went wrong.");
    }
  }, []);

  useEffect(() => {
    // Fetch on mount; state is set after the await.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void reload();
  }, [reload]);

  const replace = useCallback((next: CancellationView) => {
    latest.current += 1; // an older read that is still on its way must not overwrite this
    setView(next);
    setError(null);
    if (typeof window !== "undefined") window.dispatchEvent(new Event(GOVERNANCE_CHANGED_EVENT));
  }, []);

  return { view, error, reload, replace };
}
