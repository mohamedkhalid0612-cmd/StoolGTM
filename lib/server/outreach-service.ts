/**
 * CR-015 outreach workspace, phase A (kickoff decisions 1 to 5, 7 (the date rules only: no bell yet), 10 and 14 to 16; contract lib/contracts/outreach.ts).
 * Route handlers stay thin: they run the role guard and call one function here. The organization id comes from the session, never from input.
 *
 * A PERSON sends the message, in their own mailbox or on LinkedIn; this file only records what they did. Nothing here sends anything, calls another system,
 * opens a LinkedIn page or stores a person's name, address or LinkedIn URL. An outcome belongs to the company.
 *
 * The roles are decided by the routes (Reviewer or Admin for every write; every signed-in role may read). The rules that need the data are plain code here and in
 * lib/domain/outreach.ts: the draft must be EXPORTED and not marked yet, the company must not be on hold, suppressed, an existing client or a duplicate, the dates
 * must be in range, a reply, a meeting or a bounce clears the follow-up date, and a follow-up date cannot be set while one of those outcomes stands.
 *
 * A message, a subject and a quote are NEVER put into an audit event, a log line or an error. Audit details hold ids, the channel, the outcome and its previous
 * value, and dates only.
 */
import { randomUUID } from "node:crypto";
import {
  OUTREACH_ALREADY_SENT_MESSAGE,
  OUTREACH_FOLLOW_UP_AFTER_OUTCOME_MESSAGE,
  OUTREACH_FOLLOW_UP_DATE_MESSAGE,
  OUTREACH_LIST_MAX,
  OUTREACH_NOT_EXPORTED_MESSAGE,
  OUTREACH_SENT_DATE_MESSAGE,
  type CampaignRef,
  type CompanyOutreach,
  type Cr015AuditAction,
  type DraftSequence,
  type FollowUpDraftState,
  type MarkSentInput,
  type OutreachChannel,
  type OutreachList,
  type OutreachMessageView,
  type OutreachSource,
  type OutreachNumbers,
  type OutreachQuery,
  type SetFollowUpInput,
  type SetOutcomeInput,
} from "@/lib/contracts";
import type { DraftCompanyInfo, DraftRow } from "@/lib/domain/draft-facts";
import { followUpDraftStateOf } from "@/lib/domain/followup";
import {
  OUTREACH_CHANGED_MESSAGE,
  clearsFollowUp,
  followUpProblem,
  sentOnProblem,
  sentRefusal,
  toOutreachView,
  type OutreachCounters,
  type OutreachRow,
  type OutreachViewContext,
} from "@/lib/domain/outreach";
import { autopilotActingStore, type AutopilotContext } from "./actor";
import type { SessionContext } from "./auth";
import { activeCampaignRefOf, campaignFieldOf, findCampaign, readActiveCampaignRef, readCampaignRefs } from "./campaign-refs";
import { getDeps } from "./deps";
import { ApiError, notFound } from "./errors";
import { loadCompany } from "./research-service";
import type { Store } from "./store";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

let nowOverride: (() => Date) | null = null;
/** Tests fix "now" so the dates (sent, follow-up, due) and the timestamps are deterministic. */
export function setOutreachClock(fn: (() => Date) | null): void {
  nowOverride = fn;
}
const now = (): Date => (nowOverride ? nowOverride() : new Date());
/** The service clock (a test can fix it with `setOutreachClock`): the campaign service stamps its archive and removal times with it too. */
export const outreachNow = (): Date => now();
/** The server's day (UTC), as YYYY-MM-DD: the "today" of every date rule here. */
export const outreachToday = (): string => now().toISOString().slice(0, 10);

const conflict = (message: string): ApiError => new ApiError("CONFLICT", message);
const invalid = (fields: Record<string, string>): ApiError => new ApiError("VALIDATION_FAILED", "Some fields are missing or invalid.", fields);

// ---------------------------------------------------------------------------------------------------------------------
// Audit (ids, the channel, the outcome and its previous value, dates: never a message, a subject or a quote)
// ---------------------------------------------------------------------------------------------------------------------

async function audit(ctx: SessionContext, store: Store, action: Cr015AuditAction, row: Pick<OutreachRow, "id">, details: Record<string, unknown>): Promise<void> {
  await store.audit({ orgId: ctx.org.id, actor: ctx.user.id, action, targetType: "outreach_message", targetId: row.id, details });
}

