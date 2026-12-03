/**
 * The REAL homepage reader for company search (owner request 2026-12-01: a shortlisted company must match at least MIN_MATCHED_CRITERIA, so the best
 * HOMEPAGE_CHECKS_PER_RUN candidates get their own homepage read). Built from the existing research fetch layer, nothing new on the wire:
 *
 *   1. the host must be a public internet host (our own robots.txt request must not be turned against a private network);
 *   2. robots.txt FIRST: a disallow, a block or an unreadable policy means { skipped: "ROBOTS" } and NO page request (the only other thing then asked for is
 *      the site's own /llms.txt, and only if its robots.txt allows that exact URL: see lib/research/llms.ts);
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
import { fetchLlmsTxt } from "@/lib/research/llms";
import { fetchRobotsPolicy, type FetchLike, type RobotsPolicy } from "@/lib/research/robots";
import { assertPublicHost } from "./net-guard";

/** `via: "llms.txt"` = the page itself could not be read, the text is the site's own llms.txt (allowed by its robots.txt). */
export type PageReadResult = { text: string; via?: "llms.txt" } | { skipped: "ROBOTS" | "BLOCKED" | "FAILED" };

export interface PageReader {
  read(url: string): Promise<PageReadResult>;
  /** Same page, but with header and footer (the main-content read drops them and most contact details sit there). Used by the contact check only. */
  readFull?(url: string): Promise<PageReadResult>;
}

/** /about and /contact reads one reader may make (the run asks for at most 15 + 15). */
export const MAX_FOLLOW_UP_READS = 60;

/** The most characters of one page the logic ever sees. */
export const PAGE_TEXT_MAX = 20_000;
export const FULL_PAGE_TEXT_MAX = 300_000; // contact check only: searched by code and dropped, never sent to a model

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
  /** Replaces the full-page Firecrawl fetcher (tests). */
  fetchFullPage?: PageFetcher;
  /** The plan's Firecrawl allowance, scrapes per rolling minute (the real account allows 10: with more, every extra call is a 429). Default: no limit (tests). */
  scrapesPerMinute?: number;
}

