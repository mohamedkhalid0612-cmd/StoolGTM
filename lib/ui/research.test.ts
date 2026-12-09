import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { setupServer } from "msw/node";
import { http, HttpResponse } from "msw";
import { RunStatus, type RunSummary } from "@/lib/contracts/run";
import { CompanyStatus } from "@/lib/contracts/status";
import { api, ApiClientError, setApiBaseUrl } from "./api";
import { createHandlers } from "./mocks/handlers";
import { createMockDb } from "./mocks/state";
import { outcomeFor, seedM3 } from "./mocks/research";
import { canRetry, describeRun, eventText, hostAndPath, robotsText, startBlockReason, watchRun } from "./research";

const db = createMockDb({ signedIn: true });
const server = setupServer(...createHandlers(db));
const noSleep = () => Promise.resolve();

beforeAll(() => {
  setApiBaseUrl("http://localhost:3000");
  server.listen({ onUnhandledRequest: "error" });
});
afterEach(() => server.resetHandlers());
afterAll(() => server.close());
beforeEach(() => {
  Object.assign(db, createMockDb({ signedIn: true }));
  seedM3(db);
});

const byDomain = (part: string) => {
  const c = db.companies.find((x) => x.domain.includes(part));
  if (!c) throw new Error(`no sample company for ${part}`);
  return c;
};

function summary(over: Partial<RunSummary>): RunSummary {
  return { id: "run_x", company_id: "c", status: "QUEUED", message: "m", pages_fetched: 0, attempts: 0, cancel_requested: false, partial: false, started_at: null, ended_at: null, created_at: "2026-11-24T10:00:00.000Z", ...over };
}

describe("start rules shown on the button (startBlockReason)", () => {
  const ok = { companyStatus: "IMPORTED" as const, hasIcp: true, canStart: true, run: null };
  it("allows an imported company with an ICP", () => expect(startBlockReason(ok)).toBeNull());
  it("explains each gate in plain words", () => {
    for (const s of ["SUPPRESSED", "BLOCKED_EXISTING_CLIENT", "DUPLICATE", "ON_HOLD"] as const) {
      expect(startBlockReason({ ...ok, companyStatus: s }), s).toMatch(/not be researched|duplicate|on hold/i);
    }
  });
  it("explains a missing ICP, a reviewer role and an active run", () => {
    expect(startBlockReason({ ...ok, hasIcp: false })).toMatch(/Set up your ICP/);
    expect(startBlockReason({ ...ok, canStart: false })).toMatch(/admins and researchers/);
    expect(startBlockReason({ ...ok, run: { status: "RESEARCHING" } })).toMatch(/already running/);
    expect(startBlockReason({ ...ok, run: { status: "FAILED" } })).toBeNull();
  });
  it("puts the gate before the other reasons", () => {
    expect(startBlockReason({ ...ok, companyStatus: "SUPPRESSED", hasIcp: false })).toMatch(/do-not-contact/);
  });
});

describe("plain-English wording for every run status", () => {
  it("has a title and a body for every status, with no jargon codes", () => {
    for (const status of RunStatus.options) {
      const d = describeRun(summary({ status, pages_fetched: 3, attempts: 1 }), "acme.example");
      expect(d.title.length, status).toBeGreaterThan(3);
      expect(d.body.length, status).toBeGreaterThan(20);
      expect(`${d.title} ${d.body}`).not.toMatch(/[A-Z]{4,}_[A-Z]+|DOMAIN_REDIRECT|HTTP 4|exception|stack/);
    }
  });
  it("points a RESEARCHED run to the Evidence and score section", () => {
    const d = describeRun(summary({ status: "RESEARCHED", pages_fetched: 8 }), "acme.example");
    expect(d.body).toContain("8 pages");
    expect(d.body).toMatch(/Evidence and score section/);
    expect(d.body).not.toMatch(/missing|failed|error|no findings found/i);
    expect(d.tone).toBe("success");
  });
  it("explains RESTRICTED without suggesting a way around it", () => {
    const d = describeRun(summary({ status: "RESTRICTED" }), "acme.example");
    expect(d.body).toMatch(/robots\.txt/);
    expect(d.body).toMatch(/do not try to get around/);
  });
  it("keeps what was read when a run is cancelled part-way, and says nothing was read otherwise", () => {
    expect(describeRun(summary({ status: "CANCELLED", pages_fetched: 4, partial: true }), "a.example").body).toMatch(/4 pages already read were kept/);
    expect(describeRun(summary({ status: "CANCELLED" }), "a.example").body).toMatch(/No pages had been read/);
  });
  it("says it is stopping while a cancel is pending", () => {
    expect(describeRun(summary({ status: "RESEARCHING", cancel_requested: true, pages_fetched: 1 }), "a.example").title).toBe("Stopping");
  });
  it("tells a run that used all three attempts apart from one that can be retried", () => {
    expect(describeRun(summary({ status: "FAILED", attempts: 3 }), "a.example").body).toMatch(/3 times/);
    expect(describeRun(summary({ status: "FAILED", attempts: 1 }), "a.example").body).toMatch(/try again/);
    expect(canRetry({ status: "FAILED", attempts: 2 })).toBe(true);
    expect(canRetry({ status: "FAILED", attempts: 3 })).toBe(false);
    expect(canRetry({ status: "CANCELLED", attempts: 1 })).toBe(false);
  });
});

