/**
 * Pure helpers of the follow-up message screens (CR-015 phase D; decisions in project-docs/cr015-kickoff.md "Phase D design", contract in
 * lib/contracts/followup.ts). No React here, so every rule that decides what a screen shows is tested without a browser. Owner: WS-FE.
 *
 * A follow-up is ONE draft (sequence 2) that follows a first message a person already sent. The product writes it on request, a person reads, edits,
 * approves, copies and marks it as sent exactly like a first message, and nothing is ever sent by the product. What the server decides, the screen only
 * shows: `follow_up_draft.can_request` says whether the button is on, `follow_up_draft.reason` says why not, `DraftView.sequence` and `follow_up_to` say
 * which message a draft is and what it follows. This file turns those answers into words and into "which parts are drawn".
 */
import { DRAFT_RULE_TEXT, DRAFT_RULES_FOLLOW_UP, DRAFT_RULES_REPLY, type DraftHistoryItem, type DraftView } from "@/lib/contracts/draft";
import {
  FOLLOW_UP_ALREADY_SENT_MESSAGE,
  FOLLOW_UP_BLOCKED_MESSAGE,
  FOLLOW_UP_EXISTS_MESSAGE,
  FOLLOW_UP_OUTCOME_MESSAGE,
  FOLLOW_UP_ROLE_MESSAGE,
} from "@/lib/contracts/followup";
import { OUTREACH_CLEARING_OUTCOMES, type FollowUpOf, type OutreachMessageView, type OutreachOutcome } from "@/lib/contracts/outreach";
import { DraftState as DraftStateEnum, type DraftSequence, type DraftState } from "@/lib/contracts/status";
import { longDay } from "./date-range";
import { can } from "./permissions";

// ---------------------------------------------------------------------------------------------------------------------
// Words
// ---------------------------------------------------------------------------------------------------------------------

export const FOLLOW_UP_TAG = "Follow-up";
export const FOLLOW_UP_TAG_DESCRIPTION = "This message follows up on a first message that was already sent.";
/** CR-018 phase F4: a draft of sequence 3 answers a reply. The queue and the history tag it like a follow-up is tagged. */
export const REPLY_TAG = "Reply";
export const REPLY_TAG_DESCRIPTION = "This message answers a reply from a contact. Autopilot wrote it.";
/** The line on an answer's approval view. It links to the Replies page: the reply's own text is never shown on the draft view. */
export const REPLY_NOTE = "This answers a reply. Read it on the Replies page.";
export const REPLY_NOTE_LINK = "Open the Replies page";
export const WRITE_FOLLOW_UP_LABEL = "Write a follow-up";
export const WRITE_FOLLOW_UP_AGAIN_LABEL = "Write it again";
export const OPEN_FOLLOW_UP_DRAFT_LABEL = "Open follow-up draft";
export const FOLLOW_UP_DRAFT_LABEL = "Follow-up draft";
/** The refusal line when a person has no sentence from the server (an answer that did not carry one). */
export const FOLLOW_UP_UNAVAILABLE_TEXT = "A follow-up cannot be written for this message right now.";
/** Under the button: what it does and what it does not do. */
export const FOLLOW_UP_BUTTON_NOTE = "Writes one short follow-up draft from the facts your first message already cited. A person still reads and approves it. Nothing is sent.";

/** The state of a follow-up draft in plain words, for the line "Follow-up draft: waiting for approval". */
export const FOLLOW_UP_STATE_WORDS: Record<DraftState, string> = {
  GENERATING: "being written",
  VALIDATING: "being checked",
  REGENERATING: "being written again",
  DRAFT_READY: "waiting for approval",
  EDITED: "replaced by a newer version",
  APPROVED: "approved, not copied yet",
  REJECTED: "rejected",
  REVOKED: "approval revoked",
  VOIDED: "voided",
  NEEDS_RESOLUTION: "needs a person",
  EXPORTED: "copied or exported",
  // The product never moves a draft to this state (P1); it is named through the contract so no screen code quotes it as a value (AC29 source scan).
  [DraftStateEnum.enum.SENT]: "marked as sent",
};

export const followUpStateWords = (state: DraftState): string => FOLLOW_UP_STATE_WORDS[state];

// ---------------------------------------------------------------------------------------------------------------------
// Which message is this
// ---------------------------------------------------------------------------------------------------------------------

/** 1 for a first message, 2 for the follow-up, 3 for an answer to a reply (CR-018 F4). An answer written before phase D carries none: that is a first message. */
export const sequenceOf = (x: { sequence?: DraftSequence | undefined }): DraftSequence => (x.sequence === 2 || x.sequence === 3 ? x.sequence : 1);

