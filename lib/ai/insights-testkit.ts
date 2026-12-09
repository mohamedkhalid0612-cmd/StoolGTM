/**
 * Test helpers for the AI box (CR-012): fact sheets built in memory, without the database or the fact-sheet builder.
 * Labels and units are the ones the server writes (lib/domain/insights-facts.ts), so the guard sees the same label numbers
 * ("the last 30 days") it sees in production. Used by tests only. Relative imports only.
 */
import { FACT_IDS, FactSheet, type FactId, type FactUnit, type FactValues } from "../contracts/insights";
import type { Role } from "../contracts/status";

export const TEST_FACT_LABELS: Record<FactId, { label: string; unit: FactUnit }> = {
  companies_total: { label: "All companies", unit: "companies" },
  companies_imported: { label: "Not researched yet", unit: "companies" },
  companies_queued: { label: "Queued for research", unit: "companies" },
  companies_researching: { label: "Researching now", unit: "companies" },
  companies_researched: { label: "Researched", unit: "companies" },
  companies_no_evidence: { label: "No evidence", unit: "companies" },
  companies_restricted: { label: "Restricted", unit: "companies" },
  companies_unreachable: { label: "Unreachable", unit: "companies" },
  companies_needs_resolution: { label: "Needs resolution", unit: "companies" },
  companies_on_hold: { label: "On hold", unit: "companies" },
  companies_suppressed: { label: "Suppressed", unit: "companies" },
  companies_blocked_existing_client: { label: "Existing client", unit: "companies" },
  companies_duplicate: { label: "Duplicate", unit: "companies" },
  companies_cancelled: { label: "Cancelled", unit: "companies" },
  companies_failed: { label: "Research failed", unit: "companies" },
  companies_cap_reached: { label: "Cap reached", unit: "companies" },
  companies_added_7d: { label: "Companies added in the last 7 days", unit: "companies" },
  companies_added_30d: { label: "Companies added in the last 30 days", unit: "companies" },
  research_running: { label: "Research queued or running", unit: "research_runs" },
  research_finished_30d: { label: "Research finished in the last 30 days", unit: "research_runs" },
  research_failed_30d: { label: "Research failed in the last 30 days", unit: "research_runs" },
  research_retryable: { label: "Failed research that can be tried again", unit: "research_runs" },
  research_used_this_month: { label: "Research used this month", unit: "research_runs" },
  research_limit_per_month: { label: "Research allowed per month", unit: "research_runs" },
  holds_open: { label: "Open holds", unit: "holds" },
  imports_completed_30d: { label: "Imports finished in the last 30 days", unit: "imports" },
  icp_complete: { label: "ICP complete", unit: "yes_no" },
  icp_confidence: { label: "ICP confidence (out of 100)", unit: "score" },
  offers_selected: { label: "Offers chosen", unit: "offers" },
  searches_used_24h: { label: "Company searches used in the last 24 hours", unit: "searches" },
  searches_limit_24h: { label: "Company searches allowed per 24 hours", unit: "searches" },
  shortlist_size_latest: { label: "Companies on the latest shortlist", unit: "companies" },
  shortlist_waiting: { label: "Shortlist waiting to be confirmed", unit: "yes_no" },
};

export const TEST_AS_OF = "2026-12-08T09:00:00.000Z";

/** A quiet organisation: every count 0, ICP complete, one offer chosen, no search yet. */
export const QUIET_VALUES: FactValues = {
  ...(Object.fromEntries(FACT_IDS.map((id) => [id, 0])) as FactValues),
  research_limit_per_month: 50,
  searches_limit_24h: 5,
  icp_complete: true,
  icp_confidence: 80,
  offers_selected: 1,
  shortlist_size_latest: null,
  shortlist_waiting: false,
};

/** A valid sheet from QUIET_VALUES with the given values changed. */
export function testSheet(values: Partial<FactValues> = {}): FactSheet {
  const all = { ...QUIET_VALUES, ...values };
  return FactSheet.parse({
    as_of: TEST_AS_OF,
    facts: FACT_IDS.map((id) => ({ id, label: TEST_FACT_LABELS[id].label, value: all[id], unit: TEST_FACT_LABELS[id].unit })),
  });
}

/** A seeded pseudo-random number generator (mulberry32), so a failing case can be found again. */
export function seeded(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A random but valid sheet: counts from 0 to large, some unknown (null), yes/no facts either way. */
export function randomSheet(rand: () => number): FactSheet {
  const count = (): number | null => {
    const r = rand();
    if (r < 0.08) return null;
    if (r < 0.35) return 0;
    if (r < 0.55) return 1;
    if (r < 0.85) return Math.floor(rand() * 40);
    return Math.floor(rand() * 20000);
  };
  const values = Object.fromEntries(
    FACT_IDS.map((id) => {
      const unit = TEST_FACT_LABELS[id].unit;
      if (unit === "yes_no") return [id, rand() < 0.1 ? null : rand() < 0.5];
      if (unit === "score") return [id, rand() < 0.3 ? null : Math.floor(rand() * 101)];
      return [id, count()];
    }),
  ) as FactValues;
  return testSheet(values);
}

/** The role sets a person can have (admin counts as every role). */
export const ROLE_SETS: Role[][] = [["admin"], ["researcher"], ["reviewer"], ["researcher", "reviewer"]];
