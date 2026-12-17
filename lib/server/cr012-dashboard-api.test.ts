/**
 * CR-012 Home dashboard routes (kickoff decisions 2, 5 and 6, plan 4.2 and 4.7, AC67 activity and summary part).
 * Offline: fake store, rows seeded at fixed instants, no network. GET /api/dashboard/activity and GET /api/dashboard/summary.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ActivityResponse, CompanyList, CompanyStatus, DashboardSummary, DiscoveryState, addDays, type ActivityMetric, type HoldReason, type RunStatus } from "@/lib/contracts";
import { GET as activityRoute } from "@/app/api/dashboard/activity/route";
import { GET as summaryRoute } from "@/app/api/dashboard/summary/route";
import { GET as companiesRoute } from "@/app/api/companies/route";
import { DELETE as releaseRoute, POST as holdRoute } from "@/app/api/companies/[id]/hold/route";
import { GET as discoveryRoute } from "@/app/api/discovery/route";
import { localDate } from "@/lib/domain/activity";
import { setDeps } from "./deps";
import { fakeDeps, FakeStore } from "./fake-store";

const ORG = "aaaaaaaa-0000-4000-8000-000000000001";
const ORG_B = "bbbbbbbb-0000-4000-8000-000000000002";
const ADMIN = "11111111-0000-4000-8000-000000000001";
const RESEARCHER = "11111111-0000-4000-8000-000000000002";
const REVIEWER = "11111111-0000-4000-8000-000000000003";
const MULTI = "11111111-0000-4000-8000-000000000004";
const REMOVED = "11111111-0000-4000-8000-000000000005";
const INVITED = "11111111-0000-4000-8000-000000000006";
const ADMIN_B = "22222222-0000-4000-8000-000000000001";
const OUTSIDER = "33333333-0000-4000-8000-000000000001";

let store: FakeStore;
let reads = 0;

const as = (id: string | null) => setDeps(fakeDeps(store, id ? { id, email: `${id}@example.test` } : null));
const activity = (params: Record<string, string>) => activityRoute(new Request(`http://x/api/dashboard/activity?${new URLSearchParams(params)}`));
const activityOk = async (params: Record<string, string>) => {
  const res = await activity(params);
  expect(res.status).toBe(200);
  return ActivityResponse.parse(await res.json());
};
const summaryOk = async () => {
  const res = await summaryRoute();
  expect(res.status).toBe(200);
  return DashboardSummary.parse(await res.json());
};
const errorOf = async (res: Response) => ((await res.json()) as { error: { code: string; message: string; fields?: Record<string, string> } }).error;

// ---------- seeding at fixed instants (December: London is on UTC) ----------

function company(org: string, created_at: string, status: CompanyStatus = "IMPORTED") {
  const id = store.id("0a0a0a0a");
  store.companies.push({ org_id: org, id, name: `Co ${id}`, domain: `${id}.example`, company_number: null, country: "GB", employees: null, status, hold_reason: null, possible_duplicate_of: null, created_at, source_of_record: "test", collected_on: "2026-11-01", notes: null });
  return id;
}
function importJob(org: string, created_at: string, status: "completed" | "failed" | "processing", accepted: number) {
  store.importJobs.push({ org_id: org, id: store.id("0d0d0d0d"), file_name: "f.csv", status, counts: { total: accepted, accepted, rejected_invalid: 0, duplicate: 0, suppressed: 0, blocked_existing_client: 0, on_hold: 0 }, attested_at: created_at, created_at });
}
function run(org: string, created_at: string, status: RunStatus, ended_at: string | null) {
  const id = store.id("0b1b1b1b");
  store.runs.push({ org_id: org, id, company_id: store.id("0a0a0a0a"), status, message: "", pages_fetched: 0, attempts: 1, cancel_requested: false, partial: false, started_at: created_at, ended_at, created_at });
  return id;
}
function search(org: string, created_at: string, confirmed_at: string | null) {
  store.discoveryRuns.push({ org_id: org, created_by: ADMIN, id: store.id("0b0b0b0b"), icp_version: 1, offer_id: store.id("0d0d0d0d"), status: confirmed_at ? "CONFIRMED" : "FAILED", queries: [], signals: [], counts: { raw: 0, not_a_company: 0, own_domain: 0, excluded: 0, no_quote: 0, duplicates_in_run: 0, shortlisted: 0 }, message: null, created_at, confirmed_at });
}
function hold(org: string, reason: HoldReason, placed_at: string, released_at: string | null) {
  store.holds.push({ id: store.id("0f0f0f0f"), org_id: org, company_id: store.id("0a0a0a0a"), reason, note: null, placed_by: ADMIN, placed_at, prior_status: "IMPORTED", released_at, released_by: released_at ? ADMIN : null });
}
function selection(org: string, selected_at: string) {
  store.selections.push({ org_id: org, id: store.id("0e0e0e0e"), icp_version: 1, offer_id: store.id("0d0d0d0d"), offer_kind: "REGULAR", selected_by: ADMIN, selected_at });
}
function icp(org: string, version: number, created_at: string) {
  store.icps.push({ org_id: org, id: store.id("0c0c0c0c"), version, criteria: { industries: ["x"], countries: ["GB"], signals: [], exclusions: [], freshness_months: 12 }, source: "manual", evidence: [], created_by: ADMIN, created_at });
}

/**
 * Week of Tue 1 Dec to Mon 7 Dec 2026, compared with Tue 24 Nov to Mon 30 Nov. Returns the id of the run that is retried later.
 * Statuses: 3 IMPORTED, 1 RESEARCHED, 1 ON_HOLD.
 */
