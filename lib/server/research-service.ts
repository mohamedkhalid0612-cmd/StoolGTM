/**
 * Research runs: start, read, cancel, retry (PRD v2.2 FR-RES, FR-DUP-5, FR-CAP-4, NFR-REL; contract lib/contracts/run.ts).
 * The organization id always comes from the session. Another organization's company or run is 404 and audited
 * (CROSS_ORG_ACCESS_DENIED, NFR-SEC-2). Users only read research tables; every write is the server's (ERR-CO-025).
 */
import type { LatestRun, RunDetail, RunSummary } from "@/lib/contracts";
import { MAX_RUN_ATTEMPTS } from "@/lib/contracts";
import { blockedMessage, blockedStatusOf, isActiveRunStatus, toRunDetail, toRunSummary, usagePeriod } from "@/lib/domain/run";
import type { SessionContext } from "./auth";
import { getDeps } from "./deps";
import { ApiError, notFound } from "./errors";
import { resolveRunDispatcher } from "./run-dispatch";
import type { Store } from "./store";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const LOG_LIMIT = 500;

export interface StartResult {
  /** 202: a new run was queued. 200: the company already had an active run, returned as is. */
  httpStatus: 200 | 202;
  run: RunSummary;
}

/** The company of the caller's organization, or 404 (another organization's company is audited as CROSS_ORG_ACCESS_DENIED). */
export async function loadCompany(ctx: SessionContext, store: Store, id: string) {
  if (!UUID.test(id)) throw notFound();
  const company = await store.getRunCompany(ctx.org.id, id);
  if (!company) {
    if (await store.existsInOtherOrg("company", id, ctx.org.id)) {
      await store.audit({ orgId: ctx.org.id, actor: ctx.user.id, action: "CROSS_ORG_ACCESS_DENIED", targetType: "company", targetId: id });
    }
    throw notFound();
  }
  return company;
}

async function loadRun(ctx: SessionContext, store: Store, id: string) {
  if (!UUID.test(id)) throw notFound();
  const run = await store.getRun(ctx.org.id, id);
  if (!run) {
    if (await store.existsInOtherOrg("run", id, ctx.org.id)) {
      await store.audit({ orgId: ctx.org.id, actor: ctx.user.id, action: "CROSS_ORG_ACCESS_DENIED", targetType: "research_run", targetId: id });
    }
    throw notFound();
  }
  return run;
}

/** Hands a queued run over. A failure leaves nothing stuck: the run is cancelled, the company gets its status back. */
async function dispatchOrUndo(ctx: SessionContext, store: Store, runId: string, companyId: string, previous: Parameters<Store["setCompanyStatus"]>[2]): Promise<void> {
  try {
    await resolveRunDispatcher(store).dispatch({ orgId: ctx.org.id, runId });
  } catch (e) {
    console.error("Research dispatch failed:", e instanceof Error ? e.name : "unknown");
    await store.cancelQueuedRun(ctx.org.id, runId, "The research could not be started. Please try again.");
    await store.setCompanyStatus(ctx.org.id, companyId, previous);
    throw new ApiError("INTERNAL", "The research could not be started. Please try again.");
  }
}

/** POST /api/companies/[id]/research (admin, researcher). The rules run in this order; the first one that stops wins. */
export async function startResearch(ctx: SessionContext, companyId: string): Promise<StartResult> {
  const { store } = await getDeps();
  const org = ctx.org.id;

  // 1. The company must be in the caller's organization (else 404).
  const company = await loadCompany(ctx, store, companyId);

  // 2. A COMPLETE ICP must exist (AC02, FR-ICP-4, CR-007): `latestIcp` reads the latest complete version only, so an incomplete draft never starts research.
  const icp = await store.latestIcp(org);
  if (!icp) {
    await store.audit({ orgId: org, actor: ctx.user.id, action: "RESEARCH_REFUSED_NO_ICP", targetType: "company", targetId: company.id });
    const hasDraft = (await store.listIcpVersions(org)).length > 0;
    throw new ApiError("CONFLICT", hasDraft ? "Finish your ICP first: add a customer industry and a country" : "Set up an ICP first");
  }

  // 3. Gates: suppressed, existing client, duplicate, on hold. Nothing is fetched (AC09, AC19).
  const blocked = blockedStatusOf(company.status);
  if (blocked) {
    await store.audit({ orgId: org, actor: ctx.user.id, action: "RESEARCH_REFUSED_BLOCKED", targetType: "company", targetId: company.id, details: { blocked } });
    throw new ApiError("CONFLICT", blockedMessage(blocked));
  }

  // 4. An active run is returned, never a second one (FR-DUP-5, AC08).
  const active = await store.getActiveRun(org, company.id);
  if (active) {
    await store.audit({ orgId: org, actor: ctx.user.id, action: "RUN_ALREADY_ACTIVE", targetType: "research_run", targetId: active.id, details: { company_id: company.id } });
    return { httpStatus: 200, run: toRunSummary(active) };
  }

  // 5. Monthly cap.
  const caps = await store.getOrgCaps(org);
  const period = usagePeriod(new Date());
  const used = await store.getUsage(org, period, "research_runs");
  if (used >= caps.research_runs_per_month) {
    await store.setCompanyStatus(org, company.id, "CAP_REACHED");
    await store.audit({ orgId: org, actor: ctx.user.id, action: "CAP_REACHED", targetType: "company", targetId: company.id, details: { cap: caps.research_runs_per_month, used } });
    throw new ApiError("CONFLICT", "Your monthly research limit has been reached. It resets next month.");
  }

  // 6. Insert the run, count it, audit it, hand it over.
  const inserted = await store.insertRun(org, company.id, "Waiting to start");
  if (!inserted.ok) {
    // A concurrent start won the one-active-run index: return that run.
    const winner = await store.getActiveRun(org, company.id);
    if (!winner) throw new ApiError("CONFLICT", "Research could not be started. Please try again.");
    await store.audit({ orgId: org, actor: ctx.user.id, action: "RUN_ALREADY_ACTIVE", targetType: "research_run", targetId: winner.id, details: { company_id: company.id } });
    return { httpStatus: 200, run: toRunSummary(winner) };
  }
  await store.incrementUsage(org, period, "research_runs");
  await store.setCompanyStatus(org, company.id, "QUEUED");
  await store.audit({ orgId: org, actor: ctx.user.id, action: "RESEARCH_STARTED", targetType: "research_run", targetId: inserted.run.id, details: { company_id: company.id, icp_version: icp.version } });
  await dispatchOrUndo(ctx, store, inserted.run.id, company.id, company.status);
  return { httpStatus: 202, run: toRunSummary(inserted.run) };
}

