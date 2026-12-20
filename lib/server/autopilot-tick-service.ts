/**
 * CR-018 phase F1: THE TICK. One bounded pass for every organization whose Autopilot is on and not paused. The system does, as the system, the same steps a team does by hand, each through the
 * SAME shared service function a person's click calls (so the same validators, caps, consent rule and audit rows), inside the organization's own daily numbers:
 *
 *   a  discovery      a search from the ACTIVE ICP (the same provider switches as the human path: nothing runs when discovery is not set up or the ICP or offer is missing)
 *   b  confirm        the SHORTLISTED run's kept companies, in shortlist order, up to what is left of `companies_per_day` (never Germany or a company with no known country)
 *   c  research       a company the confirm could not start research for (the same caps and rules as a research started by hand)
 *   d  drafts         a first message for each RESEARCHED company that has a saved contact and NO draft yet (the others are counted as waiting for a contact: F2 finds contacts)
 *   e  the gate       every draft the SYSTEM wrote that waits: ask for its reader score when there is none, then `assessDraft`; a pass is released (`releaseDraftByAutopilot`, which decides again for
 *                     itself), a fail is HELD with its reasons. A draft a person asked for or edited is never looked at
 *   f  the queue      a released draft goes to the LinkedIn companion queue through the same `queueTask` a person uses (a connection request first when not connected; the message waits for it)
 *   g  follow-ups     ONLY when the reply check exists (`AUTOPILOT_REPLY_CHECK_READY`, true since phase F3) AND the organization reads replies (`read_replies`) AND the contact was read cleanly
 *                     (`cleanReadForFollowUp`: read within 24 hours, no stored reply, thread open, not do-not-contact): a delivered first message with no reply and no outcome gets ONE
 *                     follow-up after `follow_up_after_days`; it goes through e and f like any draft
 *
 * Nothing here approves a draft or names a sent state: step e calls `releaseDraftByAutopilot` (lib/server/draft-autopilot.ts), step f calls `queueTask`. A step that fails is counted and logged as
 * a fixed warning with the error KIND only, and never stops the other steps. Every daily number is an atomic `takeAutopilot` (the database function `autopilot_take`), so two ticks that run at the
 * same moment can never pass the same last place. A lease on the organization (`claimAutopilotTick`, with the tick's own token) keeps two servers from running one organization together; the tick
 * renews it between steps and only the tick that holds it releases it.
 *
 * THE PASS STOPS ITSELF. Before every step and before every item (a company, a draft, a task) it reads the organization's Autopilot settings again and stops when Autopilot was switched off or
 * paused; it stops starting new items after a time budget (`TICK_BUDGET_MS`), and when its lease is no longer its own. When it ends and Autopilot is off or paused, it takes back what it queued.
 *
 * The system acts with no user id: audit rows carry `actor: null` and `details.actor_kind = "autopilot"` (lib/server/actor.ts). Audit details and logs hold ids, fixed codes and counts only.
 */
import { randomUUID } from "node:crypto";
import {
  AUTOPILOT_LEAD_SCORE_CUTOFF,
  AUTOPILOT_LIMIT_CEILINGS,
  AUTOPILOT_REPLY_CHECK_READY,
  TASK_STATES,
  type AutopilotDayNumbers,
  type AutopilotHoldReason,
  type AutopilotTickResult,
  type Candidate,
  type PersonaBand,
} from "@/lib/contracts";
import { SEARCH_TIMEOUT_MS, isStale, toConfirm } from "@/lib/domain/discovery";
import { answerProblem } from "@/lib/domain/answer-rules";
import { isConsentRequired, messageOf, type DraftRow } from "@/lib/domain/draft-facts";
import { isStillWaitingForScore, shouldRewrite } from "@/lib/domain/draft-gate";
import { sentDaysAgo } from "@/lib/domain/followup";
import { cleanReadForFollowUp } from "@/lib/domain/reply-schedule";
import { autopilotAuditStore, autopilotContext, runAsAutopilot, type AutopilotContext } from "./actor";
import { runAnswerStep } from "./autopilot-answer-step";
import { assessDraft, kindOfDraft, loadOrgFacts, type OrgFacts } from "./autopilot-gate";
import { resetOffersStepMemory, runOffersStep } from "./autopilot-offers-step";
import { runPeopleStep } from "./autopilot-people-step";
import { purgeExpiredReplyTexts, runReplyReadStep } from "./autopilot-reply-read-step";
import type { AutopilotStepEnv } from "./autopilot-step-env";
import { auditAutopilot, cancelAutopilotTasks, contactForDraft, isExpectedRefusal, kindOf, linkedinAndDay } from "./autopilot-core";
import { AUTOPILOT_NO_LIMIT, type AutopilotDecisionRow, type AutopilotSettingsRow } from "./autopilot-store";
import { getDeps } from "./deps";
import { askerOf, hasRoomFor } from "./usage-service";
import { confirmDiscovery, currentSelection, startDiscovery } from "./discovery-service";
import { pageReaderForRun, searchForRun } from "./discovery-seam";
import { settleDraftTaskForAutopilot, writeFirstDraft } from "./draft-service";
import { listDraftsWaiting, listReleasedByAutopilot, releaseDraftByAutopilot, withdrawAnswer } from "./draft-autopilot";
import { ApiError } from "./errors";
import { followUpContactOf } from "./followup-core";
import { requestFollowUpRow } from "./followup-service";
import { linkedinNow } from "./linkedin-clock";
import { scoreShortlist } from "./lya-gtm-client";
import { qualifyWithWebsiteEvidence } from "./lya-website-qualification";
import { autopilotContactPolicy } from "./autopilot-contact-policy";
import { titleKeywordsOfOrg } from "./people-service";
import { contactAllowed } from "@/lib/domain/draft-gate";
import { queueTask } from "./linkedin-queue-service";
import { hasQualifiedOutreach, refreshOutreachQualification } from "./outreach-qualification";
import { requireSelectedOffer } from "./offers-service";
import { runRetentionFromTick } from "./retention-service";
import { hasHighReaderScore, getPersonaScoreView, requestPersonaScore } from "./persona-service";
import { isOrgCancelled } from "./read-only-guard";
import { startResearch } from "./research-service";
import type { Store } from "./store";

