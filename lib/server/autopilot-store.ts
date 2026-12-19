/**
 * CR-018 phase F1, the Autopilot: the store methods (the port, the Supabase implementation and the in-memory test implementation). Registered with one line each in store.ts (the port),
 * supabase-store.ts and fake-store.ts, like linkedin-store.ts. Tables: autopilot_settings, autopilot_decisions, autopilot_counters and the function autopilot_take (migration
 * 20261216030000, NOT APPLIED until the owner says yes).
 *
 * Users never read or write these tables (RLS on, no policy): EVERY method uses the service role and filters by the verified organization id (ERR-CO-025). The one exception is named:
 * `listActiveAutopilotOrgs` lists the organizations whose Autopilot is on and not paused, because the tick has to visit all of them; it returns ids and names and nothing else.
 *
 * `takeAutopilot` is the atomic step behind every daily number (the function `autopilot_take`): adding one and checking the limit are ONE statement, so two ticks that ask at the same moment
 * can never both pass the last place. The in-memory half does the same in one synchronous step, so the service tests prove the real rule. `claimAutopilotTick` is a compare-and-set on the
 * lease, so two servers never run one organization's tick at the same moment.
 *
 * Nothing here reads or stores a message text, a subject, a contact name or a profile link: a decision holds ids, fixed words, a band and numbers. A failure logs the database error CODE only.
 *
 * CR-018 phases F2 to F4 (migration 20261217*_be_cr018_autopilot_settings.sql, NOT APPLIED): the settings carry three more switches (`find_contacts`, `read_replies`, `answer_replies`, all off by
 * default) and the Admin's booking link (https only, or null); a day has six more numbers (searches queued, contacts found, replies read, answers written, handed over, meetings booked).
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  AUTOPILOT_HOLD_REASONS,
  AUTOPILOT_MIN_BANDS,
  AUTOPILOT_PAUSE_REASONS,
  type AutopilotDayNumbers,
  type AutopilotDraftKind,
  type AutopilotHoldReason,
  type AutopilotMinBand,
  type AutopilotPauseReason,
  type PersonaBand,
} from "@/lib/contracts";
import type { FakeStore } from "./fake-store";

// ---------------------------------------------------------------------------------------------------------------------
// The port
// ---------------------------------------------------------------------------------------------------------------------

/** The settings of one organization as stored (`updated_by` never leaves the server). */
export interface AutopilotSettingsRow {
  org_id: string;
  enabled: boolean;
  min_band: AutopilotMinBand;
  discovery_runs_per_day: number;
  companies_per_day: number;
  follow_up_after_days: number;
  /** CR-018 F2: the system queues people searches for researched companies with no contact. Off by default. */
  find_contacts: boolean;
  /** CR-018 F3: the system queues conversation reads and works with what they return. Off by default. */
  read_replies: boolean;
  /** CR-018 F4: the system writes and releases answers to INTERESTED or QUESTION replies (needs `read_replies` and a `booking_link`). Off by default. */
  answer_replies: boolean;
  /** CR-018 F4: the Admin's own booking page (https only, in the form `normalizeBookingLink` gives), or null. */
  booking_link: string | null;
  paused: boolean;
  pause_reason: AutopilotPauseReason | null;
  paused_at: string | null;
  updated_by: string | null;
  updated_at: string;
  last_tick_at: string | null;
  tick_lease_until: string | null;
  /** The token of the tick that holds the lease (a random id the tick made); only that tick may renew or release it. */
  tick_lease_owner: string | null;
}

/** What an Admin may change with one save. The pause and the tick bookkeeping are left alone. */
export interface AutopilotSettingsValues {
  enabled: boolean;
  min_band: AutopilotMinBand;
  discovery_runs_per_day: number;
  companies_per_day: number;
  follow_up_after_days: number;
  /** CR-018: a value left out keeps the saved one (a new row starts with the three switches off and no link). `booking_link: null` removes the link. */
  find_contacts?: boolean;
  read_replies?: boolean;
  answer_replies?: boolean;
  booking_link?: string | null;
}

export type AutopilotDecisionKind = "RELEASED" | "HELD";

