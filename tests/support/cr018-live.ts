/**
 * CR-018 phase F1 LIVE helpers (WS-QA): shared by tests/acceptance/CR018-F101.test.ts, tests/acceptance/CR018-F102.test.ts and tests/security/rls-cr018-live.test.ts. Additive: it imports the CR-016
 * live helpers (tests/support/cr016-live.ts), the M5 seeding (m5.ts) and the harness (supabase.ts) and changes none of them. NOT the offline kit: tests/support/cr018.ts (WS-BE's fake store and AI
 * doubles) is a different file and nothing here imports it.
 *
 * What is here:
 *  - the gate for the tick route (`tickSecret`, `tickSkipReason`): the secret comes from the TEST process environment (AUTOPILOT_TICK_SECRET, the same value the server was started with), is read at
 *    the moment of a call, goes into one request header and NOWHERE else: not into a failure message, not into a log line, not into a file;
 *  - one function per Autopilot route (`ap`), typed answers, the raw tick call (`callTick`) and the polling loop the pipeline needs (`tickUntil`);
 *  - reads of the three Autopilot tables with the secret key (`dbAutopilotSettings`, `dbDecisions`, `dbCounters`) and the atomic counter function (`rpcTake`);
 *  - seeding through the guarded harness: the settings row, decisions, counters, a draft the SYSTEM wrote (`requested_by` empty), a draft approved by the Autopilot (`approved_via`), and a reader
 *    score (`seedPersona`) of a band the test chooses (computed with the contract's own function, so the stored result is exactly what the product would store);
 *  - sweeps: the keys that must never appear in an answer (`USER_ID_KEYS`, `forbiddenKeys`).
 *
 * Everything an expected value needs (the day of a time zone, the text of a message and its hash, a band) is computed here from the tables and from Intl, never by importing product SERVICE code.
 * The contracts (lib/contracts) are imported: they are the API under test, not an implementation.
 */
import { expect } from "vitest";
import {
  AUTOPILOT_AUDIT_ACTIONS,
  AUTOPILOT_CONFIRMATION_PHRASE,
  AUTOPILOT_HOLD_REASONS,
  AutopilotDaySummary,
  AutopilotHeldList,
  AutopilotSettingsView,
  AutopilotStatus,
  AutopilotTickResult,
  type AutopilotMinBand,
  type AutopilotSettingsInput,
} from "../../lib/contracts/autopilot";
import { PERSONA_CRITERIA, PersonaScoreProposal, computePersonaResult } from "../../lib/contracts/persona-score";
import { cleanSegments, prdFacts } from "../fixtures/drafts";
import { body, cr016SkipReason, draftTextOf, localParts, sleep } from "./cr016-live";
import { seedDraft, seedFinding, storedEvidenceOf, type M5World } from "./m5";
import type { Harness, HttpResult, TestClient } from "./supabase";

export { AUTOPILOT_AUDIT_ACTIONS, AUTOPILOT_CONFIRMATION_PHRASE, AUTOPILOT_HOLD_REASONS };

// ---------------------------------------------------------------------------------------------------------------------
// Gates
// ---------------------------------------------------------------------------------------------------------------------

/** The Autopilot live suites run like the CR-016 ones: Supabase variables, APP_BASE_URL (a production build with `AI_PROVIDER=mock`), M5_READY=1, and the two CR-018 migrations applied. */
export const cr018SkipReason = (needsApp = true, env: Record<string, string | undefined> = process.env): string | null => cr016SkipReason(needsApp, env);

/** The route's own minimum: a shorter secret counts as not set on the server. */
export const TICK_SECRET_MIN = 16;

/** The tick secret of this test process (the same value the server was started with), or null when it is not set or is shorter than the minimum. NEVER print it. */
export const tickSecret = (env: Record<string, string | undefined> = process.env): string | null => {
  const v = (env.AUTOPILOT_TICK_SECRET ?? "").trim();
  return v.length >= TICK_SECRET_MIN ? v : null;
};

/** True when the person who runs the suite says the SERVER was started without a tick secret (the route then answers 503 to everybody). */
export const tickServerUnset = (env: Record<string, string | undefined> = process.env): boolean => env.AUTOPILOT_TICK_UNSET?.trim() === "1";