describe("run log lines show host and path only", () => {
  it("drops the query string, fragment and credentials", () => {
    expect(hostAndPath("https://acme.example/about?token=secret#team")).toEqual({ host: "acme.example", path: "/about" });
    expect(hostAndPath("https://user:pw@acme.example/")).toEqual({ host: "acme.example", path: "/" });
    expect(hostAndPath(null)).toBeNull();
  });
  it("words the robots decision and the event", () => {
    expect(robotsText("allowed")).toBe("Allowed");
    expect(robotsText("disallowed")).toBe("Not allowed");
    expect(robotsText("unavailable")).toBe("No robots.txt");
    expect(robotsText(null)).toBe("Not checked");
    expect(eventText("page_read")).toBe("Page read");
    // Company choice Y1: the five steps of the board have plain words; the server logs the step names.
    expect(["start", "robots", "fetch", "findings", "finish"].map(eventText)).toEqual(["Run started", "robots.txt read", "Page read", "Facts saved", "Run ended"]);
    expect(eventText("page_choice")).toBe("Page choice");
    expect(eventText("robots.txt read")).toBe("robots.txt read");
  });
});

describe("M3 api client against the contract (mock handlers for every route)", () => {
  it("starts research (202), returns the same run when asked again (200, never a second run), and reads it by id and by company", async () => {
    const c = byDomain("summitfab");
    const first = await api.startResearch(c.id);
    expect(first.status).toBe("QUEUED");
    const again = await api.startResearch(c.id);
    expect(again.id).toBe(first.id);
    expect(db.runs).toHaveLength(1);
    expect((await api.getRun(first.id)).id).toBe(first.id);
    const latest = await api.getLatestRun(c.id);
    expect(latest.run?.id).toBe(first.id);
    expect((await api.getLatestRun(byDomain("flaky").id)).run).toBeNull();
  });

  it("a run advances QUEUED -> RESEARCHING -> RESEARCHED over several polls, with a page counter, a log and the facts-saved line", async () => {
    const c = byDomain("summitfab");
    const run = await api.startResearch(c.id);
    const seen: string[] = [];
    const final = await watchRun(run.id, (r) => seen.push(`${r.status}:${r.pages_fetched}`), { sleep: noSleep });
    expect(seen[0]).toBe("RESEARCHING:0");
    expect(seen.some((s) => /RESEARCHING:[1-9]/.test(s))).toBe(true);
    expect(final?.status).toBe("RESEARCHED");
    expect(final?.pages_fetched).toBe(8);
    expect(final?.log.some((l) => l.event === "Facts saved")).toBe(true);
    expect(final?.log.every((l) => l.url === null || l.url.startsWith(`https://${c.domain}`))).toBe(true);
    expect(db.companies.find((x) => x.id === c.id)?.status).toBe("RESEARCHED");
  });

  it("covers the blocked, robots, unreachable and failed-then-retried cases (AC11, AC12, AC14)", async () => {
    expect(outcomeFor("blocked-fortress.example")).toBe("blocked");
    const blocked = await api.startResearch(byDomain("blocked").id);
    const b = await watchRun(blocked.id, () => {}, { sleep: noSleep });
    expect(b?.status).toBe("RESTRICTED");
    expect(b?.pages_fetched).toBe(0);
    expect(b?.log.some((l) => l.http_status === 403)).toBe(true);

    const robots = await watchRun((await api.startResearch(byDomain("robots").id)).id, () => {}, { sleep: noSleep });
    expect(robots?.status).toBe("RESTRICTED");
    expect(robots?.log.some((l) => l.robots_decision === "disallowed")).toBe(true);

    const off = await watchRun((await api.startResearch(byDomain("offline").id)).id, () => {}, { sleep: noSleep });
    expect(off?.status).toBe("UNREACHABLE");

    const flaky = await api.startResearch(byDomain("flaky").id);
    const failed = await watchRun(flaky.id, () => {}, { sleep: noSleep });
    expect(failed?.status).toBe("FAILED");
    expect(failed?.attempts).toBe(1);
    const retried = await api.retryRun(flaky.id);
    expect(retried.status).toBe("QUEUED");
    expect((await watchRun(flaky.id, () => {}, { sleep: noSleep }))?.status).toBe("RESEARCHED");
    // Retry is only for a failed run.
    const err = await api.retryRun(flaky.id).catch((e) => e);
    expect(err).toBeInstanceOf(ApiClientError);
    expect(err.status).toBe(409);
  });

  it("AC33: cancelling a running run stops it, keeps the pages already read and marks it partial", async () => {
    const run = await api.startResearch(byDomain("summitfab").id);
    await api.getRun(run.id); // -> RESEARCHING
    await api.getRun(run.id); // robots.txt
    const mid = await api.getRun(run.id); // 3 pages
    expect(mid.pages_fetched).toBe(3);
    const cancelling = await api.cancelRun(run.id);
    expect(cancelling.cancel_requested).toBe(true);
    expect(cancelling.status).toBe("RESEARCHING");
    const done = await api.getRun(run.id);
    expect(done.status).toBe("CANCELLED");
    expect(done.partial).toBe(true);
    expect(done.pages_fetched).toBe(3);
    expect((await api.cancelRun(run.id).catch((e) => e)).status).toBe(409);
  });

  it("cancelling a queued run ends it at once with nothing read", async () => {
    const run = await api.startResearch(byDomain("summitfab").id);
    const out = await api.cancelRun(run.id);
    expect(out.status).toBe("CANCELLED");
    expect(out.pages_fetched).toBe(0);
    expect(out.partial).toBe(false);
  });

  it("409 with a plain message when there is no ICP, and for every gated company (AC02, AC09, AC19)", async () => {
    const c = byDomain("summitfab");
    db.icpVersions = [];
    const noIcp = await api.startResearch(c.id).catch((e) => e);
    expect(noIcp.status).toBe(409);
    expect(noIcp.message).toMatch(/ICP/);
    seedM3(db);
    db.icpVersions = [{ ...createMockDb().icpVersions[0] }].filter(Boolean) as never;
    seedM3(db);
    for (const s of ["SUPPRESSED", "BLOCKED_EXISTING_CLIENT", "DUPLICATE", "ON_HOLD"] as const) {
      const company = db.companies.find((x) => x.status === s);
      if (!company) continue;
      const e = await api.startResearch(company.id).catch((x) => x);
      expect(e.status, s).toBe(409);
    }
    expect(db.runs).toHaveLength(0);
  });

  it("404 for an unknown company or run, 403 for a reviewer who tries to start, 401 when signed out", async () => {
    expect((await api.startResearch("nope").catch((e) => e)).status).toBe(404);
    expect((await api.getRun("nope").catch((e) => e)).status).toBe(404);
    expect((await api.getLatestRun("nope").catch((e) => e)).status).toBe(404);
    db.roles = ["reviewer"];
    expect((await api.startResearch(byDomain("summitfab").id).catch((e) => e)).status).toBe(403);
    expect((await api.getLatestRun(byDomain("summitfab").id)).run).toBeNull(); // reviewers can read
    db.signedIn = false;
    expect((await api.getRun("x").catch((e) => e)).status).toBe(401);
  });

  it("rejects a response that does not match the contract", async () => {
    server.use(http.get("*/api/runs/:id", () => HttpResponse.json({ id: "r", status: "DONE" })));
    const err = await api.getRun("r").catch((e) => e);
    expect(err).toBeInstanceOf(ApiClientError);
    expect(err.code).toBe("INVALID_RESPONSE");
  });
});

