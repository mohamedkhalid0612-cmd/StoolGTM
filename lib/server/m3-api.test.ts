import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { LatestRun, RunDetail, RunSummary, ApiError as ApiErrorBody } from "@/lib/contracts";
import { GET as getLatest, POST as postStart } from "@/app/api/companies/[id]/research/route";
import { POST as postHold } from "@/app/api/companies/[id]/hold/route";
import { GET as getRun } from "@/app/api/runs/[id]/route";
import { POST as postCancel } from "@/app/api/runs/[id]/cancel/route";
import { POST as postRetry } from "@/app/api/runs/[id]/retry/route";
import { setDeps } from "./deps";
import { fakeDeps, FakeStore } from "./fake-store";
import { setExecuteRun, setRunDeps, type ExecuteRun } from "./execute-run";
import { cancelQueuedRunsForCompanies } from "./m2-hooks";
import { createDevDispatcher, createQueueDispatcher, setRunDispatcher, type DevDispatcher, type RunDispatcher } from "./run-dispatch";
import { createRunStorePort, RunNotFoundError } from "./run-store";
import { usagePeriod } from "@/lib/domain/run";

const ORG_A = "aaaaaaaa-0000-4000-8000-000000000001";
const ORG_B = "bbbbbbbb-0000-4000-8000-000000000002";
const ADMIN_A = "11111111-0000-4000-8000-000000000001";
const RES_A = "11111111-0000-4000-8000-000000000002";
const REV_A = "11111111-0000-4000-8000-000000000003";
const ADMIN_B = "22222222-0000-4000-8000-000000000001";
const icp = { industries: ["Software"], countries: ["GB"], employees_min: 10, employees_max: 200, signals: [], exclusions: [], freshness_months: 12 } as const;

let store: FakeStore;
let dispatched: { orgId: string; runId: string }[];
let nextId = 0;

function as(id: string | null) {
  setDeps(fakeDeps(store, id ? { id, email: `${id}@example.test` } : null));
}
const post = () => new Request("http://x", { method: "POST" });
const get = () => new Request("http://x");
const idCtx = (id: string) => ({ params: Promise.resolve({ id }) });

function addCompany(orgId: string, status = "IMPORTED", domain?: string) {
  nextId += 1;
  const id = `cccccccc-0000-4000-8000-${String(nextId).padStart(12, "0")}`;
  store.companies.push({ org_id: orgId, id, name: `Company ${nextId}`, domain: domain ?? `company${nextId}.example`, company_number: null, country: "GB", employees: 50, status: status as never, hold_reason: null, possible_duplicate_of: null, created_at: new Date().toISOString(), source_of_record: "test", collected_on: "2026-11-01", notes: null });
  return id;
}
function addIcp(orgId: string) {
  store.icps.push({ org_id: orgId, id: store.id("0c0c0c0c"), version: 1, criteria: { ...icp, industries: [...icp.industries], countries: [...icp.countries], signals: [], exclusions: [] }, source: "manual", evidence: [], created_by: null, created_at: new Date().toISOString() });
}
const actions = (a: string) => store.audits.filter((x) => x.action === a);

beforeEach(() => {
  store = new FakeStore();
  nextId = 0;
  dispatched = [];
  store.addOrg(ORG_A, "Org A");
  store.addOrg(ORG_B, "Org B");
  store.addMember(ORG_A, ADMIN_A, ["admin"]);
  store.addMember(ORG_A, RES_A, ["researcher"]);
  store.addMember(ORG_A, REV_A, ["reviewer"]);
  store.addMember(ORG_B, ADMIN_B, ["admin"]);
  setRunDispatcher({ dispatch: async (j) => void dispatched.push(j) }); // never runs anything by itself
  as(ADMIN_A);
});
afterEach(() => {
  setDeps(null);
  setRunDispatcher(null);
  setExecuteRun(null);
  setRunDeps(null);
});