/** How long one organization's tick may hold its lease at a time. The tick renews it between steps; a tick that dies leaves it to run out, and the next tick then takes it. */
export const TICK_LEASE_MS = 5 * 60_000;
/** A pass stops STARTING new items after this long (the items already started finish). The lease is renewed between steps, so a long pass keeps it, and a short budget keeps one organization from holding the run. */
export const TICK_BUDGET_MS = 4 * 60_000;
/** The sentence the secret-protected route answers with when the pass could not even list the organizations (500; no detail). */
export const TICK_FAILED_MESSAGE = "Autopilot could not run its pass. Try again in a minute.";
/** The most organizations one run visits (the ones whose last tick is oldest come first, so none is starved). */
const MAX_ORGS_PER_RUN = 200;
const DRAFT_SCAN = 50;
/** The most waiting drafts one gate step looks at, and the most approved drafts one queue step looks at. */
const GATE_CAP = 600;
const QUEUE_CAP = 600;
const FOLLOW_UP_SCAN = 200;
/** The most HELD drafts one pass looks at again (the ones looked at longest ago first), so a long pile of held drafts costs a bounded number of reads per pass and never keeps a new draft waiting. */
export const HELD_RECHECK_PER_PASS = 50;
/** Reader scores the tick asks for itself in one pass (a first scoring starts by itself when a draft is saved; this covers a draft that has none, or whose scoring failed). */
const SCORE_REQUESTS_PER_TICK = 3;
/** A scoring is asked again after a failure only until this many have been made. */
const SCORE_ATTEMPTS_BEFORE_WAITING = 2;
/** The development queue answers later: a company asked for a draft is not asked again for this long. */
const PENDING_ASK_MS = 30 * 60_000;

type Counts = Required<Omit<AutopilotTickResult, "organizations">>;
const zeroCounts = (): Counts => ({
  discovery_runs: 0,
  companies_started: 0,
  drafts_written: 0,
  released: 0,
  held: 0,
  queued: 0,
  follow_ups_requested: 0,
  searches_queued: 0,
  contacts_found: 0,
  reply_checks_queued: 0,
  answers_written: 0,
  handed_over: 0,
  meetings_booked: 0,
});

/** Companies (and follow-ups) the development queue is still writing for, so the next tick does not start a second task. In memory: a restart forgets it, and the queue then refuses a duplicate. */
const askedPending = new Map<string, number>();
/** The development-queue task each waiting first message was asked as (`org|company` to task id). The tick settles it itself on a later pass: the system has no signed-in page to poll. In memory, like the map above. */
const pendingDraftTasks = new Map<string, string>();
/** When a held draft was last looked at by this process (so a pile of them is looked at in turn). In memory: a restart looks at all of them again. */
const heldLookedAt = new Map<string, number>();
export const resetAutopilotTickMemory = (): void => {
  askedPending.clear();
  pendingDraftTasks.clear();
  heldLookedAt.clear();
  resetOffersStepMemory();
};

/**
 * CR-018 F2 to F4: runs ONE act of the system for one organization OUTSIDE the tick, for a caller that has no system context of its own: the finished conversation read (lib/server/companion-result-service.ts)
 * is worked on by the system, not by the person who paired the computer. `fn` gets the system's context and the store whose audit rows carry `actor_kind: "autopilot"`. This is the only way another file
 * gets the system actor (rule S23 keeps the files that may name it short); it reads, counts and limits nothing itself: the rules of `fn` decide, and every one of them is code that a person's call also runs.
 */
export function actAsSystemFor<T>(store: Store, orgId: string, fn: (ctx: AutopilotContext, system: Store) => Promise<T>): Promise<T> {
  return runAsAutopilot(() => fn(autopilotContext({ id: orgId, name: "" }), autopilotAuditStore(store)));
}

// ---------------------------------------------------------------------------------------------------------------------
// Test seams (the defaults are the real behaviour)
// ---------------------------------------------------------------------------------------------------------------------

let budgetMs = TICK_BUDGET_MS;
let wallClock: () => number = () => Date.now();
/** Tests only: the time budget of a pass and the clock it is measured with. `null` restores the defaults. */
export function setTickBudget(ms: number | null, clock?: (() => number) | null): void {
  budgetMs = ms ?? TICK_BUDGET_MS;
  wallClock = clock ?? (() => Date.now());
}

