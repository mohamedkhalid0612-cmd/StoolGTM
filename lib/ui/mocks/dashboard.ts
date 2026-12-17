/**
 * Mock Home routes (CR-012), following lib/contracts/dashboard.ts and lib/contracts/insights.ts:
 *   GET  /api/dashboard/summary          today's counts by status, from the mock companies
 *   GET  /api/dashboard/activity         dated activity rows from a fixed-seed generator (90 days back from today), bucketed like the real route
 *   GET  /api/insights/ask               questions used in the last 24 hours
 *   POST /api/insights/ask               an answer written by code from the mock counts (provider "mock"), or 202 for a question with [slow]
 *   GET  /api/insights/ask/:taskId       the development-queue task (answers on the third poll)
 * Nothing here is random: the same day and the same profile always give the same numbers, so a screenshot can be repeated.
 * The real counts and the real AI come from WS-BE and WS-AI behind these routes; this mock only imitates their SHAPE.
 *
 * Test words in a free question (mock only): "[slow]" answers 202 and the queue, "[rules]" answers with source "rules", "[error]" answers 503.
 * Seeds (`?mock-seed=`, applied only when the mock state is empty): activity, activity-sparse, activity-spike, activity-empty.
 */
import { delay, http, HttpResponse } from "msw";
import {
  ACTIVITY_METRICS,
  ActivityQuery,
  activityChange,
  addDays,
  comparePeriod,
  dayNumber,
  daysInRange,
  weekdayIndex,
  type ActivityBucket,
  type ActivityMetric,
  type ActivityPeriod,
  type ActivityResponse,
  type ActivityValues,
  type DashboardSummary,
} from "@/lib/contracts/dashboard";
import { DISCOVERY_RUNS_PER_DAY } from "@/lib/contracts/discovery";
import { isIcpComplete } from "@/lib/contracts/icp";
import {
  AskInsightInput,
  FACT_IDS,
  INSIGHTS_PROMPT_VERSION,
  INSIGHT_ASKS_PER_DAY,
  INSIGHT_STEPS_MAX,
  insightActionAllowed,
  type FactId,
  type FactSheet,
  type FactUnit,
  type FactValues,
  type InsightAction,
  type InsightAnswer,
  type InsightFact,
  type InsightPreset,
} from "@/lib/contracts/insights";
import { CompanyStatus, type Role } from "@/lib/contracts/status";
import type { CompanyDetail } from "@/lib/contracts/company";
import { localToday, shortDay } from "../date-range";
import { seedM4b } from "./discovery";
import { linkedinNumbers } from "./linkedin";
import { outreachNumbers } from "./outreach";
import type { MockDb } from "./state";

type Fail = (status: number, code: never, message: string, fields?: Record<string, string>) => Response;
type Guard = (adminOnly: boolean) => Response | null;

export type ActivityProfile = "busy" | "sparse" | "spike" | "empty";

/** The generator holds this many days of rows, ending today. Earlier days are 0 (a range further back shows "New"). */
export const MOCK_ACTIVITY_DAYS = 90;
const DAY_MS = 24 * 60 * 60 * 1000;
/** How much of today's work is done at the time of the read: today is not over, so its bucket is partial. */
const TODAY_SHARE = 0.5;

// ---- The fixed-seed generator ----

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A number in [0, 1) that depends only on the day and a salt. */
const unit = (day: number, salt: number): number => mulberry32(day * 7919 + salt * 104729 + 17)();

const zeros = (): ActivityValues => Object.fromEntries(ACTIVITY_METRICS.map((m) => [m, 0])) as ActivityValues;

