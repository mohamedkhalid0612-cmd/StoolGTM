/**
 * CR-014 persona scoring: the store methods (the port, the Supabase implementation and the in-memory test implementation).
 * Registered with one line each in store.ts (the port), supabase-store.ts and fake-store.ts, like draft-store.ts.
 *
 * Users never read or write `draft_persona_scores`: EVERY method uses the service role and filters by the verified organization id (ERR-CO-025,
 * m5-kickoff.md decision 18a). A scoring row never changes anything on `drafts`; no method here touches that table.
 * The database enforces `unique (draft_id, attempt)` and `attempt between 1 and 3`: two requests that start at the same moment cannot both take the
 * same attempt number, and a fourth attempt cannot exist (migration `20261211010000_be_cr014_draft_persona_scores.sql`).
 * Nothing here reads or writes the draft text or a person's contact data: the stored `result` is the contract's PersonaScoreResult (job titles and
 * comments the AI wrote about five hypothetical readers, and the numbers code computed).
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { PERSONA_SCORE_MAX_PER_VERSION, PersonaScoreResult } from "@/lib/contracts";
import type { FakeStore } from "./fake-store";

export type PersonaAttemptState = "PENDING" | "READY" | "FAILED";

/** One scoring attempt of one draft version, as stored. `requested_by` never leaves the server. */
export interface PersonaScoreRow {
  id: string;
  draft_id: string;
  draft_version: number;
  attempt: number;
  state: PersonaAttemptState;
  /** Null until READY, and null when a stored result cannot be read (it is dropped, never invented). */
  result: PersonaScoreResult | null;
  failure: string | null;
  prompt_version: string;
  requested_by: string | null;
  automatic: boolean;
  task_id: string | null;
  created_at: string;
  scored_at: string | null;
}

/** What the service decides when it starts an attempt (always PENDING; the store adds the time). */
export interface NewPersonaAttempt {
  id: string;
  draft_id: string;
  draft_version: number;
  attempt: number;
  prompt_version: string;
  requested_by: string | null;
  automatic: boolean;
  task_id?: string | null;
}

export type InsertPersonaAttemptResult = { ok: true; row: PersonaScoreRow } | { ok: false; reason: "attempt_taken" | "limit_reached" };

/** How a PENDING attempt ends. */
export type PersonaFinish = { state: "READY"; result: PersonaScoreResult; scored_at: string } | { state: "FAILED"; failure: string; scored_at: string };

export interface PersonaStore {
  /** A new PENDING attempt. `attempt_taken`: the unique constraint (draft, attempt) refused it, because another request took that number first. `limit_reached`: attempt > 3. */
  insertPersonaAttempt(orgId: string, a: NewPersonaAttempt): Promise<InsertPersonaAttemptResult>;
  /** Every attempt of these drafts (a draft row is one version), oldest attempt first per draft. */
  listPersonaAttempts(orgId: string, draftIds: readonly string[]): Promise<PersonaScoreRow[]>;
  /** The attempt a development-queue task belongs to, or null. */
  getPersonaAttemptByTask(orgId: string, taskId: string): Promise<PersonaScoreRow | null>;
  getPersonaAttempt(orgId: string, id: string): Promise<PersonaScoreRow | null>;
  /** Points a PENDING attempt at its (new) queue task. Null when the attempt is no longer PENDING. */
  setPersonaAttemptTask(orgId: string, id: string, taskId: string): Promise<PersonaScoreRow | null>;
  /** Compare-and-set: PENDING to READY or FAILED. Null when the attempt is not PENDING any more (someone finished it first). */
  finishPersonaAttempt(orgId: string, id: string, finish: PersonaFinish): Promise<PersonaScoreRow | null>;
}

const PERSONA_COLUMNS = "id, draft_id, draft_version, attempt, state, result, failure, prompt_version, requested_by, automatic, task_id, created_at, scored_at";

const text = (v: unknown): string | null => (typeof v === "string" ? v : null);

/** A database row as a PersonaScoreRow. A result that cannot be read is dropped, never invented. */
export function personaRowOf(r: Record<string, unknown>): PersonaScoreRow {
  const parsed = PersonaScoreResult.safeParse(r.result);
  return {
    id: r.id as string,
    draft_id: r.draft_id as string,
    draft_version: r.draft_version as number,
    attempt: r.attempt as number,
    state: r.state as PersonaAttemptState,
    result: parsed.success ? parsed.data : null,
    failure: text(r.failure),
    prompt_version: text(r.prompt_version) ?? "",
    requested_by: text(r.requested_by),
    automatic: r.automatic === true,
    task_id: text(r.task_id),
    created_at: r.created_at as string,
    scored_at: text(r.scored_at),
  };
}

const UNIQUE_VIOLATION = "23505";
const CHECK_VIOLATION = "23514";

interface SupabaseDeps {
  db: () => SupabaseClient;
  fail: (where: string, error: { code?: string } | null) => never;
}