/** Why the cases that need a working tick are skipped (printed at the start), or null when they can run. */
export function tickSkipReason(env: Record<string, string | undefined> = process.env): string | null {
  if (tickServerUnset(env)) return "AUTOPILOT_TICK_UNSET=1: the server was started WITHOUT AUTOPILOT_TICK_SECRET, so the tick route answers 503 and only the 503 case runs; start the server with the secret and unset AUTOPILOT_TICK_UNSET to run the tick cases";
  if (!tickSecret(env)) return "AUTOPILOT_TICK_SECRET is not set in this process (at least 16 characters, the SAME value as the server's): the cases that need a tick are skipped; the 401 and 503 cases of the route still run";
  return null;
}

// ---------------------------------------------------------------------------------------------------------------------
// Routes and typed answers
// ---------------------------------------------------------------------------------------------------------------------

/** One function per Autopilot route, as one signed-in person. Every function answers the raw HttpResult. */
export const ap = (c: TestClient) => ({
  settings: () => c.app("GET", "/api/autopilot/settings"),
  save: (b: unknown) => c.app("PUT", "/api/autopilot/settings", b),
  control: (action: unknown) => c.app("POST", "/api/autopilot/control", { action }),
  controlRaw: (b: unknown) => c.app("POST", "/api/autopilot/control", b),
  status: () => c.app("GET", "/api/autopilot/status"),
  held: (query = "") => c.app("GET", `/api/autopilot/held${query}`),
  summary: (query = "") => c.app("GET", `/api/autopilot/summary${query}`),
  /** The tick route called as a PERSON (a session and no secret): it must refuse. */
  tickAsPerson: (payload?: unknown, query = "") => c.app("POST", `/api/autopilot/tick${query}`, payload),
});

export const getSettings = async (c: TestClient): Promise<AutopilotSettingsView> => body(await ap(c).settings(), 200, AutopilotSettingsView);
export const getStatus = async (c: TestClient): Promise<AutopilotStatus> => body(await ap(c).status(), 200, AutopilotStatus);
export const getHeld = async (c: TestClient, query = ""): Promise<AutopilotHeldList> => body(await ap(c).held(query), 200, AutopilotHeldList);
export const getSummary = async (c: TestClient, query = ""): Promise<AutopilotDaySummary> => body(await ap(c).summary(query), 200, AutopilotDaySummary);

/** A settings body: on, High, no discovery (a test never starts a real search), 5 companies a day, a follow-up wait of 5 days. `confirmation` only when asked for. */
export const settingsBody = (o: Partial<AutopilotSettingsInput> = {}): AutopilotSettingsInput => ({
  enabled: true,
  min_band: "HIGH",
  discovery_runs_per_day: 0,
  companies_per_day: 5,
  follow_up_after_days: 5,
  ...o,
});

/** Switches Autopilot on through the route with the typed phrase (and any other value) and checks the answer. */
export async function switchOn(admin: TestClient, o: Partial<AutopilotSettingsInput> = {}): Promise<AutopilotSettingsView> {
  const view = body(await ap(admin).save(settingsBody({ ...o, enabled: true, confirmation: AUTOPILOT_CONFIRMATION_PHRASE })), 200, AutopilotSettingsView);
  expect(view.enabled, "Autopilot is on after the Admin typed the phrase").toBe(true);
  return view;
}
/** Saves the settings with Autopilot OFF (no phrase needed). */
export async function switchOff(admin: TestClient, o: Partial<AutopilotSettingsInput> = {}): Promise<AutopilotSettingsView> {
  return body(await ap(admin).save(settingsBody({ ...o, enabled: false })), 200, AutopilotSettingsView);
}
/** Changes a number or the minimum band while Autopilot stays on (no phrase needed). */
export const retune = async (admin: TestClient, o: Partial<AutopilotSettingsInput>): Promise<AutopilotSettingsView> => body(await ap(admin).save(settingsBody({ ...o, enabled: true })), 200, AutopilotSettingsView);