/** What happened on one local day, for one profile. `today` decides which days exist (the last MOCK_ACTIVITY_DAYS, none in the future). */
export function dayValues(date: string, today: string, profile: ActivityProfile): ActivityValues {
  const out = zeros();
  const age = dayNumber(today) - dayNumber(date);
  if (profile === "empty" || age < 0 || age >= MOCK_ACTIVITY_DAYS) return out;
  const d = dayNumber(date);
  const w = weekdayIndex(date);
  const weekday = w < 5;
  const r = (salt: number) => unit(d, salt);
  const set = (m: ActivityMetric, v: number) => {
    out[m] = Math.max(0, Math.round(v));
  };

  if (profile === "sparse") {
    const some = (m: ActivityMetric, salt: number, top: number) => set(m, weekday && r(salt) > 0.86 ? 1 + Math.floor(r(salt + 50) * top) : 0);
    some("companies_added", 1, 8);
    some("research_finished", 2, 2);
    some("research_started", 3, 2);
    some("imports_completed", 4, 0);
    some("holds_placed", 5, 0);
    some("discovery_runs", 6, 0);
    out.rows_accepted = out.imports_completed > 0 ? out.companies_added : 0;
  } else {
    // The research line rises over the 90 days; companies arrive in batches that peak on Tuesday; weekends are quiet.
    const rise = 3 + (15 * (MOCK_ACTIVITY_DAYS - 1 - age)) / (MOCK_ACTIVITY_DAYS - 1);
    const weekdayFactor = w === 5 ? 0.2 : w === 6 ? 0.1 : w === 4 ? 0.8 : 1;
    const noise = 0.6 + 0.8 * r(1);
    const spike = profile === "spike";
    set("research_finished", spike ? (r(2) > 0.5 && weekday ? 1 + Math.floor(r(3) * 5) : 0) : rise * weekdayFactor * noise);
    set("research_started", spike ? (r(4) > 0.5 && weekday ? 1 + Math.floor(r(5) * 5) : 0) : rise * weekdayFactor * (0.6 + 0.8 * r(6)));
    set("companies_added", spike ? (weekday && r(7) > 0.7 ? 1 + Math.floor(r(8) * 6) : 0) : w === 1 ? 20 + r(7) * 14 : w === 4 ? r(8) * 8 : weekday ? r(9) * 6 : 0);
    set("imports_completed", w === 1 && r(10) > 0.25 && !spike ? 1 : 0);
    out.rows_accepted = out.imports_completed > 0 ? Math.round(out.companies_added * 0.88) : 0;
    set("discovery_runs", weekday && r(11) > 0.6 ? 1 + (r(12) > 0.9 ? 1 : 0) : 0);
    out.shortlists_confirmed = out.discovery_runs > 0 && r(13) > 0.5 ? 1 : 0;
    set("holds_placed", weekday && r(14) > 0.88 ? 1 + Math.floor(r(15) * 2) : 0);
    out.holds_released = out.holds_placed > 0 && r(16) > 0.5 ? 1 : 0;
    out.offers_selected = weekday && r(17) > 0.96 ? 1 : 0;
    out.icp_versions_saved = weekday && r(18) > 0.96 ? 1 : 0;
    if (spike && age === 12) {
      // One big day: a large import whose research all finished the same day.
      set("research_finished", 148);
      set("research_started", 152);
      set("companies_added", 60);
      out.imports_completed = 1;
      out.rows_accepted = 54;
    }
  }

  if (age === 0) for (const m of ACTIVITY_METRICS) out[m] = Math.floor(out[m] * TODAY_SHARE);
  return out;
}

/** The buckets that cover `from` to `to`: one per day, or Monday-to-Sunday weeks cut by the range at both ends. */
export function bucketRanges(from: string, to: string, group: "day" | "week"): { start: string; end: string }[] {
  const out: { start: string; end: string }[] = [];
  let start = from;
  while (start <= to) {
    let end = start;
    if (group === "week") {
      end = addDays(start, 6 - weekdayIndex(start));
      if (end > to) end = to;
    }
    out.push({ start, end });
    start = addDays(end, 1);
  }
  return out;
}

const sumValues = (rows: ActivityValues[]): ActivityValues => {
  const t = zeros();
  for (const row of rows) for (const m of ACTIVITY_METRICS) t[m] += row[m];
  return t;
};

