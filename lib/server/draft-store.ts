/**
 * Milestone 5 drafts: the store methods (the port, the Supabase implementation and the in-memory test implementation).
 * Registered with one line each in store.ts (the port), supabase-store.ts and fake-store.ts, like insights-store.ts.
 *
 * Users only READ `drafts`; EVERY method uses the service role and filters by the verified organization id (ERR-CO-025, rls-matrix.md).
 * Every state change is a compare-and-set on the current state (`transitionDraft`), so two clicks never approve or export twice. Multi-row writes
 * that must be all-or-nothing are single SQL functions (`edit_draft_version`, `export_drafts`; migration `20261210010000_be_m5_drafts_columns.sql`).
 * No method reads or writes anything about a person except the user ids the table already stores (they never leave the server).
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { DraftValidation, DRAFT_TRANSITIONS, type ApprovedVia, type DraftSegment, type DraftSequence, type DraftState } from "@/lib/contracts";
import type { DraftCompanyInfo, DraftResearchSignal, DraftRow, NewDraft, StoredDraftEvidence } from "@/lib/domain/draft-facts";
import type { FakeStore } from "./fake-store";

export type InsertDraftResult = { ok: true; row: DraftRow } | { ok: false; reason: "version_taken" };
export type EditedVersionResult = { ok: true; row: DraftRow } | { ok: false; reason: "state_changed" };

/** The columns a state change may set at the same time. */
export interface DraftPatch {
  approved_by?: string | null;
  approved_at?: string | null;
  /** CR-018: who approved, as a kind (never an id). Only the Autopilot writes "autopilot" (draft-autopilot.ts); a person's approval leaves it null. Set only together with the move into APPROVED. */
  approved_via?: ApprovedVia | null;
  consent_confirmed_by?: string | null;
  consent_confirmed_at?: string | null;
  rejection_reason?: string | null;
  rejected_by?: string | null;
  rejected_at?: string | null;
  revoked_at?: string | null;
  exported_at?: string | null;
}

export interface ScoreSummary {
  met: number;
  not_met: number;
  unknown: number;
}

/** What an edit saves: the new version (the service sets the text, the check result and the evidence; the store sets company, version and time). */
export interface EditedVersion {
  id: string;
  subject: string;
  segments: DraftSegment[];
  validator_result: DraftValidation;
  evidence: StoredDraftEvidence[];
  requested_by: string;
}

/**
 * The narrow columns of a draft that the Outreach list needs (CR-015 phase D): which sequence it is, which first message it follows, its version and state. No text, no evidence, no
 * person. Read for many companies at once so the list never reads a message text.
 */
/** How `listDraftsInState` narrows its selection (see the port). */
export interface DraftListOnly {
  /** Only drafts nobody asked for (`requested_by` is null). */
  systemOnly?: boolean;
  approvedVia?: "autopilot" | "person";
  offset?: number;
}

export interface DraftHead {
  id: string;
  company_id: string;
  version: number;
  sequence: DraftSequence;
  parent_draft_id: string | null;
  state: DraftState;
}

