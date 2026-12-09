import { describe, expect, it } from "vitest";
import {
  comparedRange,
  defaultRangeState,
  formatRange,
  isIsoDate,
  localTime,
  localToday,
  monthStart,
  parseRangeParams,
  presetFor,
  presetRange,
  rangeButtonWords,
  rangeError,
  weekStart,
  writeRangeParams,
} from "./date-range";

const TODAY = "2026-12-03";
const q = (s: string) => new URLSearchParams(s);

describe("local calendar days", () => {
  it("is already tomorrow in Kolkata at 23:30 UTC", () => {
    const now = new Date("2026-12-03T23:30:00Z");
    expect(localToday("UTC", now)).toBe("2026-12-03");
    expect(localToday("Asia/Kolkata", now)).toBe("2026-12-04");
    expect(localToday("America/Los_Angeles", now)).toBe("2026-12-03");
  });

  it("reads the wall-clock time of an instant in the viewer's zone", () => {
    expect(localTime("Europe/London", "2026-12-03T10:42:00Z")).toBe("10:42");
    expect(localTime("Asia/Kolkata", "2026-12-03T10:42:00Z")).toBe("16:12");
  });

  it("accepts real dates only", () => {
    expect(isIsoDate("2026-12-03")).toBe(true);
    expect(isIsoDate("2026-02-30")).toBe(false);
    expect(isIsoDate("2026-13-01")).toBe(false);
    expect(isIsoDate("03/12/2026")).toBe(false);
    expect(isIsoDate(undefined)).toBe(false);
  });
});

describe("presets and the default range", () => {
  it("counts today as the last day of the last 7, 30 and 90 days", () => {
    expect(presetRange("7d", TODAY)).toEqual({ from: "2026-11-27", to: TODAY });
    expect(presetRange("30d", TODAY)).toEqual({ from: "2026-11-04", to: TODAY });
    expect(presetRange("90d", TODAY)).toEqual({ from: "2026-09-05", to: TODAY });
  });

  it("runs this month from the 1st to today", () => {
    expect(presetRange("month", TODAY)).toEqual({ from: "2026-12-01", to: TODAY });
    expect(monthStart("2026-02-17")).toBe("2026-02-01");
  });

  it("defaults to the last 30 days against the 30 days before, by day", () => {
    expect(defaultRangeState(TODAY)).toEqual({ from: "2026-11-04", to: TODAY, compare: "previous_period", group: "day" });
    expect(comparedRange(defaultRangeState(TODAY))).toEqual({ from: "2026-10-05", to: "2026-11-03" });
  });

  it("names a preset only when the dates match and end today", () => {
    expect(presetFor({ from: "2026-11-04", to: TODAY }, TODAY)).toBe("30d");
    expect(presetFor({ from: "2026-11-04", to: "2026-12-02" }, TODAY)).toBe("custom");
    expect(rangeButtonWords({ from: "2026-11-04", to: TODAY }, TODAY)).toBe("Last 30 days");
    expect(rangeButtonWords({ from: "2026-11-04", to: "2026-12-02" }, TODAY)).toBe("4 Nov – 2 Dec");
  });
});

describe("comparison", () => {
  it("follows the contract: the same number of days before, or the same dates a year earlier, or nothing", () => {
    const base = { from: "2026-11-04", to: TODAY, group: "day" as const };
    expect(comparedRange({ ...base, compare: "previous_period" })).toEqual({ from: "2026-10-05", to: "2026-11-03" });
    expect(comparedRange({ ...base, compare: "previous_year" })).toEqual({ from: "2025-11-04", to: "2025-12-03" });
    expect(comparedRange({ ...base, compare: "none" })).toBeNull();
  });
});

describe("range checks (words under To)", () => {
  it("accepts a range of one day and one of 366 days", () => {
    expect(rangeError("2026-12-03", "2026-12-03")).toBeNull();
    expect(rangeError("2025-12-03", "2026-12-03")).toBeNull(); // 366 days counting both ends
  });

  it("says in words what is wrong", () => {
    expect(rangeError("2026-12-03", "2026-11-01")).toEqual({ field: "to", message: "The end date must be on or after the start date." });
    expect(rangeError("2025-12-02", "2026-12-03")).toEqual({ field: "to", message: "Choose a range of at most 366 days." });
    expect(rangeError("", "2026-12-03")).toEqual({ field: "from", message: "Choose a start date." });
    expect(rangeError("2026-12-03", "")).toEqual({ field: "to", message: "Choose an end date." });
  });
});

describe("the page address", () => {
  it("falls back to the default when nothing is there", () => {
    expect(parseRangeParams(q(""), TODAY)).toEqual(defaultRangeState(TODAY));
  });

  it("reads a copied link", () => {
    const state = parseRangeParams(q("from=2026-10-01&to=2026-10-31&compare=previous_year&group=week"), TODAY);
    expect(state).toEqual({ from: "2026-10-01", to: "2026-10-31", compare: "previous_year", group: "week" });
  });

  it("ignores a value that is not valid, each on its own", () => {
    const base = defaultRangeState(TODAY);
    expect(parseRangeParams(q("from=2026-12-10&to=2026-12-01"), TODAY)).toMatchObject({ from: base.from, to: base.to });
    expect(parseRangeParams(q("from=2024-01-01&to=2026-12-03"), TODAY)).toMatchObject({ from: base.from, to: base.to });
    expect(parseRangeParams(q("from=nope&to=2026-12-03"), TODAY)).toMatchObject({ from: base.from, to: base.to });
    expect(parseRangeParams(q("compare=sideways&group=month"), TODAY)).toMatchObject({ compare: "previous_period", group: "day" });
    expect(parseRangeParams(q("compare=none"), TODAY).compare).toBe("none");
  });

  it("writes the range and keeps the page's other parameters", () => {
    const next = writeRangeParams("mock-seed=activity&from=2026-01-01", { from: "2026-11-04", to: TODAY, compare: "none", group: "week" });
    expect(next.get("mock-seed")).toBe("activity");
    expect(next.get("from")).toBe("2026-11-04");
    expect(next.get("to")).toBe(TODAY);
    expect(next.get("compare")).toBe("none");
    expect(next.get("group")).toBe("week");
  });
});

describe("words for a range", () => {
  it("leaves the year out in the current year", () => {
    expect(formatRange({ from: "2026-11-04", to: TODAY }, TODAY)).toBe("4 Nov – 3 Dec");
  });
  it("adds the year when the range is not in the current year or crosses one", () => {
    expect(formatRange({ from: "2025-11-04", to: "2025-12-03" }, TODAY)).toBe("4 Nov 2025 – 3 Dec 2025");
    expect(formatRange({ from: "2025-12-30", to: "2026-01-28" }, "2026-02-01")).toBe("30 Dec 2025 – 28 Jan 2026");
  });
  it("finds the Monday of a week", () => {
    expect(weekStart("2026-12-03")).toBe("2026-11-30"); // a Thursday
    expect(weekStart("2026-11-30")).toBe("2026-11-30");
    expect(weekStart("2026-12-06")).toBe("2026-11-30"); // a Sunday
  });
});
