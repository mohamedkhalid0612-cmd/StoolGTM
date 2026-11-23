import { describe, expect, it } from "vitest";
import { createMockRobotsFetch } from "./fetch/mock";
import { ALL_SITES, type FixtureSite } from "./__fixtures__/sites";
import { selectCandidatePages, extractMarkdownLinks, baselineUrls } from "./pages";
import { DomainRateLimiter, PageBudget, type Clock } from "./rate-limit";
import { fetchRobotsPolicy, PRODUCT_USER_AGENT } from "./robots";

const site = (robots: FixtureSite["robots"]): FixtureSite[] => [{ domain: "t.example", pages: {}, robots }];

describe("robots.txt policy", () => {
  it("obeys rules for our user-agent", async () => {
    const f = createMockRobotsFetch(site("User-agent: StoolGTMBot\nDisallow: /private\n\nUser-agent: *\nDisallow: /admin\n"));
    const p = await fetchRobotsPolicy("t.example", { fetch: f });
    expect(p.outcome).toBe("RULES");
    expect(p.isAllowed("https://t.example/about")).toBe(true);
    expect(p.isAllowed("https://t.example/private/x")).toBe(false);
  });
  it("disallow all => no page allowed", async () => {
    const p = await fetchRobotsPolicy("norobots.example", { fetch: createMockRobotsFetch(ALL_SITES) });
    expect(p.isAllowed("https://norobots.example/")).toBe(false);
    expect(p.isAllowed("https://norobots.example/about")).toBe(false);
  });
  it("sends the product user-agent", async () => {
    let ua = "";
    await fetchRobotsPolicy("t.example", {
      fetch: async (_u, init) => {
        ua = init?.headers?.["user-agent"] ?? "";
        return new Response("", { status: 404 });
      },
    });
    expect(ua).toBe(PRODUCT_USER_AGENT);
    expect(ua).toContain("StoolGTMBot");
  });
  it("404 and 410: everything allowed", async () => {
    for (const s of [404, 410, 418]) {
      const p = await fetchRobotsPolicy("t.example", { fetch: createMockRobotsFetch(site(s)) });
      expect(p.disallowAll).toBe(false);
      expect(p.isAllowed("https://t.example/x")).toBe(true);
    }
  });
  it("401/403/429 and 5xx: disallow all", async () => {
    for (const s of [401, 403, 429, 500, 503]) {
      const p = await fetchRobotsPolicy("t.example", { fetch: createMockRobotsFetch(site(s)) });
      expect(p.disallowAll, String(s)).toBe(true);
      expect(p.isAllowed("https://t.example/")).toBe(false);
    }
  });
  it("timeout and network error: disallow all, never throws", async () => {
    const t = await fetchRobotsPolicy("t.example", { fetch: createMockRobotsFetch(site("timeout")), timeoutMs: 20 });
    expect(t.outcome).toBe("UNREACHABLE");
    expect(t.detail).toMatch(/timed out/);
    const e = await fetchRobotsPolicy("t.example", { fetch: createMockRobotsFetch(site("error")) });
    expect(e.disallowAll).toBe(true);
  });
  it("redirect to another domain and oversized files: disallow all", async () => {
    const redirected = await fetchRobotsPolicy("t.example", {
      fetch: async () => Object.defineProperty(new Response("User-agent: *\nAllow: /", { status: 200 }), "url", { value: "https://parking.example/robots.txt" }),
    });
    expect(redirected.outcome).toBe("INVALID");
    const big = await fetchRobotsPolicy("t.example", { fetch: async () => new Response("#".repeat(600 * 1024), { status: 200 }) });
    expect(big.disallowAll).toBe(true);
  });
  it("reports crawl-delay", async () => {
    const p = await fetchRobotsPolicy("t.example", { fetch: createMockRobotsFetch(site("User-agent: *\nCrawl-delay: 4\n")) });
    expect(p.crawlDelayMs).toBe(4000);
  });
});

function fakeClock(): Clock & { t: number; sleeps: number[] } {
  const c = {
    t: 1_000_000,
    sleeps: [] as number[],
    now() {
      return c.t;
    },
    async sleep(ms: number) {
      c.sleeps.push(ms);
      c.t += ms;
    },
  };
  return c;
}

