/**
 * Milestone 3 contracts: research runs, run log and the run store port (PRD v2.2 FR-RES, FR-CAP-4, FR-LOG-2, NFR-REL).
 * Owner: coordinator. Workstreams import from here and request changes through the coordinator.
 *
 * M3 API surface (WS-BE implements, WS-FE consumes; JSON; organization always from the session, never from input):
 *   POST /api/companies/[id]/research  -                 -> RunSummary   admin, researcher.
 *        202 a new run is queued; 200 the company already has an ACTIVE run, which is returned (FR-DUP-5, AC08: never a second run).
 *        409 CONFLICT: no ICP yet ("Set up an ICP first", AC02; audit RESEARCH_REFUSED_NO_ICP), or the company is SUPPRESSED, BLOCKED_EXISTING_CLIENT,
 *            DUPLICATE or ON_HOLD (AC09, AC19; 0 pages fetched), or the monthly research cap is reached (company status CAP_REACHED).
 *        404 for another organization's company.
 *   GET  /api/companies/[id]/research  -                 -> LatestRun    all roles (`run` is null until a first run exists)
 *   GET  /api/runs/[id]                -                 -> RunDetail    all roles (another organization's run is 404)
 *   POST /api/runs/[id]/cancel         -                 -> RunSummary   admin, researcher. Stops before the next Firecrawl call; findings kept as PARTIAL (AC33)
 *   POST /api/runs/[id]/retry          -                 -> RunSummary   admin, researcher. Only a FAILED run with fewer than 3 attempts; queues it again
 * Errors always use ApiError (lib/contracts/org.ts). Another organization's resources are 404, never 403 (NFR-SEC-2).
 *
 * WHO WRITES (lesson ERR-CO-025): users only READ research_runs, run_log_entries and findings. The SERVER writes them with the service role,
 * organization id taken from the verified session or from the claimed run. Edge Functions use the service role too and never expose it.
 */
import { z } from "zod";
import { CompanyStatus } from "./status";
import type { Finding } from "./research";
import type { ScoringOutcome } from "./evidence";

/** Gate result that stops a run before any fetch (FR-RES-1, FR-SUP-2). Same values as `BlockedStatus` in lib/research/pipeline.ts. */
export type RunBlockedStatus = "SUPPRESSED" | "BLOCKED_EXISTING_CLIENT" | "DUPLICATE" | "ON_HOLD";

export const RunStatus = z.enum(["QUEUED", "RESEARCHING", "RESEARCHED", "NO_EVIDENCE", "RESTRICTED", "UNREACHABLE", "NEEDS_RESOLUTION", "CANCELLED", "FAILED"]);
export type RunStatus = z.infer<typeof RunStatus>;

/** Statuses after which a run is finished (no more work). */
export const TERMINAL_RUN_STATUSES: readonly RunStatus[] = ["RESEARCHED", "NO_EVIDENCE", "RESTRICTED", "UNREACHABLE", "NEEDS_RESOLUTION", "CANCELLED", "FAILED"] as const;

/**
 * CR-012: how a run that ended with a result ended ("research finished, any result": Home choices R1 and L1, the bell).
 * The terminal statuses without CANCELLED, which is not a result.
 */
export const ResearchOutcome = z.enum(["RESEARCHED", "NO_EVIDENCE", "RESTRICTED", "UNREACHABLE", "NEEDS_RESOLUTION", "FAILED"]);
export type ResearchOutcome = z.infer<typeof ResearchOutcome>;
/** Statuses of an ACTIVE run (at most one per company, enforced by the `research_runs_one_active` partial index). */
export const ACTIVE_RUN_STATUSES: readonly RunStatus[] = ["QUEUED", "RESEARCHING"] as const;

/** Maximum attempts before a run is FAILED with a plain message (NFR-REL-2). */
export const MAX_RUN_ATTEMPTS = 3;

export const RunSummary = z.object({
  id: z.string().min(1),
  company_id: z.string().min(1),
  status: RunStatus,
  /** Plain-English one-liner for the UI, for example "Blocked by robots.txt: no pages were read". */
  message: z.string().max(300),
  pages_fetched: z.number().int().min(0).max(10),
  attempts: z.number().int().min(0).max(MAX_RUN_ATTEMPTS),
  cancel_requested: z.boolean(),
  /** True when a run was cancelled after some pages were read: what was found is kept (AC33). */
  partial: z.boolean().default(false),
  started_at: z.iso.datetime({ offset: true }).nullable(),
  ended_at: z.iso.datetime({ offset: true }).nullable(),
  created_at: z.iso.datetime({ offset: true }),
});
export type RunSummary = z.infer<typeof RunSummary>;

/** One line of the run log (FR-LOG-2). Never contains page text or secrets (FR-LOG-5). */
export const RunLogEntryView = z.object({
  id: z.number().int(),
  at: z.iso.datetime({ offset: true }),
  event: z.string().min(1).max(100),
  url: z.string().max(2000).nullable(),
  http_status: z.number().int().nullable(),
  robots_decision: z.enum(["allowed", "disallowed", "unavailable"]).nullable(),
  details: z.record(z.string(), z.unknown()),
});
export type RunLogEntryView = z.infer<typeof RunLogEntryView>;

