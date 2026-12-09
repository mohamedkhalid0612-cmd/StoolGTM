/**
 * THE SEAM between the discovery backend and the discovery logic of WS-AI (`lib/research/discovery/`), M4b. Joined by the coordinator.
 * The backend calls `searchForRun()` (503 when no provider is set up, checked BEFORE the daily allowance is used) and `runDiscoveryLogic`.
 * Tests replace both with `setDiscoveryOverride` (no provider, no network).
 */
import type { ReachabilityEstimator } from "../research/discovery/contact";
import { layaEstimatorFromEnv } from "./laya-client";
import type { IcpSignal, LeadGenContext } from "@/lib/contracts";
import { createDiscoveryPageReader, type PageReader } from "./discovery-page-reader";
import { sharedFirecrawlPacer } from "./firecrawl-pacer";
import { DiscoveryError, type DiscoveryErrorCode } from "@/lib/research/discovery/errors";
import { resolveDiscoverySearch, type DiscoverySearch } from "@/lib/research/discovery/provider";
import { runDiscovery, type DiscoveryOutcome } from "@/lib/research/discovery/run";
import { createMockPageReader } from "@/lib/research/discovery/mock";
import { ApiError } from "./errors";

export { DiscoveryError, type DiscoveryErrorCode, type DiscoverySearch, type DiscoveryOutcome };

export type { PageReader };

export const NOT_SET_UP = "Company search is not set up yet";

export interface DiscoveryOverride {
  search?: DiscoverySearch;
  /** Tests: the homepage reader the run gets (null or absent: none). */
  pageReader?: PageReader | null;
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

/** What the backend passes beyond the context: `signals` are the buying signals chosen for this run (WS-AI adds `signals?` to RunDiscoveryOptions). */
export type RunOptions = { signals?: IcpSignal[]; pageReader?: PageReader; reachability?: ReachabilityEstimator };

/**
 * The homepage reader for ONE run, or undefined (the logic then falls back to snippets). Only on the real provider path: DISCOVERY_PROVIDER=firecrawl
 * with DISCOVERY_ALLOW_REAL=1 and FIRECRAWL_API_KEY. STAND-IN: with DISCOVERY_PROVIDER=mock the coordinator returns WS-AI's mock reader here; until then
 * the mock path has no reader. A fresh reader per run keeps its page cap per run.
 */
export function pageReaderForRun(env: Record<string, string | undefined> = process.env): PageReader | undefined {
  if (override && "pageReader" in override) return override.pageReader ?? undefined;
  if ((env.DISCOVERY_PROVIDER ?? "").trim().toLowerCase() === "mock") return createMockPageReader(); // the mock provider has mock homepages (the search provider guard already refused the mock in production)
  const key = (env.FIRECRAWL_API_KEY ?? "").trim();
  if ((env.DISCOVERY_PROVIDER ?? "").trim().toLowerCase() !== "firecrawl" || env.DISCOVERY_ALLOW_REAL !== "1" || !key) return undefined;
  // the Firecrawl plan allows 10 scrapes a minute (a real run showed 429 after the 10th); FIRECRAWL_SCRAPES_PER_MINUTE follows a bigger plan.
  // CR-013: the allowance is the server's shared one, so company research (which reads through the same account) and this reader take turns.
  return createDiscoveryPageReader({ apiKey: key, fetch: (input, init) => fetch(input, init as RequestInit), pacer: sharedFirecrawlPacer(env) });
}

/** `ownDomains`: the client's own website (the organization's saved address): its domain never reaches the shortlist. */
export function runDiscoveryLogic(context: LeadGenContext, search: DiscoverySearch, ownDomains: string[] = [], opts: RunOptions = {}): Promise<DiscoveryOutcome> {
  if (override?.run) return override.run(context, search, ownDomains, opts);
  return runDiscovery(context, search, { ownDomains, reachability: layaEstimatorFromEnv(), ...opts } as Parameters<typeof runDiscovery>[2]);
}
