import { describe, expect, it } from "vitest";
import { ALL_SITES, CAPTCHA, FLAKY, FORBIDDEN, LOGIN_WALL, NORTHWIND, PARKED, RATE_LIMITED } from "../__fixtures__/sites";
import { DomainRateLimiter, PageBudget } from "../rate-limit";
import { fetchRobotsPolicy } from "../robots";
import {
  assertBasicProxy,
  buildScrapeRequest,
  createFirecrawlFetcher,
  detectBlockedContent,
  FIRECRAWL_SCRAPE_URL,
  ResearchFetchError,
} from "./firecrawl";
import { createMockFirecrawl, createMockPageFetcher, createMockRobotsFetch } from "./mock";
import { createPoliteFetcher } from "./polite";

async function code(p: Promise<unknown>): Promise<string> {
  try {
    await p;
    return "NO_ERROR";
  } catch (e) {
    return e instanceof ResearchFetchError ? e.code : `OTHER:${(e as Error).message}`;
  }
}

describe("Firecrawl request rules (FR-RES-3)", () => {
  it("always sets the basic proxy and the scrape endpoint", async () => {
    const { fetchPage, calls } = createMockPageFetcher();
    await fetchPage("https://northwind.example/about");
    await fetchPage("https://northwind.example/news");
    expect(calls).toHaveLength(2);
    for (const c of calls) {
      expect(c.proxy).toBe("basic");
      expect(c.endpoint).toBe(FIRECRAWL_SCRAPE_URL);
    }
  });
  it("request body shape", () => {
    expect(buildScrapeRequest("https://a.example/", 1234)).toEqual({ url: "https://a.example/", formats: ["markdown"], onlyMainContent: true, timeout: 1234, proxy: "basic" });
  });
  it("assertion rejects any other proxy value or endpoint", () => {
    expect(() => assertBasicProxy(FIRECRAWL_SCRAPE_URL, { proxy: "basic" })).not.toThrow();
    for (const p of ["stealth", "enhanced", "auto", undefined, ""]) expect(() => assertBasicProxy(FIRECRAWL_SCRAPE_URL, { proxy: p })).toThrow();
    expect(() => assertBasicProxy("https://api.firecrawl.dev/v2/other", { proxy: "basic" })).toThrow();
  });
  it("sends bearer auth but never leaks the key in errors", async () => {
    let auth = "";
    const f = createFirecrawlFetcher({
      apiKey: "SECRET-KEY-VALUE",
      fetch: async (_u, init) => {
        auth = (init?.headers as Record<string, string>).authorization;
        return new Response("{}", { status: 401 });
      },
    });
    expect(auth).toBe("");
    const err = await f("https://a.example/").catch((e: Error) => e);
    expect(auth).toBe("Bearer SECRET-KEY-VALUE");
    expect((err as Error).message).not.toContain("SECRET-KEY-VALUE");
  });
  it("refuses a URL that is not a website address", async () => {
    const { fetchPage, calls } = createMockPageFetcher();
    expect(await code(fetchPage("http://127.0.0.1/"))).toBe("OUT_OF_SCOPE");
    expect(calls).toHaveLength(0);
  });
});

describe("results", () => {
  it("returns finalUrl, status and markdown", async () => {
    const { fetchPage } = createMockPageFetcher();
    const r = await fetchPage("https://northwind.example/about");
    expect(r.status).toBe(200);
    expect(r.finalUrl).toBe("https://northwind.example/about");
    expect(r.markdown).toContain("120 people");
  });
  it("a 404 page is returned (not an error) with empty markdown", async () => {
    const { fetchPage } = createMockPageFetcher();
    expect(await fetchPage("https://northwind.example/missing")).toMatchObject({ status: 404, markdown: "" });
  });
  it("same-site redirect (www) is fine", async () => {
    const mock = createMockFirecrawl([{ domain: "a.example", pages: { "/": { markdown: "# hi there", finalUrl: "https://www.a.example/home" } } }]);
    const f = createFirecrawlFetcher({ apiKey: "k", fetch: mock.fetch });
    expect((await f("https://a.example/")).finalUrl).toBe("https://www.a.example/home");
  });
});

