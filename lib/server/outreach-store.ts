/**
 * CR-015 outreach workspace, phase A: the store methods (the port, the Supabase implementation and the in-memory test implementation).
 * Registered with one line each in store.ts (the port), supabase-store.ts and fake-store.ts, like persona-store.ts.
 *
 * Users never read or write `outreach_messages` (RLS on, no policy; migrations 20261215010000 and 20261215030000): EVERY method uses the service role and filters
 * by the verified organization id (ERR-CO-025). The database enforces `unique (draft_id)`: two clicks at the same moment cannot both mark a draft as sent.
 * Every update is a compare-and-set on the outcome the service read, so two requests never overwrite each other unseen.
 * Nothing here reads or stores a message, a subject, a quote or a contact: a row holds ids, the channel, the outcome and dates. The company standing
 * (SUPPRESSED, BLOCKED_EXISTING_CLIENT, ON_HOLD) is read from `companies` by the service (never from the audit log).
 * The Home numbers are counted here from the table (`countersOf`, one rule shared with the in-memory half), never from the audit log (CR-012 decision 3).
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { OUTREACH_CHANNELS, OUTREACH_OUTCOMES, OUTREACH_SOURCES, type OutreachFilter, type OutreachOutcome } from "@/lib/contracts";
import { compareNewestFirst, countersOf, countsOf, matchesFilter, type NewOutreach, type OutreachCounters, type OutreachCounts, type OutreachPatch, type OutreachRow } from "@/lib/domain/outreach";
import type { FakeStore } from "./fake-store";

export type InsertOutreachResult = { ok: true; row: OutreachRow } | { ok: false; reason: "already_sent" };

export interface OutreachListQuery {
  filter: OutreachFilter;
  /** The server's day (YYYY-MM-DD): a follow-up date on or before it is due. */
  today: string;
  limit: number;
  /** Phase C: only the messages that were marked sent while the company was in this campaign (`campaign_id` of the row). Absent: all of them. */
  campaignId?: string;
}

export interface OutreachStore {
  /** A new sent message. `already_sent`: the unique index (draft) refused it, because the draft was marked as sent already (a second click, or another person). */
  insertOutreach(orgId: string, m: NewOutreach): Promise<InsertOutreachResult>;
  getOutreach(orgId: string, id: string): Promise<OutreachRow | null>;
  /** The message of this draft, or null when it was not marked as sent. */
  getOutreachByDraft(orgId: string, draftId: string): Promise<OutreachRow | null>;
  /** The organization's sent messages for one filter, newest sent date first, at most `limit`. */
  listOutreach(orgId: string, q: OutreachListQuery): Promise<OutreachRow[]>;
  /** One company's sent messages, newest first. */
  listCompanyOutreach(orgId: string, companyId: string): Promise<OutreachRow[]>;
  /** The counts of all three filters, for the whole organization (never limited). */
  countOutreach(orgId: string, today: string): Promise<OutreachCounts>;
  /**
   * Compare-and-set: applies the patch only while the message still has the outcome the caller read (`expectOutcome`, null for "none yet").
   * Null when the message is not in the organization or its outcome changed meanwhile.
   */
  updateOutreach(orgId: string, id: string, patch: OutreachPatch, expectOutcome: OutreachOutcome | null): Promise<OutreachRow | null>;
  /** Home: companies contacted, replied, with a meeting, and the follow-ups due on `today`, counted from the table. */
  outreachCounters(orgId: string, today: string): Promise<OutreachCounters>;
}

const OUTREACH_COLUMNS = "id, draft_id, company_id, channel, sent_on, sent_by, outcome, outcome_at, outcome_by, outcome_source, follow_up_on, campaign_id, source, created_at";

const text = (v: unknown): string | null => (typeof v === "string" ? v : null);

