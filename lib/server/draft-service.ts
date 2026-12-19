/**
 * Draft business operations (Milestone 5: drafting and human approval; PRD v2.2 FR-DRF, FR-APR, FR-SUP-3, FR-LOG-3; m5-kickoff.md decisions 1 to 15).
 * Route handlers stay thin: they run the role guard and call one function here. The organization id comes from the session, never from input.
 *
 * The model proposes, code decides. The AI only returns a proposal; the six rules (draft-validator.ts), the state machine (DRAFT_TRANSITIONS),
 * the roles, the consent gate and the eligibility checks are plain code in this file and in lib/domain. Nothing here sends anything, approves more than one draft
 * at a time, or moves a draft to SENT. A person approves (`approveDraft`); the system approves only while the Autopilot is on for the organization and only through the code gate in
 * draft-autopilot.ts, which calls the same shared step (`approveLoaded`). With the Autopilot off, which is the default, nothing approves by itself.
 *
 * Draft text, subjects and quotes are untrusted data: they are stored and returned as text, and NEVER put into an audit event, a log line or an error.
 * Audit details hold ids, the version, the format and rule numbers only.
 *
 * Only settled states are stored: a draft exists as DRAFT_READY (it passed all six rules) or NEEDS_RESOLUTION (it failed them twice), then moves on.
 * GENERATING, VALIDATING and REGENERATING live only inside one request (or, in development, inside the AI task file), so a half-written draft never exists.
 */
import { randomUUID } from "node:crypto";
import { AiTaskPending } from "@/lib/ai/icp";
import {
  DRAFT_MAX_ATTEMPTS,
  DRAFT_MIN_FACTS,
  DraftJobInput,
  FOLLOW_UP_BLOCKED_MESSAGE,
  FOLLOW_UP_NOT_NEEDED_MESSAGE,
  formatDraftFailure,
  type ApproveDraftInput,
  type ApprovedVia,
  type CampaignRef,
  type CompanyDrafts,
  type CopyDraftInput,
  type CopyDraftResponse,
  type DraftPersonaSummary,
  type DraftProposal,
  type DraftQueue,
  type DraftReaderFeedback,
  type DraftRuleFailure,
  type DraftState,
  type DraftTaskStatus,
  type DraftValidation,
  type DraftView,
  type EditDraftInput,
  type ExportDraftsInput,
  type FollowUpAuditAction,
  type GenerateDraftInput,
  type GenerateDraftPending,
  type LeadGenContext,
  type M5AuditAction,
  type RejectDraftInput,
} from "@/lib/contracts";
import { COPYABLE_STATES, canWriteAgain, startStatesOf, wrongStateMessage, WRITE_AGAIN_REFUSAL, NEWER_VERSION_MESSAGE, type DraftAction } from "@/lib/domain/draft-states";
import {
  APPROVE_BLOCKED_MESSAGE,
  CONSENT_REQUIRED_MESSAGE,
  NOT_ENOUGH_FACTS_MESSAGE,
  buildDraftsCsv,
  companyRefusal,
  csvFilename,
  emailCopyText,
  evidenceOf,
  evidenceSubset,
  instructionLikeIds,
  isCompanyBlocked,
  isConsentRequired,
  labelledFindings,
  linkedinCopyText,
  offerContextsOf,
  toDraftFacts,
  toDraftView,
  toHistoryItem,
  toQueueItem,
  validatorFactsForEdit,
  validatorFactsOf,
  type DraftCompanyInfo,
  type DraftResearchSignal,
  type DraftRow,
} from "@/lib/domain/draft-facts";
import { validateDraft, type DraftValidationContext } from "@/lib/domain/draft-validator";
import { usagePeriod } from "@/lib/domain/run";
import { followUpOfOutreach, followUpValidatorFacts } from "@/lib/domain/followup";
import { clearsFollowUp, draftOutreachOf, type OutreachRow } from "@/lib/domain/outreach";
import { isAutopilot, uid, type ActingContext } from "./actor";
import { decisionTitles } from "./autopilot-contact-policy";
import { contactForDraft } from "./autopilot-core";
import { loadPublicDecisionMakerActivity, prepareActivityForDraft } from "./autopilot-activity";
import type { SessionContext } from "./auth";
import { getDeps } from "./deps";
import { askerOf, requireRoom } from "./usage-service";
import { logEvent, queueRoot, readResult, readTask, rejectResult, updateTask, type DraftTaskContext } from "./dev-ai-queue";
import { resolveDraftAi, type DraftAi } from "./draft-ai";
import { citableFacts, DraftShapeError, parseDraftAnswer } from "./draft-seam";
import { ApiError, notFound } from "./errors";
import { gatherFollowUpMaterial, type FollowUpExtras } from "./followup-core";
import { plainIcpPhrases } from "./icp-phrases";
import { requireSelectedOffer } from "./offers-service";
import { campaignFieldOf, readCampaignRefs } from "./campaign-refs";
import { readSentMessage } from "./outreach-service";
import { latestPersonaResult, readPersonaSummaries, scheduleAutomaticPersonaScoring } from "./persona-service";
import { readerFeedbackOf } from "@/lib/domain/reader-feedback";
import { loadCompany } from "./research-service";
import type { Store } from "./store";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const WAITING = "Waiting for the AI. In development, ask Claude Code to process the pending AI tasks.";
const QUEUE_LIMIT = 500;

let nowOverride: (() => Date) | null = null;
/** Tests fix "now" so the freshness rule and the timestamps are deterministic. */
export function setDraftClock(fn: (() => Date) | null): void {
  nowOverride = fn;
}
export const now = (): Date => (nowOverride ? nowOverride() : new Date());
/** The server's day (UTC), as YYYY-MM-DD, from the same clock (`setDraftClock`): the follow-up service (followup-service.ts) uses it too. */
export const today = (): string => now().toISOString().slice(0, 10);

const conflict = (message: string): ApiError => new ApiError("CONFLICT", message);

/** CR-018 F4: shown when someone tries to edit an answer to a reply (fixed sentence, no text of the reply). */
const ANSWER_NOT_EDITABLE_MESSAGE = "An answer to a reply cannot be edited here. Reject it and write to the person on LinkedIn yourself, or approve it as it is.";

// ---------------------------------------------------------------------------------------------------------------------
// Audit (ids, version, format and rule numbers only: never draft text)
// ---------------------------------------------------------------------------------------------------------------------

