/**
 * CR-018 phases F3 and F4: the stored replies (the port, the in-memory test half and the Supabase half). Written by the coordinator as the shared seam between WS-BE-A (reading, classifying, storing;
 * owns the Supabase half, the migration and any change below) and WS-BE-B (answering; uses only what is listed here). WS-BE-A may ADD fields and methods; it must not rename or remove any, and tells the
 * coordinator about every change in its report. The Supabase half and the added methods were written by WS-BE-2 (phase F3, 2026-12-16).
 *
 * Table `replies` (migrations 20261217030000 and 20261217030100, applied; 20261217060000 lets the purge clear `text_hash`, NOT APPLIED until the owner says yes; deny-by-default like every CR-016/CR-018
 * table: RLS on, no policy, grants only to service_role). Every method uses the service role and filters by the verified organization id (ERR-CO-025). A reply's `text` is PERSONAL DATA: it is stored for
 * `REPLY_RETENTION_DAYS`, then set to null by `purgeExpiredReplies` together with `text_hash` (a short text could be guessed back from its hash); it is never in an audit row, a log line or an error.
 * A reply is stored once per contact and text (`text_hash` is the SHA-256 of the trimmed, whitespace-collapsed text).
 * A failure logs the database error CODE only (`fail`), never a row.
 *
 * State flow (`replyMoveAllowed` in contracts/replies.ts): NEW -> CLASSIFIED (WS-BE-A: code rules, then the AI) -> ANSWERED | HANDED_OVER | CLOSED (WS-BE-B). The STOP classes (UNSUBSCRIBE, COMPLAINT) are
 * finished by WS-BE-A in the same step that classifies them (contact stopped, company suppressed, thread closed; a COMPLAINT is HANDED_OVER and pauses Autopilot with reason SAFETY; a stop only the AI
 * found stops the contact, hands the reply over and suppresses no company). A reply with ANY hand-over reason is HANDED_OVER by the same step (review fix 3); WS-BE-B's answer step meets only the
 * CLASSIFIED ones (no reason) and must tolerate a reply that is already HANDED_OVER. The thread of a contact is "closed" when `outreach_contacts.thread_closed_at` is set
 * (`closeThread`): nothing more is written to that person, and no follow-up is asked for.
 *
 * Added by WS-BE-2 (nothing renamed or removed): `ReplyRow.classify_attempts` and `ReplyPatchValues.classify_attempts` (optional); the cursor codec (`encodeReplyCursor`, `decodeReplyCursor`: the same
 * keyset cursor in both halves); `extendReplyRetention`, `listReplyCheckCandidates` and `suppressCompanyAsSystem`.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { FINAL_BLOCKING_STATUSES, HAND_OVER_REASONS, REPLY_CLASSES, REPLY_STATES, replyMoveAllowed, type CompanyStatus, type HandOverReason, type ReplyClass, type ReplyState } from "@/lib/contracts";
import type { FakeStore } from "./fake-store";

export type ReplyClassSource = "rule" | "ai";

/** One stored reply as the server sees it. */
export interface ReplyRow {
  id: string;
  org_id: string;
  company_id: string;
  contact_id: string;
  /** The outreach record (the delivered message) this reply follows: the contact's newest delivered message when the reply was read. Null when the contact had none recorded. */
  outreach_id: string | null;
  /** Null once the retention time has passed. */
  text: string | null;
  /** SHA-256 of the text. Null once the text is removed: a short text (a "yes", an "ok") could be guessed back from its hash, so the hash goes with the text. */
  text_hash: string | null;
  received_at: string;
  expires_at: string;
  state: ReplyState;
  class: ReplyClass | null;
  class_source: ReplyClassSource | null;
  hand_over: HandOverReason[];
  /** The draft (sequence 3) that answers this reply. */
  answer_draft_id: string | null;
  /** How often the classification of this reply was tried and did not finish (the read step hands the reply over at 3). Absent means 0. */
  classify_attempts?: number;
  created_at: string;
  updated_at: string;
}

/** A reply with the names the screens need (personal data: for Reviewer and Admin only). */
export interface ReplyJoined extends ReplyRow {
  company_name: string;
  contact_name: string;
}

export interface NewReply {
  company_id: string;
  contact_id: string;
  outreach_id: string | null;
  text: string;
  text_hash: string;
  received_at: string;
  expires_at: string;
}

