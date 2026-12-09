/**
 * Home page logic that does not depend on React (CR-012 Home board, page choices Home 1 to 26). Owner: WS-FE (Home).
 * Everything is worked out from the numbers the server returned (summary, activity, discovery, ICP, members); nothing is
 * estimated or invented. The words are the approved ones from the Home board.
 */
import { daysInRange, type ActivityBucket, type ActivityMetric, type ActivityResponse } from "@/lib/contracts/dashboard";
import { DISCOVERY_RUNS_PER_DAY, type Candidate, type DiscoveryCounts, type DiscoveryRun } from "@/lib/contracts/discovery";
import type { IcpVersion } from "@/lib/contracts/icp";
import type { CompanyStatus } from "@/lib/contracts/status";
import { changeOf, formatCount, joinWords } from "./chart-geometry";
import { localToday, localTime, longDay, shortDay } from "./date-range";

// ---- Status counts (the four KPI cards) ----

/** Companies with `status` today, 0 when the summary has none. */
export function statusCount(byStatus: Partial<Record<CompanyStatus, number>>, status: CompanyStatus): number {
  return byStatus[status] ?? 0;
}

export interface KpiDefinition {
  key: "companies" | "researched" | "resolution" | "hold";
  title: string;
  /** The status the card opens Companies filtered to (choice E1); none for the whole list. */
  status?: CompanyStatus;
  /** Words for a link that opens the filtered page, read out after the title. */
  linkWords: string;
}

/** The four KPI cards in order. Status names follow Companies choice N ("Needs resolution"). */
export const KPI_CARDS: readonly KpiDefinition[] = [
  { key: "companies", title: "Companies", linkWords: "Open Companies filtered to all statuses" },
  { key: "researched", title: "Researched", status: "RESEARCHED", linkWords: "Open Companies filtered to Researched" },
  { key: "resolution", title: "Needs resolution", status: "NEEDS_RESOLUTION", linkWords: "Open Companies filtered to Needs resolution" },
  { key: "hold", title: "On hold", status: "ON_HOLD", linkWords: "Open Companies filtered to On hold" },
];

/** Where a KPI card goes: the Companies page filtered to its status (choice E1). */
export function kpiHref(card: Pick<KpiDefinition, "status">): string {
  return card.status ? `/companies?status=${card.status}` : "/companies";
}

/** The note under a KPI title. Researchers read neutral words where only admins and reviewers can act (choice Z1). */
export function kpiNote(key: KpiDefinition["key"], canReview: boolean): string {
  switch (key) {
    case "companies":
      return "In your workspace";
    case "researched":
      return "Findings and fit scores ready";
    case "resolution":
      return "Something needs a person";
    case "hold":
      return canReview ? "Paused until you release them" : "Paused until a reviewer or admin releases them";
  }
}

const plural = (n: number, one: string, many: string): string => `${formatCount(n)} ${n === 1 ? one : many}`;

/** One line under a KPI figure: `lead` stays normal weight, `strong` is the bold part. Null when the change could not be loaded. */
export interface KpiFoot {
  lead?: string;
  strong: string;
}

/**
 * The lines under the Companies, Researched and On hold figures (choices C1, R1, H1). `previous` is null when nothing is
 * compared. Both periods at 0 (or none to compare) says so in one sentence, with no chip.
 */
export function kpiFoot(key: "companies" | "researched" | "hold", current: number, previous: number | null): KpiFoot {
  // The earlier figure is named when there is one and at least one of the two periods has a value.
  const before = previous !== null && (current > 0 || previous > 0) ? `, ${formatCount(previous)} before` : "";
  const quiet = current === 0 && before === "";
  if (key === "companies") return { strong: `${formatCount(current)} added in this period${before}` };
  if (key === "researched") {
    return quiet ? { strong: "No research finished in this period" } : { lead: "Research finished: ", strong: `${formatCount(current)} in this period${before}` };
  }
  return quiet ? { strong: "No holds placed in this period" } : { strong: `${plural(current, "hold", "holds")} placed by a person in this period${before}` };
}

/** True when a change chip says something: there is an earlier period and at least one of the two periods has a value. */
export function showsChip(current: number | undefined, previous: number | null | undefined): boolean {
  return previous !== null && previous !== undefined && current !== undefined && (current > 0 || previous > 0);
}

// ---- Research finished (the step line) ----

export interface SeriesPoint {
  label: string;
  value: number;
  previous?: number | null;
}

