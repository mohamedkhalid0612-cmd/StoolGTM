/**
 * CR-012 Home activity, pure rules (kickoff decisions 2 and 5, plan 4.2, AC67). No I/O and no clock: the service passes `now`.
 *
 * - Dates are local calendar days (YYYY-MM-DD) in the viewer's time zone, read with `Intl.DateTimeFormat.formatToParts`.
 * - Weeks run Monday to Sunday. A bucket is `partial` when the range cuts a week short or when it holds today (not over yet).
 * - The store reads each table through a UTC window padded so that every UTC offset from -12 h to +14 h is covered; the local
 *   date of every row then decides the bucket, so a row at 23:30 UTC can belong to the next local day.
 * - Only timestamps that are never rewritten are counted (decision 2), with the P-45 rules: a retried research run counts once,
 *   at its latest `ended_at`; one offer selection (the rows that share a `selected_at`) counts once; only holds placed by a person.
 */
import {
  ACTIVITY_METRICS,
  ResearchOutcome,
  activityChange,
  addDays,
  comparePeriod,
  dayNumber,
  daysInRange,
  weekdayIndex,
  type ActivityBucket,
  type ActivityChange,
  type ActivityCompare,
  type ActivityGroup,
  type ActivityMetric,
  type ActivityPeriod,
  type ActivityQuery,
  type ActivityResponse,
  type ActivityValues,
} from "@/lib/contracts";

const HOUR_MS = 3_600_000;
const DAY_MS = 86_400_000;
/** The furthest a local day can start before UTC midnight (UTC+14, Pacific/Kiritimati) and end after it (UTC-12, Etc/GMT+12). */
const MAX_AHEAD_MS = 14 * HOUR_MS;
const MAX_BEHIND_MS = 12 * HOUR_MS;

/** A range of local dates, both ends included. */
export interface DateRange {
  from: string;
  to: string;
}

/** One counted event: `n` of `metric` at the instant `at` (`rows_accepted` adds the import's accepted rows; every other metric adds 1). */
export interface ActivityEvent {
  metric: ActivityMetric;
  at: string;
  n: number;
}

/**
 * What the store reads for one fetch window: each list holds the rows whose OWN timestamp lies inside the window
 * (`since` included, `until` excluded), for the organisation only. The rules below decide what counts.
 */
export interface ActivitySources {
  /** `companies.created_at`. */
  companiesCreated: string[];
  /** `import_jobs` at `created_at`, with the job status and `counts.accepted`. */
  imports: { at: string; status: string; accepted: number }[];
  /** `research_runs.created_at`. */
  researchCreated: string[];
  /** `research_runs.ended_at` (only runs that have one), with the run's status. */
  researchEnded: { at: string; status: string }[];
  /** `discovery_runs.created_at`. */
  discoveryCreated: string[];
  /** `discovery_runs.confirmed_at` (only confirmed runs). */
  discoveryConfirmed: string[];
  /** `holds.placed_at`, with the hold reason. */
  holdsPlaced: { at: string; reason: string }[];
  /** `holds.released_at` (only released holds), with the hold reason. */
  holdsReleased: { at: string; reason: string }[];
  /** `offer_selections.selected_at`, one entry per row. */
  offerSelections: string[];
  /** `icp_versions.created_at`. */
  icpVersionsCreated: string[];
}

export function emptySources(): ActivitySources {
  return {
    companiesCreated: [],
    imports: [],
    researchCreated: [],
    researchEnded: [],
    discoveryCreated: [],
    discoveryConfirmed: [],
    holdsPlaced: [],
    holdsReleased: [],
    offerSelections: [],
    icpVersionsCreated: [],
  };
}

const OUTCOMES: readonly string[] = ResearchOutcome.options;

/** The contract's metric rules (`ACTIVITY_METRICS` in lib/contracts/dashboard.ts) applied to the rows of one window. */
export function activityEvents(src: ActivitySources): ActivityEvent[] {
  const out: ActivityEvent[] = [];
  const one = (metric: ActivityMetric) => (at: string) => out.push({ metric, at, n: 1 });
  src.companiesCreated.forEach(one("companies_added"));
  for (const job of src.imports) {
    if (job.status !== "completed") continue;
    out.push({ metric: "imports_completed", at: job.at, n: 1 });
    if (Number.isInteger(job.accepted) && job.accepted > 0) out.push({ metric: "rows_accepted", at: job.at, n: job.accepted });
  }
  src.researchCreated.forEach(one("research_started"));
  // A run keeps one `ended_at` (a retry clears it and the next end sets it again), so each run counts once, at its latest end.
  // A cancelled run ended without a result and is not counted.
  for (const r of src.researchEnded) if (OUTCOMES.includes(r.status)) out.push({ metric: "research_finished", at: r.at, n: 1 });
  src.discoveryCreated.forEach(one("discovery_runs"));
  src.discoveryConfirmed.forEach(one("shortlists_confirmed"));
  // Holds placed by a person only (reason MANUAL); automatic import holds, and their releases, are left out (Home choice H1, P-45).
  for (const h of src.holdsPlaced) if (h.reason === "MANUAL") out.push({ metric: "holds_placed", at: h.at, n: 1 });
  for (const h of src.holdsReleased) if (h.reason === "MANUAL") out.push({ metric: "holds_released", at: h.at, n: 1 });
  // Choosing offers writes the one or two rows of a selection with ONE shared `selected_at`: count each selection once.
  [...new Set(src.offerSelections)].forEach(one("offers_selected"));
  src.icpVersionsCreated.forEach(one("icp_versions_saved"));
  return out;
}

const formatters = new Map<string, Intl.DateTimeFormat>();

