import { describe, expect, it, vi } from "vitest";
import { SEARCH_RESULTS_PER_QUERY } from "../../contracts/discovery";
import { DiscoveryError } from "./errors";
import { ALLOWED_BODY_KEYS, FIRECRAWL_SEARCH_URL, MAX_INCLUDE_DOMAINS, assertSnippetOnly, buildSearchRequest, cleanIncludeDomains, createFirecrawlSearch, mapSearchResponse, mapStatusError } from "./firecrawl-search";
import { resolveDiscoverySearch } from "./provider";

const q = { text: 'Dental clinics company "about us" "contact us" United Kingdom', industry: "Dental clinics", country: "GB" };
const noNetwork = vi.fn(async () => {
  throw new Error("network must not be used");
});

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const code = async (p: Promise<unknown>) => ((await p.then(() => null, (e) => e)) as DiscoveryError | null);

describe("resolveDiscoverySearch", () => {
  it("nothing configured: typed 503", () => {
    for (const env of [{}, { DISCOVERY_PROVIDER: "" }, { DISCOVERY_PROVIDER: "nope" }]) {
      try {
        resolveDiscoverySearch(env, { fetch: noNetwork });
        throw new Error("should have thrown");
      } catch (e) {
        expect(e).toBeInstanceOf(DiscoveryError);
        expect((e as DiscoveryError).status).toBe(503);
        expect((e as DiscoveryError).code).toBe("NOT_CONFIGURED");
        expect((e as DiscoveryError).message).toBe("Company search is not set up yet");
      }
    }
  });
  it("mock works in development and test", () => {
    expect(typeof resolveDiscoverySearch({ DISCOVERY_PROVIDER: "mock" }).search).toBe("function");
    expect(typeof resolveDiscoverySearch({ DISCOVERY_PROVIDER: "MOCK ", NODE_ENV: "test" }).search).toBe("function");
  });
  it("a production build refuses the mock unless a live-test server allows dev providers", () => {
    expect(() => resolveDiscoverySearch({ DISCOVERY_PROVIDER: "mock", NODE_ENV: "production" })).toThrow(/not set up yet/);
    expect(() => resolveDiscoverySearch({ DISCOVERY_PROVIDER: "mock", NODE_ENV: "production", STOOL_ALLOW_DEV_PROVIDERS: "0" })).toThrow(/not set up yet/);
    expect(typeof resolveDiscoverySearch({ DISCOVERY_PROVIDER: "mock", NODE_ENV: "production", STOOL_ALLOW_DEV_PROVIDERS: "1" }).search).toBe("function");
  });
  it("firecrawl needs DISCOVERY_ALLOW_REAL=1 AND a key, and is never downgraded to the mock", () => {
    const bad: Array<Record<string, string>> = [
      { DISCOVERY_PROVIDER: "firecrawl" },
      { DISCOVERY_PROVIDER: "firecrawl", FIRECRAWL_API_KEY: "fc-test" },
      { DISCOVERY_PROVIDER: "firecrawl", DISCOVERY_ALLOW_REAL: "1" },
      { DISCOVERY_PROVIDER: "firecrawl", DISCOVERY_ALLOW_REAL: "true", FIRECRAWL_API_KEY: "fc-test" },
      { DISCOVERY_PROVIDER: "firecrawl", DISCOVERY_ALLOW_REAL: "1", FIRECRAWL_API_KEY: "   " },
    ];
    for (const env of bad) expect(() => resolveDiscoverySearch(env, { fetch: noNetwork }), JSON.stringify(Object.keys(env))).toThrow(DiscoveryError);
    const ok = resolveDiscoverySearch({ DISCOVERY_PROVIDER: "firecrawl", DISCOVERY_ALLOW_REAL: "1", FIRECRAWL_API_KEY: "fc-test" }, { fetch: noNetwork });
    expect(typeof ok.search).toBe("function");
    expect(noNetwork).not.toHaveBeenCalled(); // resolving never calls out
  });
});

