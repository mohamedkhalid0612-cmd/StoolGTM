/**
 * CR-012 Home dashboard contracts: the counts summary and the activity series (kickoff decisions 2, 5 and 6; G4-3; AC67).
 * Owner: coordinator. Workstreams import from here and request changes through the coordinator.
 *
 *   GET /api/dashboard/summary                                  -> DashboardSummary   all roles, own organisation only
 *   GET /api/dashboard/activity?from=&to=&group=&compare=&tz=   ActivityQuery -> ActivityResponse   all roles, own organisation only
 *
 * Activity reads only timestamps that are never rewritten (decision 2) and never the audit log (decision 3), so there is
 * no "status over time": StoolGTM keeps no history of company statuses.
 * Dates are local calendar days (YYYY-MM-DD) in the viewer's time zone `tz`; weeks start on Monday.
 */
import { z } from "zod";
import { LinkedinHomeNumbers } from "./linkedin";
import { OutreachNumbers } from "./outreach";
import { CompanyStatus } from "./status";

/** Longest range the activity route accepts, counting both ends (G4-3). */
export const ACTIVITY_MAX_DAYS = 366;

const Count = z.number().int().min(0);
const IsoDate = z.iso.date({ message: "Use a date like 2026-12-08" });

/** `day` or `week` (Monday to Sunday) buckets. The Home "Daily / Weekly" control. */
export const ActivityGroup = z.enum(["day", "week"]);
export type ActivityGroup = z.infer<typeof ActivityGroup>;

/**
 * What the range is compared with (G4-3). `previous_period`: the same number of days ending the day before `from` (default).
 * `previous_year`: the same calendar dates one year earlier (29 February becomes 28 February). `none`: no comparison.
 */
export const ActivityCompare = z.enum(["previous_period", "previous_year", "none"]);
export type ActivityCompare = z.infer<typeof ActivityCompare>;

/**
 * The counted events, each read from the business tables (decision 2):
 * - `companies_added`: `companies.created_at`, every new company record, including suppressed, held and existing-client records (Home choice C1).
 * - `imports_completed`: `import_jobs` with status completed, at `created_at` (an import finishes inside its request; the table keeps no finish time).
 * - `rows_accepted`: the accepted rows (`counts.accepted`) of those imports.
 * - `research_started`: `research_runs.created_at`, once per run (trying a failed run again reuses the run, so it is not counted again).
 * - `research_finished`: `research_runs.ended_at` of runs that ended with a result (`ResearchOutcome` in run.ts; a cancelled run is not
 *   counted) (Home choices R1 and L1). Trying a failed run again clears `ended_at` and sets a new one at the next end, so the database keeps
 *   only the latest end: each run is counted once, at its latest end.
 * - `discovery_runs`: `discovery_runs.created_at`, every company search started.
 * - `shortlists_confirmed`: `discovery_runs.confirmed_at`.
 * - `holds_placed`: `holds.placed_at` of holds placed by a person (reason MANUAL); automatic holds are not counted (Home choice H1).
 * - `holds_released`: `holds.released_at` of holds placed by a person (reason MANUAL); releases of automatic holds are not counted
 *   ("manual holds placed and released", decision 2).
 * - `offers_selected`: each time offers were chosen: one per selection (the one or two `offer_selections` rows that share a `selected_at`), not per row.
 * - `icp_versions_saved`: `icp_versions.created_at`.
 */
export const ACTIVITY_METRICS = [
  "companies_added",
  "imports_completed",
  "rows_accepted",
  "research_started",
  "research_finished",
  "discovery_runs",
  "shortlists_confirmed",
  "holds_placed",
  "holds_released",
  "offers_selected",
  "icp_versions_saved",
] as const;
export const ActivityMetric = z.enum(ACTIVITY_METRICS);
export type ActivityMetric = z.infer<typeof ActivityMetric>;

/** Days since 1970-01-01 for a valid YYYY-MM-DD date (calendar arithmetic only, no time zone; years 0–99 stay as written). */
export function dayNumber(isoDate: string): number {
  const [y, m, d] = isoDate.split("-").map(Number);
  const t = new Date(0);
  t.setUTCFullYear(y, m - 1, d);
  return Math.round(t.getTime() / 86_400_000);
}

/** Day of the week, Monday = 0 … Sunday = 6 (1970-01-01 was a Thursday). */
export function weekdayIndex(isoDate: string): number {
  return (((dayNumber(isoDate) + 3) % 7) + 7) % 7;
}

/** How many days a range holds, counting both ends ("2026-12-01" to "2026-12-07" is 7). */
export function daysInRange(from: string, to: string): number {
  return dayNumber(to) - dayNumber(from) + 1;
}

/** The date `days` days later (or earlier when negative). */
export function addDays(isoDate: string, days: number): string {
  const t = new Date((dayNumber(isoDate) + days) * 86_400_000);
  return `${String(t.getUTCFullYear()).padStart(4, "0")}-${String(t.getUTCMonth() + 1).padStart(2, "0")}-${String(t.getUTCDate()).padStart(2, "0")}`;
}

