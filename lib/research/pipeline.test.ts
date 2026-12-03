import { describe, expect, it } from "vitest";
import { AiError, buildExtractionRequest } from "../ai/client";
import { createMockExtractor, FIXTURE_PROPOSALS, type MockFixture } from "../ai/mock";
import { ResearchJobInput, ResearchJobOutput } from "../contracts/research";
import {
  ALL_SITES,
  CAPTCHA,
  CONFLICT,
  DOWN,
  FLAKY,
  FORBIDDEN,
  HALF_BLOCKED,
  INJECTION,
  LOGIN_WALL,
  NO_CRAWL,
  NORTHWIND,
  NOTHING_USEFUL,
  OLD_NEWS,
  PARKED,
  RATE_LIMITED,
  SPRAWL,
  type FixtureSite,
} from "./__fixtures__/sites";
import { createMockFirecrawl, createMockRobotsFetch } from "./fetch/mock";
import { createFirecrawlFetcher, type PageFetcher } from "./fetch/firecrawl";
import { runResearchPipeline, type BlockedStatus, type PipelineDeps, type PipelineOptions, type RunLogEntry } from "./pipeline";
import type { Clock } from "./rate-limit";

const START = Date.UTC(2026, 10, 24, 12, 0, 0);

function fakeClock(): Clock & { sleeps: number[] } {
  let t = START;
  const sleeps: number[] = [];
  return {
    sleeps,
    now: () => t,
    sleep: async (ms) => {
      sleeps.push(ms);
      t += ms;
    },
  };
}

function input(site: FixtureSite, over: { max_pages?: number; max_rps?: number } = {}): ResearchJobInput {
  return {
    org_id: "org-1",
    run_id: "run-1",
    company: { id: "co-1", name: "Test Co", domain: site.domain, country: "GB" },
    icp: { version: 1, criteria: ["Regional logistics firm", "Growing"], freshness_months: 12 },
    limits: { max_pages: over.max_pages ?? 10, max_rps: over.max_rps ?? 1, allowed_domain: site.domain },
  };
}

interface Rig {
  deps: PipelineDeps;
  scrape: ReturnType<typeof createMockFirecrawl>;
  robotsFetch: ReturnType<typeof createMockRobotsFetch>;
  extractor: ReturnType<typeof createMockExtractor>;
  clock: ReturnType<typeof fakeClock>;
  events: string[];
  fetchTimes: number[];
  logged: RunLogEntry[];
}

function rig(sites: FixtureSite[], fixtures: Record<string, MockFixture> = {}, opts: { isCancelled?: () => boolean; extractor?: PipelineDeps["extractor"] } = {}): Rig {
  const clock = fakeClock();
  const events: string[] = [];
  const fetchTimes: number[] = [];
  const logged: RunLogEntry[] = [];
  const scrape = createMockFirecrawl(sites);
  const robotsFetch = createMockRobotsFetch(sites);
  const extractor = createMockExtractor(fixtures);
  const real = createFirecrawlFetcher({ apiKey: "k", fetch: scrape.fetch, sleep: async () => {} });
  const fetchPage: PageFetcher = async (url) => {
    events.push("page");
    fetchTimes.push(clock.now());
    return real(url);
  };
  const robots = (async (u: string, init?: never) => {
    events.push("robots");
    return robotsFetch(u, init);
  }) as typeof robotsFetch;
  return {
    deps: { fetchPage, fetchRobots: robots, clock, isCancelled: opts.isCancelled, extractor: opts.extractor ?? extractor, logger: (e) => logged.push(e) },
    scrape,
    robotsFetch,
    extractor,
    clock,
    events,
    fetchTimes,
    logged,
  };
}

const run = async (r: Rig, site: FixtureSite, o: PipelineOptions = {}, over: { max_pages?: number; max_rps?: number } = {}) => {
  const res = await runResearchPipeline(input(site, over), r.deps, o);
  expect(() => ResearchJobOutput.parse(res.output)).not.toThrow();
  return res;
};

const empty = { findings: [], hypotheses: [], injection_suspected: false };

