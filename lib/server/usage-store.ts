/**
 * Milestone 6, caps and usage: the three reads the cap helper needs besides the monthly counters that already exist (`getUsage` and `incrementUsage` in the M3 store). The port, the
 * in-memory half used by the offline tests and the Supabase half. Every method filters by the verified organization id (service role, ERR-CO-025).
 *
 * Privacy rule: numbers, ids and fixed words only. Nothing here reads or returns a name, a link, an address or a text.
 *
 * No migration is needed: the limits live in `organizations.caps` (already there), the counters in `usage_counters`, and the once-a-day refusal check reads
 * `audit_events` (read only; the log is append-only and this file never changes it).
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import type { CapMetric } from "@/lib/contracts/governance";
import type { FakeStore } from "./fake-store";

export interface UsageStore {
  /** The raw `organizations.caps` value of the organization (read it with `capsOf`). `{}` when the organization has none. */
  readOrgCapsJson(orgId: string): Promise<unknown>;
  /** How many companies the organization holds. */
  countCompaniesOf(orgId: string): Promise<number>;
  /** Was a `CAP_REACHED` row already written for this organization, this metric and this day (`YYYY-MM-DD`, UTC)? One row per refusal day is enough. */
  hasCapRefusalOn(orgId: string, metric: CapMetric, day: string): Promise<boolean>;
}

/** The in-memory half (offline tests). */
export function createFakeUsageMethods(store: FakeStore): UsageStore {
  return {
    async readOrgCapsJson(orgId) {
      return store.caps.get(orgId) ?? {};
    },
    async countCompaniesOf(orgId) {
      return store.companies.filter((c) => c.org_id === orgId).length;
    },
    async hasCapRefusalOn(orgId, metric, day) {
      return store.audits.some((a) => a.orgId === orgId && a.action === "CAP_REACHED" && a.details?.metric === metric && a.details?.day === day);
    },
  };
}

interface SupabaseDeps {
  db: () => SupabaseClient;
  fail: (where: string, error: { code?: string } | null) => never;
}

/** The Supabase half. Service role, every query filtered by the verified organization id. */
export function createUsageMethods({ db, fail }: SupabaseDeps): UsageStore {
  return {
    async readOrgCapsJson(orgId) {
      const { data, error } = await db().from("organizations").select("caps").eq("id", orgId).maybeSingle();
      if (error) fail("readOrgCapsJson", error);
      return data?.caps ?? {};
    },

    async countCompaniesOf(orgId) {
      const { count, error } = await db().from("companies").select("id", { count: "exact", head: true }).eq("org_id", orgId);
      if (error) fail("countCompaniesOf", error);
      return count ?? 0;
    },

    async hasCapRefusalOn(orgId, metric, day) {
      const { data, error } = await db()
        .from("audit_events")
        .select("id")
        .eq("org_id", orgId)
        .eq("action", "CAP_REACHED")
        .eq("details->>metric", metric)
        .eq("details->>day", day)
        .limit(1);
      if (error) fail("hasCapRefusalOn", error);
      return (data ?? []).length > 0;
    },
  };
}
