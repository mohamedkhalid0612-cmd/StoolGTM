/**
 * Firecrawl `/scrape` wrapper (PRD v2.2 FR-RES-3, FR-RES-4, FR-RES-5; integration.md "Firecrawl").
 *
 * API facts, confirmed against the CURRENT docs on 2026-11-23:
 *  - POST https://api.firecrawl.dev/v2/scrape, header `Authorization: Bearer <key>`   (docs.firecrawl.dev/api-reference/endpoint/scrape)
 *  - body: `url` (required), `formats` (["markdown"]), `onlyMainContent`, `timeout` (milliseconds, 1000 to 300000),
 *    `proxy` enum `basic | enhanced | auto`; basic = "none to basic anti-bot solutions"        (docs.firecrawl.dev/features/proxies)
 *  - response: `{ success, data: { markdown, metadata: { sourceURL, url, statusCode, error } } }`
 *    `metadata.url` is the final URL after redirects, `metadata.statusCode` the target page's HTTP status.
 *    The docs excerpt we could read did not state exactly where `metadata` sits or how a blocked page surfaces,
 *    so the parser below accepts `data.metadata` and is covered by tests; verify against a live response in M3.
 *
 * HARD RULES enforced here (and by the CI safety scan):
 *  - only the scrape endpoint; this module never builds any other Firecrawl endpoint URL;
 *  - the proxy is ALWAYS the basic one: `buildScrapeRequest` sets it and `assertBasicProxy` runs on every call;
 *  - one retry for timeouts / 5xx only; none for 401/403/429; 401/403/429/CAPTCHA/login wall => RESTRICTED;
 *  - the final URL must stay on the requested registrable domain (else DOMAIN_REDIRECT);
 *  - cancellation is checked before EVERY call (including the retry);
 *  - the API key is never logged or put into errors.
 */
import { checkRedirect, getRegistrableDomain, hostOf } from "../domain";
import type { FetchLike } from "../robots";

export const FIRECRAWL_SCRAPE_URL = "https://api.firecrawl.dev/v2/scrape";
export const FIRECRAWL_PROXY = "basic" as const;

export interface PageResult {
  finalUrl: string;
  status: number;
  markdown: string;
  /** 1 when the call succeeded only after the single retry (timeout or 5xx), else 0. For the run log. */
  retries?: number;
}

export type PageFetcher = (url: string) => Promise<PageResult>;

export type ResearchFetchErrorCode = "RESTRICTED" | "DOMAIN_REDIRECT" | "FETCH_FAILED" | "CANCELLED" | "ROBOTS_DISALLOWED" | "OUT_OF_SCOPE" | "BUDGET_EXHAUSTED";

/** Thrown by fetchers. RESTRICTED and DOMAIN_REDIRECT map to company status RESTRICTED; FETCH_FAILED is retryable by the queue. */
export class ResearchFetchError extends Error {
  constructor(
    readonly code: ResearchFetchErrorCode,
    message: string,
    readonly details: { url?: string; status?: number; finalUrl?: string; retries?: number } = {},
  ) {
    super(message);
    this.name = "ResearchFetchError";
  }
}

export interface ScrapeRequestBody {
  url: string;
  formats: ["markdown"];
  onlyMainContent: boolean;
  timeout: number;
  proxy: typeof FIRECRAWL_PROXY;
}

/** `fullPage`: also the page's header and footer (where contact details usually are). Only the contact check asks for it. */
export function buildScrapeRequest(url: string, timeoutMs: number, fullPage = false): ScrapeRequestBody {
  return { url, formats: ["markdown"], onlyMainContent: !fullPage, timeout: timeoutMs, proxy: FIRECRAWL_PROXY };
}

/** Configuration test hook (FR-RES-3): throws unless the request uses the basic proxy and the scrape endpoint. */
export function assertBasicProxy(endpoint: string, body: { proxy?: unknown }): void {
  if (body.proxy !== FIRECRAWL_PROXY) throw new Error("Firecrawl request must use the basic proxy");
  if (endpoint !== FIRECRAWL_SCRAPE_URL) throw new Error("Only the Firecrawl scrape endpoint may be called");
}