/** The label of a bucket on the axis and in the table: its first day ("4 Nov"). */
export function bucketLabel(b: Pick<ActivityBucket, "start">): string {
  return shortDay(b.start);
}

/** One point per bucket of this period, with the bucket of the earlier period at the same place. Weeks at the edges may hold fewer days. */
export function metricSeries(a: ActivityResponse, metric: ActivityMetric): SeriesPoint[] {
  return a.current.buckets.map((b, i) => {
    const point: SeriesPoint = { label: bucketLabel(b), value: b.values[metric] };
    if (a.previous) point.previous = a.previous.buckets[i]?.values[metric] ?? null;
    return point;
  });
}

/** "the 30 days before" or "the same dates a year earlier". */
export function earlierWords(a: Pick<ActivityResponse, "compare" | "current">): string {
  return a.compare === "previous_year" ? "the same dates a year earlier" : `the ${daysInRange(a.current.from, a.current.to)} days before`;
}

/** "4 Nov to 3 Dec" for a sentence (years are added when the range is not in the current year). */
export function rangeSentence(from: string, to: string, today: string): string {
  const crosses = from.slice(0, 4) !== to.slice(0, 4) || to.slice(0, 4) !== today.slice(0, 4);
  return crosses ? `${longDay(from)} to ${longDay(to)}` : `${shortDay(from)} to ${shortDay(to)}`;
}

/** The buckets with the highest value, every tie counted. None when every value is 0. */
export function highestBuckets(buckets: readonly ActivityBucket[], metric: ActivityMetric): { value: number; days: string[] } | null {
  const max = Math.max(0, ...buckets.map((b) => b.values[metric]));
  if (max === 0) return null;
  return { value: max, days: buckets.filter((b) => b.values[metric] === max).map((b) => shortDay(b.start)) };
}

/**
 * The spoken summary of the research line: "Research finished per day, 4 Nov to 3 Dec: 412 in total, up 15% on the 30 days
 * before (358). Highest: 25 on 1 Dec and 3 Dec. Today is counted up to 10:42." (board "Research finished").
 */
export function researchSummary(a: ActivityResponse, today: string, tz: string): string {
  const metric: ActivityMetric = "research_finished";
  const unit = a.group === "week" ? "week" : "day";
  const total = a.current.totals[metric];
  let s = `Research finished per ${unit}, ${rangeSentence(a.current.from, a.current.to, today)}: ${formatCount(total)} in total`;
  if (a.previous) {
    const before = a.previous.totals[metric];
    const c = changeOf(total, before);
    const earlier = earlierWords(a);
    if (c.kind === "new") s += `, none in ${earlier}`;
    else if (c.kind === "same") s += `, no change on ${earlier} (${formatCount(before)})`;
    else if (c.kind === "up" || c.kind === "down") s += `, ${c.words} on ${earlier} (${formatCount(before)})`;
  }
  s += ".";
  const top = highestBuckets(a.current.buckets, metric);
  if (top) s += ` Highest: ${formatCount(top.value)} on ${joinWords(top.days)}.`;
  const note = partialNote(a, today, tz);
  return note ? `${s} ${note}` : s;
}

/** "3 Dec is counted up to 10:42." while the last bucket holds today (it is not over yet); null otherwise. */
export function partialNote(a: Pick<ActivityResponse, "current" | "as_of" | "group">, today: string, tz: string): string | null {
  const last = a.current.buckets[a.current.buckets.length - 1];
  if (!last || !last.partial || last.end < today || last.start > today) return null;
  const time = localTime(tz, a.as_of);
  return a.group === "week" ? `The week of ${shortDay(last.start)} is counted up to ${time}.` : `${shortDay(today)} is counted up to ${time}.`;
}

// ---- Companies added (the weekday dots) ----

export const WEEKDAYS: readonly { short: string; long: string }[] = [
  { short: "Mon", long: "Monday" },
  { short: "Tue", long: "Tuesday" },
  { short: "Wed", long: "Wednesday" },
  { short: "Thu", long: "Thursday" },
  { short: "Fri", long: "Friday" },
  { short: "Sat", long: "Saturday" },
  { short: "Sun", long: "Sunday" },
];

/** Companies added per weekday, Monday first (choice P1). */
export function weekdayDays(a: ActivityResponse): { short: string; long: string; value: number }[] {
  const counts = a.current.by_weekday.companies_added;
  return WEEKDAYS.map((d, i) => ({ ...d, value: counts[i] ?? 0 }));
}

// ---- Latest search ----

export type SearchStep = { key: string; label: string; count: number };