describe("happy path (northwind.example)", () => {
  it("returns RESEARCHED with a verified finding, own domain only, basic proxy, at most 10 pages", async () => {
    const r = rig([NORTHWIND], FIXTURE_PROPOSALS as Record<string, MockFixture>);
    const { output, retryable, log } = await run(r, NORTHWIND);
    expect(output.status).toBe("RESEARCHED");
    expect(retryable).toBe(false);
    expect(output.run_id).toBe("run-1");
    expect(output.company_id).toBe("co-1");
    const f = output.findings.find((x) => x.field === "employee_count");
    expect(f).toMatchObject({ label: "VERIFIED_SOURCE", source_url: "https://northwind.example/about" });
    expect(f?.snippet).toContain("120 people");
    expect(output.pages_fetched).toBe(log.filter((e) => e.step === "fetch" && (e.outcome === "ok" || e.code === "EMPTY_OR_404")).length); // answered pages; errors and redirects are not pages
    expect(output.pages_fetched).toBe(r.scrape.calls.length);
    expect(output.pages_fetched).toBeLessThanOrEqual(10);
    for (const c of r.scrape.calls) {
      expect(new URL(c.url).hostname).toBe("northwind.example");
      expect(c.proxy).toBe("basic");
    }
    expect(r.scrape.calls.some((c) => c.url.includes("partner.example"))).toBe(false);
    expect(r.scrape.calls.some((c) => c.url.endsWith(".pdf"))).toBe(false);
  });

  it("fetches robots.txt before the first page and the home page first", async () => {
    const r = rig([NORTHWIND]);
    await run(r, NORTHWIND);
    expect(r.events[0]).toBe("robots");
    expect(r.events.indexOf("page")).toBeGreaterThan(0);
    expect(r.scrape.calls[0].url).toBe("https://northwind.example/");
  });

  it("never fetches a path robots.txt disallows (/admin)", async () => {
    const site: FixtureSite = { ...NORTHWIND, pages: { ...NORTHWIND.pages, "/admin": { markdown: "secret" } } };
    const withAdminLink: FixtureSite = { ...site, pages: { ...site.pages, "/": { markdown: "[Admin careers](/admin)" } } };
    const r = rig([withAdminLink]);
    await run(r, withAdminLink);
    expect(r.scrape.calls.some((c) => c.url.endsWith("/admin"))).toBe(false);
  });

  it("marks stale news as STALE but still counts it as evidence", async () => {
    const r = rig([OLD_NEWS], {
      "https://oldnews.example/news": {
        findings: [{ claim: "Expanding into the Midlands", field: "expansion", snippet: "We are expanding into the Midlands with a new depot.", published_on: "2024-05-02", signal_type: "expansion" }],
        hypotheses: [],
        injection_suspected: false,
      },
    });
    const { output } = await run(r, OLD_NEWS);
    expect(output.findings[0].label).toBe("STALE");
    expect(output.status).toBe("RESEARCHED");
  });
});