describe("watchRun polling", () => {
  it("keeps trying through temporary trouble and reports it", async () => {
    const run = await api.startResearch(byDomain("offline").id);
    let calls = 0;
    server.use(
      http.get("*/api/runs/:id", () => {
        calls += 1;
        return calls <= 2 ? HttpResponse.json({ error: { code: "INTERNAL", message: "x" } }, { status: 500 }) : undefined;
      }),
    );
    const trouble: number[] = [];
    const final = await watchRun(run.id, () => {}, { sleep: noSleep, onTrouble: (n) => trouble.push(n) });
    expect(final?.status).toBe("UNREACHABLE");
    expect(trouble.slice(0, 2)).toEqual([1, 2]);
    expect(trouble.at(-1)).toBe(0);
  });

  it("gives up after the allowed number of failures in a row, and stops at once on a 404", async () => {
    server.use(http.get("*/api/runs/:id", () => HttpResponse.json({ error: { code: "INTERNAL", message: "x" } }, { status: 500 })));
    await expect(watchRun("r", () => {}, { sleep: noSleep, maxFailures: 3 })).rejects.toBeInstanceOf(ApiClientError);
    server.resetHandlers();
    await expect(watchRun("missing", () => {}, { sleep: noSleep })).rejects.toMatchObject({ status: 404 });
  });

  it("returns null when it is stopped through the signal", async () => {
    const ctrl = new AbortController();
    const run = await api.startResearch(byDomain("summitfab").id);
    const out = await watchRun(run.id, () => {}, { sleep: async () => ctrl.abort(), signal: ctrl.signal });
    expect(out).toBeNull();
  });
});

describe("contract coverage", () => {
  it("the mock company statuses used by the screens are all contract statuses", () => {
    for (const c of db.companies) expect(CompanyStatus.options).toContain(c.status);
  });
});
