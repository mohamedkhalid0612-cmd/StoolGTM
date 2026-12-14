/**
 * Discover page logic that does not depend on React (M4b, CR-006). Owner: WS-FE.
 *
 * Everything a search result says (names, domains, quotes, URLs) is untrusted text. The helpers here only turn it into strings or
 * a checked http(s) link; nothing here builds HTML.
 */
import {
  DISCOVERY_RUNS_PER_DAY,
  MAX_QUERIES_PER_RUN,
  type Candidate,
  type DiscoveryCounts,
  type DiscoveryState,
  type FitItem,
} from "@/lib/contracts/discovery";
import type { IcpSignal } from "@/lib/contracts/icp";
import type { LeadGenContext } from "@/lib/contracts/offers";

export type DiscoverView = "loading" | "not_ready" | "ready" | "searching" | "shortlist" | "empty" | "failed" | "stale" | "confirmed";

/** Which screen to show. `hasOffer` is true when an offer is selected for the current ICP version (the gate of the run). */
export function discoverView(state: DiscoveryState | null, hasOffer: boolean): DiscoverView {
  if (!state) return "loading";
  const { run } = state;
  if (!run) return hasOffer ? "ready" : "not_ready";
  if (run.status === "SEARCHING") return "searching";
  // A run that is already confirmed keeps its result even when the ICP changed later: the companies exist and were researched.
  if (run.status === "CONFIRMED") return "confirmed";
  if (state.stale) return hasOffer ? "stale" : "not_ready";
  if (run.status === "FAILED") return "failed";
  return state.candidates.length === 0 ? "empty" : "shortlist";
}

/** Runs left today (never below 0). */
export function runsLeft(state: Pick<DiscoveryState, "runs_today" | "runs_per_day">): number {
  return Math.max(0, state.runs_per_day - state.runs_today);
}

export const CAP_MESSAGE = `You have used all ${DISCOVERY_RUNS_PER_DAY} searches for the last 24 hours. Try again later.`;

/** The reason the "Find companies" button cannot be used, or null. */
export function startBlockReason({ isAdmin, state, busy }: { isAdmin: boolean; state: Pick<DiscoveryState, "runs_today" | "runs_per_day">; busy: boolean }): string | null {
  if (!isAdmin) return "Only an admin can find companies.";
  if (busy) return "A search is already running.";
  if (runsLeft(state) === 0) return CAP_MESSAGE;
  return null;
}

export function runsTodayText(state: Pick<DiscoveryState, "runs_today" | "runs_per_day">): string {
  return `${state.runs_today} of ${state.runs_per_day} searches used in the last 24 hours`;
}

// ---- Links ----