/** One period of the response: its buckets, totals and the totals per weekday. */
export function activityPeriod(from: string, to: string, group: "day" | "week", today: string, profile: ActivityProfile): ActivityPeriod {
  const days: { date: string; values: ActivityValues }[] = [];
  for (let date = from; date <= to; date = addDays(date, 1)) days.push({ date, values: dayValues(date, today, profile) });
  const buckets: ActivityBucket[] = bucketRanges(from, to, group).map(({ start, end }) => {
    const inside = days.filter((x) => x.date >= start && x.date <= end);
    const cutShort = group === "week" && daysInRange(start, end) < 7;
    return { start, end, partial: cutShort || (start <= today && today <= end), values: sumValues(inside.map((x) => x.values)) };
  });
  const by_weekday = Object.fromEntries(ACTIVITY_METRICS.map((m) => [m, [0, 0, 0, 0, 0, 0, 0]])) as Record<ActivityMetric, number[]>;
  for (const x of days) for (const m of ACTIVITY_METRICS) by_weekday[m][weekdayIndex(x.date)] += x.values[m];
  return { from, to, buckets, totals: sumValues(days.map((x) => x.values)), by_weekday };
}

export interface ActivityRequest {
  from: string;
  to: string;
  group: "day" | "week";
  compare: "previous_period" | "previous_year" | "none";
  tz: string;
}

/** The whole GET /api/dashboard/activity answer, as the real route builds it (the contract's ActivityResponse). */
export function buildActivityResponse(q: ActivityRequest, profile: ActivityProfile, now: Date = new Date()): ActivityResponse {
  const today = localToday(q.tz, now);
  const current = activityPeriod(q.from, q.to, q.group, today, profile);
  const want = comparePeriod(q.from, q.to, q.compare);
  const previous = want ? activityPeriod(want.from, want.to, q.group, today, profile) : null;
  const change = previous ? (Object.fromEntries(ACTIVITY_METRICS.map((m) => [m, activityChange(current.totals[m], previous.totals[m])])) as NonNullable<ActivityResponse["change"]>) : null;
  const notes: string[] = [];
  const firstDay = addDays(today, -(MOCK_ACTIVITY_DAYS - 1));
  if (previous && profile !== "empty" && previous.from < firstDay) {
    notes.push(`Your organization has data from ${shortDay(firstDay)}. The earlier period starts before that, so its numbers are lower.`);
  }
  return { tz: q.tz, group: q.group, compare: q.compare, current, previous, change, as_of: now.toISOString(), notes };
}

/** Which profile the mock shows: the seed's, otherwise busy once the mock has companies and empty before. */
export const profileFor = (db: MockDb): ActivityProfile => db.activityProfile ?? (db.companies.length > 0 ? "busy" : "empty");

// ---- Counts (the summary and the fact sheet) ----

export function statusCounts(db: MockDb): Record<CompanyStatus, number> {
  const counts = Object.fromEntries(CompanyStatus.options.map((s) => [s, 0])) as Record<CompanyStatus, number>;
  for (const c of db.companies) counts[c.status] += 1;
  return counts;
}

export function buildSummary(db: MockDb, now: Date = new Date()): DashboardSummary {
  const by = statusCounts(db);
  return {
    companies_by_status: by,
    companies_total: db.companies.length,
    holds_open: by.ON_HOLD,
    research_active: by.QUEUED + by.RESEARCHING,
    outreach: outreachNumbers(db), // CR-015: the Home outreach cards (see mocks/outreach.ts)
    linkedin: linkedinNumbers(db, now), // CR-016 phase E2: the Home LinkedIn card (see mocks/linkedin.ts); the feature is off until an Admin switches it on
    as_of: now.toISOString(),
  };
}

