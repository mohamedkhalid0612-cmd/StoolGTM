import { describe, expect, it } from "vitest";
import type { ClaimedRun, FinishRunInput, RunBlockedStatus, RunLogInput, RunStorePort } from "../contracts/run";
import { MAX_RUN_ATTEMPTS } from "../contracts/run";
import { ALL_SITES as BASE_SITES, DOWN, HALF_BLOCKED, type FixtureSite } from "./__fixtures__/sites";
import { createMockPageFetcher, createMockRobotsFetch } from "./fetch/mock";
import { executeRun, RUN_MESSAGES, type ExecuteRunDeps } from "./run-executor";
import type { Clock } from "./rate-limit";
import type { FetchLike } from "./robots";

const ALL_SITES: FixtureSite[] = [...BASE_SITES, DOWN, HALF_BLOCKED];

const instantClock = (): Clock => {
  let t = Date.parse("2026-11-24T10:00:00Z");
  return { now: () => t, sleep: async (ms) => void (t += ms) };
};

interface FakeOptions {
  domain: string;
  attempt?: number;
  blocked?: RunBlockedStatus | null;
  blockedLater?: RunBlockedStatus | null;
  /** isCancelRequested answers: true from the Nth call on (1-based). */
  cancelFromCall?: number;
  status?: string;
  maxPages?: number;
  failFinish?: boolean;
}

function fakeStore(o: FakeOptions) {
  const logs: RunLogInput[] = [];
  const finished: FinishRunInput[] = [];
  const requeues: string[] = [];
  let cancelCalls = 0;
  let status = o.status ?? "QUEUED";
  const claimed: ClaimedRun = {
    runId: "run-1",
    orgId: "org-1",
    attempt: o.attempt ?? 1,
    company: { id: "co-1", name: "Test Co", domain: o.domain, country: "GB" },
    icp: { version: 1, criteria: ["Expanding"], freshness_months: 12 },
    limits: { max_pages: o.maxPages ?? 10, max_rps: 1, allowed_domain: o.domain },
    blocked: o.blocked ?? null,
  };
  const store: RunStorePort = {
    async claimRun() {
      if (status !== "QUEUED") return null;
      status = "RESEARCHING";
      return claimed;
    },
    async isCancelRequested() {
      cancelCalls += 1;
      return o.cancelFromCall !== undefined && cancelCalls >= o.cancelFromCall;
    },
    async currentBlock() {
      return o.blockedLater ?? null;
    },
    async appendLog(_id, entry) {
      logs.push(entry);
    },
    async finishRun(_id, r) {
      if (o.failFinish) throw new Error("db down");
      finished.push(r);
      status = r.status;
    },
    async requeueOrFail(_id, reason) {
      requeues.push(reason);
      if ((o.attempt ?? 1) >= MAX_RUN_ATTEMPTS) {
        status = "FAILED";
        return false;
      }
      status = "QUEUED";
      return true;
    },
  };
  return { store, logs, finished, requeues, get status() { return status; }, get cancelCalls() { return cancelCalls; } };
}

function deps(sites: FixtureSite[] = ALL_SITES, extra: Partial<ExecuteRunDeps> = {}) {
  const page = createMockPageFetcher(sites);
  return { d: { fetchPage: page.fetchPage, fetchRobots: createMockRobotsFetch(sites), clock: instantClock(), ...extra } satisfies ExecuteRunDeps, calls: page.calls };
}

