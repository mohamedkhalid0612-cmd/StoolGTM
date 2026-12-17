/**
 * Draft states and who may do what (PRD v2.2 §6.3 draft states, FR-APR-1, FR-APR-2, FR-APR-7; m5-kickoff.md decisions 8, 10, 12, 13).
 * PURE: no database, no framework. The transition table itself is `DRAFT_TRANSITIONS` in lib/contracts/draft.ts; this file only reads it.
 * `SENT` is never a target here: nothing in M5 sends (F1 stays off).
 */
import { canDraftTransition, type DraftPermissions, type DraftState, type Role } from "@/lib/contracts";
import { hasAnyRole } from "./roles";

/** Roles that may write a draft (decision 10, PRD §5.2): Researcher, and Admin because Admin counts as every role. A person who holds only Reviewer may not. */
export const DRAFT_WRITER_ROLES: readonly Role[] = ["researcher"];
/** Roles that may approve, reject, revoke, edit, copy and export. Admin counts as every role. */
export const DRAFT_REVIEWER_ROLES: readonly Role[] = ["reviewer"];

/**
 * A new version may be written only when the newest version is in one of these states (decision 8). A draft that is being generated, validated,
 * edited, approved or exported is never written over. VOIDED is included (the company was suppressed and is back): see the M5 report.
 */
export const WRITE_AGAIN_STATES: readonly DraftState[] = ["DRAFT_READY", "REVOKED", "REJECTED", "NEEDS_RESOLUTION", "VOIDED"];

export function canWriteAgain(newest: DraftState | null): boolean {
  return newest === null || WRITE_AGAIN_STATES.includes(newest);
}

export const WRITE_AGAIN_REFUSAL: Record<string, string> = {
  GENERATING: "A draft for this company is already being written.",
  VALIDATING: "A draft for this company is already being checked.",
  REGENERATING: "A draft for this company is already being written.",
  EDITED: "The draft changed while you were working. Reload the page and try again.",
  APPROVED: "This company already has an approved draft. Revoke it first if you want to write a new one.",
  EXPORTED: "This company's draft was already copied or exported, so it cannot be written again.",
  SENT: "This company's draft was already sent.",
};

/** The states a draft can be copied or exported from (FR-APR-6: only approved drafts; an exported draft may be copied again, decision 12). */
export const COPYABLE_STATES: readonly DraftState[] = ["APPROVED", "EXPORTED"];

/**
 * Read-only groupings of states, for COUNTING only (CR-015 campaign funnel, decision 9): a draft that is ready for a decision or beyond, and one that is approved or beyond.
 * Nothing moves a draft with these lists; they live here with the other draft state lists so that only the draft modules name the approved state.
 */
export const DRAFT_READY_OR_LATER: readonly DraftState[] = ["DRAFT_READY", "EDITED", "APPROVED", "EXPORTED"];
export const APPROVED_OR_LATER: readonly DraftState[] = ["APPROVED", "EXPORTED"];

/**
 * CR-015 phase D (follow-up eligibility, kickoff "Phase D design" D4): the states of the NEWEST follow-up version in which no other follow-up draft may be asked for because one is
 * being written, waiting for a decision, replaced by an edit or approved. Any other state that is not in `WRITE_AGAIN_STATES` (a draft that was copied or exported, or marked as sent)
 * is "the follow-up already left the product". Kept here, next to the other draft state lists, so only the draft modules name the approved state.
 */
export const FOLLOW_UP_BUSY_STATES: readonly DraftState[] = ["GENERATING", "VALIDATING", "REGENERATING", "EDITED", "APPROVED"];

export const NEWER_VERSION_MESSAGE = "A newer version exists. Open the newest version of this draft.";

export type DraftAction = "approve" | "reject" | "edit" | "revoke" | "copy" | "export";

