/**
 * Pure geometry and wording helpers for the CR-012 charts (components/ui/charts, Kpi). No DOM, no React: every chart
 * computes its shapes here so the numbers are unit-tested (chart-geometry.test.ts).
 *
 *   niceScale(25)                 -> { top: 30, step: 10, ticks: [0, 10, 20, 30] }     y axis of the step line
 *   xTickIndices(30)              -> [0, 7, 14, 21, 29]                                 which days get a label
 *   stepPath(xs, ys)              -> "M34.0,164.8 H46.0 V160.0 …"                       SVG step line (elements board F)
 *   funnelGeometry([60, 42, …])   -> [{ heightPct: 80, sideDropPct: 30, pctOfFirst: 100 }, …]
 *   dotUnit(31, 10)               -> 3      each dot is about 3 (rounded), so the busiest column fits
 *   peakIndices([22, 31, 26])     -> [1]    ties all count ("Peak: Tue and Fri", Home choice P1)
 *   changeOf(412, 358)            -> { kind: "up", pct: 15.08…, text: "▲ 15%" }        the change chip
 */

const r1 = (n: number): string => (Math.round(n * 10) / 10).toFixed(1);

/** Rounds `value` up to 1, 2, 2.5, 5 or 10 times a power of ten. */
export function niceStep(value: number): number {
  if (!(value > 0)) return 1;
  const pow = 10 ** Math.floor(Math.log10(value));
  const f = value / pow;
  const nice = f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10;
  return nice * pow;
}

/** A y axis from 0 with `intervals` equal steps whose top is at least `max` (the boards draw 0, 10, 20, 30). Whole steps only. */
export function niceScale(max: number, intervals = 3): { top: number; step: number; ticks: number[] } {
  const step = Math.max(1, Math.ceil(niceStep(Math.max(0, max) / intervals)));
  const top = step * intervals;
  return { top, step, ticks: Array.from({ length: intervals + 1 }, (_, i) => i * step) };
}

/** Maps a value in [d0, d1] onto [r0, r1]. A zero-width domain maps everything to r0. */
export function linearScale(d0: number, d1: number, r0: number, r1: number): (v: number) => number {
  const span = d1 - d0;
  return (v) => (span === 0 ? r0 : r0 + ((v - d0) / span) * (r1 - r0));
}

/** Evenly spaced x positions for `n` points from `left` to `right` (one point sits at `left`). */
export function pointXs(n: number, left: number, right: number): number[] {
  if (n <= 0) return [];
  if (n === 1) return [left];
  const step = (right - left) / (n - 1);
  return Array.from({ length: n }, (_, i) => left + i * step);
}

/**
 * Which points get an x-axis label: every `every`-th from the first, and always the last. An inner label closer than half a
 * period to the last is dropped so the two never collide (30 days: 4 Nov, 11 Nov, 18 Nov, 25 Nov, 3 Dec).
 */
export function xTickIndices(n: number, every = 7): number[] {
  if (n <= 0) return [];
  if (n === 1) return [0];
  const last = n - 1;
  const out: number[] = [];
  for (let i = 0; i < last; i += every) if (i === 0 || last - i >= every / 2) out.push(i);
  out.push(last);
  return out;
}

/**
 * SVG step line through (xs[i], ys[i]): each value holds until the next point, then the line steps to the next value
 * ("M x0,y0 H x1 V y1 H x2 V y2 …", as drawn on the elements board).
 */
export function stepPath(xs: readonly number[], ys: readonly number[]): string {
  if (xs.length === 0) return "";
  let d = `M${r1(xs[0])},${r1(ys[0])}`;
  for (let i = 1; i < xs.length; i++) d += ` H${r1(xs[i])} V${r1(ys[i])}`;
  return d;
}

/** The area under a step line, closed along `baseline` (the striped fill). */
export function stepAreaPath(xs: readonly number[], ys: readonly number[], baseline: number): string {
  if (xs.length === 0) return "";
  return `${stepPath(xs, ys)} V${r1(baseline)} H${r1(xs[0])} Z`;
}

/** Index of the x position nearest to `x` (pointer tracking). -1 for no points. */
export function nearestIndex(xs: readonly number[], x: number): number {
  let best = -1;
  let dist = Infinity;
  xs.forEach((v, i) => {
    const d = Math.abs(v - x);
    if (d < dist) {
      dist = d;
      best = i;
    }
  });
  return best;
}

/** Rough width of a one-line SVG label (Inter, tabular figures), used to size the highlighted point's pill. */
export function textWidth(text: string, fontSize = 12.5): number {
  return Math.ceil(text.length * fontSize * 0.56);
}