const FACTS: Record<FactId, { label: string; unit: FactUnit; href?: string }> = {
  companies_total: { label: "Companies in your workspace", unit: "companies", href: "/companies" },
  companies_imported: { label: "Imported, not yet researched", unit: "companies", href: "/companies?status=IMPORTED" },
  companies_queued: { label: "Waiting for research to start", unit: "companies", href: "/companies?status=QUEUED" },
  companies_researching: { label: "Being researched now", unit: "companies", href: "/companies?status=RESEARCHING" },
  companies_researched: { label: "Researched companies", unit: "companies", href: "/companies?status=RESEARCHED" },
  companies_no_evidence: { label: "Companies with no evidence found", unit: "companies", href: "/companies?status=NO_EVIDENCE" },
  companies_restricted: { label: "Companies whose site blocks research", unit: "companies", href: "/companies?status=RESTRICTED" },
  companies_unreachable: { label: "Companies whose site could not be reached", unit: "companies", href: "/companies?status=UNREACHABLE" },
  companies_needs_resolution: { label: "Companies that need resolution", unit: "companies", href: "/companies?status=NEEDS_RESOLUTION" },
  companies_on_hold: { label: "Companies on hold", unit: "companies", href: "/companies?status=ON_HOLD" },
  companies_suppressed: { label: "Companies on your do-not-contact list", unit: "companies", href: "/companies?status=SUPPRESSED" },
  companies_blocked_existing_client: { label: "Existing clients", unit: "companies", href: "/companies?status=BLOCKED_EXISTING_CLIENT" },
  companies_duplicate: { label: "Duplicate companies", unit: "companies", href: "/companies?status=DUPLICATE" },
  companies_cancelled: { label: "Companies whose research was cancelled", unit: "companies", href: "/companies?status=CANCELLED" },
  companies_failed: { label: "Companies whose research failed", unit: "companies", href: "/companies?status=FAILED" },
  companies_cap_reached: { label: "Companies waiting on the monthly limit", unit: "companies", href: "/companies?status=CAP_REACHED" },
  companies_added_7d: { label: "Companies added in the last 7 days", unit: "companies", href: "/companies" },
  companies_added_30d: { label: "Companies added in the last 30 days", unit: "companies", href: "/companies" },
  research_running: { label: "Research running now", unit: "research_runs" },
  research_finished_30d: { label: "Research finished in the last 30 days", unit: "research_runs" },
  research_failed_30d: { label: "Research that failed in the last 30 days", unit: "research_runs", href: "/companies?status=FAILED" },
  research_retryable: { label: "Failed research that can be tried again", unit: "research_runs", href: "/companies?status=FAILED" },
  research_used_this_month: { label: "Research used this month", unit: "research_runs" },
  research_limit_per_month: { label: "Research allowed per month", unit: "research_runs" },
  holds_open: { label: "Holds still open", unit: "holds", href: "/holds" },
  imports_completed_30d: { label: "Imports completed in the last 30 days", unit: "imports", href: "/import" },
  icp_complete: { label: "Your ICP is complete", unit: "yes_no", href: "/icp" },
  icp_confidence: { label: "ICP confidence score", unit: "score", href: "/icp" },
  offers_selected: { label: "Offers chosen for company search", unit: "offers", href: "/offers" },
  searches_used_24h: { label: "Searches used in the last 24 hours", unit: "searches", href: "/discover" },
  searches_limit_24h: { label: "Searches allowed per 24 hours", unit: "searches" },
  shortlist_size_latest: { label: "Companies on the latest shortlist", unit: "companies", href: "/discover" },
  shortlist_waiting: { label: "A shortlist is waiting to be confirmed", unit: "yes_no", href: "/discover" },
};

const RESEARCH_LIMIT_PER_MONTH = 500;