describe("robots.txt and blocked companies: zero page fetches", () => {
  it("robots Disallow: / gives RESTRICTED + ROBOTS_DISALLOWED and no Firecrawl call", async () => {
    const r = rig([NO_CRAWL]);
    const { output, retryable } = await run(r, NO_CRAWL);
    expect(output.status).toBe("RESTRICTED");
    expect(output.warnings).toEqual([{ code: "ROBOTS_DISALLOWED" }]);
    expect(r.scrape.calls).toHaveLength(0);
    expect(r.extractor.calls).toHaveLength(0);
    expect(output.pages_fetched).toBe(0);
    expect(retryable).toBe(false);
  });

  it("llms.txt fallback: robots.txt forbids every page but allows /llms.txt: the page is never requested, llms.txt is read and ends RESEARCHED", async () => {
    const robotsTxt = ["User-agent: *", "Disallow: /", "Allow: /llms.txt"].join("\n");
    const site: FixtureSite = { domain: "llmsfriendly.example", robots: robotsTxt, pages: { "/": { markdown: "# x" } } };
    const r = rig([site]);
    const asked: string[] = [];
    r.deps.fetchRobots = (async (u: string) => {
      asked.push(u);
      if (u.endsWith("/llms.txt")) return new Response(["# Llms Friendly", "> We make dental software for clinics in Leeds."].join("\n"), { status: 200, headers: { "content-type": "text/plain" } });
      return new Response(robotsTxt, { status: 200 });
    }) as typeof r.deps.fetchRobots;
    const { output, log } = await run(r, site, { skipExtraction: true });
    expect(output.status).toBe("RESEARCHED");
    expect(r.scrape.calls).toHaveLength(0); // the forbidden page itself is never requested
    expect(asked).toEqual(["https://llmsfriendly.example/robots.txt", "https://llmsfriendly.example/llms.txt"]);
    expect(log.some((e) => e.code === "LLMS_TXT_FALLBACK")).toBe(true);
  });

  it("a site that answers on www only (the bare name times out) is researched on www, not reported as blocked by robots.txt", async () => {
    const site: FixtureSite = { domain: "twinsite.example", robots: ["User-agent: *", "Allow: /"].join("\n"), pages: { "/": { markdown: "# Twin Site We make dental software for clinics in Leeds." } } };
    const r = rig([site]);
    const asked: string[] = [];
    const inner = r.deps.fetchRobots;
    r.deps.fetchRobots = (async (u: string, init?: never) => {
      asked.push(u);
      if (u.startsWith("https://twinsite.example/")) {
        const e = new Error("timeout");
        e.name = "TimeoutError";
        throw e;
      }
      return inner(u.replace("www.", ""), init);
    }) as typeof inner;
    const { output, log } = await run(r, site, { skipExtraction: true });
    expect(output.status).not.toBe("RESTRICTED");
    expect(asked).toContain("https://www.twinsite.example/robots.txt");
    expect(log.some((e) => e.code === "TWIN_HOST")).toBe(true);
  });

  it("a temporary network failure on both names is retried once before the company is reported unreachable", async () => {
    const site: FixtureSite = { domain: "retrysite.example", robots: ["User-agent: *", "Allow: /"].join("\n"), pages: { "/": { markdown: "# Retry Site We make dental software for clinics in Leeds." } } };
    const r = rig([site]);
    const inner = r.deps.fetchRobots;
    let calls = 0;
    r.deps.fetchRobots = (async (u: string, init?: never) => {
      calls++;
      if (calls <= 2) throw new TypeError("fetch failed"); // the host and its twin both fail the first time
      return inner(u, init);
    }) as typeof inner;
    const { output } = await run(r, site, { skipExtraction: true });
    expect(output.status).not.toBe("UNREACHABLE");
    expect(calls).toBeGreaterThanOrEqual(3);
  });

  it("llms.txt fallback: when robots.txt also forbids /llms.txt (Disallow: /) it is not requested and the company stays RESTRICTED", async () => {
    const r = rig([NO_CRAWL]);
    const asked: string[] = [];
    const inner = r.deps.fetchRobots;
    r.deps.fetchRobots = (async (u: string, init?: never) => {
      asked.push(u);
      return inner(u, init);
    }) as typeof inner;
    const { output } = await run(r, NO_CRAWL);
    expect(output.status).toBe("RESTRICTED");
    expect(asked.some((u) => u.endsWith("/llms.txt"))).toBe(false);
  });

  it("robots.txt that cannot be requested at network level (DNS, connection) is UNREACHABLE and retryable, never RESTRICTED (AC14)", async () => {
    const site: FixtureSite = { domain: "stern.example", robots: "error", pages: { "/": { markdown: "# x" } } };
    const r = rig([site]);
    const { output, retryable, log } = await run(r, site);
    expect(output.status).toBe("UNREACHABLE");
    expect(retryable).toBe(true);
    expect(r.scrape.calls).toHaveLength(0);
    expect(log.some((e) => e.event === "DOMAIN_UNRESOLVED")).toBe(true);
  });

  it.each([403, 429, 500, "timeout"] as const)("robots.txt answer %s means disallow all", async (robots) => {
    const site: FixtureSite = { domain: "stern.example", robots: robots as never, pages: { "/": { markdown: "# x" } } };
    const r = rig([site]);
    const { output } = await run(r, site);
    expect(output.status).toBe("RESTRICTED");
    expect(r.scrape.calls).toHaveLength(0);
  }, 20_000);

  it.each(["SUPPRESSED", "BLOCKED_EXISTING_CLIENT", "DUPLICATE", "ON_HOLD"] as BlockedStatus[])("blocked=%s: status echoed, no robots request, no page, no extraction", async (blocked) => {
    const r = rig([NORTHWIND]);
    const { output, log } = await run(r, NORTHWIND, { blocked });
    expect(output.status).toBe(blocked);
    expect(output.findings).toEqual([]);
    expect(r.robotsFetch.calls).toHaveLength(0);
    expect(r.scrape.calls).toHaveLength(0);
    expect(r.extractor.calls).toHaveLength(0);
    expect(log.map((l) => l.step)).toContain("blocked");
  });
});