/** The gate's decision for ONE draft version, as stored. No text, no name, no link. */
export interface AutopilotDecisionRow {
  draft_id: string;
  org_id: string;
  decision: AutopilotDecisionKind;
  reasons: AutopilotHoldReason[];
  band: PersonaBand | null;
  overall: number | null;
  draft_kind: AutopilotDraftKind;
  decided_at: string;
  first_held_at: string | null;
}

export interface NewAutopilotDecision {
  draft_id: string;
  decision: AutopilotDecisionKind;
  reasons: readonly AutopilotHoldReason[];
  band: PersonaBand | null;
  overall: number | null;
  draft_kind: AutopilotDraftKind;
  at: string;
}

/** `created`: no decision existed. `changed`: a HELD decision got other reasons, or was released. `same`: nothing to write (a RELEASED decision is final). */
export type DecisionWrite = "created" | "changed" | "same";

/** One held draft as the list shows it. */
export interface HeldRow {
  draft_id: string;
  company_id: string;
  company_name: string;
  draft_kind: AutopilotDraftKind;
  first_held_at: string;
  reasons: AutopilotHoldReason[];
  band: PersonaBand | null;
  overall: number | null;
}

/** The companies the Autopilot can write a first message for, and how many wait for a contact. */
export interface AutopilotWork {
  /** Researched companies with at least one saved contact and no first message yet, oldest first (never Germany, never one without a country). */
  ready: string[];
  /** Researched companies with no available contact and no first message sent. */
  waiting_for_contact: number;
  /**
   * CR-018 F2: the ids of those waiting companies, oldest first, ALL of them (the lookups that find them read every company anyway; the people step filters this list by the searches already made).
   * Ids only. Never Germany, never a company with no country.
   */
  waiting: string[];
}

export interface AutopilotStore {
  /** No row: null (the service says "defaults, switched off"). */
  getAutopilotSettings(orgId: string): Promise<AutopilotSettingsRow | null>;
  /** Saves what an Admin may change (creates the row when there is none). The pause and the tick bookkeeping are left alone. */
  saveAutopilotSettings(orgId: string, values: AutopilotSettingsValues, by: string, at: string): Promise<AutopilotSettingsRow>;
  /** Pause (`reason` set) or resume (`reason` null). Creates the row when there is none. */
  setAutopilotPause(orgId: string, pause: { reason: AutopilotPauseReason } | null, by: string | null, at: string): Promise<AutopilotSettingsRow>;
  /**
   * The organizations whose Autopilot is on and not paused: the tick's work list, the one whose last tick is OLDEST first (never ticked first), so no organization is starved by the limit.
   * `onlyOrgId` asks about that one organization directly (the list then has at most one entry). Ids and names only.
   */
  listActiveAutopilotOrgs(limit: number, onlyOrgId?: string): Promise<{ id: string; name: string }[]>;
  /** Compare-and-set: takes the tick lease for this organization only while it is switched on, not paused, and no other lease runs at `at`. `owner` is the tick's own token. False when another tick holds it. */
  claimAutopilotTick(orgId: string, at: string, leaseUntil: string, owner: string): Promise<boolean>;
  /** Moves the lease end of the tick that still holds it (`owner`), only while Autopilot is on and not paused. False when the lease is not that tick's any more, or Autopilot was switched off or paused. */
  renewAutopilotTick(orgId: string, owner: string, leaseUntil: string): Promise<boolean>;
  /** Records the end of a tick: `last_tick_at` and no lease, but ONLY while the lease is still this `owner`'s (a tick whose lease ran out and was taken over does not release the new one's). */
  releaseAutopilotTick(orgId: string, at: string, owner: string): Promise<void>;
  /** Atomic: adds one to the day's number and says yes only when the new number is within `limit`. A limit of 0 or less never passes and writes nothing. */
  takeAutopilot(orgId: string, day: string, metric: keyof AutopilotDayNumbers, limit: number): Promise<boolean>;
  /** One day's numbers (zero for a metric with no row). */
  readAutopilotDay(orgId: string, day: string): Promise<AutopilotDayNumbers>;
  /** Writes the decision of a draft (see `DecisionWrite`). A RELEASED decision is never changed. */
  saveAutopilotDecision(orgId: string, d: NewAutopilotDecision): Promise<DecisionWrite>;
  getAutopilotDecisions(orgId: string, draftIds: readonly string[]): Promise<AutopilotDecisionRow[]>;
  /** Held decisions whose draft still waits for a person (DRAFT_READY), oldest first, from `offset`; `total` counts all of them. */
  listHeldDecisions(orgId: string, a: { limit: number; offset: number }): Promise<{ rows: HeldRow[]; total: number }>;
  /** The companies the Autopilot works on (see `AutopilotWork`), at most `limit` ready ones. */
  listAutopilotWork(orgId: string, limit: number): Promise<AutopilotWork>;
}

