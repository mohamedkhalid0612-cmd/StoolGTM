/**
 * CR-012 Home dashboard data (kickoff decisions 2, 5 and 6, plan 4.2): the activity rows of one UTC window and today's counts.
 * Read only. Every method filters by the verified organisation id (NFR-SEC-1), and the Supabase reads run through the USER session,
 * so RLS (`org_id = private.current_org_id()`, all roles read these tables) applies as well. Never the audit log (decision 3).
 *
 * - `createDashboardMethods`: the Supabase implementation, spread into `createStore()` in supabase-store.ts.
 * - `fakeActivitySources` / `fakeDashboardCounts`: the in-memory implementation behind FakeStore (offline tests only).
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { ACTIVE_RUN_STATUSES, CompanyStatus, ResearchOutcome, type HoldReason, type RunStatus } from "@/lib/contracts";
import { emptySources, type ActivitySources } from "@/lib/domain/activity";

/** Today's counts for `GET /api/dashboard/summary`. */
export interface DashboardCounts {
  /** Companies per status; a status with no company may be missing (the service fills in 0). */
  byStatus: Partial<Record<CompanyStatus, number>>;
  /** Holds not yet released (manual and automatic). */
  holdsOpen: number;
  /** Research runs queued or running. */
  researchActive: number;
}

export interface DashboardStore {
  /** The rows behind the activity metrics whose own timestamp is in [sinceIso, untilIso), for this organisation only. */
  loadActivitySources(orgId: string, sinceIso: string, untilIso: string): Promise<ActivitySources>;
  loadDashboardCounts(orgId: string): Promise<DashboardCounts>;
}

// ---------- Supabase ----------

type DbResult<T> = PromiseLike<{ data: T[] | null; error: { code?: string } | null }>;

/** The helpers of supabase-store.ts this file uses, passed in so this file never imports next/headers or the Supabase clients. */
export interface DashboardDbHelpers {
  /** The caller's session client (RLS applies). */
  userDb: () => Promise<SupabaseClient>;
  fail: (where: string, error: { code?: string } | null) => never;
  fetchAll: <T>(where: string, build: (from: number, to: number) => DbResult<T>) => Promise<T[]>;
}

type Row = Record<string, unknown>;

export function createDashboardMethods({ userDb, fail, fetchAll }: DashboardDbHelpers): DashboardStore {
  return {
    async loadActivitySources(orgId, sinceIso, untilIso) {
      if (sinceIso >= untilIso) return emptySources();
      const db = await userDb();
      /**
       * Every row of `table` whose `column` is inside the window (optionally only rows whose `only` column holds one of the values),
       * in a stable order so the 1,000-row pages never skip or repeat a row.
       */
      const inWindow = (table: string, column: string, columns: string, only?: [string, readonly string[]]) =>
        fetchAll<Row>(`loadActivitySources.${table}.${column}`, (from, to) => {
          let q = db.from(table).select(columns).eq("org_id", orgId).gte(column, sinceIso).lt(column, untilIso);
          if (only) q = q.in(only[0], only[1]);
          return q.order(column, { ascending: true }).order("id", { ascending: true }).range(from, to) as unknown as DbResult<Row>;
        });
      const [companies, imports, started, ended, searches, confirmed, placed, released, selections, icps] = await Promise.all([
        inWindow("companies", "created_at", "id, created_at"),
        inWindow("import_jobs", "created_at", "id, created_at, status, counts", ["status", ["completed"]]),
        inWindow("research_runs", "created_at", "id, created_at"),
        inWindow("research_runs", "ended_at", "id, ended_at, status", ["status", ResearchOutcome.options]),
        inWindow("discovery_runs", "created_at", "id, created_at"),
        inWindow("discovery_runs", "confirmed_at", "id, confirmed_at"),
        inWindow("holds", "placed_at", "id, placed_at, reason", ["reason", ["MANUAL"]]),
        inWindow("holds", "released_at", "id, released_at, reason", ["reason", ["MANUAL"]]),
        inWindow("offer_selections", "selected_at", "id, selected_at"),
        inWindow("icp_versions", "created_at", "id, created_at"),
      ]);
      const at = (column: string) => (r: Row) => r[column] as string;
      return {
        companiesCreated: companies.map(at("created_at")),
        imports: imports.map((r) => ({ at: r.created_at as string, status: r.status as string, accepted: acceptedOf(r.counts) })),
        researchCreated: started.map(at("created_at")),
        researchEnded: ended.map((r) => ({ at: r.ended_at as string, status: r.status as string })),
        discoveryCreated: searches.map(at("created_at")),
        discoveryConfirmed: confirmed.map(at("confirmed_at")),
        holdsPlaced: placed.map((r) => ({ at: r.placed_at as string, reason: r.reason as string })),
        holdsReleased: released.map((r) => ({ at: r.released_at as string, reason: r.reason as string })),
        offerSelections: selections.map(at("selected_at")),
        icpVersionsCreated: icps.map(at("created_at")),
      };
    },

    async loadDashboardCounts(orgId) {
      const db = await userDb();
      const count = async (where: string, query: PromiseLike<{ count: number | null; error: { code?: string } | null }>) => {
        const { count: n, error } = await query;
        if (error) fail(where, error);
        return n ?? 0;
      };
      const head = (table: string) => db.from(table).select("id", { count: "exact", head: true }).eq("org_id", orgId);
      const [perStatus, holdsOpen, researchActive] = await Promise.all([
        Promise.all(CompanyStatus.options.map(async (s) => [s, await count("loadDashboardCounts.companies", head("companies").eq("status", s))] as const)),
        count("loadDashboardCounts.holds", head("holds").is("released_at", null)),
        count("loadDashboardCounts.runs", head("research_runs").in("status", [...ACTIVE_RUN_STATUSES])),
      ]);
      return { byStatus: Object.fromEntries(perStatus), holdsOpen, researchActive };
    },
  };
}

