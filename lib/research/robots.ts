/**
 * robots.txt handling (FR-RES-2, PRD §13.2, RFC 9309). Our own code fetches and parses robots.txt
 * (with `robots-parser`) BEFORE any page is requested. Plain `fetch` only (Deno compatible).
 *
 * DECISION (documented per kickoff): RFC 9309 allows crawling when robots.txt is "unavailable" (4xx) and requires
 * assuming complete disallow when it is "unreachable" (5xx, network error, timeout). We are stricter on purpose
 * because research must never look like evasion (prohibited action P4):
 *   2xx                 -> parse and obey the rules
 *   404, 410            -> no robots.txt exists: everything allowed (RFC 9309 §2.3.1.3)
 *   401, 403, 429       -> the site actively blocks us: treat as disallow all (RESTRICTED path)
 *   other 4xx           -> treated like 404 (unavailable, RFC: allowed)
 *   5xx, timeout, error -> unreachable: disallow all (RFC 9309 §2.3.1.4); company becomes RESTRICTED, not retried here
 *   redirect to another registrable domain, or body > 512 KiB (RFC minimum parse size) -> disallow all
 * A disallow-all policy means ZERO pages are fetched and the company status is RESTRICTED with a
 * ROBOTS_DISALLOWED warning. Allowed paths are still fetched minimally: robots.txt is not permission (§13.2).
 * CR-013 (owner decision 2026-12-09): the pipeline's llms.txt / llms-full.txt fallback may still ask for those two files (and the same-site pages
 * they link to) when robots.txt was BLOCKED (401/403/429) or UNREACHABLE (timeout, 5xx): its rules are unknown there. Never for INVALID, never
 * after a connection failure, and a readable robots.txt that forbids a file is always obeyed. `allowAll` is exported for that second fetcher.
 */
import robotsParser from "robots-parser";
import { isSameSite } from "./domain";

/** Product token matched against `User-agent:` lines, and the full header sent when fetching robots.txt. */
export const ROBOTS_PRODUCT_TOKEN = "StoolGTMBot";
export const PRODUCT_USER_AGENT = `${ROBOTS_PRODUCT_TOKEN}/1.0 (B2B research; respects robots.txt)`;
export const ROBOTS_MAX_BYTES = 512 * 1024;

export type FetchLike = (input: string, init?: { signal?: AbortSignal; headers?: Record<string, string>; redirect?: "follow" | "manual" }) => Promise<Response>;

export type RobotsOutcome = "RULES" | "NO_ROBOTS_FILE" | "BLOCKED" | "UNREACHABLE" | "INVALID";

export interface RobotsPolicy {
  outcome: RobotsOutcome;
  /** True when no page may be fetched at all (disallow all / blocked / unreachable). */
  disallowAll: boolean;
  /** Is this URL allowed for the product user-agent? */
  isAllowed(url: string): boolean;
  /** Crawl-delay requested by the site in ms (0 when none); the rate limiter never goes below 1 s anyway. */
  crawlDelayMs: number;
  detail?: string;
  /** HTTP status of the robots.txt answer, when there was one (run log). */
  httpStatus?: number;
  /** True when robots.txt could not be requested at all (DNS or connection failure, not a timeout and not an HTTP answer). */
  networkError?: boolean;
}

const denyAll = (outcome: RobotsOutcome, detail: string): RobotsPolicy => ({
  outcome,
  disallowAll: true,
  isAllowed: () => false,
  crawlDelayMs: 0,
  detail,
});

export const allowAll = (outcome: RobotsOutcome): RobotsPolicy => ({
  outcome,
  disallowAll: false,
  isAllowed: () => true,
  crawlDelayMs: 0,
});

export interface FetchRobotsOptions {
  fetch: FetchLike;
  timeoutMs?: number;
}

/** Fetch and parse `https://<host>/robots.txt`. Never throws: every failure maps to a policy. */
export async function fetchRobotsPolicy(host: string, opts: FetchRobotsOptions): Promise<RobotsPolicy> {
  const seen: { status?: number } = {};
  const policy = await fetchRobotsInner(host, opts, (st) => {
    seen.status = st;
  });
  return seen.status === undefined ? policy : { ...policy, httpStatus: seen.status };
}

async function fetchRobotsInner(host: string, opts: FetchRobotsOptions, onStatus: (s: number) => void): Promise<RobotsPolicy> {
  const robotsUrl = `https://${host}/robots.txt`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), opts.timeoutMs ?? 8000);
  let status: number | undefined;
  try {
    const res = await opts.fetch(robotsUrl, {
      signal: controller.signal,
      headers: { "user-agent": PRODUCT_USER_AGENT, accept: "text/plain" },
      redirect: "follow",
    });
    if (res.url && !isSameSite(res.url, robotsUrl)) return denyAll("INVALID", "robots.txt redirected to another domain");
    const s = res.status;
    status = s;
    onStatus(s);
    if (s === 404 || s === 410) return allowAll("NO_ROBOTS_FILE");
    if (s === 401 || s === 403 || s === 429) return denyAll("BLOCKED", `robots.txt returned ${s}`);
    if (s >= 500) return denyAll("UNREACHABLE", `robots.txt returned ${s}`);
    if (s >= 400) return allowAll("NO_ROBOTS_FILE");
    if (s < 200 || s >= 300) return denyAll("INVALID", `unexpected robots.txt status ${s}`);
    const body = await res.text();
    if (body.length > ROBOTS_MAX_BYTES) return denyAll("INVALID", "robots.txt too large");
    const parsed = robotsParser(robotsUrl, body);
    const delay = parsed.getCrawlDelay(ROBOTS_PRODUCT_TOKEN);
    return {
      outcome: "RULES",
      disallowAll: false,
      isAllowed: (url) => parsed.isAllowed(url, ROBOTS_PRODUCT_TOKEN) !== false,
      crawlDelayMs: typeof delay === "number" && delay > 0 ? Math.min(delay, 30) * 1000 : 0,
    };
  } catch (e) {
    if (status !== undefined) return denyAll("INVALID", "robots.txt could not be read");
    if (controller.signal.aborted) return denyAll("UNREACHABLE", "robots.txt timed out");
    return { ...denyAll("UNREACHABLE", `robots.txt fetch failed: ${(e as Error)?.name ?? "error"}`), networkError: true };
  } finally {
    clearTimeout(timer);
  }
}