/** Keeps a label of `width` centred on `x` inside [left, right] (edge flip for the pill at the first and last days). */
export function clampCenter(x: number, width: number, left: number, right: number): number {
  const half = width / 2;
  if (right - left <= width) return (left + right) / 2;
  return Math.min(Math.max(x, left + half), right - half);
}

/** Whole-number percentage of `part` in `whole`; 0 when `whole` is 0. */
export function percent(part: number, whole: number): number {
  return whole > 0 ? Math.round((part / whole) * 100) : 0;
}

export interface FunnelStepGeometry {
  /** Height of the front face, in % of the plot (the largest step is 80%, leaving room for the marker and the label). */
  heightPct: number;
  /** How far the side face drops at its right edge, in % of the bar: the share lost before the next step (35% for the last). */
  sideDropPct: number;
  /** This step as a whole-number % of the first step ("37% of search results"). */
  pctOfFirst: number;
}

/** Shapes of the funnel columns (elements board F, Find companies choice F1). */
export function funnelGeometry(counts: readonly number[], lastDropPct = 35): FunnelStepGeometry[] {
  const max = Math.max(0, ...counts);
  const first = counts[0] ?? 0;
  return counts.map((c, i) => {
    const next = counts[i + 1];
    const sideDropPct = next === undefined ? lastDropPct : c > 0 ? Math.max(0, Math.min(100, (1 - next / c) * 100)) : 0;
    return {
      heightPct: max > 0 ? (c / max) * 80 : 0,
      sideDropPct: Math.round(sideDropPct * 10) / 10,
      pctOfFirst: percent(c, first),
    };
  });
}

/**
 * Companies per dot: the smallest whole number for which the busiest column needs at most `capacity` dots (rounded), so
 * every column fits ("Each dot is about 3 companies (rounded)").
 */
export function dotUnit(max: number, capacity: number): number {
  if (!(max > 0) || capacity < 1) return 1;
  let unit = 1;
  while (Math.round(max / unit) > capacity) unit++;
  return unit;
}

/** Dots for one value: rounded, and at least one dot for any value above 0 so a busy-but-small day never looks empty. */
export function dotsFor(value: number, unit: number): number {
  if (!(value > 0)) return 0;
  return Math.max(1, Math.round(value / unit));
}

/** Indices of the highest value; every tied value counts. None when every value is 0. */
export function peakIndices(values: readonly number[]): number[] {
  const max = Math.max(0, ...values);
  if (max === 0) return [];
  return values.flatMap((v, i) => (v === max ? [i] : []));
}

/** "Tue", "Tue and Fri", "Mon, Tue and Fri". */
export function joinWords(words: readonly string[]): string {
  if (words.length <= 1) return words[0] ?? "";
  return `${words.slice(0, -1).join(", ")} and ${words[words.length - 1]}`;
}

export type ChangeKind = "up" | "down" | "same" | "new" | "unknown";

export interface Change {
  kind: ChangeKind;
  /** Signed % change, null for "new" and "unknown". */
  pct: number | null;
  /** What the chip shows: "▲ 15%", "▼ 8%", "0%", "New" or "–". */
  text: string;
  /** The size of the change in words, for screen readers: "up 15%", "down 8%", "no change". Empty for "new" and "unknown". */
  words: string;
}

/**
 * The change from `previous` to `current` for a change chip (elements board E, design-direction §2.2). "New" when the earlier
 * value is 0 and this one is above 0 (contract `activityChange`: pct null); "–" when the earlier value is not known; a whole
 * percentage otherwise ("<1%" for a change that rounds to 0).
 */
export function changeOf(current: number | null | undefined, previous: number | null | undefined): Change {
  if (current == null || previous == null || !Number.isFinite(current) || !Number.isFinite(previous)) {
    return { kind: "unknown", pct: null, text: "–", words: "" };
  }
  if (previous === 0) {
    return current > 0 ? { kind: "new", pct: null, text: "New", words: "" } : { kind: "same", pct: 0, text: "0%", words: "no change" };
  }
  const pct = ((current - previous) / previous) * 100;
  if (pct === 0) return { kind: "same", pct: 0, text: "0%", words: "no change" };
  const abs = Math.abs(pct);
  const size = abs < 1 ? "<1%" : `${Math.round(abs)}%`;
  const sizeWords = abs < 1 ? "less than 1%" : `${Math.round(abs)}%`;
  return pct > 0
    ? { kind: "up", pct, text: `▲ ${size}`, words: `up ${sizeWords}` }
    : { kind: "down", pct, text: `▼ ${size}`, words: `down ${sizeWords}` };
}

/** Formats a count the way the boards do: "1,284". */
export function formatCount(n: number): string {
  return n.toLocaleString("en-GB");
}