// ---------------------------------------------------------------------------------------------------------------------
// The tick route (a secret and nothing else)
// ---------------------------------------------------------------------------------------------------------------------

/**
 * One call of POST /api/autopilot/tick with exactly the headers given (no session, no cookie). `authorization: undefined` sends no header at all. The answer is returned raw; this function never throws
 * for a status. It never puts a header into anything it returns.
 */
export async function callTick(base: string, o: { authorization?: string; payload?: unknown; query?: string } = {}): Promise<HttpResult> {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (o.authorization !== undefined) headers.Authorization = o.authorization;
  const res = await fetch(`${base}/api/autopilot/tick${o.query ?? ""}`, { method: "POST", headers, body: o.payload === undefined ? undefined : JSON.stringify(o.payload), redirect: "manual" });
  const text = await res.text();
  let json: unknown = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    /* not JSON */
  }
  return { status: res.status, text, json, headers: res.headers };
}

/** The Authorization header of the right secret. Throws (with NO secret in the message) when this process has none: callers check `tickSkipReason` first. */
export function rightAuthorization(): string {
  const s = tickSecret();
  if (!s) throw new Error("AUTOPILOT_TICK_SECRET is not set in this process");
  return `Bearer ${s}`;
}

/** One pass with the right secret: 200 and `AutopilotTickResult`. A failure message names the status and the error code only. */
export async function runTick(base: string): Promise<AutopilotTickResult> {
  const res = await callTick(base, { authorization: rightAuthorization() });
  const code = (res.json as { error?: { code?: string } } | null)?.error?.code;
  expect(res.status, `the tick answered HTTP ${res.status}${code ? ` ${code}` : ""}: is the server started with AUTOPILOT_TICK_SECRET (the same value as this process)?`).toBe(200);
  const parsed = AutopilotTickResult.safeParse(res.json);
  if (!parsed.success) throw new Error(`the tick answer does not match AutopilotTickResult (${parsed.error.issues.slice(0, 3).map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")})`);
  return parsed.data;
}

/**
 * Runs the tick until `done()` is true, at most `tries` times with `delayMs` between passes. The first pass after a draft was written usually cannot release it (its automatic reader score is
 * still being written), and a pass that is already running for the organization is skipped by the lease, so the pipeline is polled the way the minute timer would. Returns how many passes it made and
 * whether `done` was reached. The caller asserts on it with its own message.
 */
export async function tickUntil(base: string, done: () => Promise<boolean>, o: { tries?: number; delayMs?: number } = {}): Promise<{ passes: number; reached: boolean }> {
  const tries = o.tries ?? 8;
  for (let i = 1; i <= tries; i += 1) {
    await runTick(base);
    if (await done()) return { passes: i, reached: true };
    if (i < tries) await sleep(o.delayMs ?? 1_500);
  }
  return { passes: tries, reached: false };
}

/** Polls `read` until `ok(value)` (without a tick): for effects that are written by a background step. */
export async function pollUntil<T>(read: () => Promise<T>, ok: (v: T) => boolean, o: { tries?: number; delayMs?: number } = {}): Promise<T> {
  const tries = o.tries ?? 10;
  let v = await read();
  for (let i = 1; i < tries && !ok(v); i += 1) {
    await sleep(o.delayMs ?? 1_000);
    v = await read();
  }
  return v;
}

// ---------------------------------------------------------------------------------------------------------------------
// Database reads (secret key)
// ---------------------------------------------------------------------------------------------------------------------

export interface DbAutopilotSettings {
  org_id: string; enabled: boolean; min_band: string; discovery_runs_per_day: number; companies_per_day: number; follow_up_after_days: number; paused: boolean; pause_reason: string | null;
  paused_at: string | null; updated_by: string | null; updated_at: string; last_tick_at: string | null; tick_lease_until: string | null; tick_lease_owner: string | null;
}
export interface DbDecision {
  draft_id: string; org_id: string; decision: "RELEASED" | "HELD"; reasons: string[]; band: string | null; overall: number | null; draft_kind: "FIRST" | "FOLLOW_UP"; decided_at: string; first_held_at: string | null;
}
export interface DbCounter { org_id: string; day: string; metric: string; count: number }