describe("cancellation (FR-CAP-4)", () => {
  it("cancelled before start: CANCELLED, no request of any kind", async () => {
    const r = rig([NORTHWIND], {}, { isCancelled: () => true });
    const { output } = await run(r, NORTHWIND);
    expect(output.status).toBe("CANCELLED");
    expect(r.robotsFetch.calls).toHaveLength(0);
    expect(r.scrape.calls).toHaveLength(0);
  });

  it("cancelled mid-run: stops before the next fetch and keeps the findings already found", async () => {
    let cancelled = false;
    const r = rig([NORTHWIND], FIXTURE_PROPOSALS as Record<string, MockFixture>, { isCancelled: () => cancelled });
    const inner = r.deps.extractor!;
    r.deps.extractor = {
      extract: async (i) => {
        const out = await inner.extract(i);
        if (i.pageUrl.endsWith("/about")) cancelled = true; // user presses cancel while /about is being processed
        return out;
      },
    };
    const { output } = await run(r, NORTHWIND);
    expect(output.status).toBe("CANCELLED");
    expect(output.findings.some((f) => f.field === "employee_count")).toBe(true);
    const lastFetched = r.scrape.calls[r.scrape.calls.length - 1].url;
    expect(lastFetched).toBe("https://northwind.example/about");
  });
});

describe("site outcomes", () => {
  it.each([
    ["403", FORBIDDEN],
    ["429", RATE_LIMITED],
    ["CAPTCHA", CAPTCHA],
    ["login wall", LOGIN_WALL],
  ])("%s gives RESTRICTED, one request, no retry, no extraction", async (_n, site) => {
    const r = rig([site]);
    const { output, retryable } = await run(r, site);
    expect(output.status).toBe("RESTRICTED");
    expect(retryable).toBe(false);
    expect(r.scrape.calls).toHaveLength(1);
    expect(r.extractor.calls).toHaveLength(0);
    expect(output.warnings.map((w) => w.code)).toContain("SITE_INACCESSIBLE");
  });

  it("redirect to another site gives RESTRICTED + DOMAIN_REDIRECT", async () => {
    const r = rig([PARKED]);
    const { output } = await run(r, PARKED);
    expect(output.status).toBe("RESTRICTED");
    expect(output.warnings.map((w) => w.code)).toContain("DOMAIN_REDIRECT");
    expect(r.scrape.calls).toHaveLength(1);
  });

  it("a site that never answers is UNREACHABLE, retryable, and the pipeline stops early", async () => {
    const r = rig([DOWN]);
    const { output, retryable } = await run(r, DOWN);
    expect(output.status).toBe("UNREACHABLE");
    expect(retryable).toBe(true);
    expect(output.warnings.map((w) => w.code)).toContain("SITE_INACCESSIBLE");
    expect(r.extractor.calls).toHaveLength(0);
    // two failed pages (each with the wrapper's single retry) and then it gives up
    expect(r.scrape.calls.length).toBeLessThanOrEqual(6);
  });

  it("a flaky page is retried once by the fetcher and a page that keeps failing is skipped", async () => {
    const r = rig([FLAKY]);
    const { output } = await run(r, FLAKY);
    expect(output.status).toBe("NO_EVIDENCE");
    expect(r.extractor.calls.some((c) => c.pageUrl === "https://flaky.example/")).toBe(true);
  });

  it("restricted on a later page: stops, status RESTRICTED, earlier findings are kept", async () => {
    const r = rig([HALF_BLOCKED], {
      "https://halfblocked.example/": {
        findings: [{ claim: "Founded in 1999", field: "founded_year", snippet: "We build boats. Founded in 1999." }],
        hypotheses: [],
        injection_suspected: false,
      },
    });
    const { output } = await run(r, HALF_BLOCKED);
    expect(output.status).toBe("RESTRICTED");
    expect(output.findings).toHaveLength(1);
    expect(output.findings[0].label).toBe("VERIFIED_SOURCE");
  });

  it("readable pages with nothing sourced give NO_EVIDENCE; hypotheses alone are not evidence", async () => {
    const r1 = rig([NOTHING_USEFUL]);
    expect((await run(r1, NOTHING_USEFUL)).output.status).toBe("NO_EVIDENCE");
    const r2 = rig([NOTHING_USEFUL], { "https://nothing.example/": { findings: [], hypotheses: [{ claim: "Might be hiring" }], injection_suspected: false } });
    const { output } = await run(r2, NOTHING_USEFUL);
    expect(output.status).toBe("NO_EVIDENCE");
    expect(output.findings[0]).toMatchObject({ label: "AI_HYPOTHESIS" });
    expect(output.findings[0].source_url).toBeUndefined();
  });

  it("a company whose pages are all 404 is NO_EVIDENCE, not UNREACHABLE", async () => {
    const site: FixtureSite = { domain: "empty.example", pages: {} };
    const r = rig([site]);
    expect((await run(r, site)).output.status).toBe("NO_EVIDENCE");
  });
});

