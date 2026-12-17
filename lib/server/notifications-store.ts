/**
 * CR-012 notifications (the bell): the data port, its Supabase implementation and its in-memory fake. Kickoff decisions 3 and 4, AC68.
 *
 * - The events are read from the business tables (research_runs, discovery_runs, import_jobs, holds, offer_selections, outreach_messages
 *   for the follow-up reminders of CR-015 phase B and the meetings of CR-018 phase F3, linkedin_tasks and outreach_contacts for the two LinkedIn companion kinds of CR-016 phase E2,
 *   and replies for the replies handed to a person, CR-018 phase F3), never from the audit log (admins only, FR-LOG-4). Users can read most of those tables (not outreach_messages, linkedin_tasks or outreach_contacts:
 *   no user privilege at all; replies is the same), but every method here uses the SERVICE role and filters by the verified organization id, so the bell works the same for every role.
 * - The two LinkedIn queries select the row id, the company, the kind or state and one time. They NEVER select a contact's name or profile link (personal data for
 *   Reviewer and Admin only); tests/security/notifications-cr012.test.ts scans this file for that. The replies query selects the row id, the company, the state, the fixed reason codes and one
 *   time: NEVER the reply text (`text`), a contact's name or a link; the meetings query selects ids, the company, the outcome, its time and who set it.
 * - The read state lives in `notification_cursors` and `notification_reads` (migration `20261208010100_be_cr012_notifications.sql`).
 *   Users have no privilege on either table (WS-SEC grants); the server reaches them with the service role, ALWAYS filtered by the
 *   signed-in user id and organization id from the session, never from the request.
 * - The Supabase methods receive the client factory and helpers of supabase-store.ts, so nothing server-only is imported here.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { OUTREACH_CHANNELS, type HoldReason, type ImportSummary, type OfferKind, type OutreachChannel, type OutreachOutcome } from "@/lib/contracts";
import { dayOfInstant, laterCursor, type LinkedinContactSourceRow, type LinkedinTaskSourceRow, type MeetingSourceRow, type NotificationSourceTable, type NotificationSources, type OutreachSourceRow, type ReadState, type ReplySourceRow } from "@/lib/domain/notifications";
import { isFollowUpDue } from "@/lib/domain/outreach";

export interface NotificationsStore {
  /**
   * Rows of the business tables that may give an event at or after `sinceIso` (service role, filtered by organization). `today` is the server's day
   * (YYYY-MM-DD, the outreach clock): of the sent messages only the ones whose follow-up date is from the window's first day to `today` and that have no outcome yet
   * are read (the SQL form of `isFollowUpDue`). Of the LinkedIn tasks only the ones in state NEEDS_PERSON finished at or after `sinceIso` are read, and of the contacts only the
   * ones in state CONNECTED whose connection changed at or after `sinceIso`; neither read ever carries a contact's name or profile link. Of the replies only the HANDED_OVER ones handed over at or after
   * `sinceIso` are read (ids, company, reason codes and the time: never the text), and of the sent messages the ones with the outcome MEETING recorded at or after `sinceIso`.
   */
  loadNotificationSources(orgId: string, sinceIso: string, today: string): Promise<NotificationSources>;
  /** The person's cursor and their read marks for events at or after `sinceIso` (service role, filtered by organization and user). */
  loadNotificationReadState(orgId: string, userId: string, sinceIso: string): Promise<ReadState>;
  /** Saves read marks for one person (one per key; a newer event time replaces the old mark). */
  saveNotificationReads(orgId: string, userId: string, reads: { key: string; at: string }[], readAt: string): Promise<void>;
  /**
   * Moves the person's "read all" cursor to `to` when that is later than the saved one (never back, also when two calls race),
   * then deletes their read marks at or before the cursor. Returns the cursor after the call.
   */
  advanceNotificationCursor(orgId: string, userId: string, to: string): Promise<string>;
  /** Of these row ids of a source table, the ones that exist in a DIFFERENT organization. Only feeds the CROSS_ORG_ACCESS_DENIED audit. */
  notificationRowsInOtherOrg(table: NotificationSourceTable, rowIds: string[], orgId: string): Promise<string[]>;
}

/** The database rows of the read state (also the fake's tables). */
export interface NotificationCursorRow {
  org_id: string;
  user_id: string;
  read_all_at: string;
}
export interface NotificationReadRow {
  org_id: string;
  user_id: string;
  event_key: string;
  event_at: string;
  read_at: string;
}

