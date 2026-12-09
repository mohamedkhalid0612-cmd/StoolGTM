/**
 * Find companies page helpers for the bento redesign (CR-012, G3 board "Find companies (Discover)"). Pure functions, no React,
 * so every number and sentence on the page can be tested. Owner: WS-FE. The older helpers stay in `lib/ui/discovery.ts`.
 *
 * Nothing here invents a number: the funnel steps are the server's own counts grouped by `searchFunnel` (discovery.ts), the
 * allowance is `runs_today` of `runs_per_day`, and every sentence reuses today's words (Find companies choices Q1, S1, F1, T1).
 */
import type { DiscoveryCounts, DiscoveryRun, DiscoveryState } from "@/lib/contracts/discovery";
import type { ImportRowResult } from "@/lib/contracts/status";
import { CRITERIA_FILTERS, plural, runsLeft, runsTodayText, searchFunnel, signalsText, type CriterionFilterKey, type FunnelKey } from "./discovery";

// ---- The Searches card (allowance) ----

/** The bar turns to the warning pattern from this many searches used (Home choice W1, repeated on Find companies: "from 20 of 25"). */
export const FEW_SEARCHES_FROM = 20;

export interface AllowanceView {
  used: number;
  limit: number;
  left: number;
  /** "3 of 25 searches used in the last 24 hours" (Home's own line). */
  usedText: string;
  /** "22 left." (set large as the card's figure). */
  leftText: string;
  /** One sentence for the progress bar: "3 of 25 searches used in the last 24 hours. 22 left." */
  sentence: string;
  tone: "default" | "warning";
  /** "Few searches left: 4 of 25." from 20 to 24 used. At 25 the block reason under the disabled button is the only message. */
  warning: string | null;
}

export function allowanceView(state: Pick<DiscoveryState, "runs_today" | "runs_per_day">): AllowanceView {
  const used = state.runs_today;
  const limit = state.runs_per_day;
  const left = runsLeft(state);
  const usedText = runsTodayText(state);
  const leftText = `${left} left.`;
  const few = used >= FEW_SEARCHES_FROM;
  return {
    used,
    limit,
    left,
    usedText,
    leftText,
    sentence: `${usedText}. ${leftText}`,
    tone: few ? "warning" : "default",
    warning: few && left > 0 ? `Few searches left: ${left} of ${limit}.` : null,
  };
}

// ---- What was searched ----

/** "3 search terms · signals: Expansion" (Q1: "searches" is only the allowance; the parts of one search are search terms). */
export function searchTermsText(run: Pick<DiscoveryRun, "queries" | "signals">): string {
  const signals = signalsText(run.signals);
  return `${plural(run.queries.length, "search term", "search terms")}${signals ? ` · signals: ${signals}` : ""}`;
}

export interface FunnelRow {
  key: "results" | "sites" | "not_excluded" | "showed_match" | "shortlisted";
  label: string;
  /** Companies left after this step. */
  count: number;
  /** Removed at this step, null for the first step. */
  removed: number | null;
  /** Why they were removed, from the server's own groups; null when none were removed. */
  why: string | null;
}

/**
 * The five funnel steps of one search, from the same counts as `searchFunnel` (so the numbers add up exactly as before):
 * Search results, Company websites, Not excluded, Showed a match, Shortlisted. The last step also holds anything the server counted
 * that no reason covers ("not kept for other reasons"), so the steps always end at the shortlist.
 */