/** A database row as an OutreachRow. A channel or an outcome that is not in the lists is dropped to the safe value (email, none), never invented. */
export function outreachRowOf(r: Record<string, unknown>): OutreachRow {
  const channel = (OUTREACH_CHANNELS as readonly unknown[]).includes(r.channel) ? (r.channel as OutreachRow["channel"]) : "email";
  const outcome = (OUTREACH_OUTCOMES as readonly unknown[]).includes(r.outcome) ? (r.outcome as OutreachOutcome) : null;
  return {
    id: r.id as string,
    draft_id: r.draft_id as string,
    company_id: r.company_id as string,
    channel,
    sent_on: r.sent_on as string,
    sent_by: text(r.sent_by),
    outcome,
    outcome_at: text(r.outcome_at),
    outcome_by: text(r.outcome_by),
    outcome_source: r.outcome_source === "person" || r.outcome_source === "autopilot" ? r.outcome_source : null,
    follow_up_on: text(r.follow_up_on),
    campaign_id: text(r.campaign_id),
    // a row written before CR-016 has no source: a person recorded it
    source: (OUTREACH_SOURCES as readonly unknown[]).includes(r.source) ? (r.source as OutreachRow["source"]) : "person",
    created_at: r.created_at as string,
  };
}

const UNIQUE_VIOLATION = "23505";

type DbResult<T> = PromiseLike<{ data: T[] | null; error: { code?: string } | null }>;

interface SupabaseDeps {
  db: () => SupabaseClient;
  fail: (where: string, error: { code?: string } | null) => never;
  fetchAll: <T>(where: string, build: (from: number, to: number) => DbResult<T>) => Promise<T[]>;
}

type Row = Record<string, unknown>;

/** The Supabase half. Service role, every query filtered by the verified organization id. */
export function createOutreachMethods({ db, fail, fetchAll }: SupabaseDeps): OutreachStore {
  /** Every message of the organization, as the three narrow columns the counts need, read in a stable order. The table is small: counted here, like the dashboard counts. */
  const countRowsOf = async (orgId: string) => {
    const rows = await fetchAll<Row>("outreachCounts", (from, to) =>
      db().from("outreach_messages").select("id, company_id, outcome, follow_up_on").eq("org_id", orgId).order("id", { ascending: true }).range(from, to) as unknown as DbResult<Row>,
    );
    return rows.map((r) => ({ company_id: r.company_id as string, outcome: (OUTREACH_OUTCOMES as readonly unknown[]).includes(r.outcome) ? (r.outcome as OutreachOutcome) : null, follow_up_on: text(r.follow_up_on) }));
  };

  return {
    async insertOutreach(orgId, m) {
      const { data, error } = await db()
        .from("outreach_messages")
        .insert({
          id: m.id,
          org_id: orgId,
          company_id: m.company_id,
          draft_id: m.draft_id,
          channel: m.channel,
          sent_on: m.sent_on,
          sent_by: m.sent_by,
          follow_up_on: m.follow_up_on,
          campaign_id: m.campaign_id ?? null,
          source: m.source ?? "person",
        })
        .select(OUTREACH_COLUMNS)
        .single();
      if (error) {
        if (error.code === UNIQUE_VIOLATION) return { ok: false, reason: "already_sent" };
        fail("insertOutreach", error);
      }
      return { ok: true, row: outreachRowOf(data as Record<string, unknown>) };
    },

    async getOutreach(orgId, id) {
      const { data, error } = await db().from("outreach_messages").select(OUTREACH_COLUMNS).eq("org_id", orgId).eq("id", id).maybeSingle();
      if (error) fail("getOutreach", error);
      return data ? outreachRowOf(data) : null;
    },

    async getOutreachByDraft(orgId, draftId) {
      const { data, error } = await db().from("outreach_messages").select(OUTREACH_COLUMNS).eq("org_id", orgId).eq("draft_id", draftId).maybeSingle();
      if (error) fail("getOutreachByDraft", error);
      return data ? outreachRowOf(data) : null;
    },

    async listOutreach(orgId, q) {
      let query = db().from("outreach_messages").select(OUTREACH_COLUMNS).eq("org_id", orgId);
      if (q.campaignId) query = query.eq("campaign_id", q.campaignId);
      if (q.filter === "no_outcome") query = query.is("outcome", null);
      if (q.filter === "due") query = query.is("outcome", null).not("follow_up_on", "is", null).lte("follow_up_on", q.today);
      const { data, error } = await query.order("sent_on", { ascending: false }).order("created_at", { ascending: false }).order("id", { ascending: false }).limit(q.limit);
      if (error) fail("listOutreach", error);
      return (data ?? []).map(outreachRowOf);
    },

    async listCompanyOutreach(orgId, companyId) {
      const { data, error } = await db()
        .from("outreach_messages")
        .select(OUTREACH_COLUMNS)
        .eq("org_id", orgId)
        .eq("company_id", companyId)
        .order("sent_on", { ascending: false })
        .order("created_at", { ascending: false })
        .order("id", { ascending: false })
        .limit(200);
      if (error) fail("listCompanyOutreach", error);
      return (data ?? []).map(outreachRowOf);
    },

    async countOutreach(orgId, today) {
      return countsOf(await countRowsOf(orgId), today);
    },

    async updateOutreach(orgId, id, patch, expectOutcome) {
      let query = db().from("outreach_messages").update(patch).eq("org_id", orgId).eq("id", id);
      query = expectOutcome === null ? query.is("outcome", null) : query.eq("outcome", expectOutcome);
      const { data, error } = await query.select(OUTREACH_COLUMNS).maybeSingle();
      if (error) fail("updateOutreach", error);
      return data ? outreachRowOf(data) : null;
    },

    async outreachCounters(orgId, today) {
      return countersOf(await countRowsOf(orgId), today);
    },
  };
}