function seedScenario(org: string) {
  company(org, "2026-12-02T10:00:00Z");
  company(org, "2026-12-02T10:01:00Z");
  company(org, "2026-12-02T10:02:00Z", "RESEARCHED");
  company(org, "2026-12-07T23:30:00Z", "ON_HOLD"); // Monday 7 Dec in London, Tuesday 8 Dec in India
  company(org, "2026-11-30T23:59:00Z"); // Monday 30 Nov in London (earlier period), Tuesday 1 Dec in India
  importJob(org, "2026-12-02T09:00:00Z", "completed", 3);
  importJob(org, "2026-12-03T09:00:00Z", "failed", 0);
  importJob(org, "2026-11-25T09:00:00Z", "completed", 2);
  run(org, "2026-12-02T10:05:00Z", "RESEARCHED", "2026-12-02T10:20:00Z");
  run(org, "2026-12-03T10:00:00Z", "CANCELLED", "2026-12-03T10:01:00Z"); // ended without a result: not counted as finished
  const retried = run(org, "2026-12-04T10:00:00Z", "FAILED", "2026-12-04T10:30:00Z");
  run(org, "2026-11-26T10:00:00Z", "FAILED", "2026-12-01T00:30:00Z"); // started in the earlier period, finished in this one
  search(org, "2026-12-05T08:00:00Z", "2026-12-05T08:30:00Z");
  search(org, "2026-11-28T08:00:00Z", null);
  hold(org, "MANUAL", "2026-12-06T10:00:00Z", "2026-12-06T15:00:00Z");
  hold(org, "PERSONAL_DATA_RISK", "2026-12-02T09:00:00Z", null); // automatic: never counted
  hold(org, "MANUAL", "2026-11-27T10:00:00Z", null);
  selection(org, "2026-12-03T12:00:00.000Z"); // one selection of two offers
  selection(org, "2026-12-03T12:00:00.000Z");
  selection(org, "2026-12-04T12:00:00.000Z");
  icp(org, 1, "2026-11-20T08:00:00Z");
  icp(org, 2, "2026-12-01T08:00:00Z");
  return retried;
}

const WEEK = { from: "2026-12-01", to: "2026-12-07", tz: "Europe/London", compare: "previous_period" };
const totals = (r: ActivityResponse, period: "current" | "previous") => (r[period] ?? { totals: {} }).totals as Record<ActivityMetric, number>;

beforeEach(() => {
  store = new FakeStore();
  store.addOrg(ORG, "Org A");
  store.addOrg(ORG_B, "Org B");
  store.addMember(ORG, ADMIN, ["admin"]);
  store.addMember(ORG, RESEARCHER, ["researcher"]);
  store.addMember(ORG, REVIEWER, ["reviewer"]);
  store.addMember(ORG, MULTI, ["researcher", "reviewer"]);
  store.addMember(ORG, REMOVED, ["admin"], "removed");
  store.addMember(ORG, INVITED, ["reviewer"], "invited");
  store.addMember(ORG_B, ADMIN_B, ["admin"]);
  reads = 0;
  const load = store.loadActivitySources.bind(store);
  store.loadActivitySources = async (...args) => {
    reads++;
    return load(...args);
  };
  as(ADMIN);
});
afterEach(() => setDeps(null));

