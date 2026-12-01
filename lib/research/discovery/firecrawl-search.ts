/**
 * Firecrawl SEARCH provider (M4b, decision 3). The real provider: OFF unless DISCOVERY_ALLOW_REAL=1 and a key is set (see provider.ts).
 *
 * API facts, from the official docs read on 2026-11-30:
 *  - POST https://api.firecrawl.dev/v2/search, header `Authorization: Bearer <key>`   (docs.firecrawl.dev/api-reference/endpoint/search)
 *  - body: `query` (required, max 500 chars), `limit` (1 to 100, default 10), `country` (ISO code, default US), `sources` ([{type:"web"}]),
 *    `timeout` (ms, default 60000), `ignoreInvalidURLs`, `highlights`, `includeDomains`, `scrapeOptions` (NOT used here)
 *  - `includeDomains` (CR-008, read 2026-12-01 on docs.firecrawl.dev/api-reference/endpoint/search and docs.firecrawl.dev/features/search): array of
 *    strings, each a hostname ("Domains should be hostnames only, without protocol or path"); cannot be combined with `excludeDomains` (which we never
 *    send); no count limit is documented, we send at most MAX_INCLUDE_DOMAINS; the engine applies it as `site:` operators internally. Sent only when asked.
 *  - `highlights` IS documented for v2 search (re-checked 2026-11-30 against the API reference and the search feature page): boolean, default true;
 *    false returns the provider's plain description or snippet instead of query-relevant highlights. Plain snippets are what discovery wants.
 *  - response: `{ success, data: { web: [{ title, description, url, markdown? }] }, warning, id, creditsUsed }`; `markdown` exists only when
 *    scrapeOptions was sent, which this module never does.                                 (docs.firecrawl.dev/features/search)
 *  - cost: 2 credits per 10 results, rounded up (docs.firecrawl.dev/features/search, firecrawl.dev/pricing). Scraping each result costs extra: not requested.
 *  - errors documented: 400, 403, 408 (timeout), 500. 429 is not documented for search but plan rate limits apply (pricing page): mapped anyway.
 *
 * HARD RULES (asserted by `assertSnippetOnly` on every call, and by tests):
 *  - only the search endpoint; the body may contain only the fields in ALLOWED_BODY_KEYS: no `scrapeOptions`, no `formats`, no `proxy`.
 *    The search endpoint has no proxy field and, without scrapeOptions, fetches no pages, so the basic-proxy rule of research holds by construction;
 *    if a `proxy` key ever appears it must be "basic" and the allow-list still refuses it;
 *  - snippets only: the mapper reads url, title and description, never markdown, html or links;
 *  - our own timeout, no retry (a retry would cost credits again), error mapping to plain messages, the key never in a message or a log.
 */
import { SEARCH_RESULTS_PER_QUERY, type DiscoveryQuery, type RawSearchResult } from "../../contracts/discovery";
import type { FetchLike } from "../robots";
import type { DiscoverySearch, SearchOptions } from "./provider";
import { DiscoveryError } from "./errors";
import { cleanText } from "./text";

export const FIRECRAWL_SEARCH_URL = "https://api.firecrawl.dev/v2/search";
export const DEFAULT_SEARCH_TIMEOUT_MS = 20000;
export const ALLOWED_BODY_KEYS = ["query", "limit", "country", "sources", "timeout", "ignoreInvalidURLs", "highlights", "includeDomains"] as const;
/** Most hostnames one search may restrict to (our own bound; the docs name none). */
export const MAX_INCLUDE_DOMAINS = 10;

export interface SearchRequestBody {
  query: string;
  limit: number;
  country: string;
  sources: [{ type: "web" }];
  timeout: number;
  ignoreInvalidURLs: true;
  highlights: false;
  /** Present only when the caller asked for it (mentions); discovery's body never has it. */
  includeDomains?: string[];
}