export interface DraftStore {
  /** A new draft version. `version_taken`: the unique index (company, sequence, version) refused it, because another request wrote that version first. */
  insertDraft(orgId: string, d: NewDraft): Promise<InsertDraftResult>;
  getDraft(orgId: string, id: string): Promise<DraftRow | null>;
  /**
   * Every version of the company's draft of ONE sequence (1 first message, 2 follow-up), newest first. The sequence is required on purpose: "the newest version" is per company AND
   * sequence everywhere (CR-015 phase D, D2), so a caller that forgets it does not compile.
   */
  listCompanyDrafts(orgId: string, companyId: string, sequence: DraftSequence): Promise<DraftRow[]>;
  /** Both chains of the company's drafts for the company page: sequence 1 first, then sequence 2, the newest version first inside each. */
  listCompanyDraftChains(orgId: string, companyId: string): Promise<DraftRow[]>;
  /** Every draft (any sequence, version and state) of these companies as `DraftHead`s: id, company, version, sequence, parent and state only. */
  listDraftHeads(orgId: string, companyIds: readonly string[]): Promise<DraftHead[]>;
  /**
   * The drafts in one state, oldest first, at most `limit`. `only` narrows the SELECTION itself (in SQL, before the limit): `systemOnly` keeps the drafts nobody asked for (`requested_by` is null:
   * what the Autopilot wrote), `approvedVia` the drafts approved that way, `offset` skips that many (paging).
   */
  listDraftsInState(orgId: string, state: DraftState, limit: number, only?: DraftListOnly): Promise<DraftRow[]>;
  /** Drafts of these companies in these states (suppression voids them). */
  listDraftsOfCompanies(orgId: string, companyIds: readonly string[], states: readonly DraftState[]): Promise<DraftRow[]>;
  /** Compare-and-set: moves the draft to `to` (and sets the patch) only when it is still in one of the `from` states. Null when it is not (it changed meanwhile). */
  transitionDraft(orgId: string, id: string, from: readonly DraftState[], to: DraftState, patch?: DraftPatch): Promise<DraftRow | null>;
  /** Atomic edit: the draft (still DRAFT_READY and the newest version of its company and sequence) becomes EDITED and version n+1 (same sequence and parent) is saved as DRAFT_READY. `state_changed` saves nothing. */
  createEditedVersion(orgId: string, fromId: string, next: EditedVersion): Promise<EditedVersionResult>;
  /** Atomic export: every APPROVED draft in the list becomes EXPORTED, EXPORTED ones stay. Null (nothing changed) when an id is missing or in another state. */
  exportDrafts(orgId: string, ids: readonly string[], at: string): Promise<DraftRow[] | null>;
  getDraftCompanies(orgId: string, companyIds: readonly string[]): Promise<DraftCompanyInfo[]>;
  /** Per company: when its latest finished research run ended and whether that run saw instruction-like text. */
  getDraftResearchSignals(orgId: string, companyIds: readonly string[]): Promise<Map<string, DraftResearchSignal>>;
  /** Per company with a stored score: met, not met, unknown. */
  getDraftScoreSummaries(orgId: string, companyIds: readonly string[]): Promise<Map<string, ScoreSummary>>;
}

/** Runs that replaced the company's findings: only these make an older draft out of date (RESEARCH_UPDATED). */
const REPLACING_RUN_STATUSES = ["RESEARCHED", "NO_EVIDENCE", "NEEDS_RESOLUTION"] as const;

const DRAFT_COLUMNS =
  "id, company_id, version, sequence, parent_draft_id, reply_to_id, subject, segments, validator_result, evidence, state, requested_by, approved_by, approved_at, approved_via, consent_confirmed_by, consent_confirmed_at, rejection_reason, rejected_by, rejected_at, revoked_at, exported_at, created_at";

const text = (v: unknown): string | null => (typeof v === "string" ? v : null);

/** A database row as a DraftRow. A check result that cannot be read is dropped, never invented. */
export function draftRowOf(r: Record<string, unknown>): DraftRow {
  const validation = DraftValidation.safeParse(r.validator_result);
  return {
    id: r.id as string,
    company_id: r.company_id as string,
    version: r.version as number,
    sequence: r.sequence === 3 ? 3 : r.sequence === 2 ? 2 : 1, // a row written before phase D has no sequence: it is a first message; 3 is an answer to a reply (CR-018 F4)
    parent_draft_id: text(r.parent_draft_id),
    reply_to_id: text(r.reply_to_id),
    subject: text(r.subject),
    segments: Array.isArray(r.segments) ? (r.segments as DraftSegment[]) : [],
    validator_result: validation.success ? validation.data : null,
    evidence: Array.isArray(r.evidence) ? (r.evidence as StoredDraftEvidence[]) : [],
    state: r.state as DraftState,
    requested_by: text(r.requested_by),
    approved_by: text(r.approved_by),
    approved_at: text(r.approved_at),
    approved_via: r.approved_via === "autopilot" || r.approved_via === "person" ? r.approved_via : null,
    consent_confirmed_by: text(r.consent_confirmed_by),
    consent_confirmed_at: text(r.consent_confirmed_at),
    rejection_reason: text(r.rejection_reason),
    rejected_by: text(r.rejected_by),
    rejected_at: text(r.rejected_at),
    revoked_at: text(r.revoked_at),
    exported_at: text(r.exported_at),
    created_at: r.created_at as string,
  };
}

