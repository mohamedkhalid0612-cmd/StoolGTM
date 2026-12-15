/**
 * CR-015 phase C: campaigns, the store methods (the port, the Supabase implementation and the in-memory test implementation).
 * Registered with one line each in store.ts (the port), supabase-store.ts and fake-store.ts, like outreach-store.ts.
 *
 * Users never read or write `campaigns` or `campaign_companies` (RLS on, no policy; migrations 20261215070000 and 20261215090000): EVERY method uses the service role and filters
 * by the verified organization id (ERR-CO-025). The database enforces what the service also checks: a name is unique per organization without regard to case, a company is in at
 * most ONE active campaign (`unique (company_id) where active`), a company is a current member of a campaign at most once, and a new member only joins an ACTIVE campaign.
 * Archiving sets `status` and `archived_at` in one update; the database then sets `active = false` for every member in the same transaction (an AFTER trigger), so the
 * Supabase half never has to. The in-memory half does the same in the same synchronous step.
 *
 * Reads that can exceed PostgREST's 1,000-row page (members, sent messages, drafts of the members) go through `fetchAll`; reads by a list of ids are cut into pieces of 100 ids
 * so the address of the request stays short. Nothing here reads or stores a contact, a message, a subject or a quote.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { CAMPAIGN_CHANNELS, CAMPAIGN_STATUSES, OUTREACH_OUTCOMES, type CampaignListQuery, type CampaignStatus, type DraftState, type OutreachOutcome } from "@/lib/contracts";
import {
  campaignCountsOf,
  compareCampaignNewestFirst,
  matchesStatusFilter,
  type CampaignMemberRow,
  type CampaignMessageRow,
  type CampaignPatch,
  type CampaignRow,
  type FunnelDraft,
  type NewCampaign,
} from "@/lib/domain/campaign";
import type { DraftCompanyInfo } from "@/lib/domain/draft-facts";
import type { FakeStore } from "./fake-store";

export type InsertCampaignResult = { ok: true; row: CampaignRow } | { ok: false; reason: "name_taken" };
/** `changed`: no row matched the status the caller read (another person archived it first), or the database refused the change as against its rules. */
export type UpdateCampaignResult = { ok: true; row: CampaignRow } | { ok: false; reason: "name_taken" | "changed" };
/**
 * The outcome of an add, company by company: `added` joined, `already` were current members of this campaign (nothing changed), `elsewhere` are in another ACTIVE campaign (the
 * unique index refused them: the service looked first, so this only happens when two people add at the same moment). `archived`: the campaign is no longer active.
 */
export type AddMembersResult = { ok: true; added: string[]; already: string[]; elsewhere: string[] } | { ok: false; reason: "archived" };
export type RemoveMemberResult = "removed" | "not_member" | "archived";