const HOSTNAME = /^(?=.{1,253}$)[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/;

/** Keep only plain lower-case hostnames (no scheme, path, port, wildcard or space), without duplicates, at most MAX_INCLUDE_DOMAINS. */
export function cleanIncludeDomains(list: readonly string[] | undefined): string[] {
  const out: string[] = [];
  for (const raw of list ?? []) {
    const h = typeof raw === "string" ? raw.trim().toLowerCase() : "";
    if (HOSTNAME.test(h) && !out.includes(h)) out.push(h);
    if (out.length >= MAX_INCLUDE_DOMAINS) break;
  }
  return out;
}

/** Pure request builder. Search only: no scrape options, no page content requested. */
export function buildSearchRequest(
  q: DiscoveryQuery,
  timeoutMs: number = DEFAULT_SEARCH_TIMEOUT_MS,
  limit: number = SEARCH_RESULTS_PER_QUERY,
  includeDomains?: readonly string[],
): SearchRequestBody {
  const domains = cleanIncludeDomains(includeDomains);
  return {
    ...(domains.length > 0 ? { includeDomains: domains } : {}),
    query: q.text.slice(0, 500),
    limit: Math.max(1, Math.min(limit, SEARCH_RESULTS_PER_QUERY)),
    country: q.country.toUpperCase(),
    sources: [{ type: "web" }],
    timeout: timeoutMs,
    ignoreInvalidURLs: true,
    highlights: false,
  };
}

/** Throws unless this is the search endpoint and the body uses only allowed fields (no scrapeOptions, no non-basic proxy). */
export function assertSnippetOnly(endpoint: string, body: Record<string, unknown>): void {
  if (endpoint !== FIRECRAWL_SEARCH_URL) throw new Error("Only the Firecrawl search endpoint may be called by discovery");
  if ("proxy" in body && body.proxy !== "basic") throw new Error("Firecrawl request must use the basic proxy");
  for (const k of Object.keys(body)) {
    if (!(ALLOWED_BODY_KEYS as readonly string[]).includes(k)) throw new Error(`Discovery search body may not contain "${k}" (snippets only)`);
  }
}

const str = (v: unknown, max: number): string => (typeof v === "string" ? cleanText(v).slice(0, max) : "");

/** Map a Firecrawl search response to raw results (url, title, snippet only). Throws BAD_RESPONSE on a shape we do not understand. */
export function mapSearchResponse(json: unknown): RawSearchResult[] {
  if (!json || typeof json !== "object") throw new DiscoveryError("BAD_RESPONSE", "The company search returned an answer we could not read.");
  const root = json as { success?: unknown; data?: unknown };
  if (root.success === false) throw new DiscoveryError("PROVIDER_FAILED", "The company search could not be completed. Try again later.");
  const data = root.data;
  // The docs show `data.web` (spec) and, in one example, a flat `data` array. Accept both.
  const list = Array.isArray(data) ? data : data && typeof data === "object" ? (data as { web?: unknown }).web : undefined;
  if (list === undefined) throw new DiscoveryError("BAD_RESPONSE", "The company search returned an answer we could not read.");
  if (!Array.isArray(list)) throw new DiscoveryError("BAD_RESPONSE", "The company search returned an answer we could not read.");
  const out: RawSearchResult[] = [];
  for (const item of list) {
    if (!item || typeof item !== "object") continue;
    const r = item as { url?: unknown; title?: unknown; description?: unknown; snippet?: unknown };
    const url = typeof r.url === "string" ? r.url.trim().slice(0, 2000) : "";
    if (!url) continue;
    out.push({ url, title: str(r.title, 300), snippet: str(r.description ?? r.snippet, 1000) });
  }
  return out;
}

/** Map an HTTP status of the provider to a typed error with a plain message (no key, no URL, no body). */
export function mapStatusError(status: number): DiscoveryError {
  if (status === 408) return new DiscoveryError("TIMEOUT", "The company search took too long. Try again later.");
  if (status === 429) return new DiscoveryError("RATE_LIMITED", "The company search is busy. Try again in a few minutes.");
  if (status === 401 || status === 403) return new DiscoveryError("PROVIDER_FAILED", "The company search is not set up correctly. Ask your administrator to check it.");
  if (status === 402) return new DiscoveryError("PROVIDER_FAILED", "The company search has no credits left. Ask your administrator to check it.");
  return new DiscoveryError("PROVIDER_FAILED", "The company search could not be completed. Try again later.");
}

export interface FirecrawlSearchOptions {
  apiKey: string;
  fetch: FetchLike;
  timeoutMs?: number;
}

export function createFirecrawlSearch(opts: FirecrawlSearchOptions): DiscoverySearch {
  const timeoutMs = opts.timeoutMs ?? DEFAULT_SEARCH_TIMEOUT_MS;
  return {
    async search(q: DiscoveryQuery, searchOpts?: SearchOptions): Promise<RawSearchResult[]> {
      const body = buildSearchRequest(q, timeoutMs, searchOpts?.limit ?? SEARCH_RESULTS_PER_QUERY, searchOpts?.includeDomains);
      assertSnippetOnly(FIRECRAWL_SEARCH_URL, body as unknown as Record<string, unknown>);
      const controller = new AbortController();
      // The timer covers the whole exchange, the body included: a stalled body must not hang the run. The race also covers a fetch that ignores the signal.
      let timer: ReturnType<typeof setTimeout> | undefined;
      const timedOut = new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => {
          controller.abort();
          reject(new DiscoveryError("TIMEOUT", "The company search took too long. Try again later."));
        }, timeoutMs + 3000);
      });
      const exchange = (async (): Promise<unknown> => {
        let res: Response;
        try {
          res = await opts.fetch(FIRECRAWL_SEARCH_URL, {
            method: "POST",
            headers: { "content-type": "application/json", authorization: `Bearer ${opts.apiKey}` },
            body: JSON.stringify(body),
            signal: controller.signal,
          } as never);
        } catch {
          if (controller.signal.aborted) throw new DiscoveryError("TIMEOUT", "The company search took too long. Try again later.");
          throw new DiscoveryError("PROVIDER_FAILED", "The company search could not be reached. Try again later.");
        }
        if (res.status >= 400) throw mapStatusError(res.status);
        try {
          return await res.json();
        } catch {
          if (controller.signal.aborted) throw new DiscoveryError("TIMEOUT", "The company search took too long. Try again later.");
          throw new DiscoveryError("BAD_RESPONSE", "The company search returned an answer we could not read.");
        }
      })();
      exchange.catch(() => undefined); // the race below reports it; this keeps a late failure from being an unhandled rejection
      try {
        return mapSearchResponse(await Promise.race([exchange, timedOut]));
      } finally {
        clearTimeout(timer);
      }
    },
  };
}
