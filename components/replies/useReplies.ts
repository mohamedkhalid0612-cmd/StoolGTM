"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { ReplyView } from "@/lib/contracts/replies";
import { repliesApi } from "@/lib/ui/api-replies";
import { appendReplies, REPLIES_PAGE_SIZE, replaceReply, type ReplyFilter } from "@/lib/ui/replies";

/**
 * Reads the replies a page at a time for the Replies screen (CR-018 phases F3 and F4). Reviewer or Admin only: the screen passes `enabled` false for a Researcher and no request is made,
 * because the server answers 403 to the list and the answer carries people's names and words. A reply's text and the contact's name live in this state and in the markup of the screen only:
 * nothing here writes them to the console, to storage or to the address bar.
 */
const plainError = (e: unknown): string => (e instanceof Error && e.message ? e.message : "Something went wrong.");

export interface RepliesModel {
  /** Null until the first page. */
  items: ReplyView[] | null;
  total: number;
  hasMore: boolean;
  loadingMore: boolean;
  /** The plain sentence of a failed read (the first page or a later one), or null. */
  error: string | null;
  loadMore: () => Promise<void>;
  reload: () => Promise<void>;
  /** Puts the server's answer for one reply (after "I dealt with this") into the list. Nothing is changed before the server has answered. */
  replace: (changed: ReplyView) => void;
}

/** The screen mounts one of these per switch (`key={filter}`), so a change of switch starts from a clean state and an answer for the other switch can never land here. */
export function useReplies(filter: ReplyFilter, enabled: boolean): RepliesModel {
  const [items, setItems] = useState<ReplyView[] | null>(null);
  const [total, setTotal] = useState(0);
  const [cursor, setCursor] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const latest = useRef(0);

  const reload = useCallback(async () => {
    const ticket = ++latest.current;
    try {
      const page = await repliesApi.list({ filter, limit: REPLIES_PAGE_SIZE });
      if (ticket === latest.current) {
        setItems(page.items);
        setTotal(page.total);
        setCursor(page.next_cursor);
        setError(null);
      }
    } catch (e) {
      if (ticket === latest.current) setError(plainError(e));
    }
  }, [filter]);

  useEffect(() => {
    if (!enabled) return;
    // Fetch on mount; state is set after the await.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void reload();
  }, [enabled, reload]);

  const loadMore = useCallback(async () => {
    if (!cursor || loadingMore) return;
    const ticket = ++latest.current;
    setLoadingMore(true);
    try {
      const page = await repliesApi.list({ filter, limit: REPLIES_PAGE_SIZE, cursor });
      if (ticket === latest.current) {
        setItems((prev) => appendReplies(prev ?? [], page.items));
        setTotal(page.total);
        setCursor(page.next_cursor);
        setError(null);
      }
    } catch (e) {
      if (ticket === latest.current) setError(plainError(e));
    } finally {
      setLoadingMore(false);
    }
  }, [cursor, filter, loadingMore]);

  const replace = useCallback((changed: ReplyView) => {
    setItems((prev) => (prev ? replaceReply(prev, changed) : prev));
  }, []);

  return { items, total, hasMore: cursor !== null, loadingMore, error, loadMore, reload, replace };
}