describe("rate limiter and page budget", () => {
  it("spaces requests to one domain by at least 1 second", async () => {
    const clock = fakeClock();
    const l = new DomainRateLimiter(clock);
    const times: number[] = [];
    for (let i = 0; i < 4; i++) {
      await l.acquire("https://northwind.example/a");
      times.push(clock.t);
    }
    expect(times[1] - times[0]).toBe(1000);
    expect(times[3] - times[0]).toBe(3000);
  });
  it("concurrent callers queue in order, 1 s apart", async () => {
    const clock = fakeClock();
    const l = new DomainRateLimiter(clock);
    const start = clock.t;
    await Promise.all([1, 2, 3].map(() => l.acquire("northwind.example")));
    expect(clock.t - start).toBe(2000); // third request starts 2 s after the first (fake sleep advances the shared clock)
    expect(clock.sleeps).toEqual([1000, 1000]);
  });
  it("different domains do not wait for each other; subdomains share a bucket", async () => {
    const clock = fakeClock();
    const l = new DomainRateLimiter(clock);
    await l.acquire("https://a.example/");
    await l.acquire("https://b.example/");
    expect(clock.sleeps).toEqual([]);
    await l.acquire("https://www.a.example/");
    expect(clock.sleeps).toEqual([1000]);
  });
  it("does not wait when enough time has passed, and never goes faster than 1 rps", async () => {
    const clock = fakeClock();
    const l = new DomainRateLimiter(clock, 10); // asked for 10 ms: clamped to 1000
    await l.acquire("a.example");
    clock.t += 5000;
    await l.acquire("a.example");
    expect(clock.sleeps).toEqual([]);
    await l.acquire("a.example");
    expect(clock.sleeps).toEqual([1000]);
  });
  it("page budget caps at 10 even if asked for more", () => {
    const b = new PageBudget(50);
    expect(b.max).toBe(10);
    for (let i = 0; i < 10; i++) expect(b.tryConsume()).toBe(true);
    expect(b.tryConsume()).toBe(false);
    expect(b.used).toBe(10);
    expect(new PageBudget(3).max).toBe(3);
  });
});

describe("candidate page selection", () => {
  it("starts with the fixed list in order", () => {
    const pages = selectCandidatePages("northwind.example");
    expect(pages.slice(0, 3)).toEqual(["https://northwind.example/", "https://northwind.example/about", "https://northwind.example/about-us"]);
    expect(pages).toHaveLength(9);
    expect(baselineUrls("x.example")).toHaveLength(9);
  });
  it("adds same-site links with news/careers/services text, never other domains, files or duplicates; max 10", () => {
    const md = [
      "[Press room](/press)",
      "[Partner](https://partner.example/news)",
      "[Report](/files/annual-report.pdf)",
      "[News again](/news/)",
      "[Team](https://www.northwind.example/team)",
      "[Random](/random)",
      "[Hiring now](/team#jobs)",
    ].join("\n");
    const pages = selectCandidatePages("northwind.example", md);
    expect(pages).toHaveLength(10);
    expect(pages.some((p) => p.includes("partner.example"))).toBe(false);
    expect(pages.some((p) => p.endsWith(".pdf"))).toBe(false);
    expect(pages.some((p) => p.includes("/random"))).toBe(false);
    expect(new Set(pages).size).toBe(pages.length);
    expect(pages.filter((p) => /\/news\/?$/.test(p))).toHaveLength(1);
  });
  it("respects a smaller max and the hard cap of 10", () => {
    expect(selectCandidatePages("northwind.example", "", 4)).toHaveLength(4);
    expect(selectCandidatePages("northwind.example", "", 99).length).toBeLessThanOrEqual(10);
    expect(selectCandidatePages("northwind.example", "", 0)).toEqual([]);
  });
  it("ignores javascript:, mailto: and malformed links", () => {
    expect(extractMarkdownLinks("[x](javascript:alert(1)) [m](mailto:a@b.example) [ok](/news)", "https://a.example/").map((l) => l.url)).toContain("https://a.example/news");
    const pages = selectCandidatePages("a.example", "[x](javascript:alert) [m](mailto:a@a.example)");
    expect(pages.every((p) => p.startsWith("https://a.example"))).toBe(true);
  });
});
