import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { setupServer } from "msw/node";
import { ActivityResponse, DashboardSummary } from "@/lib/contracts/dashboard";
import { FACT_IDS, INSIGHT_ASKS_PER_DAY, INSIGHT_STEPS_MAX, insightActionAllowed, type FactValues } from "@/lib/contracts/insights";
import { ApiClientError, setApiBaseUrl } from "./api";
import { activityQuery, apiCr012, type ActivityRequest } from "./api-cr012";
import { MOCK_ACTIVITY_DAYS, buildActivityResponse, buildFactSheet, buildSummary, mockReply, seedActivity, statusCounts } from "./mocks/dashboard";
import { createHandlers } from "./mocks/handlers";
import { createMockDb } from "./mocks/state";

const db = createMockDb({ signedIn: true });
const server = setupServer(...createHandlers(db));

beforeAll(() => {
  setApiBaseUrl("http://localhost:3000");
  server.listen({ onUnhandledRequest: "error" });
});
afterEach(() => server.resetHandlers());
afterAll(() => server.close());
beforeEach(() => {
  Object.assign(db, createMockDb({ signedIn: true }));
});

const NOW = new Date("2026-12-09T10:42:00Z");
const range = (over: Partial<ActivityRequest> = {}): ActivityRequest => ({ from: "2026-11-10", to: "2026-12-09", group: "day", compare: "previous_period", tz: "UTC", ...over });
// The handler reads the real clock, so the requests below are relative to today.
const lastDays = (n: number, over: Partial<ActivityRequest> = {}): ActivityRequest => {
  const to = new Date().toISOString().slice(0, 10);
  const from = new Date(Date.now() - (n - 1) * 86_400_000).toISOString().slice(0, 10);
  return { from, to, group: "day", compare: "previous_period", tz: "UTC", ...over };
};

describe("Home mock activity generator against the contract (ActivityResponse is strict)", () => {
  it.each(["busy", "sparse", "spike", "empty"] as const)("passes ActivityResponse.parse for every profile: %s", (profile) => {
    for (const group of ["day", "week"] as const) {
      for (const compare of ["previous_period", "previous_year", "none"] as const) {
        const r = buildActivityResponse(range({ group, compare }), profile, NOW);
        expect(() => ActivityResponse.parse(r), `${profile} ${group} ${compare}`).not.toThrow();
      }
    }
  });

  it("cuts weeks at Monday and marks the first, the last and the week that holds today as partial", () => {
    const r = ActivityResponse.parse(buildActivityResponse(range({ group: "week" }), "busy", NOW));
    const b = r.current.buckets;
    expect(b[0].start).toBe("2026-11-10"); // a Tuesday: the first week is cut
    expect(b[0].partial).toBe(true);
    expect(b[1].start).toBe("2026-11-16"); // Monday
    expect(b[1].partial).toBe(false);
    expect(b[b.length - 1].partial).toBe(true);
  });

  it("marks only today's bucket partial for a daily chart", () => {
    const r = ActivityResponse.parse(buildActivityResponse(range(), "busy", NOW));
    expect(r.current.buckets.filter((x) => x.partial).map((x) => x.start)).toEqual(["2026-12-09"]);
  });

  it("is the same for the same dates (fixed seed, nothing random)", () => {
    expect(buildActivityResponse(range(), "busy", NOW)).toEqual(buildActivityResponse(range(), "busy", NOW));
  });

  it("holds 90 days, so a range further back shows nothing and the response says so", () => {
    expect(MOCK_ACTIVITY_DAYS).toBe(90);
    const r = ActivityResponse.parse(buildActivityResponse(range({ from: "2026-09-10", to: "2026-12-09" }), "busy", NOW));
    expect(r.previous?.totals.research_finished).toBe(0);
    expect(r.notes.join(" ")).toContain("Your organization has data from");
  });

  it("has no activity at all for the empty profile", () => {
    const r = ActivityResponse.parse(buildActivityResponse(range(), "empty", NOW));
    expect(Object.values(r.current.totals).every((v) => v === 0)).toBe(true);
    expect(r.notes).toEqual([]);
  });
});

