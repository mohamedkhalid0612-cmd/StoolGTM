/**
 * Mock Firecrawl and robots.txt, driven by fixture sites. These are fake `fetch` functions that speak the
 * Firecrawl `/scrape` wire format, so the REAL wrapper (firecrawl.ts) is exercised end to end, offline.
 * Every request is recorded in `calls` so tests can assert "0 Firecrawl calls" (AC09/AC12) and the proxy option.
 */
import { hostOf, getRegistrableDomain } from "../domain";
import { ALL_SITES, type FixtureSite } from "../__fixtures__/sites";
import type { FetchLike } from "../robots";
import { createFirecrawlFetcher, FIRECRAWL_SCRAPE_URL, type PageFetcher } from "./firecrawl";

export interface MockCall {
  url: string;
  proxy: unknown;
  endpoint: string;
}

export interface MockFirecrawl {
  fetch: FetchLike;
  calls: MockCall[];
}

const json = (status: number, body: unknown): Response =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

function findSite(sites: FixtureSite[], url: string): FixtureSite | undefined {
  const reg = getRegistrableDomain(url);
  return sites.find((s) => getRegistrableDomain(s.domain) === reg);
}

export function createMockFirecrawl(sites: FixtureSite[] = ALL_SITES): MockFirecrawl {
  const calls: MockCall[] = [];
  const failures = new Map<string, number>();
  const mockFetch: FetchLike = async (endpoint, init) => {
    const body = JSON.parse(String((init as { body?: string } | undefined)?.body ?? "{}")) as { url: string; proxy?: unknown };
    calls.push({ url: body.url, proxy: body.proxy, endpoint });
    if (endpoint !== FIRECRAWL_SCRAPE_URL) return json(404, { success: false, error: "unknown endpoint" });
    const site = findSite(sites, body.url);
    // An unknown host behaves like an unresolvable one: the transport fails (DNS), the reader reports FETCH_FAILED.
    if (!site) throw new TypeError("fetch failed: getaddrinfo ENOTFOUND");
    const path = new URL(body.url).pathname.replace(/\/+$/, "") || "/";
    const page = site?.pages[path];
    if (!page) return json(200, { success: true, data: { markdown: "", metadata: { sourceURL: body.url, url: body.url, statusCode: 404 } } });
    const key = body.url;
    const used = failures.get(key) ?? 0;
    if (page.failFirst && used < page.failFirst) {
      failures.set(key, used + 1);
      return json(503, { success: false, error: "temporary" });
    }
    return json(200, {
      success: true,
      data: { markdown: page.markdown, metadata: { sourceURL: body.url, url: page.finalUrl ?? body.url, statusCode: page.status ?? 200 } },
    });
  };
  return { fetch: mockFetch, calls };
}

/** Real wrapper + mock transport. */
export function createMockPageFetcher(sites: FixtureSite[] = ALL_SITES, opts: { isCancelled?: () => boolean } = {}): { fetchPage: PageFetcher; calls: MockCall[] } {
  const mock = createMockFirecrawl(sites);
  const fetchPage = createFirecrawlFetcher({ apiKey: "test-key-not-real", fetch: mock.fetch, sleep: async () => {}, isCancelled: opts.isCancelled });
  return { fetchPage, calls: mock.calls };
}

/** Fake `fetch` for robots.txt requests. */
export function createMockRobotsFetch(sites: FixtureSite[] = ALL_SITES): FetchLike & { calls: string[] } {
  const calls: string[] = [];
  const f = (async (url: string, init?: { signal?: AbortSignal }) => {
    calls.push(url);
    const site = findSite(sites, url);
    if (!site) throw new TypeError("fetch failed: getaddrinfo ENOTFOUND");
    const r = site.robots;
    if (r === "timeout")
      return new Promise<Response>((_res, rej) => init?.signal?.addEventListener("abort", () => rej(Object.assign(new Error("aborted"), { name: "AbortError" }))));
    if (r === "error") throw new Error("connection reset");
    if (typeof r === "number") return new Response("", { status: r });
    if (typeof r === "string") return new Response(r, { status: 200 });
    return new Response("Not found", { status: 404 });
  }) as FetchLike & { calls: string[] };
  f.calls = calls;
  return f;
}

export { hostOf };