describe("blocks => RESTRICTED, no retry, no escalation (FR-RES-4)", () => {
  it.each([
    ["403", FORBIDDEN, "RESTRICTED"],
    ["429", RATE_LIMITED, "RESTRICTED"],
    ["CAPTCHA page", CAPTCHA, "RESTRICTED"],
    ["login wall", LOGIN_WALL, "RESTRICTED"],
  ])("%s", async (_n, s, expected) => {
    const { fetchPage, calls } = createMockPageFetcher([s]);
    expect(await code(fetchPage(`https://${s.domain}/`))).toBe(expected);
    expect(calls).toHaveLength(1); // exactly one call: no retry
    expect(calls[0].proxy).toBe("basic");
  });
  it("401 target page status is RESTRICTED too", async () => {
    const mock = createMockFirecrawl([{ domain: "a.example", pages: { "/": { markdown: "x", status: 401 } } }]);
    const f = createFirecrawlFetcher({ apiKey: "k", fetch: mock.fetch });
    expect(await code(f("https://a.example/"))).toBe("RESTRICTED");
    expect(mock.calls).toHaveLength(1);
  });
  it("provider API 401/403/429 are not retried (and are FETCH_FAILED, not a site block)", async () => {
    for (const status of [401, 403, 429]) {
      let n = 0;
      const f = createFirecrawlFetcher({ apiKey: "k", fetch: async () => (n++, new Response("{}", { status })) });
      expect(await code(f("https://a.example/"))).toBe("FETCH_FAILED");
      expect(n).toBe(1);
    }
  });
  it("long ordinary pages mentioning 'sign in' are not a login wall", () => {
    expect(detectBlockedContent(`Welcome. ${"We build great things. ".repeat(100)} Customers can sign in to continue.`)).toBe(false);
    expect(detectBlockedContent("Please verify you are human")).toBe(true);
    expect(detectBlockedContent("Please complete the CAPTCHA to continue")).toBe(true);
    expect(detectBlockedContent("Contact us. This site is protected by reCAPTCHA and the Google Privacy Policy and Terms of Service apply.")).toBe(false);
    expect(detectBlockedContent("")).toBe(false);
  });
});

describe("redirect to another domain (FR-RES-5, AC13)", () => {
  it("DOMAIN_REDIRECT carries the final URL", async () => {
    const { fetchPage } = createMockPageFetcher([PARKED]);
    const err = (await fetchPage("https://moved.example/").catch((e) => e)) as ResearchFetchError;
    expect(err.code).toBe("DOMAIN_REDIRECT");
    expect(err.details.finalUrl).toContain("parking.example");
  });
  it("a non-http final URL also counts", async () => {
    const mock = createMockFirecrawl([{ domain: "a.example", pages: { "/": { markdown: "x", finalUrl: "ftp://a.example/" } } }]);
    expect(await code(createFirecrawlFetcher({ apiKey: "k", fetch: mock.fetch })("https://a.example/"))).toBe("DOMAIN_REDIRECT");
  });
});

describe("retries: one for timeout / 5xx only", () => {
  it("one provider 5xx then success => 2 calls", async () => {
    const { fetchPage, calls } = createMockPageFetcher([FLAKY]);
    expect((await fetchPage("https://flaky.example/")).markdown).toContain("bridges");
    expect(calls).toHaveLength(2);
  });
  it("persistent 5xx => FETCH_FAILED after exactly 2 calls", async () => {
    const { fetchPage, calls } = createMockPageFetcher([FLAKY]);
    expect(await code(fetchPage("https://flaky.example/about"))).toBe("FETCH_FAILED");
    expect(calls).toHaveLength(2);
  });
  it("network error / timeout retries once", async () => {
    let n = 0;
    const f = createFirecrawlFetcher({ apiKey: "k", fetch: async () => { n++; throw new Error("boom"); }, sleep: async () => {} });
    expect(await code(f("https://a.example/"))).toBe("FETCH_FAILED");
    expect(n).toBe(2);
  });
  it("target page 503 retries once", async () => {
    const mock = createMockFirecrawl([{ domain: "a.example", pages: { "/": { markdown: "x", status: 503 } } }]);
    expect(await code(createFirecrawlFetcher({ apiKey: "k", fetch: mock.fetch, sleep: async () => {} })("https://a.example/"))).toBe("FETCH_FAILED");
    expect(mock.calls).toHaveLength(2);
  });
  it("invalid JSON is FETCH_FAILED without retry", async () => {
    let n = 0;
    const f = createFirecrawlFetcher({ apiKey: "k", fetch: async () => (n++, new Response("<html>", { status: 200 })) });
    expect(await code(f("https://a.example/"))).toBe("FETCH_FAILED");
    expect(n).toBe(1);
  });
});

