/**
 * THE SEAM between the discovery backend and the discovery logic of WS-AI (`lib/research/discovery/`), M4b.
 *
 * STAND-IN until the WS-AI PR lands. The coordinator joins the two by replacing the stand-in section below with:
 *
 *   import { DiscoveryError, runDiscovery, type DiscoveryOutcome } from "@/lib/research/discovery/run";
 *   import { resolveDiscoverySearch, type DiscoverySearch } from "@/lib/research/discovery/provider";
 *
 * and re-exporting them (keep `setDiscoveryOverride`, tests use it), then moving the stand-in tests to the real fixtures.
 * Signatures coded against (kickoff, "Merge order inside M4b"):
 *   runDiscovery(context: LeadGenContext, search: DiscoverySearch): Promise<DiscoveryOutcome>   // { queries, candidates (ranked, no ids, <= 25), counts }
 *   resolveDiscoverySearch(env): DiscoverySearch                                                // throws ApiError 503 "Company search is not set up yet" when neither mock nor Firecrawl is set up
 *   DiscoveryError                                                                              // typed, plain-English message
 *
 * The stand-in never searches: with no override it answers "not set up" (503), exactly like production without a provider. It has no network code.
 */
import type { DiscoveryCounts, DiscoveryQuery, LeadGenContext, RawSearchResult } from "@/lib/contracts";
import type { DiscoveredCandidate } from "@/lib/domain/discovery";
import { ApiError } from "./errors";

// ---------- STAND-IN (replace with the WS-AI exports) ----------

export interface DiscoverySearch {
  search(q: DiscoveryQuery): Promise<RawSearchResult[]>;
}

export interface DiscoveryOutcome {
  queries: DiscoveryQuery[];
  candidates: DiscoveredCandidate[];
  counts: DiscoveryCounts;
}

/** A search failure with a message that is safe to show the owner. */
export class DiscoveryError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "DiscoveryError";
  }
}

export const NOT_SET_UP = "Company search is not set up yet";

export function resolveDiscoverySearch(_env: Record<string, string | undefined>): DiscoverySearch {
  void _env;
  throw new ApiError("AI_NOT_CONFIGURED", NOT_SET_UP);
}

export async function runDiscovery(_context: LeadGenContext, _search: DiscoverySearch): Promise<DiscoveryOutcome> {
  void _context;
  void _search;
  throw new DiscoveryError("Company search is not available in this build.");
}

// ---------- END STAND-IN ----------

export interface DiscoveryOverride {
  search?: DiscoverySearch;
  run?: (context: LeadGenContext, search: DiscoverySearch) => Promise<DiscoveryOutcome>;
}

let override: DiscoveryOverride | null = null;

/** Tests replace the search and the logic (no provider, no network). Never used by app code. */
export function setDiscoveryOverride(o: DiscoveryOverride | null): void {
  override = o;
}

/** The search port for this request, or 503 when none is set up (decision 2). Checked BEFORE the daily allowance is used. */
export function searchForRun(): DiscoverySearch {
  return override?.search ?? resolveDiscoverySearch(process.env);
}

export function runDiscoveryLogic(context: LeadGenContext, search: DiscoverySearch): Promise<DiscoveryOutcome> {
  return (override?.run ?? runDiscovery)(context, search);
}
