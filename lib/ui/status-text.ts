/**
 * One plain sentence for every status a person sees (NFR-UX-2). The company and draft statuses already have theirs in `STATUS_INFO` (components/ui/StatusBadge.tsx); this file holds the
 * ones that were missing: an import's status and the gate results of a confirmed shortlist, and it is the one place the test reads to prove nothing is left without a sentence.
 *
 * Privacy rule: fixed words only. Milestone 6 (governance and hardening), NFR-UX-2.
 */
import type { ImportStatusKind } from "./import-view";

/** What an import's status chip says when it is pointed at, focused or read aloud. */
export const IMPORT_STATUS_SENTENCE: Record<ImportStatusKind, string> = {
  completed: "Every row of this file was checked and the companies were added.",
  failed: "The import stopped before it finished. Some companies may already be added.",
  unfinished: "This import has not finished, so its rows are not counted yet.",
};

/** The chip on a candidate that was removed from the shortlist before it was confirmed. */
export const REMOVED_CANDIDATE_SENTENCE = "You removed this company from the shortlist, so it was not added.";

/** True when a text is a real sentence: not empty and ends with a full stop. */
export const isSentence = (text: string | undefined | null): boolean => typeof text === "string" && text.trim().length > 8 && /[.!?]$/.test(text.trim());