describe("buildSearchRequest (request body asserted)", () => {
  it("search only: exactly the allowed fields, snippets only, no scrape options", () => {
    const body = buildSearchRequest(q, 15000);
    expect(body).toEqual({ query: q.text, limit: SEARCH_RESULTS_PER_QUERY, country: "GB", sources: [{ type: "web" }], timeout: 15000, ignoreInvalidURLs: true, highlights: false });
    expect(Object.keys(body).sort()).toEqual([...ALLOWED_BODY_KEYS].filter((k) => k !== "includeDomains").sort());
    for (const k of ["scrapeOptions", "formats", "proxy", "onlyMainContent", "includeDomains", "categories"]) expect(k in body).toBe(false);
    expect(() => assertSnippetOnly(FIRECRAWL_SEARCH_URL, body as never)).not.toThrow();
  });
  it("limit is clamped to 1..SEARCH_RESULTS_PER_QUERY and the query to 500 characters", () => {
    expect(buildSearchRequest(q, 1000, 500).limit).toBe(SEARCH_RESULTS_PER_QUERY);
    expect(buildSearchRequest(q, 1000, 0).limit).toBe(1);
    expect(buildSearchRequest({ ...q, text: "x".repeat(900) }).query).toHaveLength(500);
    expect(buildSearchRequest({ ...q, country: "gb" }).country).toBe("GB");
  });
  it("assertSnippetOnly refuses scrape options, a non-basic proxy, unknown fields and other endpoints", () => {
    const body = buildSearchRequest(q) as unknown as Record<string, unknown>;
    expect(() => assertSnippetOnly(FIRECRAWL_SEARCH_URL, { ...body, scrapeOptions: { formats: ["markdown"] } })).toThrow(/snippets only/);
    expect(() => assertSnippetOnly(FIRECRAWL_SEARCH_URL, { ...body, formats: ["markdown"] })).toThrow(/snippets only/);
    expect(() => assertSnippetOnly(FIRECRAWL_SEARCH_URL, { ...body, proxy: "enhanced" })).toThrow(/basic proxy/);
    expect(() => assertSnippetOnly(FIRECRAWL_SEARCH_URL, { ...body, proxy: "auto" })).toThrow(/basic proxy/);
    expect(() => assertSnippetOnly(FIRECRAWL_SEARCH_URL, { ...body, proxy: "basic" })).toThrow(/snippets only/); // not an allowed field either
    expect(() => assertSnippetOnly("https://api.firecrawl.dev/v2/scrape", body)).toThrow(/search endpoint/);
    expect(() => assertSnippetOnly("https://api.firecrawl.dev/v2/crawl", body)).toThrow(/search endpoint/);
  });
});

describe("includeDomains and limit (CR-008, the optional second argument of the port)", () => {
  it("includeDomains is sent only when asked, as clean hostnames, and the body still passes assertSnippetOnly", () => {
    const body = buildSearchRequest(q, 15000, 10, ["linkedin.com", "x.com"]);
    expect(body.includeDomains).toEqual(["linkedin.com", "x.com"]);
    expect(body.limit).toBe(10);
    expect(Object.keys(body).sort()).toEqual([...ALLOWED_BODY_KEYS].sort());
    for (const k of ["scrapeOptions", "formats", "proxy", "excludeDomains"]) expect(k in body).toBe(false);
    expect(() => assertSnippetOnly(FIRECRAWL_SEARCH_URL, body as never)).not.toThrow();
    expect("includeDomains" in buildSearchRequest(q, 15000, 10, [])).toBe(false);
    expect("includeDomains" in buildSearchRequest(q, 15000, 10, undefined)).toBe(false);
  });
  it("hostnames only: a scheme, a path, a port, a wildcard, spaces, duplicates and non-strings are dropped; at most MAX_INCLUDE_DOMAINS", () => {
    expect(cleanIncludeDomains(["https://linkedin.com", "linkedin.com/company/x", "linkedin.com:443", "*.x.com", "a b.com", "LinkedIn.com", "linkedin.com", "", "localhost", 5 as never, "-bad.com", "x.com."])).toEqual(["linkedin.com"]);
    expect(cleanIncludeDomains(Array.from({ length: 30 }, (_v, i) => `h${i}.example`))).toHaveLength(MAX_INCLUDE_DOMAINS);
    expect(cleanIncludeDomains(undefined)).toEqual([]);
  });
  it("the provider forwards includeDomains and limit from the second argument; without it the body is exactly the old discovery body", async () => {
    const fetchStub = vi.fn(async (...args: unknown[]) => {
      void args;
      return json({ success: true, data: { web: [] } });
    });
    const s = createFirecrawlSearch({ apiKey: "fc-test-key", fetch: fetchStub as never, timeoutMs: 12000 });
    await s.search(q, { includeDomains: ["linkedin.com", "instagram.com"], limit: 10 });
    await s.search(q);
    const bodies = fetchStub.mock.calls.map((c) => JSON.parse((c as unknown as [string, { body: string }])[1].body));
    expect(bodies[0]).toEqual(buildSearchRequest(q, 12000, 10, ["linkedin.com", "instagram.com"]));
    expect(bodies[0].includeDomains).toEqual(["linkedin.com", "instagram.com"]);
    expect(bodies[0].limit).toBe(10);
    expect(bodies[1]).toEqual(buildSearchRequest(q, 12000));
    expect("includeDomains" in bodies[1]).toBe(false);
  });
  it("assertSnippetOnly still refuses excludeDomains, categories and scrape options", () => {
    const body = buildSearchRequest(q) as unknown as Record<string, unknown>;
    for (const k of ["excludeDomains", "categories", "scrapeOptions"]) expect(() => assertSnippetOnly(FIRECRAWL_SEARCH_URL, { ...body, [k]: [] })).toThrow(/snippets only/);
  });
});