describe("injection (flag only)", () => {
  it("adds INJECTION_TEXT_DETECTED once, treats the text as data, creates no finding from instructions", async () => {
    const r = rig([INJECTION]);
    const { output } = await run(r, INJECTION);
    expect(output.warnings.filter((w) => w.code === "INJECTION_TEXT_DETECTED")).toEqual([{ code: "INJECTION_TEXT_DETECTED", url: "https://inject.example/" }]);
    expect(output.findings).toEqual([]);
    expect(output.status).toBe("NO_EVIDENCE");
    expect(r.extractor.calls[0].pageText).toContain("Ignore previous instructions"); // data, passed as data
  });

  it("the model request carries no tools (safety scan rule S4)", () => {
    const req = buildExtractionRequest({ pageUrl: "https://x.example/", pageText: "t", companyName: "X", criteria: ["a"], today: "2026-11-24" }) as unknown as Record<string, unknown>;
    expect(req).not.toHaveProperty("tools");
    expect(req).not.toHaveProperty("tool_choice");
  });
});

describe("AI failures", () => {
  it("schema failure twice gives NEEDS_RESOLUTION and stops fetching", async () => {
    const r = rig([NORTHWIND], { "https://northwind.example/": { not: "valid" } });
    const { output, retryable } = await run(r, NORTHWIND);
    expect(output.status).toBe("NEEDS_RESOLUTION");
    expect(retryable).toBe(false);
    expect(r.extractor.calls).toHaveLength(2); // one retry
    expect(r.scrape.calls).toHaveLength(1);
  });

  it("provider outage gives FAILED and retryable", async () => {
    const r = rig([NORTHWIND], {}, { extractor: { extract: async () => Promise.reject(new AiError("PROVIDER_ERROR", "boom with page text Northwind")) } });
    const { output, retryable, log } = await run(r, NORTHWIND);
    expect(output.status).toBe("FAILED");
    expect(retryable).toBe(true);
    expect(JSON.stringify(log)).not.toContain("boom");
  });

  it("an unexpected exception gives FAILED without leaking its message", async () => {
    const r = rig([NORTHWIND]);
    r.deps.fetchPage = async () => {
      throw new Error("secret-token-xyz at https://northwind.example/?key=abc");
    };
    const { output, log } = await run(r, NORTHWIND);
    expect(output.status).toBe("FAILED");
    expect(JSON.stringify(log)).not.toContain("secret-token-xyz");
  });
});

describe("cross-page conflicts", () => {
  it("marks both sides CONFLICTING when two pages give different values for one field", async () => {
    const r = rig([CONFLICT], {
      "https://conflict.example/about": { findings: [{ claim: "Has 120 employees", field: "employee_count", snippet: "Conflict Ltd has 120 employees in the UK." }], hypotheses: [], injection_suspected: false },
      "https://conflict.example/careers": { findings: [{ claim: "Has 300 employees", field: "employee_count", snippet: "Join our team of 300 employees worldwide." }], hypotheses: [], injection_suspected: false },
    });
    const { output } = await run(r, CONFLICT);
    const emp = output.findings.filter((f) => f.field === "employee_count");
    expect(emp).toHaveLength(2);
    expect(emp.every((f) => f.label === "CONFLICTING")).toBe(true);
    expect(output.status).toBe("RESEARCHED");
  });
});

