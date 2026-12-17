/**
 * CR-015 phase D, the follow-up message: the parts of the service that draft-service.ts AND followup-service.ts both need (kickoff "Phase D design" D4, D5 and D8). This file imports no
 * draft-service code at runtime (only types), so draft-service.ts can finish a development-queue follow-up task and followup-service.ts can start one without a cycle.
 *
 *  - `readFollowUpTarget`   the sent first message and its draft (404 for an unknown id, 404 plus CROSS_ORG_ACCESS_DENIED for another organization's, 404 for a follow-up message)
 *  - `requireFollowUpEligible`  D4 as plain refusals (403 role, 409 for the rest); the same `followUpEligibility` the Outreach list shows as `follow_up_draft`
 *  - `gatherFollowUpMaterial`   D5: the job and the validator facts, from the FIRST MESSAGE'S EVIDENCE SNAPSHOT only. The company's current findings are read to check that snapshot
 *                               again (a fact gone stale or in conflict is not given and cannot be cited), never to add a fact.
 *  - `requireOpenThread`        CR-018 F3: no follow-up for a contact who asked to be left alone, whose conversation is closed or who wrote back (a stored reply); `followUpContactOf` finds that contact.
 *
 * Nothing here writes anything, sends anything or asks an AI. A message text, a subject or a quote is never put into an audit event, a log line or an error.
 */
import {
  FOLLOW_UP_FACTS_MESSAGE,
  FOLLOW_UP_OUTCOME_MESSAGE,
  FollowUpJobInput,
  type CompanyStatus,
  type DraftReaderFeedback,
  type DraftState,
  type DraftValidatorFact,
  type LeadGenContext,
} from "@/lib/contracts";
import { labelledFindings, offerContextsOf, type DraftRow, type StoredDraftEvidence } from "@/lib/domain/draft-facts";
import type { DraftValidationContext } from "@/lib/domain/draft-validator";
import { followUpEligibility, followUpOutcomeState, followUpValidatorFacts, sentDaysAgo, snapshotDraftFacts } from "@/lib/domain/followup";
import type { OutreachRow } from "@/lib/domain/outreach";
import type { ContactRow } from "@/lib/domain/linkedin";
import { uid, type ActingContext } from "./actor";
import { ApiError, notFound } from "./errors";
import { plainIcpPhrases } from "./icp-phrases";
import { requireSelectedOffer } from "./offers-service";
import type { Store } from "./store";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The sent first message and the draft it was written from. */
export interface FollowUpTarget {
  outreach: OutreachRow;
  parent: DraftRow;
}

/**
 * The sent message of the caller's organization, or 404 (another organization's message is audited as CROSS_ORG_ACCESS_DENIED and looks like a missing one: NFR-SEC-2), together with
 * its draft. A message whose draft is itself a follow-up (sequence 2) is a 404 too: a follow-up has no follow-up (sequence 3 does not exist in this version).
 */
export async function readFollowUpTarget(ctx: ActingContext, store: Store, outreachId: string): Promise<FollowUpTarget> {
  if (!UUID.test(outreachId)) throw notFound();
  const outreach = await store.getOutreach(ctx.org.id, outreachId);
  if (!outreach) {
    if (await store.existsInOtherOrg("outreach", outreachId, ctx.org.id)) {
      await store.audit({ orgId: ctx.org.id, actor: uid(ctx), action: "CROSS_ORG_ACCESS_DENIED", targetType: "outreach_message", targetId: outreachId });
    }
    throw notFound();
  }
  const parent = await store.getDraft(ctx.org.id, outreach.draft_id);
  if (!parent || parent.sequence !== 1) throw notFound();
  return { outreach, parent };
}

/** D4 as refusals: 403 for a role that does not write drafts, 404 for a follow-up message, a plain 409 (the fixed sentence of the contract) for every other reason. */
export function requireFollowUpEligible(a: { ctx: ActingContext; outreach: Pick<OutreachRow, "outcome">; newestState: DraftState | null; companyStatus: CompanyStatus }): void {
  const e = followUpEligibility({ message: { sequence: 1, outcome: a.outreach.outcome }, newestFollowUpState: a.newestState, companyStatus: a.companyStatus, roles: a.ctx.roles });
  if (e.ok) return;
  if (e.code === "NOT_FIRST_MESSAGE") throw notFound();
  throw new ApiError(e.code === "ROLE" ? "FORBIDDEN" : "CONFLICT", e.message);
}

/** Plain sentences of the two CR-018 refusals (a conversation that is over, or that the contact answered). */
export const FOLLOW_UP_THREAD_CLOSED_MESSAGE = "This person asked to be left alone, or the conversation is closed. No follow-up can be written.";
export const FOLLOW_UP_WROTE_BACK_MESSAGE = "This person wrote back. No follow-up can be written.";

/** The contact a first message was delivered to (the contact of its COMPLETED message task); null for a message that was recorded by hand. */
export async function followUpContactOf(store: Store, orgId: string, outreach: Pick<OutreachRow, "draft_id">): Promise<ContactRow | null> {
  const delivered = (await store.listTasksOfDraft(orgId, outreach.draft_id, ["COMPLETED"]))[0];
  if (!delivered || delivered.contact_id === null) return null;
  return (await store.getContacts(orgId, [delivered.contact_id]))[0] ?? null;
}