export interface CampaignStore {
  /** A new ACTIVE campaign. `name_taken`: the unique index (organization, lower(name)) refused it. */
  insertCampaign(orgId: string, c: NewCampaign): Promise<InsertCampaignResult>;
  getCampaign(orgId: string, id: string): Promise<CampaignRow | null>;
  /** These campaigns of the organization, in no particular order; an id that is not one of them is left out. */
  getCampaigns(orgId: string, ids: readonly string[]): Promise<CampaignRow[]>;
  /** The organization's campaigns for one status filter, newest first, at most `limit`. */
  listCampaigns(orgId: string, filter: CampaignListQuery["status"], limit: number): Promise<CampaignRow[]>;
  /** The counts of both statuses, for the whole organization (never limited). */
  countCampaigns(orgId: string): Promise<{ active: number; archived: number }>;
  /**
   * Applies the patch to the organization's campaign. With `expectStatus` it is a compare-and-set: it applies only while the campaign still has that status. Archiving (`status`
   * and `archived_at`) frees the members in the same step. `changed` when nothing matched or the database refused.
   */
  updateCampaign(orgId: string, id: string, patch: CampaignPatch, expectStatus?: CampaignStatus): Promise<UpdateCampaignResult>;
  /** The CURRENT members (added and not removed) of these campaigns. A member of an archived campaign stays a member. */
  listCampaignMembers(orgId: string, campaignIds: readonly string[]): Promise<CampaignMemberRow[]>;
  /** Which of these companies are current members of this campaign. */
  getCampaignMemberIds(orgId: string, campaignId: string, companyIds: readonly string[]): Promise<Set<string>>;
  /** Per company: the id of the ACTIVE campaign it is a current member of now (a company has at most one). Companies in none are left out. */
  getActiveCampaignIds(orgId: string, companyIds: readonly string[]): Promise<Map<string, string>>;
  /** Adds the companies to an ACTIVE campaign as current members. The caller (the service) has already left out members, non-leads and companies of another active campaign. */
  addCampaignCompanies(orgId: string, campaignId: string, companyIds: readonly string[], addedBy: string): Promise<AddMembersResult>;
  /** A current member leaves the campaign (the row stays as history, `active` becomes false). Not from an archived campaign. */
  removeCampaignCompany(orgId: string, campaignId: string, companyId: string, removedBy: string, at: string): Promise<RemoveMemberResult>;
  /** The sent messages whose `campaign_id` is one of these campaigns (the funnel's sent, replied, meetings and follow-ups due). */
  listCampaignMessages(orgId: string, campaignIds: readonly string[]): Promise<CampaignMessageRow[]>;
  /** The FIRST-MESSAGE drafts (sequence 1; any version, any state) of these companies, as company, state and version only. A follow-up (sequence 2) never counts here (CR-015 phase D, D3). */
  listCompanyDraftStates(orgId: string, companyIds: readonly string[]): Promise<FunnelDraft[]>;
  /** The organization's companies among these ids (name, domain, country, status); an id that is not one of them is left out. */
  getCampaignCompanyInfos(orgId: string, companyIds: readonly string[]): Promise<DraftCompanyInfo[]>;
}

const CAMPAIGN_COLUMNS = "id, name, channel, status, created_by, created_at, archived_at";

const text = (v: unknown): string | null => (typeof v === "string" ? v : null);

/** A database row as a CampaignRow. A channel or a status that is not in the lists is dropped to the safe value (email, ACTIVE), never invented. */
export function campaignRowOf(r: Record<string, unknown>): CampaignRow {
  const channel = (CAMPAIGN_CHANNELS as readonly unknown[]).includes(r.channel) ? (r.channel as CampaignRow["channel"]) : "email";
  const status = (CAMPAIGN_STATUSES as readonly unknown[]).includes(r.status) ? (r.status as CampaignStatus) : "ACTIVE";
  return { id: r.id as string, name: r.name as string, channel, status, created_by: text(r.created_by), created_at: r.created_at as string, archived_at: text(r.archived_at) };
}

const outcomeOf = (v: unknown): OutreachOutcome | null => ((OUTREACH_OUTCOMES as readonly unknown[]).includes(v) ? (v as OutreachOutcome) : null);

const UNIQUE_VIOLATION = "23505";
const CHECK_VIOLATION = "23514";
const IDS_PER_QUERY = 100;

const pieces = <T>(items: readonly T[], size = IDS_PER_QUERY): T[][] => {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
};

type DbError = { code?: string; message?: string } | null;
type DbResult<T> = PromiseLike<{ data: T[] | null; error: DbError }>;
type Row = Record<string, unknown>;

interface SupabaseDeps {
  db: () => SupabaseClient;
  fail: (where: string, error: DbError) => never;
  fetchAll: <T>(where: string, build: (from: number, to: number) => DbResult<T>) => Promise<T[]>;
}