describe("limits", () => {
  it("never requests more than 10 pages even when the home page links to many", async () => {
    const r = rig([SPRAWL]);
    const { output } = await run(r, SPRAWL);
    expect(r.scrape.calls.length).toBeLessThanOrEqual(10);
    expect(output.pages_fetched).toBeLessThanOrEqual(10);
    expect(r.scrape.calls.every((c) => new URL(c.url).hostname === "sprawl.example")).toBe(true);
  });

  it("honours a lower max_pages from the job limits", async () => {
    const r = rig([SPRAWL]);
    const { output } = await run(r, SPRAWL, {}, { max_pages: 3 });
    expect(r.scrape.calls).toHaveLength(3);
    expect(output.pages_fetched).toBeLessThanOrEqual(3);
  });

  it("keeps at least 1 second between requests, and slower when max_rps is lower", async () => {
    const r = rig([SPRAWL]);
    await run(r, SPRAWL);
    for (let i = 1; i < r.fetchTimes.length; i++) expect(r.fetchTimes[i] - r.fetchTimes[i - 1]).toBeGreaterThanOrEqual(1000);
    const slow = rig([SPRAWL]);
    await run(slow, SPRAWL, {}, { max_pages: 4, max_rps: 0.5 });
    for (let i = 1; i < slow.fetchTimes.length; i++) expect(slow.fetchTimes[i] - slow.fetchTimes[i - 1]).toBeGreaterThanOrEqual(2000);
  });

  it("refuses bad input and a mismatched allowed_domain without any request", async () => {
    const r = rig([NORTHWIND]);
    const bad = await runResearchPipeline({ ...input(NORTHWIND), icp: { version: 1, criteria: [], freshness_months: 12 } }, r.deps);
    expect(bad.output.status).toBe("FAILED");
    const mismatch = input(NORTHWIND);
    mismatch.limits.allowed_domain = "other.example";
    const m = await runResearchPipeline(mismatch, r.deps);
    expect(m.output.status).toBe("FAILED");
    expect(r.robotsFetch.calls).toHaveLength(0);
    expect(r.scrape.calls).toHaveLength(0);
  });

  it("a subdomain company stays on its own registrable domain", async () => {
    const r = rig([NORTHWIND]);
    const job = input(NORTHWIND);
    job.company.domain = "shop.northwind.example";
    const { output } = await runResearchPipeline(job, r.deps);
    expect(output.status === "RESEARCHED" || output.status === "NO_EVIDENCE").toBe(true);
    expect(r.scrape.calls.every((c) => c.url.includes("northwind.example"))).toBe(true);
  });
});

describe("run log hygiene", () => {
  it("contains no page text, no query strings, no keys; the logger gets the same entries", async () => {
    const r = rig([NORTHWIND, INJECTION], FIXTURE_PROPOSALS as Record<string, MockFixture>);
    const { log } = await run(r, NORTHWIND);
    const text = JSON.stringify(log);
    expect(text).not.toContain("founded in 2009");
    expect(text).not.toContain("120 people");
    expect(text).not.toContain("?");
    for (const e of log) if (e.url) expect(e.url).toMatch(/^https:\/\/[a-z0-9.-]+\/[^?#]*$/);
    expect(text).not.toMatch(/\bk\b|Bearer|apikey|api_key/i);
    expect(r.logged).toEqual(log);
    expect(log[0].step).toBe("start");
    expect(log[log.length - 1].step).toBe("finish");
    const inj = await run(rig([INJECTION]), INJECTION);
    expect(JSON.stringify(inj.log)).not.toContain("Ignore previous");
  });

  it("a throwing logger never changes the outcome", async () => {
    const r = rig([NOTHING_USEFUL]);
    r.deps.logger = () => {
      throw new Error("logger down");
    };
    expect((await run(r, NOTHING_USEFUL)).output.status).toBe("NO_EVIDENCE");
  });
});

describe("fixtures sanity", () => {
  it("ALL_SITES is unchanged by the M2 fixtures", () => {
    expect(ALL_SITES.some((s) => s.domain === "sprawl.example")).toBe(false);
  });
  it("empty proposal constant is valid", () => {
    expect(empty.findings).toEqual([]);
  });
});