/** The Supabase half. Service role, every query filtered by the verified organization id. */
export function createPersonaMethods({ db, fail }: SupabaseDeps): PersonaStore {
  return {
    async insertPersonaAttempt(orgId, a) {
      const { data, error } = await db()
        .from("draft_persona_scores")
        .insert({
          id: a.id,
          org_id: orgId,
          draft_id: a.draft_id,
          draft_version: a.draft_version,
          attempt: a.attempt,
          state: "PENDING",
          prompt_version: a.prompt_version,
          requested_by: a.requested_by,
          automatic: a.automatic,
          task_id: a.task_id ?? null,
        })
        .select(PERSONA_COLUMNS)
        .single();
      if (error) {
        if (error.code === UNIQUE_VIOLATION) return { ok: false, reason: "attempt_taken" };
        if (error.code === CHECK_VIOLATION && a.attempt > PERSONA_SCORE_MAX_PER_VERSION) return { ok: false, reason: "limit_reached" };
        fail("insertPersonaAttempt", error);
      }
      return { ok: true, row: personaRowOf(data as Record<string, unknown>) };
    },

    async listPersonaAttempts(orgId, draftIds) {
      if (draftIds.length === 0) return [];
      const out: PersonaScoreRow[] = [];
      for (let i = 0; i < draftIds.length; i += 100) {
        const { data, error } = await db()
          .from("draft_persona_scores")
          .select(PERSONA_COLUMNS)
          .eq("org_id", orgId)
          .in("draft_id", draftIds.slice(i, i + 100))
          .order("draft_id", { ascending: true })
          .order("attempt", { ascending: true })
          .limit(1000);
        if (error) fail("listPersonaAttempts", error);
        out.push(...(data ?? []).map(personaRowOf));
      }
      return out;
    },

    async getPersonaAttemptByTask(orgId, taskId) {
      const { data, error } = await db().from("draft_persona_scores").select(PERSONA_COLUMNS).eq("org_id", orgId).eq("task_id", taskId).maybeSingle();
      if (error) fail("getPersonaAttemptByTask", error);
      return data ? personaRowOf(data) : null;
    },

    async getPersonaAttempt(orgId, id) {
      const { data, error } = await db().from("draft_persona_scores").select(PERSONA_COLUMNS).eq("org_id", orgId).eq("id", id).maybeSingle();
      if (error) fail("getPersonaAttempt", error);
      return data ? personaRowOf(data) : null;
    },

    async setPersonaAttemptTask(orgId, id, taskId) {
      const { data, error } = await db().from("draft_persona_scores").update({ task_id: taskId }).eq("org_id", orgId).eq("id", id).eq("state", "PENDING").select(PERSONA_COLUMNS).maybeSingle();
      if (error) fail("setPersonaAttemptTask", error);
      return data ? personaRowOf(data) : null;
    },

    async finishPersonaAttempt(orgId, id, finish) {
      const patch = finish.state === "READY" ? { state: "READY", result: finish.result, failure: null, scored_at: finish.scored_at } : { state: "FAILED", failure: finish.failure, scored_at: finish.scored_at };
      const { data, error } = await db().from("draft_persona_scores").update(patch).eq("org_id", orgId).eq("id", id).eq("state", "PENDING").select(PERSONA_COLUMNS).maybeSingle();
      if (error) fail("finishPersonaAttempt", error);
      return data ? personaRowOf(data) : null;
    },
  };
}

type StoredPersonaRow = PersonaScoreRow & { org_id: string };

const strip = (r: StoredPersonaRow): PersonaScoreRow => {
  const { org_id: _o, ...rest } = r;
  void _o;
  return structuredClone(rest);
};

/** The in-memory half, over the tables of the FakeStore (tests only). Every method is synchronous inside, so the unique constraint and the compare-and-set are atomic like the SQL ones. */
export function createFakePersonaMethods(store: FakeStore): PersonaStore {
  return {
    async insertPersonaAttempt(orgId, a) {
      if (a.attempt < 1 || a.attempt > PERSONA_SCORE_MAX_PER_VERSION) return { ok: false, reason: "limit_reached" };
      if (store.personaScores.some((r) => r.draft_id === a.draft_id && r.attempt === a.attempt)) return { ok: false, reason: "attempt_taken" };
      const row: StoredPersonaRow = {
        org_id: orgId,
        id: a.id,
        draft_id: a.draft_id,
        draft_version: a.draft_version,
        attempt: a.attempt,
        state: "PENDING",
        result: null,
        failure: null,
        prompt_version: a.prompt_version,
        requested_by: a.requested_by,
        automatic: a.automatic,
        task_id: a.task_id ?? null,
        created_at: store.personaClock(),
        scored_at: null,
      };
      store.personaScores.push(row);
      return { ok: true, row: strip(row) };
    },
    async listPersonaAttempts(orgId, draftIds) {
      return store.personaScores
        .filter((r) => r.org_id === orgId && draftIds.includes(r.draft_id))
        .sort((a, b) => a.draft_id.localeCompare(b.draft_id) || a.attempt - b.attempt)
        .map(strip);
    },
    async getPersonaAttemptByTask(orgId, taskId) {
      const r = store.personaScores.find((x) => x.org_id === orgId && x.task_id === taskId);
      return r ? strip(r) : null;
    },
    async getPersonaAttempt(orgId, id) {
      const r = store.personaScores.find((x) => x.org_id === orgId && x.id === id);
      return r ? strip(r) : null;
    },
    async setPersonaAttemptTask(orgId, id, taskId) {
      const r = store.personaScores.find((x) => x.org_id === orgId && x.id === id && x.state === "PENDING");
      if (!r) return null;
      r.task_id = taskId;
      return strip(r);
    },
    async finishPersonaAttempt(orgId, id, finish) {
      const r = store.personaScores.find((x) => x.org_id === orgId && x.id === id && x.state === "PENDING");
      if (!r) return null;
      if (finish.state === "READY") Object.assign(r, { state: "READY", result: structuredClone(finish.result), failure: null, scored_at: finish.scored_at });
      else Object.assign(r, { state: "FAILED", failure: finish.failure, scored_at: finish.scored_at });
      return strip(r);
    },
  };
}