describe("Home mock seeds (apply to empty state only; see applyMockQuery)", () => {
  it("activity: a busy organization, the summary equals the counts of the companies", () => {
    seedActivity(db, "activity", NOW);
    expect(db.activityProfile).toBe("busy");
    const by = statusCounts(db);
    expect(by.RESEARCHED).toBe(126);
    expect(by.NEEDS_RESOLUTION).toBe(9);
    expect(by.ON_HOLD).toBe(14);
    const summary = DashboardSummary.parse(buildSummary(db, NOW));
    expect(summary.companies_total).toBe(db.companies.length);
    expect(summary.companies_by_status.RESEARCHED).toBe(126);
    expect(summary.holds_open).toBe(14);
    expect(db.discovery?.run?.status).toBe("SHORTLISTED");
  });

  it("activity-sparse and activity-spike keep their own profile and a smaller list", () => {
    seedActivity(db, "activity-sparse", NOW);
    expect(db.activityProfile).toBe("sparse");
    expect(db.companies.length).toBeLessThan(30);
    seedActivity(db, "activity-spike", NOW);
    expect(db.activityProfile).toBe("spike");
    const spike = ActivityResponse.parse(buildActivityResponse(lastDays(30), "spike", new Date()));
    const peak = Math.max(...spike.current.buckets.map((b) => b.values.research_finished));
    expect(peak).toBeGreaterThanOrEqual(100);
  });

  it("activity-empty: a finished setup with no companies and no activity", () => {
    seedActivity(db, "activity-empty", NOW);
    expect(db.activityProfile).toBe("empty");
    expect(db.companies).toEqual([]);
    expect(DashboardSummary.parse(buildSummary(db, NOW)).companies_total).toBe(0);
  });
});

describe("Home fact sheet and answers (insights contract)", () => {
  it("builds every fact exactly once", () => {
    seedActivity(db, "activity", NOW);
    const sheet = buildFactSheet(db, NOW);
    expect(sheet.facts.map((f) => f.id)).toEqual([...FACT_IDS]);
  });

  it("offers a reviewer no step a reviewer cannot take, and never more than three", () => {
    seedActivity(db, "activity", NOW);
    const sheet = buildFactSheet(db, NOW);
    const facts = Object.fromEntries(sheet.facts.map((f) => [f.id, f.value])) as FactValues;
    const reply = mockReply(sheet, ["reviewer"], { preset: "WHAT_NEXT" });
    expect(reply.steps.length).toBeLessThanOrEqual(INSIGHT_STEPS_MAX);
    for (const step of reply.steps) expect(insightActionAllowed(step, facts, ["reviewer"]), step).toBe(true);
    expect(reply.steps).not.toContain("CONFIRM_SHORTLIST");
  });

  it("cannot answer outside the numbers and offers no step", () => {
    seedActivity(db, "activity", NOW);
    const reply = mockReply(buildFactSheet(db, NOW), ["admin"], { question: "Write an email to a customer" });
    expect(reply.steps).toEqual([]);
    expect(reply.cited).toEqual([]);
    expect(reply.answer).toContain("I can only answer questions about the numbers");
  });
});