export interface ReplyPatchValues {
  state?: ReplyState;
  class?: ReplyClass | null;
  class_source?: ReplyClassSource | null;
  hand_over?: HandOverReason[];
  answer_draft_id?: string | null;
  classify_attempts?: number;
}

/** One contact the reply-read step may have to look at (see `listReplyCheckCandidates`). Numbers, ids, states and times only: no name, no link, no text. */
export interface ReplyCheckCandidate {
  contact_id: string;
  company_id: string;
  company_status: CompanyStatus;
  company_country: string;
  /** When the contact's newest message was delivered (the finish time of its newest COMPLETED MESSAGE task). */
  delivered_at: string;
  reply_checked_at: string | null;
  thread_closed_at: string | null;
  do_not_contact: boolean;
  /** When the contact's newest stored reply was received (null when none is stored). */
  last_reply_at: string | null;
  /** A CHECK_REPLY task of this contact is QUEUED or CLAIMED right now. */
  live_check: boolean;
  /** When a CHECK_REPLY task was last queued for this contact, in any state (the step does not queue again within an hour, so a failing read is not retried every pass). */
  last_check_queued_at: string | null;
}

export interface ReplyStore {
  /** Stores each new text once per contact (a text with the same hash for that contact is skipped); returns only the rows that were inserted, state NEW. */
  insertReplies(orgId: string, rows: readonly NewReply[], at: string): Promise<ReplyRow[]>;
  getReply(orgId: string, id: string): Promise<ReplyJoined | null>;
  /** `needs_you`: state HANDED_OVER. `all`: every reply. Newest first by `received_at`, then id; `cursor` is opaque (made by `encodeReplyCursor`; a cursor `decodeReplyCursor` refuses is the caller's 400). */
  listReplies(orgId: string, a: { filter: "needs_you" | "all"; limit: number; cursor?: string }): Promise<{ rows: ReplyJoined[]; next_cursor: string | null; total: number }>;
  /** The replies in one state, oldest first (the answer step works through CLASSIFIED ones; the classifier through NEW ones). */
  listRepliesByState(orgId: string, state: ReplyState, limit: number): Promise<ReplyRow[]>;
  /** Every stored reply of one contact, oldest first (for the turn limit and the thread's history). */
  listRepliesForContact(orgId: string, contactId: string): Promise<ReplyRow[]>;
  /** Compare-and-set: applies the patch only while the reply is still in `expectedState` and the move is allowed (`replyMoveAllowed`). Null when it did not apply. */
  updateReply(orgId: string, id: string, expectedState: ReplyState, patch: ReplyPatchValues, at: string): Promise<ReplyRow | null>;
  /** How many replies wait in each state (numbers only). */
  countRepliesByState(orgId: string): Promise<Record<ReplyState, number>>;
  /** Sets `text` AND `text_hash` to null on every reply whose `expires_at` has passed (all organizations: housekeeping), at most `limit` of them in this call; returns how many. Class, state and times stay. */
  purgeExpiredReplies(now: string, limit: number): Promise<number>;
  /** Marks the contact's conversation closed: nothing more is written to this person. Idempotent. */
  closeThread(orgId: string, contactId: string, at: string): Promise<void>;
  /** Marks the contact `do_not_contact` (and closes the thread). Idempotent. */
  markContactDoNotContact(orgId: string, contactId: string, at: string): Promise<void>;
  /** The thread is still active: pushes the retention time of the contact's stored texts out to `expiresAt` (forward only; a text already removed stays removed). The number of replies extended. */
  extendReplyRetention(orgId: string, contactId: string, expiresAt: string): Promise<number>;
  /**
   * The contacts whose newest message was delivered at or after `since`, newest delivery per contact, oldest delivery first, at most `limit`, with what the schedule needs (see `ReplyCheckCandidate`).
   * Reads only ids, states, countries and times. The step applies the schedule and the company rules; this method applies none.
   */
  listReplyCheckCandidates(orgId: string, a: { since: string; limit: number }): Promise<ReplyCheckCandidate[]>;
  /**
   * The system suppresses the company the way a person's suppression-list entry does: a `domain` entry for the company's domain (no person on it: `added_by` null) with `reason`, and the company's status
   * becomes SUPPRESSED unless it already has a final blocking status (SUPPRESSED, an existing client, a duplicate), which is never moved. Idempotent. `moved` is true only when THIS call changed the
   * company's status (the caller then runs the same hooks a person's entry runs: cancel research, void unexported drafts); `entry_added` is true when a new list entry was written.
   * The reason is a fixed sentence with no personal data.
   */
  suppressCompanyAsSystem(orgId: string, companyId: string, a: { at: string; reason: string }): Promise<{ moved: boolean; entry_added: boolean }>;
}

