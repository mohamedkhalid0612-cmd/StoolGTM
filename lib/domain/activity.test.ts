/**
 * CR-012 activity bucketing (kickoff decision 5, plan 4.7, AC67): local days in the viewer's time zone, Monday weeks, partial buckets,
 * the padded fetch window, the comparison period, `pct` null when the earlier value is 0, and the decision-2 counting rules.
 */
import { describe, expect, it } from "vitest";
import { ACTIVITY_MAX_DAYS, ActivityQuery, ActivityResponse, daysInRange, weekdayIndex, type ActivityMetric } from "@/lib/contracts";
import { activityEvents, buildActivity, buildPeriod, bucketsFor, compareRange, emptySources, fetchWindow, localDate, type ActivityEvent } from "./activity";

const ev = (at: string, metric: ActivityMetric = "companies_added", n = 1): ActivityEvent => ({ metric, at, n });
const perDay = (from: string, to: string, tz: string, events: ActivityEvent[], metric: ActivityMetric = "companies_added") =>
  buildPeriod({ from, to }, "day", tz, events, null).buckets.map((b) => [b.start, b.values[metric]]);
const query = (over: Record<string, unknown>) => ActivityQuery.parse({ group: "day", compare: "none", tz: "UTC", ...over });

describe("localDate: the calendar day in the viewer's time zone", () => {
  it("23:30 UTC rolls to the next local day east of UTC and stays the same day west of it", () => {
    const at = "2026-12-08T23:30:00Z";
    expect(localDate(at, "UTC")).toBe("2026-12-08");
    expect(localDate(at, "Europe/London")).toBe("2026-12-08");
    expect(localDate(at, "Europe/Berlin")).toBe("2026-12-09");
    expect(localDate(at, "Asia/Kolkata")).toBe("2026-12-09");
    expect(localDate(at, "Asia/Kathmandu")).toBe("2026-12-09");
    expect(localDate(at, "America/New_York")).toBe("2026-12-08");
  });

  it("+5:30 (India) changes day at 18:30 UTC", () => {
    expect(localDate("2026-12-08T18:29:59.999Z", "Asia/Kolkata")).toBe("2026-12-08");
    expect(localDate("2026-12-08T18:30:00.000Z", "Asia/Kolkata")).toBe("2026-12-09");
  });

  it("+5:45 (Nepal) changes day at 18:15 UTC", () => {
    expect(localDate("2026-12-08T18:14:59.999Z", "Asia/Kathmandu")).toBe("2026-12-08");
    expect(localDate("2026-12-08T18:15:00.000Z", "Asia/Kathmandu")).toBe("2026-12-09");
  });

  it("London across both daylight-saving changes", () => {
    // Clocks go forward at 01:00 UTC on 29 March 2026 and back at 01:00 UTC on 25 October 2026.
    expect(localDate("2026-03-28T23:30:00Z", "Europe/London")).toBe("2026-03-28"); // GMT
    expect(localDate("2026-03-29T23:30:00Z", "Europe/London")).toBe("2026-03-30"); // BST: 00:30 the next day
    expect(localDate("2026-10-24T23:30:00Z", "Europe/London")).toBe("2026-10-25"); // BST
    expect(localDate("2026-10-25T23:30:00Z", "Europe/London")).toBe("2026-10-25"); // GMT again
  });

  it("New York across both daylight-saving changes", () => {
    // EST (UTC-5) until 07:00 UTC on 8 March 2026, EDT (UTC-4) until 06:00 UTC on 1 November 2026.
    expect(localDate("2026-03-08T04:30:00Z", "America/New_York")).toBe("2026-03-07");
    expect(localDate("2026-03-09T04:30:00Z", "America/New_York")).toBe("2026-03-09");
    expect(localDate("2026-11-01T03:30:00Z", "America/New_York")).toBe("2026-10-31");
    expect(localDate("2026-11-02T04:30:00Z", "America/New_York")).toBe("2026-11-01");
  });

  it("accepts a Date or a number and rejects an unknown zone", () => {
    expect(localDate(new Date("2028-02-29T12:00:00Z"), "UTC")).toBe("2028-02-29");
    expect(localDate(Date.parse("2028-02-29T12:00:00Z"), "UTC")).toBe("2028-02-29");
    expect(() => localDate("2026-12-08T00:00:00Z", "Mars/Olympus")).toThrow(RangeError);
  });
});

