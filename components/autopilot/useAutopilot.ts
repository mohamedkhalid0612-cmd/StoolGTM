"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { AutopilotHeldItem, AutopilotSettingsView, AutopilotStatus } from "@/lib/contracts/autopilot";
import { autopilotApi } from "@/lib/ui/api-autopilot";
import { appendHeld, HELD_PAGE_SIZE } from "@/lib/ui/autopilot";

const plainError = (e: unknown): string => (e instanceof Error && e.message ? e.message : "Something went wrong.");

export interface SettingsModel {
  /** Null until the first answer. */
  settings: AutopilotSettingsView | null;
  /** The plain sentence of a failed read, or null. */
  error: string | null;
  reload: () => Promise<void>;
  /** Replaces what is shown with what the server just answered (after a save or a control call). */
  replace: (next: AutopilotSettingsView) => void;
}

/** Reads Autopilot's settings (every role may read them): the switch, the numbers, the pause and the ceilings. */
export function useAutopilotSettings(): SettingsModel {
  const [settings, setSettings] = useState<AutopilotSettingsView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const latest = useRef(0);

  const reload = useCallback(async () => {
    const ticket = ++latest.current;
    try {
      const next = await autopilotApi.getSettings();
      if (ticket === latest.current) {
        setSettings(next);
        setError(null);
      }
    } catch (e) {
      if (ticket === latest.current) setError(plainError(e));
    }
  }, []);

  useEffect(() => {
    // Fetch on mount; state is set after the await.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void reload();
  }, [reload]);

  const replace = useCallback((next: AutopilotSettingsView) => {
    latest.current += 1; // an older read that is still on its way must not overwrite this
    setSettings(next);
    setError(null);
  }, []);

  return { settings, error, reload, replace };
}

export interface StatusModel {
  status: AutopilotStatus | null;
  error: string | null;
  reload: () => Promise<void>;
}

/** Reads Autopilot's status (every role): the state, today's numbers, the companies waiting for a contact and the number of held drafts. Numbers only. */
export function useAutopilotStatus(): StatusModel {
  const [status, setStatus] = useState<AutopilotStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  const latest = useRef(0);

  const reload = useCallback(async () => {
    const ticket = ++latest.current;
    try {
      const next = await autopilotApi.status();
      if (ticket === latest.current) {
        setStatus(next);
        setError(null);
      }
    } catch (e) {
      if (ticket === latest.current) setError(plainError(e));
    }
  }, []);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void reload();
  }, [reload]);

  return { status, error, reload };
}

export interface HeldModel {
  /** Null until the first page. */
  items: AutopilotHeldItem[] | null;
  total: number;
  hasMore: boolean;
  loadingMore: boolean;
  /** The plain sentence of a failed read (the first page or a later one), or null. */
  error: string | null;
  loadMore: () => Promise<void>;
  reload: () => Promise<void>;
}

/**
 * Reads the held drafts a page at a time (Reviewer or Admin only: pass `enabled` false for a Researcher and no request is made, because the server answers 403 to the list and the
 * answer names companies). `reload` starts again from the newest.
 */
export function useHeldList(enabled: boolean): HeldModel {
  const [items, setItems] = useState<AutopilotHeldItem[] | null>(null);
  const [total, setTotal] = useState(0);
  const [cursor, setCursor] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const latest = useRef(0);

  const reload = useCallback(async () => {
    const ticket = ++latest.current;
    try {
      const page = await autopilotApi.held({ limit: HELD_PAGE_SIZE });
      if (ticket === latest.current) {
        setItems(page.items);
        setTotal(page.total);
        setCursor(page.next_cursor);
        setError(null);
      }
    } catch (e) {
      if (ticket === latest.current) setError(plainError(e));
    }
  }, []);

  useEffect(() => {
    if (!enabled) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void reload();
  }, [enabled, reload]);

  const loadMore = useCallback(async () => {
    if (!cursor || loadingMore) return;
    const ticket = ++latest.current;
    setLoadingMore(true);
    try {
      const page = await autopilotApi.held({ limit: HELD_PAGE_SIZE, cursor });
      if (ticket === latest.current) {
        setItems((prev) => appendHeld(prev ?? [], page.items));
        setTotal(page.total);
        setCursor(page.next_cursor);
        setError(null);
      }
    } catch (e) {
      if (ticket === latest.current) setError(plainError(e));
    } finally {
      setLoadingMore(false);
    }
  }, [cursor, loadingMore]);

  return { items, total, hasMore: cursor !== null, loadingMore, error, loadMore, reload };
}
