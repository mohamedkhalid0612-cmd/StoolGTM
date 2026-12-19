/**
 * Persona scoring of a drafted message (CR-014, owner request 2026-12-11, decision P-42; project-docs/cr014-persona-scoring.md; contract lib/contracts/persona-score.ts).
 * Five AI "likely readers" at the prospect company each rate ONE draft version, so the Reviewer sees a confidence band beside the draft before deciding.
 *
 * ADVISORY, never a gate. Nothing here changes a draft: no function in this file writes to `drafts`, moves a state, edits a text, blocks Approve, picks between
 * drafts or sends anything. A scoring that is pending, failed or Low leaves Approve, Edit, Reject, Copy and Export exactly as they were.
 *
 * The model proposes, code decides. The AI returns five reader profiles, whole-number ratings and one comment each. The shape is checked by code
 * (`parsePersonaAnswer`), and EVERY number a person sees (a reader's 0 to 100 score, the overall score, the lowest score and the band) is computed here by
 * `computePersonaResult` from the ratings. A score, band or number the AI adds on its own is dropped by the parser and never used.
 *
 * Company level only. The AI is given the facts the draft CITES (verified or registry, injection-flagged quotes dropped, as for the draft job), the company's
 * name, domain and country, the selected offers, and the ICP's roles, pain points and objections as short plain strings: never a named person, never contact data.
 *
 * Draft text, quotes, a reader's words and the AI's answer are untrusted data: they are stored and returned as text and NEVER put into an audit event, a log
 * line or an error. Audit details hold ids, the draft version, the attempt number, the automatic flag, the band and the overall number only.
 */
import { randomUUID } from "node:crypto";
import { after } from "next/server";
import {
  canScorePersonas,
  computePersonaResult,
  DraftFact,
  PERSONA_LOW_WARNING,
  PERSONA_SCORE_LABEL,
  PERSONA_SCORE_MAX_PER_VERSION,
  PersonaJobInput,
  PersonaScoreResult,
  type DraftPersonaSummary,
  type DraftSegment,
  type DraftState,
  type PersonaAssessment,
  type PersonaScorePending,
  type PersonaScoreProposal,
  type PersonaScoreState,
  type PersonaScoreView,
  type PersonaTaskStatus,
  type Role,
} from "@/lib/contracts";
import { NEWER_VERSION_MESSAGE } from "@/lib/domain/draft-states";
import { instructionLikeIds, offerContextsOf, type DraftCompanyInfo, type DraftRow } from "@/lib/domain/draft-facts";
import { emailsIn } from "@/lib/domain/draft-validator";
import { uid, type ActingContext } from "./actor";
import { getDeps } from "./deps";
import { plainIcpPhrases } from "./icp-phrases";
import { logEvent, queueRoot, readResult, readTask, rejectResult, updateTask } from "./dev-ai-queue";
import { ApiError, notFound } from "./errors";
import { requireSelectedOffer } from "./offers-service";
import { recomputeBand } from "@/lib/domain/draft-gate";
import { resolvePersonaAi, type PersonaAi, type PersonaRequestContext } from "./persona-ai";
import { AiTaskPending, parsePersonaAnswer, PERSONA_PROMPT_VERSION, PersonaShapeError } from "./persona-seam";
import type { PersonaScoreRow } from "./persona-store";
import type { Store } from "./store";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const WAITING = "Waiting for the AI. In development, ask Claude Code to process the pending AI tasks.";

/** Roles that may ask for a scoring (design section 5). Admin counts as every role. Every role that can read the draft may read the score. */
export const PERSONA_SCORER_ROLES: readonly Role[] = ["researcher", "reviewer"];

/** A scoring that has no queue task and is still PENDING after this long was lost (the server stopped mid-way): it is ended as FAILED so a new one can be asked for. */
export const PERSONA_STALE_PENDING_MS = 10 * 60 * 1000;

let nowOverride: (() => Date) | null = null;
/** Tests fix "now" so the stale-pending rule and the timestamps are deterministic. */
export function setPersonaClock(fn: (() => Date) | null): void {
  nowOverride = fn;
}
const now = (): Date => (nowOverride ? nowOverride() : new Date());

const conflict = (message: string): ApiError => new ApiError("CONFLICT", message);

// ---------------------------------------------------------------------------------------------------------------------
// Plain words (everything a person reads; never any draft text or answer text)
// ---------------------------------------------------------------------------------------------------------------------