const idsOf = (row: Pick<OutreachRow, "draft_id" | "company_id">): Record<string, unknown> => ({ draft_id: row.draft_id, company_id: row.company_id });

// ---------------------------------------------------------------------------------------------------------------------
// Loading
// ---------------------------------------------------------------------------------------------------------------------

/** The draft of the caller's organization, or 404 (another organization's draft is audited as CROSS_ORG_ACCESS_DENIED and looks like a missing one: NFR-SEC-2). */
async function findDraft(ctx: SessionContext, store: Store, id: string): Promise<DraftRow> {
  if (!UUID.test(id)) throw notFound();
  const row = await store.getDraft(ctx.org.id, id);
  if (row) return row;
  if (await store.existsInOtherOrg("draft", id, ctx.org.id)) {
    await store.audit({ orgId: ctx.org.id, actor: ctx.user.id, action: "CROSS_ORG_ACCESS_DENIED", targetType: "draft", targetId: id });
  }
  throw notFound();
}

/** The sent message of the caller's organization, or 404 (another organization's message is audited as CROSS_ORG_ACCESS_DENIED, like a draft). */
async function findOutreach(ctx: SessionContext, store: Store, id: string): Promise<OutreachRow> {
  if (!UUID.test(id)) throw notFound();
  const row = await store.getOutreach(ctx.org.id, id);
  if (row) return row;
  if (await store.existsInOtherOrg("outreach", id, ctx.org.id)) {
    await store.audit({ orgId: ctx.org.id, actor: ctx.user.id, action: "CROSS_ORG_ACCESS_DENIED", targetType: "outreach_message", targetId: id });
  }
  throw notFound();
}

const viewContext = (ctx: SessionContext): OutreachViewContext => ({ roles: ctx.roles, userId: ctx.user.id, today: outreachToday() });

/** The two phase D fields of a message view: which draft sequence it is, and (first messages only) where its follow-up stands. */
type FollowUpFields = { sequence: DraftSequence; follow_up_draft?: FollowUpDraftState };

/**
 * CR-015 phase D: `sequence` for every message and `follow_up_draft` for a first message (D4: the newest follow-up draft of the company, and whether the person may ask for one now,
 * from the same `followUpEligibility` the request route enforces). Read from the narrow draft columns of the companies of the messages (no text). It never fails the page: when the drafts
 * cannot be read (the error KIND is logged), the fields are left out and the page works as before.
 */
async function followUpFieldsOf(ctx: SessionContext, store: Store, rows: readonly OutreachRow[], companies: ReadonlyMap<string, Pick<DraftCompanyInfo, "status">>): Promise<Map<string, FollowUpFields>> {
  const out = new Map<string, FollowUpFields>();
  if (rows.length === 0) return out;
  try {
    const heads = await store.listDraftHeads(ctx.org.id, [...new Set(rows.map((r) => r.company_id))]);
    const sequenceOf = new Map(heads.map((h) => [h.id, h.sequence]));
    for (const r of rows) {
      const sequence = sequenceOf.get(r.draft_id) ?? 1;
      if (sequence === 2) {
        out.set(r.id, { sequence });
        continue;
      }
      const company = companies.get(r.company_id);
      if (!company) {
        out.set(r.id, { sequence });
        continue;
      }
      const newest = heads.filter((h) => h.company_id === r.company_id && h.sequence === 2).sort((a, b) => b.version - a.version)[0] ?? null;
      out.set(r.id, {
        sequence,
        follow_up_draft: followUpDraftStateOf({ message: { sequence, outcome: r.outcome }, newest: newest ? { id: newest.id, state: newest.state, version: newest.version } : null, companyStatus: company.status, roles: ctx.roles }),
      });
    }
  } catch (e) {
    console.warn(`Follow-up state of the messages could not be read: ${kindOf(e)}`);
    out.clear();
  }
  return out;
}

/**
 * The messages as views: the company standing is read from `companies` (never from the audit log) and the campaign each message was sent in (phase C: its name and status by id,
 * even when it is archived or the company has left it) from `campaigns`. A message whose company is gone is left out; when the campaigns cannot be read the views leave
 * `campaign` out instead of failing the page.
 */
