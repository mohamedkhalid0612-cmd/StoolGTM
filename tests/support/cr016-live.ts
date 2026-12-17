/**
 * CR-016 phase E1 LIVE helpers (WS-QA): shared by tests/acceptance/CR016-E01..E03.test.ts and tests/security/rls-cr016.test.ts. The OFFLINE kit of the same phase is tests/support/cr016.ts
 * (fake store, routes called directly); nothing in this file imports it, and it must never import product code that it also tests: every expected value (the message text, its SHA-256, the
 * local date in a time zone, the audit leak sweep) is computed here, independently.
 *
 * What is here:
 *  - the gate (`cr016SkipReason`: the same as the CR-015 live suites, M5_READY=1 and a running app with the mock AI) and the printed skip;
 *  - one function per route (`lk`), typed answers (`body`, `expectError`);
 *  - `FakeCompanion`: speaks to the REAL companion routes over `fetch` with `Authorization: Bearer stc_...` and nothing else (no session, no cookie, no organization id). It never contacts any other host;
 *  - seeding through the guarded harness: a light organization (`makeLight`), contacts in any connection state reached by LEGAL moves only (`seedContact`), approved drafts, tasks, and the two
 *    fabrications the real clock needs (`forceClaim`, `forceEnd`: a task that looks claimed long ago, so the minimum gap of the next real claim does not have to be waited for);
 *  - the clock: `pickZone` finds an IANA zone whose local time of day is far from midnight now (the server reads the REAL clock), `localParts` computes local date, minute and weekday with Intl;
 *  - bookkeeping: `leakCounts` (rows before and after), `deletePairingFailures` (the one table without an organization), direct RPC calls.
 *
 * TIME TRAVEL (never by changing the server's clock; only by editing the test's own rows through the service role): `connection_checked_at`, `connection_changed_at` and `lease_expires_at`
 * may be moved freely. `last_request_at` (only forward, or cleared with a new link) and `claimed_at` (never back) are guarded by the database, so a contact is BUILT with the old date through
 * the legal moves (`seedContact`) and a claim is fabricated with an old `claimed_at` in ONE move from QUEUED (`forceClaim`). The minimum gap after a REAL claim (2 minutes at least) is waited.
 */
import { createHash, randomUUID } from "node:crypto";
import { expect } from "vitest";
import type { ZodType } from "zod";
import {
  ClaimResponse,
  LINKEDIN_LIMIT_DEFAULTS,
  LinkedinSettingsView,
  PairResponse,
  PairingCreated,
  type ClaimedTask,
  type ConnectionState,
  type LinkedinLimits,
  type LinkedinSettingsInput,
  type TaskKind,
  type TaskState,
} from "../../lib/contracts/linkedin";
import type { DraftSegment } from "../../lib/contracts/draft";
import type { NotificationList } from "../../lib/contracts/notifications";
import { live } from "./env";
import { addUser, makeWorkspace } from "./m2";
import { richInput, saveIcp } from "./m4d";
import { seedDraft, seedCompany, type M5World } from "./m5";
import { cr015SkipReason, seedDraftOn } from "./cr015";
import type { Harness, HttpResult, TestClient } from "./supabase";

export { allAuditRows, NO_SUCH_UUID, seedDraftOn, setCompanyStatus } from "./cr015";
export type { M5World } from "./m5";

// ---------------------------------------------------------------------------------------------------------------------
// Gate and time
// ---------------------------------------------------------------------------------------------------------------------

/** The CR-016 live suites run like the CR-015 ones: Supabase variables, APP_BASE_URL (a build with the mock AI, `AI_PROVIDER=mock`) and M5_READY=1, and the CR-016 migrations applied. */
export const cr016SkipReason = (needsApp = true, env: Record<string, string | undefined> = process.env): string | null => cr015SkipReason(needsApp, env);

export const SECOND = 1_000;
export const MINUTE = 60_000;
export const HOUR = 3_600_000;
export const DAY = 86_400_000;
export const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
export const isoAgo = (ms: number, from = Date.now()): string => new Date(from - ms).toISOString();
export const isoIn = (ms: number, from = Date.now()): string => new Date(from + ms).toISOString();