describe("POST /api/companies/[id]/research: start rules in order", () => {
  it("401 without a session, 403 for a reviewer", async () => {
    addIcp(ORG_A);
    const c = addCompany(ORG_A);
    as(null);
    expect((await postStart(post(), idCtx(c))).status).toBe(401);
    as(REV_A);
    expect((await postStart(post(), idCtx(c))).status).toBe(403);
    expect(store.runs).toHaveLength(0);
  });

  it("404 for another organization's company (audited), and for a bad id", async () => {
    addIcp(ORG_A);
    const other = addCompany(ORG_B);
    const res = await postStart(post(), idCtx(other));
    expect(res.status).toBe(404);
    expect(actions("CROSS_ORG_ACCESS_DENIED")).toHaveLength(1);
    expect((await postStart(post(), idCtx("nope"))).status).toBe(404);
  });

  it("company check comes before the ICP check: a foreign company is 404 even without an ICP", async () => {
    const other = addCompany(ORG_B);
    expect((await postStart(post(), idCtx(other))).status).toBe(404);
  });

  it("409 'Set up an ICP first' with audit RESEARCH_REFUSED_NO_ICP, and no run (AC02)", async () => {
    const c = addCompany(ORG_A);
    const res = await postStart(post(), idCtx(c));
    expect(res.status).toBe(409);
    const body = ApiErrorBody.parse(await res.json());
    expect(body.error.message).toBe("Set up an ICP first");
    expect(actions("RESEARCH_REFUSED_NO_ICP")).toHaveLength(1);
    expect(store.runs).toHaveLength(0);
    expect(dispatched).toHaveLength(0);
  });

  it("ICP is checked before the gates", async () => {
    const c = addCompany(ORG_A, "SUPPRESSED");
    const res = await postStart(post(), idCtx(c));
    expect(ApiErrorBody.parse(await res.json()).error.message).toBe("Set up an ICP first");
    expect(actions("RESEARCH_REFUSED_BLOCKED")).toHaveLength(0);
  });

  it.each(["SUPPRESSED", "BLOCKED_EXISTING_CLIENT", "DUPLICATE", "ON_HOLD"])("409 and no run for a %s company (AC09, AC19)", async (status) => {
    addIcp(ORG_A);
    const c = addCompany(ORG_A, status);
    const res = await postStart(post(), idCtx(c));
    expect(res.status).toBe(409);
    expect(actions("RESEARCH_REFUSED_BLOCKED")).toHaveLength(1);
    expect(actions("RESEARCH_REFUSED_BLOCKED")[0]!.details).toMatchObject({ blocked: status });
    expect(store.runs).toHaveLength(0);
    expect(dispatched).toHaveLength(0);
    expect(store.companies.find((x) => x.id === c)!.status).toBe(status); // untouched
  });

  it("202: inserts a QUEUED run, bumps the counter, queues the company, audits and dispatches", async () => {
    addIcp(ORG_A);
    const c = addCompany(ORG_A);
    as(RES_A);
    const res = await postStart(post(), idCtx(c));
    expect(res.status).toBe(202);
    const run = RunSummary.parse(await res.json());
    expect(run).toMatchObject({ company_id: c, status: "QUEUED", pages_fetched: 0, attempts: 0, cancel_requested: false, partial: false });
    expect(store.runs).toHaveLength(1);
    expect(await store.getUsage(ORG_A, usagePeriod(new Date()), "research_runs")).toBe(1);
    expect(store.companies.find((x) => x.id === c)!.status).toBe("QUEUED");
    expect(actions("RESEARCH_STARTED")).toHaveLength(1);
    expect(actions("RESEARCH_STARTED")[0]).toMatchObject({ orgId: ORG_A, actor: RES_A, targetId: run.id });
    expect(dispatched).toEqual([{ orgId: ORG_A, runId: run.id }]);
  });

  it("an active run is returned with 200, never a second one (AC08), and the counter is not bumped again", async () => {
    addIcp(ORG_A);
    const c = addCompany(ORG_A);
    const first = RunSummary.parse(await (await postStart(post(), idCtx(c))).json());
    const res = await postStart(post(), idCtx(c));
    expect(res.status).toBe(200);
    expect(RunSummary.parse(await res.json()).id).toBe(first.id);
    expect(store.runs).toHaveLength(1);
    expect(await store.getUsage(ORG_A, usagePeriod(new Date()), "research_runs")).toBe(1);
    expect(actions("RUN_ALREADY_ACTIVE")).toHaveLength(1);
    expect(dispatched).toHaveLength(1);
  });

  it("a second start after the run finished makes a new run", async () => {
    addIcp(ORG_A);
    const c = addCompany(ORG_A);
    const first = RunSummary.parse(await (await postStart(post(), idCtx(c))).json());
    store.runs[0]!.status = "RESEARCHED";
    const res = await postStart(post(), idCtx(c));
    expect(res.status).toBe(202);
    expect(RunSummary.parse(await res.json()).id).not.toBe(first.id);
    expect(store.runs).toHaveLength(2);
  });

  it("monthly cap reached: 409, company CAP_REACHED, audit CAP_REACHED, no run, no counter bump", async () => {
    addIcp(ORG_A);
    store.caps.set(ORG_A, { research_runs_per_month: 2 });
    const period = usagePeriod(new Date());
    store.usage.set(`${ORG_A}|${period}|research_runs`, 2);
    const c = addCompany(ORG_A);
    const res = await postStart(post(), idCtx(c));
    expect(res.status).toBe(409);
    expect(store.companies.find((x) => x.id === c)!.status).toBe("CAP_REACHED");
    expect(actions("CAP_REACHED")).toHaveLength(1);
    expect(store.runs).toHaveLength(0);
    expect(await store.getUsage(ORG_A, period, "research_runs")).toBe(2);
  });

  it("the cap counts per organization and per month: just under the cap still starts", async () => {
    addIcp(ORG_A);
    store.caps.set(ORG_A, { research_runs_per_month: 2 });
    store.usage.set(`${ORG_A}|${usagePeriod(new Date())}|research_runs`, 1);
    store.usage.set(`${ORG_B}|${usagePeriod(new Date())}|research_runs`, 999);
    const c = addCompany(ORG_A);
    expect((await postStart(post(), idCtx(c))).status).toBe(202);
  });

  it("a failed hand-over leaves no stuck run and gives the company its status back", async () => {
    addIcp(ORG_A);
    const c = addCompany(ORG_A);
    store.enqueueError = new Error("queue down");
    setRunDispatcher(createQueueDispatcher(store));
    const res = await postStart(post(), idCtx(c));
    expect(res.status).toBe(500);
    expect(store.runs[0]!.status).toBe("CANCELLED");
    expect(store.companies.find((x) => x.id === c)!.status).toBe("IMPORTED");
    expect(await postStart(post(), idCtx(c))).toBeDefined(); // not stuck: a new start is possible
  });

  it("production dispatcher enqueues through the store with the verified organization id", async () => {
    addIcp(ORG_A);
    const c = addCompany(ORG_A);
    setRunDispatcher(createQueueDispatcher(store));
    const run = RunSummary.parse(await (await postStart(post(), idCtx(c))).json());
    expect(store.enqueued).toEqual([{ orgId: ORG_A, runId: run.id }]);
  });
});

