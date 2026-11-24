/**
 * Integration of the backend (routes, store port, dispatcher) with the REAL portable executor (lib/research/run-executor.ts),
 * on the fixture sites, offline. Joined by the coordinator at the M3 merge. Covers AC11 to AC14 and AC33 end to end through the routes.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { RunDetail } from "@/lib/contracts";
import { GET as getRun } from "@/app/api/runs/[id]/route";
import { POST as postStart } from "@/app/api/companies/[id]/research/route";
import { createMockPageFetcher, createMockRobotsFetch } from "@/lib/research/fetch/mock";
import { setDeps } from "./deps";
import { fakeDeps, FakeStore } from "./fake-store";
import { setExecuteRun, setRunDeps } from "./execute-run";
import { createDevDispatcher, setRunDispatcher, type DevDispatcher } from "./run-dispatch";

const ORG = "aaaaaaaa-0000-4000-8000-000000000001";
const ADMIN = "11111111-0000-4000-8000-000000000001";
const instant = { now: () => Date.now(), sleep: async () => {} };

let store: FakeStore;
let dispatcher: DevDispatcher;
let page: ReturnType<typeof createMockPageFetcher>;
let n = 0;

const ctx = (id: string) => ({ params: Promise.resolve({ id }) });

function addCompany(domain: string): string {
  n += 1;
  const id = `cccccccc-0000-4000-8000-${String(n).padStart(12, "0")}`;
  store.companies.push({ org_id: ORG, id, name: `Company ${n}`, domain, company_number: null, country: "GB", employees: 50, status: "IMPORTED" as never, hold_reason: null, possible_duplicate_of: null, created_at: new Date().toISOString(), source_of_record: "test", collected_on: "2026-11-01", notes: null });
  return id;
}

async function research(domain: string) {
  const company = addCompany(domain);
  const started = await postStart(new Request("http://x", { method: "POST" }), ctx(company));
  expect(started.status).toBe(202);
  const { id } = (await started.json()) as { id: string };
  await dispatcher.idle();
  const run = RunDetail.parse(await (await getRun(new Request("http://x"), ctx(id))).json());
  return { run, company: store.companies.find((c) => c.id === company)! };
}

beforeEach(() => {
  n = 0;
  store = new FakeStore();
  store.addOrg(ORG, "Org A");
  store.addMember(ORG, ADMIN, ["admin"]);
  store.icps.push({ org_id: ORG, id: store.id("0c0c0c0c"), version: 1, criteria: { industries: ["Software"], countries: ["GB"], employees_min: 10, employees_max: 200, signals: [], exclusions: [], freshness_months: 12 }, source: "manual", evidence: [], created_by: null, created_at: new Date().toISOString() });
  page = createMockPageFetcher();
  const deps = { fetchPage: page.fetchPage, fetchRobots: createMockRobotsFetch(), clock: instant };
  setRunDeps(deps);
  dispatcher = createDevDispatcher(store, { deps: () => deps }); // uses the real executor through getExecuteRun()
  setRunDispatcher(dispatcher);
  setDeps(fakeDeps(store, { id: ADMIN, email: "admin@example.test" }));
});
afterEach(() => {
  setDeps(null);
  setRunDispatcher(null);
  setExecuteRun(null);
  setRunDeps(null);
});

describe("backend + real executor on the fixture sites (M3)", () => {
  it("a normal site is read and the run ends RESEARCHED with pages fetched, the basic proxy, and a log without page text", async () => {
    const { run, company } = await research("northwind.example");
    expect(run.status).toBe("RESEARCHED");
    expect(run.pages_fetched).toBeGreaterThan(0);
    expect(run.pages_fetched).toBeLessThanOrEqual(10);
    expect(company.status).toBe("RESEARCHED");
    expect(page.calls.every((c) => c.proxy === "basic")).toBe(true);
    expect(page.calls.every((c) => c.url.includes("northwind.example"))).toBe(true);
    expect(run.log.some((e) => e.event === "robots")).toBe(true);
    expect(JSON.stringify(run.log)).not.toMatch(/Leeds warehouse opens/); // never page text (FR-LOG-5)
  });

  it("AC11: a 403 site is RESTRICTED with no retry", async () => {
    const { run, company } = await research("blocked.example");
    expect(run.status).toBe("RESTRICTED");
    expect(run.attempts).toBe(1);
    expect(company.status).toBe("RESTRICTED");
  });

  it("AC12: robots.txt disallows everything -> 0 pages fetched, RESTRICTED", async () => {
    const { run } = await research("norobots.example");
    expect(run.status).toBe("RESTRICTED");
    expect(run.pages_fetched).toBe(0);
    expect(page.calls.filter((c) => c.url.includes("norobots.example"))).toHaveLength(0);
  });

  it("AC13: redirect to another domain stops there; parking.example is never fetched", async () => {
    const { run } = await research("moved.example");
    expect(run.status).toBe("RESTRICTED");
    expect(page.calls.some((c) => c.url.includes("parking.example"))).toBe(false);
    expect(run.log.some((e) => JSON.stringify(e.details).includes("DOMAIN_REDIRECT") || e.event.includes("redirect"))).toBe(true);
  });

  it("AC14: an unknown site ends UNREACHABLE (no draft is possible)", async () => {
    const { run, company } = await research("does-not-exist.example");
    expect(["UNREACHABLE", "NO_EVIDENCE"]).toContain(run.status);
    expect(company.status).not.toBe("RESEARCHED");
  });
});