const ALREADY_RUNNING = "A scoring of this draft is already running. Wait for it to finish.";
const ANSWER_NOT_SCORED = "An answer to a reply is not scored by the likely readers. It is checked by its own rules."; // CR-018 F4: a sequence 3 draft
const JUST_STARTED = "A scoring of this draft was just started. Open the draft to see it.";
const LIMIT_REACHED = `This version of the draft has already been scored ${PERSONA_SCORE_MAX_PER_VERSION} times, which is the most allowed. Edit the draft to get a new version: it is scored again.`;
const NO_FACTS = "This draft cites no verified facts that can be shown to the likely readers, so it cannot be scored.";
const RECORD_INCOMPLETE = "This company's record is missing something a scoring needs (its name, website or country).";
const SHAPE_FAILURE = "The AI's answer could not be used, so this try produced no score. The draft is not affected. You can ask for a new score.";
const AI_FAILURE = "The AI could not score this draft right now. The draft is not affected. You can try again.";
const LOST_FAILURE = "This scoring did not finish. The draft is not affected. You can ask for a new score.";
const CHANGED_FAILURE = "This draft changed while the scoring was waiting, so the answer was not used. The draft is not affected.";
const SETUP_CHANGED_FAILURE = "Your ICP or offer changed while the scoring was waiting, so the answer was not used. The draft is not affected.";
const UNREADABLE_FAILURE = "This score could not be read. The draft is not affected. You can ask for a new score.";

const NOT_SCOREABLE: Partial<Record<DraftState, string>> = {
  NEEDS_RESOLUTION: "This draft failed the checks twice, so it is not scored. A draft is scored only after it passes every check.",
  REJECTED: "This draft was rejected, so it is not scored.",
  VOIDED: "This draft was cancelled because the company is now blocked, so it is not scored.",
  EXPORTED: "This draft was already copied or exported, so it is not scored.",
  REVOKED: "This draft's approval was withdrawn and it is being put back in the queue, so it is not scored just now.",
  SENT: "This draft was already sent, so it is not scored.",
};
const notScoreableMessage = (state: DraftState): string => NOT_SCOREABLE[state] ?? "This draft is not ready to be scored. Only a draft that passed every check is scored.";

// ---------------------------------------------------------------------------------------------------------------------
// Logging (error KIND only, never a message: an AI error may hold text it was asked about)
// ---------------------------------------------------------------------------------------------------------------------

const kindOf = (e: unknown): string => (e instanceof ApiError ? `${e.name}:${e.code}` : e instanceof Error ? e.name : "unknown");
let notConfiguredLogged = false;

function logBackground(e: unknown, what: string): void {
  if (e instanceof ApiError && e.code === "AI_NOT_CONFIGURED") {
    if (notConfiguredLogged) return; // expected on a server without an AI: said once
    notConfiguredLogged = true;
  }
  console.warn(`Persona scoring ${what}: ${kindOf(e)}`);
}

// ---------------------------------------------------------------------------------------------------------------------
// Audit (ids, version, attempt, automatic flag, band and overall only)
// ---------------------------------------------------------------------------------------------------------------------

type PersonaAudit = "PERSONA_SCORE_REQUESTED" | "PERSONA_SCORE_READY" | "PERSONA_SCORE_FAILED";

async function audit(ctx: ActingContext, store: Store, action: PersonaAudit, row: Pick<DraftRow, "id" | "company_id" | "version">, a: Pick<PersonaScoreRow, "id" | "attempt" | "automatic">, extra: Record<string, unknown> = {}): Promise<void> {
  await store.audit({
    orgId: ctx.org.id,
    actor: uid(ctx),
    action,
    targetType: "draft",
    targetId: row.id,
    details: { company_id: row.company_id, draft_version: row.version, attempt: a.attempt, attempt_id: a.id, automatic: a.automatic, ...extra },
  });
}

// ---------------------------------------------------------------------------------------------------------------------
// Attempts to a view
// ---------------------------------------------------------------------------------------------------------------------

const iso = (s: string): string => new Date(s).toISOString();

/** An attempt as the person sees it: a READY row whose stored result cannot be read counts as FAILED (a score is never invented). */
function stateOf(a: PersonaScoreRow): PersonaScoreState {
  if (a.state === "READY" && !a.result) return "FAILED";
  return a.state;
}

const lastReadyOf = (attempts: readonly PersonaScoreRow[]): PersonaScoreRow | null => [...attempts].reverse().find((a) => a.state === "READY" && a.result) ?? null;

/** The scoring of ONE draft version. `attempts` are that draft row's attempts, oldest first. */
export function toPersonaScoreView(row: Pick<DraftRow, "id" | "version" | "state">, attempts: readonly PersonaScoreRow[], isNewest: boolean): PersonaScoreView {
  const latest = attempts[attempts.length - 1] ?? null;
  const ready = lastReadyOf(attempts);
  const result = ready?.result ?? null;
  const state: PersonaScoreState = latest ? stateOf(latest) : "NOT_SCORED";
  // a FAILED attempt carries its plain sentence; a READY row whose result cannot be read (state FAILED above) has none, so it gets the "could not be read" one
  const failure = state === "FAILED" ? (latest?.state === "FAILED" ? latest.failure : null) ?? UNREADABLE_FAILURE : null;
  const pending = attempts.some((a) => a.state === "PENDING");
  return {
    draft_id: row.id,
    draft_version: row.version,
    state,
    result,
    scored_at: ready?.scored_at ? iso(ready.scored_at) : null,
    label: PERSONA_SCORE_LABEL,
    warning: result?.band === "LOW" ? PERSONA_LOW_WARNING : null,
    failure,
    scorings_used: attempts.length,
    scorings_max: PERSONA_SCORE_MAX_PER_VERSION,
    can_score: canScorePersonas(row.state) && isNewest && !pending && attempts.length < PERSONA_SCORE_MAX_PER_VERSION,
  };
}