describe("AC67 access: 401, 404 ORG_NOT_FOUND and every role", () => {
  it("no session is 401 on both routes, before the query is checked", async () => {
    as(null);
    const a = await activity({ from: "bad" });
    expect(a.status).toBe(401);
    expect((await errorOf(a)).code).toBe("UNAUTHENTICATED");
    const s = await summaryRoute();
    expect(s.status).toBe(401);
    expect(reads).toBe(0);
  });

  it("a signed-in user without an organisation, or a removed member, gets 404 ORG_NOT_FOUND", async () => {
    for (const who of [OUTSIDER, REMOVED]) {
      as(who);
      const a = await activity(WEEK);
      expect(a.status).toBe(404);
      expect((await errorOf(a)).code).toBe("ORG_NOT_FOUND");
      const s = await summaryRoute();
      expect(s.status).toBe(404);
      expect((await errorOf(s)).code).toBe("ORG_NOT_FOUND");
    }
    expect(reads).toBe(0);
  });

  it("admin, researcher, reviewer and several roles all read both; nobody is denied", async () => {
    seedScenario(ORG);
    for (const who of [ADMIN, RESEARCHER, REVIEWER, MULTI, INVITED]) {
      as(who);
      expect(totals(await activityOk(WEEK), "current").companies_added).toBe(4);
      expect((await summaryOk()).companies_total).toBe(5);
    }
    expect(store.audits.filter((a) => a.action === "ROLE_DENIED")).toEqual([]);
  });
});

describe("AC67 activity: validation messages", () => {
  const fieldsOf = async (params: Record<string, string>) => {
    const res = await activity(params);
    expect(res.status).toBe(400);
    const e = await errorOf(res);
    expect(e.code).toBe("VALIDATION_FAILED");
    return e.fields ?? {};
  };

  it("names the field and says what to send", async () => {
    expect((await fieldsOf({ ...WEEK, tz: "" })).tz).toBe("Send the time zone, for example Europe/London");
    expect((await fieldsOf({ ...WEEK, tz: "Mars/Olympus" })).tz).toBe("Unknown time zone. Use a name such as Europe/London");
    const { tz: _tz, ...noTz } = WEEK;
    void _tz;
    expect((await fieldsOf(noTz)).tz).toBeTruthy();
    expect((await fieldsOf({ ...WEEK, from: "2026-02-30" })).from).toBe("Use a date like 2026-12-08");
    expect((await fieldsOf({ ...WEEK, to: "07/12/2026" })).to).toBe("Use a date like 2026-12-08");
    expect((await fieldsOf({ ...WEEK, from: "2026-12-08", to: "2026-12-07" })).to).toBe("The end date must be on or after the start date");
    expect((await fieldsOf({ ...WEEK, from: "2028-01-01", to: "2029-01-01" })).to).toBe("Choose a range of at most 366 days");
    expect((await fieldsOf({ ...WEEK, group: "month" })).group).toBeTruthy();
    expect((await fieldsOf({ ...WEEK, compare: "last_month" })).compare).toBeTruthy();
    expect(reads).toBe(0); // nothing is read for a refused query
  });

  it("366 days, counting both ends, is accepted (a leap year)", async () => {
    const r = await activityOk({ ...WEEK, from: "2028-01-01", to: "2028-12-31", compare: "previous_year" });
    expect(r.current.buckets).toHaveLength(366);
    expect(r.previous?.from).toBe("2027-01-01");
  });

  it("defaults to daily buckets compared with the previous period", async () => {
    const r = await activityOk({ from: WEEK.from, to: WEEK.to, tz: WEEK.tz });
    expect(r.group).toBe("day");
    expect(r.compare).toBe("previous_period");
    expect(r.previous).toMatchObject({ from: "2026-11-24", to: "2026-11-30" });
  });
});

