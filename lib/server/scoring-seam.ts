/**
 * The seam between the backend and `computeScore` (lib/research/scoring.ts, written in parallel by WS-AI; signature in
 * lib/contracts/evidence.ts). Nothing else in the backend imports the scoring function.
 *
 * Joined to WS-AI's real `computeScore` by the coordinator at the M4 merge.
 */
import type { ScoringInput, ScoringOutcome } from "@/lib/contracts";
import { computeScore } from "@/lib/research/scoring";

export type ComputeScore = (input: ScoringInput) => ScoringOutcome;

let override: ComputeScore | null = null;

/** Tests replace the scoring function. */
export function setComputeScore(fn: ComputeScore | null): void {
  override = fn;
}

export const getComputeScore = (): ComputeScore => override ?? computeScore;
