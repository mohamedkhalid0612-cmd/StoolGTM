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

type DbResult<T> = PromiseLike<{ data: T[] | null; error: { code?: string } | null }>;
type Row = Record<string, unknown>;

/**
 * The Supabase half, through the caller's session: every role reads its own organisation's rows (rls-matrix.md).
 * Six plain reads of narrow columns, counted here. Not 23 exact counts: on a live check 15 counts sent at once took between 0.2 s and 24 s
 * from one run to the next, while one `select` of the same rows took 0.2 to 0.7 s every time. Only ids, statuses and times are read.
 */
export function createInsightsMethods(h: {
  userClient: () => Promise<SupabaseClient>;
  fetchAll: <T>(where: string, build: (from: number, to: number) => DbResult<T>) => Promise<T[]>;
}): InsightsStore {
  return {
    async insightCounts(orgId, w) {
      const db = await h.userClient();
      const at = (t: unknown, from: string): boolean => typeof t === "string" && Date.parse(t) >= Date.parse(from);
      const [companies, running, ended, retryable, holds, imports] = await Promise.all([
        h.fetchAll<Row>("insightCounts.companies", (from, to) =>
          db.from("companies").select("id, status, created_at").eq("org_id", orgId).order("id", { ascending: true }).range(from, to) as unknown as DbResult<Row>,
        ),
        h.fetchAll<Row>("insightCounts.running", (from, to) =>
          db.from("research_runs").select("id").eq("org_id", orgId).in("status", [...ACTIVE_RUN_STATUSES]).order("id", { ascending: true }).range(from, to) as unknown as DbResult<Row>,
        ),
        h.fetchAll<Row>("insightCounts.ended", (from, to) =>
          db.from("research_runs").select("id, status").eq("org_id", orgId).in("status", [...FINISHED, "FAILED"]).gte("ended_at", w.since30d).order("id", { ascending: true }).range(from, to) as unknown as DbResult<Row>,
        ),
        h.fetchAll<Row>("insightCounts.retryable", (from, to) =>
          db.from("research_runs").select("id").eq("org_id", orgId).eq("status", "FAILED").lt("attempts", MAX_RUN_ATTEMPTS).order("id", { ascending: true }).range(from, to) as unknown as DbResult<Row>,
        ),
        h.fetchAll<Row>("insightCounts.holds", (from, to) =>
          db.from("holds").select("id").eq("org_id", orgId).is("released_at", null).order("id", { ascending: true }).range(from, to) as unknown as DbResult<Row>,
        ),
        h.fetchAll<Row>("insightCounts.imports", (from, to) =>
          db.from("import_jobs").select("id").eq("org_id", orgId).eq("status", "completed").gte("created_at", w.since30d).order("id", { ascending: true }).range(from, to) as unknown as DbResult<Row>,
        ),
      ]);
      const companiesByStatus = Object.fromEntries(CompanyStatus.options.map((s) => [s, 0])) as Record<CompanyStatus, number>;
      for (const c of companies) {
        const status = c.status as CompanyStatus;
        if (status in companiesByStatus) companiesByStatus[status] += 1;
      }
      return {
        companiesByStatus,
        companiesAdded7d: companies.filter((c) => at(c.created_at, w.since7d)).length,
        companiesAdded30d: companies.filter((c) => at(c.created_at, w.since30d)).length,
        researchRunning: running.length,
        researchFinished30d: ended.filter((r) => r.status !== "FAILED").length,
        researchFailed30d: ended.filter((r) => r.status === "FAILED").length,
        researchRetryable: retryable.length,
        holdsOpen: holds.length,
        importsCompleted30d: imports.length,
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