/** The Supabase half. Service role, every query filtered by the verified organization id. */
export function createCampaignMethods({ db, fail, fetchAll }: SupabaseDeps): CampaignStore {
  const memberIdsOf = async (orgId: string, campaignId: string, companyIds: readonly string[]): Promise<Set<string>> => {
    const out = new Set<string>();
    for (const part of pieces(companyIds)) {
      const { data, error } = await db().from("campaign_companies").select("company_id").eq("org_id", orgId).eq("campaign_id", campaignId).is("removed_at", null).in("company_id", part);
      if (error) fail("getCampaignMemberIds", error);
      for (const r of data ?? []) out.add(r.company_id as string);
    }
    return out;
  };

  const isActive = async (orgId: string, campaignId: string): Promise<boolean> => {
    const { data, error } = await db().from("campaigns").select("status").eq("org_id", orgId).eq("id", campaignId).maybeSingle();
    if (error) fail("addCampaignCompanies", error);
    return data?.status === "ACTIVE";
  };

  return {
    async insertCampaign(orgId, c) {
      const { data, error } = await db().from("campaigns").insert({ id: c.id, org_id: orgId, name: c.name, channel: c.channel, created_by: c.created_by }).select(CAMPAIGN_COLUMNS).single();
      if (error) {
        if (error.code === UNIQUE_VIOLATION) return { ok: false, reason: "name_taken" };
        fail("insertCampaign", error);
      }
      return { ok: true, row: campaignRowOf(data as Row) };
    },

    async getCampaign(orgId, id) {
      const { data, error } = await db().from("campaigns").select(CAMPAIGN_COLUMNS).eq("org_id", orgId).eq("id", id).maybeSingle();
      if (error) fail("getCampaign", error);
      return data ? campaignRowOf(data) : null;
    },

    async getCampaigns(orgId, ids) {
      const out: CampaignRow[] = [];
      for (const part of pieces([...new Set(ids)])) {
        const { data, error } = await db().from("campaigns").select(CAMPAIGN_COLUMNS).eq("org_id", orgId).in("id", part);
        if (error) fail("getCampaigns", error);
        out.push(...(data ?? []).map(campaignRowOf));
      }
      return out;
    },

    async listCampaigns(orgId, filter, limit) {
      let query = db().from("campaigns").select(CAMPAIGN_COLUMNS).eq("org_id", orgId);
      if (filter === "active") query = query.eq("status", "ACTIVE");
      if (filter === "archived") query = query.eq("status", "ARCHIVED");
      const { data, error } = await query.order("created_at", { ascending: false }).order("id", { ascending: false }).limit(limit);
      if (error) fail("listCampaigns", error);
      return (data ?? []).map(campaignRowOf);
    },

    async countCampaigns(orgId) {
      const count = async (status: CampaignStatus): Promise<number> => {
        const { count: n, error } = await db().from("campaigns").select("id", { count: "exact", head: true }).eq("org_id", orgId).eq("status", status);
        if (error) fail("countCampaigns", error);
        return n ?? 0;
      };
      const [active, archived] = await Promise.all([count("ACTIVE"), count("ARCHIVED")]);
      return { active, archived };
    },

    async updateCampaign(orgId, id, patch, expectStatus) {
      let query = db().from("campaigns").update(patch).eq("org_id", orgId).eq("id", id);
      if (expectStatus) query = query.eq("status", expectStatus);
      const { data, error } = await query.select(CAMPAIGN_COLUMNS).maybeSingle();
      if (error) {
        if (error.code === UNIQUE_VIOLATION) return { ok: false, reason: "name_taken" };
        if (error.code === CHECK_VIOLATION) return { ok: false, reason: "changed" }; // the guard refused: the campaign was archived first
        fail("updateCampaign", error);
      }
      return data ? { ok: true, row: campaignRowOf(data) } : { ok: false, reason: "changed" };
    },

    async listCampaignMembers(orgId, campaignIds) {
      const out: CampaignMemberRow[] = [];
      for (const part of pieces([...new Set(campaignIds)])) {
        const rows = await fetchAll<Row>("listCampaignMembers", (from, to) =>
          db().from("campaign_companies").select("id, campaign_id, company_id, added_at").eq("org_id", orgId).in("campaign_id", part).is("removed_at", null).order("id", { ascending: true }).range(from, to) as unknown as DbResult<Row>,
        );
        out.push(...rows.map((r) => ({ campaign_id: r.campaign_id as string, company_id: r.company_id as string, added_at: r.added_at as string })));
      }
      return out;
    },

    getCampaignMemberIds: memberIdsOf,

    async getActiveCampaignIds(orgId, companyIds) {
      const out = new Map<string, string>();
      for (const part of pieces([...new Set(companyIds)])) {
        const { data, error } = await db().from("campaign_companies").select("company_id, campaign_id").eq("org_id", orgId).eq("active", true).in("company_id", part);
        if (error) fail("getActiveCampaignIds", error);
        for (const r of data ?? []) out.set(r.company_id as string, r.campaign_id as string);
      }
      return out;
    },

    async addCampaignCompanies(orgId, campaignId, companyIds, addedBy) {
      const ids = [...new Set(companyIds)];
      if (ids.length === 0) return { ok: true, added: [], already: [], elsewhere: [] };
      const row = (companyId: string) => ({ org_id: orgId, campaign_id: campaignId, company_id: companyId, added_by: addedBy });
      // One statement for the whole call: all of them or none. A refusal means a race was lost, and is sorted out company by company below.
      const bulk = await db().from("campaign_companies").insert(ids.map(row));
      if (!bulk.error) return { ok: true, added: ids, already: [], elsewhere: [] };
      if (bulk.error.code === CHECK_VIOLATION) {
        if (!(await isActive(orgId, campaignId))) return { ok: false, reason: "archived" };
        fail("addCampaignCompanies", bulk.error);
      }
      if (bulk.error.code !== UNIQUE_VIOLATION) fail("addCampaignCompanies", bulk.error);

      const added: string[] = [];
      const already: string[] = [];
      const elsewhere: string[] = [];
      for (const companyId of ids) {
        const one = await db().from("campaign_companies").insert(row(companyId));
        if (!one.error) {
          added.push(companyId);
        } else if (one.error.code === UNIQUE_VIOLATION) {
          if ((await memberIdsOf(orgId, campaignId, [companyId])).has(companyId)) already.push(companyId);
          else elsewhere.push(companyId);
        } else if (one.error.code === CHECK_VIOLATION && !(await isActive(orgId, campaignId))) {
          return { ok: false, reason: "archived" };
        } else {
          fail("addCampaignCompanies", one.error);
        }
      }
      return { ok: true, added, already, elsewhere };
    },

    async removeCampaignCompany(orgId, campaignId, companyId, removedBy, at) {
      const { data, error } = await db()
        .from("campaign_companies")
        .update({ removed_at: at, removed_by: removedBy, active: false })
        .eq("org_id", orgId)
        .eq("campaign_id", campaignId)
        .eq("company_id", companyId)
        .is("removed_at", null)
        .select("id");
      if (error) {
        if (error.code === CHECK_VIOLATION) return "archived"; // the guard refuses a removal from an archived campaign
        fail("removeCampaignCompany", error);
      }
      return (data ?? []).length > 0 ? "removed" : "not_member";
    },

    async listCampaignMessages(orgId, campaignIds) {
      const out: CampaignMessageRow[] = [];
      for (const part of pieces([...new Set(campaignIds)])) {
        const rows = await fetchAll<Row>("listCampaignMessages", (from, to) =>
          db().from("outreach_messages").select("id, campaign_id, company_id, outcome, follow_up_on, sent_on, created_at").eq("org_id", orgId).in("campaign_id", part).order("id", { ascending: true }).range(from, to) as unknown as DbResult<Row>,
        );
        out.push(
          ...rows.map((r) => ({
            id: r.id as string,
            campaign_id: text(r.campaign_id),
            company_id: r.company_id as string,
            outcome: outcomeOf(r.outcome),
            follow_up_on: text(r.follow_up_on),
            sent_on: r.sent_on as string,
            created_at: r.created_at as string,
          })),
        );
      }
      return out;
    },

    async listCompanyDraftStates(orgId, companyIds) {
      const out: FunnelDraft[] = [];
      for (const part of pieces([...new Set(companyIds)])) {
        const rows = await fetchAll<Row>("listCompanyDraftStates", (from, to) =>
          db().from("drafts").select("id, company_id, state, version, sequence").eq("org_id", orgId).eq("sequence", 1).in("company_id", part).order("id", { ascending: true }).range(from, to) as unknown as DbResult<Row>,
        );
        out.push(...rows.map((r) => ({ company_id: r.company_id as string, state: r.state as DraftState, version: r.version as number })));
      }
      return out;
    },

    async getCampaignCompanyInfos(orgId, companyIds) {
      const out: DraftCompanyInfo[] = [];
      for (const part of pieces([...new Set(companyIds)])) {
        const { data, error } = await db().from("companies").select("id, name, domain_normalized, country, status").eq("org_id", orgId).in("id", part);
        if (error) fail("getCampaignCompanyInfos", error);
        out.push(...(data ?? []).map((c) => ({ id: c.id as string, name: c.name as string, domain: c.domain_normalized as string, country: c.country as string, status: c.status as DraftCompanyInfo["status"] })));
      }
      return out;
    },
  };
}