async function viewsOf(ctx: SessionContext, store: Store, rows: readonly OutreachRow[]): Promise<OutreachMessageView[]> {
  if (rows.length === 0) return [];
  const companies = new Map((await store.getDraftCompanies(ctx.org.id, [...new Set(rows.map((r) => r.company_id))])).map((c) => [c.id, c]));
  const refs = await readCampaignRefs(store, ctx.org.id, rows.map((r) => r.campaign_id));
  const followUps = await followUpFieldsOf(ctx, store, rows, companies);
  const c = viewContext(ctx);
  return rows.flatMap((r) => {
    const company = companies.get(r.company_id);
    return company ? [{ ...toOutreachView(r, company, c, campaignFieldOf(refs, r.campaign_id)), ...followUps.get(r.id) }] : [];
  });
}

/** One message as a view (after a write): the same as `viewsOf` for a single row. */
async function viewOfRow(ctx: SessionContext, store: Store, row: OutreachRow, company: DraftCompanyInfo): Promise<OutreachMessageView> {
  const refs = await readCampaignRefs(store, ctx.org.id, [row.campaign_id]);
  const followUps = await followUpFieldsOf(ctx, store, [row], new Map([[row.company_id, company]]));
  return { ...toOutreachView(row, company, viewContext(ctx), campaignFieldOf(refs, row.campaign_id)), ...followUps.get(row.id) };
}

async function companyOf(ctx: SessionContext, store: Store, companyId: string): Promise<DraftCompanyInfo> {
  const [company] = await store.getDraftCompanies(ctx.org.id, [companyId]);
  if (!company) throw notFound();
  return company;
}

// ---------------------------------------------------------------------------------------------------------------------
// Reads (all roles)
// ---------------------------------------------------------------------------------------------------------------------

/**
 * GET /api/outreach?filter=&campaign_id=: the organization's sent messages, newest sent date first (at most OUTREACH_LIST_MAX); `counts` are for the whole organization.
 * `campaign_id` (phase C) limits the list to the messages that were marked sent while the company was in that campaign; an unknown or another organization's id is 404
 * (the other organization's is audited as CROSS_ORG_ACCESS_DENIED), before anything is read.
 */
export async function listOutreach(ctx: SessionContext, query: OutreachQuery): Promise<OutreachList> {
  const { store } = await getDeps();
  const campaign = query.campaign_id ? await findCampaign(ctx, store, query.campaign_id) : null;
  const today = outreachToday();
  const [rows, counts] = await Promise.all([
    store.listOutreach(ctx.org.id, { filter: query.filter, today, limit: OUTREACH_LIST_MAX, ...(campaign ? { campaignId: campaign.id } : {}) }),
    store.countOutreach(ctx.org.id, today),
  ]);
  return { items: await viewsOf(ctx, store, rows), counts };
}

/**
 * GET /api/companies/[id]/outreach: the company's sent messages, newest first, and the ACTIVE campaign the company is in now (phase C; left out when it cannot be read).
 * Another organization's company is 404.
 */
export async function getCompanyOutreach(ctx: SessionContext, companyId: string): Promise<CompanyOutreach> {
  const { store } = await getDeps();
  const company = await loadCompany(ctx, store, companyId);
  const [messages, campaign] = await Promise.all([viewsOf(ctx, store, await store.listCompanyOutreach(ctx.org.id, company.id)), readActiveCampaignRef(store, ctx.org.id, company.id)]);
  return { company_id: company.id, messages, ...(campaign === undefined ? {} : { campaign }) };
}

// ---------------------------------------------------------------------------------------------------------------------
// Reads that must never fail the page they sit on (the approval view and Home): an unreadable row leaves the field out, it never breaks the answer
// ---------------------------------------------------------------------------------------------------------------------

const kindOf = (e: unknown): string => (e instanceof ApiError ? `${e.name}:${e.code}` : e instanceof Error ? e.name : "unknown");

/**
 * The message of this draft for the approval view: the row, `null` when the draft was not marked as sent, `undefined` when it could not be read (the view then
 * leaves `outreach` out). Never throws and logs the error KIND only.
 */
export async function readSentMessage(store: Store, orgId: string, draftId: string): Promise<OutreachRow | null | undefined> {
  try {
    return await store.getOutreachByDraft(orgId, draftId);
  } catch (e) {
    console.warn(`Outreach message of a draft could not be read: ${kindOf(e)}`);
    return undefined;
  }
}