describe("day buckets across daylight saving (23- and 25-hour days)", () => {
  it("London spring forward: the short day still holds every local hour", () => {
    const events = [ev("2026-03-28T23:30:00Z"), ev("2026-03-29T00:30:00Z"), ev("2026-03-29T22:59:00Z"), ev("2026-03-29T23:00:00Z")];
    expect(perDay("2026-03-28", "2026-03-30", "Europe/London", events)).toEqual([["2026-03-28", 1], ["2026-03-29", 2], ["2026-03-30", 1]]);
  });

  it("London fall back: the repeated hour belongs to one long day", () => {
    const events = [ev("2026-10-24T22:59:00Z"), ev("2026-10-24T23:00:00Z"), ev("2026-10-25T00:30:00Z"), ev("2026-10-25T01:30:00Z"), ev("2026-10-25T23:30:00Z")];
    expect(perDay("2026-10-24", "2026-10-26", "Europe/London", events)).toEqual([["2026-10-24", 1], ["2026-10-25", 4], ["2026-10-26", 0]]);
  });

  it("New York: midnight moves from 05:00 to 04:00 UTC in March and back in November", () => {
    const spring = [ev("2026-03-08T04:59:00Z"), ev("2026-03-08T05:00:00Z"), ev("2026-03-09T03:59:00Z"), ev("2026-03-09T04:00:00Z")];
    expect(perDay("2026-03-07", "2026-03-09", "America/New_York", spring)).toEqual([["2026-03-07", 1], ["2026-03-08", 2], ["2026-03-09", 1]]);
    const autumn = [ev("2026-11-01T03:59:00Z"), ev("2026-11-01T04:00:00Z"), ev("2026-11-02T04:59:00Z"), ev("2026-11-02T05:00:00Z")];
    expect(perDay("2026-10-31", "2026-11-02", "America/New_York", autumn)).toEqual([["2026-10-31", 1], ["2026-11-01", 2], ["2026-11-02", 1]]);
  });

  it("the same instants fall on different days in +5:30 and +5:45", () => {
    const events = [ev("2026-12-08T18:20:00Z"), ev("2026-12-08T18:40:00Z")];
    expect(perDay("2026-12-08", "2026-12-09", "Asia/Kolkata", events)).toEqual([["2026-12-08", 1], ["2026-12-09", 1]]);
    expect(perDay("2026-12-08", "2026-12-09", "Asia/Kathmandu", events)).toEqual([["2026-12-08", 0], ["2026-12-09", 2]]);
  });

  it("an event inside the fetch window but on a local day outside the range is not counted", () => {
    expect(perDay("2026-12-08", "2026-12-08", "UTC", [ev("2026-12-07T15:00:00Z"), ev("2026-12-09T03:00:00Z"), ev("2026-12-08T00:00:00Z")])).toEqual([["2026-12-08", 1]]);
  });
});

describe("week buckets run Monday to Sunday", () => {
  it("a range starting on Wednesday and ending on Tuesday has a short first and last week, both partial", () => {
    const b = bucketsFor("2026-12-02", "2026-12-15", "week", null);
    expect(b).toEqual([
      { start: "2026-12-02", end: "2026-12-06", partial: true },
      { start: "2026-12-07", end: "2026-12-13", partial: false },
      { start: "2026-12-14", end: "2026-12-15", partial: true },
    ]);
    expect(weekdayIndex("2026-12-07")).toBe(0);
    expect(weekdayIndex("2026-12-13")).toBe(6);
  });

  it("a range of whole weeks has no partial bucket when today is outside it", () => {
    expect(bucketsFor("2026-11-30", "2026-12-13", "week", "2026-12-20").map((b) => b.partial)).toEqual([false, false]);
  });

  it("Sunday 23:30 UTC is Monday in India: it counts in the next week there, and in the Sunday week in UTC", () => {
    const events = [ev("2026-12-06T23:30:00Z")];
    const weeks = (tz: string) => buildPeriod({ from: "2026-11-30", to: "2026-12-13" }, "week", tz, events, null).buckets.map((b) => b.values.companies_added);
    expect(weeks("UTC")).toEqual([1, 0]);
    expect(weeks("Asia/Kolkata")).toEqual([0, 1]);
  });

  it("totals and the weekday totals (Monday first) add up", () => {
    const events = [ev("2026-12-07T10:00:00Z"), ev("2026-12-08T10:00:00Z"), ev("2026-12-08T11:00:00Z"), ev("2026-12-13T10:00:00Z", "holds_placed")];
    const p = buildPeriod({ from: "2026-12-07", to: "2026-12-13" }, "week", "Europe/London", events, null);
    expect(p.buckets).toHaveLength(1);
    expect(p.totals.companies_added).toBe(3);
    expect(p.by_weekday.companies_added).toEqual([1, 2, 0, 0, 0, 0, 0]);
    expect(p.by_weekday.holds_placed).toEqual([0, 0, 0, 0, 0, 0, 1]);
  });
});