/** The ceiling of a counter that has no limit: `autopilot_take` still counts it. */
export const AUTOPILOT_NO_LIMIT = 1_000_000;

export const emptyDayNumbers = (): AutopilotDayNumbers => ({
  discovery_runs: 0,
  companies_started: 0,
  drafts_written: 0,
  released: 0,
  held: 0,
  queued: 0,
  follow_ups_requested: 0,
  // CR-018 F2 to F4
  searches_queued: 0,
  contacts_found: 0,
  replies_read: 0,
  answers_written: 0,
  handed_over: 0,
  meetings_booked: 0,
});
const METRICS = Object.keys(emptyDayNumbers()) as (keyof AutopilotDayNumbers)[];

const SETTINGS_COLUMNS =
  "org_id, enabled, min_band, discovery_runs_per_day, companies_per_day, follow_up_after_days, find_contacts, read_replies, answer_replies, booking_link, paused, pause_reason, paused_at, updated_by, updated_at, last_tick_at, tick_lease_until, tick_lease_owner";
const DECISION_COLUMNS = "draft_id, org_id, decision, reasons, band, overall, draft_kind, decided_at, first_held_at";

const text = (v: unknown): string | null => (typeof v === "string" ? v : null);
const int = (v: unknown, fallback: number): number => (typeof v === "number" && Number.isInteger(v) ? v : fallback);
const bandOf = (v: unknown): PersonaBand | null => (v === "HIGH" || v === "MEDIUM" || v === "LOW" ? v : null);
const reasonsOf = (v: unknown): AutopilotHoldReason[] => (Array.isArray(v) ? v.filter((x): x is AutopilotHoldReason => (AUTOPILOT_HOLD_REASONS as readonly unknown[]).includes(x)) : []);
const sameReasons = (a: readonly string[], b: readonly string[]): boolean => a.length === b.length && [...a].sort().join("|") === [...b].sort().join("|");

/** A database row as settings. A value that is not in its list falls back to the safe default (HIGH, not paused), never invented. */
export function autopilotSettingsRowOf(r: Record<string, unknown>): AutopilotSettingsRow {
  const reason = (AUTOPILOT_PAUSE_REASONS as readonly unknown[]).includes(r.pause_reason) ? (r.pause_reason as AutopilotPauseReason) : null;
  return {
    org_id: r.org_id as string,
    enabled: r.enabled === true,
    min_band: (AUTOPILOT_MIN_BANDS as readonly unknown[]).includes(r.min_band) ? (r.min_band as AutopilotMinBand) : "HIGH",
    discovery_runs_per_day: int(r.discovery_runs_per_day, 1),
    companies_per_day: int(r.companies_per_day, 3),
    follow_up_after_days: int(r.follow_up_after_days, 5),
    find_contacts: r.find_contacts === true,
    read_replies: r.read_replies === true,
    answer_replies: r.answer_replies === true,
    booking_link: text(r.booking_link),
    paused: r.paused === true,
    pause_reason: reason,
    paused_at: text(r.paused_at),
    updated_by: text(r.updated_by),
    updated_at: (text(r.updated_at) ?? new Date(0).toISOString()),
    last_tick_at: text(r.last_tick_at),
    tick_lease_until: text(r.tick_lease_until),
    tick_lease_owner: text(r.tick_lease_owner),
  };
}

