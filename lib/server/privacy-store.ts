/**
 * Milestone 6 (WS-BE-3), privacy: the store port of the erase route and the retention job (the port, the in-memory half used by the offline tests and the Supabase half).
 *
 * Privacy rule: this file reads and returns ids, times and counts only. It never selects or returns a name, a profile link, an address or a message text, and a failure reports the database
 * error CODE only (`fail`).
 *
 * Rules every method keeps:
 *  - The erase methods filter every query by the verified organization id (service role, ERR-CO-025). The retention methods are housekeeping over ALL organizations (like
 *    `purgeExpiredReplies`): they read (id, org_id) pairs first and then delete each group with BOTH the organization id and the row ids in the filter, so no delete can reach a row of another organization.
 *  - Every retention method deletes at most `limit` rows per call and is idempotent: a second call finds nothing more to delete until more rows age out.
 *  - Never touched here: the suppression list, the client list, a company of an organization that is not being deleted, and the audit log (append-only; the only audit table access is one read).
 *  - A delete is always one call per table; the foreign keys of the schema remove what hangs below (a contact takes its tasks and replies, a draft takes its tasks and its outreach record).
 *
 * Needs migration 20261218030000 (the service role may delete finished LinkedIn tasks) and `organizations.delete_after` (written by WS-BE-2, read only here).
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import type { FakeStore } from "./fake-store";

/** A contact as the erase route needs it: ids only. */
export interface ContactToErase {
  id: string;
  company_id: string;
}

export interface ErasedCounts {
  contact_removed: boolean;
  tasks_removed: number;
  replies_removed: number;
  drafts_unlinked: number;
}

/** The states in which a LinkedIn task is over (the retention job removes only these, and only when old enough). */
export const FINISHED_TASK_STATES = ["COMPLETED", "FAILED", "CANCELLED"] as const;
/** A task in one of these states is still alive: its draft is never removed by the retention job. */
export const OPEN_TASK_STATES = ["QUEUED", "WAITING_FOR_CONNECTION", "CLAIMED", "NEEDS_PERSON"] as const;

export interface PrivacyStore {
  /** The contact when it belongs to this organization, else null (the caller answers 404: another organization's contact is never confirmed to exist). */
  getContactForErase(orgId: string, contactId: string): Promise<ContactToErase | null>;
  /** Removes the contact; its tasks and replies go with it. Counts what was removed and how many drafts lost their link to this person (a draft of one of its tasks or answering one of its replies). */
  eraseContactRows(orgId: string, contactId: string): Promise<ErasedCounts>;

  /** Findings created before `cutoff` (ISO time), at most `limit`. Returns how many were removed. */
  retentionDeleteFindings(cutoff: string, limit: number): Promise<number>;
  /** Drafts created before `cutoff`, at most `limit`. Never a draft that still has a live task, and never a draft that a newer draft still names as its parent. The audit entries stay. */
  retentionDeleteDrafts(cutoff: string, limit: number): Promise<number>;
  /** Run log entries written before `cutoff`, at most `limit`. */
  retentionDeleteRunLogs(cutoff: string, limit: number): Promise<number>;
  /** Finished LinkedIn tasks (COMPLETED, FAILED, CANCELLED) that finished before `cutoff`, at most `limit`. */
  retentionDeleteTasks(cutoff: string, limit: number): Promise<number>;
  /** Contacts created before `cutoff` with no use since (no task, reply, request or connection change at or after it) and not marked do-not-contact; their tasks and replies go with them. */
  retentionDeleteContacts(cutoff: string, limit: number): Promise<number>;

  /** The organizations whose `delete_after` has passed, oldest first, at most `limit`. Ids only. */
  listOrgsDueForDeletion(now: string, limit: number): Promise<string[]>;
  /**
   * One batch of an organization's deletion: removes up to `limit` of its companies (everything below a company goes with it), only while the organization's `delete_after` has passed.
   * `due` is false when it has not (nothing was touched); `remaining` is how many companies are left.
   */
  deleteOrgCompaniesBatch(orgId: string, now: string, limit: number): Promise<{ due: boolean; removed: number; remaining: number }>;
  /** Is there an `ORG_DELETED` audit row for this organization already (the one deletion record)? */
  hasDeletionRecord(orgId: string): Promise<boolean>;
  /** Deletes the organization row itself (and with it everything still below it), only while its `delete_after` has passed. True when it was deleted. */
  deleteOrganizationIfDue(orgId: string, now: string): Promise<boolean>;
}