// ---------------------------------------------------------------------------------------------------------------------
// The page marker: the same keyset cursor in both halves. It names the last row of the page (its time and id), so a page never skips or repeats a row while rows arrive.
// ---------------------------------------------------------------------------------------------------------------------

/** The longest cursor `ReplyQuery` accepts is 200 characters; this one is far shorter. */
export const encodeReplyCursor = (row: { received_at: string; id: string }): string => Buffer.from(`${row.received_at}|${row.id}`, "utf8").toString("base64url");

/**
 * An ISO 8601 date and time with a zone, as the database and `toISOString` write it: `2026-12-16T09:00:00.000Z`, `2026-12-16T09:00:00+00:00`, `2026-12-16T09:00:00.123456+00:00`. Nothing else: the value is
 * spliced into a PostgREST `or()` filter, so it may hold no character that filter treats as its own (a comma, a bracket, a quote, a space), and `Date.parse` alone accepts far more than that.
 */
const CURSOR_TIME = /^\d{4}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01])T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,6})?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/;
/** A lower-case uuid (a stored reply's id). */
const CURSOR_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** The row a cursor names, or null when it is not one this codec made (the caller answers 400). A time that is not strict ISO 8601 or an id that is not a uuid is refused before it can reach a filter. */
export function decodeReplyCursor(cursor: string): { received_at: string; id: string } | null {
  let text: string;
  try {
    text = Buffer.from(cursor, "base64url").toString("utf8");
  } catch {
    return null;
  }
  const at = text.indexOf("|");
  if (at < 1) return null;
  const received_at = text.slice(0, at);
  const id = text.slice(at + 1);
  if (!CURSOR_TIME.test(received_at) || Number.isNaN(Date.parse(received_at)) || !CURSOR_ID.test(id)) return null;
  return { received_at, id };
}

// ---------------------------------------------------------------------------------------------------------------------
// In-memory half (service tests)
// ---------------------------------------------------------------------------------------------------------------------

