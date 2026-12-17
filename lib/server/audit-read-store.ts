/**
 * Milestone 6 (FR-LOG-4): reading the audit log for an Admin (the port, the in-memory half used by the offline tests and the Supabase half). READ ONLY: this file never inserts, updates or deletes
 * an `audit_events` row (the log is append-only; the grants and the scan rule say the same). Every method uses the service role and filters by the verified organization id (ERR-CO-025).
 *
 * Privacy rule: this layer returns the stored row as it is; `audit-service.ts` removes every unsafe detail key before a row leaves the server. A failure logs the database error CODE only.
 *
 * Paging is a keyset on the identity id (newest first): `cursor` is the id of the last row of the previous page, the next page holds smaller ids. One extra row is read to know whether
 * another page exists.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import type { FakeStore } from "./fake-store";

/** One stored audit row. */
export interface AuditStoredRow {
  id: number;
  at: string;
  action: string;
  actor: string | null;
  target_type: string | null;
  target_id: string | null;
  details: Record<string, unknown>;
}

export interface AuditReadFilter {
  /** How many rows (the caller has checked 1..AUDIT_PAGE_MAX). */
  limit: number;
  /** Only rows with an id below this one. */
  cursor?: number;
  action?: string;
  /** Inclusive start (an ISO time). */
  fromIso?: string;
  /** Exclusive end (an ISO time). */
  toIso?: string;
}

export interface AuditReadStore {
  /** Newest first, at most `limit + 1` rows (the extra row tells the caller there is a next page). */
  listAuditEvents(orgId: string, f: AuditReadFilter): Promise<AuditStoredRow[]>;
}

/** The in-memory half (offline tests). A row's id is its place in `store.audits` plus one; its time is `store.auditAt` (the time `audit()` ran). */
export function createFakeAuditReadMethods(store: FakeStore): AuditReadStore {
  return {
    async listAuditEvents(orgId, f) {
      const rows: AuditStoredRow[] = [];
      store.audits.forEach((e, i) => {
        if (e.orgId !== orgId) return;
        rows.push({ id: i + 1, at: store.auditAt[i] ?? new Date(0).toISOString(), action: e.action, actor: e.actor, target_type: e.targetType ?? null, target_id: e.targetId ?? null, details: structuredClone(e.details ?? {}) });
      });
      return rows
        .filter((r) => (f.cursor === undefined || r.id < f.cursor) && (f.action === undefined || r.action === f.action))
        .filter((r) => (f.fromIso === undefined || Date.parse(r.at) >= Date.parse(f.fromIso)) && (f.toIso === undefined || Date.parse(r.at) < Date.parse(f.toIso)))
        .sort((a, b) => b.id - a.id)
        .slice(0, f.limit + 1);
    },
  };
}

interface SupabaseDeps {
  db: () => SupabaseClient;
  fail: (where: string, error: { code?: string } | null) => never;
}

/** The Supabase half. Service role, filtered by the verified organization id. Select only. */
export function createAuditReadMethods({ db, fail }: SupabaseDeps): AuditReadStore {
  return {
    async listAuditEvents(orgId, f) {
      let q = db().from("audit_events").select("id, at, action, actor, target_type, target_id, details").eq("org_id", orgId);
      if (f.cursor !== undefined) q = q.lt("id", f.cursor);
      if (f.action !== undefined) q = q.eq("action", f.action);
      if (f.fromIso !== undefined) q = q.gte("at", f.fromIso);
      if (f.toIso !== undefined) q = q.lt("at", f.toIso);
      const { data, error } = await q.order("id", { ascending: false }).limit(f.limit + 1);
      if (error) fail("listAuditEvents", error);
      return (data ?? []).map((r) => {
        const x = r as Record<string, unknown>;
        return {
          id: Number(x.id),
          at: String(x.at),
          action: String(x.action),
          actor: typeof x.actor === "string" ? x.actor : null,
          target_type: typeof x.target_type === "string" ? x.target_type : null,
          target_id: typeof x.target_id === "string" ? x.target_id : null,
          details: x.details !== null && typeof x.details === "object" && !Array.isArray(x.details) ? (x.details as Record<string, unknown>) : {},
        };
      });
    },
  };
}