export async function dbAutopilotSettings(h: Harness, orgId: string): Promise<DbAutopilotSettings | null> {
  return (await h.readAdmin<DbAutopilotSettings>("autopilot_settings", `select=*&org_id=eq.${orgId}`))[0] ?? null;
}
export const dbDecisions = (h: Harness, orgId: string, extra = ""): Promise<DbDecision[]> => h.readAdmin<DbDecision>("autopilot_decisions", `select=*&org_id=eq.${orgId}${extra}&order=draft_id.asc`);
export async function dbDecision(h: Harness, orgId: string, draftId: string): Promise<DbDecision | null> {
  return (await dbDecisions(h, orgId, `&draft_id=eq.${draftId}`))[0] ?? null;
}
export const dbCounters = (h: Harness, orgId: string, extra = ""): Promise<DbCounter[]> => h.readAdmin<DbCounter>("autopilot_counters", `select=*&org_id=eq.${orgId}${extra}&order=day.asc,metric.asc`);
/** The total of one metric over every day (a day boundary in the middle of a run cannot move it). */
export async function dbCountAll(h: Harness, orgId: string, metric: string): Promise<number> {
  return (await dbCounters(h, orgId, `&metric=eq.${metric}`)).reduce((n, c) => n + c.count, 0);
}
/** The count of one metric on one day (0 when there is no row). */
export async function dbCount(h: Harness, orgId: string, day: string, metric: string): Promise<number> {
  return (await dbCounters(h, orgId, `&day=eq.${day}&metric=eq.${metric}`))[0]?.count ?? 0;
}

/** The audit rows of the Autopilot in an organization (every action of `AUTOPILOT_AUDIT_ACTIONS`), oldest first. */
export const autopilotAudit = (h: Harness, orgId: string) =>
  h.readAdmin<{ id: number; actor: string | null; action: string; target_type: string | null; target_id: string | null; details: Record<string, unknown> | null }>(
    "audit_events",
    `select=id,actor,action,target_type,target_id,details&org_id=eq.${orgId}&action=in.(${AUTOPILOT_AUDIT_ACTIONS.join(",")})&order=id.asc`,
  );

/** The draft row with the columns the approval rules care about. */
export interface DbDraftRow {
  id: string; org_id: string; company_id: string; version: number; state: string; sequence?: number; requested_by: string | null; approved_by: string | null; approved_at: string | null; approved_via: string | null;
  consent_confirmed_by: string | null; consent_confirmed_at: string | null; exported_at: string | null; validator_result: { passed?: boolean } | null; subject: string | null;
}
export async function dbDraftFull(h: Harness, orgId: string, id: string): Promise<DbDraftRow> {
  const rows = await h.readAdmin<DbDraftRow>("drafts", `select=*&org_id=eq.${orgId}&id=eq.${id}`);
  if (!rows[0]) throw new Error(`draft ${id} not found in organization ${orgId}`);
  return rows[0];
}
export const dbDraftsByCompany = (h: Harness, orgId: string, companyId: string): Promise<DbDraftRow[]> => h.readAdmin<DbDraftRow>("drafts", `select=*&org_id=eq.${orgId}&company_id=eq.${companyId}&order=version.asc`);

// ---------------------------------------------------------------------------------------------------------------------
// The atomic counter function
// ---------------------------------------------------------------------------------------------------------------------

/** `public.autopilot_take` called with the secret key (the only role that may). The answer is a bare JSON boolean. */
export const rpcTake = (h: Harness, a: { p_org: string; p_day: string; p_metric: string; p_limit: number }): Promise<HttpResult> => h.service("POST", "/rpc/autopilot_take", a);
export async function take(h: Harness, a: { p_org: string; p_day: string; p_metric: string; p_limit: number }): Promise<boolean> {
  const r = await rpcTake(h, a);
  expect(r.status, `autopilot_take answered HTTP ${r.status}: ${r.text.slice(0, 200)}`).toBe(200);
  expect(typeof r.json, `autopilot_take answers a boolean (${r.text.slice(0, 100)})`).toBe("boolean");
  return r.json as boolean;
}