export function autopilotDecisionRowOf(r: Record<string, unknown>): AutopilotDecisionRow {
  return {
    draft_id: r.draft_id as string,
    org_id: r.org_id as string,
    decision: r.decision === "RELEASED" ? "RELEASED" : "HELD",
    reasons: reasonsOf(r.reasons),
    band: bandOf(r.band),
    overall: typeof r.overall === "number" ? r.overall : null,
    draft_kind: r.draft_kind === "REPLY" ? "REPLY" : r.draft_kind === "FOLLOW_UP" ? "FOLLOW_UP" : "FIRST",
    decided_at: r.decided_at as string,
    first_held_at: text(r.first_held_at),
  };
}

// ---------------------------------------------------------------------------------------------------------------------
// The Supabase half
// ---------------------------------------------------------------------------------------------------------------------

type DbResult<T> = PromiseLike<{ data: T[] | null; error: { code?: string } | null }>;
type Row = Record<string, unknown>;

interface SupabaseDeps {
  db: () => SupabaseClient;
  fail: (where: string, error: { code?: string } | null) => never;
  fetchAll: <T>(where: string, build: (from: number, to: number) => DbResult<T>) => Promise<T[]>;
}

const UNIQUE_VIOLATION = "23505";
/** A researched company whose first message or contact is looked up in pieces of this many ids. */
const IN_CHUNK = 100;