// ---------------------------------------------------------------------------------------------------------------------
// The in-memory half (tests only)
// ---------------------------------------------------------------------------------------------------------------------

export type StoredCampaign = CampaignRow & { org_id: string };

/** A row of `campaign_companies`. `active` is true only while the company is a current member of an ACTIVE campaign. */
export interface StoredCampaignCompany {
  org_id: string;
  id: string;
  campaign_id: string;
  company_id: string;
  added_by: string | null;
  added_at: string;
  removed_at: string | null;
  removed_by: string | null;
  active: boolean;
}

const strip = (r: StoredCampaign): CampaignRow => {
  const { org_id: _o, ...rest } = r;
  void _o;
  return structuredClone(rest);
};

const lower = (s: string): string => s.toLowerCase();

/**
 * The in-memory half, over the tables of the FakeStore. Every method is synchronous inside, so the unique rules and the compare-and-set are atomic like the SQL ones, and the
 * rules of the guard (a new member only into an ACTIVE campaign, `active` only from true to false, archiving frees the members) are kept here too.
 */
export function createFakeCampaignMethods(store: FakeStore): CampaignStore {
  const mine = (orgId: string) => store.campaigns.filter((c) => c.org_id === orgId);
  const members = (orgId: string) => store.campaignCompanies.filter((m) => m.org_id === orgId);
  const current = (orgId: string) => members(orgId).filter((m) => m.removed_at === null);

  return {
    async insertCampaign(orgId, c) {
      if (mine(orgId).some((x) => lower(x.name) === lower(c.name))) return { ok: false, reason: "name_taken" };
      const row: StoredCampaign = { org_id: orgId, id: c.id, name: c.name, channel: c.channel, status: "ACTIVE", created_by: c.created_by, created_at: store.campaignClock(), archived_at: null };
      store.campaigns.push(row);
      return { ok: true, row: strip(row) };
    },
    async getCampaign(orgId, id) {
      const r = mine(orgId).find((x) => x.id === id);
      return r ? strip(r) : null;
    },
    async getCampaigns(orgId, ids) {
      return mine(orgId).filter((x) => ids.includes(x.id)).map(strip);
    },
    async listCampaigns(orgId, filter, limit) {
      return mine(orgId).filter((x) => matchesStatusFilter(x.status, filter)).sort(compareCampaignNewestFirst).slice(0, limit).map(strip);
    },
    async countCampaigns(orgId) {
      return campaignCountsOf(mine(orgId));
    },
    async updateCampaign(orgId, id, patch, expectStatus) {
      const r = mine(orgId).find((x) => x.id === id && (expectStatus === undefined || x.status === expectStatus));
      if (!r) return { ok: false, reason: "changed" };
      if (patch.name !== undefined && mine(orgId).some((x) => x.id !== id && lower(x.name) === lower(patch.name as string))) return { ok: false, reason: "name_taken" };
      if (r.status === "ARCHIVED" && (patch.status !== undefined || (patch.channel !== undefined && patch.channel !== r.channel))) return { ok: false, reason: "changed" }; // the guard: archived is final
      if (patch.name !== undefined) r.name = patch.name;
      if (patch.channel !== undefined) r.channel = patch.channel;
      if (patch.status === "ARCHIVED") {
        r.status = "ARCHIVED";
        r.archived_at = patch.archived_at ?? store.campaignClock();
        for (const m of store.campaignCompanies) if (m.campaign_id === r.id && m.active) m.active = false; // the AFTER trigger: archiving frees the members
      }
      return { ok: true, row: strip(r) };
    },
    async listCampaignMembers(orgId, campaignIds) {
      return current(orgId).filter((m) => campaignIds.includes(m.campaign_id)).map((m) => ({ campaign_id: m.campaign_id, company_id: m.company_id, added_at: m.added_at }));
    },
    async getCampaignMemberIds(orgId, campaignId, companyIds) {
      return new Set(current(orgId).filter((m) => m.campaign_id === campaignId && companyIds.includes(m.company_id)).map((m) => m.company_id));
    },
    async getActiveCampaignIds(orgId, companyIds) {
      return new Map(members(orgId).filter((m) => m.active && companyIds.includes(m.company_id)).map((m) => [m.company_id, m.campaign_id]));
    },
    async addCampaignCompanies(orgId, campaignId, companyIds, addedBy) {
      const campaign = mine(orgId).find((x) => x.id === campaignId);
      if (!campaign || campaign.status !== "ACTIVE") return { ok: false, reason: "archived" };
      const added: string[] = [];
      const already: string[] = [];
      const elsewhere: string[] = [];
      for (const companyId of new Set(companyIds)) {
        if (current(orgId).some((m) => m.campaign_id === campaignId && m.company_id === companyId)) already.push(companyId);
        else if (members(orgId).some((m) => m.active && m.company_id === companyId)) elsewhere.push(companyId);
        else {
          store.campaignCompanies.push({ org_id: orgId, id: store.id("0e0e0e0e"), campaign_id: campaignId, company_id: companyId, added_by: addedBy, added_at: store.campaignClock(), removed_at: null, removed_by: null, active: true });
          added.push(companyId);
        }
      }
      return { ok: true, added, already, elsewhere };
    },
    async removeCampaignCompany(orgId, campaignId, companyId, removedBy, at) {
      const m = current(orgId).find((x) => x.campaign_id === campaignId && x.company_id === companyId);
      if (!m) return "not_member";
      if (mine(orgId).find((x) => x.id === campaignId)?.status === "ARCHIVED") return "archived";
      Object.assign(m, { removed_at: at, removed_by: removedBy, active: false });
      return "removed";
    },
    async listCampaignMessages(orgId, campaignIds) {
      return store.outreachMessages
        .filter((m) => m.org_id === orgId && m.campaign_id !== null && campaignIds.includes(m.campaign_id))
        .map((m) => ({ id: m.id, campaign_id: m.campaign_id, company_id: m.company_id, outcome: m.outcome, follow_up_on: m.follow_up_on, sent_on: m.sent_on, created_at: m.created_at }));
    },
    async listCompanyDraftStates(orgId, companyIds) {
      return store.drafts.filter((d) => d.org_id === orgId && d.sequence === 1 && companyIds.includes(d.company_id)).map((d) => ({ company_id: d.company_id, state: d.state, version: d.version }));
    },
    async getCampaignCompanyInfos(orgId, companyIds) {
      return store.companies.filter((c) => c.org_id === orgId && companyIds.includes(c.id)).map((c) => ({ id: c.id, name: c.name, domain: c.domain, country: c.country, status: c.status }));
    },
  };
}
