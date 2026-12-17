import { describe, expect, it } from "vitest";
import {
  ACTIVITY_MAX_DAYS,
  ACTIVITY_METRICS,
  ActivityPeriod,
  ActivityQuery,
  ActivityResponse,
  DashboardSummary,
  activityChange,
  comparePeriod,
  dayNumber,
  daysInRange,
  isTimeZone,
  weekdayIndex,
} from "./dashboard";
import { CompanyStatus } from "./status";

const zero = () => Object.fromEntries(ACTIVITY_METRICS.map((m) => [m, 0])) as Record<(typeof ACTIVITY_METRICS)[number], number>;
const weekdays = () => Object.fromEntries(ACTIVITY_METRICS.map((m) => [m, [0, 0, 0, 0, 0, 0, 0]])) as Record<(typeof ACTIVITY_METRICS)[number], number[]>;

/** Wed 2 Dec 2026 to Tue 8 Dec 2026, weekly: a partial Wed–Sun week and a partial Mon–Tue week. 3 companies on Thursday, 2 on Monday. */
function period(from = "2026-12-02", to = "2026-12-08") {
  const a = { ...zero(), companies_added: 3 };
  const b = { ...zero(), companies_added: 2 };
  const by = weekdays();
  by.companies_added = [2, 0, 0, 3, 0, 0, 0];
  return {
    from,
    to,
    buckets: [
      { start: from, end: "2026-12-06", partial: true, values: a },
      { start: "2026-12-07", end: to, partial: true, values: b },
    ],
    totals: { ...zero(), companies_added: 5 },
    by_weekday: by,
  };
}

describe("activity query (G4-3)", () => {
  const q = { from: "2026-11-09", to: "2026-12-08", tz: "Europe/London" };

  it("defaults to daily buckets compared with the previous period", () => {
    const parsed = ActivityQuery.parse(q);
    expect(parsed.group).toBe("day");
    expect(parsed.compare).toBe("previous_period");
  });

  it("accepts weeks and every compare mode", () => {
    for (const compare of ["previous_period", "previous_year", "none"]) expect(ActivityQuery.safeParse({ ...q, group: "week", compare }).success).toBe(true);
    expect(ActivityQuery.safeParse({ ...q, compare: "last_month" }).success).toBe(false);
    expect(ActivityQuery.safeParse({ ...q, group: "month" }).success).toBe(false);
  });

  it("checks the time zone with Intl, including half- and quarter-hour zones", () => {
    for (const tz of ["Europe/London", "America/New_York", "Asia/Kolkata", "Asia/Kathmandu", "UTC"]) expect(ActivityQuery.safeParse({ ...q, tz }).success).toBe(true);
    const bad = ActivityQuery.safeParse({ ...q, tz: "Mars/Olympus" });
    expect(bad.success).toBe(false);
    expect(bad.error?.issues[0].path).toEqual(["tz"]);
    expect(ActivityQuery.safeParse({ from: q.from, to: q.to }).success).toBe(false);
    expect(isTimeZone("Not/AZone")).toBe(false);
  });

  it("rejects impossible dates and an end before the start", () => {
    expect(ActivityQuery.safeParse({ ...q, from: "2026-02-30" }).success).toBe(false);
    expect(ActivityQuery.safeParse({ ...q, from: "08/12/2026" }).success).toBe(false);
    const back = ActivityQuery.safeParse({ ...q, from: "2026-12-08", to: "2026-12-07" });
    expect(back.success).toBe(false);
    expect(back.error?.issues[0].path).toEqual(["to"]);
    expect(ActivityQuery.safeParse({ ...q, from: "2026-12-08", to: "2026-12-08" }).success).toBe(true);
  });

  it("allows at most 366 days, counting both ends (a leap year fits)", () => {
    expect(daysInRange("2028-01-01", "2028-12-31")).toBe(ACTIVITY_MAX_DAYS);
    expect(ActivityQuery.safeParse({ ...q, from: "2028-01-01", to: "2028-12-31" }).success).toBe(true);
    const long = ActivityQuery.safeParse({ ...q, from: "2028-01-01", to: "2029-01-01" });
    expect(long.success).toBe(false);
    expect(long.error?.issues[0].message).toMatch(/at most 366 days/);
  });

  it("counts days across 29 February and daylight-saving changes as calendar days", () => {
    expect(daysInRange("2028-02-28", "2028-03-01")).toBe(3);
    expect(daysInRange("2026-03-28", "2026-03-30")).toBe(3);
  });

  it("keeps years below 100 as written, so the limit cannot be bypassed", () => {
    expect(dayNumber("0050-01-02") - dayNumber("0050-01-01")).toBe(1);
    expect(dayNumber("0050-01-01")).toBeLessThan(dayNumber("1950-01-01"));
    expect(ActivityQuery.safeParse({ ...q, from: "0001-01-01", to: "0100-12-31" }).success).toBe(false);
    expect(dayNumber("1970-01-01")).toBe(0);
  });

  it("weeks run Monday to Sunday", () => {
    expect(weekdayIndex("2026-12-07")).toBe(0);
    expect(weekdayIndex("2026-12-13")).toBe(6);
    expect(weekdayIndex("1970-01-01")).toBe(3);
    expect(weekdayIndex("0050-01-01")).toBeGreaterThanOrEqual(0);
  });
});

