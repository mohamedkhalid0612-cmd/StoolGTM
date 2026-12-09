"use client";

import { useCallback, useEffect, useState } from "react";
import { Shield, User } from "lucide-react";
import type { ListEntry, ListUploadResult } from "@/lib/contracts/company";
import { api } from "@/lib/ui/api";

export type ListKind = "suppression" | "clients";

/**
 * The words of the two lists. Lists choice 12 (texts that say more than the product does): the warning no longer mentions drafts,
 * "messaged" is gone, and the clients form says which companies a new domain is checked against. Choice 11: the clients list takes
 * domains only, so it has no Type, no Reason and no "email addresses" tile.
 */
export const LIST_COPY: Record<ListKind, { title: string; intro: string; icon: typeof Shield; hint: string; formNote: string; addedTo: string }> = {
  suppression: {
    title: "Do-not-contact list",
    intro: "Domains and email addresses you must never research or message. A domain also covers its subdomains.",
    icon: Shield,
    hint: "For example harborsupply.example or name@example.com",
    formNote: "Companies that match are marked Suppressed at once. Queued research for them is cancelled and running research is asked to stop.",
    addedTo: "the do-not-contact list",
  },
  clients: {
    title: "Existing clients",
    intro: "Domains of companies that already buy from you. They are imported for the record but never researched.",
    icon: User,
    hint: "For example harborsupply.example",
    formNote: "New domains are checked for companies added from now on (imports, Add one company by hand and Discover). Companies you already have keep their status.",
    addedTo: "the existing clients list",
  },
};

/** One list's entries and what the page does with them: load, remove (after the confirm window), and the last upload's result. Each list loads on its own. */
export function useList(kind: ListKind) {
  const [entries, setEntries] = useState<ListEntry[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<ListUploadResult | null>(null);
  const [pending, setPending] = useState<ListEntry | null>(null);
  const [removing, setRemoving] = useState(false);
  const [removeError, setRemoveError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      setEntries((await (kind === "suppression" ? api.listSuppression() : api.listClients())).entries);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Something went wrong.");
    }
  }, [kind]);

  useEffect(() => {
    // Fetch on mount; state is set after the await.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
  }, [load]);

  async function confirmRemove() {
    if (!pending) return;
    setRemoving(true);
    setRemoveError(null);
    try {
      await (kind === "suppression" ? api.removeSuppression(pending.id) : api.removeClient(pending.id));
      setEntries((l) => (l ?? []).filter((e) => e.id !== pending.id));
    } catch (e) {
      setRemoveError(e instanceof Error ? e.message : "We could not remove that entry.");
    } finally {
      setRemoving(false);
      setPending(null);
    }
  }

  return { kind, entries, error, result, setResult, pending, setPending, removing, removeError, load, confirmRemove };
}

export type ListState = ReturnType<typeof useList>;