// ---------------------------------------------------------------------------------------------------------------------
// The rule for drafts, shared by both halves (and tested on its own)
// ---------------------------------------------------------------------------------------------------------------------

/**
 * Which of `candidates` may be deleted now. A draft with a live task stays (its task would be removed with it). A draft that a draft OUTSIDE the delete set still names as its parent stays
 * (the parent link has no cascade), and this is repeated until the set is stable, because keeping one draft can make its own parent unsafe too.
 */
export function pickDeletableDrafts(candidates: readonly string[], children: ReadonlyMap<string, readonly string[]>, liveTaskDrafts: ReadonlySet<string>): string[] {
  const keep = new Set<string>(candidates.filter((id) => liveTaskDrafts.has(id)));
  let changed = true;
  while (changed) {
    changed = false;
    for (const id of candidates) {
      if (keep.has(id)) continue;
      if ((children.get(id) ?? []).some((child) => keep.has(child) || !candidates.includes(child))) {
        keep.add(id);
        changed = true;
      }
    }
  }
  return candidates.filter((id) => !keep.has(id));
}

/** True when a time is missing or older than the cutoff. */
const beforeOrNull = (t: string | null | undefined, cutoff: string): boolean => t === null || t === undefined || t < cutoff;

// ---------------------------------------------------------------------------------------------------------------------
// In-memory half (offline tests)
// ---------------------------------------------------------------------------------------------------------------------

/** Tests only: sets (or with null clears) the cancellation of an organization in the in-memory store (`store.orgCancel`, the same map the cancellation store reads: `delete_after` is what this file looks at). */
export function setOrgDeleteAfterForTest(store: FakeStore, orgId: string, at: string | null): void {
  if (at === null) store.orgCancel.delete(orgId);
  else store.orgCancel.set(orgId, { cancelled_at: new Date(Date.parse(at) - 30 * 86_400_000).toISOString(), delete_after: at });
}

type AnyRow = Record<string, unknown>;