describe("GET latest run and run detail", () => {
  it("null before a first run, then the run with its log; all roles may read", async () => {
    addIcp(ORG_A);
    const c = addCompany(ORG_A);
    as(REV_A);
    expect(LatestRun.parse(await (await getLatest(get(), idCtx(c))).json()).run).toBeNull();
    as(ADMIN_A);
    const run = RunSummary.parse(await (await postStart(post(), idCtx(c))).json());
    await store.appendRunLog(ORG_A, run.id, { event: "robots", url: "https://x.example/robots.txt", robots_decision: "allowed", details: { n: 1 } });
    as(REV_A);
    const latest = LatestRun.parse(await (await getLatest(get(), idCtx(c))).json());
    expect(latest.run?.id).toBe(run.id);
    expect(latest.run?.log).toHaveLength(1);
    const detail = RunDetail.parse(await (await getRun(get(), idCtx(run.id))).json());
    expect(detail.log[0]).toMatchObject({ event: "robots", robots_decision: "allowed" });
  });

  it("another organization's run and company are 404, audited", async () => {
    addIcp(ORG_A);
    const c = addCompany(ORG_A);
    const run = RunSummary.parse(await (await postStart(post(), idCtx(c))).json());
    as(ADMIN_B);
    expect((await getRun(get(), idCtx(run.id))).status).toBe(404);
    expect((await getLatest(get(), idCtx(c))).status).toBe(404);
    expect((await postCancel(post(), idCtx(run.id))).status).toBe(404);
    expect((await postRetry(post(), idCtx(run.id))).status).toBe(404);
    expect(actions("CROSS_ORG_ACCESS_DENIED")).toHaveLength(4);
    expect(store.runs[0]!.status).toBe("QUEUED");
  });
});

