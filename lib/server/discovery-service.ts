/**
 * Lead discovery business operations (CR-006, M4b). Same shape as the offers flow: route handlers stay thin, every function takes the ActingContext
 * from the guard, the organization id is never read from input.
 *
 * Search results (titles, snippets, URLs) are untrusted data: this file never reads them as instructions, never sends them anywhere, and never
 * writes them to the audit log or to logs. The audit carries ids and counts only. Nothing is created or researched before the confirmation.
 */
import { homepageUrlOf } from "@/lib/research/discovery/run";
import {
  ConfirmShortlistResponse,
  DISCOVERY_RUNS_PER_DAY,
  type Candidate,
  type ConfirmShortlistResponse as ConfirmResponse,
  type DiscoveryRun,
  type FitItem,
  type DiscoveryState,
  type SetCandidateRemovedInput,
  type StartDiscoveryInput,
} from "@/lib/contracts";
import { acceptOutcome, buildDiscoveryState, candidateToRawRow, createdCompany, dedupeSignals, emptyDiscoveryCounts, isStale, SEARCH_LOST_MESSAGE, SEARCH_TIMEOUT_MS, STALE_MESSAGE, tallyResults, toConfirm } from "@/lib/domain/discovery";
import { hasAnyRole } from "@/lib/domain/roles";
import { uid, type ActingContext } from "./actor";
import { getDeps } from "./deps";
import { DiscoveryError, pageReaderForRun, runDiscoveryLogic, searchForRun } from "./discovery-seam";
import { ApiError, notFound } from "./errors";
import { decideAndStore } from "./import-service";
import { checkReachability, LAYA_DISPLAY_CUTOFF } from "@/lib/research/discovery/contact";
import { layaEstimatorFromEnv } from "./laya-client";
import { requireSelectedOffer } from "./offers-service";
import { startResearch } from "./research-service";
import type { Store } from "./store";
import { askerOf, hasRoomFor } from "./usage-service";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DAY_MS = 24 * 60 * 60 * 1000;

/** The gate's context as discovery needs it, or null when the gate refuses (no selected offer, no complete ICP): the run is then old. */
export async function currentSelection(ctx: ActingContext): Promise<{ icp_version: number; offer_id: string } | null> {
  try {
    const c = await requireSelectedOffer(ctx);
    return { icp_version: c.icp_version, offer_id: c.offer.id };
  } catch (e) {
    if (e instanceof ApiError && e.code === "CONFLICT") return null;
    throw e;
  }
}

const sinceDay = (): string => new Date(Date.now() - DAY_MS).toISOString();

async function loadRun(ctx: ActingContext, store: Store, id: string): Promise<DiscoveryRun> {
  if (!UUID.test(id)) throw notFound();
  const run = await store.getDiscoveryRun(ctx.org.id, id);
  if (run) return run;
  if (await store.existsInOtherOrg("discovery_run", id, ctx.org.id)) {
    await store.audit({ orgId: ctx.org.id, actor: uid(ctx), action: "CROSS_ORG_ACCESS_DENIED", targetType: "discovery_run", targetId: id });
  }
  throw notFound(); // another organization's run is indistinguishable from a missing one (NFR-SEC-2)
}

/** A run whose request died stays SEARCHING forever; after the timeout it is marked FAILED so the page can offer a new run. */
async function settleLostSearch(store: Store, orgId: string, run: DiscoveryRun): Promise<DiscoveryRun> {
  if (run.status !== "SEARCHING" || Date.now() - new Date(run.created_at).getTime() < SEARCH_TIMEOUT_MS) return run;
  await store.finishDiscoveryRun(orgId, run.id, { status: "FAILED", queries: run.queries, counts: run.counts, message: SEARCH_LOST_MESSAGE, candidates: [] });
  return (await store.getDiscoveryRun(orgId, run.id)) ?? run;
}

async function stateFor(ctx: ActingContext, store: Store, run: DiscoveryRun | null): Promise<DiscoveryState> {
  const settled = run ? await settleLostSearch(store, ctx.org.id, run) : null;
  return buildDiscoveryState({
    run: settled,
    candidates: settled ? await store.listCandidates(ctx.org.id, settled.id) : [],
    runsToday: await store.countAuditEvents(ctx.org.id, "DISCOVERY_RUN_STARTED", sinceDay()),
    current: await currentSelection(ctx),
  });
}

