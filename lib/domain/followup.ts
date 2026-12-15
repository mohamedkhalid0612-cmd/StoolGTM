/**
 * CR-015 phase D, the follow-up message: the pure rules (kickoff decisions 11 to 13 and "Phase D design" D4 and D5). No database, no network, no AI, no clock of its own.
 * The contract is lib/contracts/followup.ts (the fixed messages) and lib/contracts/outreach.ts (`FollowUpDraftState`, `FollowUpOf`).
 *
 * ONE function decides who may ask for a follow-up (`followUpEligibility`). The Outreach list shows its answer as `FollowUpDraftState` and the request route enforces it again, so the
 * button and the server can never disagree. The order of the checks and the sentence of each refusal are fixed:
 *   1. the message is not a first message           (a follow-up has no follow-up: a 404-class refusal that is never shown)
 *   2. the person's role does not write drafts       (FOLLOW_UP_ROLE_MESSAGE: Researcher or Admin write drafts)
 *   3. the first message has a reply, a meeting or a bounce (FOLLOW_UP_OUTCOME_MESSAGE)
 *   4. the company is on hold, suppressed, an existing client or a duplicate (FOLLOW_UP_BLOCKED_MESSAGE)
 *   5. the newest follow-up version is being written, waiting for a decision, replaced or approved (FOLLOW_UP_EXISTS_MESSAGE),
 *      or has left the product (FOLLOW_UP_ALREADY_SENT_MESSAGE: one follow-up per first message in this version);
 *      it may be written again from DRAFT_READY, REJECTED, REVOKED, VOIDED and NEEDS_RESOLUTION (the same `canWriteAgain` as a first message).
 * The checks that need the data (a selected offer, at least ONE citable fact in the first message's snapshot) are the service's (lib/server/followup-core.ts).
 *
 * Facts: the snapshot only (D5). `snapshotDraftFacts` gives the writer the facts the FIRST message's evidence stored, minus the ones that cannot be cited now. NO fact is ever added from newer research.
 *
 * Nothing in this file holds a message text, a subject or a quote beyond what it is handed, and nothing here sends anything.
 */
import {
  CITABLE_LABELS,
  DRAFT_MAX_FACTS,
  DraftFact,
  FOLLOW_UP_ALREADY_SENT_MESSAGE,
  FOLLOW_UP_BLOCKED_MESSAGE,
  FOLLOW_UP_EXISTS_MESSAGE,
  FOLLOW_UP_OUTCOME_MESSAGE,
  FOLLOW_UP_ROLE_MESSAGE,
  type CompanyStatus,
  type DraftSequence,
  type DraftState,
  type DraftValidatorFact,
  type Finding,
  type FollowUpDraftState,
  type FollowUpOf,
  type FollowUpOutcomeState,
  type OutreachOutcome,
  type Role,
} from "@/lib/contracts";
import { isStale } from "@/lib/research/verify";
import { canWriteAgain, DRAFT_WRITER_ROLES, FOLLOW_UP_BUSY_STATES } from "./draft-states";
import { instructionLikeIds, isCompanyBlocked, validatorFactsForEdit, validatorFactsOf, type StoredDraftEvidence } from "./draft-facts";
import { clearsFollowUp, type OutreachRow } from "./outreach";
import { hasAnyRole } from "./roles";

// ---------------------------------------------------------------------------------------------------------------------
// Eligibility (D4)
// ---------------------------------------------------------------------------------------------------------------------

/** What the rules need to know about the first message: which draft sequence it is (a follow-up is sequence 2) and its outcome now (null: none yet). */
export interface FollowUpMessageFacts {
  sequence: DraftSequence;
  outcome: OutreachOutcome | null;
}

export type FollowUpRefusalCode = "NOT_FIRST_MESSAGE" | "ROLE" | "OUTCOME" | "BLOCKED" | "EXISTS" | "ALREADY_SENT";

/** `NOT_FIRST_MESSAGE` is the 404-class refusal (never shown); `ROLE` is a 403 in the route; every other refusal is a plain 409. */
export type FollowUpEligibility = { ok: true } | { ok: false; code: FollowUpRefusalCode; message: string };

/** Never shown to a person: a follow-up message has no follow-up, so the request answers 404 and the Outreach list leaves `follow_up_draft` out of a follow-up. */
export const NOT_A_FIRST_MESSAGE = "A follow-up has no follow-up.";

export function followUpEligibility(a: { message: FollowUpMessageFacts; newestFollowUpState: DraftState | null; companyStatus: CompanyStatus; roles: readonly Role[] }): FollowUpEligibility {
  if (a.message.sequence !== 1) return { ok: false, code: "NOT_FIRST_MESSAGE", message: NOT_A_FIRST_MESSAGE };
  if (!hasAnyRole(a.roles, DRAFT_WRITER_ROLES)) return { ok: false, code: "ROLE", message: FOLLOW_UP_ROLE_MESSAGE };
  if (clearsFollowUp(a.message.outcome)) return { ok: false, code: "OUTCOME", message: FOLLOW_UP_OUTCOME_MESSAGE };
  if (isCompanyBlocked(a.companyStatus)) return { ok: false, code: "BLOCKED", message: FOLLOW_UP_BLOCKED_MESSAGE };
  const newest = a.newestFollowUpState;
  if (newest === null || canWriteAgain(newest)) return { ok: true };
  if (FOLLOW_UP_BUSY_STATES.includes(newest)) return { ok: false, code: "EXISTS", message: FOLLOW_UP_EXISTS_MESSAGE };
  return { ok: false, code: "ALREADY_SENT", message: FOLLOW_UP_ALREADY_SENT_MESSAGE }; // copied, exported or marked as sent: one follow-up per first message
}