/**
 * The one-line summary for the queue row and the approval view. `null` when the version was never scored. The state is the latest attempt's; the band and
 * the overall number are the latest SUCCESSFUL scoring's (so a Score again that is pending or failed does not blank the chip, as in the full view).
 */
export function toPersonaSummary(attempts: readonly PersonaScoreRow[]): DraftPersonaSummary | null {
  const latest = attempts[attempts.length - 1];
  if (!latest) return null;
  const result = lastReadyOf(attempts)?.result ?? null;
  return { state: stateOf(latest), band: result?.band ?? null, overall: result?.overall ?? null };
}

/** Ends a PENDING attempt that has no queue task and is older than PERSONA_STALE_PENDING_MS. Never throws: a failure here leaves the row as it was. */
async function settleStale(store: Store, orgId: string, attempts: PersonaScoreRow[]): Promise<PersonaScoreRow[]> {
  const limit = now().getTime() - PERSONA_STALE_PENDING_MS;
  const out: PersonaScoreRow[] = [];
  for (const a of attempts) {
    if (a.state === "PENDING" && !a.task_id && new Date(a.created_at).getTime() < limit) {
      try {
        out.push((await store.finishPersonaAttempt(orgId, a.id, { state: "FAILED", failure: LOST_FAILURE, scored_at: now().toISOString() })) ?? (await store.getPersonaAttempt(orgId, a.id)) ?? a);
        continue;
      } catch (e) {
        logBackground(e, "could not end a lost scoring");
      }
    }
    out.push(a);
  }
  return out;
}

/** Attempts of one draft row, oldest first, with lost ones ended. */
async function attemptsOf(store: Store, orgId: string, draftId: string): Promise<PersonaScoreRow[]> {
  return settleStale(store, orgId, await store.listPersonaAttempts(orgId, [draftId]));
}

/** Delivery checks the exact draft version even if it was approved under an earlier policy. */
export async function hasHighReaderScore(store: Store, orgId: string, draftId: string, version: number): Promise<boolean> {
  const attempts = await store.listPersonaAttempts(orgId, [draftId]);
  const ready = lastReadyOf(attempts.filter((attempt) => attempt.draft_version === version));
  return recomputeBand(ready?.result ?? null)?.band === "HIGH";
}

/**
 * The latest finished scoring of one draft version, for the next draft's reader feedback (P-44), or null. NEVER throws: the score is advice, so a store
 * that cannot be read only means the next draft is written without feedback.
 */
export async function latestPersonaResult(store: Store, orgId: string, draftId: string): Promise<PersonaScoreResult | null> {
  try {
    return lastReadyOf(await store.listPersonaAttempts(orgId, [draftId]))?.result ?? null;
  } catch (e) {
    logBackground(e, "could not be read for the next draft");
    return null;
  }
}

/**
 * The persona summaries of these drafts for DraftView and the queue. NEVER throws: scoring is advisory, so a store that cannot be read (for example the
 * table does not exist yet) leaves the summary empty and every draft route works as it did before CR-014.
 */
export async function readPersonaSummaries(store: Store, orgId: string, draftIds: readonly string[]): Promise<Map<string, DraftPersonaSummary>> {
  const out = new Map<string, DraftPersonaSummary>();
  try {
    const rows = await settleStale(store, orgId, await store.listPersonaAttempts(orgId, draftIds));
    for (const id of draftIds) {
      const summary = toPersonaSummary(rows.filter((r) => r.draft_id === id));
      if (summary) out.set(id, summary);
    }
  } catch (e) {
    logBackground(e, "summary could not be read");
  }
  return out;
}

// ---------------------------------------------------------------------------------------------------------------------
// Loading
// ---------------------------------------------------------------------------------------------------------------------

interface Around {
  row: DraftRow;
  company: DraftCompanyInfo;
  isNewest: boolean;
}

async function around(store: Store, orgId: string, row: DraftRow): Promise<Around> {
  const [company] = await store.getDraftCompanies(orgId, [row.company_id]);
  if (!company) throw notFound();
  const newest = (await store.listCompanyDrafts(orgId, row.company_id, row.sequence))[0]; // newest of the draft's own chain (a follow-up is sequence 2)
  return { row, company, isNewest: !newest || newest.version <= row.version };
}