/** The Home numbers that come from the sent messages, or `undefined` when they could not be read (Home then leaves `outreach` out). Never throws. */
export async function readOutreachCounters(store: Store, orgId: string): Promise<OutreachCounters | undefined> {
  try {
    return await store.outreachCounters(orgId, outreachToday());
  } catch (e) {
    console.warn(`Outreach numbers could not be read: ${kindOf(e)}`);
    return undefined;
  }
}

/** `summary.outreach` of GET /api/dashboard/summary: the counters plus the leads (companies that are not suppressed, blocked or duplicates). */
export const outreachNumbersOf = (counters: OutreachCounters, leadsTotal: number): OutreachNumbers => ({ leads_total: leadsTotal, ...counters });

// ---------------------------------------------------------------------------------------------------------------------
// Mark as sent, outcome, follow-up (Reviewer, Admin)
// ---------------------------------------------------------------------------------------------------------------------

/** Everything the one place that records a sent message needs: who recorded it (`actorId`: null when no person did, never a made-up id) and how (`source`). */
export interface RecordSentInput {
  orgId: string;
  actorId: string | null;
  /** The EXPORTED draft that was sent (the caller has checked its state, its company and its date rules). */
  draft: Pick<DraftRow, "id" | "company_id" | "sequence" | "parent_draft_id">;
  channel: OutreachChannel;
  sentOn: string;
  followUpOn: string | null;
  source: OutreachSource;
  /** Ids, kinds and codes only, added to the audit row (never a text, a name or a link). */
  auditExtra?: Record<string, unknown>;
}

export type RecordSentResult = { ok: true; row: OutreachRow; campaign: CampaignRef | null; clearedParent: boolean | null } | { ok: false };

/**
 * The ONE place a sent message is recorded (CR-015 `markSent` and CR-016's companion result both call it, so a message is recorded the same way whoever sent it): the company's ACTIVE
 * campaign is copied into the row (phase C, decision 9), the row is inserted (the unique draft key refuses a second one: `{ ok: false }`), a sent follow-up answers the first message's
 * reminder (phase D), and `OUTREACH_MARKED_SENT` is audited. Never checks a role, a state or a date: the callers do (a person's markSent in this file, the companion's result in
 * companion-result-service.ts, which has just seen the draft EXPORTED and the company not blocked).
 */
export async function recordMarkedSent(store: Store, a: RecordSentInput): Promise<RecordSentResult> {
  // Phase C (decision 9): the company's ACTIVE campaign is copied into the message now, so a later move, removal or archive never rewrites what was sent. If it cannot be read the
  // request fails: a message saved without its campaign would keep none for good (the database refuses to change it later) and the campaign's numbers would be wrong unseen.
  const campaign = await activeCampaignRefOf(store, a.orgId, a.draft.company_id);
  const saved = await store.insertOutreach(a.orgId, {
    id: randomUUID(),
    draft_id: a.draft.id,
    company_id: a.draft.company_id,
    channel: a.channel,
    sent_on: a.sentOn,
    sent_by: a.actorId,
    follow_up_on: a.followUpOn,
    campaign_id: campaign?.id ?? null,
    source: a.source,
  });
  if (!saved.ok) return { ok: false };
  // Phase D: a follow-up that is sent answers the first message's reminder, so the first message's follow-up date is cleared (best effort: the message is saved either way).
  const clearedParent = a.draft.sequence === 2 && a.draft.parent_draft_id ? await clearParentReminder(store, a.orgId, a.draft.parent_draft_id) : null;
  await store.audit({
    orgId: a.orgId,
    actor: a.actorId,
    action: "OUTREACH_MARKED_SENT",
    targetType: "outreach_message",
    targetId: saved.row.id,
    details: {
      ...idsOf(saved.row),
      channel: saved.row.channel,
      sent_on: saved.row.sent_on,
      follow_up_on: saved.row.follow_up_on,
      ...(a.draft.sequence === 2 ? { sequence: 2, parent_draft_id: a.draft.parent_draft_id, cleared_parent_follow_up: clearedParent === true } : {}),
      ...(a.source === "companion" ? { source: "companion" } : {}),
      ...(a.auditExtra ?? {}),
    },
  });
  return { ok: true, row: saved.row, campaign, clearedParent };
}