let replyCheckOverride: boolean | null = null;
/**
 * Tests only: whether the follow-up step may run. The real switch is the contract's `AUTOPILOT_REPLY_CHECK_READY` (true since the companion can read replies, phase F3); `null` restores it. With the
 * switch false the follow-up step asks for nothing, whatever the data says.
 */
export function setReplyCheckReady(value: boolean | null): void {
  replyCheckOverride = value;
}
const followUpsAllowed = (): boolean => replyCheckOverride ?? AUTOPILOT_REPLY_CHECK_READY;

// ---------------------------------------------------------------------------------------------------------------------
// One organization's pass
// ---------------------------------------------------------------------------------------------------------------------

interface OrgRun {
  store: Store;
  ctx: AutopilotContext;
  /** Read again before every step and every item; numbers an Admin changed during the pass apply from the next item. */
  settings: AutopilotSettingsRow;
  at: Date;
  /** The organization's calendar day in its LinkedIn time zone. */
  day: string;
  /** This tick's own lease token. */
  owner: string;
  /** The pass starts no new item once the wall clock reaches this. */
  deadline: number;
  /** The pass is over: Autopilot was switched off or paused, the budget is used up, or the lease is not this tick's any more. */
  stopped: boolean;
  counts: Counts;
  failures: number;
  scoreRequests: number;
  /** Drafts this very pass wrote: their first scoring starts by itself a moment after they are saved, so the gate does not ask for a second one. */
  fresh: Set<string>;
}

const leaseEnd = (): string => new Date(linkedinNow().getTime() + TICK_LEASE_MS).toISOString();

/**
 * May the pass start another item? Reads the Autopilot settings row again (cheap: one row) and stops the pass for good when Autopilot is off or paused, or the time budget is used up.
 * Numbers an Admin changed apply from here on.
 */
async function more(r: OrgRun): Promise<boolean> {
  if (r.stopped) return false;
  if (wallClock() >= r.deadline) {
    r.stopped = true;
    return false;
  }
  const s = await r.store.getAutopilotSettings(r.ctx.org.id);
  if (!s || !s.enabled || s.paused) {
    r.stopped = true;
    return false;
  }
  r.settings = s;
  return true;
}

/** Between steps: another item may start, and the lease is moved on. A lease that is not this tick's any more (it ran out and was taken over) ends the pass. */
async function proceed(r: OrgRun): Promise<boolean> {
  if (!(await more(r))) return false;
  if (!(await r.store.renewAutopilotTick(r.ctx.org.id, r.owner, leaseEnd()))) {
    r.stopped = true;
    return false;
  }
  return true;
}

/** Runs one step. A plain refusal ("not now") is skipped quietly; anything else is counted and logged as a fixed warning (the error KIND only). Never throws. */
async function attempt(r: OrgRun, step: string, fn: () => Promise<void>): Promise<void> {
  try {
    await fn();
  } catch (e) {
    if (isExpectedRefusal(e)) return;
    r.failures += 1;
    console.warn(`Autopilot: the ${step} step failed (${kindOf(e)}).`);
  }
}

const take = (r: OrgRun, metric: keyof AutopilotDayNumbers, limit: number): Promise<boolean> => r.store.takeAutopilot(r.ctx.org.id, r.day, metric, limit);

/** What an extra step (F2 to F4, each in its own file) may use: see autopilot-step-env.ts. */
const envOf = (r: OrgRun): AutopilotStepEnv => ({
  store: r.store,
  ctx: r.ctx,
  settings: () => r.settings,
  at: r.at,
  day: r.day,
  more: () => more(r),
  take: (metric, limit) => take(r, metric, limit),
  count: (key, n = 1) => {
    r.counts[key] += n;
  },
  failed: () => {
    r.failures += 1;
  },
});

/** The system never writes to a company whose country is unknown or needs a person's consent (Germany): it acts only on what it knows. */
const knownCountry = (country: string | null): boolean => country !== null && country.trim() !== "" && !isConsentRequired(country.trim());
const WEBSITE_QUALIFICATIONS_PER_PASS = 5;
const awaitingWebsiteScore = (c: Candidate): boolean =>
  c.lya_evidence_comparison == null && !c.removed && !c.research_started &&
  (c.gate_result == null || c.gate_result === "ACCEPTED");
const pickable = (c: Candidate): boolean => {
  const score = c.lya_evidence_comparison?.score;
  return score != null && score >= AUTOPILOT_LEAD_SCORE_CUTOFF && knownCountry(c.country);
};
const needsResearch = (c: Candidate): boolean =>
  pickable(c) && !c.removed && c.gate_result === "ACCEPTED" && c.company_id !== null && !c.research_started;

// ---------------------------------------------------------------------------------------------------------------------
// a, b, c: discovery, the confirmation and research
// ---------------------------------------------------------------------------------------------------------------------