/** The draft of the caller's organization, or 404 (another organization's draft is audited as CROSS_ORG_ACCESS_DENIED and looks like a missing one: NFR-SEC-2). */
async function findAround(ctx: ActingContext, store: Store, id: string): Promise<Around> {
  if (!UUID.test(id)) throw notFound();
  const row = await store.getDraft(ctx.org.id, id);
  if (!row) {
    if (await store.existsInOtherOrg("draft", id, ctx.org.id)) {
      await store.audit({ orgId: ctx.org.id, actor: uid(ctx), action: "CROSS_ORG_ACCESS_DENIED", targetType: "draft", targetId: id });
    }
    throw notFound();
  }
  return around(store, ctx.org.id, row);
}

// ---------------------------------------------------------------------------------------------------------------------
// The job the AI is given (built by code, company level only)
// ---------------------------------------------------------------------------------------------------------------------

/** ICP items as short plain strings (shared with the draft job, `lib/server/icp-phrases.ts`). */
const plainStrings = plainIcpPhrases;

/**
 * The facts the draft cites, from ITS OWN evidence snapshot (never read again from the findings, which a new research run replaces): verified or registry only,
 * with a quote, a source and a time, and never a quote or claim that reads like an instruction to an AI (the same scan as the draft job, decision 18b).
 */