export function createDiscoveryPageReader(o: DiscoveryPageReaderOptions): PageReader {
  const clock = o.clock ?? systemClock;
  const limiter = new DomainRateLimiter(clock); // one Firecrawl request per second for the whole run, whatever the company
  const max = Math.min(o.maxReads ?? HOMEPAGE_CHECKS_PER_RUN, HOMEPAGE_CHECKS_PER_RUN);
  const assertPublic = o.assertPublic ?? assertPublicHost;
  const fetchPage = o.fetchPage ?? createFirecrawlFetcher({ apiKey: o.apiKey, fetch: o.fetch, ...(o.timeoutMs ? { timeoutMs: o.timeoutMs } : {}) });
  const perMinute = o.scrapesPerMinute && o.scrapesPerMinute > 0 ? Math.floor(o.scrapesPerMinute) : Infinity;
  const sent: number[] = []; // when each Firecrawl scrape was sent, for the rolling minute
  const waitForAllowance = async (): Promise<void> => {
    if (perMinute === Infinity) return;
    for (;;) {
      const now = clock.now();
      while (sent.length > 0 && now - sent[0]! >= 60_000) sent.shift();
      if (sent.length < perMinute) break;
      await clock.sleep(Math.max(250, 60_000 - (now - sent[0]!) + 100));
    }
    sent.push(clock.now());
  };
  const fetchFull = o.fetchFullPage ?? (o.fetchPage ? o.fetchPage : createFirecrawlFetcher({ apiKey: o.apiKey, fetch: o.fetch, fullPage: true, ...(o.timeoutMs ? { timeoutMs: o.timeoutMs } : {}) }));
  let reads = 0;
  let extraReads = 0;
  const preferred = new Map<string, string>(); // host that did not answer -> its www / bare twin that did
  const llmsCache = new Map<string, string | null>(); // one llms.txt request per company per run

  /** The fallback: only after the page was stopped by robots.txt, a block or a failed read, and only if robots.txt allows /llms.txt. */
  const llmsFallback = async (host: string, robots: RobotsPolicy, stopped: "ROBOTS" | "BLOCKED" | "FAILED"): Promise<PageReadResult> => {
    if (!llmsCache.has(host)) {
      await limiter.acquire(host);
      llmsCache.set(host, await fetchLlmsTxt(host, { fetch: o.fetch, robots }));
    }
    const text = llmsCache.get(host);
    return text ? { text: text.slice(0, PAGE_TEXT_MAX), via: "llms.txt" } : { skipped: stopped };
  };

  const doRead = async (url: string, full: boolean): Promise<PageReadResult> => {
      let host = hostOf(url);
      if (!host || !getRegistrableDomain(host)) return { skipped: "FAILED" };
      host = preferred.get(host) ?? host;
      // The page asked for: the homepage (whatever deep link the search showed), or exactly /about or /contact of the same host (the two follow-up
      // reads of runDiscovery, which used to be turned into a second homepage read). No query string, no other path.
      let followUp: string | null = null;
      try {
        const p = new URL(url).pathname.replace(/\/+$/, "").toLowerCase();
        followUp = p === "/about" || p === "/contact" ? p : null;
      } catch {
        return { skipped: "FAILED" };
      }
      try {
        await assertPublic(host);
      } catch {
        return { skipped: "FAILED" };
      }

      // robots.txt FIRST. Disallow, block and "could not be read" all stop here: no page request is made.
      let robots = await fetchRobotsPolicy(host, { fetch: o.fetch });
      if (robots.outcome === "UNREACHABLE") {
        // Some sites answer on www.example.com only (or only without www). Try the twin of the same registrable domain once.
        const twin = host.startsWith("www.") ? host.slice(4) : `www.${host}`;
        const ok = await assertPublic(twin).then(() => true, () => false);
        if (ok) {
          const second = await fetchRobotsPolicy(twin, { fetch: o.fetch });
          if (second.outcome !== "UNREACHABLE") {
            preferred.set(host, twin);
            host = twin;
            robots = second;
          }
        }
      }
      const homepageAt = `https://${host}${followUp ?? "/"}`;
      if (robots.disallowAll || !robots.isAllowed(homepageAt)) return llmsFallback(host, robots, "ROBOTS");

      // cost caps: no request beyond the allowed pages (homepages and the two follow-up reads are counted apart)
      if (followUp || full) {
        if (extraReads >= MAX_FOLLOW_UP_READS) return { skipped: "FAILED" };
        extraReads++;
      } else {
        if (reads >= max) return { skipped: "FAILED" };
        reads++;
      }
      await limiter.acquire(new URL(FIRECRAWL_SCRAPE_URL).host);
      try {
        await waitForAllowance();
        let page;
        try {
          page = await (full ? fetchFull : fetchPage)(homepageAt);
        } catch (e) {
          // 429 = the plan's per-minute allowance is used up (our own pacing was not enough, e.g. another run shares the account): wait once, then try again
          if (e instanceof ResearchFetchError && e.code === "FETCH_FAILED" && (e.details as { status?: number } | undefined)?.status === 429) {
            await clock.sleep(30_000);
            await waitForAllowance();
            page = await (full ? fetchFull : fetchPage)(homepageAt);
          } else throw e;
        }
        // a full page is kept whole (up to FULL_PAGE_TEXT_MAX): contact details can be in the middle (a cut of head and tail missed jadeglobal.com's)
        const md = page.markdown;
        return { text: md.slice(0, full ? FULL_PAGE_TEXT_MAX : PAGE_TEXT_MAX) };
      } catch (e) {
        if (e instanceof ResearchFetchError) {
          if (e.code === "RESTRICTED") return llmsFallback(host, robots, "BLOCKED"); // a block of automated reading: llms.txt if robots.txt allows it
          if (e.code === "DOMAIN_REDIRECT") return { skipped: "BLOCKED" };
          if (e.code === "ROBOTS_DISALLOWED") return { skipped: "ROBOTS" };
        }
        return llmsFallback(host, robots, "FAILED"); // the page could not be read (timeout, provider error): llms.txt if robots.txt allows it. Nothing about the error is kept
      }
  };
  return { read: (u) => doRead(u, false), readFull: (u) => doRead(u, true) };
}