export function createFakeReplyMethods(store: FakeStore): ReplyStore {
  const copy = <T,>(r: T): T => structuredClone(r);
  const join = (r: ReplyRow): ReplyJoined => {
    const c = store.companies.find((x) => x.id === r.company_id);
    const k = store.linkedinContacts.find((x) => x.id === r.contact_id);
    return { ...copy(r), company_name: c?.name ?? "", contact_name: (k as { name?: string } | undefined)?.name ?? "" };
  };
  const mine = (orgId: string): ReplyRow[] => store.replies.filter((r) => r.org_id === orgId);
  /** Newest first: later time first, then the larger id first. */
  const newestFirst = (x: ReplyRow, y: ReplyRow): number => (x.received_at === y.received_at ? (x.id < y.id ? 1 : -1) : x.received_at < y.received_at ? 1 : -1);
  return {
    async insertReplies(orgId, rows, at) {
      const out: ReplyRow[] = [];
      for (const n of rows) {
        if (store.replies.some((r) => r.org_id === orgId && r.contact_id === n.contact_id && r.text_hash === n.text_hash)) continue;
        const row: ReplyRow = {
          // the id is hex like a database uuid: the bell keys (`reply_needs_you:<uuid>`) accept lower-case hex ids only
          id: store.id("0e1e1e1e"), org_id: orgId, company_id: n.company_id, contact_id: n.contact_id, outreach_id: n.outreach_id, text: n.text, text_hash: n.text_hash,
          received_at: n.received_at, expires_at: n.expires_at, state: "NEW", class: null, class_source: null, hand_over: [], answer_draft_id: null, classify_attempts: 0, created_at: at, updated_at: at,
        };
        store.replies.push(row);
        out.push(copy(row));
      }
      return out;
    },
    async getReply(orgId, id) {
      const r = mine(orgId).find((x) => x.id === id);
      return r ? join(r) : null;
    },
    async listReplies(orgId, a) {
      const all = mine(orgId)
        .filter((r) => (a.filter === "needs_you" ? r.state === "HANDED_OVER" : true))
        .sort(newestFirst);
      const after = a.cursor ? decodeReplyCursor(a.cursor) : null;
      const rest = after ? all.filter((r) => r.received_at < after.received_at || (r.received_at === after.received_at && r.id < after.id)) : all;
      const page = rest.slice(0, a.limit);
      const last = page[page.length - 1];
      return { rows: page.map(join), next_cursor: rest.length > a.limit && last ? encodeReplyCursor(last) : null, total: all.length };
    },
    async listRepliesByState(orgId, state, limit) {
      return mine(orgId).filter((r) => r.state === state).sort((x, y) => (x.received_at === y.received_at ? (x.id < y.id ? -1 : 1) : x.received_at < y.received_at ? -1 : 1)).slice(0, limit).map(copy);
    },
    async listRepliesForContact(orgId, contactId) {
      return mine(orgId).filter((r) => r.contact_id === contactId).sort((x, y) => (x.received_at === y.received_at ? (x.id < y.id ? -1 : 1) : x.received_at < y.received_at ? -1 : 1)).map(copy);
    },
    async updateReply(orgId, id, expectedState, patch, at) {
      const r = mine(orgId).find((x) => x.id === id);
      if (!r || r.state !== expectedState) return null;
      if (patch.state !== undefined && patch.state !== r.state && !replyMoveAllowed(r.state, patch.state)) return null;
      Object.assign(r, patch, { updated_at: at });
      return copy(r);
    },
    async countRepliesByState(orgId) {
      const out: Record<ReplyState, number> = { NEW: 0, CLASSIFIED: 0, ANSWERED: 0, HANDED_OVER: 0, CLOSED: 0 };
      for (const r of mine(orgId)) out[r.state] += 1;
      return out;
    },
    async purgeExpiredReplies(now, limit) {
      let n = 0;
      for (const r of store.replies) {
        if (n >= limit) break;
        if (r.text !== null && r.expires_at <= now) {
          r.text = null;
          r.text_hash = null; // the hash goes with the text: a short text could be guessed back from it
          n += 1;
        }
      }
      return n;
    },
    async closeThread(orgId, contactId, at) {
      const k = store.linkedinContacts.find((x) => x.org_id === orgId && x.id === contactId) as ({ thread_closed_at?: string | null } & object) | undefined;
      if (k && !k.thread_closed_at) k.thread_closed_at = at;
    },
    async markContactDoNotContact(orgId, contactId, at) {
      const k = store.linkedinContacts.find((x) => x.org_id === orgId && x.id === contactId) as ({ thread_closed_at?: string | null; do_not_contact?: boolean } & object) | undefined;
      if (k) {
        k.do_not_contact = true;
        if (!k.thread_closed_at) k.thread_closed_at = at;
      }
    },
    async extendReplyRetention(orgId, contactId, expiresAt) {
      let n = 0;
      for (const r of mine(orgId)) {
        if (r.contact_id === contactId && r.text !== null && r.expires_at < expiresAt) {
          r.expires_at = expiresAt;
          n += 1;
        }
      }
      return n;
    },
    async listReplyCheckCandidates(orgId, a) {
      const newest = new Map<string, string>();
      for (const t of store.linkedinTasks) {
        if (t.org_id !== orgId || t.kind !== "MESSAGE" || t.state !== "COMPLETED" || t.contact_id === null || t.finished_at === null || t.finished_at < a.since) continue;
        if ((newest.get(t.contact_id) ?? "") < t.finished_at) newest.set(t.contact_id, t.finished_at);
      }
      const out: ReplyCheckCandidate[] = [];
      for (const [contactId, deliveredAt] of [...newest.entries()].sort((x, y) => (x[1] === y[1] ? (x[0] < y[0] ? -1 : 1) : x[1] < y[1] ? -1 : 1)).slice(0, a.limit)) {
        const k = store.linkedinContacts.find((x) => x.org_id === orgId && x.id === contactId) as (ContactFlags & { company_id: string }) | undefined;
        const c = k ? store.companies.find((x) => x.org_id === orgId && x.id === k.company_id) : undefined;
        if (!k || !c) continue;
        const checks = store.linkedinTasks.filter((t) => t.org_id === orgId && t.kind === "CHECK_REPLY" && t.contact_id === contactId);
        out.push({
          contact_id: contactId,
          company_id: k.company_id,
          company_status: c.status,
          company_country: c.country ?? "",
          delivered_at: deliveredAt,
          reply_checked_at: k.reply_checked_at ?? null,
          thread_closed_at: k.thread_closed_at ?? null,
          do_not_contact: k.do_not_contact === true,
          last_reply_at: store.replies.filter((r) => r.org_id === orgId && r.contact_id === contactId).reduce<string | null>((m, r) => (m === null || r.received_at > m ? r.received_at : m), null),
          live_check: checks.some((t) => t.state === "QUEUED" || t.state === "CLAIMED"),
          last_check_queued_at: checks.reduce<string | null>((m, t) => (m === null || t.queued_at > m ? t.queued_at : m), null),
        });
      }
      return out;
    },
    async suppressCompanyAsSystem(orgId, companyId, a) {
      const c = store.companies.find((x) => x.org_id === orgId && x.id === companyId);
      if (!c) return { moved: false, entry_added: false };
      let entry_added = false;
      const value = c.domain.toLowerCase();
      if (value !== "" && !store.lists.some((l) => l.org_id === orgId && l.kind === "suppression" && l.type === "domain" && l.value === value)) {
        store.lists.push({ org_id: orgId, kind: "suppression", id: store.id("0a1a1a1a"), type: "domain", value, reason: a.reason, added_at: a.at });
        entry_added = true;
      }
      if (FINAL_BLOCKING_STATUSES.includes(c.status)) return { moved: false, entry_added };
      Object.assign(c, { status: "SUPPRESSED", hold_reason: null });
      return { moved: true, entry_added };
    },
  };
}