describe("cancel and retry", () => {
  async function started() {
    addIcp(ORG_A);
    const c = addCompany(ORG_A);
    const run = RunSummary.parse(await (await postStart(post(), idCtx(c))).json());
    return { c, run };
  }

  it("a QUEUED run is CANCELLED at once; the company becomes CANCELLED; audited", async () => {
    const { c, run } = await started();
    const res = await postCancel(post(), idCtx(run.id));
    expect(res.status).toBe(200);
    expect(RunSummary.parse(await res.json())).toMatchObject({ status: "CANCELLED", cancel_requested: true });
    expect(store.companies.find((x) => x.id === c)!.status).toBe("CANCELLED");
    expect(actions("RUN_CANCELLED")[0]!.details).toMatchObject({ when: "queued" });
    expect(await store.claimRun(ORG_A, run.id)).toBeNull(); // a late executor cannot take it
  });

  it("a running run only gets cancel_requested (stays RESEARCHING), asking twice is fine", async () => {
    const { run } = await started();
    await store.claimRun(ORG_A, run.id);
    const res = await postCancel(post(), idCtx(run.id));
    expect(RunSummary.parse(await res.json())).toMatchObject({ status: "RESEARCHING", cancel_requested: true });
    expect((await postCancel(post(), idCtx(run.id))).status).toBe(200);
    expect(actions("RUN_CANCELLED")[0]!.details).toMatchObject({ when: "running" });
  });

  it("cancelling a finished run is 409; a reviewer is 403", async () => {
    const { run } = await started();
    store.runs[0]!.status = "RESEARCHED";
    expect((await postCancel(post(), idCtx(run.id))).status).toBe(409);
    as(REV_A);
    expect((await postCancel(post(), idCtx(run.id))).status).toBe(403);
  });

  it("retry: only FAILED with fewer than 3 attempts; the run is queued again and dispatched", async () => {
    const { c, run } = await started();
    expect((await postRetry(post(), idCtx(run.id))).status).toBe(409); // still QUEUED
    Object.assign(store.runs[0]!, { status: "FAILED", attempts: 2, ended_at: new Date().toISOString() });
    store.companies.find((x) => x.id === c)!.status = "FAILED";
    dispatched.length = 0;
    const res = await postRetry(post(), idCtx(run.id));
    expect(res.status).toBe(202);
    expect(RunSummary.parse(await res.json())).toMatchObject({ id: run.id, status: "QUEUED", attempts: 2 });
    expect(store.companies.find((x) => x.id === c)!.status).toBe("QUEUED");
    expect(actions("RUN_RETRIED")).toHaveLength(1);
    expect(dispatched).toEqual([{ orgId: ORG_A, runId: run.id }]);
  });

  it("retry is refused after 3 attempts, and when the company is now blocked", async () => {
    const { c, run } = await started();
    Object.assign(store.runs[0]!, { status: "FAILED", attempts: 3 });
    expect((await postRetry(post(), idCtx(run.id))).status).toBe(409);
    store.runs[0]!.attempts = 1;
    store.companies.find((x) => x.id === c)!.status = "SUPPRESSED";
    expect((await postRetry(post(), idCtx(run.id))).status).toBe(409);
    expect(actions("RESEARCH_REFUSED_BLOCKED")).toHaveLength(1);
    expect(store.runs[0]!.status).toBe("FAILED");
  });

  it("retry is refused while another run of the company is active", async () => {
    const { c, run } = await started();
    store.runs[0]!.status = "FAILED";
    store.companies.find((x) => x.id === c)!.status = "FAILED";
    await store.insertRun(ORG_A, c, "x");
    expect((await postRetry(post(), idCtx(run.id))).status).toBe(409);
  });
});