function formatterFor(tz: string): Intl.DateTimeFormat {
  let f = formatters.get(tz);
  if (!f) {
    if (formatters.size >= 200) formatters.clear(); // time zone names come from requests: keep the cache bounded
    f = new Intl.DateTimeFormat("en-US", { timeZone: tz, calendar: "gregory", numberingSystem: "latn", year: "numeric", month: "2-digit", day: "2-digit" });
    formatters.set(tz, f);
  }
  return f;
}

/** The local calendar date (YYYY-MM-DD) of an instant in the time zone `tz`. Throws a RangeError for an unknown zone or an invalid instant. */
export function localDate(at: string | number | Date, tz: string): string {
  const parts = formatterFor(tz).formatToParts(at instanceof Date ? at : new Date(at));
  const part = (type: Intl.DateTimeFormatPartTypes) => parts.find((p) => p.type === type)?.value ?? "";
  return `${part("year").padStart(4, "0")}-${part("month")}-${part("day")}`;
}

/** The buckets that cover a range end to end: one per day, or Monday-to-Sunday weeks cut by the range ends. */
export function bucketsFor(from: string, to: string, group: ActivityGroup, today: string | null): Omit<ActivityBucket, "values">[] {
  const out: Omit<ActivityBucket, "values">[] = [];
  for (let start = from; start <= to; ) {
    const sunday = addDays(start, 6 - weekdayIndex(start));
    const end = group === "day" ? start : sunday < to ? sunday : to;
    const cutShort = group === "week" && daysInRange(start, end) < 7;
    const holdsToday = today !== null && start <= today && today <= end;
    out.push({ start, end, partial: cutShort || holdsToday });
    start = addDays(end, 1);
  }
  return out;
}

/** The range asked for and the earlier period it is compared with (`comparePeriod`, the contract's one rule), or null for `none`. */
export function compareRange(from: string, to: string, compare: ActivityCompare): { current: DateRange; previous: DateRange | null } {
  return { current: { from, to }, previous: comparePeriod(from, to, compare) };
}

// The instants a database timestamp can hold in ISO form (years 0001 to 9999): a window outside them is clamped, never sent as "+010000-…".
const MIN_MS = new Date(0).setUTCFullYear(1, 0, 1);
const MAX_MS = new Date(0).setUTCFullYear(9999, 11, 31) + DAY_MS - 1;
const iso = (ms: number) => new Date(Math.min(MAX_MS, Math.max(MIN_MS, ms))).toISOString();

/**
 * The UTC window to read for a range of local dates: from the earliest instant any local day `from` can start (UTC+14) to the
 * latest instant any local day `to` can end (UTC-12). `since` is included, `until` excluded.
 */
export function fetchWindow(range: DateRange): { since: string; until: string } {
  return {
    since: iso(dayNumber(range.from) * DAY_MS - MAX_AHEAD_MS),
    until: iso((dayNumber(range.to) + 1) * DAY_MS + MAX_BEHIND_MS),
  };
}

function zeroValues(): ActivityValues {
  return Object.fromEntries(ACTIVITY_METRICS.map((m) => [m, 0])) as ActivityValues;
}

/** One period: its buckets, totals and totals per local weekday (Monday first), from the events of its fetch window. */
export function buildPeriod(range: DateRange, group: ActivityGroup, tz: string, events: ActivityEvent[], today: string | null): ActivityPeriod {
  const buckets: ActivityBucket[] = bucketsFor(range.from, range.to, group, today).map((b) => ({ ...b, values: zeroValues() }));
  const first = dayNumber(range.from);
  const bucketOfDay: number[] = [];
  buckets.forEach((b, i) => {
    for (let d = dayNumber(b.start); d <= dayNumber(b.end); d++) bucketOfDay[d - first] = i;
  });
  const totals = zeroValues();
  const byWeekday = Object.fromEntries(ACTIVITY_METRICS.map((m) => [m, [0, 0, 0, 0, 0, 0, 0]])) as Record<ActivityMetric, number[]>;
  for (const e of events) {
    const ms = Date.parse(e.at);
    if (!Number.isFinite(ms) || !Number.isInteger(e.n) || e.n <= 0) continue;
    const day = localDate(ms, tz);
    if (day < range.from || day > range.to) continue; // inside the padded window but another local day
    buckets[bucketOfDay[dayNumber(day) - first]].values[e.metric] += e.n;
    totals[e.metric] += e.n;
    byWeekday[e.metric][weekdayIndex(day)] += e.n;
  }
  return { from: range.from, to: range.to, buckets, totals, by_weekday: byWeekday };
}

/**
 * The activity response for a query: the current period, the earlier one (when compared) and the change per metric
 * (`pct` null when the earlier value is 0). `previous` must be given exactly when the query compares.
 */
export function buildActivity(input: { query: ActivityQuery; current: ActivityEvent[]; previous: ActivityEvent[] | null; now: Date }): ActivityResponse {
  const { query, now } = input;
  const ranges = compareRange(query.from, query.to, query.compare);
  const today = localDate(now, query.tz);
  const current = buildPeriod(ranges.current, query.group, query.tz, input.current, today);
  const previous = ranges.previous ? buildPeriod(ranges.previous, query.group, query.tz, input.previous ?? [], today) : null;
  const change = previous
    ? (Object.fromEntries(ACTIVITY_METRICS.map((m) => [m, activityChange(current.totals[m], previous.totals[m])])) as Record<ActivityMetric, ActivityChange>)
    : null;
  return { tz: query.tz, group: query.group, compare: query.compare, current, previous, change, as_of: now.toISOString(), notes: [] };
}
