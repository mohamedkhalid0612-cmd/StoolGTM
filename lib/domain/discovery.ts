/**
 * Lead discovery, pure rules (CR-006, M4b). No I/O. The service calls these; the unit tests cover them.
 * Search results are untrusted data: nothing here reads a model, a network or a database.
 */
import {
  Candidate,
  DISCOVERY_RUNS_PER_DAY,
  MIN_FILL_CRITERIA,
  DiscoveryCounts,
  DiscoveryQuery,
  SHORTLIST_SIZE,
  discoverySourceOfRecord,
  type DiscoveryRun,
  type DiscoveryState,
  type ImportRowResult,
} from "@/lib/contracts";
import type { RawRow } from "./import-rows";

/** A candidate as the discovery logic returns it: ranked, no ids, no review state. */
export type DiscoveredCandidate = Omit<Candidate, "id" | "run_id" | "removed" | "gate_result" | "company_id" | "research_started">;

/** A run that is still SEARCHING after this long is treated as failed (the request that made it died). */
export const SEARCH_TIMEOUT_MS = 10 * 60 * 1000;
export const STALE_MESSAGE = "This shortlist is out of date. Find companies again.";
export const SEARCH_LOST_MESSAGE = "The search did not finish. Please try again.";

/**
 * Stale rule: a run belongs to ONE ICP version and ONE selected offer. When the current ICP version or the selected offer is different (or there
 * is no selected offer any more), the shortlist is old. `current` is the gate's context, or null when the gate would refuse.
 */
export function isStale(run: Pick<DiscoveryRun, "icp_version" | "offer_id">, current: { icp_version: number; offer_id: string } | null): boolean {
  if (!current) return true;
  return run.icp_version !== current.icp_version || run.offer_id !== current.offer_id;
}

export const emptyDiscoveryCounts = (): DiscoveryCounts => ({ raw: 0, not_a_company: 0, own_domain: 0, excluded: 0, no_quote: 0, duplicates_in_run: 0, shortlisted: 0 });

/** The page state: the latest run, its candidates in rank order, today's use of the allowance, and whether the run is old. */
export function buildDiscoveryState(input: { run: DiscoveryRun | null; candidates: readonly Candidate[]; runsToday: number; current: { icp_version: number; offer_id: string } | null }): DiscoveryState {
  const { run } = input;
  return {
    run,
    candidates: run ? [...input.candidates].sort((a, b) => a.rank - b.rank) : [],
    runs_today: Math.min(Math.max(0, input.runsToday), DISCOVERY_RUNS_PER_DAY),
    runs_per_day: DISCOVERY_RUNS_PER_DAY,
    stale: run ? isStale(run, input.current) : false,
  };
}

export interface AcceptedOutcome {
  queries: DiscoveryRun["queries"];
  candidates: DiscoveredCandidate[];
  counts: DiscoveryCounts;
}

const ranked = (a: DiscoveredCandidate, b: DiscoveredCandidate) => a.rank - b.rank;

/**
 * Defence in depth for what the discovery logic returned: the server re-checks the shape and the hard rules before saving anything.
 * A candidate without a source URL and a quote, or with an empty domain, is dropped; a domain repeats at most once; at most SHORTLIST_SIZE stay;
 * ranks are renumbered 1..n in the order given (the logic already ranked them). Returns null when the outcome does not fit the contract at all.
 */