/** Every fact exactly once, from the mock database (the same shape the real server builds). */
export function buildFactSheet(db: MockDb, now: Date = new Date()): FactSheet {
  const by = statusCounts(db);
  const profile = profileFor(db);
  const today = localToday("UTC", now);
  const last = (days: number) => activityPeriod(addDays(today, -(days - 1)), today, "day", today, profile).totals;
  const t7 = last(7);
  const t30 = last(30);
  const cur = [...db.icpVersions].sort((a, b) => b.version - a.version).find(isIcpComplete) ?? null;
  const disc = db.discovery;
  const startedToday = (disc?.startedAt ?? []).filter((t) => now.getTime() - Date.parse(t) < DAY_MS).length;
  const kept = disc?.run ? disc.candidates.filter((c) => !c.removed).length : null;
  const stale = !!disc?.run && !!cur && disc.run.icp_version !== cur.version;
  const value: FactValues = {
    companies_total: db.companies.length,
    companies_imported: by.IMPORTED,
    companies_queued: by.QUEUED,
    companies_researching: by.RESEARCHING,
    companies_researched: by.RESEARCHED,
    companies_no_evidence: by.NO_EVIDENCE,
    companies_restricted: by.RESTRICTED,
    companies_unreachable: by.UNREACHABLE,
    companies_needs_resolution: by.NEEDS_RESOLUTION,
    companies_on_hold: by.ON_HOLD,
    companies_suppressed: by.SUPPRESSED,
    companies_blocked_existing_client: by.BLOCKED_EXISTING_CLIENT,
    companies_duplicate: by.DUPLICATE,
    companies_cancelled: by.CANCELLED,
    companies_failed: by.FAILED,
    companies_cap_reached: by.CAP_REACHED,
    companies_added_7d: t7.companies_added,
    companies_added_30d: t30.companies_added,
    research_running: by.QUEUED + by.RESEARCHING,
    research_finished_30d: t30.research_finished,
    research_failed_30d: by.FAILED,
    research_retryable: by.FAILED,
    research_used_this_month: Math.min(RESEARCH_LIMIT_PER_MONTH, t30.research_started),
    research_limit_per_month: RESEARCH_LIMIT_PER_MONTH,
    holds_open: by.ON_HOLD,
    imports_completed_30d: t30.imports_completed,
    icp_complete: cur !== null,
    icp_confidence: cur?.analysis?.confidence.score ?? null,
    offers_selected: cur ? (db.offerSelections[cur.version]?.length ?? 0) : 0,
    searches_used_24h: startedToday,
    searches_limit_24h: DISCOVERY_RUNS_PER_DAY,
    shortlist_size_latest: kept,
    shortlist_waiting: disc?.run?.status === "SHORTLISTED" && !stale && (kept ?? 0) > 0,
  };
  return {
    as_of: now.toISOString(),
    facts: FACT_IDS.map((id) => ({ id, label: FACTS[id].label, value: value[id], unit: FACTS[id].unit, ...(FACTS[id].href ? { href: FACTS[id].href } : {}) })),
  };
}

// ---- The AI box ----

const n = (v: InsightFact["value"] | undefined): number => (typeof v === "number" ? v : 0);
const many = (count: number, one: string, other: string): string => `${count.toLocaleString("en-GB")} ${count === 1 ? one : other}`;

/** The order the steps are offered in: decisions first, then research, then growing the list. */
const ACTION_ORDER: InsightAction[] = ["REVIEW_CONFLICTS", "CONFIRM_SHORTLIST", "RETRY_FAILED_RESEARCH", "REVIEW_HOLDS", "START_RESEARCH", "COMPLETE_ICP", "CHOOSE_OFFER", "IMPORT_COMPANIES", "FIND_COMPANIES", "REVIEW_RESEARCHED"];

const ACTION_TEXT: Record<InsightAction, { text: (f: FactValues) => string; cites: FactId[] }> = {
  REVIEW_CONFLICTS: { text: (f) => `${many(n(f.companies_needs_resolution), "company needs", "companies need")} resolution, because sources disagree or a draft failed our checks.`, cites: ["companies_needs_resolution"] },
  CONFIRM_SHORTLIST: { text: (f) => `A shortlist of ${many(n(f.shortlist_size_latest), "company is", "companies is")} waiting for an admin to confirm it.`, cites: ["shortlist_size_latest", "shortlist_waiting"] },
  RETRY_FAILED_RESEARCH: { text: (f) => `${many(n(f.research_retryable), "company failed", "companies failed")} research and can be tried again.`, cites: ["research_retryable"] },
  REVIEW_HOLDS: { text: (f) => `${many(n(f.holds_open), "hold is", "holds are")} open, so those companies are paused.`, cites: ["holds_open"] },
  START_RESEARCH: { text: (f) => `${many(n(f.companies_imported), "imported company has", "imported companies have")} not been researched yet.`, cites: ["companies_imported"] },
  COMPLETE_ICP: { text: () => "Your ICP is not complete, so research cannot start.", cites: ["icp_complete"] },
  CHOOSE_OFFER: { text: () => "No offer is chosen yet, so a company search cannot start.", cites: ["offers_selected"] },
  IMPORT_COMPANIES: { text: () => "You can add more companies to research.", cites: [] },
  FIND_COMPANIES: { text: (f) => `You have ${Math.max(0, n(f.searches_limit_24h) - n(f.searches_used_24h))} searches left for the next 24 hours.`, cites: ["searches_used_24h", "searches_limit_24h"] },
  REVIEW_RESEARCHED: { text: (f) => `${many(n(f.companies_researched), "researched company is", "researched companies are")} ready to look at.`, cites: ["companies_researched"] },
};