export function createAutopilotMethods({ db, fail, fetchAll }: SupabaseDeps): AutopilotStore {
  const settingsOf = async (orgId: string): Promise<AutopilotSettingsRow | null> => {
    const { data, error } = await db().from("autopilot_settings").select(SETTINGS_COLUMNS).eq("org_id", orgId).maybeSingle();
    if (error) fail("getAutopilotSettings", error);
    return data ? autopilotSettingsRowOf(data as Row) : null;
  };

  return {
    getAutopilotSettings: settingsOf,

    async saveAutopilotSettings(orgId, v, by, at) {
      const { data, error } = await db()
        .from("autopilot_settings")
        .upsert(
          {
            org_id: orgId,
            enabled: v.enabled,
            min_band: v.min_band,
            discovery_runs_per_day: v.discovery_runs_per_day,
            companies_per_day: v.companies_per_day,
            follow_up_after_days: v.follow_up_after_days,
            // a value left out is not written: the saved one (or the column default of a new row) stays
            ...(v.find_contacts === undefined ? {} : { find_contacts: v.find_contacts }),
            ...(v.read_replies === undefined ? {} : { read_replies: v.read_replies }),
            ...(v.answer_replies === undefined ? {} : { answer_replies: v.answer_replies }),
            ...(v.booking_link === undefined ? {} : { booking_link: v.booking_link }),
            updated_by: by,
            updated_at: at,
          },
          { onConflict: "org_id" },
        )
        .select(SETTINGS_COLUMNS)
        .single();
      if (error) fail("saveAutopilotSettings", error);
      return autopilotSettingsRowOf(data as Row);
    },

    async setAutopilotPause(orgId, pause, by, at) {
      const { data, error } = await db()
        .from("autopilot_settings")
        .upsert({ org_id: orgId, paused: pause !== null, pause_reason: pause?.reason ?? null, paused_at: pause ? at : null, updated_by: by, updated_at: at }, { onConflict: "org_id" })
        .select(SETTINGS_COLUMNS)
        .single();
      if (error) fail("setAutopilotPause", error);
      return autopilotSettingsRowOf(data as Row);
    },

    async listActiveAutopilotOrgs(limit, onlyOrgId) {
      let q = db().from("autopilot_settings").select("org_id").eq("enabled", true).eq("paused", false);
      if (onlyOrgId !== undefined) q = q.eq("org_id", onlyOrgId);
      const { data, error } = await q.order("last_tick_at", { ascending: true, nullsFirst: true }).order("org_id", { ascending: true }).limit(limit);
      if (error) fail("listActiveAutopilotOrgs", error);
      const ids = (data ?? []).map((r) => (r as Row).org_id as string);
      if (ids.length === 0) return [];
      const names = await db().from("organizations").select("id, name").in("id", ids);
      if (names.error) fail("listActiveAutopilotOrgs.names", names.error);
      const byId = new Map((names.data ?? []).map((o) => [(o as Row).id as string, (text((o as Row).name) ?? "")]));
      return ids.map((id) => ({ id, name: byId.get(id) ?? "" }));
    },

    async claimAutopilotTick(orgId, at, leaseUntil, owner) {
      const { data, error } = await db()
        .from("autopilot_settings")
        .update({ tick_lease_until: leaseUntil, tick_lease_owner: owner })
        .eq("org_id", orgId)
        .eq("enabled", true)
        .eq("paused", false)
        .or(`tick_lease_until.is.null,tick_lease_until.lte.${at}`)
        .select("org_id");
      if (error) fail("claimAutopilotTick", error);
      return (data ?? []).length > 0;
    },

    async renewAutopilotTick(orgId, owner, leaseUntil) {
      const { data, error } = await db().from("autopilot_settings").update({ tick_lease_until: leaseUntil }).eq("org_id", orgId).eq("tick_lease_owner", owner).eq("enabled", true).eq("paused", false).select("org_id");
      if (error) fail("renewAutopilotTick", error);
      return (data ?? []).length > 0;
    },

    async releaseAutopilotTick(orgId, at, owner) {
      const { error } = await db().from("autopilot_settings").update({ last_tick_at: at, tick_lease_until: null, tick_lease_owner: null }).eq("org_id", orgId).eq("tick_lease_owner", owner);
      if (error) fail("releaseAutopilotTick", error);
    },

    async takeAutopilot(orgId, day, metric, limit) {
      if (limit <= 0) return false;
      const { data, error } = await db().rpc("autopilot_take", { p_org: orgId, p_day: day, p_metric: metric, p_limit: limit });
      if (error) fail("takeAutopilot", error);
      return data === true;
    },

    async readAutopilotDay(orgId, day) {
      const { data, error } = await db().from("autopilot_counters").select("metric, count").eq("org_id", orgId).eq("day", day);
      if (error) fail("readAutopilotDay", error);
      const out = emptyDayNumbers();
      for (const r of (data ?? []) as Row[]) {
        const metric = r.metric as keyof AutopilotDayNumbers;
        if (METRICS.includes(metric)) out[metric] = int(r.count, 0);
      }
      return out;
    },

    async saveAutopilotDecision(orgId, d) {
      const { data: existing, error: readError } = await db().from("autopilot_decisions").select(DECISION_COLUMNS).eq("org_id", orgId).eq("draft_id", d.draft_id).maybeSingle();
      if (readError) fail("saveAutopilotDecision.read", readError);
      const held = d.decision === "HELD";
      const fields = { decision: d.decision, reasons: held ? [...d.reasons] : [], band: d.band, overall: d.overall, draft_kind: d.draft_kind, decided_at: d.at };
      if (!existing) {
        const { error } = await db().from("autopilot_decisions").insert({ draft_id: d.draft_id, org_id: orgId, ...fields, first_held_at: held ? d.at : null });
        if (error) {
          if (error.code === UNIQUE_VIOLATION) return "same"; // another tick wrote it a moment ago
          fail("saveAutopilotDecision.insert", error);
        }
        return "created";
      }
      const before = autopilotDecisionRowOf(existing as Row);
      if (before.decision === "RELEASED") return "same"; // final
      if (held && sameReasons(before.reasons, d.reasons)) return "same";
      const { error } = await db()
        .from("autopilot_decisions")
        .update({ ...fields, first_held_at: held ? before.first_held_at ?? d.at : null })
        .eq("org_id", orgId)
        .eq("draft_id", d.draft_id)
        .eq("decision", "HELD"); // compare-and-set: a decision that was released meanwhile stays released
      if (error) fail("saveAutopilotDecision.update", error);
      return "changed";
    },

    async getAutopilotDecisions(orgId, draftIds) {
      const out: AutopilotDecisionRow[] = [];
      for (let i = 0; i < draftIds.length; i += IN_CHUNK) {
        const { data, error } = await db().from("autopilot_decisions").select(DECISION_COLUMNS).eq("org_id", orgId).in("draft_id", draftIds.slice(i, i + IN_CHUNK));
        if (error) fail("getAutopilotDecisions", error);
        out.push(...((data ?? []) as Row[]).map(autopilotDecisionRowOf));
      }
      return out;
    },

    async listHeldDecisions(orgId, a) {
      const { data, error, count } = await db()
        .from("autopilot_decisions")
        .select("draft_id, draft_kind, first_held_at, reasons, band, overall, drafts!inner(company_id, state)", { count: "exact" })
        .eq("org_id", orgId)
        .eq("decision", "HELD")
        .eq("drafts.state", "DRAFT_READY")
        .order("first_held_at", { ascending: true })
        .order("draft_id", { ascending: true })
        .range(a.offset, a.offset + a.limit - 1);
      if (error) fail("listHeldDecisions", error);
      const rows = (data ?? []) as unknown as (Row & { drafts: Row | Row[] })[];
      const companyOf = (r: Row & { drafts: Row | Row[] }): string => String((Array.isArray(r.drafts) ? r.drafts[0] : r.drafts)?.company_id ?? "");
      const ids = [...new Set(rows.map(companyOf).filter((id) => id !== ""))];
      const names = new Map<string, string>();
      if (ids.length > 0) {
        const res = await db().from("companies").select("id, name").eq("org_id", orgId).in("id", ids);
        if (res.error) fail("listHeldDecisions.companies", res.error);
        for (const c of (res.data ?? []) as Row[]) names.set(c.id as string, text(c.name) ?? "");
      }
      return {
        rows: rows.map((r) => ({
          draft_id: r.draft_id as string,
          company_id: companyOf(r),
          company_name: names.get(companyOf(r)) ?? "",
          draft_kind: r.draft_kind === "REPLY" ? "REPLY" : r.draft_kind === "FOLLOW_UP" ? "FOLLOW_UP" : "FIRST",
          first_held_at: (text(r.first_held_at) ?? new Date(0).toISOString()),
          reasons: reasonsOf(r.reasons),
          band: bandOf(r.band),
          overall: typeof r.overall === "number" ? r.overall : null,
        })),
        total: count ?? rows.length,
      };
    },

    async listAutopilotWork(orgId, limit) {
      // researched companies, oldest first; Germany is left out here (the system never writes for it) and so is a company with no country
      const companies = await fetchAll<Row>("listAutopilotWork.companies", (from, to) =>
        db().from("companies").select("id, country").eq("org_id", orgId).eq("status", "RESEARCHED").order("created_at", { ascending: true }).order("id", { ascending: true }).range(from, to) as unknown as DbResult<Row>,
      );
      const open = companies.filter((c) => {
        const country = (text(c.country) ?? "").trim().toUpperCase();
        return country !== "" && country !== "DE";
      }).map((c) => c.id as string);
      const hasContact = new Set<string>();
      const hasDraft = new Set<string>();
      const reusableDraft = new Set<string>();
      const exported = new Set<string>();
      for (let i = 0; i < open.length; i += IN_CHUNK) {
        const chunk = open.slice(i, i + IN_CHUNK);
        // every lookup is read in pages (fetchAll): one answer of the database holds at most 1,000 rows, and a cut-off list would wrongly show a company as having no contact or no draft
        const contacts = await fetchAll<Row>("listAutopilotWork.contacts", (from, to) =>
          db().from("outreach_contacts").select("company_id").eq("org_id", orgId).in("company_id", chunk)
            .eq("do_not_contact", false).is("thread_closed_at", null).neq("connection_state", "NOT_ACCEPTED")
            .order("id", { ascending: true }).range(from, to) as unknown as DbResult<Row>,
        );
        for (const r of contacts) hasContact.add(r.company_id as string);
        const drafts = await fetchAll<Row>("listAutopilotWork.drafts", (from, to) =>
          db().from("drafts").select("company_id,state,requested_by").eq("org_id", orgId).eq("sequence", 1).in("company_id", chunk).order("id", { ascending: true }).range(from, to) as unknown as DbResult<Row>,
        );
        for (const r of drafts) {
          const companyId = r.company_id as string;
          hasDraft.add(companyId);
          if (r.requested_by === null && (r.state === "DRAFT_READY" || r.state === "APPROVED")) reusableDraft.add(companyId);
          if (r.state === "EXPORTED") exported.add(companyId);
        }
      }
      const undrafted = open.filter((id) => !hasDraft.has(id));
      const waiting = open.filter((id) => !hasContact.has(id) && !exported.has(id) && (!hasDraft.has(id) || reusableDraft.has(id)));
      return { ready: undrafted.filter((id) => hasContact.has(id)).slice(0, limit), waiting_for_contact: waiting.length, waiting };
    },
  };
}