export function funnelSteps(counts: DiscoveryCounts): { total: number; rows: FunnelRow[] } {
  const { total, parts } = searchFunnel(counts);
  const part = (k: FunnelKey) => parts.find((p) => p.key === k);
  const n = (k: FunnelKey) => part(k)?.count ?? 0;
  const websites = total - n("sites");
  const notExcluded = websites - n("excluded");
  const showedMatch = notExcluded - n("no_match");
  const lastWhy = (["duplicates", "other"] as const).flatMap((k) => (n(k) > 0 ? [part(k)!.label] : []));
  const step = (key: FunnelRow["key"], label: string, count: number, removed: number | null, why: string[]): FunnelRow => ({
    key,
    label,
    count,
    removed,
    why: removed ? why.join(", ") || null : null,
  });
  return {
    total,
    rows: [
      step("results", "Search results", total, null, []),
      step("sites", "Company websites", websites, total - websites, part("sites") ? [part("sites")!.label] : []),
      step("not_excluded", "Not excluded", notExcluded, websites - notExcluded, part("excluded") ? [part("excluded")!.label] : []),
      step("showed_match", "Showed a match", showedMatch, notExcluded - showedMatch, part("no_match") ? [part("no_match")!.label] : []),
      step("shortlisted", "Shortlisted", counts.shortlisted, showedMatch - counts.shortlisted, lastWhy),
    ],
  };
}

/** The spoken summary of the funnel: "60 results looked at: Search results 60, Company websites 42, …." */
export function funnelSummary(total: number, rows: readonly FunnelRow[]): string {
  return `${plural(total, "result", "results")} looked at: ${rows.map((r) => `${r.label} ${r.count}`).join(", ")}.`;
}

// ---- The criteria filter ----

/** Criteria pills to show. "Buying signal" is hidden when the search had no signals (choice C1). */
export function visibleCriteria(run: Pick<DiscoveryRun, "signals"> | null | undefined): (typeof CRITERIA_FILTERS)[number][] {
  const hasSignals = (run?.signals?.length ?? 0) > 0;
  return CRITERIA_FILTERS.filter((f) => f.key !== "signal" || hasSignals);
}

/** The ticked criteria that are still on offer (a tick on a pill that is no longer shown must not keep filtering). */
export function activeCriteria(selected: readonly CriterionFilterKey[], run: Pick<DiscoveryRun, "signals"> | null | undefined): CriterionFilterKey[] {
  const shown = new Set<CriterionFilterKey>(visibleCriteria(run).map((f) => f.key));
  return selected.filter((k) => shown.has(k));
}

// ---- After the confirmation ----

export type ResultTone = "ok" | "neutral" | "danger" | "warn";

/** The chip colour of what the gates decided for a company (words always say it too). */
export function gateTone(result: ImportRowResult | string | null): ResultTone {
  switch (result) {
    case "ACCEPTED":
      return "ok";
    case "ON_HOLD":
      return "warn";
    case "SUPPRESSED":
    case "BLOCKED_EXISTING_CLIENT":
    case "REJECTED_INVALID":
      return "danger";
    default:
      return "neutral";
  }
}

/** "Removed: 4": what the number counts (companies you removed and companies the contact check removed). Choice X1. */
export function removedLine(removed: number): string {
  return `Removed: ${removed}`;
}

// ---- Time ----

/** "08:55": the time the search was started (choice E1), in the viewer's time zone. Empty when the time cannot be read. */
export function startedAtText(iso: string | null | undefined): string {
  if (!iso) return "";
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return "";
  return new Date(t).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", hour12: false });
}

// ---- Contact panel ----

/** "(you can bring them back below)" shows only while an admin can still bring companies back (choice T1). */
export function canBringBack(isAdmin: boolean, view: string): boolean {
  return isAdmin && view === "shortlist";
}

/** The first line under the contact panel's heading. */
export function contactPanelNote(removed: number, unconfirmed: number, bringBack: boolean): string {
  const removedPart =
    removed > 0 ? `. ${removed} without a confirmed route ${removed === 1 ? "was" : "were"} removed${bringBack ? " (you can bring them back below)" : ""}` : "";
  const unconfirmedPart = unconfirmed > 0 ? `. ${unconfirmed} still on the list had no route confirmed` : "";
  return `Each one shows a contact page, a company email or a phone number on its own site${removedPart}${unconfirmedPart}.`;
}
