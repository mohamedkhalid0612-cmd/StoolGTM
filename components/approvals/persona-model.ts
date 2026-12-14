/**
 * What the persona-score screens say and decide, as plain functions (CR-014, project-docs/cr014-persona-scoring.md). No React here, so it is tested on its own.
 *
 * ADVISORY: nothing in this file knows about Approve, Edit, Reject, Copy or Export, and nothing may. The score is advice for the person who decides; it is
 * never a reason to switch a decision button off, hide it, move it or reword it (acceptance case 6, "scoring never changes a draft state and never blocks Approve").
 * Every number shown comes from the server (computed by code in lib/contracts/persona-score.ts); this file only turns them into words.
 */
import { ApiClientError } from "@/lib/ui/api";
import { newestStateWriteReason, writeRoleReason } from "@/lib/ui/approvals";
import { canScorePersonas, PERSONA_CRITERIA, PERSONA_SCORE_MAX_PER_VERSION, type PersonaCriterion, type PersonaScoreView } from "@/lib/contracts/persona-score";
import type { DraftPersonaSummary, DraftReaderFeedback } from "@/lib/contracts/draft";
import { readerFeedbackOf } from "@/lib/domain/reader-feedback";
import type { DraftState, PersonaBand } from "@/lib/contracts/status";

// ---------------------------------------------------------------------------------------------------------------------
// Words
// ---------------------------------------------------------------------------------------------------------------------

export const PERSONA_PANEL_TITLE = "How likely readers may react";
export const PERSONA_PANEL_INTRO = "Five likely readers at this company rate the message. It is advice only: Approve, Edit and Reject work the same whatever the result.";

export const BAND_WORD: Record<PersonaBand, string> = { HIGH: "High", MEDIUM: "Medium", LOW: "Low" };
/** "High confidence": the band is always words, never colour alone. */
export const bandWords = (band: PersonaBand): string => `${BAND_WORD[band]} confidence`;

export const CRITERION_NAME: Record<PersonaCriterion, string> = { RELEVANCE: "Relevance", CLARITY: "Clarity", TRUST: "Trust", ACTION: "Action" };
export const ROLE_FROM_WORDS = { AI: "AI guess", ICP: "From your ICP" } as const;

/** "78 out of 100". */
export const outOf100 = (n: number): string => `${n} out of 100`;
/** "4 of 5". */
export const ratingWords = (rating: number): string => `${rating} of 5`;

export const NOT_SCORED_TITLE = "Not scored yet";
export const PENDING_TITLE = "Scoring in progress";
export const PENDING_HELP = "The five readers are rating the message. This page updates by itself.";
export const FAILED_TITLE = "The scoring did not finish. Your message is not affected.";
export const FAILED_NO_REASON = "No reason was recorded.";
export const LOAD_FAILED_TITLE = "We could not load the reader scores";
export const LOAD_FAILED_TEXT = "Your message and your decision are not affected.";
export const NOTICE_TITLE = "The scoring did not start";

// ---------------------------------------------------------------------------------------------------------------------
// What is shown
// ---------------------------------------------------------------------------------------------------------------------

/** What this screen knows about the scoring of one draft version. The controller (persona-controller.ts) owns it. */
export interface PersonaState {
  /** The latest answer of GET persona-scores (or of a finished task). null until the first read. */
  view: PersonaScoreView | null;
  /** The first read is running. */
  loading: boolean;
  /** The first read failed and there is nothing to show yet. */
  loadError: string | null;
  /** A scoring that is waiting for the AI or the server. `taskId` only exists in development (the file queue). */
  pending: { taskId: string | null; message: string | null; lastError: string | null } | null;
  /** The person's click was sent and no answer has come back yet. */
  starting: boolean;
  /** A plain sentence about the last click or check that did not work. */
  notice: string | null;
}

export const INITIAL_PERSONA_STATE: PersonaState = { view: null, loading: true, loadError: null, pending: null, starting: false, notice: null };

export type PersonaPhase = "loading" | "load_error" | "not_scored" | "pending" | "ready" | "failed";

export function phaseOf(s: PersonaState): PersonaPhase {
  if (!s.view) return s.loadError ? "load_error" : "loading";
  if (s.starting || s.pending || s.view.state === "PENDING") return "pending";
  if (s.view.state === "FAILED") return "failed";
  if (s.view.state === "READY") return "ready";
  return "not_scored";
}

/** The panel is for a draft that can be scored, or one that already has a score or a scoring in progress (an exported draft keeps its score on screen). */
export function personaPanelApplies(state: DraftState, persona: DraftPersonaSummary | null | undefined): boolean {
  return canScorePersonas(state) || (!!persona && persona.state !== "NOT_SCORED");
}

export const scoringsLeft = (v: Pick<PersonaScoreView, "scorings_used" | "scorings_max">): number => Math.max(0, v.scorings_max - v.scorings_used);
/** "2 of 3 scorings left". */
export const scoringsLeftWords = (v: Pick<PersonaScoreView, "scorings_used" | "scorings_max">): string => `${scoringsLeft(v)} of ${v.scorings_max} scorings left`;

export interface ScoreGate {
  allowed: boolean;
  /** The plain reason the button is off; null when it is on. */
  reason: string | null;
}

/**
 * May this person ask for a scoring now? The server's `can_score` decides (and checks again on every call); this adds only what the page itself knows:
 * a scoring that is running, and a draft that has moved on to a state that is not scored (an exported draft).
 */