describe("the earlier period (G4-3)", () => {
  it("previous period: the same number of days, ending the day before", () => {
    expect(comparePeriod("2026-11-09", "2026-12-08", "previous_period")).toEqual({ from: "2026-10-10", to: "2026-11-08" });
    expect(comparePeriod("2028-03-01", "2028-03-01", "previous_period")).toEqual({ from: "2028-02-29", to: "2028-02-29" });
  });

  it("previous year: the same dates a year earlier, 29 February becoming 28 February", () => {
    expect(comparePeriod("2026-11-09", "2026-12-08", "previous_year")).toEqual({ from: "2025-11-09", to: "2025-12-08" });
    expect(comparePeriod("2028-02-01", "2028-02-29", "previous_year")).toEqual({ from: "2027-02-01", to: "2027-02-28" });
    const long = comparePeriod("2028-03-01", "2029-03-01", "previous_year");
    expect(daysInRange("2028-03-01", "2029-03-01")).toBe(ACTIVITY_MAX_DAYS);
    expect(long && daysInRange(long.from, long.to)).toBe(ACTIVITY_MAX_DAYS + 1);
  });

  it("none: no earlier period", () => {
    expect(comparePeriod("2026-11-09", "2026-12-08", "none")).toBeNull();
  });
});

describe("activity response (AC67)", () => {
  it("accepts buckets that cover the range end to end and add up", () => {
    expect(ActivityPeriod.safeParse(period()).success).toBe(true);
  });

  it("rejects gaps, overlaps and buckets that miss the range ends", () => {
    const gap = period();
    gap.buckets[1].start = "2026-12-08";
    expect(ActivityPeriod.safeParse(gap).success).toBe(false);
    const short = period();
    short.buckets[1].end = "2026-12-07";
    expect(ActivityPeriod.safeParse(short).success).toBe(false);
  });

  it("rejects totals or weekday totals that do not match the buckets", () => {
    const totals = period();
    totals.totals.companies_added = 6;
    expect(ActivityPeriod.safeParse(totals).success).toBe(false);
    const days = period();
    days.by_weekday.companies_added = [1, 0, 0, 3, 0, 0, 0];
    expect(ActivityPeriod.safeParse(days).success).toBe(false);
  });

  it("an empty bucket list is a validation error, not a crash", () => {
    const p = { ...period(), buckets: [] };
    expect(() => ActivityPeriod.safeParse(p)).not.toThrow();
    expect(ActivityPeriod.safeParse(p).success).toBe(false);
  });

  it("needs every metric in every bucket", () => {
    const p = period();
    delete (p.buckets[0].values as Partial<Record<string, number>>).holds_placed;
    expect(ActivityPeriod.safeParse(p).success).toBe(false);
  });

  it("pct is null when the earlier value is 0, otherwise the percentage change", () => {
    expect(activityChange(5, 0)).toEqual({ diff: 5, pct: null });
    expect(activityChange(0, 0)).toEqual({ diff: 0, pct: null });
    expect(activityChange(152, 131).pct).toBeCloseTo(16.03, 2);
    expect(activityChange(2, 4)).toEqual({ diff: -2, pct: -50 });
  });

  const response = (over: Record<string, unknown> = {}) => {
    const change = Object.fromEntries(ACTIVITY_METRICS.map((m) => [m, activityChange(m === "companies_added" ? 5 : 0, m === "companies_added" ? 4 : 0)]));
    const previous = period("2026-11-25", "2026-12-01");
    previous.buckets = [
      { start: "2026-11-25", end: "2026-11-29", partial: true, values: zero() },
      { start: "2026-11-30", end: "2026-12-01", partial: true, values: { ...zero(), companies_added: 4 } },
    ];
    previous.totals = { ...zero(), companies_added: 4 };
    previous.by_weekday.companies_added = [4, 0, 0, 0, 0, 0, 0];
    return { tz: "Europe/London", group: "week", compare: "previous_period", current: period(), previous, change, as_of: "2026-12-08T12:00:00.000Z", ...over };
  };

  it("a comparison carries the earlier period and the change for every metric", () => {
    const parsed = ActivityResponse.safeParse(response());
    expect(parsed.success).toBe(true);
    expect(parsed.data?.notes).toEqual([]);
  });

  it("change must follow the shared rule", () => {
    const r = response();
    (r.change as Record<string, unknown>).companies_added = { diff: 1, pct: 30 };
    expect(ActivityResponse.safeParse(r).success).toBe(false);
  });

  it("the earlier period must be the one the compare mode names", () => {
    expect(ActivityResponse.safeParse(response({ compare: "previous_year" })).success).toBe(false);
  });

  it("day buckets hold one day; week buckets stay inside one Monday-to-Sunday week", () => {
    expect(ActivityResponse.safeParse(response({ group: "day" })).success).toBe(false);
    const r = response();
    const cur = r.current as ReturnType<typeof period>;
    cur.buckets = [{ start: "2026-12-02", end: "2026-12-08", partial: false, values: { ...zero(), companies_added: 5 } }];
    expect(ActivityResponse.safeParse(r).success).toBe(false);
    const notPartial = response();
    (notPartial.current as ReturnType<typeof period>).buckets[1].partial = false;
    expect(ActivityResponse.safeParse(notPartial).success).toBe(false);
  });

  it("a 366-day range compared with the previous year accepts the 367-day earlier period", () => {
    const days = (from: string, n: number) => {
      const buckets = Array.from({ length: n }, (_, i) => {
        const d = new Date((dayNumber(from) + i) * 86_400_000).toISOString().slice(0, 10);
        return { start: d, end: d, partial: false, values: zero() };
      });
      return { from, to: buckets[n - 1].start, buckets, totals: zero(), by_weekday: weekdays() };
    };
    const change = Object.fromEntries(ACTIVITY_METRICS.map((m) => [m, activityChange(0, 0)]));
    const r = { tz: "UTC", group: "day", compare: "previous_year", current: days("2028-03-01", 366), previous: days("2027-03-01", 367), change, as_of: "2029-03-02T00:00:00.000Z" };
    expect(r.current.to).toBe("2029-03-01");
    expect(r.previous.to).toBe("2028-03-01");
    expect(ActivityResponse.safeParse(r).success).toBe(true);
  });

  it("compare none has no earlier period and no change, and only then", () => {
    expect(ActivityResponse.safeParse(response({ compare: "none", previous: null, change: null })).success).toBe(true);
    expect(ActivityResponse.safeParse(response({ compare: "none" })).success).toBe(false);
    expect(ActivityResponse.safeParse(response({ previous: null, change: null })).success).toBe(false);
  });
});

describe("dashboard summary (decision 6)", () => {
  const byStatus = Object.fromEntries(CompanyStatus.options.map((s) => [s, 0])) as Record<string, number>;
  const summary = { companies_by_status: { ...byStatus, RESEARCHED: 3, ON_HOLD: 2 }, companies_total: 5, holds_open: 2, research_active: 1, as_of: "2026-12-08T12:00:00.000Z" };

  it("has every status and a total that adds up", () => {
    expect(DashboardSummary.safeParse(summary).success).toBe(true);
    expect(DashboardSummary.safeParse({ ...summary, companies_total: 6 }).success).toBe(false);
    const missing: Record<string, number> = { ...summary.companies_by_status };
    delete missing.RESEARCHED;
    expect(DashboardSummary.safeParse({ ...summary, companies_by_status: missing }).success).toBe(false);
  });

  it("holds no usage or cap numbers", () => {
    expect(Object.keys(DashboardSummary.shape).sort()).toEqual(["as_of", "companies_by_status", "companies_total", "holds_open", "linkedin", "outreach", "research_active"]);
  });
});