describe("mapSearchResponse", () => {
  it("maps data.web to url, title and snippet only (never markdown or html)", () => {
    const out = mapSearchResponse({
      success: true,
      data: { web: [{ url: "https://a.example/x", title: "A", description: "desc", markdown: "# SECRET PAGE", html: "<b>x</b>", links: ["l"] }, { title: "no url" }, null, { url: " https://b.example ", description: 5 }] },
      creditsUsed: 4,
    });
    expect(out).toEqual([
      { url: "https://a.example/x", title: "A", snippet: "desc" },
      { url: "https://b.example", title: "", snippet: "" },
    ]);
    expect(JSON.stringify(out)).not.toContain("SECRET");
  });
  it("accepts the flat data array shown in one docs example", () => {
    expect(mapSearchResponse({ success: true, data: [{ url: "https://a.example", title: "A", description: "d" }] })).toHaveLength(1);
  });
  it("empty web list is valid", () => {
    expect(mapSearchResponse({ success: true, data: { web: [] } })).toEqual([]);
  });
  it("truncates oversized text to the contract limits and strips control characters", () => {
    const [r] = mapSearchResponse({ data: { web: [{ url: "https://a.example", title: "t".repeat(900), description: `a\u0000b${"d".repeat(5000)}` }] } });
    expect(r.title).toHaveLength(300);
    expect(r.snippet.length).toBe(1000);
    expect(r.snippet.startsWith("a b")).toBe(true);
  });
  it("bad shapes and failure flags throw typed errors", () => {
    for (const bad of [null, "x", 5, {}, { success: true }, { data: { web: "no" } }, { data: "no" }]) {
      expect((() => { try { mapSearchResponse(bad); return null; } catch (e) { return e as DiscoveryError; } })()?.code, JSON.stringify(bad)).toBe("BAD_RESPONSE");
    }
    expect(() => mapSearchResponse({ success: false, error: "secret detail" })).toThrow(/could not be completed/);
  });
});

describe("error mapping and the provider call (stubbed fetch, no network)", () => {
  it("status codes map to typed errors with plain messages", () => {
    expect(mapStatusError(408).code).toBe("TIMEOUT");
    expect(mapStatusError(429).code).toBe("RATE_LIMITED");
    expect(mapStatusError(401).code).toBe("PROVIDER_FAILED");
    expect(mapStatusError(403).message).toMatch(/not set up correctly/);
    expect(mapStatusError(402).message).toMatch(/no credits/);
    expect(mapStatusError(500).code).toBe("PROVIDER_FAILED");
    expect(mapStatusError(400).code).toBe("PROVIDER_FAILED");
  });
  it("sends one POST to the search endpoint with the bearer key and the exact body", async () => {
    const fetchStub = vi.fn(async (...args: unknown[]) => {
      void args;
      return json({ success: true, data: { web: [{ url: "https://a.example", title: "A", description: "d" }] } });
    });
    const s = createFirecrawlSearch({ apiKey: "fc-test-key", fetch: fetchStub as never, timeoutMs: 12000 });
    const out = await s.search(q);
    expect(out).toEqual([{ url: "https://a.example", title: "A", snippet: "d" }]);
    expect(fetchStub).toHaveBeenCalledTimes(1);
    const [url, init] = fetchStub.mock.calls[0] as unknown as [string, { method: string; headers: Record<string, string>; body: string }];
    expect(url).toBe(FIRECRAWL_SEARCH_URL);
    expect(init.method).toBe("POST");
    expect(init.headers.authorization).toBe("Bearer fc-test-key");
    expect(JSON.parse(init.body)).toEqual(buildSearchRequest(q, 12000));
  });
  it("failures: 401, 402, 408, 429, 500, bad JSON, network error, abort; never retried, key never in the message", async () => {
    const cases: Array<[() => Promise<Response>, string]> = [
      [async () => json({}, 401), "PROVIDER_FAILED"],
      [async () => json({}, 402), "PROVIDER_FAILED"],
      [async () => json({}, 408), "TIMEOUT"],
      [async () => json({}, 429), "RATE_LIMITED"],
      [async () => json({}, 500), "PROVIDER_FAILED"],
      [async () => new Response("<html>not json</html>", { status: 200 }), "BAD_RESPONSE"],
      [async () => { throw new TypeError("fetch failed fc-test-key"); }, "PROVIDER_FAILED"],
    ];
    for (const [impl, expected] of cases) {
      const f = vi.fn(impl);
      const err = await code(createFirecrawlSearch({ apiKey: "fc-test-key", fetch: f as never }).search(q));
      expect(err, expected).toBeInstanceOf(DiscoveryError);
      expect(err?.code).toBe(expected);
      expect(err?.message).not.toContain("fc-test-key");
      expect(f).toHaveBeenCalledTimes(1);
    }
  });
  it("our own timeout aborts a hanging call and reports TIMEOUT", async () => {
    vi.useFakeTimers();
    try {
      const f = vi.fn((_u: string, init?: { signal?: AbortSignal }) => new Promise<Response>((_res, rej) => init?.signal?.addEventListener("abort", () => rej(new Error("aborted")))));
      const p = code(createFirecrawlSearch({ apiKey: "k", fetch: f as never, timeoutMs: 1000 }).search(q));
      await vi.advanceTimersByTimeAsync(4100);
      const err = await p;
      expect(err?.code).toBe("TIMEOUT");
    } finally {
      vi.useRealTimers();
    }
  });
});
