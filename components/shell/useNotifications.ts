"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { NotificationItem } from "@/lib/contracts/notifications";
import { ApiClientError } from "@/lib/ui/api";
import { shellApi } from "@/lib/ui/api-cr012-shell";
import { browserPollerEnv, startPolling, withAllRead, withItemRead, type NotificationState } from "@/lib/ui/shell-notifications";

export type NotificationsLoad = "loading" | "ready" | "error";

export interface NotificationsModel {
  /** `loading` until the first answer; `error` when the first answer failed (a later failed check keeps the list it has). */
  status: NotificationsLoad;
  items: NotificationItem[];
  /** Unread events of the signed-in person in the whole window (the number on the bell). */
  unread: number;
  /** The server's clock when the list was made: relative times ("1 h ago") are counted from it. */
  asOf: string | null;
  windowDays: number;
  /** Set when marking as read failed; cleared by the next successful action or check. */
  actionError: string | null;
  /** Checks now (the panel opens). */
  refresh: () => Promise<void>;
  /** Try again after a failed first load: shows the loading state, then the answer. */
  retry: () => Promise<void>;
  /** Marks one event read: the row changes at once and the server answer sets the number. */
  markRead: (key: string) => void;
  /** Marks everything the person has seen read ("Mark all as read"). */
  markAllRead: () => Promise<void>;
}

const EMPTY: NotificationState = { items: [], unread: 0 };

/**
 * The bell's data: the list and unread number from `GET /api/notifications`, checked on mount, every 60 seconds while the
 * tab is visible and when the tab or window gets focus (never while the tab is hidden). Marking as read updates the screen at
 * once and the server answer replaces the number; if the call fails the earlier state comes back.
 */
export function useNotifications(): NotificationsModel {
  const [status, setStatus] = useState<NotificationsLoad>("loading");
  const [data, setData] = useState<NotificationState>(EMPTY);
  const [asOf, setAsOf] = useState<string | null>(null);
  const [windowDays, setWindowDays] = useState(30);
  const [actionError, setActionError] = useState<string | null>(null);

  // A check that was started before the person marked something read must not bring the old state back.
  const generation = useRef(0);
  const latest = useRef({ data, asOf });
  useEffect(() => {
    latest.current = { data, asOf };
  });

  const refresh = useCallback(async (opts?: { showLoading?: boolean }) => {
    if (opts?.showLoading) setStatus((s) => (s === "ready" ? s : "loading"));
    const mine = (generation.current += 1);
    try {
      const list = await shellApi.listNotifications();
      if (mine !== generation.current) return;
      setData({ items: list.notifications, unread: list.unread_count });
      setAsOf(list.as_of);
      setWindowDays(list.window_days);
      setStatus("ready");
      setActionError(null);
    } catch {
      if (mine !== generation.current) return;
      // A failed check keeps the list the person already has; only a first load shows the error.
      setStatus((s) => (s === "ready" ? s : "error"));
    }
  }, []);

  useEffect(() => {
    // Loading on mount is the purpose of this effect; state is set after the await.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void refresh();
    return startPolling(() => void refresh(), browserPollerEnv());
  }, [refresh]);

  const markRead = useCallback(
    (key: string) => {
      const before = latest.current.data;
      const after = withItemRead(before, key);
      if (after === before) return; // already read: nothing to send
      generation.current += 1;
      setData(after);
      shellApi
        .markNotificationsRead([key])
        .then((r) => {
          setData((d) => ({ ...d, unread: r.unread_count }));
          setActionError(null);
        })
        .catch(() => void refresh()); // the server decides: the row and number come back as they really are
    },
    [refresh],
  );

  const markAllRead = useCallback(async () => {
    const before = latest.current.data;
    const upTo = latest.current.asOf ?? undefined;
    generation.current += 1;
    setData(withAllRead(before));
    setActionError(null);
    try {
      const r = await shellApi.markAllNotificationsRead(upTo);
      setData((d) => ({ ...d, unread: r.unread_count }));
    } catch (e) {
      setData(before);
      setActionError(e instanceof ApiClientError ? e.message : "Something went wrong. Please try again.");
    }
  }, []);

  const retry = useCallback(() => refresh({ showLoading: true }), [refresh]);

  return { status, items: data.items, unread: data.unread, asOf, windowDays, actionError, refresh, retry, markRead, markAllRead };
}