describe("FR-SUP-3: suppression and holds cancel queued runs", () => {
  it("the hook cancels a queued run and flags a running one, without touching the company status", async () => {
    addIcp(ORG_A);
    const c1 = addCompany(ORG_A);
    const c2 = addCompany(ORG_A);
    const r1 = RunSummary.parse(await (await postStart(post(), idCtx(c1))).json());
    const r2 = RunSummary.parse(await (await postStart(post(), idCtx(c2))).json());
    await store.claimRun(ORG_A, r2.id);
    store.companies.forEach((c) => (c.status = "SUPPRESSED"));
    expect(await cancelQueuedRunsForCompanies(ORG_A, [c1, c2])).toBe(2);
    expect((await store.getRun(ORG_A, r1.id))!.status).toBe("CANCELLED");
    expect(await store.getRun(ORG_A, r2.id)).toMatchObject({ status: "RESEARCHING", cancel_requested: true });
    expect(store.companies.every((c) => c.status === "SUPPRESSED")).toBe(true);
    expect(await cancelQueuedRunsForCompanies(ORG_A, [c1, c2])).toBe(1); // idempotent: only the running one is still active
    expect(await cancelQueuedRunsForCompanies(ORG_A, [])).toBe(0);
  });

  it("the hook does not touch another organization's runs", async () => {
    addIcp(ORG_A);
    const c = addCompany(ORG_A);
    await postStart(post(), idCtx(c));
    expect(await cancelQueuedRunsForCompanies(ORG_B, [c])).toBe(0);
    expect(store.runs[0]!.status).toBe("QUEUED");
  });

  it("a manual hold on a QUEUED company cancels its run and releasing restores a researchable status", async () => {
    addIcp(ORG_A);
    const c = addCompany(ORG_A);
    await postStart(post(), idCtx(c));
    const res = await postHold(new Request("http://x", { method: "POST" }), idCtx(c));
    expect(res.status).toBe(200);
    expect(store.runs[0]!.status).toBe("CANCELLED");
    expect(store.companies.find((x) => x.id === c)!.status).toBe("ON_HOLD");
    expect(store.holds[0]!.prior_status).toBe("IMPORTED");
    expect((await postStart(post(), idCtx(c))).status).toBe(409); // on hold: not researched (AC19)
  });
});