async function stepDiscovery(r: OrgRun): Promise<void> {
  const org = r.ctx.org.id;
  if (r.settings.discovery_runs_per_day <= 0) return;
  let selection;
  try {
    selection = await requireSelectedOffer(r.ctx); // no complete ICP or no offer: nothing to search for, quietly
  } catch (e) {
    if (isExpectedRefusal(e)) return;
    throw e;
  }
  if (selection.criteria.industries.length === 0 || selection.criteria.countries.length === 0) return;
  try {
    searchForRun(); // discovery is not set up on this server (the human path answers 503): quietly
  } catch (e) {
    if (isExpectedRefusal(e)) return;
    throw e;
  }
  const latest = await r.store.getLatestDiscoveryRun(org);
  if (latest) {
    if (latest.status === "SEARCHING" && Date.now() - Date.parse(latest.created_at) < SEARCH_TIMEOUT_MS) return; // a search is running
    if (latest.status === "SHORTLISTED" || latest.status === "CONFIRMED") {
      const stale = isStale(latest, { icp_version: selection.icp_version, offer_id: selection.offer.id });
      if (!stale) {
        const candidates = await r.store.listCandidates(org, latest.id);
        if (candidates.some(awaitingWebsiteScore) || toConfirm(candidates).some(pickable)) return;
        const retries = candidates.filter(needsResearch).flatMap((c) => c.company_id ?? []);
        if (retries.length > 0 && (await r.store.getDraftCompanies(org, retries)).some((c) => c.status === "IMPORTED")) return;
      }
    }
  }
  if (!(await more(r))) return;
  if (!(await take(r, "discovery_runs", r.settings.discovery_runs_per_day))) return;
  r.counts.discovery_runs += 1; // the allowance is spent as soon as the search is asked for, whatever it finds
  await startDiscovery(r.ctx, { signals: [] });
}

async function stepConfirm(r: OrgRun): Promise<void> {
  const org = r.ctx.org.id;
  const latest = await r.store.getLatestDiscoveryRun(org);
  if (!latest || (latest.status !== "SHORTLISTED" && latest.status !== "CONFIRMED")) return;
  const selection = await requireSelectedOffer(r.ctx);
  if (isStale(latest, { icp_version: selection.icp_version, offer_id: selection.offer.id })) return;

  const candidates = await r.store.listCandidates(org, latest.id);
  const pending = candidates.filter((c) => !c.removed && c.lya_qualification_score == null);
  if (pending.length > 0) {
    if (!(await more(r))) return;
    const scores = await scoreShortlist(selection, pending);
    for (const [index, candidate] of pending.entries()) {
      const score = scores[index];
      if (score != null) await r.store.saveLeadQualificationScore(org, latest.id, candidate.id, score);
    }
  }

  const pendingWebsite = candidates.filter(awaitingWebsiteScore).slice(0, WEBSITE_QUALIFICATIONS_PER_PASS);
  if (pendingWebsite.length > 0) {
    const reader = pageReaderForRun();
    if (reader && await more(r)) await qualifyWithWebsiteEvidence(r.store, org, latest.id, selection, pendingWebsite, reader);
  }

  const cap = r.settings.companies_per_day;
  if (cap <= 0 || !toConfirm(await r.store.listCandidates(org, latest.id)).some(pickable)) return;
  if ((await r.store.readAutopilotDay(org, r.day)).companies_started >= cap) return;
  let taken = 0;
  try {
    await confirmDiscovery(r.ctx, latest.id, {
      pick: pickable,
      take: async () => {
        if (!(await more(r))) return false; // switched off or paused meanwhile: no further company is confirmed
        const ok = await take(r, "companies_started", r.settings.companies_per_day);
        if (ok) taken += 1;
        return ok;
      },
    });
  } finally {
    r.counts.companies_started += taken;
  }
}