/**
 * The five steps of the funnel from the counts of one search (the Discover board's table): search results, company websites
 * (directories, job, news and own-site results removed), not excluded, showed a match, shortlisted. Never grows from one step
 * to the next, so a count the server did not explain cannot draw a longer bar.
 */
export function searchSteps(c: DiscoveryCounts): SearchStep[] {
  const removedBeforeShortlist = c.not_a_company + c.own_domain + c.excluded + c.no_quote + (c.weak_match ?? 0) + c.duplicates_in_run;
  const results = Math.max(c.raw, removedBeforeShortlist + c.shortlisted);
  const websites = Math.min(results, Math.max(0, results - c.not_a_company - c.own_domain));
  const notExcluded = Math.min(websites, Math.max(0, websites - c.excluded));
  const matched = Math.min(notExcluded, Math.max(c.shortlisted, notExcluded - c.no_quote - (c.weak_match ?? 0)));
  const shortlisted = Math.min(matched, c.shortlisted);
  return [
    { key: "results", label: "Search results", count: results },
    { key: "sites", label: "Company websites", count: websites },
    { key: "kept", label: "Not excluded", count: notExcluded },
    { key: "match", label: "Showed a match", count: matched },
    { key: "short", label: "Shortlisted", count: shortlisted },
  ];
}

/** "today at 08:55" or "on 2 Dec at 08:55" (inside a sentence), or "Today, 08:55" / "2 Dec" (under a card title). */
export function searchWhen(iso: string, tz: string, today: string, style: "sentence" | "label"): string {
  const instant = new Date(iso);
  if (Number.isNaN(instant.getTime())) return style === "sentence" ? "earlier" : "";
  const day = localToday(tz, instant);
  const time = localTime(tz, instant);
  if (style === "sentence") return day === today ? `today at ${time}` : `on ${shortDay(day)} at ${time}`;
  return day === today ? `Today, ${time}` : shortDay(day);
}

/** The words after "Latest search" for the three kinds of subtitle (choice U1). */
export function searchTermsText(run: Pick<DiscoveryRun, "queries">): string {
  const n = run.queries.length;
  return `${n} search ${n === 1 ? "term" : "terms"}`;
}

/** "25 shortlisted: 22 added, 2 already on your list, 1 on your do-not-contact list (added but not researched)." */
export function confirmedBreakdown(candidates: readonly Pick<Candidate, "removed" | "gate_result">[]): string | null {
  const kept = candidates.filter((c) => !c.removed);
  if (kept.length === 0) return null;
  const by = new Map<string, number>();
  for (const c of kept) by.set(c.gate_result ?? "NONE", (by.get(c.gate_result ?? "NONE") ?? 0) + 1);
  const words: Record<string, (n: number) => string> = {
    ACCEPTED: (n) => `${formatCount(n)} added`,
    DUPLICATE: (n) => `${formatCount(n)} already on your list`,
    SUPPRESSED: (n) => `${formatCount(n)} on your do-not-contact list (added but not researched)`,
    BLOCKED_EXISTING_CLIENT: (n) => `${formatCount(n)} existing ${n === 1 ? "client" : "clients"} (added but not researched)`,
    ON_HOLD: (n) => `${formatCount(n)} on hold`,
    REJECTED_INVALID: (n) => `${formatCount(n)} could not be added`,
  };
  const order = ["ACCEPTED", "DUPLICATE", "SUPPRESSED", "BLOCKED_EXISTING_CLIENT", "ON_HOLD", "REJECTED_INVALID"];
  const parts = order.filter((k) => by.has(k)).map((k) => words[k](by.get(k) ?? 0));
  if (parts.length === 0) return null;
  return `${formatCount(kept.length)} shortlisted: ${parts.join(", ")}.`;
}

// ---- Searches used ----

/** Few searches are left from 20 of 25 (choice W1). */
export const FEW_SEARCHES_FROM = 20;

export interface SearchesUsed {
  used: number;
  limit: number;
  left: number;
  /** "Few searches left: 4 of 25." from 20 used, the limit message at 25, otherwise null. Always shown in words, never by colour alone. */
  warning: string | null;
  tone: "default" | "warning";
  ariaLabel: string;
}

export function searchesUsed(used: number, limit: number = DISCOVERY_RUNS_PER_DAY): SearchesUsed {
  const left = Math.max(0, limit - used);
  let warning: string | null = null;
  if (used >= limit) warning = `You have used all ${limit} searches for the last 24 hours. Try again later.`;
  else if (used >= FEW_SEARCHES_FROM) warning = `Few searches left: ${left} of ${limit}.`;
  return {
    used,
    limit,
    left,
    warning,
    tone: warning ? "warning" : "default",
    ariaLabel: `${used} of ${limit} searches used in the last 24 hours. ${left} left.`,
  };
}

