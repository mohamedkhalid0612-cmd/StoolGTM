"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { UsageView } from "@/lib/contracts/governance";
import { governanceApi } from "@/lib/ui/api-governance";

export interface UsageModel {
  /** Null until the first answer. */
  usage: UsageView | null;
  /** The plain sentence of a failed read, or null. */
  error: string | null;
  reload: () => Promise<void>;
}

/** Reads the usage numbers of the organization (every role may read them: numbers only). An older answer that arrives late never replaces a newer one. */
export function useUsage(): UsageModel {
  const [usage, setUsage] = useState<UsageView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const latest = useRef(0);

  const reload = useCallback(async () => {
    const ticket = ++latest.current;
    try {
      const next = await governanceApi.usage();
      if (ticket === latest.current) {
        setUsage(next);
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

  return { usage, error, reload };
}
