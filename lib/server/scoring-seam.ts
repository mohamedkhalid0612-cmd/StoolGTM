/**
 * The seam between the backend and `computeScore` (lib/research/scoring.ts, written in parallel by WS-AI; signature in
 * lib/contracts/evidence.ts). Nothing else in the backend imports the scoring function.
 *
 * JOIN AT MERGE (coordinator): replace `standInComputeScore` below by `import { computeScore } from "@/lib/research/scoring"` and make
 * `defaultComputeScore` that function. Until then the STAND-IN decides only the three outcomes it can decide safely (NO_EVIDENCE,
 * NEEDS_RESOLUTION, SCORED) and marks every criterion UNKNOWN: it never invents a MET or a NOT_MET.
 */
import type { ScoringInput, ScoringOutcome } from "@/lib/contracts";
import { MIN_VERIFIED_FACTS_FOR_DRAFT } from "@/lib/contracts";

export type ComputeScore = (input: ScoringInput) => ScoringOutcome;

/** STAND-IN for WS-AI's `computeScore`. Not the scoring rules: see the file header. */
export const standInComputeScore: ComputeScore = (input) => {
  const usable = input.findings.filter((f) => f.label === "VERIFIED_SOURCE" || f.label === "REGISTRY");
  if (input.findings.some((f) => f.label === "CONFLICTING")) {
    return {
      status: "NEEDS_RESOLUTION",
      score: null,
      reason: "Two facts disagree. A reviewer must pick the one that is right before this company can be scored.",
      usable_facts: usable.length,
      findings: input.findings,
    };
  }
  if (usable.length < MIN_VERIFIED_FACTS_FOR_DRAFT) {
    return { status: "NO_EVIDENCE", score: null, reason: "Fewer than 2 verified facts were found, so there is nothing to score.", usable_facts: usable.length, findings: input.findings };
  }
  const ids = ["C1_industry", "C2_size", ...(input.icp.signals.includes("expansion") ? ["C3_expansion"] : []), ...(input.icp.signals.includes("hiring") ? ["C4_hiring"] : [])];
  return {
    status: "SCORED",
    score: {
      company_id: input.company_id,
      icp_version: input.icp_version,
      criteria: ids.map((id) => ({ id, result: "UNKNOWN" as const, fact_ids: [], explanation: "The scoring rules are not connected yet.", basis: "NONE" as const })),
      summary: { met: 0, not_met: 0, unknown: ids.length },
    },
    reason: null,
    usable_facts: usable.length,
    findings: input.findings,
  };
};

let override: ComputeScore | null = null;

/** Tests replace the scoring function. */
export function setComputeScore(fn: ComputeScore | null): void {
  override = fn;
}

export const getComputeScore = (): ComputeScore => override ?? standInComputeScore;