// ---------------------------------------------------------------------------------------------------------------------
// Seeding
// ---------------------------------------------------------------------------------------------------------------------

/** The calendar day (YYYY-MM-DD) of NOW in an IANA zone: the day Autopilot's numbers are kept for (the organization's LinkedIn time zone). Intl only. */
export const dayIn = (zone: string, at: Date = new Date()): string => localParts(zone, at).date;

export interface SettingsRowOver {
  enabled?: boolean;
  min_band?: AutopilotMinBand;
  discovery_runs_per_day?: number;
  companies_per_day?: number;
  follow_up_after_days?: number;
  paused?: boolean;
}
/** The settings row written directly (secret key): the database is the thing under test, not the route. A paused row carries the pair the table demands (reason MANUAL and a time). */
export async function seedAutopilotSettings(h: Harness, orgId: string, o: SettingsRowOver = {}): Promise<DbAutopilotSettings> {
  const paused = o.paused === true;
  return h.seed<DbAutopilotSettings>("autopilot_settings", {
    org_id: orgId,
    enabled: o.enabled ?? true,
    min_band: o.min_band ?? "HIGH",
    discovery_runs_per_day: o.discovery_runs_per_day ?? 0,
    companies_per_day: o.companies_per_day ?? 5,
    follow_up_after_days: o.follow_up_after_days ?? 5,
    paused,
    pause_reason: paused ? "MANUAL" : null,
    paused_at: paused ? new Date().toISOString() : null,
  });
}
/** A guarded PATCH of the settings row (the harness allows it for a tracked test organization only). */
export function patchAutopilotSettings(h: Harness, orgId: string, patch: Record<string, unknown>): Promise<HttpResult> {
  return h.service("PATCH", `/autopilot_settings?org_id=eq.${orgId}`, patch, "return=representation");
}
/** Turns the row on or off, paused or not, keeping the pause pair consistent (paused needs a reason and a time, unpaused needs neither). */
export async function setAutopilotRow(h: Harness, orgId: string, o: { enabled: boolean; paused?: boolean }): Promise<void> {
  const paused = o.paused === true;
  const r = await patchAutopilotSettings(h, orgId, { enabled: o.enabled, paused, pause_reason: paused ? "MANUAL" : null, paused_at: paused ? new Date().toISOString() : null });
  if (r.status >= 300 || !Array.isArray(r.json) || r.json.length !== 1) throw new Error(`setAutopilotRow: HTTP ${r.status} ${r.text.slice(0, 200)}`);
}

export interface DecisionOver { decision?: "RELEASED" | "HELD"; reasons?: readonly string[]; band?: string | null; overall?: number | null; kind?: "FIRST" | "FOLLOW_UP"; firstHeldAt?: string }
/** A decision row written directly. HELD needs at least one reason and a first-held time (the table's pair rule); RELEASED has neither. */
export async function seedDecision(h: Harness, orgId: string, draftId: string, o: DecisionOver = {}): Promise<DbDecision> {
  const decision = o.decision ?? "HELD";
  const now = new Date().toISOString();
  return h.seed<DbDecision>("autopilot_decisions", {
    org_id: orgId,
    draft_id: draftId,
    decision,
    reasons: decision === "HELD" ? [...(o.reasons ?? ["NO_CONTACT"])] : [],
    band: o.band ?? null,
    overall: o.overall ?? null,
    draft_kind: o.kind ?? "FIRST",
    decided_at: now,
    ...(decision === "HELD" ? { first_held_at: o.firstHeldAt ?? now } : {}),
  });
}
export const seedCounter = (h: Harness, orgId: string, day: string, metric: string, count: number): Promise<DbCounter> => h.seed<DbCounter>("autopilot_counters", { org_id: orgId, day, metric, count });

export interface SeededDraft { id: string; companyId: string; version: number; subject: string; text: string }
export interface SystemDraftOver {
  version?: number;
  /** A person's id: the draft was asked for by that person (the Autopilot never releases it). Default none: the SYSTEM asked for it. */
  requestedBy?: string | null;
  state?: "DRAFT_READY" | "NEEDS_RESOLUTION" | "REJECTED" | "APPROVED";
  /** The person who approves a draft seeded as APPROVED (a person's approval). */
  approvedBy?: string;
}
/**
 * A first-message draft on a company, as the same clean text the CR-015 and CR-016 suites seed (two cited facts), with `requested_by` EMPTY unless `requestedBy` says otherwise (the system asked for
 * it). The facts it cites are seeded as findings of the company. `NEEDS_RESOLUTION` carries a failed check result. Returns the text so a leak sweep can look for it.
 */