describe("AC67 activity: counts and buckets match the seeded rows", () => {
  it("every metric, in London, against the previous period; pct is null when the earlier value is 0", async () => {
    seedScenario(ORG);
    const r = await activityOk(WEEK);
    expect(r.tz).toBe("Europe/London");
    expect(totals(r, "current")).toEqual({
      companies_added: 4,
      imports_completed: 1,
      rows_accepted: 3,
      research_started: 3,
      research_finished: 3, // RESEARCHED 2 Dec, FAILED 4 Dec, FAILED 1 Dec (started in the earlier period); the cancelled run is left out
      discovery_runs: 1,
      shortlists_confirmed: 1,
      holds_placed: 1, // the automatic hold is left out
      holds_released: 1,
      offers_selected: 2, // two rows that share one selected_at are one selection
      icp_versions_saved: 1,
    });
    expect(totals(r, "previous")).toMatchObject({ companies_added: 1, imports_completed: 1, rows_accepted: 2, research_started: 1, research_finished: 0, discovery_runs: 1, shortlists_confirmed: 0, holds_placed: 1, holds_released: 0, offers_selected: 0, icp_versions_saved: 0 });
    expect(r.change?.companies_added).toEqual({ diff: 3, pct: 300 });
    expect(r.change?.research_finished).toEqual({ diff: 3, pct: null });
    expect(r.change?.holds_placed).toEqual({ diff: 0, pct: 0 });
    expect(r.change?.offers_selected).toEqual({ diff: 2, pct: null });
    const byDay = Object.fromEntries(r.current.buckets.map((b) => [b.start, b.values.companies_added]));
    expect(byDay).toEqual({ "2026-12-01": 0, "2026-12-02": 3, "2026-12-03": 0, "2026-12-04": 0, "2026-12-05": 0, "2026-12-06": 0, "2026-12-07": 1 });
    expect(r.current.by_weekday.companies_added).toEqual([1, 0, 3, 0, 0, 0, 0]);
    expect(r.current.buckets.every((b) => !b.partial)).toBe(true); // the week is over and day buckets are never cut short
  });

  it("the same rows in India (+5:30): 23:30 UTC moves to the next local day", async () => {
    seedScenario(ORG);
    const r = await activityOk({ ...WEEK, tz: "Asia/Kolkata" });
    const byDay = Object.fromEntries(r.current.buckets.map((b) => [b.start, b.values.companies_added]));
    expect(byDay["2026-12-01"]).toBe(1); // 30 Nov 23:59 UTC
    expect(byDay["2026-12-07"]).toBe(0); // 7 Dec 23:30 UTC is 8 Dec, outside the range
    expect(totals(r, "current").companies_added).toBe(4);
    expect(totals(r, "previous").companies_added).toBe(0);
    expect(r.change?.companies_added).toEqual({ diff: 4, pct: null });
  });

  it("Monday weeks: a Tuesday-to-Monday range is a short week and a one-day week, both partial", async () => {
    seedScenario(ORG);
    const r = await activityOk({ ...WEEK, group: "week" });
    expect(r.current.buckets.map((b) => [b.start, b.end, b.partial, b.values.companies_added])).toEqual([
      ["2026-12-01", "2026-12-06", true, 3],
      ["2026-12-07", "2026-12-07", true, 1],
    ]);
  });

  it("the previous year compares the same dates a year earlier", async () => {
    seedScenario(ORG);
    company(ORG, "2025-12-02T12:00:00Z");
    const r = await activityOk({ ...WEEK, compare: "previous_year" });
    expect(r.previous).toMatchObject({ from: "2025-12-01", to: "2025-12-07" });
    expect(totals(r, "previous").companies_added).toBe(1);
    expect(r.change?.companies_added).toEqual({ diff: 3, pct: 300 });
  });

  it("compare none: no earlier period and nothing read for it", async () => {
    seedScenario(ORG);
    const r = await activityOk({ ...WEEK, compare: "none" });
    expect(r.previous).toBeNull();
    expect(r.change).toBeNull();
    expect(reads).toBe(1);
  });

  it("a retried research run counts once, at its latest end (P-45)", async () => {
    const retried = seedScenario(ORG);
    expect(await store.retryRun(ORG, retried, "Trying again")).toBe("ok"); // clears ended_at
    expect(totals(await activityOk(WEEK), "current").research_finished).toBe(2);
    Object.assign(store.runs.find((x) => x.id === retried)!, { status: "RESEARCHED", ended_at: "2026-12-06T09:00:00Z" });
    const r = await activityOk(WEEK);
    expect(totals(r, "current").research_finished).toBe(3);
    expect(totals(r, "current").research_started).toBe(3); // the retry is not a new start
    expect(r.current.buckets.find((b) => b.start === "2026-12-06")?.values.research_finished).toBe(1);
    expect(r.current.buckets.find((b) => b.start === "2026-12-04")?.values.research_finished).toBe(0);
  });

  it("a hold placed and released through the routes today shows in today's bucket, which is partial", async () => {
    const id = company(ORG, "2026-12-02T10:00:00Z");
    expect((await holdRoute(new Request("http://x", { method: "POST", body: "{}" }), { params: Promise.resolve({ id }) })).status).toBe(200);
    expect((await releaseRoute(new Request("http://x", { method: "DELETE" }), { params: Promise.resolve({ id }) })).status).toBe(200);
    const today = localDate(new Date(), "UTC");
    const r = await activityOk({ from: addDays(today, -1), to: today, tz: "UTC" });
    expect(totals(r, "current")).toMatchObject({ holds_placed: 1, holds_released: 1 });
    expect(r.current.buckets.at(-1)).toMatchObject({ start: today, partial: true });
  });
});

