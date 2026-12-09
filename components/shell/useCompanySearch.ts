"use client";

import { useEffect, useState } from "react";
import type { CompanySummary } from "@/lib/contracts/company";
import { shellApi } from "@/lib/ui/api-cr012-shell";
import { normalizeQuery, SEARCH_DEBOUNCE_MS, searchPhase, type SearchPhase } from "@/lib/ui/shell-search";

export type CompanySearchState =
  | { phase: Exclude<SearchPhase, "ready"> }
  | { phase: "searching" }
  | { phase: "done"; companies: CompanySummary[] }
  | { phase: "error" };

/**
 * Looks the typed text up in the company list: nothing is sent before 2 letters, and the request waits for a 250 ms pause
 * in typing. Only the answer for the text that is on screen counts (an older, slower answer is dropped). `retry` asks again.
 */
export function useCompanySearch(raw: string): { state: CompanySearchState; retry: () => void } {
  const phase = searchPhase(raw);
  const q = normalizeQuery(raw);
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<{ q: string; attempt: number; companies: CompanySummary[] | null } | null>(null);

  useEffect(() => {
    if (phase !== "ready") return;
    let cancelled = false;
    const timer = window.setTimeout(() => {
      shellApi.searchCompanies(q).then(
        (companies) => {
          if (!cancelled) setResult({ q, attempt, companies });
        },
        () => {
          if (!cancelled) setResult({ q, attempt, companies: null });
        },
      );
    }, SEARCH_DEBOUNCE_MS);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [phase, q, attempt]);

  let state: CompanySearchState;
  if (phase !== "ready") state = { phase };
  else if (!result || result.q !== q || result.attempt !== attempt) state = { phase: "searching" };
  else state = result.companies ? { phase: "done", companies: result.companies } : { phase: "error" };

  return { state, retry: () => setAttempt((n) => n + 1) };
}