/**
 * A follow-up is never written for a contact who asked to be left alone, whose conversation is closed, or who wrote back after the first message (a stored reply). A plain 409, before anything is
 * asked of the AI. A message that was recorded by hand has no contact here, so nothing is known and nothing is refused.
 */
export async function requireOpenThread(store: Store, orgId: string, outreach: Pick<OutreachRow, "draft_id">): Promise<void> {
  const contact = await followUpContactOf(store, orgId, outreach);
  if (!contact) return;
  if (contact.do_not_contact || contact.thread_closed_at !== null) throw new ApiError("CONFLICT", FOLLOW_UP_THREAD_CLOSED_MESSAGE);
  if ((await store.listRepliesForContact(orgId, contact.id)).length > 0) throw new ApiError("CONFLICT", FOLLOW_UP_WROTE_BACK_MESSAGE);
}

/** What only a follow-up carries besides a first draft's material. */
export interface FollowUpExtras {
  /** The first message's draft (sequence 1): the new draft's `parent_draft_id`. */
  parentDraftId: string;
  /** The sent first message (outreach record). */
  outreachId: string;
  /** The first message's evidence snapshot: the evidence a follow-up stores is a subset of it, and a follow-up edit is checked against it. */
  snapshot: StoredDraftEvidence[];
  /** What a follow-up is checked against (V1 to V7): the snapshot, plus the current findings that cannot be cited (a guess, a stale or conflicting fact). */
  validatorFacts: DraftValidatorFact[];
}

/** The same shape as a first draft's material (draft-service.ts `Material`), with the follow-up job and the follow-up extras. */
export interface FollowUpMaterial {
  selected: LeadGenContext;
  /** A follow-up is not tied to a research run: the facts are the snapshot's. */
  runId: string | null;
  findings: ReturnType<typeof labelledFindings>;
  /** Always empty: an instruction-like snapshot fact is simply not given (see `snapshotDraftFacts`). */
  leftOut: ReadonlySet<string>;
  job: FollowUpJobInput;
  vctx: DraftValidationContext;
  followUp: FollowUpExtras;
}

/**
 * Eligibility that needs the data (D4/D5): a selected offer (409 "choose an offer first"), and at least ONE snapshot fact that can still be cited (FOLLOW_UP_FACTS_MESSAGE, 409). The job
 * holds the snapshot facts, the selected offers, the pain points, the optional reader feedback and the first message (text, channel, days since sent, outcome) as DATA for the writer.
 * The first message's text comes from its own draft row, which a person approved and sent; it is never put into an audit event or an error.
 */
export async function gatherFollowUpMaterial(
  ctx: ActingContext,
  store: Store,
  a: { company: { id: string; name: string; domain: string; country: string }; parent: DraftRow; outreach: OutreachRow; today: string; readerFeedback?: DraftReaderFeedback | null },
): Promise<FollowUpMaterial> {
  const selected = await requireSelectedOffer(ctx); // 409 "choose an offer first"
  await requireOpenThread(store, ctx.org.id, a.outreach); // CR-018 F3: not for a contact who asked to stop, whose thread is closed or who wrote back
  const outcome = followUpOutcomeState(a.outreach.outcome);
  if (outcome === null) throw new ApiError("CONFLICT", FOLLOW_UP_OUTCOME_MESSAGE);
  const evidence = await store.loadEvidence(ctx.org.id, a.company.id);
  const findings = labelledFindings(evidence.rows); // read to CHECK the snapshot again (stale, conflict): never to add a fact
  const freshness = selected.criteria.freshness_months;
  const facts = snapshotDraftFacts(a.parent.evidence, findings, a.today, freshness);
  if (facts.length < 1) throw new ApiError("CONFLICT", FOLLOW_UP_FACTS_MESSAGE);
  const offers = offerContextsOf(selected.offers ?? [selected.offer]);
  const painPoints = plainIcpPhrases(selected.profile?.pain_points);
  const job = FollowUpJobInput.safeParse({
    company: { id: a.company.id, name: a.company.name, domain: a.company.domain, country: a.company.country.toUpperCase() },
    icp_version: selected.icp_version,
    facts,
    offers,
    ...(painPoints.length > 0 ? { icp: { pain_points: painPoints } } : {}),
    ...(a.readerFeedback ? { reader_feedback: a.readerFeedback } : {}),
    follow_up: {
      first_message: { subject: a.parent.subject && a.parent.subject.trim() !== "" ? a.parent.subject : "(no subject)", segments: a.parent.segments.map((s) => ({ type: s.type, text: s.text })) },
      channel: a.outreach.channel,
      sent_days_ago: sentDaysAgo(a.outreach.sent_on, a.today),
      outcome,
    },
  });
  if (!job.success) throw new ApiError("CONFLICT", "This company's record is missing something a follow-up needs (its name, website or country, or the first message).");
  return {
    selected,
    runId: null,
    findings,
    leftOut: new Set<string>(),
    job: job.data,
    vctx: { companyName: a.company.name, offers, today: a.today, freshnessMonths: freshness, guesses: painPoints, followUp: true },
    followUp: {
      parentDraftId: a.parent.id,
      outreachId: a.outreach.id,
      snapshot: a.parent.evidence,
      validatorFacts: followUpValidatorFacts(a.parent.evidence, findings),
    },
  };
}