describe("RunStorePort (server implementation)", () => {
  async function queuedRun() {
    addIcp(ORG_A);
    const c = addCompany(ORG_A, "IMPORTED", "marigold.example");
    const run = RunSummary.parse(await (await postStart(post(), idCtx(c))).json());
    return { c, run };
  }

  it("claimRun returns the job once (attempt 1), company RESEARCHING, limits from the caps", async () => {
    const { c, run } = await queuedRun();
    const port = createRunStorePort(store, ORG_A);
    const claimed = await port.claimRun(run.id);
    expect(claimed).toMatchObject({ runId: run.id, orgId: ORG_A, attempt: 1, blocked: null, company: { id: c, domain: "marigold.example", country: "GB" }, icp: { version: 1, freshness_months: 12 }, limits: { max_pages: 10, max_rps: 1, allowed_domain: "marigold.example" } });
    expect(claimed!.icp.criteria.length).toBeGreaterThan(0);
    expect(store.companies.find((x) => x.id === c)!.status).toBe("RESEARCHING");
    expect(await port.claimRun(run.id)).toBeNull();
  });

  it("every method refuses a run of another organization", async () => {
    const { run } = await queuedRun();
    const port = createRunStorePort(store, ORG_B);
    expect(await port.claimRun(run.id)).toBeNull();
    await expect(port.isCancelRequested(run.id)).rejects.toBeInstanceOf(RunNotFoundError);
    await expect(port.currentBlock(run.id)).rejects.toBeInstanceOf(RunNotFoundError);
    await expect(port.appendLog(run.id, { event: "x" })).rejects.toBeInstanceOf(RunNotFoundError);
    await expect(port.finishRun(run.id, { status: "RESEARCHED", pagesFetched: 1, companyStatus: "RESEARCHED", message: "x", partial: false })).rejects.toBeInstanceOf(RunNotFoundError);
    await expect(port.requeueOrFail(run.id, "x")).rejects.toBeInstanceOf(RunNotFoundError);
    expect(store.runs[0]!.status).toBe("QUEUED");
  });

  it("currentBlock and isCancelRequested follow the company and the run", async () => {
    const { c, run } = await queuedRun();
    const port = createRunStorePort(store, ORG_A);
    await port.claimRun(run.id);
    expect(await port.currentBlock(run.id)).toBeNull();
    expect(await port.isCancelRequested(run.id)).toBe(false);
    store.companies.find((x) => x.id === c)!.status = "SUPPRESSED";
    expect(await port.currentBlock(run.id)).toBe("SUPPRESSED");
    await store.requestRunCancel(ORG_A, run.id);
    expect(await port.isCancelRequested(run.id)).toBe(true);
  });

  it("finishRun writes run and company together (partial cancel keeps pages), audits, and never overwrites a blocked company", async () => {
    const { c, run } = await queuedRun();
    const port = createRunStorePort(store, ORG_A);
    await port.claimRun(run.id);
    await port.finishRun(run.id, { status: "CANCELLED", pagesFetched: 3, companyStatus: "CANCELLED", message: "Cancelled after 3 pages", partial: true });
    expect(await store.getRun(ORG_A, run.id)).toMatchObject({ status: "CANCELLED", pages_fetched: 3, partial: true, message: "Cancelled after 3 pages" });
    expect(store.companies.find((x) => x.id === c)!.status).toBe("CANCELLED");
    expect(actions("RUN_FINISHED")).toHaveLength(1);
    await port.finishRun(run.id, { status: "RESEARCHED", pagesFetched: 5, companyStatus: "RESEARCHED", message: "again", partial: false }); // already finished: ignored
    expect((await store.getRun(ORG_A, run.id))!.status).toBe("CANCELLED");

    const c2 = addCompany(ORG_A);
    const r2 = RunSummary.parse(await (await postStart(post(), idCtx(c2))).json());
    await port.claimRun(r2.id);
    store.companies.find((x) => x.id === c2)!.status = "SUPPRESSED";
    await port.finishRun(r2.id, { status: "CANCELLED", pagesFetched: 0, companyStatus: "CANCELLED", message: "stopped", partial: false });
    expect(store.companies.find((x) => x.id === c2)!.status).toBe("SUPPRESSED");
  });

  it("appendLog bounds oversized details so page text can never be stored", async () => {
    const { run } = await queuedRun();
    const port = createRunStorePort(store, ORG_A);
    await port.claimRun(run.id);
    await port.appendLog(run.id, { event: "fetch", url: "https://marigold.example/about", http_status: 200, details: { text: "x".repeat(5000) } });
    expect(store.runLog[0]!.details).toEqual({ truncated: true });
  });

  it("requeueOrFail requeues twice, then FAILED on the third attempt with a plain message (NFR-REL-2)", async () => {
    const { c, run } = await queuedRun();
    const requeued: string[] = [];
    const port = createRunStorePort(store, ORG_A, { onRequeued: (id) => requeued.push(id) });
    for (let attempt = 1; attempt <= 2; attempt++) {
      await port.claimRun(run.id);
      expect(await port.requeueOrFail(run.id, "The site timed out")).toBe(true);
      expect((await store.getRun(ORG_A, run.id))!.status).toBe("QUEUED");
    }
    await port.claimRun(run.id); // attempt 3
    expect(await port.requeueOrFail(run.id, "The site timed out")).toBe(false);
    expect(await store.getRun(ORG_A, run.id)).toMatchObject({ status: "FAILED", attempts: 3 });
    expect((await store.getRun(ORG_A, run.id))!.message).toContain("3 tries");
    expect(store.companies.find((x) => x.id === c)!.status).toBe("FAILED");
    expect(requeued).toHaveLength(2);
    expect(await port.requeueOrFail(run.id, "again")).toBe(false); // not RESEARCHING any more
  });
});