export function createFakePrivacyMethods(store: FakeStore): PrivacyStore {
  /** Every array of rows the store keeps (the tables of the in-memory half). */
  const tables = (): AnyRow[][] => Object.values(store as unknown as Record<string, unknown>).filter((v): v is AnyRow[] => Array.isArray(v) && v.every((r) => typeof r === "object" && r !== null));
  const isDue = (orgId: string, now: string): boolean => {
    const at = store.orgCancel.get(orgId)?.delete_after ?? null;
    return at !== null && at <= now;
  };
  /** Removes the rows that match from one array in place; returns how many. */
  const removeWhere = <T,>(rows: T[], match: (r: T) => boolean): number => {
    let n = 0;
    for (let i = rows.length - 1; i >= 0; i -= 1) {
      if (match(rows[i] as T)) {
        rows.splice(i, 1);
        n += 1;
      }
    }
    return n;
  };
  /** What the database's foreign keys do when a contact goes: its tasks and replies go with it. */
  const cascadeContacts = (orgId: string, contactIds: ReadonlySet<string>): void => {
    removeWhere(store.linkedinTasks, (t) => t.org_id === orgId && t.contact_id !== null && contactIds.has(t.contact_id));
    removeWhere(store.replies, (r) => r.org_id === orgId && contactIds.has(r.contact_id));
  };
  /** What the foreign keys do when a draft goes: its tasks, outreach record, scores and decision go with it; replies and drafts that named it as an answer lose the link. */
  const cascadeDrafts = (orgId: string, draftIds: ReadonlySet<string>): void => {
    removeWhere(store.linkedinTasks, (t) => t.org_id === orgId && t.draft_id !== null && draftIds.has(t.draft_id));
    removeWhere(store.outreachMessages, (m) => m.org_id === orgId && draftIds.has(m.draft_id));
    removeWhere(store.personaScores, (p) => p.org_id === orgId && draftIds.has(p.draft_id));
    removeWhere(store.autopilotDecisions, (a) => a.org_id === orgId && draftIds.has(a.draft_id));
    for (const r of store.replies) if (r.org_id === orgId && r.answer_draft_id && draftIds.has(r.answer_draft_id)) r.answer_draft_id = null;
  };
  /** What the foreign keys do when companies go: every row of the organization that names one of them goes too (and the runs' log lines, the drafts' own children). */
  const cascadeCompanies = (orgId: string, companyIds: ReadonlySet<string>): void => {
    const runIds = new Set(store.runs.filter((r) => r.org_id === orgId && companyIds.has(r.company_id)).map((r) => r.id));
    const draftIds = new Set(store.drafts.filter((d) => d.org_id === orgId && companyIds.has(d.company_id)).map((d) => d.id));
    cascadeDrafts(orgId, draftIds);
    const contactIds = new Set(store.linkedinContacts.filter((c) => c.org_id === orgId && companyIds.has(c.company_id)).map((c) => c.id));
    cascadeContacts(orgId, contactIds);
    for (const rows of tables()) {
      removeWhere(rows, (r) => r.org_id === orgId && ((typeof r.company_id === "string" && companyIds.has(r.company_id)) || (typeof r.run_id === "string" && runIds.has(r.run_id))));
    }
  };

  return {
    async getContactForErase(orgId, contactId) {
      const c = store.linkedinContacts.find((x) => x.org_id === orgId && x.id === contactId);
      return c ? { id: c.id, company_id: c.company_id } : null;
    },

    async eraseContactRows(orgId, contactId) {
      const contact = store.linkedinContacts.find((x) => x.org_id === orgId && x.id === contactId);
      if (!contact) return { contact_removed: false, tasks_removed: 0, replies_removed: 0, drafts_unlinked: 0 };
      const tasks = store.linkedinTasks.filter((t) => t.org_id === orgId && t.contact_id === contactId);
      const replies = store.replies.filter((r) => r.org_id === orgId && r.contact_id === contactId);
      const linked = new Set<string>();
      for (const t of tasks) if (t.draft_id) linked.add(t.draft_id);
      for (const r of replies) if (r.answer_draft_id) linked.add(r.answer_draft_id);
      removeWhere(store.linkedinContacts, (c) => c.org_id === orgId && c.id === contactId);
      cascadeContacts(orgId, new Set([contactId]));
      return { contact_removed: true, tasks_removed: tasks.length, replies_removed: replies.length, drafts_unlinked: linked.size };
    },

    async retentionDeleteFindings(cutoff, limit) {
      const dated = (f: { created_at?: string; retrieved_at?: string }): string | null => f.created_at ?? f.retrieved_at ?? null;
      const old = store.findings.filter((f) => {
        const at = dated(f as { created_at?: string; retrieved_at?: string });
        return at !== null && at < cutoff;
      });
      const doomed = new Set(old.slice(0, Math.max(0, limit)));
      return removeWhere(store.findings, (f) => doomed.has(f));
    },

    async retentionDeleteDrafts(cutoff, limit) {
      const old = store.drafts.filter((d) => d.created_at < cutoff).sort((a, b) => (a.created_at < b.created_at ? 1 : a.created_at > b.created_at ? -1 : 0)).slice(0, Math.max(0, limit));
      const candidates = old.map((d) => d.id);
      const children = new Map<string, string[]>();
      for (const d of store.drafts) if (d.parent_draft_id) children.set(d.parent_draft_id, [...(children.get(d.parent_draft_id) ?? []), d.id]);
      const live = new Set(store.linkedinTasks.filter((t) => (OPEN_TASK_STATES as readonly string[]).includes(t.state) && t.draft_id !== null).map((t) => t.draft_id as string));
      const doomed = new Set(pickDeletableDrafts(candidates, children, live));
      const orgOf = new Map(store.drafts.map((d) => [d.id, d.org_id]));
      for (const org of new Set([...doomed].map((id) => orgOf.get(id) as string))) cascadeDrafts(org, new Set([...doomed].filter((id) => orgOf.get(id) === org)));
      return removeWhere(store.drafts, (d) => doomed.has(d.id));
    },

    async retentionDeleteRunLogs(cutoff, limit) {
      const doomed = new Set(store.runLog.filter((l) => l.at < cutoff).slice(0, Math.max(0, limit)));
      return removeWhere(store.runLog, (l) => doomed.has(l));
    },

    async retentionDeleteTasks(cutoff, limit) {
      const doomed = new Set(store.linkedinTasks.filter((t) => (FINISHED_TASK_STATES as readonly string[]).includes(t.state) && t.finished_at !== null && t.finished_at < cutoff).slice(0, Math.max(0, limit)));
      return removeWhere(store.linkedinTasks, (t) => doomed.has(t));
    },

    async retentionDeleteContacts(cutoff, limit) {
      const used = (c: (typeof store.linkedinContacts)[number]): boolean =>
        !beforeOrNull(c.last_request_at, cutoff) ||
        !beforeOrNull(c.connection_changed_at, cutoff) ||
        !beforeOrNull(c.connection_checked_at, cutoff) ||
        !beforeOrNull(c.reply_checked_at, cutoff) ||
        store.linkedinTasks.some((t) => t.org_id === c.org_id && t.contact_id === c.id && t.queued_at >= cutoff) ||
        store.replies.some((r) => r.org_id === c.org_id && r.contact_id === c.id && r.received_at >= cutoff);
      const doomed = store.linkedinContacts.filter((c) => c.created_at < cutoff && c.do_not_contact !== true && !used(c)).slice(0, Math.max(0, limit));
      for (const c of doomed) cascadeContacts(c.org_id, new Set([c.id]));
      const ids = new Set(doomed.map((c) => c.id));
      return removeWhere(store.linkedinContacts, (c) => ids.has(c.id));
    },

    async listOrgsDueForDeletion(now, limit) {
      return [...store.orgCancel.entries()]
        .flatMap(([id, row]) => (row.delete_after !== null && row.delete_after <= now ? [[id, row.delete_after] as const] : []))
        .sort((a, b) => (a[1] < b[1] ? -1 : a[1] > b[1] ? 1 : 0))
        .slice(0, Math.max(0, limit))
        .map(([id]) => id);
    },

    async deleteOrgCompaniesBatch(orgId, now, limit) {
      if (!isDue(orgId, now)) return { due: false, removed: 0, remaining: 0 };
      const batch = store.companies.filter((c) => c.org_id === orgId).slice(0, Math.max(0, limit));
      const ids = new Set(batch.map((c) => c.id));
      cascadeCompanies(orgId, ids);
      removeWhere(store.companies, (c) => c.org_id === orgId && ids.has(c.id));
      return { due: true, removed: ids.size, remaining: store.companies.filter((c) => c.org_id === orgId).length };
    },

    async hasDeletionRecord(orgId) {
      return store.audits.some((a) => a.action === "ORG_DELETED" && a.targetId === orgId);
    },

    async deleteOrganizationIfDue(orgId, now) {
      if (!isDue(orgId, now)) return false;
      for (const rows of tables()) {
        // the audit rows stay (the log is append-only; the database only empties their organization column)
        if (rows === (store.audits as unknown as AnyRow[])) continue;
        removeWhere(rows, (r) => r.org_id === orgId);
      }
      store.orgs.delete(orgId);
      removeWhere(store.members, (m) => (m as unknown as AnyRow).org_id === orgId || (m as unknown as AnyRow).orgId === orgId);
      store.orgCancel.delete(orgId);
      return true;
    },
  };
}