export async function audit(ctx: ActingContext, store: Store, action: M5AuditAction | FollowUpAuditAction, target: { type: "draft" | "company"; id: string }, details: Record<string, unknown> = {}): Promise<void> {
  await store.audit({ orgId: ctx.org.id, actor: uid(ctx), action, targetType: target.type, targetId: target.id, details });
}

/** Ids and numbers only. A follow-up's rows say so (`sequence: 2`) and an answer to a reply too (`sequence: 3`); a first message's details are exactly as before. */
const draftDetails = (row: Pick<DraftRow, "company_id" | "version" | "sequence">, extra: Record<string, unknown> = {}): Record<string, unknown> => ({
  company_id: row.company_id,
  version: row.version,
  ...(row.sequence === 2 || row.sequence === 3 ? { sequence: row.sequence } : {}),
  ...extra,
});

/** The failed rules as numbers and segment positions: the only thing about a failed check that is written to the audit log. */
const failedRulesOf = (v: DraftValidation): { rule: string; segment: number | null }[] => v.failures.map((f) => ({ rule: f.rule, segment: f.segment }));

// ---------------------------------------------------------------------------------------------------------------------
// Loading
// ---------------------------------------------------------------------------------------------------------------------

/** The draft of the caller's organization, or 404 (another organization's draft is audited as CROSS_ORG_ACCESS_DENIED and looks like a missing one: NFR-SEC-2). */
async function findDraft(ctx: ActingContext, store: Store, id: string): Promise<DraftRow> {
  if (!UUID.test(id)) throw notFound();
  const row = await store.getDraft(ctx.org.id, id);
  if (row) return row;
  if (await store.existsInOtherOrg("draft", id, ctx.org.id)) {
    await store.audit({ orgId: ctx.org.id, actor: uid(ctx), action: "CROSS_ORG_ACCESS_DENIED", targetType: "draft", targetId: id });
  }
  throw notFound();
}

const NO_RESEARCH: DraftResearchSignal = { endedAt: null, injectionFlagged: false };

interface Loaded {
  row: DraftRow;
  company: DraftCompanyInfo;
  research: DraftResearchSignal;
  isNewest: boolean;
  /** CR-014: the persona-score summary of this version. Advisory: never read for a decision, and never able to fail a read (`readPersonaSummaries` does not throw). */
  persona: DraftPersonaSummary | null;
  /** CR-015: the message when this (EXPORTED) draft was marked as sent; null when it was not; undefined when it could not be read (the view then leaves `outreach` out). Never read for a decision here. */
  sent: OutreachRow | null | undefined;
  /** CR-015 phase C: the campaign that message was sent in (`null`: none; `undefined`: not read or not available, the field is left out). Never able to fail a read. */
  sentCampaign: CampaignRef | null | undefined;
  /**
   * CR-015 phase D: for a follow-up (sequence 2) the sent first message it follows: the row; `null` when there is none; `undefined` for a first message or when it could not be read
   * (the view then leaves `follow_up_to` out). Advisory: an action re-reads it strictly (`requireFollowUpNeeded`).
   */
  parent: OutreachRow | null | undefined;
}

async function loadAround(ctx: ActingContext, store: Store, row: DraftRow): Promise<Loaded> {
  const [company] = await store.getDraftCompanies(ctx.org.id, [row.company_id]);
  if (!company) throw notFound();
  const research = (await store.getDraftResearchSignals(ctx.org.id, [row.company_id])).get(row.company_id) ?? NO_RESEARCH;
  const history = await store.listCompanyDrafts(ctx.org.id, row.company_id, row.sequence); // "newest" is per company AND sequence (phase D, D2)
  const newest = history[0];
  const persona = (await readPersonaSummaries(store, ctx.org.id, [row.id])).get(row.id) ?? null;
  const sent = row.state === "EXPORTED" ? await readSentMessage(store, ctx.org.id, row.id) : null; // only an exported draft can have been marked as sent
  const sentCampaign = sent ? campaignFieldOf(await readCampaignRefs(store, ctx.org.id, [sent.campaign_id]), sent.campaign_id) : undefined;
  const parent = row.sequence === 2 && row.parent_draft_id ? await readSentMessage(store, ctx.org.id, row.parent_draft_id) : undefined;
  // CR-018 F4: an answer (sequence 3) belongs to ONE reply, not to a chain of versions: every answer is its own newest (a second reply of the same company has its own answer)
  return { row, company, research, isNewest: row.sequence === 3 ? true : !newest || newest.version <= row.version, persona, sent, sentCampaign, parent };
}

const viewOf = (ctx: SessionContext, l: Loaded): DraftView => {
  const followUpTo = l.row.sequence === 2 && l.parent !== undefined ? (l.parent === null ? null : followUpOfOutreach(l.parent)) : undefined;
  const view = toDraftView(l.row, {
    roles: ctx.roles,
    requestedByYou: l.row.requested_by !== null && l.row.requested_by === ctx.user.id,
    isNewest: l.isNewest,
    company: l.company,
    research: l.research,
    persona: l.persona,
    ...(followUpTo !== undefined ? { followUpTo } : {}),
  });
  // CR-015: Mark as sent state for the approval view (computed from the row the view shows, so a copy that has just exported the draft is already markable).
  return l.sent === undefined ? view : { ...view, outreach: draftOutreachOf({ row: l.row, company: l.company, sent: l.sent, roles: ctx.roles, userId: ctx.user.id, today: today(), campaign: l.sentCampaign }) };
};

export async function viewOfRow(ctx: SessionContext, store: Store, row: DraftRow): Promise<DraftView> {
  return viewOf(ctx, await loadAround(ctx, store, row));
}

/** The guard every action starts with: the state it works from, and the newest version only (decision 8). Plain 409s. */
function requireActionable(action: DraftAction, l: Loaded): void {
  if (!l.isNewest) throw conflict(NEWER_VERSION_MESSAGE); // an older version is history, whatever state it is in
  if (!startStatesOf(action).includes(l.row.state)) throw conflict(wrongStateMessage(action, l.row.state));
}

/**
 * CR-015 phase D: a follow-up whose first message now has a reply, a meeting or a bounce is no longer needed (decision 11): nothing about it can be edited, approved, copied or
 * exported (409 with FOLLOW_UP_NOT_NEEDED_MESSAGE); reject and reading still work. The first message's outcome is read again here, strictly (a read that fails fails the request),
 * so the answer never depends on a view that could not be read. A first message is never affected.
 */