/** The newest follow-up draft of a company as the Outreach list shows it (id, state, version); null when none was written. */
export interface FollowUpDraftSummary {
  id: string;
  state: DraftState;
  version: number;
}

/** `FollowUpDraftState` of one first message (the Outreach list): the newest follow-up draft, whether the person may ask now, and the plain sentence when not. */
export function followUpDraftStateOf(a: { message: FollowUpMessageFacts; newest: FollowUpDraftSummary | null; companyStatus: CompanyStatus; roles: readonly Role[] }): FollowUpDraftState {
  const e = followUpEligibility({ message: a.message, newestFollowUpState: a.newest?.state ?? null, companyStatus: a.companyStatus, roles: a.roles });
  return { draft: a.newest ? { id: a.newest.id, state: a.newest.state, version: a.newest.version } : null, can_request: e.ok, reason: e.ok ? null : e.message };
}

// ---------------------------------------------------------------------------------------------------------------------
// What the writer is told about the first message
// ---------------------------------------------------------------------------------------------------------------------

/** The outcome as the writer's job states it: "NONE" (nothing recorded yet) or "NO_REPLY". Any other outcome is not eligible, so there is no job. */
export function followUpOutcomeState(outcome: OutreachOutcome | null): FollowUpOutcomeState | null {
  if (outcome === null) return "NONE";
  return outcome === "NO_REPLY" ? "NO_REPLY" : null;
}

const DAY_MS = 86_400_000;

/** Whole days from the sent date to today (both `YYYY-MM-DD`), never below 0 and never above the contract's 366. */
export function sentDaysAgo(sentOn: string, today: string): number {
  const days = Math.round((Date.parse(`${today}T00:00:00Z`) - Date.parse(`${sentOn}T00:00:00Z`)) / DAY_MS);
  return Number.isFinite(days) ? Math.min(366, Math.max(0, days)) : 0;
}

/** The first message a follow-up follows, as `DraftView.follow_up_to` shows it: ids, the sent date, the channel and the outcome now. No text. */
export const followUpOfOutreach = (row: Pick<OutreachRow, "id" | "draft_id" | "sent_on" | "channel" | "outcome">): FollowUpOf => ({
  outreach_id: row.id,
  first_draft_id: row.draft_id,
  sent_on: row.sent_on,
  channel: row.channel,
  outcome: row.outcome,
});

// ---------------------------------------------------------------------------------------------------------------------
// Facts: the snapshot only (D5)
// ---------------------------------------------------------------------------------------------------------------------

/**
 * The facts the follow-up writer is given: the first message's evidence snapshot converted to `DraftFact`s, kept only when
 *  - the label is VERIFIED_SOURCE or REGISTRY and the snapshot holds the quote, the source address and the time (a `DraftFact` needs them),
 *  - the quote does not read like an instruction to an AI (the same scan as the first writer, decision 18b),
 *  - it is not older than the ICP's freshness limit by its own `published_on` (the rule V2 checks), and
 *  - the company's CURRENT findings do not mark the same fact as out of date or in conflict.
 * No fact is ever added from newer research: a finding that is not in the snapshot is never read here as a candidate.
 */
export function snapshotDraftFacts(snapshot: readonly StoredDraftEvidence[], current: readonly Finding[], today: string, freshnessMonths: number): DraftFact[] {
  const flagged = instructionLikeIds(snapshot.map((e) => ({ id: e.fact_id, claim: e.claim, snippet: e.snippet })));
  const notCitableNow = new Set(validatorFactsOf(current).filter((f) => !(CITABLE_LABELS as readonly string[]).includes(f.label)).map((f) => f.id));
  const day = new Date(`${today}T00:00:00Z`);
  const out: DraftFact[] = [];
  for (const e of snapshot) {
    if (out.length >= DRAFT_MAX_FACTS) break;
    if ((e.label !== "VERIFIED_SOURCE" && e.label !== "REGISTRY") || flagged.has(e.fact_id) || notCitableNow.has(e.fact_id)) continue;
    if (e.published_on && isStale(e.published_on, day, freshnessMonths)) continue;
    if (out.some((f) => f.id === e.fact_id)) continue;
    const parsed = DraftFact.safeParse({
      id: e.fact_id,
      claim: e.claim,
      label: e.label,
      snippet: e.snippet,
      source_url: e.source_url,
      retrieved_at: e.retrieved_at,
      ...(e.published_on ? { published_on: e.published_on } : {}),
    });
    if (parsed.success) out.push(parsed.data);
  }
  return out;
}

/**
 * What a follow-up is CHECKED against: `validatorFactsForEdit(snapshot, current)` (the snapshot's own quotes, plus the current findings that can not be cited, so a guess still fails V4
 * and an out-of-date or conflicting fact fails V2), and, for a snapshot fact that the current findings now mark as not citable (the same id), that current label, so V2 fails a
 * follow-up that still cites a fact that has gone stale or is in conflict since the first message. A current fact that could be cited but is not in the snapshot stays out: citing it fails V1.
 */
export function followUpValidatorFacts(snapshot: readonly StoredDraftEvidence[], current: readonly Finding[]): DraftValidatorFact[] {
  const now = new Map(validatorFactsOf(current).map((f) => [f.id, f.label]));
  return validatorFactsForEdit(snapshot, current).map((f) => {
    const label = now.get(f.id);
    return label !== undefined && !(CITABLE_LABELS as readonly string[]).includes(label) && label !== f.label ? { ...f, label } : f;
  });
}
