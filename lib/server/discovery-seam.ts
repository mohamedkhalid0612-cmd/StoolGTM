/**
 * THE SEAM between the discovery backend and the discovery logic of WS-AI (`lib/research/discovery/`), M4b. Joined by the coordinator.
 * The backend calls `searchForRun()` (503 when no provider is set up, checked BEFORE the daily allowance is used) and `runDiscoveryLogic`.
 * Tests replace both with `setDiscoveryOverride` (no provider, no network).
 */
import type { IcpSignal, LeadGenContext } from "@/lib/contracts";
import { DiscoveryError, type DiscoveryErrorCode } from "@/lib/research/discovery/errors";
import { resolveDiscoverySearch, type DiscoverySearch } from "@/lib/research/discovery/provider";
import { runDiscovery, type DiscoveryOutcome } from "@/lib/research/discovery/run";
import { ApiError } from "./errors";

export { DiscoveryError, type DiscoveryErrorCode, type DiscoverySearch, type DiscoveryOutcome };

export const NOT_SET_UP = "Company search is not set up yet";

export interface DiscoveryOverride {
  search?: DiscoverySearch;
  run?: (context: LeadGenContext, search: DiscoverySearch, ownDomains?: string[], opts?: RunOptions) => Promise<DiscoveryOutcome>;
}

let override: DiscoveryOverride | null = null;

/** Tests replace the search and the logic (no provider, no network). Never used by app code. */
export function setDiscoveryOverride(o: DiscoveryOverride | null): void {
  override = o;
}

/** The search port for this request, or 503 when none is set up (decision 2). Checked BEFORE the daily allowance is used. */
export function searchForRun(): DiscoverySearch {
  if (override?.search) return override.search;
  try {
    return resolveDiscoverySearch(process.env);
  } catch (e) {
    if (e instanceof DiscoveryError && e.code === "NOT_CONFIGURED") throw new ApiError("AI_NOT_CONFIGURED", NOT_SET_UP);
    throw e;
  }
}

/** `ownDomains`: the client's own website (the organization's saved address): its domain never reaches the shortlist. */
/** What the backend passes beyond the context: `signals` are the buying signals chosen for this run (WS-AI adds `signals?` to RunDiscoveryOptions). */
export type RunOptions = { signals?: IcpSignal[] };

export function runDiscoveryLogic(context: LeadGenContext, search: DiscoverySearch, ownDomains: string[] = [], opts: RunOptions = {}): Promise<DiscoveryOutcome> {
  if (override?.run) return override.run(context, search, ownDomains, opts);
  return runDiscovery(context, search, { ownDomains, ...opts } as Parameters<typeof runDiscovery>[2]);
}