/** GET /api/discovery (all roles): the latest run with its shortlist, today's use of the allowance and whether the run is stale. */
export async function getDiscovery(ctx: ActingContext): Promise<DiscoveryState> {
  const { store } = await getDeps();
  const org = ctx.org.id;
  const [run, icp] = await Promise.all([store.getLatestDiscoveryRun(org), store.latestIcp(org)]);
  const [state, assessments] = await Promise.all([
    stateFor(ctx, store, run),
    icp && hasAnyRole(ctx.roles, ["reviewer"]) ? store.listOutreachQualifications(org, icp.version) : [],
  ]);
  return assessments.length ? { ...state, outreach_qualifications: assessments } : state;
}

/**
 * POST /api/discovery/runs (admin). Gate: a selected offer of the current complete ICP (409 otherwise). The provider must be set up (503) and the
 * daily allowance free (429), both checked BEFORE anything is searched. Answers the new state: a finished run, or a FAILED one with a plain message.
 */
export async function startDiscovery(ctx: ActingContext, input: StartDiscoveryInput = { signals: [] }): Promise<DiscoveryState> {
  const signals = dedupeSignals(input.signals); // chosen for THIS run only: they never change the ICP and never make the offers or the run stale
  const { store } = await getDeps();
  const context = await requireSelectedOffer(ctx); // 409 "Choose an offer first"
  if (context.criteria.industries.length === 0 || context.criteria.countries.length === 0) {
    throw new ApiError("CONFLICT", "Finish your ICP before finding companies: it needs at least one customer industry and one country.");
  }
  const search = searchForRun(); // 503 before anything is counted
  const latest = await store.getLatestDiscoveryRun(ctx.org.id);
  if (latest && latest.status === "SEARCHING" && Date.now() - new Date(latest.created_at).getTime() < SEARCH_TIMEOUT_MS) {
    throw new ApiError("CONFLICT", "A company search is already running. Please wait for it to finish."); // writes nothing, uses no allowance
  }

  // Cost guard: reserved BEFORE the search is called. The event is written first and counted afterwards, so parallel requests all count and at most
  // the allowed number get through. A refused attempt writes nothing.
  const limited = (): ApiError => new ApiError("RATE_LIMITED", `You have used all ${DISCOVERY_RUNS_PER_DAY} company searches for today. Please try again tomorrow, or work with the shortlist you have.`);
  const since = sinceDay();
  if ((await store.countAuditEvents(ctx.org.id, "DISCOVERY_RUN_STARTED", since)) >= DISCOVERY_RUNS_PER_DAY) throw limited();
  await store.audit({ orgId: ctx.org.id, actor: uid(ctx), action: "DISCOVERY_RUN_STARTED", targetType: "icp_version", targetId: String(context.icp_version), details: { icp_version: context.icp_version, offer_id: context.offer.id, signals } });
  if ((await store.countAuditEvents(ctx.org.id, "DISCOVERY_RUN_STARTED", since)) > DISCOVERY_RUNS_PER_DAY) throw limited();

  const run = await store.insertDiscoveryRun(ctx.org.id, { icpVersion: context.icp_version, offerId: context.offer.id, createdBy: uid(ctx), signals });
  try {
    const site = await store.getOrgWebsite(ctx.org.id);
    const reader = pageReaderForRun(); // real provider only; at most HOMEPAGE_CHECKS_PER_RUN pages, text never kept
    const outcome = await runDiscoveryLogic(context, search, site ? [site] : [], { signals, ...(reader ? { pageReader: reader } : {}) });
    const accepted = acceptOutcome(outcome);
    if (!accepted) throw new DiscoveryError("BAD_RESPONSE", "The search returned something we could not use. Please try again.");
    const empty = accepted.candidates.length === 0;
    const saved = await store.finishDiscoveryRun(ctx.org.id, run.id, {
      status: "SHORTLISTED",
      queries: accepted.queries,
      counts: accepted.counts,
      message: empty ? "No companies matched your ICP. Try widening it: add an industry or a country." : null,
      candidates: accepted.candidates,
    });
    if (saved) {
      await store.audit({ orgId: ctx.org.id, actor: uid(ctx), action: "DISCOVERY_RUN_COMPLETED", targetType: "discovery_run", targetId: run.id, details: { ...accepted.counts, queries: accepted.queries.length } });
    }
  } catch (e) {
    // A provider failure fails the run cleanly: a plain message, nothing else written. Only our own typed message is shown; anything else is generic.
    const message = e instanceof DiscoveryError ? e.message.slice(0, 300) : "The company search could not be completed right now. Please try again.";
    await store.finishDiscoveryRun(ctx.org.id, run.id, { status: "FAILED", queries: [], counts: emptyDiscoveryCounts(), message, candidates: [] });
    await store.audit({ orgId: ctx.org.id, actor: uid(ctx), action: "DISCOVERY_RUN_FAILED", targetType: "discovery_run", targetId: run.id, details: { kind: e instanceof DiscoveryError ? "provider" : "internal" } });
  }
  return stateFor(ctx, store, await store.getDiscoveryRun(ctx.org.id, run.id));
}