/**
 * POST /api/drafts/[id]/sent (Reviewer or Admin). Records that a person sent an EXPORTED draft, by email or on LinkedIn. The draft must exist in the caller's
 * organization (another organization's draft is 404), be EXPORTED and not be marked yet (409 otherwise), and its company must not be on hold, suppressed, an
 * existing client or a duplicate (409, same wording family as approve and copy). `sent_on` defaults to today and may be earlier (not in the future, not more than
 * a year back); `follow_up_on` is from today to a year ahead (400 otherwise). Nothing is sent and no other system is called.
 */
export async function markSent(ctx: SessionContext, draftId: string, input: MarkSentInput): Promise<OutreachMessageView> {
  const { store } = await getDeps();
  const draft = await findDraft(ctx, store, draftId);
  const today = outreachToday();
  const sentOn = input.sent_on ?? today;
  const followUpOn = input.follow_up_on ?? null;
  if (sentOnProblem(sentOn, today)) throw invalid({ sent_on: OUTREACH_SENT_DATE_MESSAGE });
  if (followUpOn !== null && followUpProblem(followUpOn, today, sentOn)) throw invalid({ follow_up_on: OUTREACH_FOLLOW_UP_DATE_MESSAGE });

  const company = await companyOf(ctx, store, draft.company_id);
  if (await store.getOutreachByDraft(ctx.org.id, draft.id)) throw conflict(OUTREACH_ALREADY_SENT_MESSAGE);
  if (draft.state !== "EXPORTED") throw conflict(OUTREACH_NOT_EXPORTED_MESSAGE);
  const refusal = sentRefusal(company.status);
  if (refusal) throw conflict(refusal);

  const recorded = await recordMarkedSent(store, { orgId: ctx.org.id, actorId: ctx.user.id, draft, channel: input.channel, sentOn, followUpOn, source: "person" });
  if (!recorded.ok) throw conflict(OUTREACH_ALREADY_SENT_MESSAGE); // a second click or another person got there first (unique draft)
  const { row, campaign } = recorded;
  const followUps = await followUpFieldsOf(ctx, store, [row], new Map([[row.company_id, company]]));
  return { ...toOutreachView(row, company, viewContext(ctx), campaign), ...followUps.get(row.id) };
}

/**
 * CR-015 phase D: clears the follow-up date of the first message a follow-up answers (the reminder is done: one follow-up per first message). A compare-and-set on the outcome it read,
 * so a change made meanwhile is never overwritten. True when a date was cleared; false when there was none, the first message changed, or it could not be updated (the error KIND is
 * logged). Never throws: the follow-up's own message is already saved.
 */
async function clearParentReminder(store: Store, orgId: string, parentDraftId: string): Promise<boolean> {
  try {
    const parent = await store.getOutreachByDraft(orgId, parentDraftId);
    if (!parent || parent.follow_up_on === null) return false;
    return (await store.updateOutreach(orgId, parent.id, { follow_up_on: null }, parent.outcome)) !== null;
  } catch (e) {
    console.warn(`Follow-up date of the first message could not be cleared: ${kindOf(e)}`);
    return false;
  }
}

/**
 * PUT /api/outreach/[id]/outcome (Reviewer or Admin). Sets or changes the outcome (`null` clears it back to "none yet"). Allowed while a hold is open: a reply can arrive
 * then. REPLIED, MEETING and BOUNCED clear the follow-up date (decision 5). Every change is audited with the previous value; setting the outcome it already has changes
 * nothing and writes nothing. A reply does not suppress the company: a person uses the hold or list actions.
 */
export async function setOutcome(ctx: SessionContext, id: string, input: SetOutcomeInput): Promise<OutreachMessageView> {
  const { store } = await getDeps();
  const row = await findOutreach(ctx, store, id);
  const company = await companyOf(ctx, store, row.company_id);
  if (row.outcome === input.outcome) return viewOfRow(ctx, store, row, company);

  const clearsDate = clearsFollowUp(input.outcome);
  const patch =
    input.outcome === null
      ? { outcome: null, outcome_at: null, outcome_by: null, outcome_source: null }
      : { outcome: input.outcome, outcome_at: now().toISOString(), outcome_by: ctx.user.id, outcome_source: "person" as const, ...(clearsDate ? { follow_up_on: null } : {}) };
  const updated = await store.updateOutreach(ctx.org.id, row.id, patch, row.outcome);
  if (!updated) throw conflict(OUTREACH_CHANGED_MESSAGE);
  await audit(ctx, store, "OUTREACH_OUTCOME_SET", row, {
    ...idsOf(row),
    previous_outcome: row.outcome,
    outcome: updated.outcome,
    ...(clearsDate && row.follow_up_on !== null ? { follow_up_cleared: true } : {}),
  });
  return viewOfRow(ctx, store, updated, company);
}

