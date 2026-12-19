/**
 * Pure helpers for M4 evidence (PRD v2.2 FR-PRV, FR-SCR, FR-RES-7): stored finding -> `FindingView`, stored score -> `ScoreResult`,
 * open conflicts, and the findings handed to `computeScore`. No database, no network.
 */
import type { FindingView, IcpInput, ScoreResult, ScoringInput, ScoringOutcome } from "@/lib/contracts";
import { Finding, Score } from "@/lib/contracts";
import { isStale } from "@/lib/research/verify";

export type Resolution = "CHOSEN" | "REJECTED";

/** A finding as stored: the contract `Finding` (nulls removed) plus the reviewer's decision. */
export interface StoredFinding extends Finding {
  resolution: Resolution | null;
}

/** A score row as stored (`scores` table). `criteria` and `summary` are '[]' and '{}' when there is no score. */
export interface StoredScore {
  run_id: string | null;
  icp_version: number;
  status: "SCORED" | "NO_EVIDENCE" | "NEEDS_RESOLUTION";
  reason: string | null;
  usable_facts: number;
  criteria: unknown;
  summary: unknown;
  created_at: string;
}

const iso = (s: string): string => new Date(s).toISOString();

/**
 * The label a reader should see: a fact a reviewer chose is no longer in conflict. A chosen fact that has a source and a quote
 * is VERIFIED_SOURCE; one without (the "Name in your file" fact) is the user's own data, so it is USER_SUPPLIED and never counts
 * as a verified fact (FR-PRV-2, M4 audit 2026-11-25).
 */
export function effectiveLabel(f: StoredFinding): Finding["label"] {
  if (f.label === "CONFLICTING" && f.resolution === "CHOSEN") return f.source_url && f.snippet ? "VERIFIED_SOURCE" : "USER_SUPPLIED";
  return f.label;
}

/** Findings that disagree with each other and have not been resolved: unresolved CONFLICTING facts, at least two on the same field. */
export function openConflictFindings(rows: readonly StoredFinding[]): StoredFinding[] {
  const open = rows.filter((f) => f.label === "CONFLICTING" && f.resolution === null && !!f.field);
  const perField = new Map<string, number>();
  for (const f of open) perField.set(f.field as string, (perField.get(f.field as string) ?? 0) + 1);
  return open.filter((f) => (perField.get(f.field as string) ?? 0) >= 2);
}

/** Why a fact may not be cited, in plain English; null when it may be cited. */
function noteFor(f: StoredFinding, staleByAge: boolean, freshnessMonths: number | null): string | null {
  if (f.resolution === "REJECTED") return "A reviewer rejected this fact because another fact on the same point was chosen.";
  if (f.label === "AI_HYPOTHESIS") return "AI guess, not verified. It cannot be used in a message.";
  if (f.label === "STALE" || staleByAge) return freshnessMonths ? `Older than your ${freshnessMonths}-month limit.` : "Older than your freshness limit.";
  if (f.label === "CONFLICTING" && f.resolution === null) return "This disagrees with another fact. A reviewer must pick the one that is right.";
  return null;
}

/**
 * `citable` is true only for usable verified, registry or user supplied facts that are not stale, conflicting or rejected (FR-PRV-3, FR-PRV-4).
 * Staleness is also checked against today, because a fact stored as fresh ages.
 */
export function toFindingView(f: StoredFinding, ctx: { today: Date; freshnessMonths: number | null }): FindingView {
  const label = effectiveLabel(f);
  const staleByAge = !!f.published_on && ctx.freshnessMonths !== null && label !== "STALE" && isStale(f.published_on, ctx.today, ctx.freshnessMonths);
  const usableLabel = label === "VERIFIED_SOURCE" || label === "REGISTRY" || label === "USER_SUPPLIED";
  const citable = usableLabel && f.resolution !== "REJECTED" && !staleByAge;
  return {
    id: f.id,
    claim: f.claim,
    ...(f.field ? { field: f.field } : {}),
    label: staleByAge ? "STALE" : label,
    ...(f.source_url ? { source_url: f.source_url } : {}),
    ...(f.retrieved_at ? { retrieved_at: iso(f.retrieved_at) } : {}),
    ...(f.published_on ? { published_on: f.published_on } : {}),
    ...(f.snippet ? { snippet: f.snippet } : {}),
    ...(f.signal_type ? { signal_type: f.signal_type } : {}),
    citable,
    resolution: f.resolution,
    note: citable ? null : noteFor(f, staleByAge, ctx.freshnessMonths),
  };
}