/** PUT /api/discovery/runs/[id]/candidates/[candidateId] (admin): remove or bring back one company before the confirmation. Idempotent. */
export async function setCandidateRemoved(ctx: ActingContext, runId: string, candidateId: string, input: SetCandidateRemovedInput): Promise<Candidate> {
  const { store } = await getDeps();
  const run = await loadRun(ctx, store, runId);
  if (!UUID.test(candidateId)) throw notFound();
  if (run.status === "CONFIRMED") throw new ApiError("CONFLICT", "This shortlist was already confirmed, so companies can no longer be removed.");
  if (run.status !== "SHORTLISTED") throw new ApiError("CONFLICT", "There is no shortlist to change.");
  const candidate = await store.setCandidateRemoved(ctx.org.id, run.id, candidateId, input.removed);
  if (!candidate) throw notFound();
  await store.audit({ orgId: ctx.org.id, actor: uid(ctx), action: "DISCOVERY_CANDIDATE_REMOVED", targetType: "discovery_candidate", targetId: candidate.id, details: { run_id: run.id, removed: input.removed } });
  return candidate;
}

/** Time allowed for one reachability check of a whole shortlist; companies not reached in time stay as they are. */
const REACHABILITY_BUDGET_MS = 300_000;

/**
 * POST /api/discovery/runs/[id]/reachability (admin; CR-009): checks the companies ALREADY on the shortlist, with no new search. For each company that is still
 * kept: its homepage (then /contact) is read, a contact route is looked for (kinds only) and, when the Laya service is on, its estimate is added as a labelled row.
 * A company with no contact route found, or whose pages cannot be read, is removed from the shortlist (the client can bring it back). Answers the new state.
 */
export async function checkShortlistReachability(ctx: ActingContext, runId: string): Promise<DiscoveryState> {
  const { store } = await getDeps();
  const run = await loadRun(ctx, store, runId);
  if (run.status === "CONFIRMED") throw new ApiError("CONFLICT", "This shortlist was already confirmed, so it can no longer be changed.");
  if (run.status !== "SHORTLISTED") throw new ApiError("CONFLICT", "There is no shortlist to check.");
  const reader = pageReaderForRun();
  if (!reader) throw new ApiError("AI_NOT_CONFIGURED", "Reading company websites is not set up, so contact routes cannot be checked yet.");
  const estimator = layaEstimatorFromEnv();
  const startedAt = Date.now();
  let removedCount = 0;
  let checked = 0;
  for (const c of await store.listCandidates(ctx.org.id, run.id)) {
    // A company the client removed by hand stays removed. One the earlier contact check removed (its contact row says no route) is checked again, so a
    // better reader (llms.txt, the www address) can bring it back; nothing here ever removes a company the client kept without a route being missing.
    const removedByCheck = c.removed && c.fit.some((f) => f.criterion === "contact" && !f.matched);
    if (c.removed && !removedByCheck) continue;
    if (Date.now() - startedAt > REACHABILITY_BUDGET_MS) break;
    // the host the search result showed (often www.), not the bare domain: some sites do not answer on the bare one
    const r = await checkReachability(homepageUrlOf(c.source_url) ?? `https://${c.domain}/`, reader, estimator);
    const rows: FitItem[] = [{ criterion: "contact", value: r.contact.join(", ") || (r.read ? "none found" : "page could not be read"), matched: r.contact.length > 0, via: r.viaLlms ? "llms" : "homepage" }];
    if (r.laya !== null) rows.push({ criterion: "laya", value: `${Math.round(r.laya * 100)}% reachable (model estimate)`, matched: r.laya >= LAYA_DISPLAY_CUTOFF, via: r.viaLlms ? "llms" : "homepage" });
    const fit = [...c.fit.filter((f) => f.criterion !== "contact" && f.criterion !== "laya"), ...rows];
    const unreachable = r.contact.length === 0;
    await store.updateCandidateFit(ctx.org.id, run.id, c.id, fit, unreachable);
    checked++;
    if (unreachable) removedCount++;
  }
  await store.audit({ orgId: ctx.org.id, actor: uid(ctx), action: "DISCOVERY_REACHABILITY_CHECKED", targetType: "discovery_run", targetId: run.id, details: { run_id: run.id, checked, removed: removedCount, laya: !!estimator } });
  return stateFor(ctx, store, await store.getDiscoveryRun(ctx.org.id, run.id));
}

