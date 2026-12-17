/**
 * The cap numbers of one organization and the usage view built from them (Milestone 6, FR-CAP-1 to FR-CAP-3). Pure: no database, no network.
 *
 * One helper reads every limit, so a person's request, the Autopilot and the usage screen all see the same numbers. The defaults are `CAP_DEFAULTS` (lib/contracts/governance.ts).
 * An organization may carry its own numbers in `organizations.caps` (the column that already exists); a missing or wrong value falls back to the default. The two
 * research limits keep the rules of `readCaps` in lib/domain/run.ts.
 *
 * Privacy rule: numbers and fixed words only. Nothing here holds a name, a link, an address or a text.
 */
import { CAP_DEFAULTS, CAP_METRICS, capStateOf, type CapMetric, type CapState, type UsageLine, type UsageView } from "@/lib/contracts/governance";
import { readCaps, usagePeriod } from "./run";

/** The limit of every metric for one organization. */
export type OrgCaps = Record<CapMetric, number>;

/** The key of each metric inside the `organizations.caps` column. */
export const CAP_COLUMN_KEY: Readonly<Record<CapMetric, string>> = {
  research_runs: "research_runs_per_month",
  drafts: "drafts_per_month",
  import_rows: "rows_per_import",
  active_companies: "active_companies",
  pages_per_company: "pages_per_company",
};

const CEILING = 1_000_000;

/** Reads the `organizations.caps` value defensively: a missing, negative or wrong-typed number falls back to the default. */
export function capsOf(raw: unknown): OrgCaps {
  const o = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const num = (metric: CapMetric): number => {
    const v = o[CAP_COLUMN_KEY[metric]];
    return typeof v === "number" && Number.isFinite(v) && v >= 0 ? Math.min(Math.floor(v), CEILING) : CAP_DEFAULTS[metric];
  };
  const research = readCaps(raw); // the same rules the research start has always used
  return {
    research_runs: research.research_runs_per_month,
    drafts: num("drafts"),
    import_rows: num("import_rows"),
    active_companies: num("active_companies"),
    pages_per_company: research.pages_per_company,
  };
}

/** True when `adding` more units still fit: a cap of 0 never has room, and a unit that would pass the limit is refused. */
export const hasRoom = (used: number, limit: number, adding = 1): boolean => limit > 0 && used + adding <= limit;

/** The calendar day (UTC) a refusal is recorded for: `YYYY-MM-DD`. One audit row is written per organization, metric and day. */
export const capDay = (at: Date): string => at.toISOString().slice(0, 10);

const EXPLAIN: Readonly<Record<CapMetric, string>> = {
  research_runs: "Research runs started this month. Each run reads one company's website.",
  drafts: "Drafts written this month, by people or by Autopilot. Every new draft counts; a person's edit of a draft does not.",
  import_rows: "The most companies one import file may hold.",
  active_companies: "Companies saved in your organization.",
  pages_per_company: "The most pages one research run reads for a single company.",
};

const MONTHLY: readonly CapMetric[] = ["research_runs", "drafts"];

/** One line of the usage view. The sentence is fixed text plus, at 80% or more, one more fixed sentence. */
export function usageLine(metric: CapMetric, used: number, limit: number): UsageLine {
  const state: CapState = capStateOf(used, limit);
  const reset = MONTHLY.includes(metric) ? "until next month or until the limit is raised" : "until the limit is raised";
  const tail = state === "REACHED" ? ` The limit is reached, so new work is refused ${reset}.` : state === "WARNING" ? ` You have used ${percentUsed(used, limit)}% of it.` : "";
  return { metric, used, limit, state, explanation: `${EXPLAIN[metric]}${tail}` };
}

/**
 * The usage view. `import_rows` and `pages_per_company` are limits of one file or one run, not running totals, so their `used` is 0 and they are always OK
 * (a file or a run that is too big is refused when it starts).
 */
export function buildUsageView(now: Date, used: Partial<Record<CapMetric, number>>, caps: OrgCaps): UsageView {
  return { period: usagePeriod(now), lines: CAP_METRICS.map((m) => usageLine(m, used[m] ?? 0, caps[m])) };
}

/** Share used, as a whole percent, for a banner. 0 when the limit is 0. */
export const percentUsed = (used: number, limit: number): number => (limit <= 0 ? 0 : Math.floor((used / limit) * 100));