async function requireFollowUpNeeded(ctx: ActingContext, store: Store, l: Loaded): Promise<void> {
  if (l.row.sequence !== 2 || !l.row.parent_draft_id) return;
  const parent = await store.getOutreachByDraft(ctx.org.id, l.row.parent_draft_id);
  if (parent && clearsFollowUp(parent.outcome)) throw conflict(FOLLOW_UP_NOT_NEEDED_MESSAGE);
}

// ---------------------------------------------------------------------------------------------------------------------
// Reads (all roles)
// ---------------------------------------------------------------------------------------------------------------------

/** GET /api/drafts/queue: the drafts waiting for a decision (DRAFT_READY), oldest first. Every role may read it; every action is for Reviewers. */
export async function getDraftQueue(ctx: SessionContext): Promise<DraftQueue> {
  const { store } = await getDeps();
  const org = ctx.org.id;
  const waiting = await store.listDraftsInState(org, "DRAFT_READY", QUEUE_LIMIT);
  // one live draft per company AND sequence (a first message and its follow-up may both wait): if two versions of one chain are waiting (a race), only the newest counts
  const newestOf = new Map<string, DraftRow>();
  // an answer (sequence 3) is its own chain: two replies of one company each keep their own waiting answer
  const chainKey = (r: DraftRow): string => (r.sequence === 3 ? r.id : `${r.company_id}:${r.sequence}`);
  for (const r of waiting) if (!newestOf.has(chainKey(r)) || (newestOf.get(chainKey(r))?.version ?? 0) < r.version) newestOf.set(chainKey(r), r);
  const rows = [...newestOf.values()].sort((a, b) => (a.revoked_at ?? a.created_at).localeCompare(b.revoked_at ?? b.created_at) || a.id.localeCompare(b.id));
  const ids = [...new Set(rows.map((r) => r.company_id))];
  // a follow-up whose first message has since had a reply, a meeting or a bounce is not needed any more: the queue flags it (advisory: an unreadable first message flags nothing)
  const notNeeded = new Set<string>();
  for (const r of rows) {
    if (r.sequence !== 2 || !r.parent_draft_id) continue;
    const parent = await readSentMessage(store, org, r.parent_draft_id);
    if (parent && clearsFollowUp(parent.outcome)) notNeeded.add(r.id);
  }
  const companies = new Map((await store.getDraftCompanies(org, ids)).map((c) => [c.id, c]));
  const signals = await store.getDraftResearchSignals(org, ids);
  const scores = await store.getDraftScoreSummaries(org, ids);
  const personas = await readPersonaSummaries(store, org, rows.map((r) => r.id));
  const items = rows
    .map((r) => {
      const company = companies.get(r.company_id);
      return company
        ? toQueueItem(r, { company, research: signals.get(r.company_id) ?? NO_RESEARCH, score: scores.get(r.company_id) ?? null, persona: personas.get(r.id) ?? null, ...(notNeeded.has(r.id) ? { followUpNotNeeded: true } : {}) })
        : null;
    })
    .filter((i): i is NonNullable<typeof i> => i !== null);
  return { items, counts: { all: items.length, warnings: items.filter((i) => i.flags.includes("WARNINGS")).length, de: items.filter((i) => i.flags.includes("DE_CONSENT")).length } };
}

/** GET /api/drafts/[id]: the approval view. Opening is logged; opening a draft of a company in Germany also logs that the consent box was shown (F5). */
export async function getDraft(ctx: SessionContext, id: string): Promise<DraftView> {
  const { store } = await getDeps();
  const l = await loadAround(ctx, store, await findDraft(ctx, store, id));
  await audit(ctx, store, "DRAFT_OPENED", { type: "draft", id: l.row.id }, draftDetails(l.row, { state: l.row.state }));
  if (isConsentRequired(l.company.country) && l.row.state === "DRAFT_READY") {
    await audit(ctx, store, "CONSENT_GATE_SHOWN", { type: "draft", id: l.row.id }, draftDetails(l.row));
  }
  return viewOf(ctx, l);
}

/** GET /api/companies/[id]/drafts: every version of the company's drafts: the first-message chain, then the follow-up chain (CR-015 phase D), the newest version first inside each. */
export async function getCompanyDrafts(ctx: SessionContext, companyId: string): Promise<CompanyDrafts> {
  const { store } = await getDeps();
  const company = await loadCompany(ctx, store, companyId);
  const rows = await store.listCompanyDraftChains(ctx.org.id, company.id);
  return { company_id: company.id, drafts: rows.map(toHistoryItem) };
}

// ---------------------------------------------------------------------------------------------------------------------
// Writing a draft (Researcher, Admin)
// ---------------------------------------------------------------------------------------------------------------------

type CompanyForDraft = NonNullable<Awaited<ReturnType<Store["getRunCompany"]>>>;

/** Everything a draft is written and checked from, read fresh from the database. */
export interface Material {
  selected: LeadGenContext;
  runId: string | null;
  findings: ReturnType<typeof labelledFindings>;
  /** Findings whose quote the injection scan flagged: not in the job, not citable (decision 18b). */
  leftOut: ReadonlySet<string>;
  /** A first message's job, or (with `followUp`) a follow-up job: `FollowUpJobInput` is a `DraftJobInput` with one more field. */
  job: DraftJobInput;
  vctx: DraftValidationContext;
  /** CR-015 phase D: set only for the follow-up note (sequence 2): its parent, the snapshot it may cite and what it is checked against. Absent for a first message. */
  followUp?: FollowUpExtras;
}

/** What the validator checks a draft against: a first message against the findings, a follow-up against its first message's snapshot (phase D, D5). */
const validatorFactsOfMaterial = (m: Material) => (m.followUp ? m.followUp.validatorFacts : validatorFactsOf(m.findings, m.leftOut));