async function confirmResponse(store: Store, orgId: string, runId: string): Promise<ConfirmResponse> {
  const run = await store.getDiscoveryRun(orgId, runId);
  if (!run) throw notFound();
  const candidates = await store.listCandidates(orgId, runId);
  return ConfirmShortlistResponse.parse({ run, candidates, ...tallyResults(candidates) });
}

/**
 * POST /api/discovery/runs/[id]/confirm (admin, `confirm: true` checked by the contract). Creates the companies the client kept through the SAME gates
 * as an import (suppression, existing client, duplicate, hold), then starts research for those the gates accepted. Idempotent: a run that is already
 * confirmed returns its result and starts nothing. A stale run is refused. Removed candidates are never created or researched.
 *
 * `opts` is the Autopilot's (CR-018): `pick` says which kept candidates it may confirm at all (never a country it does not know or that needs consent), and `take` spends one of its daily
 * places for each candidate, in shortlist order, until it says no. A candidate that is not picked or got no place stays undecided on the CONFIRMED run, and a later pass continues with it.
 * A person's confirmation passes no `opts` and confirms everything that was kept, as before.
 */
export interface ConfirmOptions {
  pick: (c: Candidate) => boolean;
  take: () => Promise<boolean>;
}

export async function confirmDiscovery(ctx: ActingContext, runId: string, opts?: ConfirmOptions): Promise<ConfirmResponse> {
  const { store } = await getDeps();
  const run = await loadRun(ctx, store, runId);
  if (run.status !== "SHORTLISTED" && run.status !== "CONFIRMED") throw new ApiError("CONFLICT", "There is no shortlist to confirm.");
  if (run.status === "SHORTLISTED") {
    if (isStale(run, await currentSelection(ctx))) throw new ApiError("CONFLICT", STALE_MESSAGE);
    if (toConfirm(await store.listCandidates(ctx.org.id, run.id)).length === 0) throw new ApiError("CONFLICT", "There are no companies to confirm: every company was removed or none was found.");
    if (!(await store.claimDiscoveryConfirm(ctx.org.id, run.id))) return confirmResponse(store, ctx.org.id, run.id); // another confirmation won
  }
  // Read the candidates AFTER the claim, so a company removed a moment ago is seen as removed. A run that is already CONFIRMED but still has
  // companies the gates have not decided (an earlier confirm failed half way) is finished here; a finished run starts nothing twice.
  let todo = toConfirm(await store.listCandidates(ctx.org.id, run.id));
  if (opts) {
    const places: Candidate[] = [];
    for (const c of todo) {
      if (!opts.pick(c)) continue;
      // M6: the Autopilot stops at the company limit instead of failing (a person's confirmation is refused with CAP_REACHED in `decideAndStore`)
      if (!(await hasRoomFor(store, askerOf(ctx), "active_companies", { adding: places.length + 1 }))) break;
      if (!(await opts.take())) break;
      places.push(c);
    }
    todo = places;
  }
  if (todo.length === 0) return confirmResponse(store, ctx.org.id, run.id);

  const today = new Date().toISOString().slice(0, 10);
  const rows = await decideAndStore(store, ctx, todo.map((c) => ({ raw: candidateToRawRow(c, today) })));
  let started = 0;
  const stillKept = new Set((await store.listCandidates(ctx.org.id, run.id)).filter((x) => !x.removed).map((x) => x.id)); // a removal that landed during the claim is honoured
  for (const [i, c] of todo.entries()) {
    const row = rows[i];
    const created = createdCompany(row.result) && row.company_id ? row.company_id : null;
    let researchStarted = false;
    if (row.result === "ACCEPTED" && created && stillKept.has(c.id)) {
      try {
        await startResearch(ctx, created); // the same rules and caps as a research started by hand
        researchStarted = true;
        started++;
      } catch {
        // A cap or a dispatch problem leaves the company created (status set by startResearch) and the candidate marked "not started". Nothing is logged: no console output in discovery code.
      }
    }
    await store.recordCandidateOutcome(ctx.org.id, c.id, { gateResult: row.result, companyId: created, researchStarted });
    if (created) {
      await store.audit({ orgId: ctx.org.id, actor: uid(ctx), action: "COMPANY_CREATED", targetType: "company", targetId: created, details: { via: "discovery", result: row.result, attested: false } });
    }
  }
  const response = await confirmResponse(store, ctx.org.id, run.id);
  const gateCounts = response.results; // counts by gate outcome only
  await store.audit({ orgId: ctx.org.id, actor: uid(ctx), action: "DISCOVERY_CONFIRMED", targetType: "discovery_run", targetId: run.id, details: { via: "discovery", ...gateCounts, research_started: started, removed: (await store.listCandidates(ctx.org.id, run.id)).filter((c) => c.removed).length } });
  return response;
}