const CANNOT = /\b(e-?mail|outreach|linkedin|enrich|send|write|draft|phone|call|price|salary|weather|recipe|joke)\b/i;

function allowedActions(facts: FactValues, roles: readonly Role[], from: readonly InsightAction[] = ACTION_ORDER): InsightAction[] {
  return from.filter((a) => insightActionAllowed(a, facts, roles)).slice(0, INSIGHT_STEPS_MAX);
}

export interface MockReply {
  answer: string;
  cited: FactId[];
  steps: InsightAction[];
}

/** The answer text, the facts it cites and the steps it offers, from the fact sheet. Nothing here is invented: every number is a fact. */
export function mockReply(sheet: FactSheet, roles: readonly Role[], ask: { preset?: InsightPreset; question?: string }): MockReply {
  const f = Object.fromEntries(sheet.facts.map((x) => [x.id, x.value])) as FactValues;
  if (ask.question && CANNOT.test(ask.question)) {
    return { answer: "I can only answer questions about the numbers in your StoolGTM workspace: companies, research, holds, imports and searches. I can't help with that.", cited: [], steps: [] };
  }
  if (ask.preset === "WHAT_CHANGED") {
    const added30 = n(f.companies_added_30d);
    const finished30 = n(f.research_finished_30d);
    return {
      answer: `In the last 30 days ${many(added30, "company was", "companies were")} added, ${many(n(f.companies_added_7d), "of them", "of them")} in the last 7 days, and ${many(finished30, "research run", "research runs")} finished. ${many(n(f.imports_completed_30d), "import", "imports")} completed in that time.`,
      cited: ["companies_added_30d", "companies_added_7d", "research_finished_30d", "imports_completed_30d"],
      steps: allowedActions(f, roles, ["REVIEW_RESEARCHED", "REVIEW_CONFLICTS"]),
    };
  }
  if (ask.preset === "WHERE_STUCK") {
    const stuck = allowedActions(f, roles, ["REVIEW_CONFLICTS", "REVIEW_HOLDS", "RETRY_FAILED_RESEARCH", "START_RESEARCH"]);
    const cited = stuck.flatMap((a) => ACTION_TEXT[a].cites);
    if (stuck.length === 0) return { answer: "Nothing looks stuck. No company is waiting on a decision, on hold or failed.", cited: ["companies_needs_resolution", "holds_open", "research_retryable"], steps: [] };
    return { answer: `Work is waiting here. ${stuck.map((a) => ACTION_TEXT[a].text(f)).join(" ")}`, cited, steps: stuck };
  }
  const steps = allowedActions(f, roles);
  if (ask.question) {
    return {
      answer: `Your workspace has ${many(n(f.companies_total), "company", "companies")}: ${n(f.companies_researched)} researched, ${n(f.companies_needs_resolution)} needing resolution and ${n(f.companies_on_hold)} on hold.${steps.length ? ` ${ACTION_TEXT[steps[0]].text(f)}` : ""}`,
      cited: ["companies_total", "companies_researched", "companies_needs_resolution", "companies_on_hold"],
      steps,
    };
  }
  if (steps.length === 0) return { answer: `Nothing is waiting on you right now. Your workspace has ${many(n(f.companies_total), "company", "companies")}, ${n(f.companies_researched)} of them researched.`, cited: ["companies_total", "companies_researched"], steps: [] };
  return { answer: `Here is what to do next. ${steps.map((a) => ACTION_TEXT[a].text(f)).join(" ")}`, cited: steps.flatMap((a) => ACTION_TEXT[a].cites), steps };
}

/** The questions this organization asked in the last 24 hours. */
export function asksInLast24Hours(db: MockDb, now: number = Date.now()): number {
  return (db.insightAsks ?? []).filter((t) => now - Date.parse(t) < DAY_MS).length;
}