const OUTCOMES = ["RESEARCHED", "NO_EVIDENCE", "RESTRICTED", "UNREACHABLE", "NEEDS_RESOLUTION", "FAILED"];
const after = (iso: string | null | undefined, since: number) => !!iso && Date.parse(iso) >= since;

// ---------------------------------------------------------------------------------------------------------------------
// Supabase (service role)
// ---------------------------------------------------------------------------------------------------------------------

type DbError = { code?: string } | null;
export interface SupabaseNotificationHelpers {
  /** The service-role client (supabase-store.ts `serviceClient`). */
  db: () => SupabaseClient;
  /** Logs the error code only and fails the request safely (supabase-store.ts `fail`). */
  fail: (where: string, error: DbError) => never;
  /** Reads every row of a range-limited query, 1,000 at a time (supabase-store.ts `fetchAll`). */
  fetchAll: <T>(where: string, build: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: DbError }>) => Promise<T[]>;
}

/** The embedded `companies(name)` of a many-to-one join (an object, or an array on older PostgREST versions). */
const nameOf = (c: unknown): string => {
  const one = Array.isArray(c) ? c[0] : c;
  return one && typeof one === "object" && typeof (one as { name?: unknown }).name === "string" ? (one as { name: string }).name : "";
};
const shortlistedOf = (counts: unknown): number => {
  const n = counts && typeof counts === "object" ? (counts as { shortlisted?: unknown }).shortlisted : undefined;
  return typeof n === "number" && Number.isInteger(n) && n >= 0 ? n : 0;
};
/** A channel that is not in the list falls back to the safe value (the table's check makes that impossible), as in outreach-store.ts. */
const channelOf = (c: unknown): OutreachChannel => ((OUTREACH_CHANNELS as readonly unknown[]).includes(c) ? (c as OutreachChannel) : "email");

