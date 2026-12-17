/**
 * Milestone 6 (FR-CAP-5, AC34): the cancellation of an organization (the port, the in-memory half used by the offline tests and the Supabase half). Columns `organizations.cancelled_at` and
 * `organizations.delete_after` (migration 20261218020000, NOT APPLIED until the coordinator says so). Every method uses the service role and filters by the verified organization id (ERR-CO-025).
 *
 * Privacy rule: ids, times and fixed words only. Nothing here reads a name, a link, an address or a text. A failure logs the database error CODE only (`fail`).
 *
 * `markOrgCancelled` and `clearOrgCancel` are compare-and-set statements (one UPDATE with a condition), so two Admins pressing the button together cancel once, and an undo cannot run after the date.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import type { TaskRow } from "@/lib/domain/linkedin";
import type { FakeStore } from "./fake-store";
import { TASK_COLUMNS, taskRowOf } from "./linkedin-store";

export interface OrgCancellationRow {
  cancelled_at: string | null;
  delete_after: string | null;
}

export interface OrgCancelStore {
  /** The cancellation state of one organization. An organization that is not found reads as active (the caller has already checked the membership). */
  getOrgCancellation(orgId: string): Promise<OrgCancellationRow>;
  /** Compare-and-set: sets the two columns only while the organization is not cancelled. False when it already is. */
  markOrgCancelled(orgId: string, cancelledAt: string, deleteAfter: string): Promise<boolean>;
  /** Compare-and-set: clears the two columns only while the organization is cancelled and `delete_after` is after `now`. False otherwise. */
  clearOrgCancel(orgId: string, now: string): Promise<boolean>;
  /** The tasks no device holds yet (QUEUED or WAITING_FOR_CONNECTION), whoever queued them, oldest first, at most `limit`. */
  listUnclaimedTasks(orgId: string, limit: number): Promise<TaskRow[]>;
}

const UNCLAIMED = ["QUEUED", "WAITING_FOR_CONNECTION"] as const;

/** The in-memory half (offline tests). */
export function createFakeOrgCancelMethods(store: FakeStore): OrgCancelStore {
  return {
    async getOrgCancellation(orgId) {
      const c = store.orgCancel.get(orgId);
      return c ? { ...c } : { cancelled_at: null, delete_after: null };
    },
    async markOrgCancelled(orgId, cancelledAt, deleteAfter) {
      if (store.orgCancel.get(orgId)?.cancelled_at) return false;
      store.orgCancel.set(orgId, { cancelled_at: cancelledAt, delete_after: deleteAfter });
      return true;
    },
    async clearOrgCancel(orgId, now) {
      const c = store.orgCancel.get(orgId);
      if (!c?.cancelled_at || !c.delete_after || Date.parse(c.delete_after) <= Date.parse(now)) return false;
      store.orgCancel.delete(orgId);
      return true;
    },
    async listUnclaimedTasks(orgId, limit) {
      return store.linkedinTasks
        .filter((t) => t.org_id === orgId && (UNCLAIMED as readonly string[]).includes(t.state))
        .sort((a, b) => (a.queued_at === b.queued_at ? (a.id < b.id ? -1 : 1) : a.queued_at < b.queued_at ? -1 : 1))
        .slice(0, limit)
        .map((t) => structuredClone(t));
    },
  };
}

interface SupabaseDeps {
  db: () => SupabaseClient;
  fail: (where: string, error: { code?: string } | null) => never;
}

/** The Supabase half. Service role, every query filtered by the verified organization id. */
export function createOrgCancelMethods({ db, fail }: SupabaseDeps): OrgCancelStore {
  return {
    async getOrgCancellation(orgId) {
      const { data, error } = await db().from("organizations").select("cancelled_at, delete_after").eq("id", orgId).maybeSingle();
      if (error) fail("getOrgCancellation", error);
      const r = data as { cancelled_at?: string | null; delete_after?: string | null } | null;
      return { cancelled_at: r?.cancelled_at ?? null, delete_after: r?.delete_after ?? null };
    },

    async markOrgCancelled(orgId, cancelledAt, deleteAfter) {
      const { data, error } = await db().from("organizations").update({ cancelled_at: cancelledAt, delete_after: deleteAfter }).eq("id", orgId).is("cancelled_at", null).select("id");
      if (error) fail("markOrgCancelled", error);
      return (data ?? []).length > 0;
    },

    async clearOrgCancel(orgId, now) {
      const { data, error } = await db().from("organizations").update({ cancelled_at: null, delete_after: null }).eq("id", orgId).not("cancelled_at", "is", null).gt("delete_after", now).select("id");
      if (error) fail("clearOrgCancel", error);
      return (data ?? []).length > 0;
    },

    async listUnclaimedTasks(orgId, limit) {
      const { data, error } = await db()
        .from("linkedin_tasks")
        .select(TASK_COLUMNS)
        .eq("org_id", orgId)
        .in("state", [...UNCLAIMED])
        .order("queued_at", { ascending: true })
        .order("id", { ascending: true })
        .limit(limit);
      if (error) fail("listUnclaimedTasks", error);
      return (data ?? []).map((r) => taskRowOf(r as unknown as Parameters<typeof taskRowOf>[0]));
    },
  };
}