export function personaFactsOf(row: Pick<DraftRow, "segments" | "evidence">): DraftFact[] {
  const cited = new Set(row.segments.flatMap((s) => s.fact_ids));
  // The one shared scan (decision 18b): the draft job and this job drop exactly the same quotes.
  const leftOut = instructionLikeIds(row.evidence.map((e) => ({ id: e.fact_id, claim: e.claim, snippet: e.snippet })));
  const out: DraftFact[] = [];
  for (const e of row.evidence) {
    if (!cited.has(e.fact_id) || out.some((f) => f.id === e.fact_id)) continue;
    if (e.label !== "VERIFIED_SOURCE" && e.label !== "REGISTRY") continue;
    if (leftOut.has(e.fact_id)) continue;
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

/** Builds the job. 409 with a plain reason when the draft cites no usable fact or no offer is selected; nothing is written and the AI is not asked. */
async function buildJob(ctx: ActingContext, row: DraftRow, company: DraftCompanyInfo): Promise<PersonaJobInput> {
  const selected = await requireSelectedOffer(ctx); // 409 "choose an offer first"
  const facts = personaFactsOf(row);
  if (facts.length === 0) throw conflict(NO_FACTS);
  const kept = new Set(facts.map((f) => f.id));
  const segments: DraftSegment[] = row.segments.map((s) => ({ type: s.type, text: s.text, fact_ids: s.fact_ids.filter((id) => kept.has(id)) }));
  const job = PersonaJobInput.safeParse({
    draft: { id: row.id, version: row.version, subject: row.subject && row.subject.trim() !== "" ? row.subject : "(no subject)", segments },
    company: { name: company.name, domain: company.domain, country: company.country.toUpperCase() },
    facts,
    offers: offerContextsOf(selected.offers ?? [selected.offer]),
    icp: { decision_roles: plainStrings(selected.profile.decision_roles), pain_points: plainStrings(selected.profile.pain_points), objections: plainStrings(selected.profile.objections) },
  });
  if (!job.success) throw conflict(RECORD_INCOMPLETE);
  return job.data;
}

// ---------------------------------------------------------------------------------------------------------------------
// Checking an answer (shape by the seam, privacy by this file)
// ---------------------------------------------------------------------------------------------------------------------

/** "Dr", "Mrs", "Herr" ...: a title in front of a name is a person, not a job title. A heuristic on purpose: the prompt also forbids names. */
const HONORIFIC = /^(?:mr|mrs|ms|miss|mx|dr|prof|herr|frau)\.?\s/i;
/** "J. Smith": an initial and a surname. */
const INITIAL_SURNAME = /^[A-Z]\.\s?[A-Z][a-z]+/;

const looksLikeNamedPerson = (role: string): boolean => HONORIFIC.test(role.trim()) || INITIAL_SURNAME.test(role.trim());

/**
 * What the shape check cannot see: an email address anywhere in a reader's words, or a role that is a named person. Each problem is a plain reason that names
 * the field and never the text, so it can go back to the AI on the one retry.
 */
export function personaPrivacyProblems(proposal: PersonaScoreProposal): string[] {
  const out: string[] = [];
  proposal.personas.forEach((p: PersonaAssessment, i) => {
    for (const field of ["role", "priority", "concern", "comment"] as const) {
      if (emailsIn(p[field]).length > 0) out.push(`personas.${i}.${field}: must not contain an email address`);
    }
    if (looksLikeNamedPerson(p.role)) out.push(`personas.${i}.role: must be a job title, not the name of a person`);
  });
  return out;
}

/** Shape and privacy in one: the proposal, or the plain reasons it was refused. */
function checkAnswer(raw: unknown): { ok: true; proposal: PersonaScoreProposal } | { ok: false; reasons: string[] } {
  try {
    const proposal = parsePersonaAnswer(raw);
    const problems = personaPrivacyProblems(proposal);
    return problems.length === 0 ? { ok: true, proposal } : { ok: false, reasons: problems };
  } catch (e) {
    if (e instanceof PersonaShapeError) return { ok: false, reasons: [e.message] };
    throw e;
  }
}

/** The stored result: every number computed here from the ratings, and checked once more against the contract. */
const resultOf = (proposal: PersonaScoreProposal): PersonaScoreResult => PersonaScoreResult.parse(computePersonaResult(proposal));

// ---------------------------------------------------------------------------------------------------------------------
// Running one attempt
// ---------------------------------------------------------------------------------------------------------------------

type Asked = { kind: "proposal"; proposal: PersonaScoreProposal } | { kind: "pending"; taskId: string } | { kind: "invalid"; reasons: string[] } | { kind: "error" };

/** One ask of the AI. Never throws for an AI problem: a bad shape is `invalid` (it may be retried once), anything else is `error` (logged by kind only). */
async function ask(ai: PersonaAi, job: PersonaJobInput, previous?: readonly string[]): Promise<Asked> {
  try {
    const checked = checkAnswer(await ai.score(job, previous));
    return checked.ok ? { kind: "proposal", proposal: checked.proposal } : { kind: "invalid", reasons: checked.reasons };
  } catch (e) {
    if (e instanceof AiTaskPending) return { kind: "pending", taskId: e.taskId };
    if (e instanceof PersonaShapeError) return { kind: "invalid", reasons: [e.message] }; // the scorer's own shape check refused the answer (the message names fields only)
    logBackground(e, "could not get an answer from the AI");
    return { kind: "error" };
  }
}

type Settled = { row: PersonaScoreRow; pending: false } | { row: PersonaScoreRow; pending: true; taskId: string };

async function storeReady(ctx: ActingContext, store: Store, draft: DraftRow, attempt: PersonaScoreRow, proposal: PersonaScoreProposal): Promise<PersonaScoreRow> {
  const result = resultOf(proposal);
  const done = await store.finishPersonaAttempt(ctx.org.id, attempt.id, { state: "READY", result, scored_at: now().toISOString() });
  if (!done) return (await store.getPersonaAttempt(ctx.org.id, attempt.id)) ?? attempt; // finished by someone else a moment ago: theirs stands
  await audit(ctx, store, "PERSONA_SCORE_READY", draft, done, { band: result.band, overall: result.overall });
  return done;
}

async function storeFailed(ctx: ActingContext, store: Store, draft: DraftRow, attempt: PersonaScoreRow, failure: string): Promise<PersonaScoreRow> {
  const done = await store.finishPersonaAttempt(ctx.org.id, attempt.id, { state: "FAILED", failure, scored_at: now().toISOString() });
  if (!done) return (await store.getPersonaAttempt(ctx.org.id, attempt.id)) ?? attempt;
  await audit(ctx, store, "PERSONA_SCORE_FAILED", draft, done);
  return done;
}

/**
 * Asks the AI once; on a badly shaped answer asks ONCE more with the plain reasons; both asks are ONE attempt. A good answer is stored with the numbers
 * computed here. A second bad answer, or an AI error, ends the attempt as FAILED with a plain sentence. In development the first ask may only queue a task.
 */
async function drive(ctx: ActingContext, store: Store, draft: DraftRow, attempt: PersonaScoreRow, job: PersonaJobInput, ai: PersonaAi): Promise<Settled> {
  let asked = await ask(ai, job);
  if (asked.kind === "invalid") asked = await ask(ai, job, asked.reasons); // the one retry
  switch (asked.kind) {
    case "proposal":
      return { row: await storeReady(ctx, store, draft, attempt, asked.proposal), pending: false };
    case "pending": {
      const queued = await store.setPersonaAttemptTask(ctx.org.id, attempt.id, asked.taskId);
      return { row: queued ?? attempt, pending: true, taskId: asked.taskId };
    }
    case "invalid":
      return { row: await storeFailed(ctx, store, draft, attempt, SHAPE_FAILURE), pending: false };
    case "error":
      return { row: await storeFailed(ctx, store, draft, attempt, AI_FAILURE), pending: false };
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// Starting a scoring (the POST and the automatic start share this)
// ---------------------------------------------------------------------------------------------------------------------

interface StartOptions {
  automatic: boolean;
  /** The id of the attempt row: the same id goes to the AI half (the queue task names it) and into the row. */
  attemptId: string;
  /** Called AFTER the cheap checks, so a draft that cannot be scored answers 409 or 429 before 503. May throw AI_NOT_CONFIGURED. */
  resolveAi: (req: PersonaRequestContext) => PersonaAi;
}

/** The refusals every start shares: the draft's state, the newest version, a scoring already running, the limit. Plain 409 and 429. */
function requireStartable(a: Around, attempts: readonly PersonaScoreRow[]): void {
  if (a.row.sequence === 3) throw conflict(ANSWER_NOT_SCORED); // an answer to a reply has no reader score: the readers rate a first message, and the gate never looks at a score for an answer
  if (!canScorePersonas(a.row.state)) throw conflict(notScoreableMessage(a.row.state));
  if (!a.isNewest) throw conflict(NEWER_VERSION_MESSAGE); // an older version is history: it keeps its score and is never scored again
  if (attempts.some((x) => x.state === "PENDING")) throw conflict(ALREADY_RUNNING);
  if (attempts.length >= PERSONA_SCORE_MAX_PER_VERSION) throw new ApiError("RATE_LIMITED", LIMIT_REACHED);
}

async function startScoring(ctx: ActingContext, store: Store, a: Around, opts: StartOptions): Promise<Settled> {
  const attempts = await attemptsOf(store, ctx.org.id, a.row.id);
  requireStartable(a, attempts);
  if (opts.automatic && attempts.length > 0) throw conflict("This version was scored before."); // the automatic scoring is the FIRST one only
  const job = await buildJob(ctx, a.row, a.company);
  const attemptId = opts.attemptId;
  const ai = opts.resolveAi({ orgId: ctx.org.id, userId: opts.automatic ? null : uid(ctx), companyDomain: a.company.domain, draftId: a.row.id, draftVersion: a.row.version, attemptId, today: now().toISOString().slice(0, 10) });
  // The unique constraint (draft, attempt) is the real guard: two requests that read the same count cannot both insert the same attempt number.
  const inserted = await store.insertPersonaAttempt(ctx.org.id, {
    id: attemptId,
    draft_id: a.row.id,
    draft_version: a.row.version,
    attempt: attempts.length + 1,
    prompt_version: PERSONA_PROMPT_VERSION,
    requested_by: opts.automatic ? null : uid(ctx),
    automatic: opts.automatic,
  });
  if (!inserted.ok) throw inserted.reason === "limit_reached" ? new ApiError("RATE_LIMITED", LIMIT_REACHED) : conflict(JUST_STARTED);
  await audit(ctx, store, "PERSONA_SCORE_REQUESTED", a.row, inserted.row);
  return drive(ctx, store, a.row, inserted.row, job, ai);
}

/** The view of one draft row, after finishing any waiting development-queue answer. */
async function viewOfDraft(ctx: ActingContext, store: Store, a: Around): Promise<PersonaScoreView> {
  let attempts = await attemptsOf(store, ctx.org.id, a.row.id);
  const waiting = attempts.find((x) => x.state === "PENDING" && x.task_id);
  if (waiting) {
    await finalizeQueued(ctx, store, a.row, waiting);
    attempts = await attemptsOf(store, ctx.org.id, a.row.id);
  }
  return toPersonaScoreView(a.row, attempts, a.isNewest);
}

/** GET /api/drafts/[id]/persona-scores (all roles). The scoring of THIS version; `NOT_SCORED` when never asked. In development it also finishes an answer Claude Code wrote. */
export async function getPersonaScoreView(ctx: ActingContext, draftId: string): Promise<PersonaScoreView> {
  const { store } = await getDeps();
  return viewOfDraft(ctx, store, await findAround(ctx, store, draftId));
}

/**
 * POST /api/drafts/[id]/persona-scores (Researcher, Reviewer, Admin). 201 with the view (READY, or FAILED with a plain reason), or 202 "waiting_for_ai" through the
 * development queue. 409 when the draft is not scoreable, is not the newest version, or a scoring is pending; 429 after 3 scorings of this version.
 */
export async function requestPersonaScore(ctx: ActingContext, draftId: string): Promise<PersonaScoreView | PersonaScorePending> {
  const { store } = await getDeps();
  const a = await findAround(ctx, store, draftId);
  const settled = await startScoring(ctx, store, a, { automatic: false, attemptId: randomUUID(), resolveAi: (req) => resolvePersonaAi(req) });
  if (settled.pending) return { status: "waiting_for_ai", task_id: settled.taskId, message: WAITING };
  return toPersonaScoreView(a.row, await attemptsOf(store, ctx.org.id, a.row.id), a.isNewest);
}

// ---------------------------------------------------------------------------------------------------------------------
// The automatic start (a draft became ready, or an edit made a new version)
// ---------------------------------------------------------------------------------------------------------------------

const background = new Set<Promise<void>>();

/**
 * Resolves when every automatic scoring started so far has stopped (tests). A scorer that never answers is given up on after `giveUpAfterMs` and forgotten, so a
 * test cannot hang on it.
 */
export async function idlePersonaScoring(giveUpAfterMs = 10_000): Promise<void> {
  const deadline = Date.now() + giveUpAfterMs;
  while (background.size > 0 && Date.now() < deadline) {
    await Promise.race([Promise.allSettled([...background]), new Promise((resolve) => setTimeout(resolve, Math.max(1, deadline - Date.now())))]);
  }
  background.clear();
}

/**
 * Starts the first scoring of a draft version that just passed validation. FIRE AND FORGET, and safe by construction: it returns at once, it never throws, it runs
 * after the response is sent where the platform supports that, and every error (no AI set up, a queue task waiting, a rate limit, a database error) is caught
 * and logged by KIND only, never with a draft text. It never changes, delays or fails the draft, its state, its warnings or the answer the person gets.
 */
export function scheduleAutomaticPersonaScoring(args: { ctx: ActingContext; store: Store; row: DraftRow; companyDomain: string }): void {
  const { ctx, store, row, companyDomain } = args;
  const work = async (): Promise<void> => {
    try {
      // Ask for the AI before any other work: a server without an AI does no work and writes nothing.
      const attemptId = randomUUID();
      const ai = resolvePersonaAi({ orgId: ctx.org.id, userId: null, companyDomain, draftId: row.id, draftVersion: row.version, attemptId, today: now().toISOString().slice(0, 10) });
      const a = await around(store, ctx.org.id, row);
      await startScoring(ctx, store, a, { automatic: true, attemptId, resolveAi: () => ai });
    } catch (e) {
      logBackground(e, "did not start by itself");
    }
  };
  const p = work();
  background.add(p);
  void p.finally(() => background.delete(p));
  try {
    after(p); // keeps a serverless function alive until the scoring stops, without making the response wait
  } catch {
    // not inside a request (tests, scripts): the promise already runs on its own
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// The development queue: finishing an answer Claude Code wrote
// ---------------------------------------------------------------------------------------------------------------------

const finalizing = new Set<string>();

interface Finalized {
  row: PersonaScoreRow;
  /** Set while the answer is still awaited: the task to wait for and the last reason an answer was refused. */
  waiting: { taskId: string; lastError?: string } | null;
}

/**
 * Checks whether Claude Code has written the answer for a PENDING attempt; if so, checks it with the SAME code as production (shape, privacy, numbers by code).
 * A first answer with the wrong shape starts a SECOND task with the plain reasons (the one retry); a second one ends the attempt as FAILED. The draft is never touched.
 * Never throws for a queue problem: the attempt stays PENDING and the next read tries again.
 */
async function finalizeQueued(ctx: ActingContext, store: Store, draft: DraftRow, attempt: PersonaScoreRow): Promise<Finalized> {
  const stay = (row: PersonaScoreRow, taskId: string | null, lastError?: string): Finalized => ({ row, waiting: taskId ? { taskId, ...(lastError ? { lastError } : {}) } : null });
  if (attempt.state !== "PENDING" || !attempt.task_id) return stay(attempt, null);
  let root: string;
  try {
    root = queueRoot();
  } catch {
    return stay(attempt, null); // the queue does not exist in production
  }
  const task = readTask(root, attempt.task_id);
  if (!task || task.kind !== "persona_score" || task.persona?.attempt_id !== attempt.id) {
    return stay(await storeFailed(ctx, store, draft, attempt, LOST_FAILURE), null); // the task file is gone
  }
  if (task.org_id !== ctx.org.id) return stay(attempt, null); // never read another organization's task (cannot happen: the attempt was found by organization; checked again before any answer is read)
  const endTask = (code: string, message: string) => updateTask(root, task.id, { status: "failed", failure: { code, message } });
  if (task.status === "failed" && task.failure) return stay(await storeFailed(ctx, store, draft, attempt, task.failure.message || AI_FAILURE), null);

  let raw: unknown;
  try {
    raw = readResult(root, task.id);
  } catch {
    rejectResult(root, task.id, "The result file is not valid JSON");
    return stay(attempt, task.id, readTask(root, task.id)?.last_error);
  }
  if (raw === null) return stay(attempt, task.id, task.last_error);
  if (finalizing.has(task.id)) return stay(attempt, task.id);
  finalizing.add(task.id);
  try {
    // The world may have moved while the task waited: a decided, cancelled or superseded draft is not scored (a high score never rescues one).
    const current = await store.getDraft(ctx.org.id, draft.id);
    const newest = (await store.listCompanyDrafts(ctx.org.id, draft.company_id, draft.sequence))[0];
    if (!current || !canScorePersonas(current.state) || (newest && newest.version > current.version)) {
      endTask("CONFLICT", CHANGED_FAILURE);
      return stay(await storeFailed(ctx, store, draft, attempt, CHANGED_FAILURE), null);
    }

    const checked = checkAnswer(raw);
    const started = Date.now();
    if (checked.ok) {
      const row = await storeReady(ctx, store, current, attempt, checked.proposal);
      updateTask(root, task.id, { status: "done", persona_finalized: { attempt_id: attempt.id, state: row.state, at: now().toISOString() } });
      logEvent(root, { event: "task_finalized", task: task.id, kind: "persona_score", state: row.state, verify_ms: Date.now() - started });
      return stay(row, null);
    }

    // A badly shaped answer: the one retry is a SECOND task that carries the plain reasons (never the answer text). A second bad answer ends the attempt.
    const invalid = (task.persona_invalid ?? 0) + 1;
    if (invalid >= 2) {
      endTask("SCHEMA_MISMATCH", SHAPE_FAILURE);
      return stay(await storeFailed(ctx, store, current, attempt, SHAPE_FAILURE), null);
    }
    let job: PersonaJobInput;
    let ai: PersonaAi;
    try {
      const a = await around(store, ctx.org.id, current);
      job = await buildJob(ctx, current, a.company);
      ai = resolvePersonaAi({ orgId: ctx.org.id, userId: attempt.requested_by, companyDomain: a.company.domain, draftId: current.id, draftVersion: current.version, attemptId: attempt.id, today: now().toISOString().slice(0, 10) });
    } catch (e) {
      const message = e instanceof ApiError && e.code === "CONFLICT" ? SETUP_CHANGED_FAILURE : AI_FAILURE;
      if (!(e instanceof ApiError)) logBackground(e, "could not prepare the retry");
      endTask(e instanceof ApiError ? e.code : "INTERNAL", message);
      return stay(await storeFailed(ctx, store, current, attempt, message), null);
    }
    const second = await ask(ai, job, checked.reasons);
    if (second.kind === "pending") {
      updateTask(root, task.id, { status: "done", persona_invalid: invalid, persona_finalized: { attempt_id: attempt.id, state: "RETRIED", at: now().toISOString() } });
      updateTask(root, second.taskId, { persona_invalid: invalid });
      const moved = await store.setPersonaAttemptTask(ctx.org.id, attempt.id, second.taskId);
      return stay(moved ?? attempt, second.taskId, checked.reasons[0]);
    }
    if (second.kind === "proposal") {
      const row = await storeReady(ctx, store, current, attempt, second.proposal);
      updateTask(root, task.id, { status: "done", persona_invalid: invalid, persona_finalized: { attempt_id: attempt.id, state: row.state, at: now().toISOString() } });
      return stay(row, null);
    }
    endTask("SCHEMA_MISMATCH", second.kind === "invalid" ? SHAPE_FAILURE : AI_FAILURE);
    return stay(await storeFailed(ctx, store, current, attempt, second.kind === "invalid" ? SHAPE_FAILURE : AI_FAILURE), null);
  } finally {
    finalizing.delete(task.id);
  }
}

/**
 * GET /api/drafts/persona-scores/[taskId] (Researcher, Reviewer, Admin; development queue only). The task id of ANY task of the scoring (the first or the retry) finds
 * the same attempt, so a page that keeps polling the first id still gets the answer. 404 in production and for another organization's task (NFR-SEC-2).
 */
export async function getPersonaTask(ctx: ActingContext, taskId: string): Promise<PersonaTaskStatus> {
  const { store } = await getDeps();
  let root: string;
  try {
    root = queueRoot();
  } catch {
    throw notFound(); // the queue does not exist in production
  }
  const task = readTask(root, taskId);
  if (!task || task.kind !== "persona_score" || !task.persona) throw notFound();
  if (task.org_id !== ctx.org.id) {
    await store.audit({ orgId: ctx.org.id, actor: uid(ctx), action: "CROSS_ORG_ACCESS_DENIED", targetType: "ai_task", targetId: taskId });
    throw notFound();
  }
  const attempt = await store.getPersonaAttempt(ctx.org.id, task.persona.attempt_id);
  const draft = attempt ? await store.getDraft(ctx.org.id, attempt.draft_id) : null;
  if (!attempt || !draft) return { status: "failed", error: { code: "NOT_FOUND", message: "This draft no longer exists." } };

  const out = await finalizeQueued(ctx, store, draft, attempt);
  if (out.row.state === "PENDING") {
    return { status: "waiting_for_ai", task_id: taskId, message: WAITING, ...(out.waiting?.lastError ? { last_error: out.waiting.lastError } : {}) };
  }
  const a = await around(store, ctx.org.id, draft);
  const view = toPersonaScoreView(draft, await attemptsOf(store, ctx.org.id, draft.id), a.isNewest);
  if (out.row.state === "FAILED" || stateOf(out.row) === "FAILED") return { status: "failed", error: { code: "SCORING_FAILED", message: out.row.failure ?? UNREADABLE_FAILURE } };
  return { status: "done", scores: view };
}