describe("partial: cut short by the range, or holding today", () => {
  it("the day bucket of today is partial, in the viewer's time zone", () => {
    const now = new Date("2026-12-08T23:30:00Z");
    const r = buildActivity({ query: query({ from: "2026-12-07", to: "2026-12-09", tz: "Asia/Kolkata" }), current: [], previous: null, now });
    expect(r.current.buckets.map((b) => [b.start, b.partial])).toEqual([["2026-12-07", false], ["2026-12-08", false], ["2026-12-09", true]]);
    const utc = buildActivity({ query: query({ from: "2026-12-07", to: "2026-12-09" }), current: [], previous: null, now });
    expect(utc.current.buckets.map((b) => b.partial)).toEqual([false, true, false]);
  });

  it("a full week that holds today is partial; the earlier period never is, unless the range cuts it", () => {
    const now = new Date("2026-12-08T12:00:00Z");
    const r = buildActivity({ query: query({ from: "2026-12-07", to: "2026-12-13", group: "week", compare: "previous_period" }), current: [], previous: [], now });
    expect(r.current.buckets).toMatchObject([{ start: "2026-12-07", end: "2026-12-13", partial: true }]);
    expect(r.previous?.buckets).toMatchObject([{ start: "2026-11-30", end: "2026-12-06", partial: false }]);
  });
});

describe("29 February", () => {
  it("is its own day bucket and sits inside a 7-day Monday week", () => {
    const events = [ev("2028-02-29T12:00:00Z"), ev("2028-02-29T23:30:00Z")];
    expect(perDay("2028-02-28", "2028-03-01", "UTC", events)).toEqual([["2028-02-28", 0], ["2028-02-29", 2], ["2028-03-01", 0]]);
    expect(perDay("2028-02-28", "2028-03-01", "Asia/Kolkata", events)).toEqual([["2028-02-28", 0], ["2028-02-29", 1], ["2028-03-01", 1]]);
    const week = buildPeriod({ from: "2028-02-28", to: "2028-03-05" }, "week", "Asia/Kolkata", events, null);
    expect(week.buckets).toMatchObject([{ start: "2028-02-28", end: "2028-03-05", partial: false }]);
    expect(week.by_weekday.companies_added).toEqual([0, 1, 1, 0, 0, 0, 0]);
  });

  it("the previous year of a range ending on 29 February ends on 28 February", () => {
    expect(compareRange("2028-02-01", "2028-02-29", "previous_year")).toEqual({ current: { from: "2028-02-01", to: "2028-02-29" }, previous: { from: "2027-02-01", to: "2027-02-28" } });
    const r = buildActivity({ query: query({ from: "2028-02-01", to: "2028-02-29", compare: "previous_year" }), current: [], previous: [ev("2027-02-28T12:00:00Z")], now: new Date("2028-03-10T00:00:00Z") });
    expect(r.previous?.buckets).toHaveLength(28);
    expect(r.previous?.totals.companies_added).toBe(1);
    expect(ActivityResponse.safeParse(r).success).toBe(true);
  });

  it("a 366-day range compared with the previous year: the earlier period holds 367 days and the response is valid", () => {
    const q = query({ from: "2028-03-01", to: "2029-03-01", compare: "previous_year" });
    expect(daysInRange(q.from, q.to)).toBe(ACTIVITY_MAX_DAYS);
    const r = buildActivity({ query: q, current: [], previous: [ev("2028-02-29T10:00:00Z")], now: new Date("2029-03-02T00:00:00Z") });
    expect(r.previous?.buckets).toHaveLength(ACTIVITY_MAX_DAYS + 1);
    expect(r.previous?.totals.companies_added).toBe(1);
    expect(ActivityResponse.safeParse(r).success).toBe(true);
  });
});