/** `import_jobs.counts.accepted`, 0 when the counts are missing or malformed. */
function acceptedOf(counts: unknown): number {
  const n = counts && typeof counts === "object" ? (counts as { accepted?: unknown }).accepted : undefined;
  return typeof n === "number" && Number.isInteger(n) && n > 0 ? n : 0;
}

// ---------- In memory (FakeStore, offline tests only) ----------

/** The FakeStore arrays the in-memory implementation reads (the same rows the database keeps). */
export interface FakeDashboardRows {
  companies: { org_id: string; status: CompanyStatus; created_at: string }[];
  importJobs: { org_id: string; status: string; counts: { accepted: number }; created_at: string }[];
  runs: { org_id: string; status: RunStatus; created_at: string; ended_at: string | null }[];
  discoveryRuns: { org_id: string; created_at: string; confirmed_at: string | null }[];
  holds: { org_id: string; reason: HoldReason; placed_at: string; released_at: string | null }[];
  selections: { org_id: string; selected_at: string }[];
  icps: { org_id: string; created_at: string }[];
}

export function fakeActivitySources(s: FakeDashboardRows, orgId: string, sinceIso: string, untilIso: string): ActivitySources {
  const since = Date.parse(sinceIso);
  const until = Date.parse(untilIso);
  const inside = (t: string | null): t is string => t !== null && Date.parse(t) >= since && Date.parse(t) < until;
  const mine = <T extends { org_id: string }>(rows: T[]) => rows.filter((r) => r.org_id === orgId);
  const holds = mine(s.holds).filter((h) => h.reason === "MANUAL");
  return {
    companiesCreated: mine(s.companies).map((c) => c.created_at).filter(inside),
    imports: mine(s.importJobs).filter((j) => j.status === "completed" && inside(j.created_at)).map((j) => ({ at: j.created_at, status: j.status, accepted: acceptedOf(j.counts) })),
    researchCreated: mine(s.runs).map((r) => r.created_at).filter(inside),
    researchEnded: mine(s.runs).filter((r) => (ResearchOutcome.options as readonly string[]).includes(r.status) && inside(r.ended_at)).map((r) => ({ at: r.ended_at as string, status: r.status })),
    discoveryCreated: mine(s.discoveryRuns).map((r) => r.created_at).filter(inside),
    discoveryConfirmed: mine(s.discoveryRuns).map((r) => r.confirmed_at).filter(inside),
    holdsPlaced: holds.filter((h) => inside(h.placed_at)).map((h) => ({ at: h.placed_at, reason: h.reason })),
    holdsReleased: holds.filter((h) => inside(h.released_at)).map((h) => ({ at: h.released_at as string, reason: h.reason })),
    offerSelections: mine(s.selections).map((x) => x.selected_at).filter(inside),
    icpVersionsCreated: mine(s.icps).map((r) => r.created_at).filter(inside),
  };
}

export function fakeDashboardCounts(s: FakeDashboardRows, orgId: string): DashboardCounts {
  const byStatus: Partial<Record<CompanyStatus, number>> = {};
  for (const c of s.companies) if (c.org_id === orgId) byStatus[c.status] = (byStatus[c.status] ?? 0) + 1;
  return {
    byStatus,
    holdsOpen: s.holds.filter((h) => h.org_id === orgId && h.released_at === null).length,
    researchActive: s.runs.filter((r) => r.org_id === orgId && (ACTIVE_RUN_STATUSES as readonly string[]).includes(r.status)).length,
  };
}
