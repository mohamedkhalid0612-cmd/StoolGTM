/**
 * Home date range and its place in the page address (CR-012 Home board "Date range open", page choices Home; kickoff
 * decision 5). Pure functions, no React: the DateRangeControl and the Home page both read and write the range here, so a
 * copied link keeps the dates.
 *
 *   ?from=2026-11-04&to=2026-12-03&compare=previous_period&group=day
 *
 * - Dates are local calendar days (YYYY-MM-DD) in the viewer's time zone, weeks start on Monday, a range holds at most 366 days.
 * - Nothing in the address means the default: the last 30 days compared with the 30 days before, grouped by day.
 * - A value that is missing or not valid falls back to its default; the page never shows an error for a hand-edited address.
 * - "Last 7 / 30 / 90 days" end today and count today as the last day; "This month" runs from the 1st to today.
 */
import { ACTIVITY_MAX_DAYS, ActivityCompare, ActivityGroup, addDays, comparePeriod, daysInRange, isTimeZone, weekdayIndex } from "@/lib/contracts/dashboard";

export type PresetId = "7d" | "30d" | "90d" | "month" | "custom";

export const RANGE_PRESETS: readonly { id: PresetId; label: string }[] = [
  { id: "7d", label: "Last 7 days" },
  { id: "30d", label: "Last 30 days" },
  { id: "90d", label: "Last 90 days" },
  { id: "month", label: "This month" },
  { id: "custom", label: "Custom dates" },
];

export const COMPARE_OPTIONS: readonly { value: ActivityCompare; label: string }[] = [
  { value: "previous_period", label: "Previous period" },
  { value: "previous_year", label: "Previous year" },
  { value: "none", label: "No comparison" },
];

export const GROUP_OPTIONS: readonly { value: ActivityGroup; label: string }[] = [
  { value: "day", label: "Daily" },
  { value: "week", label: "Weekly" },
];

export interface DateRange {
  from: string;
  to: string;
}

export interface DateRangeState extends DateRange {
  compare: ActivityCompare;
  group: ActivityGroup;
}

const ISO = /^\d{4}-\d{2}-\d{2}$/;
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"] as const;

/** True for a real calendar date written YYYY-MM-DD (so "2026-02-30" is not one). */
export function isIsoDate(s: unknown): s is string {
  if (typeof s !== "string" || !ISO.test(s)) return false;
  const [, m, d] = s.split("-").map(Number);
  if (m < 1 || m > 12 || d < 1 || d > 31) return false;
  return addDays(s, 0) === s;
}

/** The viewer's time zone name, or "UTC" when the runtime does not give a valid one. */
export function viewerTimeZone(): string {
  try {
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
    return tz && isTimeZone(tz) ? tz : "UTC";
  } catch {
    return "UTC";
  }
}