export function scoreGate(s: PersonaState, draftState: DraftState): ScoreGate {
  const v = s.view;
  if (!v) return { allowed: false, reason: null };
  if (s.starting || s.pending || v.state === "PENDING") return { allowed: false, reason: "A scoring is in progress. You can score again when it finishes." };
  if (v.scorings_used >= v.scorings_max) return { allowed: false, reason: `All ${v.scorings_max} scorings for this version are used. Edit the message to make a new version, which can be scored again.` };
  if (!canScorePersonas(draftState)) return { allowed: false, reason: "This message can't be scored in its current state." };
  if (!v.can_score) return { allowed: false, reason: "This message can't be scored right now." };
  return { allowed: true, reason: null };
}

/** The ratings of one reader in the order of the fixed rubric, whatever order the server sent them in. */
export function ratingsInOrder<T extends { criterion: PersonaCriterion; rating: number }>(ratings: readonly T[]): T[] {
  return PERSONA_CRITERIA.flatMap((c) => ratings.filter((r) => r.criterion === c));
}

// ---------------------------------------------------------------------------------------------------------------------
// Write again when the result is below High (owner decision P-44, 2026-12-14)
// ---------------------------------------------------------------------------------------------------------------------
//
// Still advice: the box offers a new version, it never switches Approve, Edit or Reject off. The weak areas are computed by code from the ratings
// (lib/domain/reader-feedback.ts), the same function the server uses to brief the writer, so the page says exactly what the AI will be told.

export const REWRITE_TITLE = "Below High confidence";
export const REWRITE_BUTTON = "Write again";
export const REWRITE_NOT_NEWEST = "A newer version of this draft exists. Open the newest version to write it again.";

/** What the readers rated lowest, or null when the box is not shown: no finished scoring, a High result, or a new scoring running (wait for it). */
export function rewriteFeedbackOf(state: PersonaState, version: number): DraftReaderFeedback | null {
  if (phaseOf(state) === "pending") return null;
  return readerFeedbackOf(state.view?.result ?? null, version);
}

/** "Action (2.4 of 5)", "Action (2.4 of 5) and Clarity (3 of 5)", "Action (2.4 of 5), Clarity (3 of 5) and Trust (3.4 of 5)". */
export function weakAreaWords(f: DraftReaderFeedback): string {
  const parts = f.weak.map((w) => `${CRITERION_NAME[w.criterion]} (${w.average} of 5)`);
  return parts.length <= 1 ? (parts[0] ?? "") : `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}`;
}

/** The sentence beside the button. */
export function rewriteText(f: DraftReaderFeedback): string {
  return `The readers rated ${weakAreaWords(f)} lowest. Write a new version and the AI is told to improve ${f.weak.length === 1 ? "that" : "those"} first. This version stays in the list as history.`;
}

/**
 * May this person write a new version from here? The server decides every time (roles, the company's status and the newest version); this only saves a
 * wasted click and says why the button is off. The company's own status is not on this page, so a hold or a block comes back from the server as a plain 409.
 */
export function rewriteGate(input: { roles: readonly string[]; draftState: DraftState; isNewest: boolean }): ScoreGate {
  if (!input.isNewest) return { allowed: false, reason: REWRITE_NOT_NEWEST };
  const role = writeRoleReason(input.roles);
  if (role) return { allowed: false, reason: role };
  const state = newestStateWriteReason(input.draftState);
  if (state) return { allowed: false, reason: state };
  return { allowed: true, reason: null };
}

// ---------------------------------------------------------------------------------------------------------------------
// Plain messages for a click that did not work (409, 429 and the rest)
// ---------------------------------------------------------------------------------------------------------------------

export const SCORE_CONFLICT_TEXT = "This message can't be scored right now. A scoring may already be running, or the message may have changed. The page now shows what is there.";
export const scoreLimitText = (max: number = PERSONA_SCORE_MAX_PER_VERSION): string => `All ${max} scorings for this version are used. Edit the message to make a new version, which can be scored again.`;

export function plainScoreError(e: unknown): string {
  if (e instanceof ApiClientError) {
    if (e.status === 409) return SCORE_CONFLICT_TEXT;
    if (e.status === 429) return scoreLimitText();
    return e.message;
  }
  return "Something went wrong. Please try again.";
}

export function plainLoadError(e: unknown): string {
  return e instanceof ApiClientError || e instanceof Error ? e.message : "Something went wrong. Please try again.";
}

// ---------------------------------------------------------------------------------------------------------------------
// The queue chip
// ---------------------------------------------------------------------------------------------------------------------

export type ChipTone = "success" | "info" | "neutral" | "warning";
export type ChipIcon = "high" | "medium" | "low" | "pending" | "none";

/**
 * The small chip on a queue row. `undefined` (an answer from before CR-014) shows nothing; `null` (never scored) and a failed scoring both read "Not scored yet"
 * (design P6: a failure leaves the draft unaffected and shows "not scored yet"). The words carry the meaning; the icon and tone only repeat it.
 */
export function queueChipOf(p: DraftPersonaSummary | null | undefined): { text: string; tone: ChipTone; icon: ChipIcon } | null {
  if (p === undefined) return null;
  if (p === null) return { text: NOT_SCORED_TITLE, tone: "neutral", icon: "none" };
  if (p.state === "PENDING") return { text: PENDING_TITLE, tone: "info", icon: "pending" };
  if (p.state === "READY" && p.band !== null && p.overall !== null) {
    const tone: ChipTone = p.band === "HIGH" ? "success" : p.band === "MEDIUM" ? "info" : "warning";
    return { text: `Confidence: ${BAND_WORD[p.band]}, ${outOf100(p.overall)}`, tone, icon: p.band === "HIGH" ? "high" : p.band === "MEDIUM" ? "medium" : "low" };
  }
  return { text: NOT_SCORED_TITLE, tone: "neutral", icon: "none" };
}
