/**
 * Polite fetch guard: puts every rule in front of the page fetcher in one place so M3 cannot skip one.
 * Order for every call: cancelled? -> same registrable domain? -> robots allows? -> page budget -> rate limit -> fetch.
 * robots.txt is therefore checked BEFORE every fetch, and a disallowed URL consumes no budget and makes no request.
 */
import { isSameSite } from "../domain";
import type { DomainRateLimiter, PageBudget } from "../rate-limit";
import type { RobotsPolicy } from "../robots";
import { ResearchFetchError, type PageFetcher, type PageResult } from "./firecrawl";

export interface PoliteFetcherOptions {
  /** Company registrable domain or host: the only site that may be fetched. */
  allowedDomain: string;
  robots: RobotsPolicy;
  limiter: DomainRateLimiter;
  budget: PageBudget;
  fetchPage: PageFetcher;
  isCancelled?: () => boolean | Promise<boolean>;
}

export function createPoliteFetcher(o: PoliteFetcherOptions): PageFetcher {
  return async (url: string): Promise<PageResult> => {
    if (o.isCancelled && (await o.isCancelled())) throw new ResearchFetchError("CANCELLED", "Run cancelled", { url });
    if (!isSameSite(url, o.allowedDomain)) throw new ResearchFetchError("OUT_OF_SCOPE", "URL is not on the company's domain", { url });
    if (!o.robots.isAllowed(url)) throw new ResearchFetchError("ROBOTS_DISALLOWED", "Disallowed by robots.txt", { url });
    if (!o.budget.tryConsume()) throw new ResearchFetchError("BUDGET_EXHAUSTED", "Page budget used up", { url });
    await o.limiter.acquire(url);
    // The limiter may have waited up to a second; honour cancellation requested meanwhile (FR-CAP-4).
    if (o.isCancelled && (await o.isCancelled())) throw new ResearchFetchError("CANCELLED", "Run cancelled", { url });
    return o.fetchPage(url);
  };
}