export function createSupabaseNotificationsMethods({ db, fail, fetchAll }: SupabaseNotificationHelpers): NotificationsStore {
  return {
    async loadNotificationSources(orgId, sinceIso, today) {
      const research = fetchAll<{ id: string; company_id: string; status: string; ended_at: string | null; companies: unknown }>("notifications.research", (a, b) =>
        db().from("research_runs").select("id, company_id, status, ended_at, companies(name)").eq("org_id", orgId).in("status", OUTCOMES).gte("ended_at", sinceIso).order("id").range(a, b),
      );
      // A search is dated by finished_at (P-45; null for runs from before the column) or created_at; a confirmation by confirmed_at.
      const discovery = fetchAll<{ id: string; status: string; counts: unknown; created_by: string | null; created_at: string; finished_at: string | null; confirmed_at: string | null }>("notifications.discovery", (a, b) =>
        db()
          .from("discovery_runs")
          .select("id, status, counts, created_by, created_at, finished_at, confirmed_at")
          .eq("org_id", orgId)
          .in("status", ["SHORTLISTED", "CONFIRMED", "FAILED"])
          .or(`created_at.gte.${sinceIso},finished_at.gte.${sinceIso},confirmed_at.gte.${sinceIso}`)
          .order("id")
          .range(a, b),
      );
      const imports = fetchAll<{ id: string; file_name: string | null; status: string; counts: unknown; attested_by: string | null; created_at: string }>("notifications.imports", (a, b) =>
        db().from("import_jobs").select("id, file_name, status, counts, attested_by, created_at").eq("org_id", orgId).in("status", ["completed", "failed"]).gte("created_at", sinceIso).order("id").range(a, b),
      );
      // Manual holds only: automatic import holds never reach the bell (G4-2).
      const holds = fetchAll<{ id: string; company_id: string; reason: HoldReason; placed_by: string | null; placed_at: string | null; released_by: string | null; released_at: string | null; companies: unknown }>("notifications.holds", (a, b) =>
        db()
          .from("holds")
          .select("id, company_id, reason, placed_by, placed_at, released_by, released_at, companies(name)")
          .eq("org_id", orgId)
          .eq("reason", "MANUAL")
          .or(`placed_at.gte.${sinceIso},released_at.gte.${sinceIso}`)
          .order("id")
          .range(a, b),
      );
      const selections = fetchAll<{ id: string; icp_version: number; offer_kind: string; selected_by: string | null; selected_at: string }>("notifications.selections", (a, b) =>
        db().from("offer_selections").select("id, icp_version, offer_kind, selected_by, selected_at").eq("org_id", orgId).gte("selected_at", sinceIso).order("id").range(a, b),
      );
      // Sent messages with a follow-up date that has arrived and no outcome yet (CR-015 phase B). The business table, never the audit log. The date range is the SQL form of
      // `isFollowUpDue` (outcome none, date at or before today) from the window's first day; the index outreach_messages_org_follow_up_idx covers it. No user can read this table.
      const outreach = fetchAll<{ id: string; company_id: string; channel: string; outcome: string | null; follow_up_on: string | null; companies: unknown }>("notifications.outreach", (a, b) =>
        db()
          .from("outreach_messages")
          .select("id, company_id, channel, outcome, follow_up_on, companies(name)")
          .eq("org_id", orgId)
          .is("outcome", null)
          .not("follow_up_on", "is", null)
          .gte("follow_up_on", dayOfInstant(sinceIso))
          .lte("follow_up_on", today)
          .order("id")
          .range(a, b),
      );
      // CR-016 phase E2: tasks the companion stopped on, and contacts that accepted. Id, company, kind or state and one time: never a contact's name or profile link.
      const linkedinTasks = fetchAll<{ id: string; company_id: string; kind: string; state: string; needs_person_code: string | null; finished_at: string | null; companies: unknown }>("notifications.linkedinTasks", (a, b) =>
        db()
          .from("linkedin_tasks")
          .select("id, company_id, kind, state, needs_person_code, finished_at, companies(name)")
          .eq("org_id", orgId)
          .eq("state", "NEEDS_PERSON")
          .gte("finished_at", sinceIso)
          .order("id")
          .range(a, b),
      );
      const linkedinContacts = fetchAll<{ id: string; company_id: string; connection_state: string; connection_changed_at: string | null; companies: unknown }>("notifications.linkedinContacts", (a, b) =>
        db()
          .from("outreach_contacts")
          .select("id, company_id, connection_state, connection_changed_at, companies(name)")
          .eq("org_id", orgId)
          .eq("connection_state", "CONNECTED")
          .gte("connection_changed_at", sinceIso)
          .order("id")
          .range(a, b),
      );
      // CR-018 phase F3: replies handed to a person (the reply's state ends at CLOSED, which leaves the bell), and the meetings. Never the reply text, never a contact.
      const replies = fetchAll<{ id: string; company_id: string; state: string; hand_over: unknown; updated_at: string | null; companies: unknown }>("notifications.replies", (a, b) =>
        db().from("replies").select("id, company_id, state, hand_over, updated_at, companies(name)").eq("org_id", orgId).eq("state", "HANDED_OVER").gte("updated_at", sinceIso).order("id").range(a, b),
      );
      const meetings = fetchAll<{ id: string; company_id: string; outcome: string | null; outcome_at: string | null; outcome_by: string | null; companies: unknown }>("notifications.meetings", (a, b) =>
        db().from("outreach_messages").select("id, company_id, outcome, outcome_at, outcome_by, companies(name)").eq("org_id", orgId).eq("outcome", "MEETING").gte("outcome_at", sinceIso).order("id").range(a, b),
      );
      const [r, d, i, h, s, o, lt, lc, rp, mt] = await Promise.all([research, discovery, imports, holds, selections, outreach, linkedinTasks, linkedinContacts, replies, meetings]);
      return {
        research: r.map((x) => ({ id: x.id, company_id: x.company_id, company_name: nameOf(x.companies), status: x.status, ended_at: x.ended_at })),
        discovery: d.map((x) => ({ id: x.id, status: x.status, shortlisted: shortlistedOf(x.counts), created_by: x.created_by, created_at: x.created_at, finished_at: x.finished_at ?? null, confirmed_at: x.confirmed_at })),
        imports: i,
        holds: h.map((x) => ({ id: x.id, company_id: x.company_id, company_name: nameOf(x.companies), reason: x.reason, placed_by: x.placed_by, placed_at: x.placed_at, released_by: x.released_by, released_at: x.released_at })),
        selections: s,
        outreach: o.map((x) => ({ id: x.id, company_id: x.company_id, company_name: nameOf(x.companies), channel: channelOf(x.channel), outcome: null, follow_up_on: x.follow_up_on })),
        linkedinTasks: lt.map((x) => ({ id: x.id, company_id: x.company_id, company_name: nameOf(x.companies), kind: x.kind, state: x.state, needs_person_code: x.needs_person_code, finished_at: x.finished_at })),
        linkedinContacts: lc.map((x) => ({ id: x.id, company_id: x.company_id, company_name: nameOf(x.companies), connection_state: x.connection_state, connection_changed_at: x.connection_changed_at })),
        replies: rp.map((x): ReplySourceRow => ({ id: x.id, company_id: x.company_id, company_name: nameOf(x.companies), state: x.state, hand_over: Array.isArray(x.hand_over) ? x.hand_over.filter((c): c is string => typeof c === "string") : [], updated_at: x.updated_at })),
        meetings: mt.map((x): MeetingSourceRow => ({ id: x.id, company_id: x.company_id, company_name: nameOf(x.companies), outcome: x.outcome === "MEETING" ? "MEETING" : null, outcome_at: x.outcome_at, outcome_by: x.outcome_by })),
      };
    },

    async loadNotificationReadState(orgId, userId, sinceIso) {
      const cursor = await db().from("notification_cursors").select("read_all_at").eq("org_id", orgId).eq("user_id", userId).maybeSingle();
      if (cursor.error) fail("notifications.cursor", cursor.error);
      const reads = await fetchAll<{ event_key: string; event_at: string }>("notifications.reads", (a, b) =>
        db().from("notification_reads").select("event_key, event_at").eq("org_id", orgId).eq("user_id", userId).gte("event_at", sinceIso).order("event_key").range(a, b),
      );
      return { readAllAt: (cursor.data?.read_all_at as string | undefined) ?? null, reads };
    },

    async saveNotificationReads(orgId, userId, reads, readAt) {
      if (reads.length === 0) return;
      const rows = reads.map((r) => ({ org_id: orgId, user_id: userId, event_key: r.key, event_at: r.at, read_at: readAt }));
      const { error } = await db().from("notification_reads").upsert(rows, { onConflict: "org_id,user_id,event_key" });
      if (error) fail("notifications.saveReads", error);
    },

    async advanceNotificationCursor(orgId, userId, to) {
      // 1. The person's first "read all" creates the row (a concurrent call may have created it: the duplicate is ignored).
      const created = await db().from("notification_cursors").upsert({ org_id: orgId, user_id: userId, read_all_at: to }, { onConflict: "org_id,user_id", ignoreDuplicates: true });
      if (created.error) fail("notifications.cursor.create", created.error);
      // 2. Forward only: the database compares, so a slower call with an earlier time can never move the cursor back.
      const moved = await db().from("notification_cursors").update({ read_all_at: to }).eq("org_id", orgId).eq("user_id", userId).lt("read_all_at", to);
      if (moved.error) fail("notifications.cursor.move", moved.error);
      const now = await db().from("notification_cursors").select("read_all_at").eq("org_id", orgId).eq("user_id", userId).maybeSingle();
      if (now.error || !now.data) return fail("notifications.cursor.read", now.error);
      const cursor = new Date(now.data.read_all_at as string).toISOString();
      // 3. Read marks at or before the cursor say nothing the cursor does not: delete them so the table stays small.
      const pruned = await db().from("notification_reads").delete().eq("org_id", orgId).eq("user_id", userId).lte("event_at", cursor);
      if (pruned.error) fail("notifications.reads.prune", pruned.error);
      return cursor;
    },

    async notificationRowsInOtherOrg(table, rowIds, orgId) {
      if (rowIds.length === 0) return [];
      // Service role on purpose: RLS hides other organizations' rows, and this check only feeds the audit log.
      const { data, error } = await db().from(table).select("id").in("id", rowIds).neq("org_id", orgId).limit(rowIds.length);
      if (error) fail("notifications.otherOrg", error);
      return (data ?? []).map((r) => r.id as string);
    },
  };
}