export const isFollowUp = (x: { sequence?: DraftSequence | undefined }): boolean => x.sequence === 2;

/** True for an answer to a reply (sequence 3). */
export const isReply = (x: { sequence?: DraftSequence | undefined }): boolean => x.sequence === 3;

/**
 * The versions of the chain this draft belongs to: a first message sees only its own versions, a follow-up only its own (versions count per company AND
 * sequence). The company's list holds both chains.
 */
export function chainOf(versions: readonly DraftHistoryItem[] | null, sequence: DraftSequence): DraftHistoryItem[] | null {
  if (versions === null) return null;
  return versions.filter((v) => sequenceOf(v) === sequence).sort((a, b) => b.version - a.version);
}

/** The newest version number of one chain, or null when the list is not known or the chain is empty. */
export function newestVersionOf(versions: readonly DraftHistoryItem[] | null, sequence: DraftSequence): number | null {
  const chain = chainOf(versions, sequence);
  return chain && chain.length > 0 ? chain[0].version : null;
}

/** The header of the approval view: "Follow-up to Northwind Logistics" for a follow-up, the company name for a first message. */
export function draftTitle(view: Pick<DraftView, "sequence" | "company_name">): string {
  return isFollowUp(view) ? `Follow-up to ${view.company_name}` : isReply(view) ? `Answer to a reply from ${view.company_name}` : view.company_name;
}

/** "First message sent on 12 Dec 2026 by email" (or "by LinkedIn"): what a follow-up says about the message it follows. */
export function firstSentLine(of: Pick<FollowUpOf, "sent_on" | "channel">): string {
  return `First message sent on ${longDay(of.sent_on)} by ${of.channel === "email" ? "email" : "LinkedIn"}`;
}

/** Whether a reply, a meeting or a bounce is recorded for the first message: then the follow-up is not needed (the server turns approve, edit, copy and export off). */
export function followUpNotNeeded(of: Pick<FollowUpOf, "outcome"> | null | undefined): boolean {
  return !!of && of.outcome !== null && OUTREACH_CLEARING_OUTCOMES.includes(of.outcome);
}

/** The lines of the checks a follow-up passes before a person sees it: V1 to V7, the six of a first message and the follow-up rule last. */
export function followUpCheckLines(): { rule: string; text: string }[] {
  return DRAFT_RULES_FOLLOW_UP.map((rule) => ({ rule, text: DRAFT_RULE_TEXT[rule] }));
}

/** The lines of the checks an answer to a reply passes before it can be released: A1 to A10, in the words of the contract (V1 to V7 do not run on an answer). */
export function replyCheckLines(): { rule: string; text: string }[] {
  return DRAFT_RULES_REPLY.map((rule) => ({ rule, text: DRAFT_RULE_TEXT[rule] }));
}

// ---------------------------------------------------------------------------------------------------------------------
// Asking for a follow-up (the rules of lib/domain/followup.ts, kickoff D4, in the order the server checks them)
// ---------------------------------------------------------------------------------------------------------------------

/** The states of the newest follow-up version from which a new version may be written (Write again, the same rule as a first message). */
export const FOLLOW_UP_WRITABLE_STATES: readonly DraftState[] = ["DRAFT_READY", "REJECTED", "REVOKED", "VOIDED", "NEEDS_RESOLUTION"];
/** A follow-up in one of these states is being written, waits for a decision or is approved: a second request is refused with "already exists". Any other state that is not writable has left the product (the back end splits them the same way). */
export const FOLLOW_UP_BUSY_STATES: readonly DraftState[] = ["GENERATING", "VALIDATING", "REGENERATING", "EDITED", "APPROVED"];

const refusalForState = (state: DraftState): string => (FOLLOW_UP_BUSY_STATES.includes(state) ? FOLLOW_UP_EXISTS_MESSAGE : FOLLOW_UP_ALREADY_SENT_MESSAGE);

/** The states in which the Outreach page offers "Write it again": the draft cannot move on by itself. A draft that waits for approval is decided in the approval view. */
export const FOLLOW_UP_REWRITE_STATES: readonly DraftState[] = ["NEEDS_RESOLUTION", "REJECTED", "REVOKED", "VOIDED"];

export type FollowUpRequestCheck = { ok: true } | { ok: false; status: 403 | 409; message: string };

