/**
 * Firecrawl plan pacing (CR-013, owner decision 2026-12-09). The Firecrawl plan allows N scrapes per rolling minute (10 on the current account).
 * More are answered with an API-level 429. That 429 is OUR account running out, not the target site refusing us, and it used to end a research
 * run as "Unreachable" after two in a row (six companies on 2026-12-03, all started at once by one shortlist confirmation).
 *
 * `createScrapePacer` hands out the plan's slots (one pacer is shared by every reader in the server process, research and Find companies alike), so
 * parallel runs WAIT for a free slot instead of failing. `withScrapePacing` adds one more safety net: if Firecrawl still answers 429, the read waits
 * a minute and tries that page once more. A site's own 429 (the page, not the API) is a different error (RESTRICTED) and is never retried here.
 *
 * Plain code, no dependency, no Node-only API (Deno compatible). The clock is injected so tests never wait in real time.
 */
import type { Clock } from "../rate-limit";
import { ResearchFetchError, type PageFetcher } from "./firecrawl";

export interface ScrapePacer {
  /** Resolves when one Firecrawl scrape may be sent; the slot is taken. */
  acquire(): Promise<void>;
}

/** How long a read waits after Firecrawl itself answered 429, before its single retry. */
export const FIRECRAWL_429_WAIT_MS = 60_000;

/** At most `perMinute` scrapes in any rolling 60 seconds. A value that is not a positive number means no limit. */
export function createScrapePacer(perMinute: number | undefined, clock: Clock): ScrapePacer {
  const limit = typeof perMinute === "number" && Number.isFinite(perMinute) && perMinute > 0 ? Math.floor(perMinute) : Infinity;
  const sent: number[] = []; // when each scrape was sent
  return {
    async acquire(): Promise<void> {
      if (limit === Infinity) return;
      for (;;) {
        const now = clock.now();
        while (sent.length > 0 && now - sent[0]! >= 60_000) sent.shift();
        if (sent.length < limit) break;
        await clock.sleep(Math.max(250, 60_000 - (now - sent[0]!) + 100));
      }
      sent.push(clock.now()); // no await between the check and this line: two callers can never take the same slot
    },
  };
}

/** Wraps a page fetcher: waits for a slot before every scrape, and retries ONCE after a Firecrawl API 429 (our account's rate limit). */
export function withScrapePacing(fetchPage: PageFetcher, pacer: ScrapePacer, clock: Clock, waitAfter429Ms: number = FIRECRAWL_429_WAIT_MS): PageFetcher {
  return async (url) => {
    await pacer.acquire();
    try {
      return await fetchPage(url);
    } catch (e) {
      // Only the API-level answer: FETCH_FAILED with status 429. 401/402/403 (key, credits) are not rate limits and stay failures.
      if (!(e instanceof ResearchFetchError) || e.code !== "FETCH_FAILED" || e.details.status !== 429) throw e;
    }
    await clock.sleep(waitAfter429Ms);
    await pacer.acquire();
    return fetchPage(url); // a second failure is reported exactly as before
  };
}