const UNIQUE_VIOLATION = "23505";

interface SupabaseDeps {
  db: () => SupabaseClient;
  fail: (where: string, error: { code?: string } | null) => never;
}

/** The Supabase half. Service role, every query filtered by the verified organization id. */
export function createDraftMethods({ db, fail }: SupabaseDeps): DraftStore {
  return {
    async insertDraft(orgId, d) {
      const { data, error } = await db()
        .from("drafts")
        .insert({
          id: d.id,
          org_id: orgId,
          company_id: d.company_id,
          version: d.version,
          sequence: d.sequence,
          parent_draft_id: d.parent_draft_id,
          reply_to_id: d.reply_to_id ?? null,
          subject: d.subject,
          segments: d.segments,
          validator_result: d.validator_result,
          evidence: d.evidence,
          state: d.state,
          requested_by: d.requested_by,
        })
        .select(DRAFT_COLUMNS)
        .single();
      if (error) {
        if (error.code === UNIQUE_VIOLATION) return { ok: false, reason: "version_taken" };
        fail("insertDraft", error);
      }
      return { ok: true, row: draftRowOf(data as Record<string, unknown>) };
    },

    async getDraft(orgId, id) {
      const { data, error } = await db().from("drafts").select(DRAFT_COLUMNS).eq("org_id", orgId).eq("id", id).maybeSingle();
      if (error) fail("getDraft", error);
      return data ? draftRowOf(data) : null;
    },

    async listCompanyDrafts(orgId, companyId, sequence) {
      const { data, error } = await db().from("drafts").select(DRAFT_COLUMNS).eq("org_id", orgId).eq("company_id", companyId).eq("sequence", sequence).order("version", { ascending: false }).limit(200);
      if (error) fail("listCompanyDrafts", error);
      return (data ?? []).map(draftRowOf);
    },

    async listCompanyDraftChains(orgId, companyId) {
      const { data, error } = await db().from("drafts").select(DRAFT_COLUMNS).eq("org_id", orgId).eq("company_id", companyId).order("sequence", { ascending: true }).order("version", { ascending: false }).limit(400);
      if (error) fail("listCompanyDraftChains", error);
      return (data ?? []).map(draftRowOf);
    },

    async listDraftHeads(orgId, companyIds) {
      const out: DraftHead[] = [];
      for (let i = 0; i < companyIds.length; i += 100) {
        const { data, error } = await db()
          .from("drafts")
          .select("id, company_id, version, sequence, parent_draft_id, state")
          .eq("org_id", orgId)
          .in("company_id", companyIds.slice(i, i + 100))
          .order("id", { ascending: true })
          .limit(2000);
        if (error) fail("listDraftHeads", error);
        for (const r of data ?? []) {
          const x = r as Record<string, unknown>;
          out.push({ id: x.id as string, company_id: x.company_id as string, version: x.version as number, sequence: x.sequence === 3 ? 3 : x.sequence === 2 ? 2 : 1, parent_draft_id: text(x.parent_draft_id), state: x.state as DraftState });
        }
      }
      return out;
    },

    async listDraftsInState(orgId, state, limit, only) {
      let q = db().from("drafts").select(DRAFT_COLUMNS).eq("org_id", orgId).eq("state", state);
      if (only?.systemOnly) q = q.is("requested_by", null);
      if (only?.approvedVia) q = q.eq("approved_via", only.approvedVia);
      const from = only?.offset ?? 0;
      const { data, error } = await q.order("created_at", { ascending: true }).order("id", { ascending: true }).range(from, from + limit - 1);
      if (error) fail("listDraftsInState", error);
      return (data ?? []).map(draftRowOf);
    },

    async listDraftsOfCompanies(orgId, companyIds, states) {
      if (companyIds.length === 0 || states.length === 0) return [];
      const out: DraftRow[] = [];
      for (let i = 0; i < companyIds.length; i += 100) {
        const { data, error } = await db().from("drafts").select(DRAFT_COLUMNS).eq("org_id", orgId).in("company_id", companyIds.slice(i, i + 100)).in("state", [...states]).limit(1000);
        if (error) fail("listDraftsOfCompanies", error);
        out.push(...(data ?? []).map(draftRowOf));
      }
      return out;
    },

    async transitionDraft(orgId, id, from, to, patch = {}) {
      const { data, error } = await db().from("drafts").update({ state: to, ...patch }).eq("org_id", orgId).eq("id", id).in("state", [...from]).select(DRAFT_COLUMNS).maybeSingle();
      if (error) fail("transitionDraft", error);
      return data ? draftRowOf(data) : null;
    },

    async createEditedVersion(orgId, fromId, next) {
      const { data, error } = await db().rpc("edit_draft_version", {
        p_org_id: orgId,
        p_from_id: fromId,
        p_new_id: next.id,
        p_subject: next.subject,
        p_segments: next.segments,
        p_validator: next.validator_result,
        p_evidence: next.evidence,
        p_requested_by: next.requested_by,
      });
      if (error) fail("createEditedVersion", error);
      const row = Array.isArray(data) ? data[0] : data;
      return row ? { ok: true, row: draftRowOf(row as Record<string, unknown>) } : { ok: false, reason: "state_changed" };
    },

    async exportDrafts(orgId, ids, at) {
      const { data, error } = await db().rpc("export_drafts", { p_org_id: orgId, p_ids: [...ids], p_at: at });
      if (error) fail("exportDrafts", error);
      const rows = ((data ?? []) as Record<string, unknown>[]).map(draftRowOf);
      if (rows.length === 0) return null;
      const byId = new Map(rows.map((r) => [r.id, r]));
      return ids.map((id) => byId.get(id)).filter((r): r is DraftRow => !!r);
    },

    async getDraftCompanies(orgId, companyIds) {
      if (companyIds.length === 0) return [];
      const { data, error } = await db().from("companies").select("id, name, domain_normalized, country, status").eq("org_id", orgId).in("id", [...companyIds]);
      if (error) fail("getDraftCompanies", error);
      return (data ?? []).map((c) => ({ id: c.id as string, name: c.name as string, domain: c.domain_normalized as string, country: c.country as string, status: c.status as DraftCompanyInfo["status"] }));
    },

    async getDraftResearchSignals(orgId, companyIds) {
      const out = new Map<string, DraftResearchSignal>();
      if (companyIds.length === 0) return out;
      const { data, error } = await db()
        .from("research_runs")
        .select("company_id, ended_at, injection_flagged")
        .eq("org_id", orgId)
        .in("company_id", [...companyIds])
        .in("status", [...REPLACING_RUN_STATUSES])
        .not("ended_at", "is", null)
        .order("ended_at", { ascending: false })
        .limit(1000);
      if (error) fail("getDraftResearchSignals", error);
      for (const r of data ?? []) {
        const id = r.company_id as string;
        if (!out.has(id)) out.set(id, { endedAt: r.ended_at as string, injectionFlagged: r.injection_flagged === true }); // newest first: the first row per company is the latest run
      }
      return out;
    },

    async getDraftScoreSummaries(orgId, companyIds) {
      const out = new Map<string, ScoreSummary>();
      if (companyIds.length === 0) return out;
      const { data, error } = await db().from("scores").select("company_id, summary").eq("org_id", orgId).eq("status", "SCORED").in("company_id", [...companyIds]);
      if (error) fail("getDraftScoreSummaries", error);
      for (const r of data ?? []) {
        const s = r.summary as Partial<ScoreSummary> | null;
        if (s && Number.isInteger(s.met) && Number.isInteger(s.not_met) && Number.isInteger(s.unknown)) out.set(r.company_id as string, { met: s.met as number, not_met: s.not_met as number, unknown: s.unknown as number });
      }
      return out;
    },
  };
}