type ContactFlags = { thread_closed_at?: string | null; do_not_contact?: boolean; reply_checked_at?: string | null };

// ---------------------------------------------------------------------------------------------------------------------
// Supabase half: the service role, every query filtered by the verified organization id.
// ---------------------------------------------------------------------------------------------------------------------

type DbResult<T> = PromiseLike<{ data: T[] | null; error: { code?: string } | null }>;
type Row = Record<string, unknown>;

interface SupabaseDeps {
  db: () => SupabaseClient;
  fail: (where: string, error: { code?: string } | null) => never;
  fetchAll: <T>(where: string, build: (from: number, to: number) => DbResult<T>) => Promise<T[]>;
}

const REPLY_COLUMNS = "id, org_id, company_id, contact_id, outreach_id, text, text_hash, received_at, expires_at, state, class, class_source, hand_over, answer_draft_id, classify_attempts, created_at, updated_at";
/** Ids looked up in pieces of this many (a URL has a length limit). */
const IN_CHUNK = 100;
/** The delivered messages one pass reads at most (a window of 14 days holds far fewer in a real organization). */
const DELIVERED_READ_MAX = 2000;

const text = (v: unknown): string | null => (typeof v === "string" ? v : null);
const chunked = <T,>(items: readonly T[], size: number): T[][] => {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
};

/** A database row as a ReplyRow. A state, a class or a reason that is not in its list is dropped to the safe value (NEW, none), never invented. */
export function replyRowOf(r: Row): ReplyRow {
  const state = (REPLY_STATES as readonly unknown[]).includes(r.state) ? (r.state as ReplyState) : "NEW";
  const cls = (REPLY_CLASSES as readonly unknown[]).includes(r.class) ? (r.class as ReplyClass) : null;
  const source = r.class_source === "rule" || r.class_source === "ai" ? r.class_source : null;
  const reasons = Array.isArray(r.hand_over) ? r.hand_over.filter((x): x is HandOverReason => (HAND_OVER_REASONS as readonly unknown[]).includes(x)) : [];
  return {
    id: r.id as string,
    org_id: r.org_id as string,
    company_id: r.company_id as string,
    contact_id: r.contact_id as string,
    outreach_id: text(r.outreach_id),
    text: text(r.text),
    text_hash: text(r.text_hash),
    received_at: r.received_at as string,
    expires_at: r.expires_at as string,
    state,
    class: cls,
    class_source: source,
    hand_over: reasons,
    answer_draft_id: text(r.answer_draft_id),
    classify_attempts: typeof r.classify_attempts === "number" ? r.classify_attempts : 0,
    created_at: r.created_at as string,
    updated_at: r.updated_at as string,
  };
}

