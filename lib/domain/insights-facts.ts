/**
 * CR-012 AI box: the fact sheet (kickoff decision 8, plan §4.5, AC69). Pure: no I/O; the service gathers the counts.
 *
 * The sheet holds the organisation's own NUMBERS with labels written here, by code. It never holds a company name, a note,
 * an email address or page text, so nothing on it can carry an instruction to the model. The server, not the model, turns
 * the fact ids an answer cites into the "Numbers used" list (`resolveNumbersUsed`), so every number the box shows comes from here.
 */
import {
  CompanyStatus,
  FACT_IDS,
  FactSheet,
  INSIGHT_FACTS_CITED_MAX,
  isIcpComplete,
  type Candidate,
  type DiscoveryRun,
  type FactId,
  type FactUnit,
  type InsightFact,
} from "@/lib/contracts";
import { isStale, toConfirm } from "./discovery";
import type { IcpRow } from "./icp";
import { analyze, bodyOf } from "./icp-analysis";

/** Everything the sheet is built from. Counts are whole numbers; the service reads them for one organisation only. */
export interface FactInputs {
  /** Companies per status today (every status present). */
  companiesByStatus: Record<CompanyStatus, number>;
  /** Companies created in the last 7 and 30 days (`companies.created_at`). */
  companiesAdded7d: number;
  companiesAdded30d: number;
  /** Research runs queued or running. */
  researchRunning: number;
  /** Research runs that ended in the last 30 days with a result other than FAILED (a cancelled run is not counted). */
  researchFinished30d: number;
  /** Research runs that ended FAILED in the last 30 days. */
  researchFailed30d: number;
  /** Research runs that failed and can still be tried again (fewer than MAX_RUN_ATTEMPTS attempts). */
  researchRetryable: number;
  /** Research started in the cap's month, and the monthly cap. */
  researchUsedThisMonth: number;
  researchLimitPerMonth: number;
  /** Holds not yet released (manual and automatic). */
  holdsOpen: number;
  /** Imports that completed in the last 30 days. */
  importsCompleted30d: number;
  /** A complete ICP version exists, and its confidence score (null when it has no review yet). */
  icpComplete: boolean;
  icpConfidence: number | null;
  /** Offers selected for the current complete ICP version that still exist (0 to 2). */
  offersSelected: number;
  /** Company searches started in the last 24 hours (the same count as the Discover page), and the daily limit. */
  searchesUsed24h: number;
  searchesLimit24h: number;
  /** Companies kept on the latest company search's shortlist, or null when no search has run. */
  shortlistSizeLatest: number | null;
  /** The latest shortlist can be confirmed now (not confirmed, not out of date, at least one company kept). */
  shortlistWaiting: boolean;
}

interface FactDefinition {
  label: string;
  unit: FactUnit;
  href?: string;
}

const statusHref = (s: CompanyStatus): string => `/companies?status=${s}`;

/**
 * The label, unit and link of every fact. Labels follow the product's own words (status names as on the badges; "Needs
 * resolution" per Companies choice N1; "Not researched yet", "On hold" and "Research failed" as on the Home board).
 */
export const FACT_DEFINITIONS: Record<FactId, FactDefinition> = {
  companies_total: { label: "All companies", unit: "companies", href: "/companies" },
  companies_imported: { label: "Not researched yet", unit: "companies", href: statusHref("IMPORTED") },
  companies_queued: { label: "Queued for research", unit: "companies", href: statusHref("QUEUED") },
  companies_researching: { label: "Researching now", unit: "companies", href: statusHref("RESEARCHING") },
  companies_researched: { label: "Researched", unit: "companies", href: statusHref("RESEARCHED") },
  companies_no_evidence: { label: "No evidence", unit: "companies", href: statusHref("NO_EVIDENCE") },
  companies_restricted: { label: "Restricted", unit: "companies", href: statusHref("RESTRICTED") },
  companies_unreachable: { label: "Unreachable", unit: "companies", href: statusHref("UNREACHABLE") },
  companies_needs_resolution: { label: "Needs resolution", unit: "companies", href: statusHref("NEEDS_RESOLUTION") },
  companies_on_hold: { label: "On hold", unit: "companies", href: "/holds" },
  companies_suppressed: { label: "Suppressed", unit: "companies", href: statusHref("SUPPRESSED") },
  companies_blocked_existing_client: { label: "Existing client", unit: "companies", href: statusHref("BLOCKED_EXISTING_CLIENT") },
  companies_duplicate: { label: "Duplicate", unit: "companies", href: statusHref("DUPLICATE") },
  companies_cancelled: { label: "Cancelled", unit: "companies", href: statusHref("CANCELLED") },
  companies_failed: { label: "Research failed", unit: "companies", href: statusHref("FAILED") },
  companies_cap_reached: { label: "Cap reached", unit: "companies", href: statusHref("CAP_REACHED") },
  companies_added_7d: { label: "Companies added in the last 7 days", unit: "companies", href: "/companies" },
  companies_added_30d: { label: "Companies added in the last 30 days", unit: "companies", href: "/companies" },
  research_running: { label: "Research queued or running", unit: "research_runs" },
  research_finished_30d: { label: "Research finished in the last 30 days", unit: "research_runs" },
  research_failed_30d: { label: "Research failed in the last 30 days", unit: "research_runs" },
  research_retryable: { label: "Failed research that can be tried again", unit: "research_runs", href: statusHref("FAILED") },
  research_used_this_month: { label: "Research used this month", unit: "research_runs" },
  research_limit_per_month: { label: "Research allowed per month", unit: "research_runs" },
  holds_open: { label: "Open holds", unit: "holds", href: "/holds" },
  imports_completed_30d: { label: "Imports finished in the last 30 days", unit: "imports", href: "/import" },
  icp_complete: { label: "ICP complete", unit: "yes_no", href: "/icp" },
  icp_confidence: { label: "ICP confidence (out of 100)", unit: "score", href: "/icp" },
  offers_selected: { label: "Offers chosen", unit: "offers", href: "/offers" },
  searches_used_24h: { label: "Company searches used in the last 24 hours", unit: "searches", href: "/discover" },
  searches_limit_24h: { label: "Company searches allowed per 24 hours", unit: "searches", href: "/discover" },
  shortlist_size_latest: { label: "Companies on the latest shortlist", unit: "companies", href: "/discover" },
  shortlist_waiting: { label: "Shortlist waiting to be confirmed", unit: "yes_no", href: "/discover" },
};

