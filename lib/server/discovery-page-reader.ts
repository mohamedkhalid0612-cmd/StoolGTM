/**
 * The REAL homepage reader for company search (owner request 2026-12-01: a shortlisted company must match at least MIN_MATCHED_CRITERIA, so the best
 * HOMEPAGE_CHECKS_PER_RUN candidates get their own homepage read). Built from the existing research fetch layer, nothing new on the wire:
 *
 *   1. the host must be a public internet host (our own robots.txt request must not be turned against a private network);
 *   2. robots.txt FIRST: a disallow, a block or an unreadable policy means { skipped: "ROBOTS" } and NO page request;
 *   3. ONE Firecrawl /scrape of the homepage, basic proxy only (`createFirecrawlFetcher` builds and asserts the request), at most one request per
 *      second, the same timeout, block detection (login wall, captcha, 401/403/429 => BLOCKED) and the same-domain redirect rule (=> BLOCKED);
 *   4. any other failure => FAILED. Nothing is thrown: the discovery logic falls back to the snippet for that company.
 *
 * The page text is capped at PAGE_TEXT_MAX characters and handed to the logic in memory. It is NEVER stored, logged or put in the audit; no error
 * message or log line produced here contains a URL, a header or page text. At most `maxReads` pages are requested per reader (one reader per run).
 *
 * STAND-IN NOTE: the `PageReader` type below is the contract WS-AI states for `lib/research/discovery/` (`read(url)`). When their PR lands the
 * coordinator replaces this local type with their export (same shape) and, for DISCOVERY_PROVIDER=mock, `resolvePageReader` in the seam returns
 * their mock reader instead of null.
 */
import { HOMEPAGE_CHECKS_PER_RUN } from "@/lib/contracts";
import { getRegistrableDomain, hostOf } from "@/lib/research/domain";
import { createFirecrawlFetcher, FIRECRAWL_SCRAPE_URL, ResearchFetchError, type PageFetcher } from "@/lib/research/fetch/firecrawl";
import { DomainRateLimiter, systemClock, type Clock } from "@/lib/research/rate-limit";
import { fetchRobotsPolicy, type FetchLike } from "@/lib/research/robots";
import { assertPublicHost } from "./net-guard";

export type PageReadResult = { text: string } | { skipped: "ROBOTS" | "BLOCKED" | "FAILED" };

export interface PageReader {
  read(url: string): Promise<PageReadResult>;
}

/** The most characters of one page the logic ever sees. */
export const PAGE_TEXT_MAX = 20_000;

export interface DiscoveryPageReaderOptions {
  apiKey: string;
  /** Plain fetch for robots.txt and for the Firecrawl call. Tests pass a stub: no test reaches the network. */
  fetch: FetchLike;
  clock?: Clock;
  /** Per-page timeout sent to Firecrawl. */
  timeoutMs?: number;
  /** Pages one reader may request (one reader serves one run). Never above HOMEPAGE_CHECKS_PER_RUN. */
  maxReads?: number;
  /** Check that the host is a public one before robots.txt is requested. Tests override it (no DNS in tests). */
  assertPublic?: (host: string) => Promise<void>;
  /** Replaces the Firecrawl fetcher (tests). */
  fetchPage?: PageFetcher;
}

export function createDiscoveryPageReader(o: DiscoveryPageReaderOptions): PageReader {
  const clock = o.clock ?? systemClock;
  const limiter = new DomainRateLimiter(clock); // one Firecrawl request per second for the whole run, whatever the company
  const max = Math.min(o.maxReads ?? HOMEPAGE_CHECKS_PER_RUN, HOMEPAGE_CHECKS_PER_RUN);
  const assertPublic = o.assertPublic ?? assertPublicHost;
  const fetchPage = o.fetchPage ?? createFirecrawlFetcher({ apiKey: o.apiKey, fetch: o.fetch, ...(o.timeoutMs ? { timeoutMs: o.timeoutMs } : {}) });
  let reads = 0;

  return {
    async read(url: string): Promise<PageReadResult> {
      const host = hostOf(url);
      if (!host || !getRegistrableDomain(host)) return { skipped: "FAILED" };
      const homepage = `https://${host}/`; // the homepage only, whatever deep link the search showed
      try {
        await assertPublic(host);
      } catch {
        return { skipped: "FAILED" };
      }

      // robots.txt FIRST. Disallow, block and "could not be read" all stop here: no page request is made.
      const robots = await fetchRobotsPolicy(host, { fetch: o.fetch });
      if (robots.disallowAll || !robots.isAllowed(homepage)) return { skipped: "ROBOTS" };

      if (reads >= max) return { skipped: "FAILED" }; // cost cap: no request beyond the allowed pages
      reads++;
      await limiter.acquire(new URL(FIRECRAWL_SCRAPE_URL).host);
      try {
        const page = await fetchPage(homepage);
        return { text: page.markdown.slice(0, PAGE_TEXT_MAX) };
      } catch (e) {
        if (e instanceof ResearchFetchError) {
          if (e.code === "RESTRICTED" || e.code === "DOMAIN_REDIRECT") return { skipped: "BLOCKED" };
          if (e.code === "ROBOTS_DISALLOWED") return { skipped: "ROBOTS" };
        }
        return { skipped: "FAILED" }; // nothing about the error (URL, text) is kept
      }
    },
  };
}
