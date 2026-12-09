/**
 * CR-012 AI box: the store methods behind the fact sheet (kickoff decision 8), with the Supabase and the in-memory (test) implementation.
 * Registered with one line each in store.ts (the port), supabase-store.ts and fake-store.ts.
 *
 * Counts only: no company name, note, email or page text is read, and every query filters by the organisation id (NFR-SEC-1).
 * Timestamps used are never rewritten (decision 2): `companies.created_at`, `research_runs.ended_at` (a run tried again counts once,
 * at its latest end) and `import_jobs.created_at`. The audit log is not read here.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { ACTIVE_RUN_STATUSES, CompanyStatus, MAX_RUN_ATTEMPTS, ResearchOutcome } from "@/lib/contracts";
import type { FakeStore } from "./fake-store";

/** The start of the 7-day and 30-day windows (ISO times, computed by the service after the session check). */
export interface InsightWindows {
  since7d: string;
  since30d: string;
}

export interface InsightCounts {
  /** Every status present, 0 when no company has it. */
  companiesByStatus: Record<CompanyStatus, number>;
  companiesAdded7d: number;
  companiesAdded30d: number;
  /** Runs queued or running. */
  researchRunning: number;
  /** Runs that ended in the window with a result other than FAILED (a cancelled run is not counted). */
  researchFinished30d: number;
  /** Runs that ended FAILED in the window. */
  researchFailed30d: number;
  /** FAILED runs with fewer than MAX_RUN_ATTEMPTS attempts (they can still be tried again). */
  researchRetryable: number;
  /** Holds not yet released (manual and automatic). */
  holdsOpen: number;
  /** Imports with status completed created in the window. */
  importsCompleted30d: number;
}

export interface InsightsStore {
  /** The organisation's counts for the AI box fact sheet (user session, RLS applies; numbers only). */
  insightCounts(orgId: string, windows: InsightWindows): Promise<InsightCounts>;
}

/** Outcomes that count as "finished": every result except FAILED (CANCELLED is not a result). */
const FINISHED = ResearchOutcome.options.filter((s) => s !== "FAILED");

type Fail = (where: string, error: { code?: string } | null) => never;
type CountResult = PromiseLike<{ count: number | null; error: { code?: string } | null }>;

/** The Supabase half. Head counts through the caller's session: every role reads its own organisation's rows (rls-matrix.md); no row is returned. */
export function createInsightsMethods(h: { userClient: () => Promise<SupabaseClient>; fail: Fail }): InsightsStore {
  return {
    async insightCounts(orgId, w) {
      const db = await h.userClient();
      const head = { count: "exact", head: true } as const;
      const n = async (where: string, q: CountResult): Promise<number> => {
        const { count, error } = await q;
        if (error) h.fail(`insightCounts.${where}`, error);
        return count ?? 0;
      };
      const companies = () => db.from("companies").select("id", head).eq("org_id", orgId);
      const runs = () => db.from("research_runs").select("id", head).eq("org_id", orgId);
      const statuses = CompanyStatus.options;
      const [byStatus, added7, added30, running, finished, failed, retryable, holds, imports] = await Promise.all([
        Promise.all(statuses.map((s) => n("status", companies().eq("status", s)))),
        n("added7d", companies().gte("created_at", w.since7d)),
        n("added30d", companies().gte("created_at", w.since30d)),
        n("running", runs().in("status", [...ACTIVE_RUN_STATUSES])),
        n("finished", runs().in("status", FINISHED).gte("ended_at", w.since30d)),
        n("failed", runs().eq("status", "FAILED").gte("ended_at", w.since30d)),
        n("retryable", runs().eq("status", "FAILED").lt("attempts", MAX_RUN_ATTEMPTS)),
        n("holds", db.from("holds").select("id", head).eq("org_id", orgId).is("released_at", null)),
        n("imports", db.from("import_jobs").select("id", head).eq("org_id", orgId).eq("status", "completed").gte("created_at", w.since30d)),
      ]);
      return {
        companiesByStatus: Object.fromEntries(statuses.map((s, i) => [s, byStatus[i] ?? 0])) as Record<CompanyStatus, number>,
        companiesAdded7d: added7,
        companiesAdded30d: added30,
        researchRunning: running,
        researchFinished30d: finished,
        researchFailed30d: failed,
        researchRetryable: retryable,
        holdsOpen: holds,
        importsCompleted30d: imports,
      };
    },
  };
}

/** The in-memory half (FakeStore, offline tests). The same rules as the queries above. */
export function fakeInsightCounts(s: FakeStore, orgId: string, w: InsightWindows): InsightCounts {
  const since = (t: string | null, from: string): boolean => t !== null && new Date(t).getTime() >= new Date(from).getTime();
  const companies = s.companies.filter((c) => c.org_id === orgId);
  const runs = s.runs.filter((r) => r.org_id === orgId);
  return {
    companiesByStatus: Object.fromEntries(CompanyStatus.options.map((st) => [st, companies.filter((c) => c.status === st).length])) as Record<CompanyStatus, number>,
    companiesAdded7d: companies.filter((c) => since(c.created_at, w.since7d)).length,
    companiesAdded30d: companies.filter((c) => since(c.created_at, w.since30d)).length,
    researchRunning: runs.filter((r) => (ACTIVE_RUN_STATUSES as readonly string[]).includes(r.status)).length,
    researchFinished30d: runs.filter((r) => (FINISHED as readonly string[]).includes(r.status) && since(r.ended_at, w.since30d)).length,
    researchFailed30d: runs.filter((r) => r.status === "FAILED" && since(r.ended_at, w.since30d)).length,
    researchRetryable: runs.filter((r) => r.status === "FAILED" && r.attempts < MAX_RUN_ATTEMPTS).length,
    holdsOpen: s.holds.filter((h) => h.org_id === orgId && h.released_at === null).length,
    importsCompleted30d: s.importJobs.filter((j) => j.org_id === orgId && j.status === "completed" && since(j.created_at, w.since30d)).length,
  };
}