/** A company the confirmation created but could not start research for (a cap or a dispatch problem rolled it back to IMPORTED): the same research start a person would make, tried again. */
async function stepResearch(r: OrgRun): Promise<void> {
  const org = r.ctx.org.id;
  const latest = await r.store.getLatestDiscoveryRun(org);
  if (!latest || latest.status !== "CONFIRMED") return;
  const waiting = (await r.store.listCandidates(org, latest.id)).filter(needsResearch).slice(0, 10);
  if (waiting.length === 0) return;
  const selection = await currentSelection(r.ctx);
  if (isStale(latest, selection)) return;
  for (const c of waiting) {
    if (!(await more(r))) return;
    const companyId = c.company_id as string;
    const [info] = await r.store.getDraftCompanies(org, [companyId]);
    if (!info || info.status !== "IMPORTED") continue;
    await attempt(r, "research", async () => {
      await startResearch(r.ctx, companyId);
      await r.store.recordCandidateOutcome(org, c.id, { gateResult: "ACCEPTED", companyId, researchStarted: true });
    });
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// d: the first messages
// ---------------------------------------------------------------------------------------------------------------------

/**
 * The place the Autopilot spends a daily number: just before the AI is asked, and only while the month's drafts are not used up. THIS is where the monthly limit applies (a draft that already
 * exists is never held because the month is full).
 */
const spendDraftPlace = (r: OrgRun, metric: "drafts_written" | "follow_ups_requested", cap: number) => async (): Promise<boolean> => {
  if (!(await hasRoomFor(r.store, askerOf(r.ctx), "drafts", { at: r.at }))) return false; // M6: the same cap helper a person's request uses; one audit row a day, no error, the rest waits
  return take(r, metric, cap);
};

const askedRecently = (key: string, at: Date): boolean => {
  const t = askedPending.get(key);
  return t !== undefined && at.getTime() - t < PENDING_ASK_MS;
};

/** The first messages (and rewrites) the development queue was asked for: each answer is checked and saved here, with the same checks a person's page runs. A task still waiting stays; a failed one is asked again after the usual wait. */
async function settlePendingDrafts(r: OrgRun): Promise<void> {
  const org = r.ctx.org.id;
  for (const [key, taskId] of [...pendingDraftTasks]) {
    if (!key.startsWith(`${org}|`)) continue;
    await attempt(r, "draft", async () => {
      const settled = await settleDraftTaskForAutopilot(r.ctx, taskId);
      if (settled === "waiting") return;
      pendingDraftTasks.delete(key);
      if (settled === "failed") {
        askedPending.set(key, r.at.getTime());
        return;
      }
      askedPending.delete(key);
      r.fresh.add(settled.row.id);
      r.counts.drafts_written += 1;
    });
  }
}

async function stepDrafts(r: OrgRun): Promise<void> {
  const org = r.ctx.org.id;
  await settlePendingDrafts(r);
  // only companies with NO draft at all: a draft a person asked for, edited, rejected or revoked is never written over (the gate's rewrites are for the system's own drafts)
  const work = await r.store.listAutopilotWork(org, DRAFT_SCAN);
  for (const companyId of work.ready) {
    if (!(await more(r))) return;
    const key = `${org}|${companyId}`;
    if (pendingDraftTasks.has(key)) continue; // still waiting for the development queue's answer
    if (askedRecently(key, r.at)) continue;
    let stop = false;
    await attempt(r, "draft", async () => {
      const written = await writeFirstDraft(r.ctx, companyId, spendDraftPlace(r, "drafts_written", r.settings.companies_per_day));
      if ("declined" in written) stop = true; // the day's number or the month is used up: the rest waits
      else if ("pending" in written) {
        askedPending.set(key, r.at.getTime());
        pendingDraftTasks.set(key, written.pending.task_id);
      } else {
        r.fresh.add(written.row.id);
        r.counts.drafts_written += 1;
      }
    });
    if (stop) return;
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// e: the gate
// ---------------------------------------------------------------------------------------------------------------------

const sameReasons = (a: readonly string[], b: readonly string[]): boolean => a.length === b.length && [...a].sort().join("|") === [...b].sort().join("|");

async function hold(r: OrgRun, d: DraftRow, prior: AutopilotDecisionRow | undefined, reasons: AutopilotHoldReason[], band: PersonaBand | null, overall: number | null): Promise<void> {
  // the same reasons and the same score were recorded and audited before: nothing changed, so nothing is read or written again
  if (prior?.decision === "HELD" && sameReasons(prior.reasons, reasons) && prior.band === band && prior.overall === overall) return;
  const org = r.ctx.org.id;
  const kind = kindOfDraft(d);
  const written = await r.store.saveAutopilotDecision(org, { draft_id: d.id, decision: "HELD", reasons, band, overall, draft_kind: kind, at: r.at.toISOString() });
  if (written === "same") return; // once per reason set, not every tick
  await auditAutopilot(r.store, org, null, "AUTOPILOT_DRAFT_HELD", { type: "draft", id: d.id }, { company_id: d.company_id, version: d.version, kind, reasons });
  await take(r, "held", AUTOPILOT_NO_LIMIT);
  r.counts.held += 1;
}

async function gateOne(r: OrgRun, d: DraftRow, prior: AutopilotDecisionRow | undefined, facts: OrgFacts): Promise<void> {
  const org = r.ctx.org.id;
  const kind = kindOfDraft(d); // FIRST, FOLLOW_UP or REPLY (CR-018 F4: an answer has no reader score, no rewrite and no band; the gate says why it is held)
  const withSettings = (): OrgFacts => ({ ...facts, settings: r.settings });

  let assessed = await assessDraft(r.ctx, r.store, d, r.at, withSettings());
  if (assessed.verdict.inactive) return;

  // no reader score of THIS version yet: ask for one (this also finishes an answer the development queue holds), then look again
  if (assessed.verdict.reasons.includes("SCORE_NOT_READY") && !r.fresh.has(d.id) && r.scoreRequests < SCORE_REQUESTS_PER_TICK) {
    const view = await getPersonaScoreView(r.ctx, d.id);
    const missing = view.scorings_used === 0 || (view.state === "FAILED" && view.scorings_used < SCORE_ATTEMPTS_BEFORE_WAITING);
    if (view.can_score && missing) {
      r.scoreRequests += 1;
      await attempt(r, "score", async () => {
        await requestPersonaScore(r.ctx, d.id);
      });
      assessed = await assessDraft(r.ctx, r.store, d, r.at, withSettings());
    }
  }
  const { verdict } = assessed;
  if (verdict.inactive) return;

  if (verdict.release) {
    // `releaseDraftByAutopilot` decides again for itself from what it reads now, takes the day's place and approves; it records the decision and the audit row
    const moved = await releaseDraftByAutopilot(r.ctx, r.store, d.id);
    if (!moved) return; // refused or changed meanwhile: the next pass looks again
    facts.releasedToday += 1;
    r.counts.released += 1;
    return;
  }

  if (isStillWaitingForScore(verdict.reasons, d.created_at, r.at)) return; // left waiting: nothing is recorded yet

  // Low and Medium drafts use reader feedback and the ordinary writing budgets.
  // Approval and delivery are checked independently after a version reaches High.
  const pendingKey = `${org}|${d.company_id}`;
  if (kind !== "REPLY" && shouldRewrite(verdict.reasons) && !pendingDraftTasks.has(pendingKey) && !askedRecently(pendingKey, r.at)) {
    let wrote = false;
    await attempt(r, "rewrite", async () => {
      const spend = spendDraftPlace(r, "drafts_written", r.settings.companies_per_day);
      const outreach = kind === "FOLLOW_UP" && d.parent_draft_id ? await r.store.getOutreachByDraft(org, d.parent_draft_id) : null;
      const written = kind === "FIRST" ? await writeFirstDraft(r.ctx, d.company_id, spend)
        : outreach ? await requestFollowUpRow(r.ctx, r.store, { outreach_id: outreach.id }, spend) : { declined: true } as const;
      if ("row" in written) {
        wrote = true;
        r.fresh.add(written.row.id);
        r.counts.drafts_written += 1;
      } else if ("pending" in written) {
        wrote = true;
        askedPending.set(pendingKey, r.at.getTime());
        pendingDraftTasks.set(pendingKey, written.pending.task_id);
      }
    });
    if (wrote) return;
  }
  await hold(r, d, prior, verdict.reasons, verdict.band, verdict.overall);
}

async function stepGate(r: OrgRun): Promise<void> {
  const org = r.ctx.org.id;
  // the drafts the system itself wrote (the selection is made in SQL, before any limit), in pages: a long list is never cut at the first page
  const waiting = await listDraftsWaiting(r.store, org, GATE_CAP);
  if (waiting.length === 0) return;
  const decisions = new Map((await r.store.getAutopilotDecisions(org, waiting.map((d) => d.id))).map((x) => [x.draft_id, x]));
  // new drafts first, then the held ones that were looked at longest ago (at most HELD_RECHECK_PER_PASS): a pile of held drafts costs a bounded number of reads and never keeps a new draft waiting.
  // A held draft whose reasons, band and score are the same as recorded is neither written nor audited again (see `hold`).
  const undecided = waiting.filter((d) => !decisions.has(d.id));
  const held = waiting
    .filter((d) => decisions.get(d.id)?.decision === "HELD")
    .sort((a, b) => (heldLookedAt.get(a.id) ?? 0) - (heldLookedAt.get(b.id) ?? 0))
    .slice(0, HELD_RECHECK_PER_PASS);
  if (heldLookedAt.size > 20_000) heldLookedAt.clear();
  const facts = await loadOrgFacts(r.store, org, r.at);
  for (const d of [...undecided, ...held]) {
    if (!(await more(r))) return;
    if (decisions.get(d.id)?.decision === "HELD") heldLookedAt.set(d.id, r.at.getTime());
    await attempt(r, "gate", () => gateOne(r, d, decisions.get(d.id), facts));
  }
  // a draft that has a RELEASED decision and is waiting again (a person took the approval back) is not released a second time: it is not in either list
}

// ---------------------------------------------------------------------------------------------------------------------
// f: the queue
// ---------------------------------------------------------------------------------------------------------------------

async function stepQueue(r: OrgRun): Promise<void> {
  const org = r.ctx.org.id;
  const facts = await loadOrgFacts(r.store, org, r.at);
  const companionReady = facts.li.enabled && !facts.li.paused && !facts.li.kill_switch && facts.devices >= 1;
  if (!companionReady) return; // off, paused, stopped or no paired computer: nothing is queued
  let roles: Promise<string[]> | undefined;
  for (const d of await listReleasedByAutopilot(r.store, org, QUEUE_CAP)) {
    if (!(await more(r))) return;
    // CR-018 F4: an answer is queued only while answering and reading are on, a booking link is saved and the text holds THAT link. Otherwise it is stopped for good: its approval is taken back (a safety net for
    // the sweep at the switch; a task the claim cancelled for the same reason leaves the draft here too), so an old answer or an old link is never queued or delivered.
    if (d.sequence === 3) {
      const problem = answerProblem(await r.store.getAutopilotSettings(org), messageOf(d.segments));
      if (problem !== null) {
        await attempt(r, "queue", async () => {
          await withdrawAnswer(r.store, r.ctx.org, d, problem, r.at);
        });
        continue;
      }
    }
    if (d.sequence !== 3 && !(await hasHighReaderScore(r.store, org, d.id, d.version))) continue;
    // a draft that has a task is not queued again, except one the system itself took back when Autopilot was switched off or paused (AUTOPILOT_STOPPED): that is the only task that does not count.
    // A task a person cancelled, that a kill switch cancelled, or that ended is the person's to decide.
    const tasks = await r.store.listTasksOfDraft(org, d.id, TASK_STATES);
    if (tasks.some((t) => !(t.state === "CANCELLED" && (t.result_code === "AUTOPILOT_STOPPED" || t.result_code === "OUTREACH_NOT_QUALIFIED")))) continue;
    const contact = await contactForDraft(r.store, org, d, r.at);
    if (!contact) continue;
    if (d.sequence === 1 && (contact.thread_closed_at !== null || !contactAllowed(contact, r.at))) continue;
    if (d.sequence === 3 && contact.connection_state !== "CONNECTED") continue; // an answer goes to a connected contact only (the reply came from one); the system never sends a request for it
    await attempt(r, "queue", async () => {
      if (d.sequence === 1 || contact.connection_state === "NOT_CONNECTED") {
        roles ??= titleKeywordsOfOrg(r.store, org);
        if (!(await autopilotContactPolicy(r.store, org, d.company_id, await roles, r.at))) return;
      }
      if (d.sequence !== 3) {
        await refreshOutreachQualification(r.store, org, contact, r.at);
        if (!(await hasQualifiedOutreach(r.store, org, contact, r.at)) || !(await more(r))) return;
      }
      if (contact.connection_state === "NOT_CONNECTED") {
        await queueTask(r.ctx, { kind: "CONNECT", contact_id: contact.id }); // the request goes first; the message waits for it
        await take(r, "queued", AUTOPILOT_NO_LIMIT);
        r.counts.queued += 1;
      }
      await queueTask(r.ctx, { kind: "MESSAGE", contact_id: contact.id, draft_id: d.id, follow_up_days: null });
      await take(r, "queued", AUTOPILOT_NO_LIMIT);
      r.counts.queued += 1;
    });
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// g: follow-ups (only when the reply check exists)
// ---------------------------------------------------------------------------------------------------------------------

async function stepFollowUps(r: OrgRun): Promise<number> {
  if (!followUpsAllowed()) return 0; // the system does not know whether the prospect has answered or asked to stop: it asks for nothing
  if (r.settings.read_replies !== true) return 0; // CR-018 F3: with the reply reading off the system cannot know either: no automatic follow-up
  const org = r.ctx.org.id;
  const rows = await r.store.listOutreach(org, { filter: "no_outcome", today: r.day, limit: FOLLOW_UP_SCAN });
  let requested = 0;
  for (const m of rows) {
    if (!(await more(r))) break;
    if (m.source !== "companion") continue; // only a message the system's companion delivered
    if (sentDaysAgo(m.sent_on, r.day) < r.settings.follow_up_after_days) continue;
    const key = `${org}|follow|${m.id}`;
    if (askedRecently(key, r.at)) continue;
    const parent = await r.store.getDraft(org, m.draft_id);
    if (!parent || parent.sequence !== 1) continue;
    if ((await r.store.listCompanyDrafts(org, m.company_id, 2)).length > 0) continue; // ONE follow-up per first message, whatever became of it
    // a clean read: the contact's conversation was read within the last day and nothing came back (a message with no contact the system wrote to is skipped)
    const contact = await followUpContactOf(r.store, org, m);
    if (!contact) continue;
    const wroteBack = (await r.store.listRepliesForContact(org, contact.id)).length > 0;
    if (!cleanReadForFollowUp(true, { reply_checked_at: contact.reply_checked_at, thread_closed_at: contact.thread_closed_at, do_not_contact: contact.do_not_contact, has_reply: wroteBack }, r.at)) continue;
    let stop = false;
    await attempt(r, "follow-up", async () => {
      const written = await requestFollowUpRow(r.ctx, r.store, { outreach_id: m.id }, spendDraftPlace(r, "follow_ups_requested", AUTOPILOT_LIMIT_CEILINGS.companies_per_day));
      if ("declined" in written) stop = true;
      else if ("pending" in written) askedPending.set(key, r.at.getTime());
      else {
        r.fresh.add(written.row.id);
        requested += 1;
        r.counts.follow_ups_requested += 1;
      }
    });
    if (stop) break;
  }
  return requested;
}

// ---------------------------------------------------------------------------------------------------------------------
// One organization, and the run
// ---------------------------------------------------------------------------------------------------------------------

async function tickOrg(store: Store, org: { id: string; name: string }, deadline: number): Promise<Counts | null> {
  const at = linkedinNow();
  const owner = randomUUID();
  let claimed = false;
  try {
    claimed = await store.claimAutopilotTick(org.id, at.toISOString(), new Date(at.getTime() + TICK_LEASE_MS).toISOString(), owner);
  } catch (e) {
    console.warn(`Autopilot: an organization's tick could not start (${kindOf(e)}).`);
    return null;
  }
  if (!claimed) return null; // another tick holds it, or it was switched off or paused a moment ago
  // M6: a cancelled organization is read-only; cancelling also pauses Autopilot, and this check stops a tick that was already past the claim (or a pause that did not finish).
  try {
    if (await isOrgCancelled(store, org.id)) {
      await store.releaseAutopilotTick(org.id, at.toISOString(), owner);
      return null;
    }
  } catch (e) {
    console.warn(`Autopilot: an organization's cancellation could not be checked (${kindOf(e)}).`);
    await store.releaseAutopilotTick(org.id, at.toISOString(), owner).catch(() => undefined);
    return null;
  }
  try {
    return await runAsAutopilot(async () => {
      const settings = await store.getAutopilotSettings(org.id);
      if (!settings || !settings.enabled || settings.paused) return null;
      const r: OrgRun = {
        store,
        ctx: autopilotContext(org),
        settings,
        at,
        day: (await linkedinAndDay(store, org.id, at)).day,
        owner,
        deadline,
        stopped: false,
        counts: zeroCounts(),
        failures: 0,
        scoreRequests: 0,
        fresh: new Set<string>(),
      };
      const steps: [string, (run: OrgRun) => Promise<void>][] = [
        ["offers", (run) => runOffersStep(envOf(run))], // the system chooses its own offers for the current ICP version (owner decision 2026-12-20)
        ["discovery", stepDiscovery],
        ["confirm", stepConfirm],
        ["research", stepResearch],
        ["people", (run) => runPeopleStep(envOf(run))], // F2: FIND_CONTACTS for researched companies without a contact (its own switch)
        ["reply-read", (run) => runReplyReadStep(envOf(run))], // F3: CHECK_REPLY for contacts due a look, and classify what was read (its own switch)
        ["answers", (run) => runAnswerStep(envOf(run))], // F4: close, hand over or write an answer (a sequence 3 draft) for each classified reply (its own switch)
        ["draft", stepDrafts],
        ["gate", stepGate],
        ["queue", stepQueue],
      ];
      for (const [name, step] of steps) {
        if (!(await proceed(r))) break;
        await attempt(r, name, () => step(r));
      }
      if (!r.stopped && followUpsAllowed() && (await proceed(r))) {
        let followUps = 0;
        await attempt(r, "follow-up", async () => {
          followUps = await stepFollowUps(r);
        });
        if (followUps > 0) {
          // the follow-up goes through the gate and the queue like any other draft
          if (await proceed(r)) await attempt(r, "gate", () => stepGate(r));
          if (await proceed(r)) await attempt(r, "queue", () => stepQueue(r));
        }
      }
      // Autopilot switched off or paused while the pass ran (a task could have been queued in the moment between an Admin's switch and the pass noticing): take back what it queued
      let takenBack = 0;
      const end = await store.getAutopilotSettings(org.id);
      if (!end || !end.enabled || end.paused) takenBack = await cancelAutopilotTasks(store, org.id, linkedinNow());
      const did = Object.values(r.counts).some((n) => n > 0);
      if (did || r.failures > 0 || takenBack > 0) {
        await auditAutopilot(store, org.id, null, "AUTOPILOT_TICK", { type: "autopilot_settings", id: org.id }, { ...r.counts, failures: r.failures, ...(takenBack > 0 ? { tasks_cancelled: takenBack } : {}) });
      }
      return r.counts;
    });
  } catch (e) {
    console.warn(`Autopilot: an organization's tick failed (${kindOf(e)}).`);
    return null;
  } finally {
    try {
      await store.releaseAutopilotTick(org.id, linkedinNow().toISOString(), owner); // only while the lease is still this tick's own
    } catch (e) {
      console.warn(`Autopilot: an organization's tick lease could not be released (${kindOf(e)}).`);
    }
  }
}

/**
 * Runs one pass for every organization whose Autopilot is on and not paused, the one whose last tick is oldest first (or for one organization, with `orgId`, asked for directly). An organization
 * whose tick fails or is already running is skipped. Returns counts only. It throws an INTERNAL `ApiError` (the route answers 500 with a fixed sentence) only when it could not list the
 * organizations at all: a database that is down is not "0 organizations". Callers: the secret-protected route, the in-process timer and the companion's claim (lib/server/autopilot-runner.ts; the
 * last two catch it). Before the organization loop it removes expired reply texts for every organization (`purgeExpiredReplyTexts`), whatever any organization's Autopilot state; a failure there is
 * logged by kind and never stops the run.
 */
export async function runAutopilotTick(orgId?: string): Promise<AutopilotTickResult> {
  const total: AutopilotTickResult = { organizations: 0, ...zeroCounts() };
  let store: Store;
  let orgs: { id: string; name: string }[];
  try {
    store = autopilotAuditStore((await getDeps()).store);
    orgs = await store.listActiveAutopilotOrgs(MAX_ORGS_PER_RUN, orgId);
  } catch (e) {
    console.warn(`Autopilot: the tick could not list organizations (${kindOf(e)}).`);
    throw new ApiError("INTERNAL", TICK_FAILED_MESSAGE);
  }
  const deadline = wallClock() + budgetMs;
  // a privacy rule, not a feature: the texts of replies past their retention time are removed whatever any organization's Autopilot is (on, paused, off, no read_replies). Bounded, once per run, before the loop.
  try {
    await purgeExpiredReplyTexts(store, linkedinNow());
  } catch (e) {
    console.warn(`Autopilot: the tick could not remove expired reply texts (${kindOf(e)}).`);
  }
  // Milestone 6 privacy: the retention job (old findings, drafts, logs, finished tasks, unused contacts, and the cancelled organizations whose time is up). Bounded (one batch per step), at most once an hour
  // for this process, only for the run over every organization (a run for one organization, from the companion's claim, skips it), and a failure is logged by kind and never stops the run.
  if (orgId === undefined) await runRetentionFromTick(store, linkedinNow());
  for (const org of orgs) {
    if (wallClock() >= deadline) break; // the run's time budget is used up: the organizations not reached are first in line next time (oldest last tick first)
    const counts = await tickOrg(store, org, deadline);
    if (!counts) continue;
    total.organizations += 1;
    for (const k of Object.keys(counts) as (keyof Counts)[]) total[k] += counts[k];
  }
  return total;
}
