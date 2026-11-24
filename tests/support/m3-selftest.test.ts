/**
 * Offline self-test for the M3 test helpers (WS-QA). No network, no credentials. Always runs.
 * Test IDs: QA-SELF-07 (run log helpers), QA-SELF-08 (polling), QA-SELF-09 (fixture domains match the mock sites).
 */
import { describe, expect, it } from "vitest";
import { RunDetail, type RunLogEntryView } from "../../lib/contracts/run";
import { ALL_SITES } from "../../lib/research/__fixtures__/sites";
import { PAGE_TEXT_SAMPLES, M3_DOMAINS, fetchEntries, getRun, hostsInLog, isTerminal, logForHost, logMentions, pageTextInLog, pollUntilEnded } from "./m3";
import type { TestClient } from "./supabase";

const AT = "2026-11-24T12:00:00.000Z";
const entry = (id: number, over: Partial<RunLogEntryView> = {}): RunLogEntryView => ({ id, at: AT, event: "fetch", url: null, http_status: null, robots_decision: null, details: {}, ...over });
const run = (status: string, pages = 0, log: RunLogEntryView[] = []) => ({
  id: "r1", company_id: "c1", status, message: "m", pages_fetched: pages, attempts: 1, cancel_requested: false, partial: false,
  started_at: AT, ended_at: null, created_at: AT, log,
});

/** A client whose GET /api/runs/[id] answers the given statuses in order (the last one repeats). */
function fakeClient(statuses: string[]): { c: TestClient; calls: () => number } {
  let n = 0;
  const c = {
    app: async () => {
      const status = statuses[Math.min(n, statuses.length - 1)];
      n++;
      const body = run(status);
      return { status: 200, text: JSON.stringify(body), json: body, headers: new Headers() };
    },
  } as unknown as TestClient;
  return { c, calls: () => n };
}

describe("QA-SELF-07 run log helpers", () => {
  const log = [
    entry(1, { event: "robots", url: "https://northwind.example/robots.txt", http_status: 200, robots_decision: "allowed" }),
    entry(2, { event: "fetch", url: "https://northwind.example/", http_status: 200 }),
    entry(3, { event: "fetch", url: "https://blocked.example/about", http_status: 403, details: { code: "SITE_INACCESSIBLE" } }),
    entry(4, { event: "note", url: null }),
  ];

  it("fetchEntries keeps page fetches and drops robots.txt and URL-less lines", () => {
    expect(fetchEntries(log).map((e) => e.id)).toEqual([2, 3]);
  });
  it("logForHost and hostsInLog read the URL host only", () => {
    expect(logForHost(log, "blocked.example").map((e) => e.id)).toEqual([3]);
    expect(hostsInLog(log).sort()).toEqual(["blocked.example", "northwind.example"]);
  });
  it("logMentions finds an event code in details, case-insensitively", () => {
    expect(logMentions(log, "SITE_INACCESSIBLE")).toBe(true);
    expect(logMentions(log, "ROBOTS_DISALLOWED")).toBe(false);
  });
  it("pageTextInLog flags page text and passes a clean log", () => {
    expect(pageTextInLog(log)).toEqual([]);
    const dirty = [...log, entry(5, { details: { snippet: `${PAGE_TEXT_SAMPLES[0]} and more` } })];
    expect(pageTextInLog(dirty)).toEqual([PAGE_TEXT_SAMPLES[0]]);
  });
});

describe("QA-SELF-08 polling", () => {
  it("isTerminal separates active from finished statuses and rejects unknown ones", () => {
    expect(isTerminal("QUEUED")).toBe(false);
    expect(isTerminal("RESEARCHING")).toBe(false);
    for (const s of ["RESEARCHED", "RESTRICTED", "UNREACHABLE", "CANCELLED", "FAILED"]) expect(isTerminal(s)).toBe(true);
    expect(() => isTerminal("DONE")).toThrow();
  });
  it("pollUntilEnded polls until a terminal status and returns the parsed run", async () => {
    const { c, calls } = fakeClient(["QUEUED", "RESEARCHING", "RESEARCHED"]);
    const r = await pollUntilEnded(c, "r1", { intervalMs: 1, timeoutMs: 5000 });
    expect(r.status).toBe("RESEARCHED");
    expect(calls()).toBe(3);
    expect(() => RunDetail.parse(r)).not.toThrow();
  });
  it("pollUntilEnded fails with the last status when the run never ends", async () => {
    const { c } = fakeClient(["RESEARCHING"]);
    await expect(pollUntilEnded(c, "r1", { intervalMs: 5, timeoutMs: 40 })).rejects.toThrow(/did not end in time.*RESEARCHING/);
  });
  it("getRun rejects a body that is not a RunDetail", async () => {
    const c = { app: async () => ({ status: 200, text: "{}", json: { id: "x" }, headers: new Headers() }) } as unknown as TestClient;
    await expect(getRun(c, "x")).rejects.toThrow();
  });
});

describe("QA-SELF-09 fixture domains", () => {
  it("every readable fixture domain is a site in the mock reader, the unresolvable one is not", () => {
    const known = new Set(ALL_SITES.map((s) => s.domain));
    for (const [name, domain] of Object.entries(M3_DOMAINS)) {
      if (name === "unresolvable") expect(known.has(domain), "unresolvable must not be a fixture site").toBe(false);
      else expect(known.has(domain), `${name} -> ${domain} must be in ALL_SITES`).toBe(true);
    }
  });
  it("the AC13 fixture redirects to parking.example and AC12 disallows everything", () => {
    const parked = ALL_SITES.find((s) => s.domain === M3_DOMAINS.parked)!;
    expect(parked.pages["/"].finalUrl).toContain("parking.example");
    const robots = ALL_SITES.find((s) => s.domain === M3_DOMAINS.robotsDisallow)!;
    expect(robots.robots).toMatch(/Disallow: \/\s*$/m);
  });
  it("page text samples really come from the fixture pages (so the no-page-text check can fail)", () => {
    const all = ALL_SITES.flatMap((s) => Object.values(s.pages).map((p) => p.markdown.toLowerCase())).join("\n");
    for (const s of PAGE_TEXT_SAMPLES) expect(all, s).toContain(s.toLowerCase());
  });
});