// ---------------------------------------------------------------------------------------------------------------------
// In-memory fake (offline tests): reads the FakeStore's tables. Test support only.
// ---------------------------------------------------------------------------------------------------------------------

/**
 * The FakeStore tables the fake reads. Columns the FakeStore does not keep yet are read when a test puts them on a row:
 * `holds[].placed_at`, `discoveryRuns[].finished_at` (P-45), `importJobs[].attested_by`.
 */
export interface FakeNotificationTables {
  companies: { id: string; org_id: string; name: string }[];
  runs: { id: string; org_id: string; company_id: string; status: string; ended_at: string | null }[];
  discoveryRuns: { id: string; org_id: string; status: string; counts: unknown; created_by: string | null; created_at: string; confirmed_at: string | null }[];
  importJobs: (Pick<ImportSummary, "id" | "file_name" | "status" | "counts" | "created_at"> & { org_id: string })[];
  holds: { id: string; org_id: string; company_id: string; reason: HoldReason; placed_by: string | null; released_by: string | null; released_at: string | null }[];
  selections: { id: string; org_id: string; icp_version: number; offer_kind: OfferKind; selected_by: string | null; selected_at: string }[];
  /** CR-015 phase B: the sent messages (`FakeStore.outreachMessages`, kept by outreach-store.ts). CR-018 phase F3 also reads the outcome time and who set it (the meetings). */
  outreachMessages: { id: string; org_id: string; company_id: string; channel: OutreachChannel; outcome: OutreachOutcome | null; outcome_at: string | null; outcome_by: string | null; follow_up_on: string | null }[];
  /** CR-016 phase E2: the companion's tasks (`FakeStore.linkedinTasks`, kept by linkedin-store.ts). Only these columns are read: never a contact. */
  linkedinTasks: { id: string; org_id: string; company_id: string; kind: string; state: string; needs_person_code: string | null; finished_at: string | null }[];
  /** CR-016 phase E2: the contacts (`FakeStore.linkedinContacts`). Only these columns are read: never the name or the profile link. */
  linkedinContacts: { id: string; org_id: string; company_id: string; connection_state: string; connection_changed_at: string | null }[];
  /** CR-018 phase F3: the stored replies (`FakeStore.replies`, kept by reply-store.ts). Only these columns are read: never the text, never a contact. */
  replies: { id: string; org_id: string; company_id: string; state: string; hand_over: readonly string[]; updated_at: string }[];
  notificationCursors: NotificationCursorRow[];
  notificationReads: NotificationReadRow[];
}