describe("executeRun: happy path (extraction skipped)", () => {
  it("reads pages, ends RESEARCHED with 0 findings and logs that extraction is not enabled", async () => {
    const f = fakeStore({ domain: "northwind.example" });
    const { d, calls } = deps();
    const r = await executeRun("run-1", f.store, d);
    expect(r.kind).toBe("finished");
    expect(f.finished).toHaveLength(1);
    expect(f.finished[0].status).toBe("RESEARCHED");
    expect(f.finished[0].companyStatus).toBe("RESEARCHED");
    expect(f.finished[0].partial).toBe(false);
    expect(f.finished[0].pagesFetched).toBeGreaterThan(0);
    expect(f.finished[0].pagesFetched).toBeLessThanOrEqual(10);
    expect(f.finished[0].message.length).toBeLessThanOrEqual(300);
    expect(calls.every((c) => c.proxy === "basic")).toBe(true);
    expect(f.logs.some((l) => l.details?.message === "extraction is not enabled yet")).toBe(true);
    expect(f.logs.some((l) => l.details?.code === "NO_EVIDENCE")).toBe(false);
  });

  it("never writes page text, query strings or keys to the run log", async () => {
    const f = fakeStore({ domain: "northwind.example" });
    await executeRun("run-1", f.store, deps().d);
    const text = JSON.stringify(f.logs);
    expect(text).not.toMatch(/founded in 2009|Regional freight|\?|Bearer|apikey/i);
    for (const l of f.logs) if (l.url) expect(l.url).toMatch(/^https:\/\/[a-z0-9.-]+\/[^?#]*$/i);
    expect(f.logs.find((l) => l.event === "robots")?.robots_decision).toBe("allowed");
  });

  it("respects max_pages", async () => {
    const f = fakeStore({ domain: "northwind.example", maxPages: 2 });
    const { d, calls } = deps();
    await executeRun("run-1", f.store, d);
    expect(calls.length).toBeLessThanOrEqual(2);
  });
});

describe("executeRun: claim and gates", () => {
  it("does nothing when the run cannot be claimed", async () => {
    const f = fakeStore({ domain: "northwind.example", status: "CANCELLED" });
    const { d, calls } = deps();
    const r = await executeRun("run-1", f.store, d);
    expect(r).toEqual({ kind: "not_claimed" });
    expect(calls).toHaveLength(0);
    expect(f.finished).toHaveLength(0);
  });

  it.each(["SUPPRESSED", "BLOCKED_EXISTING_CLIENT", "DUPLICATE", "ON_HOLD"] as const)("%s found at the re-check: 0 requests, run CANCELLED, company keeps %s", async (b) => {
    const f = fakeStore({ domain: "northwind.example", blockedLater: b });
    const robots = createMockRobotsFetch();
    const { d, calls } = deps(ALL_SITES, { fetchRobots: robots });
    await executeRun("run-1", f.store, d);
    expect(calls).toHaveLength(0);
    expect(robots.calls).toHaveLength(0);
    expect(f.finished[0]).toMatchObject({ status: "CANCELLED", companyStatus: b, pagesFetched: 0, partial: false });
    expect(f.finished[0].message).toMatch(/not run/);
  });

  it("a block carried by the claim also stops the run", async () => {
    const f = fakeStore({ domain: "northwind.example", blocked: "ON_HOLD" });
    const { d, calls } = deps();
    await executeRun("run-1", f.store, d);
    expect(calls).toHaveLength(0);
    expect(f.finished[0].companyStatus).toBe("ON_HOLD");
  });
});

describe("AC11: protection stops the run, no retry", () => {
  it.each([
    ["blocked.example", 403],
    ["limited.example", 429],
    ["captcha.example", 200],
    ["members.example", 200],
  ])("%s -> RESTRICTED once", async (domain) => {
    const f = fakeStore({ domain });
    const { d, calls } = deps();
    const r = await executeRun("run-1", f.store, d);
    expect(r.kind).toBe("finished");
    expect(f.finished[0]).toMatchObject({ status: "RESTRICTED", companyStatus: "RESTRICTED", message: RUN_MESSAGES.restrictedBlocked });
    expect(calls).toHaveLength(1);
    expect(f.requeues).toHaveLength(0);
  });
});

describe("AC12: robots.txt disallows", () => {
  it("0 pages, RESTRICTED, robots decision logged", async () => {
    const f = fakeStore({ domain: "norobots.example" });
    const { d, calls } = deps();
    await executeRun("run-1", f.store, d);
    expect(calls).toHaveLength(0);
    expect(f.finished[0]).toMatchObject({ status: "RESTRICTED", pagesFetched: 0, message: RUN_MESSAGES.restrictedRobots });
    expect(f.logs.some((l) => l.event === "robots" && l.robots_decision === "disallowed")).toBe(true);
  });
});

describe("AC13: redirect to another site", () => {
  it("stops at the redirect and never fetches parking.example", async () => {
    const f = fakeStore({ domain: "moved.example" });
    const { d, calls } = deps();
    await executeRun("run-1", f.store, d);
    expect(f.finished[0]).toMatchObject({ status: "RESTRICTED", message: RUN_MESSAGES.restrictedRedirect });
    expect(calls).toHaveLength(1);
    expect(calls.some((c) => c.url.includes("parking.example"))).toBe(false);
  });
});

describe("AC14: unreachable site", () => {
  it("is UNREACHABLE at once by default (no loop in the caller)", async () => {
    const f = fakeStore({ domain: "down.example" });
    const { d } = deps();
    const r = await executeRun("run-1", f.store, d);
    expect(r).toMatchObject({ kind: "finished", status: "UNREACHABLE" });
    expect(f.finished[0]).toMatchObject({ companyStatus: "UNREACHABLE", message: RUN_MESSAGES.unreachable, partial: false });
  });

  it("with retryUnreachable it is requeued while attempts are left", async () => {
    const f = fakeStore({ domain: "down.example", attempt: 1 });
    const r = await executeRun("run-1", f.store, deps(ALL_SITES, { retryUnreachable: true }).d);
    expect(r).toEqual({ kind: "requeued" });
    expect(f.finished).toHaveLength(0);
    expect(f.status).toBe("QUEUED");
  });

  it("with retryUnreachable the last attempt ends UNREACHABLE with a plain message", async () => {
    const f = fakeStore({ domain: "down.example", attempt: MAX_RUN_ATTEMPTS });
    const r = await executeRun("run-1", f.store, deps(ALL_SITES, { retryUnreachable: true }).d);
    expect(r).toMatchObject({ kind: "finished", status: "UNREACHABLE" });
    expect(f.finished[0].message).toBe(RUN_MESSAGES.unreachableFinal);
  });
});

describe("AC33: cancel keeps what was read", () => {
  it("cancel before the first fetch: CANCELLED, 0 pages, not partial", async () => {
    const f = fakeStore({ domain: "northwind.example", cancelFromCall: 1 });
    const { d, calls } = deps();
    await executeRun("run-1", f.store, d);
    expect(calls).toHaveLength(0);
    expect(f.finished[0]).toMatchObject({ status: "CANCELLED", companyStatus: "CANCELLED", partial: false, pagesFetched: 0 });
  });

  it("cancel mid-run: stops before the next fetch, pages kept, partial true", async () => {
    // Each page costs about 3 checks (pipeline, polite twice, executor wrapper); cancel once the first pages are read.
    let reads = 0;
    const f = fakeStore({ domain: "northwind.example" });
    const base = f.store.isCancelRequested.bind(f.store);
    f.store.isCancelRequested = async (id) => {
      await base(id);
      return reads >= 2;
    };
    const page = createMockPageFetcher();
    const counting = async (url: string) => {
      const p = await page.fetchPage(url);
      if (p.markdown.trim() !== "") reads += 1;
      return p;
    };
    await executeRun("run-1", f.store, { fetchPage: counting, fetchRobots: createMockRobotsFetch(), clock: instantClock() });
    expect(f.finished[0]).toMatchObject({ status: "CANCELLED", companyStatus: "CANCELLED", partial: true });
    expect(f.finished[0].pagesFetched).toBeGreaterThanOrEqual(2);
    expect(f.finished[0].pagesFetched).toBeLessThan(10);
    expect(page.calls.length).toBe(f.finished[0].pagesFetched);
    expect(f.finished[0].message).toMatch(/kept/);
  });

  it("checks cancellation before every Firecrawl call", async () => {
    const f = fakeStore({ domain: "northwind.example" });
    const { d, calls } = deps();
    await executeRun("run-1", f.store, d);
    expect(f.cancelCalls).toBeGreaterThanOrEqual(calls.length);
  });
});

describe("NFR-REL-2 and NFR-REL-3: temporary problems", () => {
  it("an unexpected error requeues the run (nothing lost)", async () => {
    const f = fakeStore({ domain: "northwind.example", attempt: 1 });
    const boom: ExecuteRunDeps = { ...deps().d, fetchRobots: (async () => { throw new Error("secret-ish detail"); }) as never };
    // robots never throws, so break the clock instead
    const bad: ExecuteRunDeps = { ...boom, fetchRobots: createMockRobotsFetch(), clock: { now: () => { throw new Error("clock broke secret-ish"); }, sleep: async () => {} } };
    const r = await executeRun("run-1", f.store, bad);
    expect(r).toEqual({ kind: "requeued" });
    expect(f.requeues).toEqual([RUN_MESSAGES.temporary]);
    expect(JSON.stringify(f.logs)).not.toMatch(/secret-ish/);
  });

  it("after 3 attempts the run is FAILED with a plain message", async () => {
    const f = fakeStore({ domain: "northwind.example", attempt: MAX_RUN_ATTEMPTS });
    const bad: ExecuteRunDeps = { ...deps().d, clock: { now: () => { throw new Error("x"); }, sleep: async () => {} } };
    const r = await executeRun("run-1", f.store, bad);
    expect(r).toEqual({ kind: "failed_final" });
    expect(f.requeues).toEqual([RUN_MESSAGES.failedFinal]);
    expect(f.status).toBe("FAILED");
  });

  it("a Firecrawl provider outage (every call 5xx) never loses the run", async () => {
    const down: FetchLike = async () => new Response("{}", { status: 503 });
    const { createFirecrawlFetcher } = await import("./fetch/firecrawl");
    const fetchPage = createFirecrawlFetcher({ apiKey: "k", fetch: down, sleep: async () => {} });
    const f = fakeStore({ domain: "northwind.example", attempt: 1 });
    const r = await executeRun("run-1", f.store, { fetchPage, fetchRobots: createMockRobotsFetch(), clock: instantClock(), retryUnreachable: true });
    expect(r).toEqual({ kind: "requeued" });
    expect(f.status).toBe("QUEUED");
  });

  it("a failing log write never changes the outcome", async () => {
    const f = fakeStore({ domain: "northwind.example" });
    f.store.appendLog = async () => {
      throw new Error("log table down");
    };
    const r = await executeRun("run-1", f.store, deps().d);
    expect(r).toMatchObject({ kind: "finished", status: "RESEARCHED" });
  });

  it("invalid company details end FAILED without retry", async () => {
    const f = fakeStore({ domain: "northwind.example" });
    const orig = f.store.claimRun.bind(f.store);
    f.store.claimRun = async (id) => {
      const c = await orig(id);
      return c ? { ...c, icp: { ...c.icp, criteria: [] } } : c;
    };
    const r = await executeRun("run-1", f.store, deps().d);
    expect(r).toMatchObject({ kind: "finished", status: "FAILED" });
    expect(f.finished[0].message).toBe(RUN_MESSAGES.invalidInput);
  });
});

describe("partial site problems", () => {
  it("a later page blocked after the home page was read: not RESTRICTED (the pages read count), reading stopped", async () => {
    const f = fakeStore({ domain: "halfblocked.example" });
    await executeRun("run-1", f.store, deps().d);
    expect(f.finished[0].status).not.toBe("RESTRICTED");
  });

  it("a site with no readable pages ends NO_EVIDENCE with a plain message", async () => {
    const empty: FixtureSite = { domain: "empty.example", pages: {} };
    const f = fakeStore({ domain: "empty.example" });
    await executeRun("run-1", f.store, deps([...ALL_SITES, empty]).d);
    expect(f.finished[0]).toMatchObject({ status: "NO_EVIDENCE", message: RUN_MESSAGES.nothingReadable });
  });
});

describe("run log fidelity (FR-LOG-2, PRD event names)", () => {
  it("AC11: one 403 request logged with status, robots decision before it, SITE_INACCESSIBLE", async () => {
    const f = fakeStore({ domain: "blocked.example" });
    await executeRun("run-1", f.store, deps().d);
    const pages = f.logs.filter((l) => l.url && l.http_status !== undefined && !/robots\.txt/.test(l.url));
    expect(pages.filter((l) => l.http_status === 403)).toHaveLength(1);
    expect(pages[0].url).toBe("https://blocked.example/");
    expect(pages[0].details).toMatchObject({ retries: 0, event_code: "SITE_INACCESSIBLE" });
    expect(typeof pages[0].details?.ms).toBe("number");
    const robotsAt = f.logs.findIndex((l) => l.robots_decision);
    expect(robotsAt).toBeGreaterThanOrEqual(0);
    expect(robotsAt).toBeLessThan(f.logs.indexOf(pages[0]));
    expect(f.logs.find((l) => l.event === "robots")?.http_status).toBe(404);
  });

  it("AC11: a 429 is logged once", async () => {
    const f = fakeStore({ domain: "limited.example" });
    await executeRun("run-1", f.store, deps().d);
    expect(f.logs.filter((l) => l.http_status === 429 && !/robots/.test(l.url ?? ""))).toHaveLength(1);
  });

  it("AC12: ROBOTS_DISALLOWED is in the log", async () => {
    const f = fakeStore({ domain: "norobots.example" });
    await executeRun("run-1", f.store, deps().d);
    expect(JSON.stringify(f.logs)).toContain("ROBOTS_DISALLOWED");
  });

  it("AC13: pages_fetched is 0, DOMAIN_REDIRECT_BLOCKED logged, parking.example only named in details", async () => {
    const f = fakeStore({ domain: "moved.example" });
    await executeRun("run-1", f.store, deps().d);
    expect(f.finished[0]).toMatchObject({ status: "RESTRICTED", pagesFetched: 0 });
    expect(JSON.stringify(f.logs)).toContain("DOMAIN_REDIRECT_BLOCKED");
    for (const l of f.logs) if (l.url) expect(new URL(l.url).hostname).not.toBe("parking.example");
    expect(f.logs.some((l) => l.details?.redirect_host === "parking.example")).toBe(true);
  });

  it("AC14: a host that does not resolve ends UNREACHABLE with DOMAIN_UNRESOLVED and 0 pages; retried up to 3 attempts", async () => {
    const f = fakeStore({ domain: "ghostworks.invalid" });
    const calls = deps().calls;
    const r = await executeRun("run-1", f.store, deps(ALL_SITES, { retryUnreachable: true }).d);
    expect(r).toEqual({ kind: "requeued" });
    expect(JSON.stringify(f.logs)).toContain("DOMAIN_UNRESOLVED");
    expect(calls).toHaveLength(0);
    const last = fakeStore({ domain: "ghostworks.invalid", attempt: MAX_RUN_ATTEMPTS });
    await executeRun("run-1", last.store, deps(ALL_SITES, { retryUnreachable: true }).d);
    expect(last.finished[0]).toMatchObject({ status: "UNREACHABLE", companyStatus: "UNREACHABLE", pagesFetched: 0 });
  });
});