/** Eligibility that needs the evidence (decision 2): a selected offer, and at least DRAFT_MIN_FACTS citable facts. Throws a plain 409 otherwise. */
async function gatherMaterial(ctx: ActingContext, store: Store, company: CompanyForDraft, readerFeedback: DraftReaderFeedback | null = null): Promise<Material> {
  const selected = await requireSelectedOffer(ctx); // 409 "choose an offer first"
  const evidence = await store.loadEvidence(ctx.org.id, company.id);
  const findings = labelledFindings(evidence.rows);
  const freshness = selected.criteria.freshness_months;
  const leftOut = instructionLikeIds(findings); // a quote that reads like an instruction is never given to the AI (decision 18b); the reviewer still sees the warning
  const facts = toDraftFacts(citableFacts(findings, today(), freshness).filter((f) => !leftOut.has(f.id)));
  if (facts.length < DRAFT_MIN_FACTS) throw conflict(NOT_ENOUGH_FACTS_MESSAGE);
  const offers = offerContextsOf(selected.offers ?? [selected.offer]);
  // draft-v2 (P-43): the ICP's pain points help the writer choose a question; they are guesses, never citable, and V4 refuses a statement that repeats one.
  const painPoints = plainIcpPhrases(selected.profile?.pain_points);
  const roles = plainIcpPhrases(selected.profile?.decision_roles);
  const companyRecord = isAutopilot(ctx) ? await store.getRunCompany(ctx.org.id, company.id) : null;
  const audienceRole = isAutopilot(ctx) ? decisionTitles(companyRecord?.employees ?? null, roles)[0] : undefined;
  const job = DraftJobInput.safeParse({
    company: { id: company.id, name: company.name, domain: company.domain, country: company.country.toUpperCase() },
    icp_version: selected.icp_version,
    facts,
    offers,
    ...(audienceRole ? { audience_role: audienceRole } : {}),
    ...(painPoints.length > 0 ? { icp: { pain_points: painPoints } } : {}),
    // draft-v3 (P-44): what readers of the version this one replaces rated lowest, when it was below High. Names and numbers only, computed by code.
    ...(readerFeedback ? { reader_feedback: readerFeedback } : {}),
  });
  if (!job.success) throw conflict("This company's record is missing something a draft needs (its name, website or country).");
  return { selected, runId: evidence.runId, findings, leftOut, job: job.data, vctx: { companyName: company.name, offers, today: today(), freshnessMonths: freshness, guesses: painPoints } };
}

/** The rules a new version must pass before it may be saved, and the plain refusal that goes with a company that is blocked or a newest version that blocks writing. */
function requireWritable(company: CompanyForDraft, newest: DraftRow | null): void {
  const refusal = companyRefusal(company.status);
  if (refusal) throw conflict(refusal);
  if (newest && !canWriteAgain(newest.state)) throw conflict(WRITE_AGAIN_REFUSAL[newest.state] ?? "A draft for this company cannot be written again right now.");
}

/**
 * Saves a settled draft (DRAFT_READY or NEEDS_RESOLUTION) as the next version of its chain (`newest` is the newest version of THE SAME company and sequence). An older DRAFT_READY
 * version is superseded: only the newest version is live. A follow-up (`m.followUp`) is saved as sequence 2 with its parent; its evidence is a subset of the parent's snapshot.
 */
export async function saveWritten(ctx: ActingContext, store: Store, m: Material, newest: DraftRow | null, proposal: DraftProposal, validation: DraftValidation, attempts: number): Promise<DraftRow> {
  const state: DraftState = validation.passed ? "DRAFT_READY" : "NEEDS_RESOLUTION";
  const saved = await store.insertDraft(ctx.org.id, {
    id: randomUUID(),
    company_id: m.job.company.id,
    version: (newest?.version ?? 0) + 1,
    sequence: m.followUp ? 2 : 1,
    parent_draft_id: m.followUp ? m.followUp.parentDraftId : null,
    subject: proposal.subject,
    segments: proposal.segments,
    validator_result: validation,
    evidence: m.followUp ? evidenceSubset(proposal, m.followUp.snapshot) : evidenceOf(proposal, m.findings),
    state,
    requested_by: uid(ctx),
  });
  if (!saved.ok) throw conflict("Another draft for this company was written at the same moment. Open the newest version.");
  // The month's draft count (usage_counters 'drafts', CR-018): every saved version counts, whoever asked. The limit is checked when a new draft is ASKED for (requireRoom / the Autopilot's place), never here, so a draft already started is saved.
  try {
    await store.incrementUsage(ctx.org.id, usagePeriod(now()), "drafts");
  } catch {
    // the count is bookkeeping: a failure here never fails a draft that was saved (no log line: this file has none; the store already logged the database error code)
  }
  // The version this one replaces leaves the queue. EDITED means "replaced by a newer version" (the screens say "Replaced"), here and after an edit.
  if (newest && newest.state === "DRAFT_READY") await store.transitionDraft(ctx.org.id, newest.id, ["DRAFT_READY"], "EDITED");
  if (validation.passed) {
    await audit(ctx, store, "DRAFT_VALID", { type: "draft", id: saved.row.id }, draftDetails(saved.row, { attempts }));
    // CR-014: the first persona scoring of this version starts by itself. Fire and forget: it never throws, never waits, and never changes the draft or the answer.
    scheduleAutomaticPersonaScoring({ ctx, store, row: saved.row, companyDomain: m.job.company.domain });
  }
  return saved.row;
}

/** What `writeAndCheck` gives back: the development queue took the task, or a checked proposal and the number of attempts it took. */
export type Written = { pending: GenerateDraftPending } | { proposal: DraftProposal; validation: DraftValidation; attempts: number };

/**
 * The write-and-check loop of a first message AND of a follow-up (the same code, so the one regeneration and the audit rows are the same): ask the AI, check the answer with the
 * rules (V1 to V6, and V7 for a follow-up through `m.vctx.followUp`), and on a failure ask once more with the plain reasons. At most DRAFT_MAX_ATTEMPTS asks. Nothing is saved here.
 */
export async function writeAndCheck(ctx: ActingContext, store: Store, m: Material, ai: DraftAi, companyId: string): Promise<Written> {
  const facts = validatorFactsOfMaterial(m);
  const extra = m.followUp ? { sequence: 2 } : {};
  let previous: DraftRuleFailure[] | undefined;
  let proposal: DraftProposal | null = null;
  let validation: DraftValidation | null = null;
  for (let attempt = 1; attempt <= DRAFT_MAX_ATTEMPTS; attempt += 1) {
    try {
      proposal = await ai.generate(m.job, previous);
    } catch (e) {
      if (e instanceof AiTaskPending) return { pending: { status: "waiting_for_ai", task_id: e.taskId, message: WAITING } }; // development queue: nothing is saved yet
      // No log line of my own. Anything else goes to the shared handler (`handle` in http.ts), which logs the error KIND only and answers 500 with a fixed sentence:
      // an error message from the AI box may hold text it was asked about, so it never reaches a log or a response.
      throw e;
    }
    validation = validateDraft(proposal, facts, m.vctx);
    if (validation.passed) break;
    await audit(ctx, store, "DRAFT_INVALID", { type: "company", id: companyId }, { company_id: companyId, ...extra, attempt, rules: failedRulesOf(validation) });
    previous = validation.failures;
  }
  if (!proposal || !validation) throw new ApiError("INTERNAL", "Something went wrong. Please try again.");
  return { proposal, validation, attempts: validation.passed ? 1 + (previous ? 1 : 0) : DRAFT_MAX_ATTEMPTS };
}