const extra = <T>(row: object, column: string): T | null => ((row as Record<string, unknown>)[column] as T | undefined) ?? null;

export function createFakeNotificationsMethods(t: FakeNotificationTables): NotificationsStore {
  const nameOfCompany = (orgId: string, id: string) => t.companies.find((c) => c.org_id === orgId && c.id === id)?.name ?? "";
  return {
    async loadNotificationSources(orgId, sinceIso, today) {
      const since = Date.parse(sinceIso);
      const firstDay = dayOfInstant(sinceIso);
      return {
        research: t.runs
          .filter((r) => r.org_id === orgId && OUTCOMES.includes(r.status) && after(r.ended_at, since))
          .map((r) => ({ id: r.id, company_id: r.company_id, company_name: nameOfCompany(orgId, r.company_id), status: r.status, ended_at: r.ended_at })),
        discovery: t.discoveryRuns
          .filter((r) => r.org_id === orgId && ["SHORTLISTED", "CONFIRMED", "FAILED"].includes(r.status) && (after(r.created_at, since) || after(extra<string>(r, "finished_at"), since) || after(r.confirmed_at, since)))
          .map((r) => ({ id: r.id, status: r.status, shortlisted: shortlistedOf(r.counts), created_by: r.created_by, created_at: r.created_at, finished_at: extra<string>(r, "finished_at"), confirmed_at: r.confirmed_at })),
        imports: t.importJobs
          .filter((j) => j.org_id === orgId && (j.status === "completed" || j.status === "failed") && after(j.created_at, since))
          .map((j) => ({ id: j.id, file_name: j.file_name, status: j.status, counts: j.counts, attested_by: extra<string>(j, "attested_by"), created_at: j.created_at })),
        holds: t.holds
          .filter((h) => h.org_id === orgId && h.reason === "MANUAL" && (after(extra<string>(h, "placed_at"), since) || after(h.released_at, since)))
          .map((h) => ({ id: h.id, company_id: h.company_id, company_name: nameOfCompany(orgId, h.company_id), reason: h.reason, placed_by: h.placed_by, placed_at: extra<string>(h, "placed_at"), released_by: h.released_by, released_at: h.released_at })),
        selections: t.selections
          .filter((s) => s.org_id === orgId && after(s.selected_at, since))
          .map((s) => ({ id: s.id, icp_version: s.icp_version, offer_kind: s.offer_kind, selected_by: s.selected_by, selected_at: s.selected_at })),
        outreach: t.outreachMessages
          .filter((m): m is typeof m & { follow_up_on: string } => m.org_id === orgId && isFollowUpDue(m, today) && m.follow_up_on !== null && m.follow_up_on >= firstDay)
          .map((m): OutreachSourceRow => ({ id: m.id, company_id: m.company_id, company_name: nameOfCompany(orgId, m.company_id), channel: m.channel, outcome: m.outcome, follow_up_on: m.follow_up_on })),
        linkedinTasks: t.linkedinTasks
          .filter((x) => x.org_id === orgId && x.state === "NEEDS_PERSON" && after(x.finished_at, since))
          .map((x): LinkedinTaskSourceRow => ({ id: x.id, company_id: x.company_id, company_name: nameOfCompany(orgId, x.company_id), kind: x.kind, state: x.state, needs_person_code: x.needs_person_code, finished_at: x.finished_at })),
        linkedinContacts: t.linkedinContacts
          .filter((x) => x.org_id === orgId && x.connection_state === "CONNECTED" && after(x.connection_changed_at, since))
          .map((x): LinkedinContactSourceRow => ({ id: x.id, company_id: x.company_id, company_name: nameOfCompany(orgId, x.company_id), connection_state: x.connection_state, connection_changed_at: x.connection_changed_at })),
        replies: t.replies
          .filter((x) => x.org_id === orgId && x.state === "HANDED_OVER" && after(x.updated_at, since))
          .map((x): ReplySourceRow => ({ id: x.id, company_id: x.company_id, company_name: nameOfCompany(orgId, x.company_id), state: x.state, hand_over: [...x.hand_over], updated_at: x.updated_at })),
        meetings: t.outreachMessages
          .filter((x) => x.org_id === orgId && x.outcome === "MEETING" && after(x.outcome_at, since))
          .map((x): MeetingSourceRow => ({ id: x.id, company_id: x.company_id, company_name: nameOfCompany(orgId, x.company_id), outcome: x.outcome, outcome_at: x.outcome_at, outcome_by: x.outcome_by })),
      };
    },

    async loadNotificationReadState(orgId, userId, sinceIso) {
      const since = Date.parse(sinceIso);
      const cursor = t.notificationCursors.find((c) => c.org_id === orgId && c.user_id === userId);
      return {
        readAllAt: cursor?.read_all_at ?? null,
        reads: t.notificationReads.filter((r) => r.org_id === orgId && r.user_id === userId && after(r.event_at, since)).map((r) => ({ event_key: r.event_key, event_at: r.event_at })),
      };
    },

    async saveNotificationReads(orgId, userId, reads, readAt) {
      for (const r of reads) {
        const row = t.notificationReads.find((x) => x.org_id === orgId && x.user_id === userId && x.event_key === r.key);
        if (row) Object.assign(row, { event_at: r.at, read_at: readAt });
        else t.notificationReads.push({ org_id: orgId, user_id: userId, event_key: r.key, event_at: r.at, read_at: readAt });
      }
    },

    async advanceNotificationCursor(orgId, userId, to) {
      let row = t.notificationCursors.find((c) => c.org_id === orgId && c.user_id === userId);
      if (!row) {
        row = { org_id: orgId, user_id: userId, read_all_at: to };
        t.notificationCursors.push(row);
      }
      row.read_all_at = laterCursor(row.read_all_at, to);
      const cursor = Date.parse(row.read_all_at);
      const keep = t.notificationReads.filter((r) => !(r.org_id === orgId && r.user_id === userId && Date.parse(r.event_at) <= cursor));
      t.notificationReads.splice(0, t.notificationReads.length, ...keep);
      return row.read_all_at;
    },

    async notificationRowsInOtherOrg(table, rowIds, orgId) {
      const tables: Record<NotificationSourceTable, { id: string; org_id: string }[]> = {
        research_runs: t.runs,
        discovery_runs: t.discoveryRuns,
        import_jobs: t.importJobs,
        holds: t.holds,
        offer_selections: t.selections,
        outreach_messages: t.outreachMessages,
        linkedin_tasks: t.linkedinTasks,
        outreach_contacts: t.linkedinContacts,
        replies: t.replies,
      };
      const rows = tables[table];
      return rowIds.filter((id) => rows.some((r) => r.id === id && r.org_id !== orgId));
    },
  };
}
