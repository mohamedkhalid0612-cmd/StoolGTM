/**
 * CR-012 decision 15 (Holds and Lists choice 2 A): who placed each open hold and when, for the held list (`GET /api/companies?status=ON_HOLD`).
 * The port (part of `Store`) and its Supabase half, registered in supabase-store.ts with one line; the fake half is in fake-store.ts.
 * Reads `holds.placed_by` and `placed_at`, which exist since M0: no migration.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import type { HoldReason } from "@/lib/contracts";

/** An open hold (not released). At most one per company (`holds_one_open_per_company`). */
export interface OpenHoldRow {
  company_id: string;
  reason: HoldReason;
  /** The person who placed it; an import's automatic hold records the importing user. Null when no person is recorded. */
  placed_by: string | null;
  placed_at: string;
}

export interface HeldListStore {
  /** The OPEN holds of these companies of the organization (user session, RLS applies; also filtered by org_id). Companies of another organization give nothing. */
  listOpenHolds(orgId: string, companyIds: string[]): Promise<OpenHoldRow[]>;
}

/** The held list asks for one page (at most 100 companies), so one request is the normal case; the chunk keeps the URL short anyway. */
const IDS_PER_REQUEST = 100;

/** Supabase half. `userClient` and `fail` are supabase-store.ts's own helpers, passed in so this file adds no second client set-up. */
export function createHeldListMethods(userClient: () => Promise<SupabaseClient>, fail: (where: string, error: { code?: string } | null) => never): HeldListStore {
  return {
    async listOpenHolds(orgId, companyIds) {
      const ids = [...new Set(companyIds)];
      if (ids.length === 0) return [];
      const db = await userClient();
      const out: OpenHoldRow[] = [];
      for (let i = 0; i < ids.length; i += IDS_PER_REQUEST) {
        const { data, error } = await db
          .from("holds")
          .select("company_id, reason, placed_by, placed_at")
          .eq("org_id", orgId)
          .in("company_id", ids.slice(i, i + IDS_PER_REQUEST))
          .is("released_at", null);
        if (error) fail("listOpenHolds", error);
        out.push(...((data ?? []) as OpenHoldRow[]));
      }
      return out;
    },
  };
}