export type StoredOutreachRow = OutreachRow & { org_id: string };

const strip = (r: StoredOutreachRow): OutreachRow => {
  const { org_id: _o, ...rest } = r;
  void _o;
  return structuredClone(rest);
};

/** The in-memory half, over the tables of the FakeStore (tests only). Every method is synchronous inside, so the unique constraint and the compare-and-set are atomic like the SQL ones. */
export function createFakeOutreachMethods(store: FakeStore): OutreachStore {
  const mine = (orgId: string) => store.outreachMessages.filter((r) => r.org_id === orgId);
  return {
    async insertOutreach(orgId, m) {
      if (store.outreachMessages.some((r) => r.draft_id === m.draft_id)) return { ok: false, reason: "already_sent" };
      const row: StoredOutreachRow = {
        org_id: orgId,
        id: m.id,
        draft_id: m.draft_id,
        company_id: m.company_id,
        channel: m.channel,
        sent_on: m.sent_on,
        sent_by: m.sent_by,
        outcome: null,
        outcome_at: null,
        outcome_by: null,
        outcome_source: null,
        follow_up_on: m.follow_up_on,
        campaign_id: m.campaign_id ?? null,
        source: m.source ?? "person",
        created_at: store.outreachClock(),
      };
      store.outreachMessages.push(row);
      return { ok: true, row: strip(row) };
    },
    async getOutreach(orgId, id) {
      const r = mine(orgId).find((x) => x.id === id);
      return r ? strip(r) : null;
    },
    async getOutreachByDraft(orgId, draftId) {
      const r = mine(orgId).find((x) => x.draft_id === draftId);
      return r ? strip(r) : null;
    },
    async listOutreach(orgId, q) {
      return mine(orgId)
        .filter((r) => (q.campaignId ? r.campaign_id === q.campaignId : true) && matchesFilter(r, q.filter, q.today))
        .sort(compareNewestFirst)
        .slice(0, q.limit)
        .map(strip);
    },
    async listCompanyOutreach(orgId, companyId) {
      return mine(orgId).filter((r) => r.company_id === companyId).sort(compareNewestFirst).map(strip);
    },
    async countOutreach(orgId, today) {
      return countsOf(mine(orgId), today);
    },
    async updateOutreach(orgId, id, patch, expectOutcome) {
      const r = mine(orgId).find((x) => x.id === id && x.outcome === expectOutcome);
      if (!r) return null;
      Object.assign(r, patch);
      return strip(r);
    },
    async outreachCounters(orgId, today) {
      return countersOf(mine(orgId), today);
    },
  };
}