/** The Supabase half. Service role, every query filtered by the verified organization id. */
export function createReplyMethods({ db, fail }: SupabaseDeps): ReplyStore {
  /** The names a screen needs for these replies: two small lookups by id inside the organization. */
  const joinNames = async (orgId: string, rows: ReplyRow[]): Promise<ReplyJoined[]> => {
    const companyIds = [...new Set(rows.map((r) => r.company_id))];
    const contactIds = [...new Set(rows.map((r) => r.contact_id))];
    const companies = new Map<string, string>();
    const contacts = new Map<string, string>();
    for (const ids of chunked(companyIds, IN_CHUNK)) {
      const { data, error } = await db().from("companies").select("id, name").eq("org_id", orgId).in("id", ids);
      if (error) fail("replies.companyNames", error);
      for (const c of (data ?? []) as Row[]) companies.set(c.id as string, (c.name as string) ?? "");
    }
    for (const ids of chunked(contactIds, IN_CHUNK)) {
      const { data, error } = await db().from("outreach_contacts").select("id, name").eq("org_id", orgId).in("id", ids);
      if (error) fail("replies.contactNames", error);
      for (const c of (data ?? []) as Row[]) contacts.set(c.id as string, (c.name as string) ?? "");
    }
    return rows.map((r) => ({ ...r, company_name: companies.get(r.company_id) ?? "", contact_name: contacts.get(r.contact_id) ?? "" }));
  };

  return {
    async insertReplies(orgId, rows, at) {
      // the same text twice in one call is stored once
      const seen = new Set<string>();
      const fresh = rows.filter((n) => {
        const key = `${n.contact_id}|${n.text_hash}`;
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      });
      if (fresh.length === 0) return [];
      const { data, error } = await db()
        .from("replies")
        .upsert(
          fresh.map((n) => ({
            org_id: orgId,
            company_id: n.company_id,
            contact_id: n.contact_id,
            outreach_id: n.outreach_id,
            text: n.text,
            text_hash: n.text_hash,
            received_at: n.received_at,
            expires_at: n.expires_at,
            state: "NEW",
            hand_over: [],
            classify_attempts: 0,
            created_at: at,
            updated_at: at,
          })),
          { onConflict: "org_id,contact_id,text_hash", ignoreDuplicates: true },
        )
        .select(REPLY_COLUMNS);
      if (error) fail("insertReplies", error);
      return ((data ?? []) as Row[]).map(replyRowOf);
    },

    async getReply(orgId, id) {
      const { data, error } = await db().from("replies").select(REPLY_COLUMNS).eq("org_id", orgId).eq("id", id).maybeSingle();
      if (error) fail("getReply", error);
      if (!data) return null;
      return (await joinNames(orgId, [replyRowOf(data as Row)]))[0] ?? null;
    },

    async listReplies(orgId, a) {
      const base = () => {
        const q = db().from("replies").select(REPLY_COLUMNS).eq("org_id", orgId);
        return a.filter === "needs_you" ? q.eq("state", "HANDED_OVER") : q;
      };
      const countQuery = db().from("replies").select("id", { count: "exact", head: true }).eq("org_id", orgId);
      const { count, error: countError } = await (a.filter === "needs_you" ? countQuery.eq("state", "HANDED_OVER") : countQuery);
      if (countError) fail("listReplies.count", countError);

      let query = base();
      const after = a.cursor ? decodeReplyCursor(a.cursor) : null;
      // keyset: rows strictly before the cursor's row in the order (received_at desc, id desc)
      if (after) query = query.or(`received_at.lt."${after.received_at}",and(received_at.eq."${after.received_at}",id.lt."${after.id}")`);
      const { data, error } = await query.order("received_at", { ascending: false }).order("id", { ascending: false }).limit(a.limit + 1);
      if (error) fail("listReplies", error);
      const rows = ((data ?? []) as Row[]).map(replyRowOf);
      const page = rows.slice(0, a.limit);
      const last = page[page.length - 1];
      return { rows: await joinNames(orgId, page), next_cursor: rows.length > a.limit && last ? encodeReplyCursor(last) : null, total: count ?? 0 };
    },

    async listRepliesByState(orgId, state, limit) {
      const { data, error } = await db().from("replies").select(REPLY_COLUMNS).eq("org_id", orgId).eq("state", state).order("received_at", { ascending: true }).order("id", { ascending: true }).limit(limit);
      if (error) fail("listRepliesByState", error);
      return ((data ?? []) as Row[]).map(replyRowOf);
    },

    async listRepliesForContact(orgId, contactId) {
      const { data, error } = await db().from("replies").select(REPLY_COLUMNS).eq("org_id", orgId).eq("contact_id", contactId).order("received_at", { ascending: true }).order("id", { ascending: true }).limit(200);
      if (error) fail("listRepliesForContact", error);
      return ((data ?? []) as Row[]).map(replyRowOf);
    },

    async updateReply(orgId, id, expectedState, patch, at) {
      // a move the contract does not allow never reaches the database
      if (patch.state !== undefined && patch.state !== expectedState && !replyMoveAllowed(expectedState, patch.state)) return null;
      const { data, error } = await db()
        .from("replies")
        .update({ ...patch, updated_at: at })
        .eq("org_id", orgId)
        .eq("id", id)
        .eq("state", expectedState)
        .select(REPLY_COLUMNS)
        .maybeSingle();
      if (error) fail("updateReply", error);
      return data ? replyRowOf(data as Row) : null;
    },

    async countRepliesByState(orgId) {
      const out: Record<ReplyState, number> = { NEW: 0, CLASSIFIED: 0, ANSWERED: 0, HANDED_OVER: 0, CLOSED: 0 };
      await Promise.all(
        REPLY_STATES.map(async (state) => {
          const { count, error } = await db().from("replies").select("id", { count: "exact", head: true }).eq("org_id", orgId).eq("state", state);
          if (error) fail("countRepliesByState", error);
          out[state] = count ?? 0;
        }),
      );
      return out;
    },

    async purgeExpiredReplies(now, limit) {
      if (limit <= 0) return 0;
      const { data: due, error } = await db().from("replies").select("id").not("text", "is", null).lte("expires_at", now).order("expires_at", { ascending: true }).order("id", { ascending: true }).limit(limit);
      if (error) fail("purgeExpiredReplies.read", error);
      const ids = ((due ?? []) as Row[]).map((r) => r.id as string);
      if (ids.length === 0) return 0;
      const { data, error: updateError } = await db().from("replies").update({ text: null, text_hash: null }).in("id", ids).not("text", "is", null).select("id");
      if (updateError) fail("purgeExpiredReplies", updateError);
      return (data ?? []).length;
    },

    async closeThread(orgId, contactId, at) {
      const { error } = await db().from("outreach_contacts").update({ thread_closed_at: at }).eq("org_id", orgId).eq("id", contactId).is("thread_closed_at", null);
      if (error) fail("closeThread", error);
    },

    async markContactDoNotContact(orgId, contactId, at) {
      const { error } = await db().from("outreach_contacts").update({ do_not_contact: true }).eq("org_id", orgId).eq("id", contactId);
      if (error) fail("markContactDoNotContact", error);
      const { error: closeError } = await db().from("outreach_contacts").update({ thread_closed_at: at }).eq("org_id", orgId).eq("id", contactId).is("thread_closed_at", null);
      if (closeError) fail("markContactDoNotContact.closeThread", closeError);
    },

    async extendReplyRetention(orgId, contactId, expiresAt) {
      const { data, error } = await db().from("replies").update({ expires_at: expiresAt }).eq("org_id", orgId).eq("contact_id", contactId).not("text", "is", null).lt("expires_at", expiresAt).select("id");
      if (error) fail("extendReplyRetention", error);
      return (data ?? []).length;
    },

    async listReplyCheckCandidates(orgId, a) {
      const { data, error } = await db()
        .from("linkedin_tasks")
        .select("contact_id, finished_at")
        .eq("org_id", orgId)
        .eq("kind", "MESSAGE")
        .eq("state", "COMPLETED")
        .gte("finished_at", a.since)
        .not("contact_id", "is", null)
        .order("finished_at", { ascending: false })
        .limit(DELIVERED_READ_MAX);
      if (error) fail("listReplyCheckCandidates.delivered", error);
      // the newest delivery per contact (the rows come newest first), then the oldest deliveries first
      const newest = new Map<string, string>();
      for (const r of (data ?? []) as Row[]) if (!newest.has(r.contact_id as string)) newest.set(r.contact_id as string, r.finished_at as string);
      const picked = [...newest.entries()].sort((x, y) => (x[1] === y[1] ? (x[0] < y[0] ? -1 : 1) : x[1] < y[1] ? -1 : 1)).slice(0, a.limit);
      if (picked.length === 0) return [];

      const contacts = new Map<string, Row>();
      const companies = new Map<string, Row>();
      const lastReply = new Map<string, string>();
      const checks = new Map<string, { live: boolean; last: string | null }>();
      for (const ids of chunked(picked.map(([id]) => id), IN_CHUNK)) {
        const c = await db().from("outreach_contacts").select("id, company_id, reply_checked_at, thread_closed_at, do_not_contact").eq("org_id", orgId).in("id", ids);
        if (c.error) fail("listReplyCheckCandidates.contacts", c.error);
        for (const r of (c.data ?? []) as Row[]) contacts.set(r.id as string, r);
        const rep = await db().from("replies").select("contact_id, received_at").eq("org_id", orgId).in("contact_id", ids);
        if (rep.error) fail("listReplyCheckCandidates.replies", rep.error);
        for (const r of (rep.data ?? []) as Row[]) if ((lastReply.get(r.contact_id as string) ?? "") < (r.received_at as string)) lastReply.set(r.contact_id as string, r.received_at as string);
        const chk = await db().from("linkedin_tasks").select("contact_id, state, queued_at").eq("org_id", orgId).eq("kind", "CHECK_REPLY").in("contact_id", ids).order("queued_at", { ascending: false }).limit(1000);
        if (chk.error) fail("listReplyCheckCandidates.checks", chk.error);
        for (const r of (chk.data ?? []) as Row[]) {
          const cur = checks.get(r.contact_id as string) ?? { live: false, last: null };
          checks.set(r.contact_id as string, { live: cur.live || r.state === "QUEUED" || r.state === "CLAIMED", last: cur.last ?? (r.queued_at as string) });
        }
      }
      for (const ids of chunked([...new Set([...contacts.values()].map((r) => r.company_id as string))], IN_CHUNK)) {
        const co = await db().from("companies").select("id, status, country").eq("org_id", orgId).in("id", ids);
        if (co.error) fail("listReplyCheckCandidates.companies", co.error);
        for (const r of (co.data ?? []) as Row[]) companies.set(r.id as string, r);
      }
      const out: ReplyCheckCandidate[] = [];
      for (const [contactId, deliveredAt] of picked) {
        const k = contacts.get(contactId);
        const c = k ? companies.get(k.company_id as string) : undefined;
        if (!k || !c) continue;
        const chk = checks.get(contactId);
        out.push({
          contact_id: contactId,
          company_id: k.company_id as string,
          company_status: c.status as CompanyStatus,
          company_country: text(c.country) ?? "",
          delivered_at: deliveredAt,
          reply_checked_at: text(k.reply_checked_at),
          thread_closed_at: text(k.thread_closed_at),
          do_not_contact: k.do_not_contact === true,
          last_reply_at: lastReply.get(contactId) ?? null,
          live_check: chk?.live ?? false,
          last_check_queued_at: chk?.last ?? null,
        });
      }
      return out;
    },

    async suppressCompanyAsSystem(orgId, companyId, a) {
      let entry_added = false;
      let entryDone = false;
      // The status is moved with a compare-and-set on the status that was just read. When another write changed it in between (a hold placed or released, say) nothing was updated: the company is
      // read again and set once more, so a company whose prospect asked to be left alone never stays unsuppressed. A status that became final meanwhile is never moved. The list entry is written
      // once, and it is idempotent (a second call adds nothing).
      for (let attempt = 0; attempt < 2; attempt += 1) {
        const { data, error } = await db().from("companies").select("id, domain_normalized, status").eq("org_id", orgId).eq("id", companyId).maybeSingle();
        if (error) fail("suppressCompanyAsSystem.read", error);
        if (!data) return { moved: false, entry_added };
        const company = data as Row;
        const domain = text(company.domain_normalized)?.toLowerCase() ?? "";
        if (!entryDone && domain !== "") {
          const { data: added, error: entryError } = await db()
            .from("suppression_entries")
            .upsert({ org_id: orgId, type: "domain", value: domain, reason: a.reason, added_by: null }, { onConflict: "org_id,type,value", ignoreDuplicates: true })
            .select("id");
          if (entryError) fail("suppressCompanyAsSystem.entry", entryError);
          entry_added = (added ?? []).length > 0;
        }
        entryDone = true;
        if ((FINAL_BLOCKING_STATUSES as readonly unknown[]).includes(company.status)) return { moved: false, entry_added };
        const { data: moved, error: moveError } = await db()
          .from("companies")
          .update({ status: "SUPPRESSED", hold_reason: null, updated_at: a.at })
          .eq("org_id", orgId)
          .eq("id", companyId)
          .eq("status", company.status as string)
          .select("id");
        if (moveError) fail("suppressCompanyAsSystem.status", moveError);
        if ((moved ?? []).length > 0) return { moved: true, entry_added };
      }
      // the status changed twice in a row: the call fails (the caller's pass is retried, and the entry above is idempotent) instead of leaving the company unsuppressed
      return fail("suppressCompanyAsSystem.status", { code: "STATUS_CHANGED" });
    },
  };
}
