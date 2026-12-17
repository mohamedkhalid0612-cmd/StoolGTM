/**
 * CR-016 phase E1: what the LinkedIn companion needs to know about a DRAFT, as pure rules. It lives next to the other draft modules because it names the approved state, which only the
 * draft modules and the contracts may do (tests/security/drafts-m5.test.ts group C: nothing that runs without a person names APPROVED). Nothing here changes a draft: the companion
 * services read the draft, ask these functions, and the only state change a delivered message makes (APPROVED to EXPORTED) is made by the draft store, as Copy does.
 *
 * The text the companion sends is the "Copy for LinkedIn" text of the draft (`linkedinCopyText`: the message only, no subject, no footer). There is one builder; nothing here writes a second.
 * Nothing here ever puts the text into a log line, an audit row or an error.
 */
import { LINKEDIN_MESSAGE_MAX_CHARS } from "@/lib/contracts";
import { linkedinCopyText, type DraftRow } from "./draft-facts";
import { sha256Hex } from "./linkedin";

/** Why a draft cannot be queued for the companion (E1.6). */
export type QueueDraftProblem = "NOT_APPROVED" | "NOT_NEWEST" | "TEXT_EMPTY" | "TEXT_TOO_LONG";

/** Why a queued message is no longer sent (E1.4 step 4): the draft is not the approved version that was queued, or its text changed, or it grew too long. */
export type ClaimDraftProblem = "DRAFT_CHANGED" | "TEXT_TOO_LONG";

/** True while the draft is approved and has not left the product yet: the only state from which a message may be queued or sent. */
export const isApprovedDraft = (row: Pick<DraftRow, "state">): boolean => row.state === "APPROVED";

/** The text the companion would send for this draft, and its SHA-256. */
export function companionText(row: Pick<DraftRow, "segments">): { text: string; hash: string } {
  const text = linkedinCopyText(row);
  return { text, hash: sha256Hex(text) };
}

/** E1.6: the draft must be APPROVED at the newest version of its own chain (a first message or a follow-up), and its LinkedIn text must fit. First problem wins, in this order. */
export function queueDraftProblem(row: Pick<DraftRow, "state" | "version" | "segments">, newestVersion: number): QueueDraftProblem | null {
  if (!isApprovedDraft(row)) return "NOT_APPROVED";
  if (row.version < newestVersion) return "NOT_NEWEST";
  const { text } = companionText(row);
  if (text.trim().length === 0) return "TEXT_EMPTY";
  if (text.length > LINKEDIN_MESSAGE_MAX_CHARS) return "TEXT_TOO_LONG";
  return null;
}

/** E1.4 step 4: the draft must still be the approved version that was queued, with the same text hash, and the text must still fit. */
export function claimDraftProblem(row: Pick<DraftRow, "state" | "version" | "segments">, task: { draft_version: number | null; text_hash: string | null }): ClaimDraftProblem | null {
  if (!isApprovedDraft(row) || row.version !== task.draft_version) return "DRAFT_CHANGED";
  const { text, hash } = companionText(row);
  if (hash !== task.text_hash) return "DRAFT_CHANGED";
  if (text.length > LINKEDIN_MESSAGE_MAX_CHARS) return "TEXT_TOO_LONG";
  return null;
}