/** The state an action starts from. */
const FROM: Record<DraftAction, readonly DraftState[]> = {
  approve: ["DRAFT_READY"],
  reject: ["DRAFT_READY"],
  edit: ["DRAFT_READY"],
  revoke: ["APPROVED"],
  copy: COPYABLE_STATES,
  export: COPYABLE_STATES,
};

export const startStatesOf = (a: DraftAction): readonly DraftState[] => FROM[a];

/** Plain refusal when the draft is not in a state the action works from (409). Names the state in words, never the draft text. */
export function wrongStateMessage(action: DraftAction, state: DraftState): string {
  const now: Record<DraftState, string> = {
    GENERATING: "still being written",
    VALIDATING: "still being checked",
    REGENERATING: "being written again",
    DRAFT_READY: "waiting for a decision",
    EDITED: "no longer the newest version (a newer one replaced it)",
    APPROVED: "already approved",
    REJECTED: "rejected",
    REVOKED: "revoked",
    VOIDED: "cancelled because the company is now blocked",
    EXPORTED: "already copied or exported",
    SENT: "already sent",
    NEEDS_RESOLUTION: "not ready: it failed the checks twice",
  };
  const what: Record<DraftAction, string> = {
    approve: "approved",
    reject: "rejected",
    edit: "edited",
    revoke: "revoked",
    copy: "copied",
    export: "exported",
  };
  const need: Record<DraftAction, string> = {
    approve: "It can only be approved while it is waiting for a decision.",
    reject: "It can only be rejected while it is waiting for a decision.",
    edit: "It can only be edited while it is waiting for a decision.",
    revoke: "An approval can only be revoked before the draft is first copied or exported.",
    copy: "Only an approved draft can be copied.",
    export: "Only an approved draft can be exported.",
  };
  return `This draft cannot be ${what[action]}: it is ${now[state]}. ${need[action]}`;
}

/**
 * What the signed-in person may do with this draft right now. Server computed; the server enforces it again on every call (decision 10).
 * `followUpNotNeeded` (CR-015 phase D): the draft is a follow-up and a reply, a meeting or a bounce was recorded for the first message it follows. Approve, edit, copy and export are
 * then off; reject and revoke stay (a person can still clear the follow-up away).
 * `isAnswer` (CR-018 phase F4): the draft is an answer to a reply (sequence 3). The system wrote it and the database requires it to stay that way, so it is not edited here: a person approves it as
 * it is, or rejects it and writes to the contact on LinkedIn themselves.
 */
export function draftPermissions(args: { roles: readonly Role[]; state: DraftState; isNewest: boolean; companyBlocked: boolean; followUpNotNeeded?: boolean; isAnswer?: boolean }): DraftPermissions {
  const reviewer = hasAnyRole(args.roles, DRAFT_REVIEWER_ROLES);
  const ok = (a: DraftAction): boolean => reviewer && args.isNewest && FROM[a].includes(args.state);
  const needed = args.followUpNotNeeded !== true;
  return {
    approve: ok("approve") && !args.companyBlocked && needed,
    reject: ok("reject"),
    edit: ok("edit") && needed && args.isAnswer !== true,
    revoke: ok("revoke"),
    // Nothing leaves the product for a company that is on hold or blocked (FR-SUP-2: no export for a suppressed company; the same line is kept for a hold).
    copy: ok("copy") && !args.companyBlocked && needed,
    export: ok("export") && !args.companyBlocked && needed,
  };
}

/** The two moves of a revoke: APPROVED to REVOKED, then back to DRAFT_READY (FR-APR-7). Both are legal in the transition table. */
export const REVOKE_PATH: readonly DraftState[] = ["REVOKED", "DRAFT_READY"];

/** Throws when a move is not in the transition table: a guard against coding mistakes, never reached by a request that passed the checks above. */
export function assertDraftMove(from: DraftState, to: DraftState): void {
  if (!canDraftTransition(from, to)) throw new Error(`Illegal draft transition ${from} to ${to}`);
}