export const RunDetail = RunSummary.extend({ log: z.array(RunLogEntryView) });
export type RunDetail = z.infer<typeof RunDetail>;

export const LatestRun = z.object({ run: RunDetail.nullable() });
export type LatestRun = z.infer<typeof LatestRun>;

/** Audit actions written by M3 routes and the executor (insert-only audit_events; FR-LOG-1). */
export const M3_AUDIT_ACTIONS = [
  "RESEARCH_STARTED",
  "RESEARCH_REFUSED_NO_ICP",
  "RESEARCH_REFUSED_BLOCKED",
  "RUN_ALREADY_ACTIVE",
  "RUN_CANCELLED",
  "RUN_RETRIED",
  "RUN_FINISHED",
  "CAP_REACHED",
] as const;

/**
 * What the executor needs to run one company, read when the run is claimed. Same shape as ResearchJobInput (research.ts)
 * plus the gate result, so the executor can refuse before any fetch (FR-RES-1).
 */
export interface ClaimedRun {
  runId: string;
  orgId: string;
  attempt: number;
  /** `employees` is the user-supplied figure from the import (USER_SUPPLIED), null when the file had none (M4 scoring). */
  company: { id: string; name: string; domain: string; country: string; employees?: number | null };
  /**
   * `input` is the full saved ICP (industries, countries, employee range, signals, exclusions, freshness): M4 scoring needs it.
   * Optional so M3 implementations keep compiling; M4 implementations of `claimRun` must fill it.
   */
  icp: {
    version: number;
    criteria: string[];
    freshness_months: number;
    input?: {
      industries: string[];
      countries: string[];
      employees_min?: number;
      employees_max?: number;
      signals: ("expansion" | "hiring")[];
      exclusions: string[];
      freshness_months: number;
    };
  };
  limits: { max_pages: number; max_rps: number; allowed_domain: string };
  blocked: RunBlockedStatus | null;
}

export interface RunLogInput {
  event: string;
  url?: string;
  http_status?: number;
  robots_decision?: "allowed" | "disallowed" | "unavailable";
  details?: Record<string, unknown>;
}

export interface FinishRunInput {
  status: RunStatus;
  pagesFetched: number;
  /** The company status after the run (PRD 6.3): RESEARCHED, NO_EVIDENCE, RESTRICTED, UNREACHABLE, NEEDS_RESOLUTION, CANCELLED or FAILED. */
  companyStatus: CompanyStatus;
  /** Plain-English message shown in the UI (NFR-REL-2: a failed run says why in plain words). */
  message: string;
  partial: boolean;
}

/**
 * The only door the portable executor (lib/research/run-executor.ts, WS-AI) uses to touch the database. Two implementations:
 *  - the Edge Function `research-company` (WS-AI, supabase-js with the service role, Deno);
 *  - the in-app development runner (WS-BE, `lib/server`, service role).
 * Every method is scoped by the run id; the implementation must verify the run belongs to the claimed organization.
 */
export interface RunStorePort {
  /** Atomically QUEUED -> RESEARCHING and attempts + 1. Null when the run is not QUEUED any more (cancelled, already taken, finished). */
  claimRun(runId: string): Promise<ClaimedRun | null>;
  /** Has cancellation been requested for this run? Read right before every Firecrawl call (FR-CAP-4). */
  isCancelRequested(runId: string): Promise<boolean>;
  /** Re-reads the gate result for the company right now (a suppression added while the run was queued must stop it, FR-SUP-3). */
  currentBlock(runId: string): Promise<RunBlockedStatus | null>;
  appendLog(runId: string, entry: RunLogInput): Promise<void>;
  /** Final state of the run and the company in one step. */
  finishRun(runId: string, result: FinishRunInput): Promise<void>;
  /** Back to QUEUED for another attempt (a temporary problem, attempts < MAX_RUN_ATTEMPTS). Returns false when the attempts are used up and the run was set to FAILED instead. */
  requeueOrFail(runId: string, reason: string): Promise<boolean>;
  /**
   * M4. Replaces the findings of this company with the findings of this run (the latest finished run is the one the screens show).
   * Findings carry URL, retrieval time and a snippet of at most 300 characters; never page text. `injectionFlagged` records that
   * instruction-like text was seen (FR-RES-7). Optional until every implementation provides it; the executor calls it only when extraction is enabled.
   */
  saveFindings?(runId: string, findings: Finding[], injectionFlagged: boolean): Promise<void>;
  /**
   * M4. Stores the score (or the reason there is none) computed by `computeScore`, for the company of this run.
   * Called after `saveFindings`, before `finishRun`. Optional until every implementation provides it.
   */
  saveScore?(runId: string, outcome: ScoringOutcome): Promise<void>;
}
