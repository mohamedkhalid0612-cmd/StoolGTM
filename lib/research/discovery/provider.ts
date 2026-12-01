/**
 * The discovery search port and its resolver (decision 2). The backend codes against these two exports.
 *
 * DISCOVERY_PROVIDER=mock|firecrawl. Nothing configured, or a provider that is not allowed, answers a typed 503 "Company search is not set up yet".
 *  - mock: refused in a production build unless STOOL_ALLOW_DEV_PROVIDERS=1 (live-test servers), like the dev AI providers;
 *  - firecrawl: needs DISCOVERY_ALLOW_REAL=1 AND FIRECRAWL_API_KEY. Without both it is refused, never silently downgraded to the mock.
 */
import type { DiscoveryQuery, RawSearchResult } from "../../contracts/discovery";
import { DiscoveryError, NOT_SET_UP_MESSAGE } from "./errors";
import { createFirecrawlSearch } from "./firecrawl-search";
import { createMockSearch } from "./mock";
import type { FetchLike } from "../robots";

/**
 * Optional second argument of a search (CR-008, decision 2). Discovery never passes it, so its behaviour is unchanged.
 *  - includeDomains: only results from these hostnames (hostnames only, no scheme or path; the Firecrawl provider sends it as `includeDomains`);
 *  - limit: how many results to ask for (clamped by the provider to its own maximum).
 */
export interface SearchOptions {
  includeDomains?: string[];
  limit?: number;
}

/** One search. Returns raw results in the provider's order; throws DiscoveryError (or anything: runDiscovery maps unknown errors to a plain failure). */
export interface DiscoverySearch {
  search(q: DiscoveryQuery, opts?: SearchOptions): Promise<RawSearchResult[]>;
}

export type DiscoveryEnv = Record<string, string | undefined>;

export interface ResolveOptions {
  /** The fetch the real provider uses. Defaults to the global fetch. Tests pass a stub; no test may reach the network. */
  fetch?: FetchLike;
}

export function resolveDiscoverySearch(env: DiscoveryEnv = process.env, opts: ResolveOptions = {}): DiscoverySearch {
  const provider = (env.DISCOVERY_PROVIDER ?? "").trim().toLowerCase();
  const production = env.NODE_ENV === "production" && env.STOOL_ALLOW_DEV_PROVIDERS !== "1";

  if (provider === "mock") {
    if (production) throw new DiscoveryError("NOT_CONFIGURED", NOT_SET_UP_MESSAGE);
    return createMockSearch();
  }
  if (provider === "firecrawl") {
    const key = (env.FIRECRAWL_API_KEY ?? "").trim();
    if (env.DISCOVERY_ALLOW_REAL !== "1" || !key) throw new DiscoveryError("NOT_CONFIGURED", NOT_SET_UP_MESSAGE);
    return createFirecrawlSearch({ apiKey: key, fetch: opts.fetch ?? ((input, init) => fetch(input, init as RequestInit)) });
  }
  throw new DiscoveryError("NOT_CONFIGURED", NOT_SET_UP_MESSAGE);
}