export async function seedSystemDraft(w: Pick<M5World, "h" | "org" | "sender">, companyId: string, o: SystemDraftOver = {}): Promise<SeededDraft> {
  const facts = prdFacts();
  const ids = { leeds: await seedFinding(w, companyId, facts.leeds), careers: await seedFinding(w, companyId, facts.careers) };
  const subject = "A note about your Leeds site";
  const segments = cleanSegments(ids, w.sender || "Clear, fast websites for new logistics sites");
  const state = o.state ?? "DRAFT_READY";
  const version = o.version ?? 1;
  const id = await seedDraft(w, {
    companyId,
    subject,
    segments,
    evidence: [storedEvidenceOf(ids.leeds, facts.leeds), storedEvidenceOf(ids.careers, facts.careers)],
    state,
    version,
    ...(o.requestedBy !== undefined ? { requestedBy: o.requestedBy } : {}),
    ...(o.approvedBy ? { approvedBy: o.approvedBy } : {}),
    ...(state === "NEEDS_RESOLUTION" ? { validator: { passed: false, failures: [{ rule: "V3", segment: 0, message: "QA seeded failure" }] } } : {}),
  });
  return { id, companyId, version, subject, text: await draftTextOf(w.h, w.org.id, id) };
}

/**
 * A company's chain of system-written versions as a run with rewrites leaves it: versions 1 to `upTo` - 1 replaced (EDITED, the state the product gives a version that a newer one replaces) and version
 * `upTo` waiting (DRAFT_READY, `requested_by` empty). The facts it cites are seeded once. Returns the waiting version.
 */
export async function seedSystemChain(w: Pick<M5World, "h" | "org" | "sender">, companyId: string, upTo: number): Promise<SeededDraft> {
  const facts = prdFacts();
  const ids = { leeds: await seedFinding(w, companyId, facts.leeds), careers: await seedFinding(w, companyId, facts.careers) };
  const subject = "A note about your Leeds site";
  const segments = cleanSegments(ids, w.sender || "Clear, fast websites for new logistics sites");
  const evidence = [storedEvidenceOf(ids.leeds, facts.leeds), storedEvidenceOf(ids.careers, facts.careers)];
  let last = "";
  for (let version = 1; version <= upTo; version += 1) {
    last = await seedDraft(w, { companyId, subject, segments, evidence, state: version < upTo ? "EDITED" : "DRAFT_READY", version });
  }
  return { id: last, companyId, version: upTo, subject, text: await draftTextOf(w.h, w.org.id, last) };
}

/** The move into APPROVED as the Autopilot makes it: `approved_via` autopilot, a time, NO approver. `over` changes or adds columns (a refused case). Needs an enabled, unpaused settings row. */
export function approveAsAutopilot(h: Harness, orgId: string, draftId: string, over: Record<string, unknown> = {}): Promise<HttpResult> {
  return h.service("PATCH", `/drafts?org_id=eq.${orgId}&id=eq.${draftId}`, { state: "APPROVED", approved_via: "autopilot", approved_at: new Date().toISOString(), ...over }, "return=representation");
}
/** A system draft approved by the Autopilot (the legal way: the row is inserted ready and then moved). The settings row must already say enabled and not paused. */
export async function seedAutopilotApproved(w: Pick<M5World, "h" | "org" | "sender">, companyId: string, o: { version?: number } = {}): Promise<SeededDraft> {
  const d = await seedSystemDraft(w, companyId, { version: o.version });
  const r = await approveAsAutopilot(w.h, w.org.id, d.id);
  if (r.status >= 300) throw new Error(`seedAutopilotApproved: HTTP ${r.status} ${r.text.slice(0, 300)}`);
  return d;
}