/** Today's calendar date in `tz` (a date, not a moment: 23:30 UTC is already tomorrow in Asia/Kolkata). */
export function localToday(tz: string, now: Date = new Date()): string {
  const parts = new Intl.DateTimeFormat("en-GB", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(now);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
  return `${get("year")}-${get("month")}-${get("day")}`;
}

/** The wall-clock time "10:42" of an instant in `tz` (24 hours). */
export function localTime(tz: string, instant: string | Date): string {
  const d = typeof instant === "string" ? new Date(instant) : instant;
  const parts = new Intl.DateTimeFormat("en-GB", { timeZone: tz, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(d);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? "00";
  return `${get("hour")}:${get("minute")}`;
}

/** First day of the month of `iso`. */
export function monthStart(iso: string): string {
  return `${iso.slice(0, 8)}01`;
}

/** The dates a preset stands for, counted back from today. "custom" has none (the person picks the dates). */
export function presetRange(id: Exclude<PresetId, "custom">, today: string): DateRange {
  if (id === "month") return { from: monthStart(today), to: today };
  const days = id === "7d" ? 7 : id === "30d" ? 30 : 90;
  return { from: addDays(today, -(days - 1)), to: today };
}

/** The default Home range: the last 30 days, compared with the 30 days before, by day. */
export function defaultRangeState(today: string): DateRangeState {
  return { ...presetRange("30d", today), compare: "previous_period", group: "day" };
}

/** Why a range cannot be used, in words, or null when it can. Used by the popover before it applies. */
export function rangeError(from: string, to: string): { field: "from" | "to"; message: string } | null {
  if (!isIsoDate(from)) return { field: "from", message: "Choose a start date." };
  if (!isIsoDate(to)) return { field: "to", message: "Choose an end date." };
  if (to < from) return { field: "to", message: "The end date must be on or after the start date." };
  if (daysInRange(from, to) > ACTIVITY_MAX_DAYS) return { field: "to", message: `Choose a range of at most ${ACTIVITY_MAX_DAYS} days.` };
  return null;
}

/** Reads the range from the address. Anything missing or not valid takes its default. */
export function parseRangeParams(params: { get(name: string): string | null }, today: string): DateRangeState {
  const base = defaultRangeState(today);
  const from = params.get("from");
  const to = params.get("to");
  const compare = ActivityCompare.safeParse(params.get("compare"));
  const group = ActivityGroup.safeParse(params.get("group"));
  const validRange = isIsoDate(from) && isIsoDate(to) && rangeError(from, to) === null;
  return {
    from: validRange ? from : base.from,
    to: validRange ? to : base.to,
    compare: compare.success ? compare.data : base.compare,
    group: group.success ? group.data : base.group,
  };
}

/** The address query for a range: the other parameters of the page stay as they are. */
export function writeRangeParams(current: URLSearchParams | string, state: DateRangeState): URLSearchParams {
  const next = new URLSearchParams(typeof current === "string" ? current : current.toString());
  next.set("from", state.from);
  next.set("to", state.to);
  next.set("compare", state.compare);
  next.set("group", state.group);
  return next;
}

/** Which preset the dates are, or "custom". Relative presets only match when they end today. */
export function presetFor(range: DateRange, today: string): PresetId {
  for (const p of RANGE_PRESETS) {
    if (p.id === "custom") continue;
    const want = presetRange(p.id, today);
    if (want.from === range.from && want.to === range.to) return p.id;
  }
  return "custom";
}

/** "4 Nov". */
export function shortDay(iso: string): string {
  const [, m, d] = iso.split("-").map(Number);
  return `${d} ${MONTHS[m - 1]}`;
}

/** "4 Nov 2025". */
export function longDay(iso: string): string {
  return `${shortDay(iso)} ${iso.slice(0, 4)}`;
}

/** "4 Nov – 3 Dec". Years are added when the range is not in the current year or crosses a year ("30 Dec 2025 – 28 Jan 2026"). */
export function formatRange(range: DateRange, today: string): string {
  const crosses = range.from.slice(0, 4) !== range.to.slice(0, 4);
  const other = range.to.slice(0, 4) !== today.slice(0, 4);
  return crosses || other ? `${longDay(range.from)} – ${longDay(range.to)}` : `${shortDay(range.from)} – ${shortDay(range.to)}`;
}

/** "Last 30 days" for a preset's dates, otherwise the dates ("4 Nov – 3 Dec"): the single button on phones. */
export function rangeButtonWords(range: DateRange, today: string): string {
  const id = presetFor(range, today);
  const preset = RANGE_PRESETS.find((p) => p.id === id);
  return id !== "custom" && preset ? preset.label : formatRange(range, today);
}

/** The compared period's dates for the page, or null for "No comparison". The same rule as the route (contract `comparePeriod`). */
export function comparedRange(state: DateRangeState): DateRange | null {
  return comparePeriod(state.from, state.to, state.compare);
}

/** The first day of the Monday-to-Sunday week that holds `iso`. */
export function weekStart(iso: string): string {
  return addDays(iso, -weekdayIndex(iso));
}