function buildAnswer(db: MockDb, roles: readonly Role[], ask: { preset?: InsightPreset; question?: string }, source: "ai" | "rules", now: Date): InsightAnswer {
  const sheet = buildFactSheet(db, now);
  const reply = mockReply(sheet, roles, ask);
  const cited = [...new Set(reply.cited)];
  return {
    asks_used: asksInLast24Hours(db, now.getTime()),
    asks_limit: INSIGHT_ASKS_PER_DAY,
    answer: reply.answer.slice(0, 600),
    numbers_used: sheet.facts.filter((x) => cited.includes(x.id)).slice(0, 8),
    next_steps: reply.steps,
    source,
    provider: "mock",
    prompt_version: INSIGHTS_PROMPT_VERSION,
    as_of: now.toISOString(),
  };
}

// ---- Handlers ----

export function dashboardHandlers(db: MockDb, guard: Guard, fail: Fail) {
  const tasks = new Map<string, { polls: number; question: AskInsightInputLike }>();
  type AskInsightInputLike = { preset?: InsightPreset; question?: string };

  return [
    http.get("*/api/dashboard/summary", () => guard(false) ?? HttpResponse.json(buildSummary(db))),
    http.get("*/api/dashboard/activity", ({ request }) => {
      const denied = guard(false);
      if (denied) return denied;
      const params = Object.fromEntries(new URL(request.url).searchParams);
      const parsed = ActivityQuery.safeParse(params);
      if (!parsed.success) {
        const issue = parsed.error.issues[0];
        return fail(400, "VALIDATION_FAILED" as never, issue?.message ?? "Check the dates.", { [String(issue?.path[0] ?? "form")]: issue?.message ?? "Check the dates." });
      }
      return HttpResponse.json(buildActivityResponse(parsed.data, profileFor(db)));
    }),
    http.get("*/api/insights/ask", () => guard(false) ?? HttpResponse.json({ asks_used: asksInLast24Hours(db), asks_limit: INSIGHT_ASKS_PER_DAY })),
    http.post("*/api/insights/ask", async ({ request }) => {
      const denied = guard(false);
      if (denied) return denied;
      const parsed = AskInsightInput.safeParse(await request.json().catch(() => ({})));
      if (!parsed.success) {
        const issue = parsed.error.issues[0];
        return fail(400, "VALIDATION_FAILED" as never, issue?.message ?? "Type a question.", { question: issue?.message ?? "Type a question." });
      }
      const question = parsed.data.question ?? "";
      if (question.includes("[error]")) return fail(503, "AI_NOT_CONFIGURED" as never, "The AI box is not set up on this server.");
      if (asksInLast24Hours(db) >= INSIGHT_ASKS_PER_DAY) {
        return fail(429, "RATE_LIMITED" as never, `Your organization has asked ${INSIGHT_ASKS_PER_DAY} questions in the last 24 hours, the most allowed.`);
      }
      if (process.env.NODE_ENV !== "test") await delay(question.includes("[slow]") ? 300 : 900);
      (db.insightAsks ??= []).push(new Date().toISOString());
      const used = asksInLast24Hours(db);
      if (question.includes("[slow]")) {
        const task_id = crypto.randomUUID();
        tasks.set(task_id, { polls: 0, question: parsed.data });
        return HttpResponse.json({ status: "waiting_for_ai", task_id, message: "Waiting for the AI. This can take a minute.", asks_used: used, asks_limit: INSIGHT_ASKS_PER_DAY }, { status: 202 });
      }
      return HttpResponse.json(buildAnswer(db, db.roles, parsed.data, question.includes("[rules]") ? "rules" : "ai", new Date()));
    }),
    http.get("*/api/insights/ask/:taskId", ({ params }) => {
      const denied = guard(false);
      if (denied) return denied;
      const task = tasks.get(String(params.taskId));
      if (!task) return fail(404, "NOT_FOUND" as never, "We could not find that.");
      task.polls += 1;
      if (task.polls < 3) {
        return HttpResponse.json({ status: "waiting_for_ai", task_id: String(params.taskId), message: "Waiting for the AI. This can take a minute.", asks_used: asksInLast24Hours(db), asks_limit: INSIGHT_ASKS_PER_DAY });
      }
      return HttpResponse.json({ ...buildAnswer(db, db.roles, task.question, "ai", new Date()), status: "done" });
    }),
  ];
}

