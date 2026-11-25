/**
 * Milestone 4 contracts: findings, scores and conflict resolution (PRD v2.2 FR-PRV, FR-SCR, FR-RES-7).
 * Owner: coordinator. Workstreams import from here and request changes through the coordinator.
 *
 * M4 API surface (WS-BE implements, WS-FE consumes; JSON; organization always from the session, never from input):
 *   GET  /api/companies/[id]/findings    -                  -> FindingList      all roles (findings of the LATEST finished run; 404 for another organization)
 *   GET  /api/companies/[id]/score       -                  -> ScoreResult      all roles (404 for another organization)
 *   POST /api/companies/[id]/resolution  ResolutionInput    -> ScoreResult      admin, reviewer. Picks which of two CONFLICTING facts is right
 *        (AC17, AC18): the chosen fact becomes citable, the other is rejected, the company leaves NEEDS_RESOLUTION and is scored again.
 *        409 CONFLICT when the company has nothing to resolve or the finding is not part of an open conflict. 404 for another organization.
 * Errors always use ApiError (lib/contracts/org.ts). Another organization's resources are 404, never 403 (NFR-SEC-2).
 *
 * WHO WRITES (lesson ERR-CO-025): users only READ findings and scores. The SERVER writes them with the service role
 * (the executor through `RunStorePort`, the resolution route through the service store), organization id from the verified session or run.
 *
 * SCORING IS CODE, NOT AI: `computeScore` (lib/research/scoring.ts, WS-AI, portable and pure) decides every criterion from verified facts.
 * The AI only extracts facts. Rules (PRD 6.3, 13): only VERIFIED_SOURCE, REGISTRY and USER_SUPPLIED facts decide; AI_HYPOTHESIS, STALE and
 * CONFLICTING never decide; UNKNOWN is never counted as NOT_MET; fewer than 2 usable verified facts -> NO_EVIDENCE (no draft).
 */
import { z } from "zod";
import { Finding, SNIPPET_MAX_CHARS } from "./research";
import { CriterionScore, Score } from "./score";

export { SNIPPET_MAX_CHARS };

/** A finding as the API shows it. `citable` is true only for facts that may be cited in a draft (verified, registry or user supplied, not stale, not conflicting, not rejected). */
export const FindingView = Finding.extend({
  /** True when a draft may cite this fact (FR-PRV-3, FR-PRV-4). */
  citable: z.boolean(),
  /** Set after a reviewer resolved a conflict: the fact that was kept, or the one that was rejected. */
  resolution: z.enum(["CHOSEN", "REJECTED"]).nullable().default(null),
  /** Plain-English reason shown next to a fact that is not citable, for example "Older than your 12-month limit". */
  note: z.string().max(300).nullable().default(null),
});
export type FindingView = z.infer<typeof FindingView>;

export const FindingList = z.object({
  run_id: z.string().nullable(),
  findings: z.array(FindingView),
  /** Instruction-like text found on the company's pages (FR-RES-7); shown as a warning, never followed. */
  injection_flagged: z.boolean().default(false),
});
export type FindingList = z.infer<typeof FindingList>;

/** Outcome of scoring (FR-SCR-5, AC15 to AC18). */
export const ScoreStatus = z.enum(["SCORED", "NO_EVIDENCE", "NEEDS_RESOLUTION", "NOT_RESEARCHED"]);
export type ScoreStatus = z.infer<typeof ScoreStatus>;

export const ScoreResult = z.object({
  status: ScoreStatus,
  /** Present when status is SCORED; per-criterion results with fact IDs and one-sentence explanations (FR-SCR-1, FR-SCR-2, AC24). */
  score: Score.nullable(),
  /** Plain-English reason when there is no score, for example "Fewer than 2 verified facts were found, so there is nothing to score". */
  reason: z.string().max(300).nullable(),
  /** How many usable verified facts decided the score (FR-SCR-5). */
  usable_facts: z.number().int().min(0),
  created_at: z.iso.datetime({ offset: true }).nullable(),
});
export type ScoreResult = z.infer<typeof ScoreResult>;

export const ResolutionInput = z.object({
  /** The finding that is right. The other conflicting finding on the same field is rejected. */
  finding_id: z.string().min(1, "Choose which fact is right"),
  note: z.string().trim().max(500).optional(),
});
export type ResolutionInput = z.infer<typeof ResolutionInput>;

/** Audit actions written by M4 routes and the executor (insert-only audit_events; FR-LOG-1). */
export const M4_AUDIT_ACTIONS = ["FINDINGS_SAVED", "SCORE_SAVED", "CONFLICT_RESOLVED", "INJECTION_FLAGGED", "NO_EVIDENCE_RECORDED"] as const;

/** Re-export for convenience: the per-criterion shape comes from score.ts. */
export { CriterionScore };

/**
 * Pure scoring input (computeScore in lib/research/scoring.ts). Everything is plain data so the function runs in Node, Vitest and Deno.
 */
export const ScoringInput = z.object({
  company_id: z.string().min(1),
  icp_version: z.number().int().min(1),
  /** The saved ICP rules (lib/contracts/icp.ts IcpInput shape). */
  icp: z.object({
    industries: z.array(z.string()),
    countries: z.array(z.string()),
    /** Absent when the ICP has no size rule (CR-005): C2_size is then not scored. */
    employees_min: z.number().int().optional(),
    employees_max: z.number().int().optional(),
    signals: z.array(z.enum(["expansion", "hiring"])),
    exclusions: z.array(z.string()),
    freshness_months: z.number().int().min(1),
  }),
  /** Facts the user supplied in the import file (USER_SUPPLIED). */
  company: z.object({ country: z.string().length(2), employees: z.number().int().nullable() }),
  findings: z.array(Finding),
  /** Today, for the freshness rule (injected so tests are deterministic). */
  today: z.iso.date(),
});
export type ScoringInput = z.infer<typeof ScoringInput>;

/** What computeScore returns: a score, or the reason there is none. */
export interface ScoringOutcome {
  status: Exclude<ScoreStatus, "NOT_RESEARCHED">;
  score: Score | null;
  reason: string | null;
  usable_facts: number;
  /** Findings with their final label after the freshness and conflict rules (STALE, CONFLICTING applied). */
  findings: Finding[];
}