const WEEKDAY: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
export interface LocalParts { date: string; minutes: number; weekday: number }
/** The calendar date (YYYY-MM-DD), the minute of the day (0 to 1439) and the weekday (0 = Sunday) of an instant in an IANA zone. Intl only; no product code. */
export function localParts(zone: string, at: Date = new Date()): LocalParts {
  const f = new Intl.DateTimeFormat("en-US", { timeZone: zone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", weekday: "short" });
  const p = Object.fromEntries(f.formatToParts(at).map((x) => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, minutes: Number(p.hour) * 60 + Number(p.minute), weekday: WEEKDAY[p.weekday as string] ?? -1 };
}

/** Zones the database knows (pg_timezone_names) and Intl knows, spread over the whole day so that one of them is never near its midnight. */
export const ZONES = [
  "UTC", "Europe/Berlin", "Asia/Kolkata", "Asia/Tokyo", "America/New_York", "America/Los_Angeles", "Pacific/Auckland", "Australia/Sydney", "Pacific/Honolulu", "Asia/Dubai",
  "America/Sao_Paulo", "Asia/Bangkok", "America/Chicago", "Pacific/Kiritimati", "Pacific/Pago_Pago", "Etc/GMT+12",
] as const;

/**
 * A zone whose local time of day is at least `margin` minutes from midnight NOW (so a case that lasts some minutes never crosses a local day, and "an hour ago" is still today), optionally one
 * where it is a weekend (`weekend: true`) or a weekday (`false`) right now. null when no zone fits (a weekend case then skips with a printed reason).
 */
export function pickZone(o: { weekend?: boolean; margin?: number } = {}, at: Date = new Date()): string | null {
  const margin = o.margin ?? 90;
  for (const zone of ZONES) {
    const p = localParts(zone, at);
    if (p.minutes < margin || p.minutes > 1439 - margin) continue;
    if (o.weekend !== undefined && (p.weekday === 0 || p.weekday === 6) !== o.weekend) continue;
    return zone;
  }
  return null;
}

/** The zone for a run: a zone far from its midnight (a failure to find one is a broken environment, not a skip: some zone always fits). */
export function runZone(): string {
  const z = pickZone();
  if (!z) throw new Error("no time zone is far enough from midnight right now (impossible with 16 zones); check the clock of this machine");
  return z;
}

// ---------------------------------------------------------------------------------------------------------------------
// Hashes, markers and text (independent of the product)
// ---------------------------------------------------------------------------------------------------------------------

export const sha256 = (text: string): string => createHash("sha256").update(text, "utf8").digest("hex");
/** The text the companion sends: the sentences of the draft in order, trimmed, joined by one space (the "Copy for LinkedIn" text). */
export const messageText = (segments: readonly { text: string }[]): string => segments.map((s) => s.text.trim()).filter(Boolean).join(" ");
export const WRONG_HASH = "0".repeat(64);

export interface Marker { name: string; slug: string; url: string }
/** A made-up contact: a marker string that no real person has, unique per run and tag. Never a real name. */
export function marker(h: Harness, tag: string): Marker {
  const slug = `zq-${h.runId}-${tag}`.toLowerCase().replace(/[^a-z0-9_-]/g, "-");
  return { name: `Zqmark ${h.runId} ${tag}`, slug, url: `https://www.linkedin.com/in/${slug}` };
}

// ---------------------------------------------------------------------------------------------------------------------
// Routes and typed answers
// ---------------------------------------------------------------------------------------------------------------------

/** One function per dashboard route, as one signed-in person. Every function answers the raw HttpResult. */
export const lk = (c: TestClient) => ({
  settings: () => c.app("GET", "/api/linkedin/settings"),
  saveSettings: (b: unknown) => c.app("PUT", "/api/linkedin/settings", b),
  control: (action: unknown) => c.app("POST", "/api/linkedin/control", { action }),
  pairing: () => c.app("POST", "/api/linkedin/devices/pairing", {}),
  devices: () => c.app("GET", "/api/linkedin/devices"),
  revoke: (id: string) => c.app("DELETE", `/api/linkedin/devices/${id}`),
  contacts: (companyId: string) => c.app("GET", `/api/companies/${companyId}/contacts`),
  addContact: (companyId: string, b: unknown) => c.app("POST", `/api/companies/${companyId}/contacts`, b),
  patchContact: (id: string, b: unknown) => c.app("PATCH", `/api/linkedin/contacts/${id}`, b),
  removeContact: (id: string) => c.app("DELETE", `/api/linkedin/contacts/${id}`),
  setConnection: (id: string, state: unknown) => c.app("PUT", `/api/linkedin/contacts/${id}/connection`, { state }),
  queue: (b: unknown) => c.app("POST", "/api/linkedin/tasks", b),
  tasks: (state?: string) => c.app("GET", `/api/linkedin/tasks${state === undefined ? "" : `?state=${state}`}`),
  cancel: (id: string) => c.app("POST", `/api/linkedin/tasks/${id}/cancel`, {}),
  usage: () => c.app("GET", "/api/linkedin/usage"),
});

/** Checks the status and parses the answer with the contract's schema. */
export function body<T>(res: HttpResult, status: number, schema: ZodType<T>): T {
  expect(res.status, `HTTP ${res.status}: ${res.text.slice(0, 300)}`).toBe(status);
  const parsed = schema.safeParse(res.json);
  if (!parsed.success) throw new Error(`the answer does not match the contract (${parsed.error.issues.slice(0, 3).map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")}): ${res.text.slice(0, 300)}`);
  return parsed.data;
}

export interface ApiErr { code: string; message: string; fields?: Record<string, string> }
/** Checks an `{ error: { code, message, fields? } }` answer. With `message`, the sentence must be exactly that one. */
export function expectError(res: HttpResult, status: number, code: string, message?: string): ApiErr {
  expect(res.status, `HTTP ${res.status}: ${res.text.slice(0, 300)}`).toBe(status);
  const e = (res.json as { error?: ApiErr } | null)?.error;
  expect(e, `an error body: ${res.text.slice(0, 200)}`).toBeDefined();
  expect(e!.code, res.text.slice(0, 200)).toBe(code);
  if (message !== undefined) expect(e!.message).toBe(message);
  return e!;
}
export const conflict = (res: HttpResult, message: string): ApiErr => expectError(res, 409, "CONFLICT", message);

// ---------------------------------------------------------------------------------------------------------------------
// The fake companion: a device token and nothing else
// ---------------------------------------------------------------------------------------------------------------------

export class FakeCompanion {
  constructor(readonly base: string, public token: string | null = null, public deviceId: string | null = null) {}

  /** One request with the device token only. `token` overrides it (a wrong, malformed or empty one). `headers` replaces the Authorization header entirely. */
  async send(method: string, path: string, payload?: unknown, o: { token?: string | null; authorization?: string | null } = {}): Promise<HttpResult> {
    const headers: Record<string, string> = { "Content-Type": "application/json" };
    const token = o.token === undefined ? this.token : o.token;
    if (o.authorization !== undefined) {
      if (o.authorization !== null) headers.Authorization = o.authorization;
    } else if (token !== null) headers.Authorization = `Bearer ${token}`;
    const res = await fetch(`${this.base}${path}`, { method, headers, body: payload === undefined ? undefined : JSON.stringify(payload), redirect: "manual" });
    const text = await res.text();
    let json: unknown = null;
    try { json = text ? JSON.parse(text) : null; } catch { /* not JSON */ }
    return { status: res.status, text, json, headers: res.headers };
  }

  /** The pairing call: no token, the one-time code is the credential. */
  static pairRaw(base: string, code: string, label: string): Promise<HttpResult> {
    return new FakeCompanion(base).send("POST", "/api/companion/pair", { code, label });
  }
  withToken(token: string | null): FakeCompanion { return new FakeCompanion(this.base, token, this.deviceId); }

  heartbeat(o?: Parameters<FakeCompanion["send"]>[3]): Promise<HttpResult> { return this.send("POST", "/api/companion/heartbeat", {}, o); }
  /** `rehearse` undefined sends an EMPTY body (the companion's plain claim), true or false sends the field. */
  claimRaw(rehearse?: boolean, o?: Parameters<FakeCompanion["send"]>[3]): Promise<HttpResult> {
    return this.send("POST", "/api/companion/claim", rehearse === undefined ? undefined : { rehearse }, o);
  }
  async claim(rehearse?: boolean): Promise<ClaimResponse> { return body(await this.claimRaw(rehearse), 200, ClaimResponse); }
  /** The task handed out, or a failed expectation naming the reason that came instead. */
  async claimTask(kind: TaskKind, rehearse?: boolean): Promise<Exclude<ClaimedTask, { kind: "FIND_CONTACTS" }>> {
    const r = await this.claim(rehearse);
    expect(r.task, `a ${kind} task was expected, the answer was: ${JSON.stringify(r)}`).not.toBeNull();
    expect(r.task!.kind).toBe(kind);
    return r.task as Exclude<ClaimedTask, { kind: "FIND_CONTACTS" }>; // the CR-016 live tests ask for a kind that has a profile link
  }
  result(taskId: string, payload: unknown, o?: Parameters<FakeCompanion["send"]>[3]): Promise<HttpResult> { return this.send("POST", `/api/companion/tasks/${taskId}/result`, payload, o); }
  done(taskId: string, code: string, textHash?: string): Promise<HttpResult> { return this.result(taskId, { outcome: "DONE", code, ...(textHash !== undefined ? { text_hash: textHash } : {}) }); }
  needsPerson(taskId: string, code: string): Promise<HttpResult> { return this.result(taskId, { outcome: "NEEDS_PERSON", code }); }
  failed(taskId: string, code: string): Promise<HttpResult> { return this.result(taskId, { outcome: "FAILED", code }); }
  rehearsed(taskId: string): Promise<HttpResult> { return this.result(taskId, { outcome: "REHEARSED" }); }
}

/** An Admin creates a pairing code; a fake companion exchanges it for its token (the token is shown once, here). */
export async function pairDevice(admin: TestClient, base: string, label = "QA companion"): Promise<FakeCompanion> {
  const created = body(await lk(admin).pairing(), 201, PairingCreated);
  const paired = body(await FakeCompanion.pairRaw(base, created.code, label), 200, PairResponse);
  return new FakeCompanion(base, paired.token, paired.device_id);
}
export const RANDOM_TOKEN = (): string => `stc_${randomUUID().replace(/-/g, "")}${randomUUID().replace(/-/g, "")}`;

// ---------------------------------------------------------------------------------------------------------------------
// Settings
// ---------------------------------------------------------------------------------------------------------------------

export interface SettingsOver {
  enabled?: boolean;
  limits?: Partial<LinkedinLimits>;
  window_start?: string;
  window_end?: string;
  weekdays_only?: boolean;
  timezone?: string;
  request_expiry_days?: number;
  message_wait_days_after_accept?: number;
}
/** Settings for a case: on, the day-long window (00:00 to 23:59), every day, the smallest minimum gap (2 minutes), the contract's other defaults. */
export const settingsInput = (zone: string, o: SettingsOver = {}): LinkedinSettingsInput => ({
  enabled: o.enabled ?? true,
  limits: { ...LINKEDIN_LIMIT_DEFAULTS, min_gap_minutes: 2, ...(o.limits ?? {}) },
  window_start: o.window_start ?? "00:00",
  window_end: o.window_end ?? "23:59",
  weekdays_only: o.weekdays_only ?? false,
  timezone: o.timezone ?? zone,
  request_expiry_days: o.request_expiry_days ?? 21,
  message_wait_days_after_accept: o.message_wait_days_after_accept ?? 1,
});
export async function enable(admin: TestClient, zone: string, o: SettingsOver = {}): Promise<LinkedinSettingsView> {
  return body(await lk(admin).saveSettings(settingsInput(zone, o)), 200, LinkedinSettingsView);
}

// ---------------------------------------------------------------------------------------------------------------------
// Database reads (secret key)
// ---------------------------------------------------------------------------------------------------------------------

export interface DbTask {
  id: string; org_id: string; kind: TaskKind; state: TaskState; company_id: string; contact_id: string; draft_id: string | null; draft_version: number | null; text_hash: string | null;
  follow_up_days: number | null; queued_by: string | null; queued_at: string; run_after: string | null; device_id: string | null; claimed_at: string | null; lease_expires_at: string | null;
  finished_at: string | null; attempts: number; rehearsed_at: string | null; result_code: string | null; needs_person_code: string | null; outreach_id: string | null;
}
export interface DbContact {
  id: string; org_id: string; company_id: string; name: string; profile_url: string; connection_state: ConnectionState; connection_changed_at: string | null; connection_checked_at: string | null;
  last_request_at: string | null; added_by: string | null; created_at: string;
}
export interface DbDevice { id: string; org_id: string; label: string; token_hash: string; paired_by: string | null; created_at: string; last_seen_at: string | null; revoked_at: string | null }
export interface DbPairing { id: string; org_id: string; code_hash: string; created_by: string | null; created_at: string; expires_at: string; used_at: string | null }
export interface DbSettings {
  org_id: string; enabled: boolean; message_daily: number; message_hourly: number; min_gap_minutes: number; connect_daily: number; connect_hourly: number; connect_weekly: number; check_daily: number;
  window_start: string; window_end: string; weekdays_only: boolean; timezone: string; request_expiry_days: number; message_wait_days_after_accept: number; paused: boolean; pause_reason: string | null;
  paused_at: string | null; kill_switch: boolean; updated_at: string; updated_by: string | null;
}
export interface DbOutreach { id: string; org_id: string; company_id: string; draft_id: string; channel: string; sent_on: string; sent_by: string | null; follow_up_on: string | null; campaign_id: string | null; source: string }

export const dbTasks = (h: Harness, orgId: string, extra = ""): Promise<DbTask[]> => h.readAdmin<DbTask>("linkedin_tasks", `select=*&org_id=eq.${orgId}${extra}&order=queued_at.asc,id.asc`);
export async function dbTask(h: Harness, orgId: string, id: string): Promise<DbTask> {
  const rows = await dbTasks(h, orgId, `&id=eq.${id}`);
  if (!rows[0]) throw new Error(`task ${id} not found in organization ${orgId}`);
  return rows[0];
}
export const dbContacts = (h: Harness, orgId: string, extra = ""): Promise<DbContact[]> => h.readAdmin<DbContact>("outreach_contacts", `select=*&org_id=eq.${orgId}${extra}&order=created_at.asc,id.asc`);
export async function dbContact(h: Harness, orgId: string, id: string): Promise<DbContact> {
  const rows = await dbContacts(h, orgId, `&id=eq.${id}`);
  if (!rows[0]) throw new Error(`contact ${id} not found in organization ${orgId}`);
  return rows[0];
}
export const dbDevices = (h: Harness, orgId: string): Promise<DbDevice[]> => h.readAdmin<DbDevice>("companion_devices", `select=*&org_id=eq.${orgId}&order=created_at.asc`);
export const dbPairings = (h: Harness, orgId: string): Promise<DbPairing[]> => h.readAdmin<DbPairing>("companion_pairings", `select=*&org_id=eq.${orgId}&order=created_at.asc`);
export async function dbSettings(h: Harness, orgId: string): Promise<DbSettings | null> { return (await h.readAdmin<DbSettings>("linkedin_settings", `select=*&org_id=eq.${orgId}`))[0] ?? null; }
export const dbOutreach = (h: Harness, orgId: string, extra = ""): Promise<DbOutreach[]> => h.readAdmin<DbOutreach>("outreach_messages", `select=*&org_id=eq.${orgId}${extra}&order=created_at.asc,id.asc`);
export async function dbDraft(h: Harness, orgId: string, id: string): Promise<{ id: string; state: string; version: number; company_id: string; segments: DraftSegment[] }> {
  const rows = await h.readAdmin<{ id: string; state: string; version: number; company_id: string; segments: DraftSegment[] }>("drafts", `select=id,state,version,company_id,segments&org_id=eq.${orgId}&id=eq.${id}`);
  if (!rows[0]) throw new Error(`draft ${id} not found`);
  return rows[0];
}
export const draftTextOf = async (h: Harness, orgId: string, id: string): Promise<string> => messageText((await dbDraft(h, orgId, id)).segments);
export const countOf = async (h: Harness, orgId: string, table: string, extra = ""): Promise<number> => (await h.readAdmin<{ id?: string }>(table, `select=org_id&org_id=eq.${orgId}${extra}`)).length;

/** A guarded PATCH (the harness refuses it unless it names exactly one tracked test organization). Throws on a refusal unless `allowFail`. */
export async function patchRow(h: Harness, table: string, orgId: string, id: string, patch: Record<string, unknown>, o: { extra?: string; allowFail?: boolean } = {}): Promise<HttpResult> {
  const idKey = table === "linkedin_settings" ? "" : `&id=eq.${id}`;
  const r = await h.service("PATCH", `/${table}?org_id=eq.${orgId}${idKey}${o.extra ?? ""}`, patch, "return=representation");
  if (!o.allowFail && (r.status >= 300 || !Array.isArray(r.json) || r.json.length !== 1)) throw new Error(`PATCH ${table} ${id}: HTTP ${r.status} ${r.text.slice(0, 300)}`);
  return r;
}
export const patchTask = (h: Harness, orgId: string, id: string, patch: Record<string, unknown>, o?: { extra?: string; allowFail?: boolean }) => patchRow(h, "linkedin_tasks", orgId, id, patch, o);
export const patchContactRow = (h: Harness, orgId: string, id: string, patch: Record<string, unknown>, o?: { extra?: string; allowFail?: boolean }) => patchRow(h, "outreach_contacts", orgId, id, patch, o);

// ---------------------------------------------------------------------------------------------------------------------
// Seeding
// ---------------------------------------------------------------------------------------------------------------------

/**
 * An organization with an Admin, a Reviewer and a Researcher and a saved ICP (the company rows need one). Shaped like `M5World` (the helpers of tests/support/m5.ts and cr015.ts take that), without the
 * offer: `both` is the Reviewer (this phase never uses it), `offers` is empty. Three users and one ICP save: a few seconds.
 */
export async function makeLight(h: Harness, prefix: string): Promise<M5World> {
  const ws = await makeWorkspace(h, prefix, ["admin"]);
  const reviewer = await addUser(h, ws.org, ["reviewer"]);
  const researcher = await addUser(h, ws.org, ["researcher"]);
  const icp = await saveIcp(ws.admin, richInput());
  return { h, ws, org: ws.org, admin: ws.admin, reviewer, researcher, both: reviewer, icp, offers: [], sender: "" };
}

export const newCompany = (w: M5World, o: { status?: string; name?: string } = {}) => seedCompany(w, { status: o.status, name: o.name });

/** Cancels a QUEUED or WAITING task the way the server does (the only legal move to CANCELLED), with a code of the fixed list. */
export async function forceCancel(h: Harness, orgId: string, taskId: string, code = "CANCELLED_BY_PERSON"): Promise<DbTask> {
  const r = await patchTask(h, orgId, taskId, { state: "CANCELLED", result_code: code, finished_at: new Date().toISOString() });
  return (r.json as DbTask[])[0];
}

const CONNECTION_PATHS: Record<ConnectionState, ConnectionState[]> = {
  NOT_CONNECTED: [],
  REQUEST_QUEUED: ["REQUEST_QUEUED"],
  REQUEST_PENDING: ["REQUEST_QUEUED", "REQUEST_PENDING"],
  CONNECTED: ["CONNECTED"],
  NOT_ACCEPTED: ["REQUEST_QUEUED", "REQUEST_PENDING", "NOT_ACCEPTED"],
  UNKNOWN: ["REQUEST_QUEUED", "REQUEST_PENDING", "UNKNOWN"],
};
export interface ContactOpts {
  state?: ConnectionState;
  /** The contact's name (a made-up marker by default). */
  name?: string;
  slug?: string;
  /** How long ago the connection state last changed (default one hour). */
  changedAgoMs?: number;
  /** How long ago the last request went out: default one day for a pending, not-accepted or unknown contact, none otherwise; `null` none; a number on a NOT_CONNECTED contact builds one that had a request and went back. */
  requestAgoMs?: number | null;
  /** How long ago the contact was looked at (a check); default never. */
  checkedAgoMs?: number | null;
  addedBy?: string | null;
}
export interface SeededContact { id: string; companyId: string; name: string; slug: string; url: string }

/**
 * A contact in ANY connection state, reached only by moves the database guard allows (a contact must start NOT_CONNECTED with no request; every move needs a `connection_changed_at` that is not
 * earlier than the old one; the request date only moves forward): insert, then one PATCH per step, the steps one second apart and the last one `changedAgoMs` ago.
 */
export async function seedContact(w: Pick<M5World, "h" | "org">, companyId: string, tag: string, o: ContactOpts = {}): Promise<SeededContact> {
  const h = w.h;
  const m = marker(h, tag);
  const slug = o.slug ?? m.slug;
  const url = `https://www.linkedin.com/in/${slug}`;
  const name = o.name ?? m.name;
  const row = await h.seed<{ id: string }>("outreach_contacts", { org_id: w.org.id, company_id: companyId, name, profile_url: url, ...(o.addedBy ? { added_by: o.addedBy } : {}) });
  const state = o.state ?? "NOT_CONNECTED";
  const wantsRequest = typeof o.requestAgoMs === "number";
  const steps: ConnectionState[] = state === "NOT_CONNECTED" && wantsRequest ? ["REQUEST_QUEUED", "REQUEST_PENDING", "NOT_CONNECTED"] : CONNECTION_PATHS[state];
  const requestAgo = o.requestAgoMs === undefined ? (["REQUEST_PENDING", "NOT_ACCEPTED", "UNKNOWN"].includes(state) ? DAY : null) : o.requestAgoMs;
  const last = Date.now() - (o.changedAgoMs ?? HOUR);
  for (const [i, step] of steps.entries()) {
    const patch: Record<string, unknown> = { connection_state: step, connection_changed_at: new Date(last - (steps.length - 1 - i) * SECOND).toISOString() };
    if (step === "REQUEST_PENDING" && requestAgo !== null) patch.last_request_at = isoAgo(requestAgo);
    if (i === steps.length - 1 && typeof o.checkedAgoMs === "number") patch.connection_checked_at = isoAgo(o.checkedAgoMs);
    await patchContactRow(h, w.org.id, row.id, patch);
  }
  return { id: row.id, companyId, name, slug, url };
}

/** A paired device row made directly (a task test needs a device to hold a forced claim, and has no use for the token). `revoked` makes it revoked in the one legal step. */
export async function seedDevice(w: Pick<M5World, "h" | "org">, o: { label?: string; revoked?: boolean } = {}): Promise<string> {
  const row = await w.h.seed<{ id: string }>("companion_devices", { org_id: w.org.id, label: o.label ?? `Zq device ${randomUUID().slice(0, 8)}`, token_hash: sha256(randomUUID()) });
  if (o.revoked) await patchRow(w.h, "companion_devices", w.org.id, row.id, { revoked_at: new Date().toISOString() });
  return row.id;
}

export interface SeedTask { kind: TaskKind; state?: "QUEUED" | "WAITING_FOR_CONNECTION"; companyId: string; contactId: string; draftId?: string; draftVersion?: number; textHash?: string; followUpDays?: 3 | 5 | 7 | null; queuedBy?: string | null }
export const taskRow = (w: Pick<M5World, "org">, t: SeedTask): Record<string, unknown> => ({
  org_id: w.org.id, kind: t.kind, state: t.state ?? "QUEUED", company_id: t.companyId, contact_id: t.contactId,
  ...(t.kind === "MESSAGE" ? { draft_id: t.draftId, draft_version: t.draftVersion ?? 1, text_hash: t.textHash, follow_up_days: t.followUpDays ?? null } : {}),
  queued_by: t.queuedBy ?? null,
});
/** A task row written straight through the guarded harness (the guard still checks it: the contact must be in the state the kind needs). Returns its id. */
export async function seedTask(w: Pick<M5World, "h" | "org">, t: SeedTask): Promise<string> { return (await w.h.seed<{ id: string }>("linkedin_tasks", taskRow(w, t))).id; }

/** A company with a CONNECTED contact and an APPROVED draft (version 1): everything a MESSAGE needs. `text` and `hash` are computed here from the draft's stored sentences. */
export interface Kit { companyId: string; contact: SeededContact; draftId: string; text: string; hash: string }
export async function messageKit(w: M5World, tag: string, o: { contact?: ContactOpts; companyStatus?: string } = {}): Promise<Kit> {
  const company = await newCompany(w, { status: o.companyStatus });
  const contact = await seedContact(w, company.id, tag, { state: "CONNECTED", ...(o.contact ?? {}) });
  const draftId = await seedDraftOn(w, company.id, { state: "APPROVED" });
  const text = await draftTextOf(w.h, w.org.id, draftId);
  return { companyId: company.id, contact, draftId, text, hash: sha256(text) };
}
/** An APPROVED draft whose text has exactly `chars` characters (one sentence). */
export async function seedLongDraft(w: M5World, companyId: string, chars: number, o: { state?: "APPROVED" | "DRAFT_READY"; version?: number; text?: string } = {}): Promise<string> {
  const text = o.text ?? "a".repeat(chars);
  return seedDraft(w, { companyId, subject: "A long note", segments: [{ type: "question", text, fact_ids: [] }], evidence: [], state: o.state ?? "APPROVED", version: o.version ?? 1, approvedBy: w.reviewer.user.id });
}

/**
 * Makes a QUEUED task look CLAIMED by this device in one legal move (the guard checks the device and, for a message, the contact). With `claimedAgoMs` it also gets a past `claimed_at` and
 * `attempts` (default 1): a real claim from long ago, which counts for the limits of the past (a day, a week) but not for the minimum gap of the next real claim.
 */
export async function forceClaim(h: Harness, orgId: string, taskId: string, deviceId: string, o: { claimedAgoMs?: number; attempts?: number; leaseInMs?: number } = {}): Promise<DbTask> {
  const patch: Record<string, unknown> = { state: "CLAIMED", device_id: deviceId, lease_expires_at: isoIn(o.leaseInMs ?? 5 * MINUTE), ...(o.claimedAgoMs !== undefined ? { claimed_at: isoAgo(o.claimedAgoMs), attempts: o.attempts ?? 1 } : {}) };
  const r = await patchTask(h, orgId, taskId, patch, { extra: "&state=eq.QUEUED" });
  return (r.json as DbTask[])[0];
}
/** Ends a CLAIMED task without a device result (a legal move for the guard; CLAIMED never moves to CANCELLED): COMPLETED, FAILED or NEEDS_PERSON with its code. */
export async function forceEnd(h: Harness, orgId: string, taskId: string, to: "COMPLETED" | "FAILED" | "NEEDS_PERSON", code: string): Promise<DbTask> {
  const patch: Record<string, unknown> = { state: to, finished_at: new Date().toISOString(), lease_expires_at: null, ...(to === "NEEDS_PERSON" ? { needs_person_code: code } : { result_code: code }) };
  const r = await patchTask(h, orgId, taskId, patch, { extra: "&state=eq.CLAIMED" });
  return (r.json as DbTask[])[0];
}

let pastSeq = 0;
/**
 * A claim that happened `agoMs` ago by this device and ended COMPLETED (a connection request, a message or a check), made of its own company, contact and, for a message, draft (a company holds at
 * most 10 contacts). It counts for the limits (a day, an hour, a week) and for the minimum gap exactly as a real one, and holds nothing now. Returns the task id.
 */
export async function pastClaim(w: M5World, deviceId: string, kind: TaskKind, agoMs: number): Promise<string> {
  const company = await newCompany(w);
  const tag = `pcl${(pastSeq += 1)}`;
  let id: string;
  if (kind === "CONNECT") id = await seedTask(w, { kind, companyId: company.id, contactId: (await seedContact(w, company.id, tag, { state: "REQUEST_QUEUED" })).id });
  else if (kind === "CHECK_CONNECTION") id = await seedTask(w, { kind, companyId: company.id, contactId: (await seedContact(w, company.id, tag, { state: "REQUEST_PENDING", checkedAgoMs: HOUR })).id });
  else {
    const contact = await seedContact(w, company.id, tag, { state: "CONNECTED" });
    id = await seedTask(w, { kind, companyId: company.id, contactId: contact.id, draftId: await seedDraftOn(w, company.id, { state: "APPROVED" }), textHash: sha256(tag) });
  }
  await forceClaim(w.h, w.org.id, id, deviceId, { claimedAgoMs: agoMs });
  await forceEnd(w.h, w.org.id, id, "COMPLETED", kind === "CONNECT" ? "REQUESTED" : kind === "MESSAGE" ? "DELIVERED" : "STILL_PENDING");
  return id;
}

/** Waits until the minimum gap after the organization's latest real claim has passed (plus a margin). Nothing to wait for when no task was ever claimed. */
export async function waitForGap(h: Harness, orgId: string, gapMinutes = 2): Promise<void> {
  const rows = await h.readAdmin<{ claimed_at: string }>("linkedin_tasks", `select=claimed_at&org_id=eq.${orgId}&claimed_at=not.is.null&order=claimed_at.desc&limit=1`);
  if (!rows[0]) return;
  const ms = Date.parse(rows[0].claimed_at) + gapMinutes * MINUTE + 4 * SECOND - Date.now();
  if (ms > 0) await sleep(ms);
}

// ---------------------------------------------------------------------------------------------------------------------
// Audit sweeps
// ---------------------------------------------------------------------------------------------------------------------

/** The needles that appear anywhere in the value (a row, an answer, a list of rows). */
export const leaksIn = (value: unknown, needles: readonly string[]): string[] => {
  const text = typeof value === "string" ? value : JSON.stringify(value);
  return needles.filter((n) => n.length > 0 && text.includes(n));
};
export const auditOf = async (h: Harness, orgId: string, action: string) => h.auditEvents(orgId, action);

// ---------------------------------------------------------------------------------------------------------------------
// Bookkeeping: what a run leaves behind
// ---------------------------------------------------------------------------------------------------------------------

export async function countRows(h: Harness, table: string, filter = ""): Promise<number> {
  const r = await h.service("GET", `/${table}?select=id${filter}&limit=1`, undefined, "count=exact");
  const m = /\/(\d+)$/.exec(r.headers.get("content-range") ?? "");
  if (r.status >= 300 || !m) throw new Error(`count of ${table}: HTTP ${r.status} ${r.text.slice(0, 200)}`);
  return Number(m[1]);
}
export interface Leaks { orgs: number; tasks: number; contacts: number; devices: number; pairings: number; failures: number }
/** Rows in the six places a CR-016 run writes: `test_` organizations, linkedin_tasks, outreach_contacts, companion_devices, companion_pairings, companion_pairing_failures. Compared before and after a file. */
export async function leakCounts(h: Harness): Promise<Leaks> {
  return {
    orgs: await countRows(h, "organizations", "&name=like.test_*"),
    tasks: await countRows(h, "linkedin_tasks"),
    contacts: await countRows(h, "outreach_contacts"),
    devices: await countRows(h, "companion_devices"),
    pairings: await countRows(h, "companion_pairings"),
    failures: await countRows(h, "companion_pairing_failures"),
  };
}

/**
 * Deletes EVERY row of `companion_pairing_failures`. The table holds a time per wrong pairing code and nothing else (no organization), so the harness cannot filter it by one; the coordinator asked for
 * this exact delete after a case that writes wrong codes, so that the lock-out (a time window, global to the project) is never left on. Secret key, DELETE with the one filter `id=gt.0`.
 */
export async function deletePairingFailures(): Promise<void> {
  if (!live) return;
  const res = await fetch(`${live.url}/rest/v1/companion_pairing_failures?id=gt.0`, { method: "DELETE", headers: { apikey: live.secret, Authorization: `Bearer ${live.secret}` } });
  if (res.status !== 204 && res.status !== 200) throw new Error(`could not delete companion_pairing_failures: HTTP ${res.status}`);
}

/** The direct RPC calls (secret key): the atomic claim and the pairing, as the server makes them. */
export interface ClaimRpc { p_org_id: string; p_task_id: string; p_device_id: string; p_rehearse: boolean; p_now: string; p_lease_seconds: number }
export interface RpcAnswer { ok: boolean; reason?: string; task?: DbTask; device?: DbDevice }
export const rpcClaim = (h: Harness, a: ClaimRpc): Promise<HttpResult> => h.service("POST", "/rpc/linkedin_claim_task", a);
export const rpcPair = (h: Harness, a: { p_code_hash: string; p_token_hash: string; p_label: string; p_now: string }): Promise<HttpResult> => h.service("POST", "/rpc/companion_pair_device", a);
export const rpcOf = (r: HttpResult): RpcAnswer => {
  expect(r.status, `HTTP ${r.status}: ${r.text.slice(0, 300)}`).toBe(200);
  return r.json as RpcAnswer;
};

// ---------------------------------------------------------------------------------------------------------------------
// Phase E2 and E4 (back end) additions for tests/acceptance/CR016-E04.test.ts and tests/security/rls-cr016-e2.test.ts. NOTHING ABOVE THIS LINE WAS CHANGED.
// Here: a time zone without daylight saving (a local midnight is then exactly 24 hours long), the start of a local day, a task ended at a time of the test's choosing, a company without
// an ICP (for an organization that only needs rows), and two INDEPENDENT oracles (they read the tables with the secret key and never import product code): the LinkedIn items the bell must
// show and the numbers the Home card must show.
// ---------------------------------------------------------------------------------------------------------------------

/** Zones with no daylight saving time, spread over the day (all known to the database). */
export const NO_DST_ZONES = ["UTC", "Asia/Kolkata", "Asia/Tokyo", "Asia/Dubai", "Asia/Bangkok", "Pacific/Honolulu", "Pacific/Pago_Pago", "Pacific/Kiritimati", "Etc/GMT+12"] as const;

/** A no-DST zone whose local time of day is at least `margin` minutes from midnight NOW (some zone always is: the list spans the whole day). */
export function noDstZone(margin = 90, at: Date = new Date()): string {
  for (const zone of NO_DST_ZONES) {
    const p = localParts(zone, at);
    if (p.minutes >= margin && p.minutes <= 1439 - margin) return zone;
  }
  throw new Error("no zone without daylight saving is far enough from midnight right now (impossible with 9 zones); check the clock of this machine");
}

/** The instant (ms since the epoch) at which the local day of `at` in `zone` began. Exact for a zone without daylight saving whose offset is a whole number of minutes. */
export function localDayStartMs(zone: string, at: Date = new Date()): number {
  const p = localParts(zone, at);
  return Math.floor(at.getTime() / MINUTE) * MINUTE - p.minutes * MINUTE;
}

/**
 * Ends a CLAIMED task at a time of the test's choosing (COMPLETED by default, the legal move for the guard; `finished_at` is not checked against any other time). For a case that needs a message
 * "delivered" on a given day, which no route can make: a delivery through the route is always finished now.
 */
export async function forceEndAt(h: Harness, orgId: string, taskId: string, finishedAtIso: string, code = "DELIVERED"): Promise<DbTask> {
  const r = await patchTask(h, orgId, taskId, { state: "COMPLETED", finished_at: finishedAtIso, lease_expires_at: null, result_code: code }, { extra: "&state=eq.CLAIMED" });
  return (r.json as DbTask[])[0];
}

/** A company row made directly (secret key): no ICP, no scores. For an organization that has no user to save an ICP and only needs a company for its contacts. */
export async function plainCompany(w: Pick<M5World, "h" | "org">, name: string): Promise<{ id: string; name: string }> {
  const row = await w.h.seed<{ id: string }>("companies", { org_id: w.org.id, name, domain_normalized: `${randomUUID().slice(0, 12)}.example`, country: "GB", source_of_record: "test", collected_on: "2026-11-01", status: "RESEARCHED" });
  return { id: row.id, name };
}

export type LinkedinBellItem = Extract<NotificationList["notifications"][number], { kind: "linkedin_needs_person" | "linkedin_connection_accepted" }>;
/** The two LinkedIn kinds of a bell answer, in the order the bell gave them. */
export const linkedinBellItems = (l: NotificationList): LinkedinBellItem[] =>
  l.notifications.filter((i): i is LinkedinBellItem => i.kind === "linkedin_needs_person" || i.kind === "linkedin_connection_accepted");
/** Their keys, sorted. */
export const linkedinBellKeys = (l: NotificationList): string[] => linkedinBellItems(l).map((i) => i.key).sort();

/**
 * ORACLE for the bell: the keys of the two LinkedIn kinds that an organization's bell must list, counted from the tables. A contact that is CONNECTED (its state changed inside the bell's
 * 30 days) is `linkedin_connection_accepted:<contact id>`; a task that is NEEDS_PERSON (finished inside the 30 days) is `linkedin_needs_person:<task id>`. Sorted.
 */
export async function expectedLinkedinBellKeys(h: Harness, orgId: string, at: Date = new Date()): Promise<string[]> {
  const since = at.getTime() - 30 * DAY;
  const contacts = await dbContacts(h, orgId, "&connection_state=eq.CONNECTED");
  const tasks = await dbTasks(h, orgId, "&state=eq.NEEDS_PERSON");
  return [
    ...contacts.filter((c) => c.connection_changed_at !== null && Date.parse(c.connection_changed_at) >= since).map((c) => `linkedin_connection_accepted:${c.id}`),
    ...tasks.filter((t) => t.finished_at !== null && Date.parse(t.finished_at) >= since).map((t) => `linkedin_needs_person:${t.id}`),
  ].sort();
}

/** The `linkedin` object of the Home summary, as an oracle computes it. */
export interface HomeOracle {
  enabled: boolean;
  paused: boolean;
  kill_switch: boolean;
  requested_companies: number;
  connected_companies: number;
  waiting_tasks: number;
  needs_person_tasks: number;
  delivered_today: number;
}
/**
 * ORACLE for the Home card (lib/contracts/linkedin.ts `LinkedinHomeNumbers`), counted from the tables: the switches from the settings row (off, not paused, not stopped when there is none), the
 * companies that have a contact with a request date (once each), the companies that have a CONNECTED contact (once each), the tasks QUEUED or WAITING_FOR_CONNECTION, the tasks NEEDS_PERSON, and
 * the MESSAGE tasks COMPLETED whose finish time is on today's calendar date in the settings time zone (UTC when there is no row).
 */
export async function expectedHome(h: Harness, orgId: string, at: Date = new Date()): Promise<HomeOracle> {
  const settings = await dbSettings(h, orgId);
  const zone = settings?.timezone ?? "UTC";
  const today = localParts(zone, at).date;
  const contacts = await dbContacts(h, orgId);
  const tasks = await dbTasks(h, orgId);
  return {
    enabled: settings?.enabled ?? false,
    paused: settings?.paused ?? false,
    kill_switch: settings?.kill_switch ?? false,
    requested_companies: new Set(contacts.filter((c) => c.last_request_at !== null).map((c) => c.company_id)).size,
    connected_companies: new Set(contacts.filter((c) => c.connection_state === "CONNECTED").map((c) => c.company_id)).size,
    waiting_tasks: tasks.filter((t) => t.state === "QUEUED" || t.state === "WAITING_FOR_CONNECTION").length,
    needs_person_tasks: tasks.filter((t) => t.state === "NEEDS_PERSON").length,
    delivered_today: tasks.filter((t) => t.kind === "MESSAGE" && t.state === "COMPLETED" && t.finished_at !== null && localParts(zone, new Date(t.finished_at)).date === today).length,
  };
}