// ---------------------------------------------------------------------------------------------------------------------
// Supabase half: the service role
// ---------------------------------------------------------------------------------------------------------------------

interface SupabaseDeps {
  db: () => SupabaseClient;
  fail: (where: string, error: { code?: string } | null) => never;
}

type Row = Record<string, unknown>;
/** Ids sent to one `in (...)` filter (a URL has a length limit). */
const IN_CHUNK = 100;
/** The most pages the contact and draft scans read in one call, so a pile of rows that must stay never hides the ones that may go. */
const SCAN_PAGES = 5;

const chunked = <T,>(items: readonly T[], size: number): T[][] => {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
};

/** The ids of the rows, grouped by organization. */
function groupByOrg(rows: readonly Row[]): Map<string, (string | number)[]> {
  const out = new Map<string, (string | number)[]>();
  for (const r of rows) {
    const org = r.org_id as string;
    out.set(org, [...(out.get(org) ?? []), r.id as string | number]);
  }
  return out;
}

export function createPrivacyMethods({ db, fail }: SupabaseDeps): PrivacyStore {
  /** Deletes rows of one table by id, one organization at a time (the organization id AND the ids are in every filter). Returns how many went. */
  const deleteGrouped = async (table: string, where: string, rows: readonly Row[]): Promise<number> => {
    let removed = 0;
    for (const [org, ids] of groupByOrg(rows)) {
      for (const part of chunked(ids, IN_CHUNK)) {
        const { data, error } = await db().from(table).delete().eq("org_id", org).in("id", part).select("id");
        if (error) fail(where, error);
        removed += (data ?? []).length;
      }
    }
    return removed;
  };

  return {
    async getContactForErase(orgId, contactId) {
      const { data, error } = await db().from("outreach_contacts").select("id, company_id").eq("org_id", orgId).eq("id", contactId).maybeSingle();
      if (error) fail("getContactForErase", error);
      return data ? { id: (data as Row).id as string, company_id: (data as Row).company_id as string } : null;
    },

    async eraseContactRows(orgId, contactId) {
      const tasks = await db().from("linkedin_tasks").select("id, draft_id").eq("org_id", orgId).eq("contact_id", contactId).limit(5000);
      if (tasks.error) fail("eraseContactRows.tasks", tasks.error);
      const replies = await db().from("replies").select("id, answer_draft_id").eq("org_id", orgId).eq("contact_id", contactId).limit(5000);
      if (replies.error) fail("eraseContactRows.replies", replies.error);
      const taskRows = (tasks.data ?? []) as Row[];
      const replyRows = (replies.data ?? []) as Row[];
      const linked = new Set<string>();
      for (const t of taskRows) if (typeof t.draft_id === "string") linked.add(t.draft_id);
      for (const r of replyRows) if (typeof r.answer_draft_id === "string") linked.add(r.answer_draft_id);
      // the contact row: its tasks and replies go with it (foreign keys on delete cascade)
      const { data, error } = await db().from("outreach_contacts").delete().eq("org_id", orgId).eq("id", contactId).select("id");
      if (error) fail("eraseContactRows.contact", error);
      if ((data ?? []).length === 0) return { contact_removed: false, tasks_removed: 0, replies_removed: 0, drafts_unlinked: 0 };
      return { contact_removed: true, tasks_removed: taskRows.length, replies_removed: replyRows.length, drafts_unlinked: linked.size };
    },

    async retentionDeleteFindings(cutoff, limit) {
      if (limit <= 0) return 0;
      const { data, error } = await db().from("findings").select("id, org_id").lt("created_at", cutoff).order("created_at", { ascending: true }).order("id", { ascending: true }).limit(limit);
      if (error) fail("retentionDeleteFindings.read", error);
      return deleteGrouped("findings", "retentionDeleteFindings", (data ?? []) as Row[]);
    },

    async retentionDeleteDrafts(cutoff, limit) {
      if (limit <= 0) return 0;
      const picked: Row[] = [];
      for (let page = 0; page < SCAN_PAGES && picked.length < limit; page += 1) {
        // newest of the old ones first: a follow-up goes before the first message it names
        const { data, error } = await db().from("drafts").select("id, org_id").lt("created_at", cutoff).order("created_at", { ascending: false }).order("id", { ascending: true }).range(page * limit, page * limit + limit - 1);
        if (error) fail("retentionDeleteDrafts.read", error);
        const rows = (data ?? []) as Row[];
        if (rows.length === 0) break;
        const ids = rows.map((r) => r.id as string);
        const children = new Map<string, string[]>();
        const live = new Set<string>();
        for (const part of chunked(ids, IN_CHUNK)) {
          const kids = await db().from("drafts").select("id, parent_draft_id").in("parent_draft_id", part);
          if (kids.error) fail("retentionDeleteDrafts.children", kids.error);
          for (const k of (kids.data ?? []) as Row[]) children.set(k.parent_draft_id as string, [...(children.get(k.parent_draft_id as string) ?? []), k.id as string]);
          const open = await db().from("linkedin_tasks").select("draft_id").in("draft_id", part).in("state", [...OPEN_TASK_STATES]);
          if (open.error) fail("retentionDeleteDrafts.tasks", open.error);
          for (const t of (open.data ?? []) as Row[]) live.add(t.draft_id as string);
        }
        const ok = new Set(pickDeletableDrafts(ids, children, live));
        picked.push(...rows.filter((r) => ok.has(r.id as string)));
      }
      return deleteGrouped("drafts", "retentionDeleteDrafts", picked.slice(0, limit));
    },

    async retentionDeleteRunLogs(cutoff, limit) {
      if (limit <= 0) return 0;
      const { data, error } = await db().from("run_log_entries").select("id, org_id").lt("at", cutoff).order("at", { ascending: true }).order("id", { ascending: true }).limit(limit);
      if (error) fail("retentionDeleteRunLogs.read", error);
      return deleteGrouped("run_log_entries", "retentionDeleteRunLogs", (data ?? []) as Row[]);
    },

    async retentionDeleteTasks(cutoff, limit) {
      if (limit <= 0) return 0;
      const { data, error } = await db().from("linkedin_tasks").select("id, org_id").in("state", [...FINISHED_TASK_STATES]).lt("finished_at", cutoff).order("finished_at", { ascending: true }).order("id", { ascending: true }).limit(limit);
      if (error) fail("retentionDeleteTasks.read", error);
      return deleteGrouped("linkedin_tasks", "retentionDeleteTasks", (data ?? []) as Row[]);
    },

    async retentionDeleteContacts(cutoff, limit) {
      if (limit <= 0) return 0;
      const picked: Row[] = [];
      for (let page = 0; page < SCAN_PAGES && picked.length < limit; page += 1) {
        const { data, error } = await db()
          .from("outreach_contacts")
          .select("id, org_id, last_request_at, connection_changed_at, connection_checked_at, reply_checked_at")
          .lt("created_at", cutoff)
          .eq("do_not_contact", false)
          .order("created_at", { ascending: true })
          .order("id", { ascending: true })
          .range(page * limit, page * limit + limit - 1);
        if (error) fail("retentionDeleteContacts.read", error);
        const rows = ((data ?? []) as Row[]).filter(
          (c) => beforeOrNull(c.last_request_at as string | null, cutoff) && beforeOrNull(c.connection_changed_at as string | null, cutoff) && beforeOrNull(c.connection_checked_at as string | null, cutoff) && beforeOrNull(c.reply_checked_at as string | null, cutoff),
        );
        const ids = rows.map((r) => r.id as string);
        if (((data ?? []) as Row[]).length === 0) break;
        const used = new Set<string>();
        for (const part of chunked(ids, IN_CHUNK)) {
          const t = await db().from("linkedin_tasks").select("contact_id").in("contact_id", part).gte("queued_at", cutoff);
          if (t.error) fail("retentionDeleteContacts.tasks", t.error);
          for (const r of (t.data ?? []) as Row[]) used.add(r.contact_id as string);
          const rp = await db().from("replies").select("contact_id").in("contact_id", part).gte("received_at", cutoff);
          if (rp.error) fail("retentionDeleteContacts.replies", rp.error);
          for (const r of (rp.data ?? []) as Row[]) used.add(r.contact_id as string);
        }
        picked.push(...rows.filter((r) => !used.has(r.id as string)));
      }
      return deleteGrouped("outreach_contacts", "retentionDeleteContacts", picked.slice(0, limit));
    },

    async listOrgsDueForDeletion(now, limit) {
      if (limit <= 0) return [];
      const { data, error } = await db().from("organizations").select("id").not("delete_after", "is", null).lte("delete_after", now).order("delete_after", { ascending: true }).limit(limit);
      if (error) fail("listOrgsDueForDeletion", error);
      return ((data ?? []) as Row[]).map((r) => r.id as string);
    },

    async deleteOrgCompaniesBatch(orgId, now, limit) {
      const due = await db().from("organizations").select("id").eq("id", orgId).not("delete_after", "is", null).lte("delete_after", now).maybeSingle();
      if (due.error) fail("deleteOrgCompaniesBatch.due", due.error);
      if (!due.data) return { due: false, removed: 0, remaining: 0 };
      let removed = 0;
      if (limit > 0) {
        const { data, error } = await db().from("companies").select("id, org_id").eq("org_id", orgId).order("id", { ascending: true }).limit(limit);
        if (error) fail("deleteOrgCompaniesBatch.read", error);
        removed = await deleteGrouped("companies", "deleteOrgCompaniesBatch", (data ?? []) as Row[]);
      }
      const { count, error: countError } = await db().from("companies").select("id", { count: "exact", head: true }).eq("org_id", orgId);
      if (countError) fail("deleteOrgCompaniesBatch.count", countError);
      return { due: true, removed, remaining: count ?? 0 };
    },

    async hasDeletionRecord(orgId) {
      const { data, error } = await db().from("audit_events").select("id").eq("action", "ORG_DELETED").eq("target_id", orgId).limit(1);
      if (error) fail("hasDeletionRecord", error);
      return (data ?? []).length > 0;
    },

    async deleteOrganizationIfDue(orgId, now) {
      const { data, error } = await db().from("organizations").delete().eq("id", orgId).not("delete_after", "is", null).lte("delete_after", now).select("id");
      if (error) fail("deleteOrganizationIfDue", error);
      return (data ?? []).length > 0;
    },
  };
}