/** A count as the sheet holds it: a whole number of at least 0. */
const count = (v: number): number => (Number.isFinite(v) ? Math.max(0, Math.floor(v)) : 0);
const countOrNull = (v: number | null): number | null => (v === null ? null : count(v));

/** The value of every fact, from the inputs. */
function valuesOf(i: FactInputs): Record<FactId, InsightFact["value"]> {
  const byStatus = Object.fromEntries(CompanyStatus.options.map((s) => [`companies_${s.toLowerCase()}`, count(i.companiesByStatus[s] ?? 0)]));
  const total = CompanyStatus.options.reduce((sum, s) => sum + count(i.companiesByStatus[s] ?? 0), 0);
  const limit = count(i.searchesLimit24h);
  return {
    ...(byStatus as Record<`companies_${Lowercase<CompanyStatus>}`, number>),
    companies_total: total,
    companies_added_7d: count(i.companiesAdded7d),
    companies_added_30d: count(i.companiesAdded30d),
    research_running: count(i.researchRunning),
    research_finished_30d: count(i.researchFinished30d),
    research_failed_30d: count(i.researchFailed30d),
    research_retryable: count(i.researchRetryable),
    research_used_this_month: count(i.researchUsedThisMonth),
    research_limit_per_month: count(i.researchLimitPerMonth),
    holds_open: count(i.holdsOpen),
    imports_completed_30d: count(i.importsCompleted30d),
    icp_complete: i.icpComplete,
    icp_confidence: i.icpConfidence === null ? null : Math.min(100, count(i.icpConfidence)),
    offers_selected: count(i.offersSelected),
    // the same number the Discover page shows: never above the limit
    searches_used_24h: Math.min(count(i.searchesUsed24h), limit),
    searches_limit_24h: limit,
    shortlist_size_latest: countOrNull(i.shortlistSizeLatest),
    shortlist_waiting: i.shortlistWaiting,
  };
}

/** The fact sheet: every fact exactly once, in the contract's order. Throws when the result does not fit the contract (a bug, never user data). */
export function buildFactSheet(inputs: FactInputs, asOf: string): FactSheet {
  const values = valuesOf(inputs);
  return FactSheet.parse({
    as_of: asOf,
    facts: FACT_IDS.map((id) => {
      const d = FACT_DEFINITIONS[id];
      return { id, label: d.label, value: values[id], unit: d.unit, ...(d.href ? { href: d.href } : {}) };
    }),
  });
}

/**
 * "Numbers used": the facts an answer cites, copied from the sheet (never from the model's text), in the order cited, each once.
 * Throws when an id is not on the sheet or more than INSIGHT_FACTS_CITED_MAX are cited: the guard rejects such a reply first,
 * so reaching this is a bug and the answer is not shown.
 */
export function resolveNumbersUsed(sheet: FactSheet, factIds: readonly string[]): InsightFact[] {
  const byId = new Map(sheet.facts.map((f) => [f.id as string, f]));
  const out: InsightFact[] = [];
  for (const id of new Set(factIds)) {
    const fact = byId.get(id);
    if (!fact) throw new Error("An answer cited a fact that is not on the sheet");
    out.push({ ...fact });
  }
  if (out.length > INSIGHT_FACTS_CITED_MAX) throw new Error("An answer cited too many facts");
  return out;
}

/**
 * ICP facts: the current (latest complete) version, and its confidence as the ICP page shows it (recomputed by code when read,
 * like GET /api/icp). Confidence is null when there is no complete version or the version has no review.
 */
export function icpFacts(rows: readonly IcpRow[]): { version: number | null; complete: boolean; confidence: number | null } {
  const current = [...rows].sort((a, b) => b.version - a.version).find((r) => isIcpComplete(r));
  if (!current) return { version: null, complete: false, confidence: null };
  if (!current.analysis) return { version: current.version, complete: true, confidence: null };
  const analysis = analyze(bodyOf({ criteria: current.criteria, profile: current.profile ?? undefined, evidence: current.evidence }));
  return { version: current.version, complete: true, confidence: analysis.confidence.score };
}

/**
 * Latest-shortlist facts. `current` is the selected offer of the current complete ICP version (null when there is none): a shortlist
 * made for another version or offer is out of date and cannot be confirmed, exactly as POST /api/discovery/runs/[id]/confirm decides.
 */
export function shortlistFacts(
  run: Pick<DiscoveryRun, "status" | "icp_version" | "offer_id"> | null,
  candidates: readonly Candidate[],
  current: { icp_version: number; offer_id: string } | null,
): { size: number | null; waiting: boolean } {
  if (!run) return { size: null, waiting: false };
  const kept = candidates.filter((c) => !c.removed).length;
  const waiting = run.status === "SHORTLISTED" && !isStale(run, current) && toConfirm(candidates).length > 0;
  return { size: kept, waiting };
}