/** The same calendar date one year earlier; 29 February becomes 28 February. */
export function oneYearEarlier(isoDate: string): string {
  const [y, m, d] = isoDate.split("-");
  const day = m === "02" && d === "29" ? "28" : d;
  return `${String(Number(y) - 1).padStart(4, "0")}-${m}-${day}`;
}

/** The earlier period a range is compared with (G4-3), or null for `none`. The one rule for the route, the mock handler and the page. */
export function comparePeriod(from: string, to: string, compare: ActivityCompare): { from: string; to: string } | null {
  if (compare === "none") return null;
  if (compare === "previous_year") return { from: oneYearEarlier(from), to: oneYearEarlier(to) };
  return { from: addDays(from, -daysInRange(from, to)), to: addDays(from, -1) };
}

/** True for a time zone name the runtime knows, such as "Europe/London" or "Asia/Kathmandu". */
export function isTimeZone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat("en-GB", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

const validDate = (s: unknown): s is string => typeof s === "string" && IsoDate.safeParse(s).success;

/**
 * GET /api/dashboard/activity query. The page sends the viewer's time zone (`Intl.DateTimeFormat().resolvedOptions().timeZone`).
 * The default range (the last 30 days compared with the 30 days before) is chosen by the page, which knows today's date.
 */
export const ActivityQuery = z
  .object({
    from: IsoDate,
    to: IsoDate,
    group: ActivityGroup.default("day"),
    compare: ActivityCompare.default("previous_period"),
    tz: z.string().trim().min(1, "Send the time zone, for example Europe/London").max(64).refine(isTimeZone, "Unknown time zone. Use a name such as Europe/London"),
  })
  .refine((q) => !validDate(q.from) || !validDate(q.to) || q.from <= q.to, { message: "The end date must be on or after the start date", path: ["to"] })
  .refine((q) => !validDate(q.from) || !validDate(q.to) || q.from > q.to || daysInRange(q.from, q.to) <= ACTIVITY_MAX_DAYS, {
    message: `Choose a range of at most ${ACTIVITY_MAX_DAYS} days`,
    path: ["to"],
  });
export type ActivityQuery = z.infer<typeof ActivityQuery>;

/** One number per metric. Every metric is always present (0 when nothing happened). */
export const ActivityValues = z.record(ActivityMetric, Count);
export type ActivityValues = z.infer<typeof ActivityValues>;

export const ActivityBucket = z.object({
  /** First local day of the bucket. For weeks a Monday, or the range start when the range begins mid-week. */
  start: IsoDate,
  /** Last local day of the bucket, inclusive. For weeks a Sunday, or the range end when the range ends mid-week. */
  end: IsoDate,
  /** True when the bucket is cut short by the range (a week of fewer than 7 days) or holds today, which is not over yet. The chart marks it. */
  partial: z.boolean(),
  values: ActivityValues,
});
export type ActivityBucket = z.infer<typeof ActivityBucket>;

const sumOf = (xs: number[]): number => xs.reduce((a, b) => a + b, 0);

/**
 * One period: its range, the buckets that cover it end to end, the totals, and the totals per weekday.
 * A period holds at most ACTIVITY_MAX_DAYS + 1 days: the previous year of a 366-day range can hold one 29 February more.
 */
export const ActivityPeriod = z
  .object({
    from: IsoDate,
    to: IsoDate,
    buckets: z.array(ActivityBucket).min(1).max(ACTIVITY_MAX_DAYS + 1),
    totals: ActivityValues,
    /** Totals per local weekday, Monday first (Home "Companies added" dots, choice P1). */
    by_weekday: z.record(ActivityMetric, z.array(Count).length(7)),
  })
  .superRefine((p, ctx) => {
    const b = p.buckets;
    if (b.length === 0) return; // reported by min(1)
    if (daysInRange(p.from, p.to) > ACTIVITY_MAX_DAYS + 1) ctx.addIssue({ code: "custom", message: "A period holds at most 367 days", path: ["to"] });
    if (b[0].start !== p.from || b[b.length - 1].end !== p.to) ctx.addIssue({ code: "custom", message: "The buckets must start at `from` and end at `to`", path: ["buckets"] });
    for (let i = 0; i < b.length; i++) {
      if (b[i].start > b[i].end) ctx.addIssue({ code: "custom", message: "A bucket ends before it starts", path: ["buckets", i] });
      if (i > 0 && dayNumber(b[i].start) !== dayNumber(b[i - 1].end) + 1) ctx.addIssue({ code: "custom", message: "The buckets must follow each other without gaps or overlaps", path: ["buckets", i] });
    }
    for (const m of ACTIVITY_METRICS) {
      if (sumOf(b.map((x) => x.values[m])) !== p.totals[m]) ctx.addIssue({ code: "custom", message: `totals.${m} must equal the sum of the buckets`, path: ["totals", m] });
      if (sumOf(p.by_weekday[m]) !== p.totals[m]) ctx.addIssue({ code: "custom", message: `by_weekday.${m} must add up to totals.${m}`, path: ["by_weekday", m] });
    }
  });
export type ActivityPeriod = z.infer<typeof ActivityPeriod>;

/**
 * The change from the earlier period to this one. `pct` is null when the earlier value is 0 (the UI shows "New" when the
 * current value is above 0, and no change when both are 0). The UI decides the words and which direction is better.
 */
export const ActivityChange = z.object({
  diff: z.number().int(),
  pct: z.number().finite().nullable(),
});
export type ActivityChange = z.infer<typeof ActivityChange>;

/** The one rule for `ActivityChange`, shared by the route, the mock handler and the tests. */
export function activityChange(current: number, previous: number): ActivityChange {
  return { diff: current - previous, pct: previous === 0 ? null : ((current - previous) / previous) * 100 };
}

export const ActivityResponse = z
  .object({
    tz: z.string().min(1),
    group: ActivityGroup,
    compare: ActivityCompare,
    current: ActivityPeriod,
    /** Null when `compare` is none. */
    previous: ActivityPeriod.nullable(),
    /** Per metric, current totals against previous totals. Null when `compare` is none. */
    change: z.record(ActivityMetric, ActivityChange).nullable(),
    /** When the numbers were read. */
    as_of: z.iso.datetime({ offset: true }),
    /** Plain-words notes written by code, shown under the charts (for example when the earlier period starts before the organisation existed). */
    notes: z.array(z.string().min(1).max(300)).max(10).default([]),
  })
  .superRefine((r, ctx) => {
    for (const [name, p] of [["current", r.current], ["previous", r.previous]] as const) {
      if (!p) continue;
      p.buckets.forEach((b, i) => {
        const days = daysInRange(b.start, b.end);
        const path = [name, "buckets", i];
        if (r.group === "day" && days !== 1) ctx.addIssue({ code: "custom", message: "A day bucket holds exactly one day", path });
        if (r.group === "week") {
          const sameWeek = days >= 1 && days <= 7 && weekdayIndex(b.start) + days - 1 === weekdayIndex(b.end);
          if (!sameWeek) ctx.addIssue({ code: "custom", message: "A week bucket stays inside one Monday-to-Sunday week", path });
          if ((weekdayIndex(b.start) !== 0 && b.start !== p.from) || (weekdayIndex(b.end) !== 6 && b.end !== p.to)) {
            ctx.addIssue({ code: "custom", message: "Only the first and last week may be cut short, by the range", path });
          }
          if (days < 7 && !b.partial) ctx.addIssue({ code: "custom", message: "A week of fewer than 7 days is partial", path });
        }
      });
    }
    if (daysInRange(r.current.from, r.current.to) > ACTIVITY_MAX_DAYS) ctx.addIssue({ code: "custom", message: `The range holds at most ${ACTIVITY_MAX_DAYS} days`, path: ["current", "to"] });
    const want = comparePeriod(r.current.from, r.current.to, r.compare);
    if (want && r.previous && (r.previous.from !== want.from || r.previous.to !== want.to)) {
      ctx.addIssue({ code: "custom", message: "The earlier period does not follow comparePeriod", path: ["previous"] });
    }
    const none = r.compare === "none";
    if (none !== (r.previous === null)) ctx.addIssue({ code: "custom", message: "`previous` is null exactly when `compare` is none", path: ["previous"] });
    if (none !== (r.change === null)) ctx.addIssue({ code: "custom", message: "`change` is null exactly when `compare` is none", path: ["change"] });
    if (r.previous && r.change) {
      for (const m of ACTIVITY_METRICS) {
        const want = activityChange(r.current.totals[m], r.previous.totals[m]);
        const got = r.change[m];
        if (got.diff !== want.diff || (got.pct === null) !== (want.pct === null) || (got.pct !== null && want.pct !== null && Math.abs(got.pct - want.pct) > 1e-9)) {
          ctx.addIssue({ code: "custom", message: `change.${m} must follow activityChange(current, previous)`, path: ["change", m] });
        }
      }
    }
  });
export type ActivityResponse = z.infer<typeof ActivityResponse>;

/**
 * GET /api/dashboard/summary: today's counts for Home and Companies, in one call (decision 6). It replaces the per-status
 * count calls on Home (one per tile) and the 15 on Companies. No usage or cap numbers (those wait for M6 `/api/usage`).
 */
export const DashboardSummary = z
  .object({
    /** Every status is present, 0 when no company has it. */
    companies_by_status: z.record(CompanyStatus, Count),
    companies_total: Count,
    /** Holds not yet released (manual and automatic). */
    holds_open: Count,
    /** Research runs queued or running. */
    research_active: Count,
    /** CR-015, optional: the outreach numbers (absent in answers written before the outreach workspace; see outreach.ts). */
    outreach: OutreachNumbers.optional(),
    /** CR-016 phase E2, optional: the LinkedIn companion's numbers (see `LinkedinHomeNumbers`). */
    linkedin: LinkedinHomeNumbers.optional(),
    as_of: z.iso.datetime({ offset: true }),
  })
  .refine((s) => sumOf(Object.values(s.companies_by_status)) === s.companies_total, {
    message: "companies_total must equal the sum of companies_by_status",
    path: ["companies_total"],
  });
export type DashboardSummary = z.infer<typeof DashboardSummary>;