// ---- Seeds ----

const NAME_START = ["Harbour", "Northline", "Brightway", "Castle", "Shannon", "Greenfield", "Pennine", "Atlas", "Riverside", "Summit", "Oakwood", "Bluebird", "Ironbridge", "Meadow", "Cobalt", "Fenland"];
const NAME_END = ["Freight", "Logistics", "Distribution", "Haulage", "Supply Chain", "Couriers", "Cargo", "Warehousing", "Transport", "Storage"];
const COUNTRIES = ["GB", "GB", "IE", "DE", "FR", "NL", "GB", "ES"];

/** Companies with the given status counts, so the Home figures and the Companies page agree. Dates are spread over the last 90 days. */
export function syntheticCompanies(counts: Partial<Record<CompanyStatus, number>>, now: Date = new Date()): CompanyDetail[] {
  const out: CompanyDetail[] = [];
  let i = 0;
  for (const status of CompanyStatus.options) {
    for (let k = 0; k < (counts[status] ?? 0); k++, i++) {
      const name = `${NAME_START[i % NAME_START.length]} ${NAME_END[(i * 7 + 3) % NAME_END.length]}`;
      const slug = `${name.toLowerCase().replace(/[^a-z]+/g, "")}${i + 1}`;
      const created = new Date(now.getTime() - Math.floor(unit(i, 99) * MOCK_ACTIVITY_DAYS) * DAY_MS - Math.floor(unit(i, 98) * 8) * 3_600_000);
      out.push({
        id: `co_sample_${i + 1}`,
        name,
        domain: `${slug}.example`,
        country: COUNTRIES[i % COUNTRIES.length],
        employees: 20 + Math.floor(unit(i, 97) * 400),
        status,
        hold_reason: status === "ON_HOLD" ? (i % 3 === 0 ? "MANUAL" : "PERSONAL_DATA_RISK") : null,
        possible_duplicate_of: null,
        created_at: created.toISOString(),
        source_of_record: "Autumn expo leads (sample)",
        collected_on: created.toISOString().slice(0, 10),
        notes: null,
        contacts: [],
      });
    }
  }
  return out;
}

const SEED_COUNTS: Record<Exclude<ActivityProfile, "empty">, Partial<Record<CompanyStatus, number>>> = {
  busy: { IMPORTED: 61, QUEUED: 5, RESEARCHING: 3, RESEARCHED: 126, NO_EVIDENCE: 18, RESTRICTED: 2, UNREACHABLE: 5, NEEDS_RESOLUTION: 9, ON_HOLD: 14, SUPPRESSED: 3, BLOCKED_EXISTING_CLIENT: 2, DUPLICATE: 4, CANCELLED: 1, FAILED: 3 },
  spike: { IMPORTED: 40, QUEUED: 2, RESEARCHING: 1, RESEARCHED: 188, NO_EVIDENCE: 12, UNREACHABLE: 4, NEEDS_RESOLUTION: 4, ON_HOLD: 3, FAILED: 6 },
  sparse: { IMPORTED: 6, RESEARCHED: 5, NEEDS_RESOLUTION: 1, ON_HOLD: 1, FAILED: 1 },
};

/**
 * `?mock-seed=activity` a busy organization (126 researched, a shortlist waiting, activity every working day), `activity-sparse` a young one
 * (a few events), `activity-spike` a quiet one with one very big day, `activity-empty` a finished setup with no companies and no activity.
 * Applies only when the mock state is empty (see applyMockQuery).
 */
export function seedActivity(db: MockDb, seed: string, now: Date = new Date()): void {
  const profile: ActivityProfile = seed === "activity-sparse" ? "sparse" : seed === "activity-spike" ? "spike" : seed === "activity-empty" ? "empty" : "busy";
  seedM4b(db, profile === "busy" || profile === "spike" ? "m4b-shortlist" : "m4b");
  db.activityProfile = profile;
  db.companies = profile === "empty" ? [] : syntheticCompanies(SEED_COUNTS[profile], now);
  db.insightAsks = [];
}