describe("Home api client (apiCr012) against the mock routes", () => {
  it("reads the summary (one call for all the counts)", async () => {
    seedActivity(db, "activity");
    const summary = await apiCr012.getDashboardSummary();
    expect(summary.companies_total).toBe(db.companies.length);
    expect(summary.companies_by_status.RESEARCHED).toBe(126);
  });

  it("reads the activity for a range, a grouping and a comparison", async () => {
    seedActivity(db, "activity");
    const r = await apiCr012.getDashboardActivity(lastDays(30));
    expect(r.group).toBe("day");
    expect(r.current.buckets).toHaveLength(30);
    expect(r.previous?.buckets).toHaveLength(30);
    expect(r.change?.research_finished).toBeDefined();
    const weekly = await apiCr012.getDashboardActivity(lastDays(30, { group: "week", compare: "none" }));
    expect(weekly.group).toBe("week");
    expect(weekly.previous).toBeNull();
    expect(weekly.change).toBeNull();
  });

  it("builds the query with the viewer's time zone", () => {
    expect(activityQuery(range({ tz: "Europe/London" }))).toBe("?from=2026-11-10&to=2026-12-09&group=day&compare=previous_period&tz=Europe%2FLondon");
  });

  it("rejects an end date before the start date as a validation error with the field", async () => {
    await expect(apiCr012.getDashboardActivity(range({ from: "2026-12-09", to: "2026-11-10" }))).rejects.toBeInstanceOf(ApiClientError);
    await apiCr012.getDashboardActivity(range({ from: "2026-12-09", to: "2026-11-10" })).catch((e: ApiClientError) => {
      expect(e.status).toBe(400);
    });
  });

  it("answers a ready-made question with the numbers used and counts it", async () => {
    seedActivity(db, "activity");
    expect((await apiCr012.getInsightsUsage()).asks_used).toBe(0);
    const answer = await apiCr012.askInsights({ preset: "WHAT_NEXT" });
    if ("status" in answer) throw new Error("expected an answer, not a pending task");
    expect(answer.source).toBe("ai");
    expect(answer.asks_used).toBe(1);
    expect(answer.asks_limit).toBe(INSIGHT_ASKS_PER_DAY);
    expect(answer.numbers_used.length).toBeGreaterThan(0);
    expect(answer.next_steps.length).toBeLessThanOrEqual(INSIGHT_STEPS_MAX);
    expect((await apiCr012.getInsightsUsage()).asks_used).toBe(1);
  });

  it("marks the answer as written by rules when asked with [rules]", async () => {
    seedActivity(db, "activity");
    const answer = await apiCr012.askInsights({ question: "What is going on [rules]" });
    if ("status" in answer) throw new Error("expected an answer");
    expect(answer.source).toBe("rules");
  });

  it("refuses the 21st question in 24 hours with 429, and the box says so", async () => {
    seedActivity(db, "activity");
    for (let i = 0; i < INSIGHT_ASKS_PER_DAY; i += 1) await apiCr012.askInsights({ preset: "WHAT_CHANGED" });
    const err = await apiCr012.askInsights({ preset: "WHAT_CHANGED" }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiClientError);
    expect((err as ApiClientError).status).toBe(429);
    expect((await apiCr012.getInsightsUsage()).asks_used).toBe(INSIGHT_ASKS_PER_DAY);
  });

  it("answers a failure of the AI step with the error state, and a question over 300 characters with a field error", async () => {
    seedActivity(db, "activity");
    const failed = await apiCr012.askInsights({ question: "anything [error]" }).catch((e: unknown) => e);
    expect((failed as ApiClientError).status).toBe(503);
    const long = await apiCr012.askInsights({ question: "a".repeat(312) }).catch((e: unknown) => e);
    expect((long as ApiClientError).status).toBe(400);
  });

  it("waits on the development queue with [slow]: 202 first, then the answer after a few reads", async () => {
    seedActivity(db, "activity");
    const first = await apiCr012.askInsights({ question: "What next [slow]" });
    if (!("status" in first)) throw new Error("expected a pending task");
    expect(first.status).toBe("waiting_for_ai");
    let last = await apiCr012.getInsightsTask(first.task_id);
    for (let i = 0; i < 5 && last.status !== "done"; i += 1) last = await apiCr012.getInsightsTask(first.task_id);
    expect(last.status).toBe("done");
    if (last.status !== "done") throw new Error("not done");
    expect(last.answer.length).toBeGreaterThan(0);
  });

  it("answers 404 for a task it does not know", async () => {
    const err = await apiCr012.getInsightsTask("11111111-1111-4111-8111-111111111111").catch((e: unknown) => e);
    expect((err as ApiClientError).status).toBe(404);
  });
});