// ---------------------------------------------------------------------------------------------------------------------
// Reader scores of a band the test chooses
// ---------------------------------------------------------------------------------------------------------------------

export type SeedBand = "HIGH" | "MEDIUM" | "LOW";
/** The four ratings every one of the five readers gives. The result is computed with the contract's own function and the band is checked against the one asked for, so a change of the rule fails HERE. */
const BAND_RATINGS: Record<SeedBand, readonly number[]> = { HIGH: [4, 4, 4, 4], MEDIUM: [4, 4, 3, 3], LOW: [3, 3, 3, 3] };
export const BAND_OVERALL: Record<SeedBand, number> = { HIGH: 75, MEDIUM: 63, LOW: 50 };
const ROLES = ["Head of Marketing", "Managing Director", "Operations Manager", "Finance Director", "IT Manager"] as const;

/** The result a scoring of `band` stores (plain JSON). */
export function personaResultOf(band: SeedBand): Record<string, unknown> {
  const ratings = BAND_RATINGS[band];
  const result = computePersonaResult(
    PersonaScoreProposal.parse({
      personas: ROLES.map((role) => ({
        role,
        role_from: "ICP",
        priority: "Finding new clients",
        concern: "Generic messages",
        ratings: PERSONA_CRITERIA.map((criterion, i) => ({ criterion, rating: ratings[i] })),
        comment: "Clear enough for this reader",
      })),
    }),
  );
  if (result.band !== band || result.overall !== BAND_OVERALL[band]) throw new Error(`the test's rating table no longer gives band ${band} (got ${result.band}, ${result.overall}); fix BAND_RATINGS in tests/support/cr018-live.ts`);
  return JSON.parse(JSON.stringify(result)) as Record<string, unknown>;
}

/** A READY reader score of `band` for a draft version (insert PENDING, then READY with the result: the only path the guard allows). The draft must be DRAFT_READY, EDITED or APPROVED and its newest version. */
export async function seedPersona(h: Harness, orgId: string, draft: { id: string; version: number }, band: SeedBand): Promise<void> {
  const ins = await h.service("POST", "/draft_persona_scores", { org_id: orgId, draft_id: draft.id, draft_version: draft.version, attempt: 1, state: "PENDING", prompt_version: "persona-v1-test", automatic: false }, "return=representation");
  const id = Array.isArray(ins.json) ? (ins.json[0] as { id?: string } | undefined)?.id : undefined;
  if (!id) throw new Error(`seedPersona: insert HTTP ${ins.status} ${ins.text.slice(0, 200)}`);
  const upd = await h.service("PATCH", `/draft_persona_scores?id=eq.${id}&org_id=eq.${orgId}`, { state: "READY", result: personaResultOf(band), scored_at: new Date().toISOString() }, "return=representation");
  if (upd.status >= 300) throw new Error(`seedPersona: READY HTTP ${upd.status} ${upd.text.slice(0, 200)}`);
}

// ---------------------------------------------------------------------------------------------------------------------
// Sweeps
// ---------------------------------------------------------------------------------------------------------------------

/** Keys that name a person: no Autopilot answer may carry one (the contract: ids, codes and counts only). */
export const USER_ID_KEYS: readonly string[] = [
  "approved_by", "requested_by", "queued_by", "updated_by", "added_by", "sent_by", "paired_by", "created_by", "consent_confirmed_by", "outcome_by", "rejected_by", "user_id",
];
/** Every object key anywhere in a JSON value. */
export function allKeys(value: unknown, into: Set<string> = new Set()): Set<string> {
  if (Array.isArray(value)) for (const v of value) allKeys(v, into);
  else if (value && typeof value === "object") for (const [k, v] of Object.entries(value)) { into.add(k); allKeys(v, into); }
  return into;
}
/** The user-id keys found anywhere in an answer. */
export const forbiddenKeys = (value: unknown, keys: readonly string[] = USER_ID_KEYS): string[] => [...allKeys(value)].filter((k) => keys.includes(k));

/** An error body's code ("" when the body is not an error). */
export const errorCodeOf = (res: HttpResult): string => (res.json as { error?: { code?: string } } | null)?.error?.code ?? "";