/**
 * The write step of a first message, shared by a person's request (`requestDraft`) and by the Autopilot (draft-autopilot.ts, through `writeFirstDraft`): the saved row, or the development
 * queue's "pending". Nothing about WHO asked is decided here: `ctx` is a person or the system, and every row records `uid(ctx)`.
 */
async function requestDraftRow(ctx: ActingContext, store: Store, companyId: string, beforeAsk?: () => Promise<boolean>): Promise<{ pending: GenerateDraftPending } | { row: DraftRow } | { declined: true }> {
  const company = await loadCompany(ctx, store, companyId);
  const newest = (await store.listCompanyDrafts(ctx.org.id, company.id, 1))[0] ?? null;
  requireWritable(company, newest);
  // P-44: a new version learns which of the four reader questions the version it replaces scored lowest. Advisory: no score, no feedback, same draft.
  const readerFeedback = newest ? readerFeedbackOf(await latestPersonaResult(store, ctx.org.id, newest.id), newest.version) : null;
  const m = await gatherMaterial(ctx, store, company, readerFeedback);
  // Eligibility passed. From here on the AI is asked; before this point nothing was written and nothing was asked of it. The Autopilot spends one of its daily places exactly here (`beforeAsk`),
  // so a company that cannot be written for (too few facts, blocked) costs it nothing and never holds up the next one.
  if (beforeAsk) {
    if (!(await beforeAsk())) return { declined: true };
  } else {
    await requireRoom(store, askerOf(ctx), "drafts", { at: now() }); // M6 (FR-CAP-2): a person's new draft is refused at the month's limit (CAP_REACHED); work already started finishes
  }
  let activity: Awaited<ReturnType<typeof prepareActivityForDraft>> | null = null;
  if (isAutopilot(ctx)) {
    const at = now();
    const contact = await contactForDraft(store, ctx.org.id, { company_id: company.id, sequence: 1, parent_draft_id: null, reply_to_id: null }, at);
    const review = await loadPublicDecisionMakerActivity(ctx.org.id, company, contact, at);
    activity = await prepareActivityForDraft(m.selected, company, m.job.facts, review);
    if (activity.topics.length) m.job.professional_topics = activity.topics;
  }
  const ai = resolveDraftAi({ orgId: ctx.org.id, userId: uid(ctx) ?? "automatic", companyId: company.id, companyDomain: company.domain, icpVersion: m.selected.icp_version, runId: m.runId, today: today() });
  await audit(ctx, store, "DRAFT_REQUESTED", { type: "company", id: company.id }, {
    company_id: company.id,
    icp_version: m.selected.icp_version,
    facts: m.job.facts.length,
    ...(activity ? { linkedin_activity: activity.audit } : {}),
    ...(m.leftOut.size > 0 ? { facts_left_out_instruction_like: m.leftOut.size } : {}),
    ...(newest ? { previous_version: newest.version } : {}),
    ...(readerFeedback ? { reader_feedback: readerFeedback.weak.map((w) => w.criterion) } : {}),
  });

  const written = await writeAndCheck(ctx, store, m, ai, company.id);
  if ("pending" in written) return { pending: written.pending };
  return { row: await saveWritten(ctx, store, m, newest, written.proposal, written.validation, written.attempts) };
}

/** POST /api/drafts/generate. 201 with the draft (READY, or NEEDS_RESOLUTION after two failed checks), or 202 "waiting_for_ai" through the development queue (CR-004). */
export async function requestDraft(ctx: SessionContext, input: GenerateDraftInput): Promise<DraftView | GenerateDraftPending> {
  const { store } = await getDeps();
  const written = await requestDraftRow(ctx, store, input.company_id);
  if ("pending" in written) return written.pending;
  if ("declined" in written) throw new ApiError("INTERNAL", "Something went wrong. Please try again."); // not reachable: a person's request passes no `beforeAsk`
  return viewOfRow(ctx, store, written.row);
}

/** The Autopilot's first message (CR-018): the same steps as a person's request, with no person. The saved row (DRAFT_READY, or NEEDS_RESOLUTION after two failed checks), or "pending" (development queue). */
export async function writeFirstDraft(ctx: ActingContext, companyId: string, beforeAsk?: () => Promise<boolean>): Promise<{ pending: GenerateDraftPending } | { row: DraftRow } | { declined: true }> {
  const { store } = await getDeps();
  return requestDraftRow(ctx, store, companyId, beforeAsk);
}

// ---------------------------------------------------------------------------------------------------------------------
// The development queue: GET /api/drafts/generate/[taskId]
// ---------------------------------------------------------------------------------------------------------------------

const finalizing = new Set<string>();

/**
 * The material of a development-queue follow-up task, built again from the database like a first message's (the answer is checked against what is true NOW): the sent first message
 * and its draft must still exist for this company and still be eligible (an outcome that now ends the conversation is a plain CONFLICT), then the snapshot facts as at request time.
 */
async function followUpMaterialOfTask(ctx: ActingContext, store: Store, company: CompanyForDraft, context: DraftTaskContext): Promise<Material> {
  const outreach = context.outreach_id ? await store.getOutreach(ctx.org.id, context.outreach_id) : null;
  const parent = outreach ? await store.getDraft(ctx.org.id, outreach.draft_id) : null;
  if (!outreach || !parent || parent.sequence !== 1 || parent.id !== context.parent_draft_id || outreach.company_id !== company.id) throw conflict("The first message of this follow-up no longer exists.");
  return gatherFollowUpMaterial(ctx, store, { company, parent, outreach, today: today() });
}

const reasonsText = (failures: readonly DraftRuleFailure[]): string => `The draft broke these rules. Write the message again and fix every one: ${failures.map(formatDraftFailure).join(" ")}`;

/**
 * GET /api/drafts/generate/[taskId] (Researcher, Admin; development queue only). Checks whether Claude Code has written the answer; if so, checks it with
 * the SAME code as production. The first answer that breaks a rule is sent back with the reasons (the one regeneration); a second one ends in NEEDS_RESOLUTION.
 * Another organization's task is 404 (NFR-SEC-2).
 */