/** The findings `computeScore` sees: rejected facts are left out, a chosen fact counts as verified again. */
export function findingsForScoring(rows: readonly StoredFinding[]): Finding[] {
  // Finding.parse drops the `resolution` key (unknown keys are stripped).
  return rows.filter((f) => f.resolution !== "REJECTED").map((f) => Finding.parse({ ...f, label: effectiveLabel(f) }));
}

export function scoringInputFor(args: {
  companyId: string;
  icpVersion: number;
  icp: IcpInput;
  company: { country: string; employees: number | null };
  rows: readonly StoredFinding[];
  today: Date;
}): ScoringInput {
  return {
    company_id: args.companyId,
    icp_version: args.icpVersion,
    icp: {
      industries: args.icp.industries,
      countries: args.icp.countries,
      employees_min: args.icp.employee_size_mode === "role_selection" ? undefined : args.icp.employees_min,
      employees_max: args.icp.employee_size_mode === "role_selection" ? undefined : args.icp.employees_max,
      signals: args.icp.signals,
      exclusions: args.icp.exclusions,
      freshness_months: args.icp.freshness_months,
    },
    company: { country: args.company.country, employees: args.company.employees },
    findings: findingsForScoring(args.rows),
    today: args.today.toISOString().slice(0, 10),
  };
}

const NO_SCORE_REASON: Record<Exclude<ScoreResult["status"], "SCORED">, string> = {
  NOT_RESEARCHED: "This company has not been researched yet.",
  NO_EVIDENCE: "Fewer than 2 verified facts were found, so there is nothing to score.",
  NEEDS_RESOLUTION: "Two facts disagree. A reviewer must pick the one that is right before this company can be scored.",
};

export function notResearched(): ScoreResult {
  return { status: "NOT_RESEARCHED", score: null, reason: NO_SCORE_REASON.NOT_RESEARCHED, usable_facts: 0, created_at: null };
}

/** Stored score -> `ScoreResult`. A row that cannot be read is shown as not researched, never as a made-up score. */
export function toScoreResult(row: StoredScore | null, companyId: string): ScoreResult {
  if (!row) return notResearched();
  const created_at = iso(row.created_at);
  if (row.status === "SCORED") {
    const score = Score.safeParse({ company_id: companyId, icp_version: row.icp_version, criteria: row.criteria, summary: row.summary });
    if (!score.success) return { ...notResearched(), reason: "The saved score could not be read. Research the company again." };
    return { status: "SCORED", score: score.data, reason: null, usable_facts: row.usable_facts, created_at };
  }
  return { status: row.status, score: null, reason: (row.reason ?? NO_SCORE_REASON[row.status]).slice(0, 300), usable_facts: row.usable_facts, created_at };
}

/** What is stored for an outcome: `criteria` and `summary` stay non-null columns, so no score is '[]' and '{}'. */
export function scoreColumnsFor(outcome: ScoringOutcome, icpVersion: number) {
  const scored = outcome.status === "SCORED" && outcome.score;
  return {
    icp_version: outcome.score?.icp_version ?? icpVersion,
    status: outcome.status,
    reason: outcome.reason ? outcome.reason.slice(0, 300) : null,
    usable_facts: Math.max(0, Math.floor(outcome.usable_facts)),
    criteria: scored ? outcome.score!.criteria : [],
    summary: scored ? outcome.score!.summary : {},
  };
}

/** The company status after scoring (PRD 6.3). */
export function companyStatusFor(outcome: Pick<ScoringOutcome, "status">): "RESEARCHED" | "NO_EVIDENCE" | "NEEDS_RESOLUTION" {
  return outcome.status === "SCORED" ? "RESEARCHED" : outcome.status;
}

/** Counts by label, for audit details (never claims or snippets). */
export function labelCounts(findings: readonly Pick<Finding, "label">[]): Record<string, number> {
  const out: Record<string, number> = {};
  for (const f of findings) out[f.label] = (out[f.label] ?? 0) + 1;
  return out;
}
