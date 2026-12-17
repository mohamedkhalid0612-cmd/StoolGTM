"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { AuditRowView } from "@/lib/contracts/governance";
import { governanceApi } from "@/lib/ui/api-governance";
import { AUDIT_PAGE_SIZE, rangeProblem } from "@/lib/ui/governance";

export interface AuditFilters {
  action: string;
  from: string;
  to: string;
}

export const NO_FILTERS: AuditFilters = { action: "", from: "", to: "" };

export interface AuditModel {
  rows: AuditRowView[];
  /** The cursor of the next (older) page, or null on the last page. */
  next: number | null;
  /** True until the first page of the current filters has arrived. */
  loading: boolean;
  /** True while "Show older entries" is being read. */
  loadingMore: boolean;
  error: string | null;
  /** A wrong range of dates: nothing is asked of the server then. */
  rangeError: string | null;
  reload: () => Promise<void>;
  more: () => Promise<void>;
}

/**
 * Reads the audit log, newest first, one page at a time (Admin only; the server answers 403 to the others, so the page does not call this for them). A change of filter starts again from the
 * newest entry; "more" appends the next older page. An answer for an old filter that arrives late is dropped.
 */
export function useAudit(filters: AuditFilters, enabled: boolean): AuditModel {
  const [rows, setRows] = useState<AuditRowView[]>([]);
  const [next, setNext] = useState<number | null>(null);
  const [loading, setLoading] = useState(enabled);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const latest = useRef(0);
  const rangeError = rangeProblem(filters.from, filters.to);

  const reload = useCallback(async () => {
    const ticket = ++latest.current;
    if (!enabled || rangeError) {
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      const page = await governanceApi.audit({ limit: AUDIT_PAGE_SIZE, action: filters.action || undefined, from: filters.from || undefined, to: filters.to || undefined });
      if (ticket !== latest.current) return;
      setRows(page.rows);
      setNext(page.next_cursor);
      setError(null);
    } catch (e) {
      if (ticket === latest.current) setError(e instanceof Error && e.message ? e.message : "Something went wrong.");
    } finally {
      if (ticket === latest.current) setLoading(false);
    }
  }, [enabled, rangeError, filters.action, filters.from, filters.to]);

  useEffect(() => {
    // Fetch on mount and on every change of filter; state is set after the await.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void reload();
  }, [reload]);

  const more = useCallback(async () => {
    if (next === null || loadingMore) return;
    const ticket = latest.current;
    setLoadingMore(true);
    try {
      const page = await governanceApi.audit({ limit: AUDIT_PAGE_SIZE, cursor: next, action: filters.action || undefined, from: filters.from || undefined, to: filters.to || undefined });
      if (ticket !== latest.current) return;
      setRows((r) => [...r, ...page.rows]);
      setNext(page.next_cursor);
      setError(null);
    } catch (e) {
      if (ticket === latest.current) setError(e instanceof Error && e.message ? e.message : "Something went wrong.");
    } finally {
      setLoadingMore(false);
    }
  }, [next, loadingMore, filters.action, filters.from, filters.to]);

  return { rows, next, loading, loadingMore, error, rangeError, reload, more };
}