describe("the comparison and the change", () => {
  it("previous period: the same number of days ending the day before", () => {
    expect(compareRange("2026-11-09", "2026-12-08", "previous_period").previous).toEqual({ from: "2026-10-10", to: "2026-11-08" });
    expect(compareRange("2026-11-09", "2026-12-08", "none").previous).toBeNull();
  });

  it("pct is null when the earlier value is 0, otherwise the percentage change; diff is always given", () => {
    const current = [ev("2026-12-08T10:00:00Z"), ev("2026-12-08T11:00:00Z"), ev("2026-12-08T12:00:00Z", "research_finished"), ev("2026-12-08T12:00:00Z", "holds_placed")];
    const previous = [ev("2026-12-07T10:00:00Z", "research_finished"), ev("2026-12-07T10:00:00Z", "research_finished"), ev("2026-12-07T10:00:00Z", "holds_placed")];
    const r = buildActivity({ query: query({ from: "2026-12-08", to: "2026-12-08", compare: "previous_period" }), current, previous, now: new Date("2026-12-09T00:00:00Z") });
    expect(r.change?.companies_added).toEqual({ diff: 2, pct: null }); // "New"
    expect(r.change?.research_finished).toEqual({ diff: -1, pct: -50 });
    expect(r.change?.holds_placed).toEqual({ diff: 0, pct: 0 });
    expect(r.change?.offers_selected).toEqual({ diff: 0, pct: null }); // both 0: no change
    expect(ActivityResponse.safeParse(r).success).toBe(true);
  });

  it("compare none: no earlier period and no change", () => {
    const r = buildActivity({ query: query({ from: "2026-12-01", to: "2026-12-08", group: "week" }), current: [], previous: null, now: new Date("2026-12-08T10:00:00Z") });
    expect(r.previous).toBeNull();
    expect(r.change).toBeNull();
    expect(r.notes).toEqual([]);
    expect(r.as_of).toBe("2026-12-08T10:00:00.000Z");
    expect(ActivityResponse.safeParse(r).success).toBe(true);
  });

  it("every group and compare mode gives a response the contract accepts", () => {
    for (const group of ["day", "week"]) {
      for (const compare of ["previous_period", "previous_year", "none"]) {
        const r = buildActivity({ query: query({ from: "2026-02-25", to: "2026-04-02", group, compare, tz: "America/New_York" }), current: [ev("2026-03-08T06:30:00Z")], previous: compare === "none" ? null : [ev("2025-03-01T06:30:00Z")], now: new Date("2026-03-20T00:00:00Z") });
        expect(ActivityResponse.safeParse(r).success, `${group} ${compare}`).toBe(true);
      }
    }
  });
});

describe("the fetch window covers every UTC offset from -12 to +14 hours", () => {
  it("pads 14 hours before the first day and 12 hours after the last", () => {
    expect(fetchWindow({ from: "2026-12-08", to: "2026-12-08" })).toEqual({ since: "2026-12-07T10:00:00.000Z", until: "2026-12-09T12:00:00.000Z" });
  });

  it("no instant outside the window falls on a local day inside the range, in any zone", () => {
    const w = fetchWindow({ from: "2026-12-08", to: "2026-12-10" });
    const zones = ["Pacific/Kiritimati", "Etc/GMT+12", "Etc/GMT-14", "Pacific/Chatham", "Asia/Kathmandu", "Asia/Kolkata", "America/St_Johns", "Pacific/Pago_Pago", "Europe/London", "America/New_York", "UTC"];
    for (const tz of zones) {
      expect(localDate(Date.parse(w.since) - 1, tz) < "2026-12-08", tz).toBe(true);
      expect(localDate(w.until, tz) > "2026-12-10", tz).toBe(true);
    }
  });

  it("stays inside the years a database timestamp can hold", () => {
    expect(fetchWindow({ from: "0001-01-01", to: "0001-01-02" }).since).toBe("0001-01-01T00:00:00.000Z");
    expect(fetchWindow({ from: "9999-12-30", to: "9999-12-31" }).until).toBe("9999-12-31T23:59:59.999Z");
  });
});