/**
 * Whether a follow-up (or a new version of it) may be asked for now: the role first (Researcher or Admin write drafts), then the outcome of the first
 * message, then the company, then the newest follow-up version. The server checks every rule again; the practice-mode server uses this one function.
 */
export function followUpRequestCheck(input: {
  roles: readonly string[] | null | undefined;
  outcome: OutreachOutcome | null;
  companyStatus: string;
  newestState: DraftState | null;
}): FollowUpRequestCheck {
  if (!can(input.roles, "research")) return { ok: false, status: 403, message: FOLLOW_UP_ROLE_MESSAGE };
  if (input.outcome !== null && OUTREACH_CLEARING_OUTCOMES.includes(input.outcome)) return { ok: false, status: 409, message: FOLLOW_UP_OUTCOME_MESSAGE };
  if (input.companyStatus === "ON_HOLD" || input.companyStatus === "SUPPRESSED" || input.companyStatus === "BLOCKED_EXISTING_CLIENT") {
    return { ok: false, status: 409, message: FOLLOW_UP_BLOCKED_MESSAGE };
  }
  if (input.newestState !== null && !FOLLOW_UP_WRITABLE_STATES.includes(input.newestState)) {
    return { ok: false, status: 409, message: refusalForState(input.newestState) };
  }
  return { ok: true };
}

// ---------------------------------------------------------------------------------------------------------------------
// What the Outreach page and the cards draw for one message
// ---------------------------------------------------------------------------------------------------------------------

export interface FollowUpBlockModel {
  /** A follow-up message (sequence 2): the small "Follow-up" tag and nothing else. */
  tag: boolean;
  /** The follow-up draft of a first message, when one was written. */
  draft: { id: string; href: string; version: number; state: DraftState; words: string } | null;
  /** The one button: "write" (no draft yet) or "again" (the draft needs a person, was rejected, revoked or voided). */
  action: "write" | "again" | null;
  /** A quiet sentence: why there is no button (a role, an outcome, a hold, a draft that already exists or was sent). */
  note: string | null;
}

/**
 * What to draw for one sent message, or null when there is nothing to say (an answer written before phase D, or a first message whose answer has no
 * `follow_up_draft`). Rules, from the contract `FollowUpDraftState`:
 *   a follow-up message          the tag, no button
 *   can_request and no draft     the button "Write a follow-up"
 *   a draft exists               its state in words and the link to the approval view; "Write it again" while it needs a person, was rejected, revoked
 *                                or voided and `can_request` is true
 *   not eligible                 the server's `reason` as a quiet sentence, no button
 */
export function followUpBlockModel(m: Pick<OutreachMessageView, "sequence" | "follow_up_draft">): FollowUpBlockModel | null {
  if (isFollowUp(m)) return { tag: true, draft: null, action: null, note: null };
  const f = m.follow_up_draft;
  if (!f) return null;
  const draft = f.draft ? { id: f.draft.id, href: `/approvals/${encodeURIComponent(f.draft.id)}`, version: f.draft.version, state: f.draft.state, words: followUpStateWords(f.draft.state) } : null;
  if (!draft) return f.can_request ? { tag: false, draft: null, action: "write", note: null } : { tag: false, draft: null, action: null, note: f.reason ?? FOLLOW_UP_UNAVAILABLE_TEXT };
  if (f.can_request && FOLLOW_UP_REWRITE_STATES.includes(draft.state)) return { tag: false, draft, action: "again", note: null };
  // The state line already says "waiting for approval" or "copied or exported": the two sentences that only repeat it are left out. A reply, a hold and the rest are kept.
  const repeats = f.reason === FOLLOW_UP_EXISTS_MESSAGE || f.reason === FOLLOW_UP_ALREADY_SENT_MESSAGE;
  return { tag: false, draft, action: null, note: f.can_request || repeats ? null : (f.reason ?? FOLLOW_UP_UNAVAILABLE_TEXT) };
}

/**
 * The message after a follow-up draft was written for it: the draft and what may be asked next, the same answer the list would give for this person (the
 * button was only drawn because the server said they may write, so their role has not changed). A refusal on a later call is still the server's: this only
 * keeps the screen true until the list is read again.
 */
export function applyWrittenFollowUp(m: OutreachMessageView, written: Pick<DraftView, "id" | "state" | "version">): OutreachMessageView {
  const writable = FOLLOW_UP_WRITABLE_STATES.includes(written.state);
  const reason = writable ? null : refusalForState(written.state);
  return { ...m, follow_up_draft: { draft: { id: written.id, state: written.state, version: written.version }, can_request: writable, reason } };
}