/**
 * PUT /api/outreach/[id]/follow-up (Reviewer or Admin). Sets or changes the follow-up date (`null` clears it): from today to a year ahead, never before the day the
 * message was sent (400 otherwise). Refused with a 409 while the outcome is REPLIED, MEETING or BOUNCED (they end the reminders; clear the outcome first).
 * Reminders only: nothing is sent.
 */
export async function setFollowUp(ctx: SessionContext, id: string, input: SetFollowUpInput): Promise<OutreachMessageView> {
  const { store } = await getDeps();
  const row = await findOutreach(ctx, store, id);
  const today = outreachToday();
  if (input.follow_up_on !== null && followUpProblem(input.follow_up_on, today, row.sent_on)) throw invalid({ follow_up_on: OUTREACH_FOLLOW_UP_DATE_MESSAGE });
  if (clearsFollowUp(row.outcome)) throw conflict(OUTREACH_FOLLOW_UP_AFTER_OUTCOME_MESSAGE);

  const company = await companyOf(ctx, store, row.company_id);
  if (row.follow_up_on === input.follow_up_on) return viewOfRow(ctx, store, row, company);
  const updated = await store.updateOutreach(ctx.org.id, row.id, { follow_up_on: input.follow_up_on }, row.outcome);
  if (!updated) throw conflict(OUTREACH_CHANGED_MESSAGE);
  await audit(ctx, store, "OUTREACH_FOLLOW_UP_SET", row, { ...idsOf(row), previous_follow_up_on: row.follow_up_on, follow_up_on: updated.follow_up_on });
  return viewOfRow(ctx, store, updated, company);
}

/**
 * CR-018 phase F3/F4: sets the outcome of an outreach record AS THE SYSTEM (the Autopilot read a reply): REPLIED when the prospect wrote, MEETING when the prospect confirmed a meeting. The same effects
 * as a person's `setOutcome` (the follow-up date is cleared), with `outcome_source` "autopilot", `outcome_by` null and one audit row with no actor and `details.actor_kind` "autopilot" (ids and the two outcomes
 * only: never a text, a name or a link; a meeting's reply id is added by the answer step's own audit row).
 *
 * Never lowers or overwrites: MEETING stays MEETING; an outcome that is already the one asked for is left as it is (a person's REPLIED stays the person's); a BOUNCED, NO_REPLY or empty record that now has a
 * reply becomes REPLIED. A compare-and-set on the outcome it read, so a change made meanwhile is never overwritten. True when this call changed the record; false for "nothing to do", for a missing record
 * and for a record that changed meanwhile. The database guard refuses anything else from the system (only REPLIED or MEETING, never a person's name on it, never lowering a meeting).
 * `at` is the time of the outcome (the reply read's time); it defaults to the service clock.
 */
export async function recordOutcomeAsSystem(ctx: AutopilotContext, store: Store, outreachId: string, outcome: "REPLIED" | "MEETING", at: Date = now()): Promise<boolean> {
  const orgId = ctx.org.id;
  const row = await store.getOutreach(orgId, outreachId);
  if (!row || row.outcome === outcome || row.outcome === "MEETING") return false;
  const clearsDate = clearsFollowUp(outcome);
  const patch = { outcome, outcome_at: at.toISOString(), outcome_by: null, outcome_source: "autopilot" as const, ...(clearsDate ? { follow_up_on: null } : {}) };
  const updated = await store.updateOutreach(orgId, row.id, patch, row.outcome);
  if (!updated) return false;
  await autopilotActingStore(ctx, store).audit({
    orgId,
    actor: null,
    action: "OUTREACH_OUTCOME_SET",
    targetType: "outreach_message",
    targetId: row.id,
    details: { ...idsOf(row), previous_outcome: row.outcome, outcome: updated.outcome, ...(clearsDate && row.follow_up_on !== null ? { follow_up_cleared: true } : {}) },
  });
  return true;
}