type StoredRow = DraftRow & { org_id: string };

const strip = (r: StoredRow): DraftRow => {
  const { org_id: _o, ...rest } = r;
  void _o;
  return structuredClone(rest);
};

/** The in-memory half, over the tables of the FakeStore (tests only). Every method is synchronous inside, so a compare-and-set is atomic like the SQL one. */
export function createFakeDraftMethods(store: FakeStore): DraftStore {
  return {
    async insertDraft(orgId, d) {
      if (store.drafts.some((r) => r.company_id === d.company_id && r.sequence === d.sequence && r.version === d.version)) return { ok: false, reason: "version_taken" };
      // One answer per reply (CR-018 F4): the database has a unique index on reply_to_id, and its refusal reads as the same unique violation.
      if (d.reply_to_id && store.drafts.some((r) => r.org_id === orgId && r.reply_to_id === d.reply_to_id)) return { ok: false, reason: "version_taken" };
      const row: StoredRow = {
        org_id: orgId,
        id: d.id,
        company_id: d.company_id,
        version: d.version,
        sequence: d.sequence,
        parent_draft_id: d.parent_draft_id,
        reply_to_id: d.reply_to_id ?? null,
        subject: d.subject,
        segments: structuredClone(d.segments),
        validator_result: structuredClone(d.validator_result),
        evidence: structuredClone(d.evidence),
        state: d.state,
        requested_by: d.requested_by,
        approved_by: null,
        approved_at: null,
        approved_via: null,
        consent_confirmed_by: null,
        consent_confirmed_at: null,
        rejection_reason: null,
        rejected_by: null,
        rejected_at: null,
        revoked_at: null,
        exported_at: null,
        created_at: store.draftClock(),
      };
      store.drafts.push(row);
      return { ok: true, row: strip(row) };
    },
    async getDraft(orgId, id) {
      const r = store.drafts.find((x) => x.org_id === orgId && x.id === id);
      return r ? strip(r) : null;
    },
    async listCompanyDrafts(orgId, companyId, sequence) {
      return store.drafts.filter((x) => x.org_id === orgId && x.company_id === companyId && x.sequence === sequence).sort((a, b) => b.version - a.version).map(strip);
    },
    async listCompanyDraftChains(orgId, companyId) {
      return store.drafts.filter((x) => x.org_id === orgId && x.company_id === companyId).sort((a, b) => a.sequence - b.sequence || b.version - a.version).map(strip);
    },
    async listDraftHeads(orgId, companyIds) {
      return store.drafts
        .filter((x) => x.org_id === orgId && companyIds.includes(x.company_id))
        .map((x) => ({ id: x.id, company_id: x.company_id, version: x.version, sequence: x.sequence, parent_draft_id: x.parent_draft_id, state: x.state }));
    },
    async listDraftsInState(orgId, state, limit, only) {
      const from = only?.offset ?? 0;
      return store.drafts
        .filter((x) => x.org_id === orgId && x.state === state && (!only?.systemOnly || x.requested_by === null) && (!only?.approvedVia || x.approved_via === only.approvedVia))
        .sort((a, b) => a.created_at.localeCompare(b.created_at) || a.id.localeCompare(b.id))
        .slice(from, from + limit)
        .map(strip);
    },
    async listDraftsOfCompanies(orgId, companyIds, states) {
      return store.drafts.filter((x) => x.org_id === orgId && companyIds.includes(x.company_id) && states.includes(x.state)).map(strip);
    },
    async transitionDraft(orgId, id, from, to, patch = {}) {
      const r = store.drafts.find((x) => x.org_id === orgId && x.id === id && from.includes(x.state));
      if (!r) return null;
      Object.assign(r, { state: to, ...patch });
      return strip(r);
    },
    async createEditedVersion(orgId, fromId, next) {
      const old = store.drafts.find((x) => x.org_id === orgId && x.id === fromId);
      if (!old || old.state !== "DRAFT_READY") return { ok: false, reason: "state_changed" };
      if (store.drafts.some((x) => x.company_id === old.company_id && x.sequence === old.sequence && x.version > old.version)) return { ok: false, reason: "state_changed" };
      old.state = "EDITED";
      const row: StoredRow = {
        ...old,
        org_id: orgId,
        id: next.id,
        version: old.version + 1,
        sequence: old.sequence,
        parent_draft_id: old.parent_draft_id,
        subject: next.subject,
        segments: structuredClone(next.segments),
        validator_result: structuredClone(next.validator_result),
        evidence: structuredClone(next.evidence),
        state: "DRAFT_READY",
        requested_by: next.requested_by,
        approved_by: null,
        approved_at: null,
        approved_via: null,
        consent_confirmed_by: null,
        consent_confirmed_at: null,
        rejection_reason: null,
        rejected_by: null,
        rejected_at: null,
        revoked_at: null,
        exported_at: null,
        created_at: store.draftClock(),
      };
      store.drafts.push(row);
      return { ok: true, row: strip(row) };
    },
    async exportDrafts(orgId, ids, at) {
      const unique = [...new Set(ids)];
      const rows = unique.map((id) => store.drafts.find((x) => x.org_id === orgId && x.id === id));
      if (rows.some((r) => !r || (r.state !== "APPROVED" && r.state !== "EXPORTED"))) return null;
      for (const r of rows) if (r && r.state === "APPROVED") Object.assign(r, { state: "EXPORTED", exported_at: at });
      return ids.map((id) => store.drafts.find((x) => x.org_id === orgId && x.id === id)).filter((r): r is StoredRow => !!r).map(strip);
    },
    async getDraftCompanies(orgId, companyIds) {
      return store.companies.filter((c) => c.org_id === orgId && companyIds.includes(c.id)).map((c) => ({ id: c.id, name: c.name, domain: c.domain, country: c.country, status: c.status }));
    },
    async getDraftResearchSignals(orgId, companyIds) {
      const out = new Map<string, DraftResearchSignal>();
      for (const id of companyIds) {
        const runs = store.runs.filter((r) => r.org_id === orgId && r.company_id === id && (REPLACING_RUN_STATUSES as readonly string[]).includes(r.status) && r.ended_at);
        const latest = runs.sort((a, b) => (b.ended_at ?? "").localeCompare(a.ended_at ?? ""))[0];
        if (latest?.ended_at) out.set(id, { endedAt: latest.ended_at, injectionFlagged: store.injectionRuns.has(latest.id) });
      }
      return out;
    },
    async getDraftScoreSummaries(orgId, companyIds) {
      const out = new Map<string, ScoreSummary>();
      for (const s of store.scores) {
        if (s.org_id !== orgId || s.status !== "SCORED" || !companyIds.includes(s.company_id)) continue;
        const sum = s.summary as Partial<ScoreSummary> | null;
        if (sum && Number.isInteger(sum.met) && Number.isInteger(sum.not_met) && Number.isInteger(sum.unknown)) out.set(s.company_id, { met: sum.met as number, not_met: sum.not_met as number, unknown: sum.unknown as number });
      }
      return out;
    },
  };
}

/** True when every move the store makes is in the transition table: used by a test so the SQL functions and the table cannot drift apart. */
export const STORE_MOVES: readonly (readonly [DraftState, DraftState])[] = [
  ["DRAFT_READY", "EDITED"],
  ["APPROVED", "EXPORTED"],
];
export const storeMovesAreLegal = (): boolean => STORE_MOVES.every(([from, to]) => DRAFT_TRANSITIONS[from].includes(to));