/** GET /api/companies/[id]/research (all roles): the latest run with its log, or `{ run: null }`. */
export async function getLatestRun(ctx: SessionContext, companyId: string): Promise<LatestRun> {
  const { store } = await getDeps();
  const company = await loadCompany(ctx, store, companyId);
  const run = await store.getLatestRun(ctx.org.id, company.id);
  if (!run) return { run: null };
  return { run: toRunDetail(run, await store.listRunLog(ctx.org.id, run.id, LOG_LIMIT)) };
}

/** GET /api/runs/[id] (all roles). */
export async function getRunDetail(ctx: SessionContext, runId: string): Promise<RunDetail> {
  const { store } = await getDeps();
  const run = await loadRun(ctx, store, runId);
  return toRunDetail(run, await store.listRunLog(ctx.org.id, run.id, LOG_LIMIT));
}

/**
 * POST /api/runs/[id]/cancel (admin, researcher). A QUEUED run becomes CANCELLED at once; a running run gets
 * `cancel_requested` and stops before its next page read, keeping what it found (FR-CAP-4, AC33). Asking twice is fine.
 */
export async function cancelRun(ctx: SessionContext, runId: string): Promise<RunSummary> {
  const { store } = await getDeps();
  const run = await loadRun(ctx, store, runId);
  if (!isActiveRunStatus(run.status)) throw new ApiError("CONFLICT", "This research run has already finished.");

  let when: "queued" | "running" = "running";
  if (run.status === "QUEUED" && (await store.cancelQueuedRun(ctx.org.id, run.id, "Cancelled before it started"))) {
    when = "queued";
    const company = await store.getRunCompany(ctx.org.id, run.company_id);
    if (company && blockedStatusOf(company.status) === null) await store.setCompanyStatus(ctx.org.id, company.id, "CANCELLED");
  } else if (!(await store.requestRunCancel(ctx.org.id, run.id))) {
    throw new ApiError("CONFLICT", "This research run has already finished.");
  }
  await store.audit({ orgId: ctx.org.id, actor: ctx.user.id, action: "RUN_CANCELLED", targetType: "research_run", targetId: run.id, details: { company_id: run.company_id, when } });
  const fresh = await store.getRun(ctx.org.id, run.id);
  return toRunSummary(fresh ?? run);
}

/** POST /api/runs/[id]/retry (admin, researcher). Only a FAILED run with fewer than 3 attempts; the gates are checked again. */
export async function retryRun(ctx: SessionContext, runId: string): Promise<RunSummary> {
  const { store } = await getDeps();
  const run = await loadRun(ctx, store, runId);
  if (run.status !== "FAILED") throw new ApiError("CONFLICT", "Only a research run that failed can be tried again.");
  if (run.attempts >= MAX_RUN_ATTEMPTS) throw new ApiError("CONFLICT", `This run was already tried ${MAX_RUN_ATTEMPTS} times. Start research again instead.`);

  const company = await store.getRunCompany(ctx.org.id, run.company_id);
  if (!company) throw notFound();
  const blocked = blockedStatusOf(company.status);
  if (blocked) {
    await store.audit({ orgId: ctx.org.id, actor: ctx.user.id, action: "RESEARCH_REFUSED_BLOCKED", targetType: "company", targetId: company.id, details: { blocked, retry: true } });
    throw new ApiError("CONFLICT", blockedMessage(blocked));
  }

  const res = await store.retryRun(ctx.org.id, run.id, "Waiting to start");
  if (res === "active_exists") throw new ApiError("CONFLICT", "This company already has a research run in progress.");
  if (res === "not_failed") throw new ApiError("CONFLICT", "Only a research run that failed can be tried again.");
  await store.setCompanyStatus(ctx.org.id, company.id, "QUEUED");
  await store.audit({ orgId: ctx.org.id, actor: ctx.user.id, action: "RUN_RETRIED", targetType: "research_run", targetId: run.id, details: { company_id: company.id, attempts: run.attempts } });
  await dispatchOrUndo(ctx, store, run.id, company.id, "FAILED");
  const fresh = await store.getRun(ctx.org.id, run.id);
  return toRunSummary(fresh ?? { ...run, status: "QUEUED" });
}