// ---------------------------------------------------------------------------------------------------------------------
// The in-memory half (tests only)
// ---------------------------------------------------------------------------------------------------------------------

/** The tables of the in-memory half (the FakeStore keeps them as public fields, so a test can read and set them). */
export interface FakeAutopilotTables {
  autopilotSettings: AutopilotSettingsRow[];
  autopilotDecisions: AutopilotDecisionRow[];
  /** key: `orgId|day|metric` */
  autopilotCounters: Map<string, number>;
}

const counterKey = (orgId: string, day: string, metric: string): string => `${orgId}|${day}|${metric}`;

export function createFakeAutopilotMethods(store: FakeStore): AutopilotStore {
  const find = (orgId: string): AutopilotSettingsRow | undefined => store.autopilotSettings.find((s) => s.org_id === orgId);
  const blank = (orgId: string, at: string): AutopilotSettingsRow => ({
    org_id: orgId, enabled: false, min_band: "HIGH", discovery_runs_per_day: 1, companies_per_day: 3, follow_up_after_days: 5,
    find_contacts: false, read_replies: false, answer_replies: false, booking_link: null,
    paused: false, pause_reason: null, paused_at: null, updated_by: null, updated_at: at, last_tick_at: null, tick_lease_until: null, tick_lease_owner: null,
  });
  const ensure = (orgId: string, at: string): AutopilotSettingsRow => {
    let row = find(orgId);
    if (!row) {
      row = blank(orgId, at);
      store.autopilotSettings.push(row);
    }
    return row;
  };
  const copy = (r: AutopilotSettingsRow): AutopilotSettingsRow => ({ ...r });

  return {
    async getAutopilotSettings(orgId) {
      const r = find(orgId);
      return r ? copy(r) : null;
    },
    async saveAutopilotSettings(orgId, v, by, at) {
      const row = ensure(orgId, at);
      // like the upsert: a value left out keeps the saved one
      const given = Object.fromEntries(Object.entries(v).filter(([, x]) => x !== undefined));
      Object.assign(row, { ...given, updated_by: by, updated_at: at });
      return copy(row);
    },
    async setAutopilotPause(orgId, pause, by, at) {
      const row = ensure(orgId, at);
      Object.assign(row, { paused: pause !== null, pause_reason: pause?.reason ?? null, paused_at: pause ? at : null, updated_by: by, updated_at: at });
      return copy(row);
    },
    async listActiveAutopilotOrgs(limit, onlyOrgId) {
      const never = (s: AutopilotSettingsRow): number => (s.last_tick_at === null ? Number.NEGATIVE_INFINITY : Date.parse(s.last_tick_at));
      return store.autopilotSettings
        .filter((s) => s.enabled && !s.paused && (onlyOrgId === undefined || s.org_id === onlyOrgId))
        .sort((a, b) => (never(a) === never(b) ? a.org_id.localeCompare(b.org_id) : never(a) < never(b) ? -1 : 1))
        .slice(0, limit)
        .map((s) => ({ id: s.org_id, name: store.orgs.get(s.org_id) ?? "" }));
    },
    async claimAutopilotTick(orgId, at, leaseUntil, owner) {
      const row = find(orgId);
      if (!row || !row.enabled || row.paused) return false;
      if (row.tick_lease_until !== null && Date.parse(row.tick_lease_until) > Date.parse(at)) return false;
      Object.assign(row, { tick_lease_until: leaseUntil, tick_lease_owner: owner });
      return true;
    },
    async renewAutopilotTick(orgId, owner, leaseUntil) {
      const row = find(orgId);
      if (!row || !row.enabled || row.paused || row.tick_lease_owner !== owner) return false;
      row.tick_lease_until = leaseUntil;
      return true;
    },
    async releaseAutopilotTick(orgId, at, owner) {
      const row = find(orgId);
      if (row && row.tick_lease_owner === owner) Object.assign(row, { last_tick_at: at, tick_lease_until: null, tick_lease_owner: null });
    },
    async takeAutopilot(orgId, day, metric, limit) {
      if (limit <= 0) return false;
      const key = counterKey(orgId, day, metric);
      const now = store.autopilotCounters.get(key) ?? 0;
      if (now >= limit) return false;
      store.autopilotCounters.set(key, now + 1);
      return true;
    },
    async readAutopilotDay(orgId, day) {
      const out = emptyDayNumbers();
      for (const m of METRICS) out[m] = store.autopilotCounters.get(counterKey(orgId, day, m)) ?? 0;
      return out;
    },
    async saveAutopilotDecision(orgId, d) {
      const held = d.decision === "HELD";
      const existing = store.autopilotDecisions.find((x) => x.org_id === orgId && x.draft_id === d.draft_id);
      const fields = { decision: d.decision, reasons: held ? [...d.reasons] : [], band: d.band, overall: d.overall, draft_kind: d.draft_kind, decided_at: d.at };
      if (!existing) {
        store.autopilotDecisions.push({ draft_id: d.draft_id, org_id: orgId, ...fields, first_held_at: held ? d.at : null });
        return "created";
      }
      if (existing.decision === "RELEASED") return "same";
      if (held && sameReasons(existing.reasons, d.reasons)) return "same";
      Object.assign(existing, { ...fields, first_held_at: held ? existing.first_held_at ?? d.at : null });
      return "changed";
    },
    async getAutopilotDecisions(orgId, draftIds) {
      return store.autopilotDecisions.filter((x) => x.org_id === orgId && draftIds.includes(x.draft_id)).map((x) => ({ ...x, reasons: [...x.reasons] }));
    },
    async listHeldDecisions(orgId, a) {
      const all = store.autopilotDecisions
        .filter((x) => x.org_id === orgId && x.decision === "HELD")
        .map((x) => ({ x, draft: store.drafts.find((d) => d.org_id === orgId && d.id === x.draft_id) }))
        .filter((e) => e.draft?.state === "DRAFT_READY")
        .sort((p, q) => (p.x.first_held_at ?? "").localeCompare(q.x.first_held_at ?? "") || p.x.draft_id.localeCompare(q.x.draft_id));
      const rows = all.slice(a.offset, a.offset + a.limit).map(({ x, draft }) => ({
        draft_id: x.draft_id,
        company_id: draft!.company_id,
        company_name: store.companies.find((c) => c.org_id === orgId && c.id === draft!.company_id)?.name ?? "",
        draft_kind: x.draft_kind,
        first_held_at: x.first_held_at ?? x.decided_at,
        reasons: [...x.reasons],
        band: x.band,
        overall: x.overall,
      }));
      return { rows, total: all.length };
    },
    async listAutopilotWork(orgId, limit) {
      const open = store.companies
        .filter((c) => c.org_id === orgId && c.status === "RESEARCHED" && c.country.trim() !== "" && c.country.trim().toUpperCase() !== "DE")
        .sort((a, b) => a.created_at.localeCompare(b.created_at) || a.id.localeCompare(b.id));
      const undrafted = open.filter((c) => !store.drafts.some((d) => d.org_id === orgId && d.company_id === c.id && d.sequence === 1));
      const hasContact = (id: string): boolean => store.linkedinContacts.some((k) => k.org_id === orgId && k.company_id === id && !k.do_not_contact && k.thread_closed_at === null && k.connection_state !== "NOT_ACCEPTED");
      const waiting = open.filter((c) => {
        if (hasContact(c.id)) return false;
        const drafts = store.drafts.filter((d) => d.org_id === orgId && d.company_id === c.id && d.sequence === 1);
        return drafts.length === 0 || (!drafts.some((d) => d.state === "EXPORTED") &&
          drafts.some((d) => d.requested_by === null && (d.state === "DRAFT_READY" || d.state === "APPROVED")));
      }).map((c) => c.id);
      return { ready: undrafted.filter((c) => hasContact(c.id)).map((c) => c.id).slice(0, limit), waiting_for_contact: waiting.length, waiting };
    },
  };
}