describe("development dispatcher", () => {
  function dev(exec: ExecuteRun): DevDispatcher {
    setRunDeps({ fetchPage: (async () => {
      throw new Error("no fetch expected");
    }) as never, fetchRobots: (async () => new Response("")) as never, clock: { now: () => 0, sleep: async () => {} } as never });
    return createDevDispatcher(store, { executeRun: () => exec, deps: () => ({ fetchPage: (async () => ({}) as never) as never, fetchRobots: (async () => new Response("")) as never, clock: { now: () => 0, sleep: async () => {} } as never }) });
  }

  it("runs executeRun AFTER the response (not before dispatch returns) and the run ends through the port", async () => {
    addIcp(ORG_A);
    const c = addCompany(ORG_A);
    let started = false;
    const exec: ExecuteRun = async (runId, port) => {
      started = true;
      const claimed = await port.claimRun(runId);
      await port.finishRun(runId, { status: "RESEARCHED", pagesFetched: 2, companyStatus: "RESEARCHED", message: "Read 2 pages", partial: false });
      expect(claimed?.company.id).toBe(c);
    };
    const d = dev(exec);
    setRunDispatcher(d);
    const res = await postStart(post(), idCtx(c));
    expect(res.status).toBe(202);
    expect(started).toBe(false); // the response came first
    await d.idle();
    expect(started).toBe(true);
    expect(store.runs[0]).toMatchObject({ status: "RESEARCHED", pages_fetched: 2 });
    expect(store.companies.find((x) => x.id === c)!.status).toBe("RESEARCHED");
  });

  it("an executor that throws is retried up to 3 attempts and then FAILED", async () => {
    addIcp(ORG_A);
    const c = addCompany(ORG_A);
    let calls = 0;
    const exec: ExecuteRun = async (runId, port) => {
      calls += 1;
      await port.claimRun(runId);
      throw new Error("boom");
    };
    const d = dev(exec);
    setRunDispatcher(d);
    await postStart(post(), idCtx(c));
    await d.idle();
    expect(calls).toBe(3);
    expect(store.runs[0]).toMatchObject({ status: "FAILED", attempts: 3 });
    expect(store.companies.find((x) => x.id === c)!.status).toBe("FAILED");
  });

  it("a cancelled queued run is not executed (claim returns null)", async () => {
    addIcp(ORG_A);
    const c = addCompany(ORG_A);
    const claims: unknown[] = [];
    const exec: ExecuteRun = async (runId, port) => void claims.push(await port.claimRun(runId));
    const d = dev(exec);
    setRunDispatcher(d);
    const run = RunSummary.parse(await (await postStart(post(), idCtx(c))).json());
    await postCancel(post(), idCtx(run.id));
    await d.idle();
    expect(claims).toEqual([null]);
    expect(store.runs[0]!.status).toBe("CANCELLED");
  });

  it("the stand-in executor ends the run FAILED with a plain message (it never pretends to research)", async () => {
    addIcp(ORG_A);
    const c = addCompany(ORG_A);
    const { defaultExecuteRun } = await import("./execute-run");
    const d = dev(defaultExecuteRun);
    setRunDispatcher(d);
    await postStart(post(), idCtx(c));
    await d.idle();
    expect(store.runs[0]!.status).toBe("FAILED");
    expect(store.runs[0]!.pages_fetched).toBe(0);
  });

  it("when the page readers are not configured the run ends FAILED instead of staying queued", async () => {
    addIcp(ORG_A);
    const c = addCompany(ORG_A);
    const d = createDevDispatcher(store, { executeRun: () => async () => {}, deps: () => {
      throw new Error("no key");
    } });
    setRunDispatcher(d as RunDispatcher);
    await postStart(post(), idCtx(c));
    await d.idle();
    expect(store.runs[0]!.status).toBe("FAILED");
    expect(store.companies.find((x) => x.id === c)!.status).toBe("FAILED");
  });
});
