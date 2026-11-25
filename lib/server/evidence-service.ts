/**
 * Evidence: findings, score and conflict resolution (PRD v2.2 FR-PRV, FR-SCR, FR-RES-7, AC15 to AC18, AC24; contract lib/contracts/evidence.ts).
 * The organization id always comes from the session. Another organization's company is 404 and audited (NFR-SEC-2).
 * Users only read findings and scores; every write is the server's, with the service role scoped by the verified organization id (ERR-CO-025).
 */
import type { FindingList, ResolutionInput, ScoreResult } from "@/lib/contracts";
import { companyStatusFor, openConflictFindings, scoringInputFor, toFindingView, toScoreResult } from "@/lib/domain/evidence";
import { blockedStatusOf } from "@/lib/domain/run";
import type { SessionContext } from "./auth";
import { getDeps } from "./deps";
import { ApiError } from "./errors";
import { loadCompany } from "./research-service";
import { getComputeScore } from "./scoring-seam";

let nowOverride: (() => Date) | null = null;
/** Tests fix "today" so the freshness rule is deterministic. */
export function setEvidenceClock(fn: (() => Date) | null): void {
  nowOverride = fn;
}
const now = (): Date => (nowOverride ? nowOverride() : new Date());

/** GET /api/companies/[id]/findings (all roles): the findings of the company's latest researched run, each with `citable`, `note` and `resolution`. */
export async function getFindings(ctx: SessionContext, companyId: string): Promise<FindingList> {
  const { store } = await getDeps();
  const company = await loadCompany(ctx, store, companyId);
  const evidence = await store.loadEvidence(ctx.org.id, company.id);
  const icp = await store.latestIcp(ctx.org.id);
  const today = now();
  const freshnessMonths = icp ? icp.criteria.freshness_months : null;
  return {
    run_id: evidence.runId,
    findings: evidence.rows.map((r) => toFindingView(r, { today, freshnessMonths })),
    injection_flagged: evidence.injectionFlagged,
  };
}

/** GET /api/companies/[id]/score (all roles): SCORED, NO_EVIDENCE, NEEDS_RESOLUTION or NOT_RESEARCHED. */
export async function getScore(ctx: SessionContext, companyId: string): Promise<ScoreResult> {
  const { store } = await getDeps();
  const company = await loadCompany(ctx, store, companyId);
  return toScoreResult(await store.getScore(ctx.org.id, company.id), company.id);
}

const NOTHING_TO_RESOLVE = "There is nothing to resolve for this company.";

/**
 * POST /api/companies/[id]/resolution (admin, reviewer). The reviewer picks the fact that is right: it becomes CHOSEN, the other
 * conflicting facts on the same field become REJECTED, the company is scored again, and it leaves NEEDS_RESOLUTION when nothing else
 * is in conflict. 409 when nothing is open or the fact is not part of an open conflict.
 */
export async function resolveConflict(ctx: SessionContext, companyId: string, input: ResolutionInput): Promise<ScoreResult> {
  const { store } = await getDeps();
  const org = ctx.org.id;
  const company = await loadCompany(ctx, store, companyId);

  const before = await store.loadEvidence(org, company.id);
  const open = openConflictFindings(before.rows);
  if (open.length === 0) throw new ApiError("CONFLICT", NOTHING_TO_RESOLVE);
  const chosen = open.find((f) => f.id === input.finding_id);
  if (!chosen) throw new ApiError("CONFLICT", "That fact is not part of an open conflict.");
  const rejected = open.filter((f) => f.field === chosen.field && f.id !== chosen.id).map((f) => f.id);

  const icp = await store.latestIcp(org);
  if (!icp) throw new ApiError("CONFLICT", "Set up an ICP first");

  const changed = await store.applyResolution(org, company.id, chosen.id, rejected);
  if (changed === 0) throw new ApiError("CONFLICT", NOTHING_TO_RESOLVE); // someone else resolved it first
  await store.audit({
    orgId: org,
    actor: ctx.user.id,
    action: "CONFLICT_RESOLVED",
    targetType: "company",
    targetId: company.id,
    details: { chosen_finding_id: chosen.id, rejected_finding_ids: rejected, field: chosen.field ?? null, ...(input.note ? { note: input.note.slice(0, 500) } : {}) },
  });

  // Score again, in code, from the findings that are left (rejected facts never decide).
  const after = await store.loadEvidence(org, company.id);
  const outcome = getComputeScore()(
    scoringInputFor({ companyId: company.id, icpVersion: icp.version, icp: icp.criteria, company: { country: company.country, employees: company.employees }, rows: after.rows, today: now() }),
  );
  await store.saveScore(org, company.id, after.runId, outcome, outcome.score?.icp_version ?? icp.version);
  await store.audit({ orgId: org, actor: ctx.user.id, action: "SCORE_SAVED", targetType: "company", targetId: company.id, details: { status: outcome.status, usable_facts: outcome.usable_facts, after: "resolution" } });

  // The company leaves NEEDS_RESOLUTION (unless a hold or a block was placed meanwhile, FR-SUP-3).
  const fresh = await store.getRunCompany(org, company.id);
  const next = companyStatusFor(outcome);
  if (fresh && blockedStatusOf(fresh.status) === null) await store.setCompanyStatus(org, company.id, next);
  if (after.runId && next !== "NEEDS_RESOLUTION") {
    await store.setResolvedRunStatus(org, after.runId, next, next === "RESEARCHED" ? "A reviewer resolved the conflict and the company was scored again." : "A reviewer resolved the conflict. Fewer than 2 verified facts remain, so there is nothing to score.");
  }

  return toScoreResult(await store.getScore(org, company.id), company.id);
}