describe("what counts (decision 2 and P-45)", () => {
  const count = (events: ActivityEvent[], metric: ActivityMetric) => events.filter((e) => e.metric === metric).reduce((a, e) => a + e.n, 0);

  it("only completed imports; rows accepted adds their accepted rows", () => {
    const src = { ...emptySources(), imports: [{ at: "2026-12-08T10:00:00Z", status: "completed", accepted: 40 }, { at: "2026-12-08T11:00:00Z", status: "failed", accepted: 0 }, { at: "2026-12-08T12:00:00Z", status: "processing", accepted: 5 }, { at: "2026-12-08T13:00:00Z", status: "completed", accepted: 0 }] };
    const e = activityEvents(src);
    expect(count(e, "imports_completed")).toBe(2);
    expect(count(e, "rows_accepted")).toBe(40);
  });

  it("research finished: every result counts, a cancelled run does not; each run has one end, so a retried run counts once", () => {
    const src = { ...emptySources(), researchCreated: ["2026-12-08T09:00:00Z", "2026-12-08T09:05:00Z"], researchEnded: ["RESEARCHED", "NO_EVIDENCE", "RESTRICTED", "UNREACHABLE", "NEEDS_RESOLUTION", "FAILED", "CANCELLED"].map((status) => ({ at: "2026-12-08T10:00:00Z", status })) };
    const e = activityEvents(src);
    expect(count(e, "research_started")).toBe(2);
    expect(count(e, "research_finished")).toBe(6);
  });

  it("only holds placed and released by a person (reason MANUAL)", () => {
    const src = { ...emptySources(), holdsPlaced: [{ at: "2026-12-08T10:00:00Z", reason: "MANUAL" }, { at: "2026-12-08T10:00:00Z", reason: "PERSONAL_DATA_RISK" }, { at: "2026-12-08T10:00:00Z", reason: "REGION_RULES_UNKNOWN" }], holdsReleased: [{ at: "2026-12-08T11:00:00Z", reason: "MANUAL" }, { at: "2026-12-08T11:00:00Z", reason: "PERSONAL_DATA_RISK" }] };
    const e = activityEvents(src);
    expect(count(e, "holds_placed")).toBe(1);
    expect(count(e, "holds_released")).toBe(1);
  });

  it("one offer selection (the rows that share a selected_at) counts once", () => {
    const src = { ...emptySources(), offerSelections: ["2026-12-08T10:00:00.123Z", "2026-12-08T10:00:00.123Z", "2026-12-08T11:00:00.000Z"] };
    expect(count(activityEvents(src), "offers_selected")).toBe(2);
  });

  it("companies, searches, confirmed shortlists and ICP versions count one each", () => {
    const src = { ...emptySources(), companiesCreated: ["2026-12-08T10:00:00Z", "2026-12-08T10:00:00Z"], discoveryCreated: ["2026-12-08T10:00:00Z"], discoveryConfirmed: ["2026-12-08T10:30:00Z"], icpVersionsCreated: ["2026-12-08T09:00:00Z"] };
    const e = activityEvents(src);
    expect([count(e, "companies_added"), count(e, "discovery_runs"), count(e, "shortlists_confirmed"), count(e, "icp_versions_saved")]).toEqual([2, 1, 1, 1]);
  });

  it("a malformed timestamp or count is skipped instead of failing the chart", () => {
    const p = buildPeriod({ from: "2026-12-08", to: "2026-12-08" }, "day", "UTC", [ev("not a date"), ev("2026-12-08T10:00:00Z", "rows_accepted", 2.5), ev("2026-12-08T10:00:00Z")], null);
    expect(p.totals.companies_added).toBe(1);
    expect(p.totals.rows_accepted).toBe(0);
  });
});