/** Returns the URL only when it is a plain http(s) URL (so `javascript:`, `data:` and the like never become a link), otherwise null. */
export function safeHttpUrl(raw: string): string | null {
  const s = raw.trim();
  if (!/^https?:\/\//i.test(s)) return null;
  try {
    const u = new URL(s);
    if ((u.protocol !== "http:" && u.protocol !== "https:") || !u.hostname) return null;
    if (u.username || u.password) return null; // never show or follow a link that carries a login
    return u.href;
  } catch {
    return null;
  }
}

/** The host of a checked link, shown as the link text so people see where it goes. Null when the link is not safe. */
export function sourceHost(raw: string): string | null {
  const href = safeHttpUrl(raw);
  return href ? new URL(href).hostname.replace(/^www\./, "") : null;
}

// ---- Fit chips ----

const CRITERION_LABEL: Record<FitItem["criterion"], string> = { industry: "Industry", country: "Country", size: "Size", niche: "Niche", signal: "Buying signal", contact: "Contact route", laya: "Laya estimate" };

export interface FitChip {
  key: string;
  label: string;
  matched: boolean;
  /** Where a match was seen, for matched criteria only ("seen on their homepage", otherwise "seen in the search result"). Null for a criterion that did not match. */
  seen: string | null;
  /** What the ICP asked for, as plain text (for the tooltip and screen readers). */
  value: string;
}

export function fitChips(c: Pick<Candidate, "fit">): FitChip[] {
  return c.fit.map((f) => ({
    key: `${f.criterion}-${f.value}`,
    // the contact check and the Laya estimate say what they found instead of "matched" (they are not counted criteria)
    label: f.criterion === "contact" || f.criterion === "laya" ? `${CRITERION_LABEL[f.criterion]}: ${f.value}` : `${CRITERION_LABEL[f.criterion]} ${f.matched ? "matched" : "not matched"}`,
    matched: f.matched,
    seen: f.matched ? (f.via === "homepage" ? "seen on their homepage" : f.via === "llms" ? "seen in their llms.txt file" : "seen in the search result") : null,
    value: f.value,
  }));
}

/**
 * Why a company is shown as removed (CR-009), or null when it is not removed. A company the contact check removed says what the check found (no route, or pages
 * that could not be read) and adds the Laya estimate when there is one, labelled as an estimate that did not decide. Otherwise the client removed it.
 */
export function removalReason(c: Pick<Candidate, "fit" | "removed">): string | null {
  if (!c.removed) return null;
  const contact = c.fit.find((f) => f.criterion === "contact");
  if (!contact || contact.matched) return "Removed by you.";
  const laya = c.fit.find((f) => f.criterion === "laya");
  const why = contact.value === "page could not be read"
    ? "its website could not be read (blocked or not allowed for automated reading), so no contact route could be confirmed"
    : "no contact page, company email or phone was found on its homepage or contact page";
  return `Removed by the contact check: ${why}.${laya ? ` ${laya.value.charAt(0).toUpperCase()}${laya.value.slice(1)}: shown for information, it did not decide.` : ""}`;
}

// ---- Qualified lead score (owner request 2026-12-14, a preview: shown for information, it never removes or ranks a company) ----

/** Laya's reachability estimate as 0 to 100, read from its row ("72% reachable (model estimate)"), or null when the company has none. */
export function layaPercent(c: Pick<Candidate, "fit">): number | null {
  const row = c.fit.find((f) => f.criterion === "laya");
  const m = row ? /^(\d{1,3})%/.exec(row.value) : null;
  const n = m ? Number(m[1]) : Number.NaN;
  return Number.isFinite(n) && n >= 0 && n <= 100 ? n : null;
}

export interface QualifiedLeadScore {
  /** The overall score, 0 to 100: the share of the criteria that matched, times the chance it can be reached. Both have to hold, so it is a product. */
  score: number;
  /** The criteria that matched, as a percentage (matched_count of checked_count). */
  fit: number;
  /** Laya's reachability estimate, as a percentage. */
  reachable: number;
}

/** The overall qualified lead score of one company, or null while Laya has not given an estimate for it. */
export function qualifiedLeadScore(c: Pick<Candidate, "fit" | "fit_score">): QualifiedLeadScore | null {
  const reachable = layaPercent(c);
  if (reachable === null) return null;
  const fit = Math.round(c.fit_score * 100);
  return { score: Math.round((fit * reachable) / 100), fit, reachable };
}

/** The overall score of the shortlist: the average of the kept companies that have a score. Null when none has one. */
export function shortlistQualifiedScore(list: ReadonlyArray<Pick<Candidate, "fit" | "fit_score" | "removed">>): { score: number; scored: number; kept: number } | null {
  const kept = list.filter((c) => !c.removed);
  const scores = kept.map((c) => qualifiedLeadScore(c)).filter((q): q is QualifiedLeadScore => q !== null);
  if (scores.length === 0) return null;
  return { score: Math.round(scores.reduce((sum, q) => sum + q.score, 0) / scores.length), scored: scores.length, kept: kept.length };
}

/** "2 of 3 criteria matched": the counts the server computed, never a free-form score. */
export function fitCountText(c: Pick<Candidate, "matched_count" | "checked_count">): string {
  return `${c.matched_count} of ${c.checked_count} ${c.checked_count === 1 ? "criterion" : "criteria"} matched`;
}

// ---- The shortlist line and the criteria filter ----

/** The line above the shortlist: how many companies are kept. */
export function shortlistStrengthLine(list: Array<Pick<Candidate, "removed">>): string {
  const kept = list.filter((c) => !c.removed).length;
  return `${plural(kept, "company matches", "companies match")} at least one of your criteria. Use the filter to narrow the list.`;
}

// ---- Filter by criteria (view only: it never removes a company) ----

export const CRITERIA_FILTERS = [
  { key: "industry", label: "Industry" },
  { key: "niche", label: "Niche" },
  { key: "country", label: "Country" },
  { key: "size", label: "Company size" },
  { key: "signal", label: "Buying signal" },
] as const;
export type CriterionFilterKey = (typeof CRITERIA_FILTERS)[number]["key"];

/** Companies that match EVERY selected criterion (an empty selection shows all). A criterion counts when its fit row is present and matched. */
export function filterCandidates<T extends Pick<Candidate, "fit">>(list: readonly T[], selected: readonly CriterionFilterKey[]): T[] {
  if (selected.length === 0) return [...list];
  return list.filter((c) => selected.every((k) => c.fit.some((f) => f.criterion === k && f.matched)));
}

/** How many companies match each criterion, for the filter labels. */
export function criterionCounts(list: readonly Pick<Candidate, "fit">[]): Record<CriterionFilterKey, number> {
  const out = { industry: 0, niche: 0, country: 0, size: 0, signal: 0 } as Record<CriterionFilterKey, number>;
  for (const c of list) for (const f of CRITERIA_FILTERS) if (c.fit.some((x) => x.criterion === f.key && x.matched)) out[f.key]++;
  return out;
}

/** What the homepage check did, from the numbers the server returned only. Empty when it returned none. */
export function homepageLine(c: Pick<DiscoveryCounts, "pages_read" | "pages_failed" | "weak_match">): string {
  const parts: string[] = [];
  if (c.pages_read) parts.push(`We read ${plural(c.pages_read, "homepage", "homepages")}.`);
  if (c.weak_match) parts.push(`${plural(c.weak_match, "company was", "companies were")} left out because ${c.weak_match === 1 ? "it" : "they"} matched none of your criteria.`);
  if (c.pages_failed) parts.push(`${plural(c.pages_failed, "homepage", "homepages")} could not be read.`);
  return parts.join(" ");
}

/** The advice under an empty result. When weak matches caused it, it says so and asks for a more specific niche or size range. */
export function emptyAdvice(c: Pick<DiscoveryCounts, "weak_match">): string {
  return c.weak_match
    ? `${plural(c.weak_match, "company was", "companies were")} found but left out because ${c.weak_match === 1 ? "it" : "they"} matched none of your criteria. Try a more specific niche or a different company size range.`
    : "Try adding more industries or countries to your ICP, or use broader industry names.";
}

// ---- Counts and the shortlist ----

export function keptCount(candidates: readonly Pick<Candidate, "removed">[]): number {
  return candidates.filter((c) => !c.removed).length;
}

export function plural(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`;
}

/** Plain lines saying what each filter step removed, e.g. "12 results looked at", "5 directories, social or news sites removed". Zeros are left out. */
export function countsLines(c: DiscoveryCounts): string[] {
  const lines = [`${plural(c.raw, "result", "results")} looked at`];
  if (c.not_a_company) lines.push(`${plural(c.not_a_company, "directory, marketplace, social, news or job site", "directories, marketplaces, social, news or job sites")} removed`);
  if (c.own_domain) lines.push(`${plural(c.own_domain, "result", "results")} from your own website removed`);
  if (c.excluded) lines.push(`${plural(c.excluded, "company", "companies")} removed because they match an exclusion in your ICP`);
  if (c.no_quote) lines.push(`${plural(c.no_quote, "result", "results")} removed because the text did not show a match`);
  if (c.duplicates_in_run) lines.push(`${plural(c.duplicates_in_run, "duplicate", "duplicates")} merged`);
  lines.push(`${plural(c.shortlisted, "company", "companies")} on the shortlist`);
  return lines;
}

export type FunnelKey = "sites" | "excluded" | "no_match" | "duplicates" | "other" | "shortlisted";
export type FunnelPart = { key: FunnelKey; label: string; count: number };

/**
 * The same numbers as countsLines, grouped for the "What was searched" bar. Zeros are left out except the shortlist. Anything the server
 * counted that no reason covers is shown as "other", so the parts always add up to `total` and nothing is invented.
 */
export function searchFunnel(c: DiscoveryCounts): { total: number; parts: FunnelPart[] } {
  const named: FunnelPart[] = [
    { key: "sites", label: "directories, job, news or own-site results removed", count: c.not_a_company + c.own_domain },
    { key: "excluded", label: "removed by an exclusion in your ICP", count: c.excluded },
    { key: "no_match", label: "removed because they showed no match", count: c.no_quote + (c.weak_match ?? 0) },
    { key: "duplicates", label: "duplicates merged", count: c.duplicates_in_run },
  ];
  const sum = named.reduce((n, p) => n + p.count, 0) + c.shortlisted;
  const total = Math.max(c.raw, sum);
  const parts = named.filter((p) => p.count > 0);
  if (total > sum) parts.push({ key: "other", label: "not kept for other reasons", count: total - sum });
  parts.push({ key: "shortlisted", label: "on the shortlist", count: c.shortlisted });
  return { total, parts };
}

// ---- After the confirmation ----

export const GATE_RESULT_LABEL: Record<string, string> = {
  ACCEPTED: "Added",
  DUPLICATE: "Already on your list, not added again",
  SUPPRESSED: "On your do-not-contact list, added but not researched",
  BLOCKED_EXISTING_CLIENT: "Existing client, added but not researched",
  REJECTED_INVALID: "Could not be added",
  ON_HOLD: "On hold",
};

export function gateResultLabel(result: string | null): string {
  if (!result) return "Not processed";
  return GATE_RESULT_LABEL[result] ?? "Not added";
}

export interface ConfirmOutcome {
  /** Counts by gate result for the companies that were not removed, in a stable order. */
  results: { result: string; label: string; count: number }[];
  researchStarted: number;
  removed: number;
}

const RESULT_ORDER = ["ACCEPTED", "DUPLICATE", "SUPPRESSED", "BLOCKED_EXISTING_CLIENT", "ON_HOLD", "REJECTED_INVALID"];

/** What happened to a confirmed shortlist, counted from the candidates (so it is right again after a reload). */
export function confirmOutcome(candidates: readonly Pick<Candidate, "removed" | "gate_result" | "research_started">[]): ConfirmOutcome {
  const counts = new Map<string, number>();
  for (const c of candidates) {
    if (c.removed) continue;
    const key = c.gate_result ?? "NOT_PROCESSED";
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  const keys = [...counts.keys()].sort((a, b) => (RESULT_ORDER.indexOf(a) + 1 || 99) - (RESULT_ORDER.indexOf(b) + 1 || 99));
  return {
    results: keys.map((k) => ({ result: k, label: k === "NOT_PROCESSED" ? "Not processed" : gateResultLabel(k), count: counts.get(k) ?? 0 })),
    researchStarted: candidates.filter((c) => !c.removed && c.research_started).length,
    removed: candidates.filter((c) => c.removed).length,
  };
}

export function researchStartedText(n: number): string {
  return n === 0 ? "Research was not started for any company." : `Research started for ${plural(n, "company", "companies")}.`;
}

// ---- Queries preview (the page shows what will be searched before the run; the server builds the real ones and records them on the run) ----

function countryName(code: string): string {
  try {
    return new Intl.DisplayNames(["en"], { type: "region" }).of(code.toUpperCase()) ?? code.toUpperCase();
  } catch {
    return code.toUpperCase();
  }
}

/**
 * A preview of the searches a run will send: one industry and one country each, at most 4, round robin so every industry and country
 * appears before any repeats. Built from the ICP's own values only. The run itself records the real queries; this is only the preview.
 */
export function previewQueries(criteria: Pick<LeadGenContext["criteria"], "industries" | "countries"> & { niche?: string }): { industry: string; country: string; text: string }[] {
  const { industries, countries, niche } = criteria;
  if (countries.length === 0) return [];
  const out: { industry: string; country: string; text: string }[] = [];
  if (niche) {
    // With a niche the search is about that niche only: "<niche> companies in <country>", one per country (`industry` carries the niche).
    for (const country of countries.slice(0, MAX_QUERIES_PER_RUN)) out.push({ industry: niche, country, text: `${niche} companies in ${countryName(country)}` });
    return out;
  }
  if (industries.length === 0) return [];
  // Pass p pairs industry i with country (i + p): every industry shows up in the first pass, every country within the first few, nothing repeats.
  for (let p = 0; p < countries.length && out.length < MAX_QUERIES_PER_RUN; p++) {
    for (let i = 0; i < industries.length && out.length < MAX_QUERIES_PER_RUN; i++) {
      const country = countries[(i + p) % countries.length];
      out.push({ industry: industries[i], country, text: `${industries[i]} companies in ${countryName(country)}` });
    }
  }
  return out;
}

// ---- Buying signals (chosen for one search, after the offers) ----

export const SIGNAL_LABEL: Record<IcpSignal, string> = { expansion: "Expansion", hiring: "Hiring" };
export const SIGNAL_CHOICES: { value: IcpSignal; label: string; description: string }[] = [
  { value: "expansion", label: SIGNAL_LABEL.expansion, description: "Companies that are growing, opening new locations." },
  { value: "hiring", label: SIGNAL_LABEL.hiring, description: "Companies that are recruiting now." },
];
const SIGNAL_ORDER: IcpSignal[] = ["expansion", "hiring"];

/** Known signals only, no repeats, in a fixed order, at most 2. Anything else (for example a stale stored value) is dropped. */
export function normalizeSignals(input: unknown): IcpSignal[] {
  const list = Array.isArray(input) ? input : [];
  return SIGNAL_ORDER.filter((s) => list.includes(s));
}

/** "Expansion, Hiring", or "" when none. */
export function signalsText(signals: readonly IcpSignal[] | undefined): string {
  return normalizeSignals(signals ?? []).map((s) => SIGNAL_LABEL[s]).join(", ");
}

const SIGNALS_KEY = "discovery-signals";
/** The choice for the next search is remembered for this browser session only. Storage may be blocked: then nothing is remembered. */
export function loadSignals(): IcpSignal[] {
  try {
    return normalizeSignals(JSON.parse(globalThis.sessionStorage?.getItem(SIGNALS_KEY) ?? "[]"));
  } catch {
    return [];
  }
}
export function saveSignals(signals: readonly IcpSignal[]): void {
  try {
    globalThis.sessionStorage?.setItem(SIGNALS_KEY, JSON.stringify(normalizeSignals(signals)));
  } catch {
    /* storage unavailable: the page still works */
  }
}

// ---- Polling ----

/** Delay before asking again while a search runs: quick at first, then calmer. */
export function pollDelayMs(attempt: number): number {
  return attempt < 5 ? 1500 : attempt < 20 ? 3000 : 6000;
}

/** A search that has been running this long is probably stuck; the page says so and offers to look again. */
export const SEARCH_TAKES_LONG_MS = 3 * 60 * 1000;

/** After the contact check: who can be reached, from the contact rows the server stored (code check on the company's own pages, never a guess). */
export interface ContactSummary {
  /** Companies that have a contact row at all (the check ran for them). */
  checked: number;
  reachable: Array<{ id: string; name: string; domain: string; routes: string; laya: string | null; viaLlms: boolean }>;
  /** Checked, not removed by you or the check, but no route confirmed. */
  unconfirmed: number;
  removed: number;
}
export function contactSummary(candidates: Candidate[]): ContactSummary {
  const out: ContactSummary = { checked: 0, reachable: [], unconfirmed: 0, removed: 0 };
  for (const c of candidates) {
    const contact = c.fit.find((f) => f.criterion === "contact");
    if (!contact) continue;
    out.checked++;
    if (c.removed) out.removed++;
    if (contact.matched && !c.removed) {
      const laya = c.fit.find((f) => f.criterion === "laya");
      out.reachable.push({ id: c.id, name: c.name, domain: c.domain, routes: contact.value, laya: laya ? laya.value : null, viaLlms: contact.via === "llms" });
    } else if (!contact.matched && !c.removed) out.unconfirmed++;
  }
  return out;
}
