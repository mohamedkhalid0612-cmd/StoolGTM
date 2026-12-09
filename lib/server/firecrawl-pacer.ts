/**
 * The ONE Firecrawl pacer of this server process (CR-013): research page reads and Find companies homepage reads take their slots from the same
 * rolling-minute allowance, because the plan's limit is per account, not per feature. FIRECRAWL_SCRAPES_PER_MINUTE follows a bigger plan (default 10).
 * Kept on globalThis because Next may load a module once per route in development (same pattern as the dev run dispatcher).
 */
import { createScrapePacer, type ScrapePacer } from "@/lib/research/fetch/pacer";
import { systemClock } from "@/lib/research/rate-limit";

export const DEFAULT_FIRECRAWL_SCRAPES_PER_MINUTE = 10;

const g = globalThis as unknown as { __stoolFirecrawlPacer?: { perMinute: number; pacer: ScrapePacer } };

export function firecrawlScrapesPerMinute(env: Record<string, string | undefined> = process.env): number {
  const n = Number(env.FIRECRAWL_SCRAPES_PER_MINUTE);
  return n > 0 ? Math.floor(n) : DEFAULT_FIRECRAWL_SCRAPES_PER_MINUTE;
}

export function sharedFirecrawlPacer(env: Record<string, string | undefined> = process.env): ScrapePacer {
  const perMinute = firecrawlScrapesPerMinute(env);
  if (!g.__stoolFirecrawlPacer || g.__stoolFirecrawlPacer.perMinute !== perMinute) g.__stoolFirecrawlPacer = { perMinute, pacer: createScrapePacer(perMinute, systemClock) };
  return g.__stoolFirecrawlPacer.pacer;
}
