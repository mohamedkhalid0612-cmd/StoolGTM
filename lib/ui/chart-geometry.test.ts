import { describe, expect, it } from "vitest";
import {
  changeOf,
  clampCenter,
  dotsFor,
  dotUnit,
  formatCount,
  funnelGeometry,
  joinWords,
  linearScale,
  nearestIndex,
  niceScale,
  niceStep,
  peakIndices,
  percent,
  pointXs,
  stepAreaPath,
  stepPath,
  xTickIndices,
} from "./chart-geometry";

describe("axis helpers", () => {
  it("rounds steps to 1, 2, 2.5, 5 or 10 times a power of ten", () => {
    expect(niceStep(8.3)).toBe(10);
    expect(niceStep(4)).toBe(5);
    expect(niceStep(0.7)).toBe(1);
    expect(niceStep(23)).toBe(25);
    expect(niceStep(0)).toBe(1);
  });

  it("draws 0, 10, 20, 30 for a highest day of 25 (elements board F)", () => {
    expect(niceScale(25)).toEqual({ top: 30, step: 10, ticks: [0, 10, 20, 30] });
  });

  it("keeps whole steps for small and empty series", () => {
    expect(niceScale(2)).toEqual({ top: 3, step: 1, ticks: [0, 1, 2, 3] });
    expect(niceScale(0).ticks).toEqual([0, 1, 2, 3]);
  });

  it("maps values linearly, and a flat domain to the start", () => {
    const y = linearScale(0, 30, 184, 40);
    expect(y(0)).toBe(184);
    expect(y(30)).toBe(40);
    expect(y(10)).toBeCloseTo(136, 5);
    expect(linearScale(5, 5, 0, 100)(5)).toBe(0);
  });

  it("spaces points from the left edge to the right edge", () => {
    expect(pointXs(3, 0, 10)).toEqual([0, 5, 10]);
    expect(pointXs(1, 34, 382)).toEqual([34]);
    expect(pointXs(0, 0, 1)).toEqual([]);
  });

  it("labels every 7th day and the last, never two labels side by side", () => {
    expect(xTickIndices(30)).toEqual([0, 7, 14, 21, 29]);
    expect(xTickIndices(29)).toEqual([0, 7, 14, 21, 28]);
    expect(xTickIndices(8)).toEqual([0, 7]);
    expect(xTickIndices(1)).toEqual([0]);
    expect(xTickIndices(0)).toEqual([]);
  });
});

describe("step line", () => {
  it("holds each value until the next point, as drawn on the elements board", () => {
    expect(stepPath([34, 46, 58], [164.8, 160, 155.24])).toBe("M34.0,164.8 H46.0 V160.0 H58.0 V155.2");
  });

  it("closes the area along the baseline", () => {
    expect(stepAreaPath([34, 46], [100, 90], 184)).toBe("M34.0,100.0 H46.0 V90.0 V184.0 H34.0 Z");
    expect(stepPath([], [])).toBe("");
  });

  it("finds the nearest point to the pointer", () => {
    expect(nearestIndex([0, 10, 20], 14)).toBe(1);
    expect(nearestIndex([0, 10, 20], 16)).toBe(2);
    expect(nearestIndex([], 5)).toBe(-1);
  });

  it("keeps the point label inside the chart at both ends", () => {
    expect(clampCenter(36, 100, 34, 382)).toBe(84);
    expect(clampCenter(380, 100, 34, 382)).toBe(332);
    expect(clampCenter(200, 100, 34, 382)).toBe(200);
    expect(clampCenter(50, 400, 0, 300)).toBe(150);
  });
});

describe("funnel", () => {
  it("matches the latest-search funnel on the elements board (60, 42, 39, 24, 22)", () => {
    const g = funnelGeometry([60, 42, 39, 24, 22]);
    expect(g.map((s) => Math.round(s.heightPct * 10) / 10)).toEqual([80, 56, 52, 32, 29.3]);
    expect(g.map((s) => s.sideDropPct)).toEqual([30, 7.1, 38.5, 8.3, 35]);
    expect(g.map((s) => s.pctOfFirst)).toEqual([100, 70, 65, 40, 37]);
  });

  it("copes with an empty search", () => {
    expect(funnelGeometry([0, 0])).toEqual([
      { heightPct: 0, sideDropPct: 0, pctOfFirst: 0 },
      { heightPct: 0, sideDropPct: 35, pctOfFirst: 0 },
    ]);
  });

  it("rounds percentages and never divides by 0", () => {
    expect(percent(22, 60)).toBe(37);
    expect(percent(3, 0)).toBe(0);
  });
});

describe("dot matrix", () => {
  it("uses about 3 companies per dot for the weekday sample (busiest column holds 10 dots)", () => {
    const week = [22, 31, 26, 24, 19, 6, 4];
    const unit = dotUnit(Math.max(...week), 10);
    expect(unit).toBe(3);
    expect(week.map((v) => dotsFor(v, unit))).toEqual([7, 10, 9, 8, 6, 2, 1]);
  });

  it("gives any value above 0 at least one dot, and 0 none", () => {
    expect(dotsFor(1, 3)).toBe(1);
    expect(dotsFor(0, 3)).toBe(0);
    expect(dotUnit(0, 10)).toBe(1);
  });

  it("names every tied peak", () => {
    expect(peakIndices([22, 31, 26])).toEqual([1]);
    expect(peakIndices([5, 9, 1, 1, 9, 0, 0])).toEqual([1, 4]);
    expect(peakIndices([0, 0])).toEqual([]);
    expect(joinWords(["Tue", "Fri"])).toBe("Tue and Fri");
    expect(joinWords(["Mon", "Tue", "Fri"])).toBe("Mon, Tue and Fri");
    expect(joinWords(["Tue"])).toBe("Tue");
  });
});

describe("change chip", () => {
  it("shows the arrow and a whole percentage", () => {
    expect(changeOf(412, 358)).toMatchObject({ kind: "up", text: "▲ 15%", words: "up 15%" });
    expect(changeOf(960, 1043)).toMatchObject({ kind: "down", text: "▼ 8%", words: "down 8%" });
  });

  it('says "New" when the earlier value is 0 (contract activityChange pct null)', () => {
    expect(changeOf(3, 0)).toEqual({ kind: "new", pct: null, text: "New", words: "" });
  });

  it("shows no change for equal values, including both 0", () => {
    expect(changeOf(5, 5)).toMatchObject({ kind: "same", text: "0%", words: "no change" });
    expect(changeOf(0, 0)).toMatchObject({ kind: "same", text: "0%" });
  });

  it('shows "–" when a value is not known', () => {
    expect(changeOf(5, null)).toMatchObject({ kind: "unknown", text: "–" });
    expect(changeOf(undefined, 4)).toMatchObject({ kind: "unknown", text: "–" });
  });

  it("does not round a small change to 0", () => {
    expect(changeOf(1003, 1000)).toMatchObject({ kind: "up", text: "▲ <1%", words: "up less than 1%" });
  });

  it("formats counts with thousands separators", () => {
    expect(formatCount(1284)).toBe("1,284");
  });
});