export async function getDraftTask(ctx: SessionContext, taskId: string): Promise<DraftTaskStatus> {
  const { store } = await getDeps();
  const settled = await settleDraftTask(ctx, taskId);
  return "row" in settled ? { status: "done", draft: await viewOfRow(ctx, store, settled.row) } : settled.status;
}

/** What settling a development-queue draft task came to: the saved row, or the status to show (still waiting, failed). */
type SettledDraftTask = { row: DraftRow } | { status: DraftTaskStatus };

/**
 * The Autopilot's side of the development queue (CR-018): the system has no signed-in page to poll, so each tick settles the tasks it asked for itself, with the SAME code and the same checks a
 * person's page runs (the answer is verified against the facts read again, one regeneration, then NEEDS_RESOLUTION). Another organization's task is 404. Returns the saved row, or "waiting" / "failed".
 */
export async function settleDraftTaskForAutopilot(ctx: ActingContext, taskId: string): Promise<{ row: DraftRow } | "waiting" | "failed"> {
  const settled = await settleDraftTask(ctx, taskId);
  if ("row" in settled) return settled;
  return settled.status.status === "waiting_for_ai" ? "waiting" : "failed";
}

async function settleDraftTask(ctx: ActingContext, taskId: string): Promise<SettledDraftTask> {
  const { store } = await getDeps();
  let root: string;
  try {
    root = queueRoot();
  } catch {
    throw notFound(); // the queue does not exist in production
  }
  const task = readTask(root, taskId);
  if (!task || task.kind !== "draft" || !task.draft) throw notFound();
  if (task.org_id !== ctx.org.id) {
    await store.audit({ orgId: ctx.org.id, actor: uid(ctx), action: "CROSS_ORG_ACCESS_DENIED", targetType: "ai_task", targetId: taskId });
    throw notFound();
  }
  const context = task.draft;
  const isFollowUp = context.sequence === 2; // CR-015 phase D: the follow-up note's task (kind stays "draft")
  const pending = (): SettledDraftTask => {
    const fresh = readTask(root, task.id) ?? task; // re-read: a rejected answer has just updated the task
    return { status: { status: "waiting_for_ai", task_id: task.id, message: WAITING, ...(fresh.last_error ? { last_error: fresh.last_error } : {}) } };
  };
  const fail = (code: string, message: string): SettledDraftTask => {
    updateTask(root, task.id, { status: "failed", failure: { code, message } });
    return { status: { status: "failed", error: { code, message } } };
  };

  if (task.status === "failed" && task.failure) return { status: { status: "failed", error: task.failure } };
  if (task.status === "done" && task.draft_finalized) {
    const row = await store.getDraft(ctx.org.id, task.draft_finalized.draft_id);
    return row ? { row } : { status: { status: "failed", error: { code: "NOT_FOUND", message: "This draft no longer exists." } } };
  }

  let raw: unknown;
  try {
    raw = readResult(root, task.id);
  } catch {
    rejectResult(root, task.id, "The result file is not valid JSON");
    return pending();
  }
  if (raw === null) return pending();

  // The world may have moved while the task waited. A draft is never saved for a company that is blocked now, was researched again, or has a newer draft.
  const company = await store.getRunCompany(ctx.org.id, context.company_id);
  if (!company) return fail("NOT_FOUND", "This company no longer exists.");
  const newest = (await store.listCompanyDrafts(ctx.org.id, company.id, isFollowUp ? 2 : 1))[0] ?? null;
  const refusal = isFollowUp ? (isCompanyBlocked(company.status) ? FOLLOW_UP_BLOCKED_MESSAGE : null) : companyRefusal(company.status);
  if (refusal) return fail("CONFLICT", refusal);
  if (newest && (newest.created_at > task.created_at || !canWriteAgain(newest.state))) return fail("CONFLICT", "This company's draft changed while the new one was being written, so this answer was not used. Write the draft again if you still want one.");
  if (finalizing.has(task.id)) return pending();
  finalizing.add(task.id);
  try {
    let m: Material;
    try {
      m = isFollowUp ? await followUpMaterialOfTask(ctx, store, company, context) : await gatherMaterial(ctx, store, company);
    } catch (e) {
      if (e instanceof ApiError && e.code === "CONFLICT") return fail("CONFLICT", e.message);
      throw e;
    }
    if (m.selected.icp_version !== context.icp_version) return fail("CONFLICT", "Your ICP or offer changed while the draft was being written. Write the draft again.");
    // A follow-up's facts are its first message's snapshot, so research run it started from does not matter (a newer run is read only to check the snapshot again).
    if (!isFollowUp && m.runId !== context.run_id) return fail("CONFLICT", "The company was researched again while the draft was being written. Write the draft again.");

    let proposal: DraftProposal;
    try {
      proposal = parseDraftAnswer(raw);
    } catch (e) {
      rejectResult(root, task.id, e instanceof DraftShapeError ? e.message : "The answer was not valid");
      return pending();
    }
    const started = Date.now();
    const validation = validateDraft(proposal, validatorFactsOfMaterial(m), m.vctx);
    const invalid = (task.draft_invalid ?? 0) + (validation.passed ? 0 : 1);
    if (!validation.passed) {
      await audit(ctx, store, "DRAFT_INVALID", { type: "company", id: company.id }, { company_id: company.id, ...(isFollowUp ? { sequence: 2 } : {}), attempt: invalid, rules: failedRulesOf(validation) });
      if (invalid < DRAFT_MAX_ATTEMPTS) {
        updateTask(root, task.id, { draft_invalid: invalid });
        rejectResult(root, task.id, reasonsText(validation.failures)); // the one regeneration: the reasons go back to whoever writes the answer file
        return pending();
      }
    }
    const row = await saveWritten(ctx, store, m, newest, proposal, validation, validation.passed ? invalid + 1 : DRAFT_MAX_ATTEMPTS);
    updateTask(root, task.id, { status: "done", draft_invalid: invalid, draft_finalized: { draft_id: row.id, state: row.state, at: now().toISOString() } });
    logEvent(root, { event: "task_finalized", task: task.id, kind: "draft", state: row.state, verify_ms: Date.now() - started });
    return { row };
  } finally {
    finalizing.delete(task.id);
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// Edit (Reviewer, Admin)
// ---------------------------------------------------------------------------------------------------------------------

/** The failures of a refused edit as per-field messages (the field names follow the request body: `subject`, `segments.<index>`), plain words, no draft text. */
function failureFields(failures: readonly DraftRuleFailure[]): Record<string, string> {
  const fields: Record<string, string> = {};
  for (const f of failures) {
    const key = f.segment === null ? "subject" : `segments.${f.segment}`;
    fields[key] = fields[key] ? `${fields[key]} ${formatDraftFailure(f)}` : formatDraftFailure(f);
  }
  return fields;
}

/**
 * PUT /api/drafts/[id]. An edit makes a NEW version. It is checked with the same six rules BEFORE anything is saved; an edit that fails is refused with the plain reasons
 * and saves nothing, so an invalid draft never exists. The edit may cite only facts of the draft's own evidence. The server sets the version and the footer.
 */
export async function editDraft(ctx: SessionContext, id: string, input: EditDraftInput): Promise<DraftView> {
  const { store } = await getDeps();
  const l = await loadAround(ctx, store, await findDraft(ctx, store, id));
  // CR-018 F4: an answer to a reply is checked by the answer rules (A1 to A10), which a person's edit could not meet the same way: it is approved as it is, rejected, or written by hand on LinkedIn
  if (l.row.sequence === 3) throw conflict(ANSWER_NOT_EDITABLE_MESSAGE);
  requireActionable("edit", l);
  await requireFollowUpNeeded(ctx, store, l);

  const segments = input.segments.map((s) => ({ ...s, text: s.text.trim() }));
  const blank = segments.findIndex((s) => s.text === "");
  if (blank >= 0) throw new ApiError("VALIDATION_FAILED", "Some fields are missing or invalid.", { [`segments.${blank}`]: "A sentence cannot be empty." });
  const proposal: DraftProposal = { subject: input.subject, segments };

  const selected = await requireSelectedOffer(ctx); // the sender may only say what the selected offer says
  const evidence = await store.loadEvidence(ctx.org.id, l.row.company_id);
  const isFollowUp = l.row.sequence === 2; // phase D: a follow-up is edited against its own snapshot and also needs V7
  const current = labelledFindings(evidence.rows);
  const facts = isFollowUp ? followUpValidatorFacts(l.row.evidence, current) : validatorFactsForEdit(l.row.evidence, current);
  const validation = validateDraft(proposal, facts, {
    companyName: l.company.name,
    offers: offerContextsOf(selected.offers ?? [selected.offer]),
    today: today(),
    freshnessMonths: selected.criteria.freshness_months,
    guesses: plainIcpPhrases(selected.profile?.pain_points),
    ...(isFollowUp ? { followUp: true } : {}),
  });
  if (!validation.passed) {
    await audit(ctx, store, "DRAFT_INVALID", { type: "draft", id: l.row.id }, draftDetails(l.row, { source: "edit", rules: failedRulesOf(validation) }));
    throw new ApiError("VALIDATION_FAILED", "This edit breaks the rules below, so it was not saved. Fix the sentences and try again.", failureFields(validation.failures));
  }

  const saved = await store.createEditedVersion(ctx.org.id, l.row.id, {
    id: randomUUID(),
    subject: proposal.subject,
    segments: proposal.segments,
    validator_result: validation,
    evidence: evidenceSubset(proposal, l.row.evidence),
    requested_by: ctx.user.id,
  });
  if (!saved.ok) throw conflict("This draft changed while you were editing it. Open the newest version.");
  await audit(ctx, store, "DRAFT_EDITED", { type: "draft", id: l.row.id }, draftDetails(l.row, { new_draft_id: saved.row.id, new_version: saved.row.version }));
  await audit(ctx, store, "DRAFT_VALID", { type: "draft", id: saved.row.id }, draftDetails(saved.row, { source: "edit" }));
  scheduleAutomaticPersonaScoring({ ctx, store, row: saved.row, companyDomain: l.company.domain }); // CR-014: the new version is scored again, by itself (fire and forget)
  return viewOfRow(ctx, store, saved.row);
}

// ---------------------------------------------------------------------------------------------------------------------
// Approve, reject, revoke (Reviewer, Admin)
// ---------------------------------------------------------------------------------------------------------------------

const changedWhileDeciding = (): ApiError => conflict("This draft changed while you were deciding. Open it again to see where it stands.");

/**
 * What the shared approval step records (CR-018). A person's approval is `{ by: <their id>, via: null, consentConfirmed }` (`approveDraft` below: `approved_via` stays null). The only other
 * caller is the Autopilot's gate (draft-autopilot.ts, `releaseDraftByAutopilot`), which passes no approver; this step then refuses a company in Germany, because the system never confirms consent.
 */
export interface ApprovalRecord {
  by: string | null;
  via: ApprovedVia | null;
  consentConfirmed: boolean;
}

/**
 * The ONE place a draft moves from DRAFT_READY to APPROVED: the same eligibility for a person and for the system (the newest version in the right state, a follow-up still needed, a company
 * that is not on hold or blocked, the consent rule for Germany), then a compare-and-set transition. Returns the moved row and what was loaded; the caller makes the answer.
 */
export async function approveLoaded(ctx: ActingContext, store: Store, id: string, record: ApprovalRecord): Promise<{ moved: DraftRow; l: Loaded }> {
  const l = await loadAround(ctx, store, await findDraft(ctx, store, id));
  requireActionable("approve", l);
  await requireFollowUpNeeded(ctx, store, l);
  if (isCompanyBlocked(l.company.status)) throw conflict(APPROVE_BLOCKED_MESSAGE);
  const needsConsent = isConsentRequired(l.company.country);
  if (needsConsent && record.by === null) throw conflict(CONSENT_REQUIRED_MESSAGE); // the system never confirms consent: a company in Germany needs a person
  if (needsConsent && !record.consentConfirmed) {
    await audit(ctx, store, "CONSENT_MISSING", { type: "draft", id: l.row.id }, draftDetails(l.row));
    throw conflict(CONSENT_REQUIRED_MESSAGE);
  }
  const at = now().toISOString();
  const moved = await store.transitionDraft(ctx.org.id, l.row.id, ["DRAFT_READY"], "APPROVED", {
    approved_by: record.by,
    approved_at: at,
    ...(record.via ? { approved_via: record.via } : {}),
    ...(needsConsent ? { consent_confirmed_by: record.by, consent_confirmed_at: at } : {}),
  });
  if (!moved) throw changedWhileDeciding();
  const selfApproved = l.row.requested_by !== null && l.row.requested_by === record.by;
  await audit(ctx, store, "DRAFT_APPROVED", { type: "draft", id: l.row.id }, draftDetails(l.row, { fact_ids: l.row.evidence.map((e) => e.fact_id), self_approved: selfApproved, consent_confirmed: needsConsent, ...(record.via ? { approved_via: record.via } : {}) }));
  return { moved, l };
}

/**
 * POST /api/drafts/[id]/approve. One draft, one person, one click: there is no bulk approve. A company in Germany needs `consent_confirmed: true` (F5). A Reviewer may approve a draft
 * they requested; the audit row says so (F8). Stores who approved and when. (While the Autopilot is on for the organization, the system approves too, one draft at a time, through the gate in
 * draft-autopilot.ts; with it off, which is the default, nothing approves by itself.)
 */
export async function approveDraft(ctx: SessionContext, id: string, input: ApproveDraftInput): Promise<DraftView> {
  const { store } = await getDeps();
  const { moved, l } = await approveLoaded(ctx, store, id, { by: ctx.user.id, via: null, consentConfirmed: input.consent_confirmed === true });
  return viewOf(ctx, { ...l, row: moved });
}

/** POST /api/drafts/[id]/reject. Asks for a reason, which is stored with the draft (never in the audit log). */
export async function rejectDraft(ctx: SessionContext, id: string, input: RejectDraftInput): Promise<DraftView> {
  const { store } = await getDeps();
  const l = await loadAround(ctx, store, await findDraft(ctx, store, id));
  requireActionable("reject", l);
  const moved = await store.transitionDraft(ctx.org.id, l.row.id, ["DRAFT_READY"], "REJECTED", { rejection_reason: input.reason, rejected_by: ctx.user.id, rejected_at: now().toISOString() });
  if (!moved) throw changedWhileDeciding();
  await audit(ctx, store, "DRAFT_REJECTED", { type: "draft", id: l.row.id }, draftDetails(l.row));
  return viewOf(ctx, { ...l, row: moved });
}

/** POST /api/drafts/[id]/revoke. Only while APPROVED (before the first copy or export): APPROVED to REVOKED to DRAFT_READY, the approval and the consent confirmation are cleared. */
export async function revokeDraft(ctx: SessionContext, id: string): Promise<DraftView> {
  const { store } = await getDeps();
  const l = await loadAround(ctx, store, await findDraft(ctx, store, id));
  requireActionable("revoke", l);
  const revoked = await store.transitionDraft(ctx.org.id, l.row.id, ["APPROVED"], "REVOKED", { revoked_at: now().toISOString() });
  if (!revoked) throw changedWhileDeciding();
  const back = await store.transitionDraft(ctx.org.id, l.row.id, ["REVOKED"], "DRAFT_READY", { approved_by: null, approved_at: null, approved_via: null, consent_confirmed_by: null, consent_confirmed_at: null });
  await audit(ctx, store, "DRAFT_REVOKED", { type: "draft", id: l.row.id }, draftDetails(l.row));
  return viewOf(ctx, { ...l, row: back ?? revoked });
}

// ---------------------------------------------------------------------------------------------------------------------
// Copy and export (Reviewer, Admin)
// ---------------------------------------------------------------------------------------------------------------------

const BLOCKED_COPY_MESSAGE = "This company is on hold or blocked, so nothing can be copied or exported. Release the hold first.";

/**
 * POST /api/drafts/[id]/copy. Returns the text to put on the clipboard: email = subject, message and the footer reminder; LinkedIn = the message only.
 * The first copy of an APPROVED draft moves it to EXPORTED; copying an EXPORTED draft again is allowed. Every copy is logged (decision 12).
 */
export async function copyDraft(ctx: SessionContext, id: string, input: CopyDraftInput): Promise<CopyDraftResponse> {
  const { store } = await getDeps();
  const l = await loadAround(ctx, store, await findDraft(ctx, store, id));
  requireActionable("copy", l);
  await requireFollowUpNeeded(ctx, store, l);
  if (isCompanyBlocked(l.company.status)) throw conflict(BLOCKED_COPY_MESSAGE);
  let row = l.row;
  const first = row.state === "APPROVED";
  if (first) {
    const moved = await store.transitionDraft(ctx.org.id, row.id, ["APPROVED"], "EXPORTED", { exported_at: now().toISOString() });
    if (moved) row = moved;
    else {
      const again = await store.getDraft(ctx.org.id, row.id); // someone copied it a moment ago: copying an exported draft is allowed
      if (!again || !COPYABLE_STATES.includes(again.state)) throw changedWhileDeciding();
      row = again;
    }
  }
  await audit(ctx, store, "DRAFT_COPIED", { type: "draft", id: row.id }, draftDetails(row, { format: input.format, first_copy: first }));
  const text = input.format === "email" ? emailCopyText(row) : linkedinCopyText(row);
  return { format: input.format, text, draft: viewOf(ctx, { ...l, row }) };
}

export interface DraftsExport {
  csv: string;
  filename: string;
  count: number;
}

/**
 * POST /api/drafts/export. A CSV of the chosen APPROVED (or already EXPORTED) drafts of THIS organization. All or nothing: an id that is not in this organization is 404
 * (never revealing another organization's draft), an id in a wrong state is 409, and nothing is exported then. Each draft in it becomes EXPORTED and is logged.
 * Not a bulk approve: nothing is approved here.
 */
export async function exportDrafts(ctx: SessionContext, input: ExportDraftsInput): Promise<DraftsExport> {
  const { store } = await getDeps();
  const ids = [...new Set(input.draft_ids)];
  const loaded: Loaded[] = [];
  for (const id of ids) loaded.push(await loadAround(ctx, store, await findDraft(ctx, store, id)));
  for (const l of loaded) {
    requireActionable("export", l);
    await requireFollowUpNeeded(ctx, store, l);
    if (isCompanyBlocked(l.company.status)) throw conflict(BLOCKED_COPY_MESSAGE);
  }
  const wasApproved = new Set(loaded.filter((l) => l.row.state === "APPROVED").map((l) => l.row.id));
  const exported = await store.exportDrafts(ctx.org.id, ids, now().toISOString());
  if (!exported) throw conflict("One of these drafts changed while the export was being made, so nothing was exported. Check the drafts and try again.");
  for (const row of exported) {
    await audit(ctx, store, "DRAFT_EXPORTED", { type: "draft", id: row.id }, draftDetails(row, { format: "csv", first_export: wasApproved.has(row.id), count: exported.length }));
  }
  const companies = new Map(loaded.map((l) => [l.company.id, l.company]));
  const csv = buildDraftsCsv(exported.map((row) => ({ row, company: companies.get(row.company_id) ?? { name: "", domain: "", country: "" } })));
  return { csv, filename: csvFilename(now()), count: exported.length };
}