// ---- ICP card ----

export interface IcpFacts {
  version: number;
  /** "Changed on the ICP page" for a version saved by hand; nothing for one created from the website (not worded on the board). */
  how: string | null;
  confidence: number | null;
  rows: { label: string; value: string }[];
}

/** "United Kingdom" for "GB"; the code itself when the runtime does not know it. */
export function regionName(code: string): string {
  try {
    const name = new Intl.DisplayNames(["en"], { type: "region" }).of(code.toUpperCase());
    // ICU names the unassigned code ZZ "Unknown Region"; the code itself says more.
    return name && name !== code.toUpperCase() && name !== "Unknown Region" ? name : code.toUpperCase();
  } catch {
    return code.toUpperCase();
  }
}

/** The ICP card's four short facts (choice X1): niche, industries, countries, company size. A fact with no value is left out. */
export function icpFacts(v: IcpVersion): IcpFacts {
  const c = v.criteria;
  const rows: { label: string; value: string }[] = [];
  if (c.niche) rows.push({ label: "Niche", value: c.niche });
  if (c.industries && c.industries.length > 0) rows.push({ label: "Industries", value: c.industries.join(", ") });
  if (c.countries && c.countries.length > 0) rows.push({ label: "Countries", value: c.countries.map(regionName).join(", ") });
  if (c.employees_min !== undefined && c.employees_max !== undefined) rows.push({ label: "Company size", value: `${formatCount(c.employees_min)} to ${formatCount(c.employees_max)} employees` });
  return {
    version: v.version,
    how: v.source === "manual" ? "Changed on the ICP page" : null,
    confidence: v.analysis?.confidence.score ?? null,
    rows,
  };
}

// ---- Setup checklist and Next steps ----

export interface SetupStep {
  key: "org" | "icp" | "team";
  title: string;
  done: boolean;
  text: string;
  cta?: { href: string; label: string };
}

export interface SetupInput {
  orgName: string;
  isAdmin: boolean;
  icp: IcpVersion | null;
  /** Anyone else was invited (Home reads the member list, admins only; choice T1). */
  hasTeam: boolean;
}

/** The checklist steps for this person: the third step is for admins only (choices N1 and T1). */
export function setupSteps({ orgName, isAdmin, icp, hasTeam }: SetupInput): SetupStep[] {
  const steps: SetupStep[] = [
    { key: "org", title: "Create your organization", done: true, text: isAdmin ? `Done. ${orgName} is ready and you are its admin.` : `Done. ${orgName} is ready.` },
    {
      key: "icp",
      title: "Your ideal customer (ICP)",
      done: icp !== null,
      text: icp
        ? icp.source === "website"
          ? `Created automatically from your website (version ${icp.version}). Check it on the ICP page; research already uses it.`
          : `Saved as version ${icp.version}. Research uses the latest version.`
        : "We create it by reading your website, so there is no form. Research cannot start until it exists.",
      cta: icp ? undefined : { href: "/icp", label: isAdmin ? "Create it from your website" : "See the ICP" },
    },
  ];
  if (isAdmin) {
    steps.push({
      key: "team",
      title: "Invite your team",
      done: hasTeam,
      text: "Add researchers and reviewers. One person can hold several roles.",
      cta: hasTeam ? undefined : { href: "/members", label: "Invite members" },
    });
  }
  return steps;
}

export function setupDoneCount(steps: readonly SetupStep[]): number {
  return steps.filter((s) => s.done).length;
}

/** "1 of 3 done" under the open checklist; "All 3 steps done" on the folded line (choice S1). */
export function setupProgressWords(steps: readonly SetupStep[]): { open: string; folded: string } {
  const done = setupDoneCount(steps);
  return { open: `${done} of ${steps.length} done`, folded: `All ${steps.length} steps done` };
}

export const NEXT_STEPS: readonly { href: string; title: string; text: string; icon: "import" | "offer" | "discover" }[] = [
  { href: "/import", icon: "import", title: "Import companies", text: "Upload a CSV from your CRM or add companies by hand." },
  { href: "/offers", icon: "offer", title: "Choose your offer", text: "Pick the offer that will guide your lead generation." },
  { href: "/discover", icon: "discover", title: "Discover companies", text: "Find real company websites that match your ICP." },
];