describe("cancellation (FR-CAP-4)", () => {
  it("is checked before every call: no Firecrawl call when already cancelled", async () => {
    const { fetchPage, calls } = createMockPageFetcher(ALL_SITES, { isCancelled: () => true });
    expect(await code(fetchPage("https://northwind.example/"))).toBe("CANCELLED");
    expect(calls).toHaveLength(0);
  });
  it("cancel between calls stops the next one (and the retry)", async () => {
    let cancelled = false;
    const { fetchPage, calls } = createMockPageFetcher(ALL_SITES, { isCancelled: () => cancelled });
    await fetchPage("https://northwind.example/");
    cancelled = true;
    expect(await code(fetchPage("https://northwind.example/about"))).toBe("CANCELLED");
    expect(calls).toHaveLength(1);
  });
});

describe("polite fetcher: robots before every fetch, budget, rate, scope", () => {
  async function setup(site = NORTHWIND, budget = 10) {
    const robots = await fetchRobotsPolicy(site.domain, { fetch: createMockRobotsFetch(ALL_SITES) });
    const mock = createMockPageFetcher(ALL_SITES);
    const slept: number[] = [];
    let t = 0;
    const limiter = new DomainRateLimiter({ now: () => t, sleep: async (ms) => { slept.push(ms); t += ms; } });
    const polite = createPoliteFetcher({ allowedDomain: site.domain, robots, limiter, budget: new PageBudget(budget), fetchPage: mock.fetchPage });
    return { polite, calls: mock.calls, slept };
  }
  it("robots disallow-all => zero Firecrawl calls (AC12)", async () => {
    const { polite, calls } = await setup({ domain: "norobots.example", pages: {} });
    expect(await code(polite("https://norobots.example/"))).toBe("ROBOTS_DISALLOWED");
    expect(await code(polite("https://norobots.example/about"))).toBe("ROBOTS_DISALLOWED");
    expect(calls).toHaveLength(0);
  });
  it("a disallowed path is skipped but allowed ones work and cost budget only when fetched", async () => {
    const { polite, calls } = await setup();
    expect(await code(polite("https://northwind.example/admin"))).toBe("ROBOTS_DISALLOWED");
    expect(calls).toHaveLength(0);
    await polite("https://northwind.example/about");
    expect(calls).toHaveLength(1);
  });
  it("other domains are never fetched", async () => {
    const { polite, calls } = await setup();
    expect(await code(polite("https://partner.example/news"))).toBe("OUT_OF_SCOPE");
    expect(calls).toHaveLength(0);
  });
  it("11th page is refused; fetches are spaced 1 s apart", async () => {
    const { polite, calls, slept } = await setup();
    for (let i = 0; i < 10; i++) await polite(`https://northwind.example/p${i}`);
    expect(await code(polite("https://northwind.example/p10"))).toBe("BUDGET_EXHAUSTED");
    expect(calls).toHaveLength(10);
    expect(slept).toHaveLength(9);
    expect(slept.every((s) => s === 1000)).toBe(true);
  });
  it("cancellation stops before the call", async () => {
    const robots = await fetchRobotsPolicy("northwind.example", { fetch: createMockRobotsFetch(ALL_SITES) });
    const mock = createMockPageFetcher();
    const polite = createPoliteFetcher({
      allowedDomain: "northwind.example",
      robots,
      limiter: new DomainRateLimiter({ now: () => 0, sleep: async () => {} }),
      budget: new PageBudget(),
      fetchPage: mock.fetchPage,
      isCancelled: () => true,
    });
    expect(await code(polite("https://northwind.example/"))).toBe("CANCELLED");
    expect(mock.calls).toHaveLength(0);
  });
});