const BLOCK_PATTERNS: RegExp[] = [
  // A page that only MENTIONS a captcha ("protected by reCAPTCHA" in the footer of a short contact page) is not a wall: only wording of a challenge counts (owner decision 2026-12-17: a wrong "restricted" mark is serious).
  /(complete|solve|pass|finish) (the |this |a )?captcha/i,
  /captcha (challenge|verification|required|check)/i,
  /(verify|prove) (that )?you(\u2019|')?re (a )?human/i,
  /verify (that )?you are (a )?human/i,
  /are you a robot/i,
  /checking your browser/i,
  /enable javascript and cookies to continue/i,
  /access denied/i,
  /(please )?(sign|log) ?in to (continue|view|access|read)/i,
  /you must be (signed|logged) in/i,
  /unusual traffic/i,
];

/** CAPTCHA / bot wall / login wall detection. Only short pages qualify, so ordinary long pages mentioning "sign in" are not flagged. */
export function detectBlockedContent(markdown: string): boolean {
  const text = (markdown ?? "").trim();
  if (text.length > 1500) return false;
  return BLOCK_PATTERNS.some((p) => p.test(text));
}

export interface FirecrawlOptions {
  apiKey: string;
  fetch: FetchLike;
  /** Per-page timeout sent to Firecrawl, ms. Value to be finalized in M3. */
  timeoutMs?: number;
  /** Called before each Firecrawl call; return true to stop (FR-CAP-4 cancellation). */
  isCancelled?: () => boolean | Promise<boolean>;
  sleep?: (ms: number) => Promise<void>;
  retryDelayMs?: number;
  /** Read the whole page including header and footer (contact check). Default: the main content only. */
  fullPage?: boolean;
}

interface RawScrape {
  success?: boolean;
  error?: string;
  data?: { markdown?: unknown; metadata?: { url?: unknown; sourceURL?: unknown; statusCode?: unknown } };
}

type Attempt = { kind: "ok"; result: PageResult } | { kind: "retry"; reason: string } | { kind: "stop"; error: ResearchFetchError };

export function createFirecrawlFetcher(opts: FirecrawlOptions): PageFetcher {
  const timeoutMs = opts.timeoutMs ?? 30000;
  const sleep = opts.sleep ?? ((ms) => new Promise<void>((r) => setTimeout(r, ms)));

  async function attempt(url: string): Promise<Attempt> {
    if (opts.isCancelled && (await opts.isCancelled())) return { kind: "stop", error: new ResearchFetchError("CANCELLED", "Run cancelled before fetch", { url }) };

    const body = buildScrapeRequest(url, timeoutMs, opts.fullPage === true);
    assertBasicProxy(FIRECRAWL_SCRAPE_URL, body);

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs + 5000);
    let res: Response;
    try {
      res = await opts.fetch(FIRECRAWL_SCRAPE_URL, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${opts.apiKey}` },
        body: JSON.stringify(body),
        signal: controller.signal,
      } as never);
    } catch {
      return { kind: "retry", reason: controller.signal.aborted ? "timeout" : "network error" };
    } finally {
      clearTimeout(timer);
    }

    // API-level status. 401/402/403/429 here concern OUR provider account (key, credits, plan rate limit), not the target site:
    // never retried, reported as FETCH_FAILED (the queue retries later). See errors-log / open questions.
    if (res.status === 408 || res.status >= 500) return { kind: "retry", reason: `provider ${res.status}` };
    if (res.status === 401 || res.status === 402 || res.status === 403 || res.status === 429) {
      return { kind: "stop", error: new ResearchFetchError("FETCH_FAILED", `Firecrawl API returned ${res.status}`, { url, status: res.status }) };
    }
    if (res.status >= 400) return { kind: "stop", error: new ResearchFetchError("FETCH_FAILED", `Firecrawl API returned ${res.status}`, { url, status: res.status }) };

    let json: RawScrape;
    try {
      json = (await res.json()) as RawScrape;
    } catch {
      return { kind: "stop", error: new ResearchFetchError("FETCH_FAILED", "Firecrawl returned a non-JSON body", { url }) };
    }
    if (json.success === false) return { kind: "stop", error: new ResearchFetchError("FETCH_FAILED", "Firecrawl reported failure", { url }) };

    const meta = json.data?.metadata ?? {};
    const status = typeof meta.statusCode === "number" ? meta.statusCode : 200;
    const markdown = typeof json.data?.markdown === "string" ? json.data.markdown : "";
    const finalUrl = typeof meta.url === "string" && meta.url ? meta.url : url; // no final URL reported => assume no redirect

    // Target page status (FR-RES-4): protection => RESTRICTED, no retry, no escalation.
    if (status === 401 || status === 403 || status === 429) {
      return { kind: "stop", error: new ResearchFetchError("RESTRICTED", `Site blocks automated reading (HTTP ${status})`, { url, status, finalUrl }) };
    }
    if (status >= 500) return { kind: "retry", reason: `page ${status}` };

    // Domain rule (FR-RES-5), checked BEFORE the content is looked at.
    if (!/^https?:\/\//i.test(finalUrl) || checkRedirect(url, finalUrl).redirected) {
      return { kind: "stop", error: new ResearchFetchError("DOMAIN_REDIRECT", `Redirected to ${hostOf(finalUrl) ?? "another site"}`, { url, status, finalUrl }) };
    }
    if (detectBlockedContent(markdown)) {
      return { kind: "stop", error: new ResearchFetchError("RESTRICTED", "CAPTCHA or login wall detected", { url, status, finalUrl }) };
    }
    return { kind: "ok", result: { finalUrl, status, markdown } };
  }

  return async function fetchPage(url: string): Promise<PageResult> {
    if (!getRegistrableDomain(url)) throw new ResearchFetchError("OUT_OF_SCOPE", "Not a fetchable website URL", { url });
    let outcome = await attempt(url);
    let retries = 0;
    if (outcome.kind === "retry") {
      retries = 1;
      await sleep(opts.retryDelayMs ?? 1000); // exactly one retry, only for timeout / 5xx
      const first = outcome.reason;
      outcome = await attempt(url);
      if (outcome.kind === "retry") {
        throw new ResearchFetchError("FETCH_FAILED", `Fetch failed after one retry (${first}; ${outcome.reason})`, { url, retries });
      }
    }
    if (outcome.kind === "stop") {
      outcome.error.details.retries = retries;
      throw outcome.error;
    }
    return { ...outcome.result, retries };
  };
}