describe("AC67 summary (decision 6)", () => {
  it("equals the per-status counts of the company list, for every status", async () => {
    seedScenario(ORG);
    company(ORG, "2026-12-03T10:00:00Z", "NEEDS_RESOLUTION");
    company(ORG, "2026-12-03T10:00:00Z", "SUPPRESSED");
    const s = await summaryOk();
    expect(Object.keys(s.companies_by_status).sort()).toEqual([...CompanyStatus.options].sort());
    for (const status of CompanyStatus.options) {
      const list = CompanyList.parse(await (await companiesRoute(new Request(`http://x/api/companies?status=${status}&page_size=1`))).json());
      expect(s.companies_by_status[status], status).toBe(list.total);
    }
    const all = CompanyList.parse(await (await companiesRoute(new Request("http://x/api/companies?page_size=1"))).json());
    expect(s.companies_total).toBe(all.total);
    expect(s.companies_total).toBe(7);
  });

  it("open holds count manual and automatic holds not yet released; active research counts queued and running runs", async () => {
    seedScenario(ORG);
    run(ORG, "2026-12-07T10:00:00Z", "RESEARCHING", null);
    run(ORG, "2026-12-07T10:00:00Z", "QUEUED", null);
    const s = await summaryOk();
    expect(s.holds_open).toBe(2);
    expect(s.research_active).toBe(2);
  });

  it("an empty organisation has every status at 0", async () => {
    const s = await summaryOk();
    expect(s.companies_total).toBe(0);
    expect(Object.values(s.companies_by_status).every((n) => n === 0)).toBe(true);
    expect(s).toMatchObject({ holds_open: 0, research_active: 0 });
    expect(Object.keys(s).sort()).toEqual(["as_of", "companies_by_status", "companies_total", "holds_open", "linkedin", "outreach", "research_active"]); // CR-015: the outreach numbers; CR-016: the LinkedIn numbers
  });
});

describe("AC67: another organisation's rows never appear", () => {
  it("activity and summary read only the caller's organisation", async () => {
    seedScenario(ORG_B);
    seedScenario(ORG_B); // twice as much in B
    run(ORG_B, "2026-12-07T10:00:00Z", "QUEUED", null);
    const empty = await activityOk(WEEK);
    for (const p of ["current", "previous"] as const) expect(Object.values(totals(empty, p)).every((n) => n === 0), p).toBe(true);
    const s = await summaryOk();
    expect(s).toMatchObject({ companies_total: 0, holds_open: 0, research_active: 0 });

    seedScenario(ORG);
    expect(totals(await activityOk(WEEK), "current").companies_added).toBe(4);
    expect((await summaryOk()).companies_total).toBe(5);

    as(ADMIN_B);
    expect(totals(await activityOk(WEEK), "current").companies_added).toBe(8);
    const b = await summaryOk();
    expect(b).toMatchObject({ companies_total: 10, holds_open: 4, research_active: 1 });
  });
});

describe("P-45: a company search records when it ended (finished_at)", () => {
  it("the store sets finished_at when a run leaves SEARCHING, and the run shown to the page does not carry it", async () => {
    const r = await store.insertDiscoveryRun(ORG, { icpVersion: 1, offerId: store.id("0d0d0d0d"), createdBy: ADMIN, signals: [] });
    expect(store.discoveryRuns[0]!.finished_at ?? null).toBeNull();
    expect(await store.finishDiscoveryRun(ORG, r.id, { status: "SHORTLISTED", queries: [], counts: r.counts, message: null, candidates: [] })).toBe(true);
    const at = store.discoveryRuns[0]!.finished_at;
    expect(at && Number.isFinite(Date.parse(at))).toBe(true);
    expect(Object.keys((await store.getDiscoveryRun(ORG, r.id))!)).not.toContain("finished_at");
    expect(await store.finishDiscoveryRun(ORG, r.id, { status: "FAILED", queries: [], counts: r.counts, message: null, candidates: [] })).toBe(false);
    expect(store.discoveryRuns[0]!.finished_at).toBe(at); // never set again
  });

  it("a lost search marked failed after the timeout gets finished_at too", async () => {
    const r = await store.insertDiscoveryRun(ORG, { icpVersion: 1, offerId: store.id("0d0d0d0d"), createdBy: ADMIN, signals: [] });
    store.discoveryRuns[0]!.created_at = new Date(Date.now() - 11 * 60 * 1000).toISOString();
    const state = DiscoveryState.parse(await (await discoveryRoute()).json());
    expect(state.run?.id).toBe(r.id);
    expect(state.run?.status).toBe("FAILED");
    expect(store.discoveryRuns[0]!.finished_at).toBeTruthy();
  });
});