export function acceptOutcome(raw: { queries: unknown; candidates: unknown; counts: unknown }): AcceptedOutcome | null {
  if (!Array.isArray(raw.queries) || !Array.isArray(raw.candidates)) return null;
  const queries = raw.queries.map((q) => DiscoveryQuery.safeParse(q));
  if (queries.some((q) => !q.success) || queries.length > 4) return null;
  // `shortlisted` is set from what is kept below; it is clamped first so a longer list (cut to 25 here) does not make the counts unreadable.
  const given = raw.counts && typeof raw.counts === "object" ? (raw.counts as Record<string, unknown>) : {};
  const counts = DiscoveryCounts.safeParse({ ...given, shortlisted: 0 });
  if (!counts.success) return null;

  const seen = new Set<string>();
  const kept: DiscoveredCandidate[] = [];
  let weak = 0;
  const shape = Candidate.omit({ id: true, run_id: true, removed: true, gate_result: true, company_id: true, research_started: true });
  const input = [...raw.candidates].map((c) => (c && typeof c === "object" ? (c as Record<string, unknown>) : {}));
  input.sort((a, b) => (typeof a.rank === "number" ? a.rank : 99) - (typeof b.rank === "number" ? b.rank : 99));
  for (const c of input) {
    const parsed = shape.safeParse({ ...pick(c), rank: 1 }); // the rank is renumbered below
    if (!parsed.success) continue;
    // Owner rule: a shortlisted company matches at least MIN_FILL_CRITERIA (the strong ones at least MIN_MATCHED_CRITERIA, decided by the logic). Re-counted from the fit items, not trusted from the count field.
    if (parsed.data.fit.filter((f) => f.matched && f.criterion !== "contact" && f.criterion !== "laya").length < MIN_FILL_CRITERIA || parsed.data.matched_count < MIN_FILL_CRITERIA) {
      weak++;
      continue;
    }
    if (!/^https?:\/\/\S+$/i.test(parsed.data.source_url) || /^https?:\/\/[^/]*@/i.test(parsed.data.source_url)) continue; // http(s) only, no credentials
    const domain = parsed.data.domain.toLowerCase();
    if (seen.has(domain)) continue;
    seen.add(domain);
    kept.push({ ...parsed.data, domain });
    if (kept.length === SHORTLIST_SIZE) break;
  }
  const candidates = kept.map((c, i) => ({ ...c, rank: i + 1 })).sort(ranked);
  return { queries: queries.map((q) => (q as { data: DiscoveryRun["queries"][number] }).data), candidates, counts: { ...counts.data, shortlisted: candidates.length, ...(weak > 0 || counts.data.weak_match !== undefined ? { weak_match: (counts.data.weak_match ?? 0) + weak } : {}) } };
}

/** Only the contract's candidate fields are copied: anything else the provider side put on the object never reaches the database. */
function pick(c: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const k of ["name", "domain", "country", "source_url", "quote", "fit", "fit_score", "matched_count", "checked_count"]) out[k] = c[k];
  return out;
}

/** The CSV-style row the import gates read for one discovered company. No attestation, no contact, no person data. */
export function candidateToRawRow(c: Pick<Candidate, "name" | "domain" | "country" | "source_url">, today: string): RawRow {
  return {
    company_name: c.name,
    domain: c.domain,
    country: c.country ?? "",
    source_of_record: discoverySourceOfRecord(c.source_url),
    collected_on: today,
  };
}

/** Which candidates the confirmation works on: not removed and not yet decided (a second confirm never repeats them). */
export const toConfirm = (candidates: readonly Candidate[]): Candidate[] => candidates.filter((c) => !c.removed && c.gate_result === null).sort((a, b) => a.rank - b.rank);

/** Counts by gate result over the candidates that were confirmed (removed ones are not counted). Zero counts are left out. */
export function tallyResults(candidates: readonly Pick<Candidate, "removed" | "gate_result" | "research_started">[]): { results: Record<string, number>; research_started: number } {
  const results: Record<string, number> = {};
  let started = 0;
  for (const c of candidates) {
    if (c.removed || !c.gate_result) continue;
    results[c.gate_result] = (results[c.gate_result] ?? 0) + 1;
    if (c.research_started) started++;
  }
  return { results, research_started: started };
}

/** A gate result that left a company record behind (the candidate links to it). Duplicates and invalid rows created nothing. */
export const createdCompany = (result: ImportRowResult): boolean => result !== "REJECTED_INVALID" && result !== "DUPLICATE";

/** The buying signals of one run: each fixed word at most once, in the order given. They belong to the run, never to the ICP. */
export const dedupeSignals = <T extends string>(signals: readonly T[]): T[] => [...new Set(signals)];
