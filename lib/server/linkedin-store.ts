/**
 * CR-016 phase E1, the LinkedIn companion: the store methods (the port, the Supabase implementation and the in-memory test implementation). Registered with one line each in store.ts
 * (the port), supabase-store.ts and fake-store.ts, like campaign-store.ts. Tables: outreach_contacts, companion_devices, companion_pairings, companion_pairing_failures,
 * linkedin_settings and linkedin_tasks (migrations 20261215150000 and 20261215170000, NOT APPLIED until the owner says yes).
 *
 * Users never read or write these tables (RLS on, no policy): EVERY method uses the service role and filters by the verified organization id (ERR-CO-025). The two exceptions are
 * named: `findDeviceByTokenHash` and `completePairing` start from a secret (a device token or a one-time code), not from an organization, because they are how a device finds out
 * which organization it belongs to. Nothing here reads or stores a LinkedIn cookie, a password or a session: a token or a code is stored as its SHA-256 only.
 *
 * Two operations are a single database function (RPC), because the REST client cannot do them in one transaction:
 *   - `claimTask`      locks the settings row FOR UPDATE and checks the limits again, so two devices can never exceed a limit together (E1.4)
 *   - `completePairing` counts the wrong codes, uses the code once and creates the device in one step (E1.2)
 * The in-memory half does the same in one synchronous step with the same pure rules (lib/domain/linkedin.ts), so the service tests prove the real logic. Reads that can exceed
 * PostgREST's 1,000-row page go through `fetchAll`; reads by a list of ids are cut into pieces of 100.
 *
 * Nothing here puts a contact's name or profile link, a message text, a token or a code into an error, a log line or an audit row: failures log the database error CODE only.
 *
 * CR-018 phases F2 to F4 (migrations 20261217*_be_cr018_*, NOT APPLIED): a task of the kind FIND_CONTACTS has no contact (`contact_id` is null: it is about a company); a contact may be found by the
 * companion's people search (`source` 'companion_search', `added_by` null); a contact carries `do_not_contact`, `thread_closed_at` and `reply_checked_at` (the reply flow of F3); the settings carry
 * three more limits (`search_daily`, `search_hourly`, `reply_check_daily`). The claim function counts them per kind, like the service.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  CONNECTION_STATES,
  LINKEDIN_CONTACTS_PER_COMPANY_MAX,
  LINKEDIN_LIMIT_DEFAULTS,
  PAUSE_REASONS,
  TASK_KINDS,
  TASK_STATES,
  TASK_TRANSITIONS,
  type ConnectionState,
  type LinkedinSettingsInput,
  type NoTaskReason,
  type PauseReason,
  type TaskKind,
  type TaskState,
} from "@/lib/contracts";
import { isApprovedDraft } from "@/lib/domain/draft-linkedin";
import {
  contactGuardAllows,
  effectiveSettings,
  isFinalTask,
  claimBlockReason,
  maxClaims,
  PAIRING_FAILURE_LIMIT,
  PAIRING_FAILURE_WINDOW_MINUTES,
  type ClaimEvent,
  type ContactRow,
  type ContactSource,
  type DeviceRow,
  type LinkedinHomeCounts,
  type NewContact,
  type NewTask,
  type SettingsRow,
  type TaskRow,
} from "@/lib/domain/linkedin";
import { ApiError } from "./errors";
import type { FakeStore } from "./fake-store";

// ---------------------------------------------------------------------------------------------------------------------
// The port
// ---------------------------------------------------------------------------------------------------------------------

export type InsertContactResult = { ok: true; row: ContactRow } | { ok: false; reason: "duplicate" | "limit" };
export type InsertTaskResult = { ok: true; row: TaskRow } | { ok: false; reason: "duplicate" | "refused" };

/** The columns a state change of a task may set at the same time (the state itself is the `to` of `transitionTask`). */
export interface TaskPatch {
  run_after?: string | null;
  device_id?: string | null;
  claimed_at?: string | null;
  lease_expires_at?: string | null;
  finished_at?: string | null;
  attempts?: number;
  rehearsed_at?: string | null;
  result_code?: string | null;
  needs_person_code?: string | null;
  outreach_id?: string | null;
}

/** What a person may change on a contact, and what the server stamps. `connection_state` is moved only by `moveConnection`. */
export interface ContactPatchRow {
  name?: string;
  profile_url?: string;
  connection_checked_at?: string | null;
  last_request_at?: string | null;
}

/**
 * The answer of the atomic claim. `DISABLED`, `KILL_SWITCH`, `PAUSED`, `DEVICE_BUSY`, `DAILY_LIMIT`, `HOURLY_LIMIT` and `MIN_GAP` are the reasons the database found under the lock;
 * `TASK_TAKEN` is another device (or a cancel) getting the task first; `DEVICE_REVOKED` is a device revoked while the call was running.
 */
export type ClaimOutcome = { ok: true; row: TaskRow } | { ok: false; reason: Extract<NoTaskReason, "DISABLED" | "KILL_SWITCH" | "PAUSED" | "DEVICE_BUSY" | "DAILY_LIMIT" | "HOURLY_LIMIT" | "MIN_GAP"> | "TASK_TAKEN" | "DEVICE_REVOKED" };

export type PairResult = { ok: true; device: DeviceRow } | { ok: false };

export interface LinkedinStore {
  // ----- settings (one row per organization; no row means the defaults, switched off) -----
  getLinkedinSettings(orgId: string): Promise<SettingsRow | null>;
  /** Saves what an Admin may change (creates the row when there is none). Pause and kill switch are left alone. */
  saveLinkedinSettings(orgId: string, input: LinkedinSettingsInput, by: string, at: string): Promise<SettingsRow>;
  /** Pause (`reason` set) or resume (`reason` null). Creates the row when there is none. */
  setLinkedinPause(orgId: string, pause: { reason: PauseReason } | null, by: string | null, at: string): Promise<SettingsRow>;
  /** Compare-and-set: pauses only while the organization is not paused. False when it already is (the first reason stays), or has no settings row. */
  pauseLinkedinIfRunning(orgId: string, reason: PauseReason, at: string): Promise<boolean>;
  setLinkedinKillSwitch(orgId: string, on: boolean, by: string, at: string): Promise<SettingsRow>;

  // ----- devices and pairing -----
  /** A new one-time code (stored as its hash). Pairings that are used or ran out more than a day ago are removed at the same time. */
  insertPairing(orgId: string, p: { id: string; code_hash: string; created_by: string; created_at: string; expires_at: string }): Promise<void>;
  /**
   * Atomic: counts the wrong codes of the last PAIRING_FAILURE_WINDOW_MINUTES (PAIRING_FAILURE_LIMIT of them refuse everything), uses the code once (it must be unused and not expired) and
   * creates the device with the token's hash. `{ ok: false }` for a wrong, used, expired or locked-out code: the caller cannot tell which.
   */
  completePairing(a: { codeHash: string; tokenHash: string; label: string; at: string }): Promise<PairResult>;
  listDevices(orgId: string): Promise<DeviceRow[]>;
  getDevice(orgId: string, id: string): Promise<DeviceRow | null>;
  /** Compare-and-set: revokes a device that is not revoked yet. Null when it is not in the organization or was revoked already. */
  revokeDevice(orgId: string, id: string, at: string): Promise<DeviceRow | null>;
  /** The device whose token has this SHA-256 (revoked ones too: the caller refuses them). Starts from the secret, not from an organization. */
  findDeviceByTokenHash(tokenHash: string): Promise<DeviceRow | null>;
  touchDevice(orgId: string, id: string, at: string): Promise<void>;
  countActiveDevices(orgId: string): Promise<number>;
  /** Offboarding (M5b-I24): revokes, in one statement, every device that this person paired and that is not revoked yet. The ids revoked (none: an empty list). */
  revokeDevicesPairedBy(orgId: string, userId: string, at: string): Promise<string[]>;
  /**
   * Offboarding (M5b-I24): removes every pairing code this person created that is still usable (unused and not expired at `at`), so a code they showed on screen can no longer be redeemed.
   * Used and expired codes are left (they cannot be redeemed; the next insertPairing clears the old ones). The number removed. The row is deleted, not marked used: the table's checks tie a
   * used time between the creation and the expiry, and a delete has no such edge to trip over; a redeemed-after-removal attempt then looks like any wrong code.
   */
  expirePairingsCreatedBy(orgId: string, userId: string, at: string): Promise<number>;

  // ----- contacts (personal data: a name and a profile link a person typed in) -----
  /** The company's contacts, oldest first. */
  listContacts(orgId: string, companyId: string): Promise<ContactRow[]>;
  getContact(orgId: string, id: string): Promise<ContactRow | null>;
  getContacts(orgId: string, ids: readonly string[]): Promise<ContactRow[]>;
  /** `duplicate`: the same profile link is saved for this company already. `limit`: the company has LINKEDIN_CONTACTS_PER_COMPANY_MAX contacts. */
  insertContact(orgId: string, c: NewContact): Promise<InsertContactResult>;
  /** Null when the contact is not in the organization; `duplicate` is reported as a thrown 409 by the service through the unique index. */
  updateContact(orgId: string, id: string, patch: ContactPatchRow): Promise<ContactRow | { duplicate: true } | null>;
  /**
   * Compare-and-set on the connection state: moves `from` to `to` (a move the database guard allows) and stamps `connection_changed_at`. Null when the contact is not in the organization
   * or is no longer in `from`. A change of the profile link resets the state through `resetConnection`, not here.
   */
  /**
   * Compare-and-set on the state: null when the contact is not in `from` any more. `only` adds the second half of the compare: the move happens only when the contact's `connection_changed_at` is
   * still this value (null: still never set), so a contact that changed and came back to the same state meanwhile (a new check, a person's correction) is not moved on a stale reading.
   */
  moveConnection(
    orgId: string,
    id: string,
    from: ConnectionState,
    to: ConnectionState,
    patch: { changed_at: string; checked_at?: string | null; last_request_at?: string | null },
    only?: { changed_at: string | null },
  ): Promise<ContactRow | null>;
  /** Another person: a new profile link, state NOT_CONNECTED, no request date. Used by the PATCH of a link only. */
  resetConnection(orgId: string, id: string, patch: { profile_url: string; name?: string }, at: string): Promise<ContactRow | { duplicate: true } | null>;
  deleteContact(orgId: string, id: string): Promise<boolean>;
  /** Contacts of the organization in these states, oldest request first, at most `limit`. */
  listContactsInStates(orgId: string, states: readonly ConnectionState[], limit: number): Promise<ContactRow[]>;
  /**
   * CR-018 F3: stamps `reply_checked_at` (a conversation read finished for this contact). The server only: a person has no way to set it. False when the contact is not in the organization.
   * (`do_not_contact` and `thread_closed_at` are written by the reply store, `closeThread` and `markContactDoNotContact`.)
   */
  markReplyChecked(orgId: string, contactId: string, at: string): Promise<boolean>;
  contactCounts(orgId: string): Promise<{ total: number; connected: number; pending: number }>;

  // ----- tasks -----
  /** `duplicate`: a unique index refused it (the draft, the contact or the device already has an active task). `refused`: the database guard refused it. */
  insertTask(orgId: string, t: NewTask): Promise<InsertTaskResult>;
  getTask(orgId: string, id: string): Promise<TaskRow | null>;
  /** The organization's tasks for one list filter: `active` oldest first, the others newest first; at most `limit`, with the full `total`. */
  listTasks(orgId: string, filter: "active" | "finished" | "all", limit: number): Promise<{ rows: TaskRow[]; total: number }>;
  /** Tasks in these states, oldest queued first, at most `limit`. */
  listTasksInStates(orgId: string, states: readonly TaskState[], limit: number): Promise<TaskRow[]>;
  listTasksOfContact(orgId: string, contactId: string, states: readonly TaskState[]): Promise<TaskRow[]>;
  /**
   * CR-018 F2: the FIND_CONTACTS tasks of these companies, in any state, newest queued first (a company has few: one a month at most). The people step and the queue rule read it (one live search per
   * company; no new search by the system within FIND_RETRY_DAYS of a finished one). Ids only: a task row carries no card and no name.
   */
  listFindTasksOfCompanies(orgId: string, companyIds: readonly string[]): Promise<TaskRow[]>;
  /**
   * CR-018 F2: the organization's FIND_CONTACTS tasks that are live (QUEUED or CLAIMED) or finished at or after `sinceIso`, newest queued first. One read for the whole organization (a month of searches
   * is a few hundred rows at most), so the people step can leave out every company that was searched lately without asking company by company.
   */
  listRecentFindTasks(orgId: string, sinceIso: string): Promise<TaskRow[]>;
  /** The tasks of one draft in these states, oldest queued first (a draft has few tasks: it is queued, cancelled and queued again by a person). */
  listTasksOfDraft(orgId: string, draftId: string, states: readonly TaskState[]): Promise<TaskRow[]>;
  /** Offboarding (M5b-I24): the tasks this person queued that are in these states, oldest first, at most `limit`. */
  listTasksQueuedBy(orgId: string, userId: string | null, states: readonly TaskState[], limit: number, kinds?: readonly TaskKind[]): Promise<TaskRow[]>;
  /** The CLAIMED task of this device, or null. */
  getClaimedTaskOfDevice(orgId: string, deviceId: string): Promise<TaskRow | null>;
  /**
   * Compare-and-set: moves the task to `to` (a move the database guard allows) only while it is in one of `from`, and sets the patch. Null when it is not. `heldBy`: the move also needs the task to
   * be held by this device (`device_id` is part of the predicate). A transition that comes from a device's result passes it, so a task that went to another device in between is never changed by
   * a stale answer; a person's cancel and the waiting-message release have no device and leave it out.
   */
  transitionTask(orgId: string, id: string, from: readonly TaskState[], to: TaskState, patch?: TaskPatch, heldBy?: string): Promise<TaskRow | null>;
  /** The atomic claim of ONE queued task for a device (see `ClaimOutcome`). The lease runs `leaseSeconds` from `at`. A rehearsal marks the task but counts nothing. */
  claimTask(a: { orgId: string; taskId: string; deviceId: string; rehearse: boolean; at: string; leaseSeconds: number }): Promise<ClaimOutcome>;
  /** The real claims since this time (a rehearsal is never one), as kind and time only. */
  listClaimEvents(orgId: string, sinceIso: string): Promise<ClaimEvent[]>;
  taskCounts(orgId: string): Promise<{ queued: number; waiting: number; claimed: number; needs_person: number }>;
  /** The states of the tasks a device worked on that finished most recently (COMPLETED, FAILED or NEEDS_PERSON), newest first. The three-failures-in-a-row rule reads it. */
  recentWorkedStates(orgId: string, limit: number): Promise<TaskState[]>;

  // ----- Home numbers (CR-016 phase E2): counts only, never a row -----
  /**
   * The numbers of the Home card (see `LinkedinHomeCounts`). `dayStartIso` (inclusive) and `dayEndIso` (exclusive) are the calendar day of the organization's settings time zone: the MESSAGE tasks
   * COMPLETED with a finish time inside it are `delivered_today`. Companies are counted once however many contacts they have. No name, no link, no text is read.
   */
  linkedinHomeCounts(orgId: string, dayStartIso: string, dayEndIso: string): Promise<LinkedinHomeCounts>;
}

// ---------------------------------------------------------------------------------------------------------------------
// Rows
// ---------------------------------------------------------------------------------------------------------------------

type Row = Record<string, unknown>;
const text = (v: unknown): string | null => (typeof v === "string" ? v : null);
const int = (v: unknown, fallback = 0): number => (typeof v === "number" && Number.isFinite(v) ? v : fallback);
const CONTACT_SOURCES: readonly ContactSource[] = ["person", "companion_search"];
const oneOf = <T extends string>(list: readonly T[], v: unknown, fallback: T): T => ((list as readonly unknown[]).includes(v) ? (v as T) : fallback);

export function contactRowOf(r: Row): ContactRow {
  return {
    id: r.id as string,
    company_id: r.company_id as string,
    name: r.name as string,
    profile_url: r.profile_url as string,
    connection_state: oneOf(CONNECTION_STATES, r.connection_state, "UNKNOWN"),
    connection_changed_at: text(r.connection_changed_at),
    connection_checked_at: text(r.connection_checked_at),
    last_request_at: text(r.last_request_at),
    added_by: text(r.added_by),
    source: oneOf(CONTACT_SOURCES, r.source, "person"),
    do_not_contact: r.do_not_contact === true,
    thread_closed_at: text(r.thread_closed_at),
    reply_checked_at: text(r.reply_checked_at),
    created_at: r.created_at as string,
  };
}

export function deviceRowOf(r: Row): DeviceRow {
  return {
    id: r.id as string,
    org_id: r.org_id as string,
    label: r.label as string,
    paired_by: text(r.paired_by),
    created_at: r.created_at as string,
    last_seen_at: text(r.last_seen_at),
    revoked_at: text(r.revoked_at),
  };
}

export function taskRowOf(r: Row): TaskRow {
  const days = r.follow_up_days === 3 || r.follow_up_days === 5 || r.follow_up_days === 7 ? r.follow_up_days : null;
  return {
    id: r.id as string,
    kind: oneOf(TASK_KINDS, r.kind, "CHECK_CONNECTION"),
    state: oneOf(TASK_STATES, r.state, "CANCELLED"),
    company_id: r.company_id as string,
    contact_id: text(r.contact_id), // null for a FIND_CONTACTS task
    draft_id: text(r.draft_id),
    draft_version: typeof r.draft_version === "number" ? r.draft_version : null,
    text_hash: text(r.text_hash),
    follow_up_days: days,
    queued_by: text(r.queued_by),
    queued_at: r.queued_at as string,
    run_after: text(r.run_after),
    device_id: text(r.device_id),
    claimed_at: text(r.claimed_at),
    lease_expires_at: text(r.lease_expires_at),
    finished_at: text(r.finished_at),
    attempts: int(r.attempts),
    rehearsed_at: text(r.rehearsed_at),
    result_code: text(r.result_code),
    needs_person_code: text(r.needs_person_code),
    outreach_id: text(r.outreach_id),
  };
}

const SETTINGS_COLUMNS =
  "org_id, enabled, message_daily, message_hourly, min_gap_minutes, connect_daily, connect_hourly, connect_weekly, check_daily, search_daily, search_hourly, reply_check_daily, window_start, window_end, weekdays_only, timezone, request_expiry_days, message_wait_days_after_accept, paused, pause_reason, paused_at, kill_switch, updated_at, updated_by";
const CONTACT_COLUMNS =
  "id, company_id, name, profile_url, connection_state, connection_changed_at, connection_checked_at, last_request_at, added_by, source, do_not_contact, thread_closed_at, reply_checked_at, created_at";
const DEVICE_COLUMNS = "id, org_id, label, paired_by, created_at, last_seen_at, revoked_at";
export const TASK_COLUMNS =
  "id, kind, state, company_id, contact_id, draft_id, draft_version, text_hash, follow_up_days, queued_by, queued_at, run_after, device_id, claimed_at, lease_expires_at, finished_at, attempts, rehearsed_at, result_code, needs_person_code, outreach_id";

export function settingsRowOf(r: Row): SettingsRow {
  const d = LINKEDIN_LIMIT_DEFAULTS;
  return {
    enabled: r.enabled === true,
    limits: {
      message_daily: int(r.message_daily, d.message_daily),
      message_hourly: int(r.message_hourly, d.message_hourly),
      min_gap_minutes: int(r.min_gap_minutes, d.min_gap_minutes),
      connect_daily: int(r.connect_daily, d.connect_daily),
      connect_hourly: int(r.connect_hourly, d.connect_hourly),
      connect_weekly: int(r.connect_weekly, d.connect_weekly),
      check_daily: int(r.check_daily, d.check_daily),
      // CR-018: a row written before the columns exist (or a database not migrated yet) reads as the contract's defaults
      search_daily: int(r.search_daily, d.search_daily),
      search_hourly: int(r.search_hourly, d.search_hourly),
      reply_check_daily: int(r.reply_check_daily, d.reply_check_daily),
    },
    window_start: (text(r.window_start) ?? "08:00").slice(0, 5),
    window_end: (text(r.window_end) ?? "18:00").slice(0, 5),
    weekdays_only: r.weekdays_only !== false,
    timezone: text(r.timezone) ?? "UTC",
    request_expiry_days: int(r.request_expiry_days, 21),
    message_wait_days_after_accept: int(r.message_wait_days_after_accept, 1),
    paused: r.paused === true,
    pause_reason: (PAUSE_REASONS as readonly unknown[]).includes(r.pause_reason) ? (r.pause_reason as PauseReason) : null,
    paused_at: text(r.paused_at),
    kill_switch: r.kill_switch === true,
    updated_at: (text(r.updated_at) ?? new Date(0).toISOString()) as string,
    updated_by: text(r.updated_by),
  };
}

/** A limit the input leaves out is not written: the saved value (or the column default of a new row) stays. */
const optionalLimits = (l: LinkedinSettingsInput["limits"]): Row => {
  const out: Row = {};
  if (l.search_daily !== undefined) out.search_daily = l.search_daily;
  if (l.search_hourly !== undefined) out.search_hourly = l.search_hourly;
  if (l.reply_check_daily !== undefined) out.reply_check_daily = l.reply_check_daily;
  return out;
};

const settingsColumnsOf = (i: LinkedinSettingsInput): Row => ({
  ...optionalLimits(i.limits),
  enabled: i.enabled,
  message_daily: i.limits.message_daily,
  message_hourly: i.limits.message_hourly,
  min_gap_minutes: i.limits.min_gap_minutes,
  connect_daily: i.limits.connect_daily,
  connect_hourly: i.limits.connect_hourly,
  connect_weekly: i.limits.connect_weekly,
  check_daily: i.limits.check_daily,
  window_start: i.window_start,
  window_end: i.window_end,
  weekdays_only: i.weekdays_only,
  timezone: i.timezone,
  request_expiry_days: i.request_expiry_days,
  message_wait_days_after_accept: i.message_wait_days_after_accept,
});

const UNIQUE_VIOLATION = "23505";
const CHECK_VIOLATION = "23514";
const IDS_PER_QUERY = 100;
const FINAL_STATES: readonly TaskState[] = ["COMPLETED", "FAILED", "CANCELLED", "NEEDS_PERSON"];
const ACTIVE_STATES: readonly TaskState[] = ["QUEUED", "WAITING_FOR_CONNECTION", "CLAIMED"];

const pieces = <T>(items: readonly T[], size = IDS_PER_QUERY): T[][] => {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
};

const timezoneProblem = (): ApiError => new ApiError("VALIDATION_FAILED", "Some fields are missing or invalid.", { timezone: "Choose a time zone like Europe/London." });

type DbError = { code?: string; message?: string } | null;
type DbResult<T> = PromiseLike<{ data: T[] | null; error: DbError }>;

interface SupabaseDeps {
  db: () => SupabaseClient;
  fail: (where: string, error: DbError) => never;
  fetchAll: <T>(where: string, build: (from: number, to: number) => DbResult<T>) => Promise<T[]>;
}

// ---------------------------------------------------------------------------------------------------------------------
// The Supabase half. Service role, every query filtered by the verified organization id.
// ---------------------------------------------------------------------------------------------------------------------

export function createLinkedinMethods({ db, fail, fetchAll }: SupabaseDeps): LinkedinStore {
  const upsertSettings = async (orgId: string, columns: Row, where: string): Promise<SettingsRow> => {
    const { data, error } = await db().from("linkedin_settings").upsert({ org_id: orgId, ...columns }, { onConflict: "org_id" }).select(SETTINGS_COLUMNS).single();
    if (error) {
      if (error.code === CHECK_VIOLATION && /time zone/i.test(error.message ?? "")) throw timezoneProblem(); // the guard refuses a zone the database does not know; every other number was checked by the schema
      fail(where, error);
    }
    return settingsRowOf(data as Row);
  };

  const contactUpdate = async (orgId: string, id: string, columns: Row, where: string): Promise<ContactRow | { duplicate: true } | null> => {
    const { data, error } = await db().from("outreach_contacts").update(columns).eq("org_id", orgId).eq("id", id).select(CONTACT_COLUMNS).maybeSingle();
    if (error) {
      if (error.code === UNIQUE_VIOLATION) return { duplicate: true };
      fail(where, error);
    }
    return data ? contactRowOf(data) : null;
  };

  return {
    async getLinkedinSettings(orgId) {
      const { data, error } = await db().from("linkedin_settings").select(SETTINGS_COLUMNS).eq("org_id", orgId).maybeSingle();
      if (error) fail("getLinkedinSettings", error);
      return data ? settingsRowOf(data) : null;
    },

    async saveLinkedinSettings(orgId, input, by, at) {
      return upsertSettings(orgId, { ...settingsColumnsOf(input), updated_at: at, updated_by: by }, "saveLinkedinSettings");
    },

    async setLinkedinPause(orgId, pause, by, at) {
      return upsertSettings(orgId, { paused: pause !== null, pause_reason: pause?.reason ?? null, paused_at: pause ? at : null, updated_at: at, updated_by: by }, "setLinkedinPause");
    },

    async pauseLinkedinIfRunning(orgId, reason, at) {
      const { data, error } = await db().from("linkedin_settings").update({ paused: true, pause_reason: reason, paused_at: at, updated_at: at }).eq("org_id", orgId).eq("paused", false).select("org_id").maybeSingle();
      if (error) fail("pauseLinkedinIfRunning", error);
      return data !== null;
    },

    async setLinkedinKillSwitch(orgId, on, by, at) {
      return upsertSettings(orgId, { kill_switch: on, updated_at: at, updated_by: by }, "setLinkedinKillSwitch");
    },

    async insertPairing(orgId, p) {
      const { error: cleanup } = await db().from("companion_pairings").delete().eq("org_id", orgId).lt("expires_at", new Date(Date.parse(p.created_at) - 24 * 3_600_000).toISOString());
      if (cleanup) fail("insertPairing.cleanup", cleanup);
      const { error } = await db().from("companion_pairings").insert({ id: p.id, org_id: orgId, code_hash: p.code_hash, created_by: p.created_by, created_at: p.created_at, expires_at: p.expires_at });
      if (error) fail("insertPairing", error);
    },

    async completePairing(a) {
      const { data, error } = await db().rpc("companion_pair_device", { p_code_hash: a.codeHash, p_token_hash: a.tokenHash, p_label: a.label, p_now: a.at });
      if (error) fail("completePairing", error);
      const answer = data as { ok?: boolean; device?: Row } | null;
      return answer?.ok === true && answer.device ? { ok: true, device: deviceRowOf(answer.device) } : { ok: false };
    },

    async listDevices(orgId) {
      const { data, error } = await db().from("companion_devices").select(DEVICE_COLUMNS).eq("org_id", orgId).order("created_at", { ascending: false }).order("id", { ascending: false }).limit(200);
      if (error) fail("listDevices", error);
      return (data ?? []).map(deviceRowOf);
    },

    async getDevice(orgId, id) {
      const { data, error } = await db().from("companion_devices").select(DEVICE_COLUMNS).eq("org_id", orgId).eq("id", id).maybeSingle();
      if (error) fail("getDevice", error);
      return data ? deviceRowOf(data) : null;
    },

    async revokeDevice(orgId, id, at) {
      const { data, error } = await db().from("companion_devices").update({ revoked_at: at }).eq("org_id", orgId).eq("id", id).is("revoked_at", null).select(DEVICE_COLUMNS).maybeSingle();
      if (error) fail("revokeDevice", error);
      return data ? deviceRowOf(data) : null;
    },

    async findDeviceByTokenHash(tokenHash) {
      const { data, error } = await db().from("companion_devices").select(DEVICE_COLUMNS).eq("token_hash", tokenHash).maybeSingle();
      if (error) fail("findDeviceByTokenHash", error);
      return data ? deviceRowOf(data) : null;
    },

    async touchDevice(orgId, id, at) {
      const { error } = await db().from("companion_devices").update({ last_seen_at: at }).eq("org_id", orgId).eq("id", id);
      if (error) fail("touchDevice", error);
    },

    async countActiveDevices(orgId) {
      const { count, error } = await db().from("companion_devices").select("id", { count: "exact", head: true }).eq("org_id", orgId).is("revoked_at", null);
      if (error) fail("countActiveDevices", error);
      return count ?? 0;
    },

    async revokeDevicesPairedBy(orgId, userId, at) {
      const { data, error } = await db().from("companion_devices").update({ revoked_at: at }).eq("org_id", orgId).eq("paired_by", userId).is("revoked_at", null).select("id");
      if (error) fail("revokeDevicesPairedBy", error);
      return (data ?? []).map((r) => (r as Row).id as string);
    },

    async expirePairingsCreatedBy(orgId, userId, at) {
      const { data, error } = await db().from("companion_pairings").delete().eq("org_id", orgId).eq("created_by", userId).is("used_at", null).gt("expires_at", at).select("id");
      if (error) fail("expirePairingsCreatedBy", error);
      return (data ?? []).length;
    },

    async listContacts(orgId, companyId) {
      const { data, error } = await db().from("outreach_contacts").select(CONTACT_COLUMNS).eq("org_id", orgId).eq("company_id", companyId).order("created_at", { ascending: true }).order("id", { ascending: true }).limit(LINKEDIN_CONTACTS_PER_COMPANY_MAX + 5);
      if (error) fail("listContacts", error);
      return (data ?? []).map(contactRowOf);
    },

    async getContact(orgId, id) {
      const { data, error } = await db().from("outreach_contacts").select(CONTACT_COLUMNS).eq("org_id", orgId).eq("id", id).maybeSingle();
      if (error) fail("getContact", error);
      return data ? contactRowOf(data) : null;
    },

    async getContacts(orgId, ids) {
      const out: ContactRow[] = [];
      for (const part of pieces([...new Set(ids)])) {
        const { data, error } = await db().from("outreach_contacts").select(CONTACT_COLUMNS).eq("org_id", orgId).in("id", part);
        if (error) fail("getContacts", error);
        out.push(...(data ?? []).map(contactRowOf));
      }
      return out;
    },

    async insertContact(orgId, c) {
      const { data, error } = await db()
        .from("outreach_contacts")
        .insert({ id: c.id, org_id: orgId, company_id: c.company_id, name: c.name, profile_url: c.profile_url, added_by: c.added_by, source: c.source ?? "person" })
        .select(CONTACT_COLUMNS)
        .single();
      if (error) {
        if (error.code === UNIQUE_VIOLATION) return { ok: false, reason: "duplicate" };
        if (error.code === CHECK_VIOLATION && /at most \d+ contacts/i.test(error.message ?? "")) return { ok: false, reason: "limit" }; // the guard's own sentence: another request filled the company first
        fail("insertContact", error);
      }
      return { ok: true, row: contactRowOf(data as Row) };
    },

    async updateContact(orgId, id, patch) {
      return contactUpdate(orgId, id, { ...patch }, "updateContact");
    },

    async moveConnection(orgId, id, from, to, patch, only) {
      const columns: Row = { connection_state: to, connection_changed_at: patch.changed_at };
      if (patch.checked_at !== undefined) columns.connection_checked_at = patch.checked_at;
      if (patch.last_request_at !== undefined) columns.last_request_at = patch.last_request_at;
      let query = db().from("outreach_contacts").update(columns).eq("org_id", orgId).eq("id", id).eq("connection_state", from);
      if (only) {
        // the stored time can carry microseconds that a JavaScript date cuts to milliseconds: compare with the whole millisecond, not with one instant
        query = only.changed_at === null ? query.is("connection_changed_at", null) : query.gte("connection_changed_at", only.changed_at).lt("connection_changed_at", new Date(Date.parse(only.changed_at) + 1).toISOString());
      }
      const { data, error } = await query.select(CONTACT_COLUMNS).maybeSingle();
      if (error) fail("moveConnection", error);
      return data ? contactRowOf(data) : null;
    },

    async resetConnection(orgId, id, patch, at) {
      // another person: the conversation of the old one is not theirs (CR-018: no closed thread, no earlier read)
      return contactUpdate(orgId, id, { ...patch, connection_state: "NOT_CONNECTED", connection_changed_at: at, connection_checked_at: null, last_request_at: null, thread_closed_at: null, reply_checked_at: null }, "resetConnection");
    },

    async deleteContact(orgId, id) {
      const { data, error } = await db().from("outreach_contacts").delete().eq("org_id", orgId).eq("id", id).select("id").maybeSingle();
      if (error) fail("deleteContact", error);
      return data !== null;
    },

    async listContactsInStates(orgId, states, limit) {
      const { data, error } = await db()
        .from("outreach_contacts")
        .select(CONTACT_COLUMNS)
        .eq("org_id", orgId)
        .in("connection_state", [...states])
        .order("last_request_at", { ascending: true, nullsFirst: true })
        .order("id", { ascending: true })
        .limit(limit);
      if (error) fail("listContactsInStates", error);
      return (data ?? []).map(contactRowOf);
    },

    async contactCounts(orgId) {
      const rows = await fetchAll<Row>("contactCounts", (from, to) => db().from("outreach_contacts").select("id, connection_state").eq("org_id", orgId).order("id", { ascending: true }).range(from, to) as unknown as DbResult<Row>);
      return { total: rows.length, connected: rows.filter((r) => r.connection_state === "CONNECTED").length, pending: rows.filter((r) => r.connection_state === "REQUEST_PENDING").length };
    },

    async markReplyChecked(orgId, contactId, at) {
      const { data, error } = await db().from("outreach_contacts").update({ reply_checked_at: at }).eq("org_id", orgId).eq("id", contactId).select("id").maybeSingle();
      if (error) fail("markReplyChecked", error);
      return data !== null;
    },

    async insertTask(orgId, t) {
      const { data, error } = await db()
        .from("linkedin_tasks")
        .insert({
          id: t.id,
          org_id: orgId,
          kind: t.kind,
          state: t.state,
          company_id: t.company_id,
          contact_id: t.contact_id,
          draft_id: t.draft_id,
          draft_version: t.draft_version,
          text_hash: t.text_hash,
          follow_up_days: t.follow_up_days,
          queued_by: t.queued_by,
          queued_at: t.queued_at,
          run_after: t.run_after,
        })
        .select(TASK_COLUMNS)
        .single();
      if (error) {
        if (error.code === UNIQUE_VIOLATION) return { ok: false, reason: "duplicate" };
        if (error.code === CHECK_VIOLATION) return { ok: false, reason: "refused" };
        fail("insertTask", error);
      }
      return { ok: true, row: taskRowOf(data as Row) };
    },

    async getTask(orgId, id) {
      const { data, error } = await db().from("linkedin_tasks").select(TASK_COLUMNS).eq("org_id", orgId).eq("id", id).maybeSingle();
      if (error) fail("getTask", error);
      return data ? taskRowOf(data) : null;
    },

    async listTasks(orgId, filter, limit) {
      const states = filter === "active" ? ACTIVE_STATES : filter === "finished" ? FINAL_STATES : [...ACTIVE_STATES, ...FINAL_STATES];
      const { data, count, error } = await db()
        .from("linkedin_tasks")
        .select(TASK_COLUMNS, { count: "exact" })
        .eq("org_id", orgId)
        .in("state", [...states])
        .order("queued_at", { ascending: filter === "active" })
        .order("id", { ascending: filter === "active" })
        .limit(limit);
      if (error) fail("listTasks", error);
      return { rows: (data ?? []).map(taskRowOf), total: count ?? (data ?? []).length };
    },

    async listTasksInStates(orgId, states, limit) {
      if (states.length === 0) return [];
      const { data, error } = await db().from("linkedin_tasks").select(TASK_COLUMNS).eq("org_id", orgId).in("state", [...states]).order("queued_at", { ascending: true }).order("id", { ascending: true }).limit(limit);
      if (error) fail("listTasksInStates", error);
      return (data ?? []).map(taskRowOf);
    },

    async listTasksOfContact(orgId, contactId, states) {
      if (states.length === 0) return [];
      const { data, error } = await db().from("linkedin_tasks").select(TASK_COLUMNS).eq("org_id", orgId).eq("contact_id", contactId).in("state", [...states]).order("queued_at", { ascending: true }).limit(200);
      if (error) fail("listTasksOfContact", error);
      return (data ?? []).map(taskRowOf);
    },

    async listFindTasksOfCompanies(orgId, companyIds) {
      const out: TaskRow[] = [];
      for (const part of pieces([...new Set(companyIds)])) {
        const { data, error } = await db().from("linkedin_tasks").select(TASK_COLUMNS).eq("org_id", orgId).eq("kind", "FIND_CONTACTS").in("company_id", part).order("queued_at", { ascending: false }).order("id", { ascending: false }).limit(1000);
        if (error) fail("listFindTasksOfCompanies", error);
        out.push(...(data ?? []).map(taskRowOf));
      }
      return out;
    },

    async listRecentFindTasks(orgId, sinceIso) {
      const { data, error } = await db()
        .from("linkedin_tasks")
        .select(TASK_COLUMNS)
        .eq("org_id", orgId)
        .eq("kind", "FIND_CONTACTS")
        .or(`state.in.(QUEUED,CLAIMED),finished_at.gte.${sinceIso}`)
        .order("queued_at", { ascending: false })
        .order("id", { ascending: false })
        .limit(1000);
      if (error) fail("listRecentFindTasks", error);
      return (data ?? []).map(taskRowOf);
    },

    async listTasksOfDraft(orgId, draftId, states) {
      if (states.length === 0) return [];
      const { data, error } = await db().from("linkedin_tasks").select(TASK_COLUMNS).eq("org_id", orgId).eq("draft_id", draftId).in("state", [...states]).order("queued_at", { ascending: true }).limit(200);
      if (error) fail("listTasksOfDraft", error);
      return (data ?? []).map(taskRowOf);
    },

    async listTasksQueuedBy(orgId, userId, states, limit, kinds) {
      if (states.length === 0 || (kinds !== undefined && kinds.length === 0)) return [];
      let q = db().from("linkedin_tasks").select(TASK_COLUMNS).eq("org_id", orgId);
      q = userId === null ? q.is("queued_by", null) : q.eq("queued_by", userId); // null: the tasks the system (Autopilot) queued
      if (kinds !== undefined) q = q.in("kind", [...kinds]);
      const { data, error } = await q.in("state", [...states]).order("queued_at", { ascending: true }).order("id", { ascending: true }).limit(limit);
      if (error) fail("listTasksQueuedBy", error);
      return (data ?? []).map(taskRowOf);
    },

    async getClaimedTaskOfDevice(orgId, deviceId) {
      const { data, error } = await db().from("linkedin_tasks").select(TASK_COLUMNS).eq("org_id", orgId).eq("device_id", deviceId).eq("state", "CLAIMED").maybeSingle();
      if (error) fail("getClaimedTaskOfDevice", error);
      return data ? taskRowOf(data) : null;
    },

    async transitionTask(orgId, id, from, to, patch = {}, heldBy) {
      const base = db().from("linkedin_tasks").update({ state: to, ...patch }).eq("org_id", orgId).eq("id", id).in("state", [...from]);
      const { data, error } = await (heldBy === undefined ? base : base.eq("device_id", heldBy)).select(TASK_COLUMNS).maybeSingle();
      if (error) fail("transitionTask", error);
      return data ? taskRowOf(data) : null;
    },

    async claimTask(a) {
      const { data, error } = await db().rpc("linkedin_claim_task", { p_org_id: a.orgId, p_task_id: a.taskId, p_device_id: a.deviceId, p_rehearse: a.rehearse, p_now: a.at, p_lease_seconds: a.leaseSeconds });
      if (error) fail("claimTask", error);
      const answer = data as { ok?: boolean; reason?: string; task?: Row } | null;
      if (answer?.ok === true && answer.task) return { ok: true, row: taskRowOf(answer.task) };
      const reason = answer?.reason;
      const known = ["DISABLED", "KILL_SWITCH", "PAUSED", "DEVICE_BUSY", "DAILY_LIMIT", "HOURLY_LIMIT", "MIN_GAP", "DEVICE_REVOKED"] as const;
      return { ok: false, reason: (known as readonly unknown[]).includes(reason) ? (reason as (typeof known)[number]) : "TASK_TAKEN" };
    },

    async listClaimEvents(orgId, sinceIso) {
      const rows = await fetchAll<Row>("listClaimEvents", (from, to) =>
        db().from("linkedin_tasks").select("id, kind, claimed_at").eq("org_id", orgId).not("claimed_at", "is", null).gte("claimed_at", sinceIso).order("id", { ascending: true }).range(from, to) as unknown as DbResult<Row>,
      );
      return rows.flatMap((r) => (typeof r.claimed_at === "string" ? [{ kind: oneOf(TASK_KINDS, r.kind, "CHECK_CONNECTION"), at: r.claimed_at }] : []));
    },

    async taskCounts(orgId) {
      const rows = await fetchAll<Row>("taskCounts", (from, to) =>
        db().from("linkedin_tasks").select("id, state").eq("org_id", orgId).in("state", ["QUEUED", "WAITING_FOR_CONNECTION", "CLAIMED", "NEEDS_PERSON"]).order("id", { ascending: true }).range(from, to) as unknown as DbResult<Row>,
      );
      const n = (s: TaskState) => rows.filter((r) => r.state === s).length;
      return { queued: n("QUEUED"), waiting: n("WAITING_FOR_CONNECTION"), claimed: n("CLAIMED"), needs_person: n("NEEDS_PERSON") };
    },

    async recentWorkedStates(orgId, limit) {
      const { data, error } = await db()
        .from("linkedin_tasks")
        .select("state")
        .eq("org_id", orgId)
        .in("state", ["COMPLETED", "FAILED", "NEEDS_PERSON"])
        .or("result_code.is.null,result_code.neq.CONTACT_NOT_QUALIFIED")
        .not("device_id", "is", null)
        .not("finished_at", "is", null)
        .order("finished_at", { ascending: false })
        .order("id", { ascending: false })
        .limit(limit);
      if (error) fail("recentWorkedStates", error);
      return (data ?? []).map((r) => oneOf(TASK_STATES, (r as Row).state, "CANCELLED"));
    },

    async linkedinHomeCounts(orgId, dayStartIso, dayEndIso) {
      // Contacts: PostgREST cannot count DISTINCT companies, so two paged reads of ONE column each, the company id (never the name or the link, no contact id, no state): the contacts that were asked
      // (a request date) and the contacts that are CONNECTED. Ordered by company then id (a fixed order for paging; the set of company ids does not depend on the order of ties). Tasks: three head counts, no rows.
      const companies = (which: "asked" | "connected") =>
        fetchAll<Row>(`linkedinHomeCounts.${which}`, (from, to) => {
          const q = db().from("outreach_contacts").select("company_id").eq("org_id", orgId);
          return (which === "asked" ? q.not("last_request_at", "is", null) : q.eq("connection_state", "CONNECTED"))
            .order("company_id", { ascending: true })
            .order("id", { ascending: true })
            .range(from, to) as unknown as DbResult<Row>;
        });
      const asked = companies("asked");
      const connectedRows = companies("connected");
      const count = async (where: string, build: (q: ReturnType<ReturnType<typeof db>["from"]>) => PromiseLike<{ count: number | null; error: DbError }>): Promise<number> => {
        const { count: n, error } = await build(db().from("linkedin_tasks"));
        if (error) fail(where, error);
        return n ?? 0;
      };
      const [askedRows, connectedList, waiting, needsPerson, delivered] = await Promise.all([
        asked,
        connectedRows,
        count("linkedinHomeCounts.waiting", (q) => q.select("id", { count: "exact", head: true }).eq("org_id", orgId).in("state", ["QUEUED", "WAITING_FOR_CONNECTION"])),
        count("linkedinHomeCounts.needsPerson", (q) => q.select("id", { count: "exact", head: true }).eq("org_id", orgId).eq("state", "NEEDS_PERSON")),
        count("linkedinHomeCounts.delivered", (q) => q.select("id", { count: "exact", head: true }).eq("org_id", orgId).eq("kind", "MESSAGE").eq("state", "COMPLETED").gte("finished_at", dayStartIso).lt("finished_at", dayEndIso)),
      ]);
      const requested = new Set(askedRows.map((r) => r.company_id as string));
      const connected = new Set(connectedList.map((r) => r.company_id as string));
      return { requested_companies: requested.size, connected_companies: connected.size, waiting_tasks: waiting, needs_person_tasks: needsPerson, delivered_today: delivered };
    },
  };
}

// ---------------------------------------------------------------------------------------------------------------------
// The in-memory half (tests only). Every method is synchronous inside, so the unique indexes, the compare-and-set and the claim are atomic like the SQL ones, and the database
// guards are modelled: an illegal move, a task that breaks an organization or a state rule, or a contact over the cap throws or is refused like the real database would.
// ---------------------------------------------------------------------------------------------------------------------

export type StoredContact = ContactRow & { org_id: string };
export type StoredDevice = DeviceRow & { token_hash: string };
export type StoredPairing = { org_id: string; id: string; code_hash: string; created_by: string | null; created_at: string; expires_at: string; used_at: string | null };
export type StoredTask = TaskRow & { org_id: string };
export type StoredSettings = SettingsRow & { org_id: string };

const strip = <T extends { org_id: string }>(r: T): Omit<T, "org_id"> => {
  const { org_id: _o, ...rest } = r;
  void _o;
  return structuredClone(rest);
};

const stripDevice = (r: StoredDevice): DeviceRow => {
  const { token_hash: _t, ...rest } = r;
  void _t;
  return structuredClone(rest);
};

/** A move the database guard of a task would refuse is a coding mistake in the service: the in-memory half throws, so a test finds it. */
function assertTaskMove(from: TaskState, to: TaskState): void {
  if (from !== to && !TASK_TRANSITIONS[from].includes(to)) throw new Error(`Illegal task move ${from} to ${to}`);
}

export function createFakeLinkedinMethods(store: FakeStore): LinkedinStore {
  const contacts = (orgId: string) => store.linkedinContacts.filter((c) => c.org_id === orgId);
  const tasks = (orgId: string) => store.linkedinTasks.filter((t) => t.org_id === orgId);
  const settingsOf = (orgId: string) => store.linkedinSettings.find((s) => s.org_id === orgId);
  const ensureSettings = (orgId: string, at: string): StoredSettings => {
    let s = settingsOf(orgId);
    if (!s) {
      const e = effectiveSettings(null);
      s = { ...e, org_id: orgId, updated_at: at, updated_by: null } as StoredSettings;
      store.linkedinSettings.push(s);
    }
    return s;
  };
  // the unique indexes of the tables file: one live message per draft (a message whose delivery is unknown counts as live: it may be in the inbox), one open connect and one open check per contact
  /** The database guard's rule for a connection move: the new `connection_changed_at` is there and not EARLIER than the old one (equal is allowed). */
  const assertConnectionStamp = (c: Pick<StoredContact, "connection_changed_at">, changedAt: string | null): void => {
    if (changedAt === null || (c.connection_changed_at !== null && Date.parse(changedAt) < Date.parse(c.connection_changed_at))) {
      throw new Error("a change of the connection state records when it changed, and not earlier than before");
    }
  };
  const activeTaskKeys = (t: Pick<StoredTask, "kind" | "state" | "draft_id" | "contact_id"> & { needs_person_code?: string | null }) => ({
    message: t.kind === "MESSAGE" && (["QUEUED", "WAITING_FOR_CONNECTION", "CLAIMED", "COMPLETED"].includes(t.state) || (t.state === "NEEDS_PERSON" && t.needs_person_code === "DELIVERY_UNKNOWN")),
    open: (t.kind === "CONNECT" || t.kind === "CHECK_CONNECTION") && ["QUEUED", "CLAIMED"].includes(t.state),
    // CR-018: one live people search per company (linkedin_tasks_open_find_key), one live conversation read per contact (linkedin_tasks_open_reply_key)
    find: t.kind === "FIND_CONTACTS" && ["QUEUED", "CLAIMED"].includes(t.state),
    reply: t.kind === "CHECK_REPLY" && ["QUEUED", "CLAIMED"].includes(t.state),
  });

  return {
    async getLinkedinSettings(orgId) {
      const s = settingsOf(orgId);
      return s ? strip(s) : null;
    },
    async saveLinkedinSettings(orgId, input, by, at) {
      const s = ensureSettings(orgId, at);
      // like the upsert: a limit the input leaves out keeps its saved value
      const defined = Object.fromEntries(Object.entries(input.limits).filter(([, v]) => v !== undefined)) as typeof input.limits;
      Object.assign(s, { ...structuredClone(input), limits: { ...s.limits, ...defined }, updated_at: at, updated_by: by });
      return strip(s);
    },
    async setLinkedinPause(orgId, pause, by, at) {
      const s = ensureSettings(orgId, at);
      Object.assign(s, { paused: pause !== null, pause_reason: pause?.reason ?? null, paused_at: pause ? at : null, updated_at: at, updated_by: by });
      return strip(s);
    },
    async pauseLinkedinIfRunning(orgId, reason, at) {
      const s = settingsOf(orgId);
      if (!s || s.paused) return false;
      Object.assign(s, { paused: true, pause_reason: reason, paused_at: at, updated_at: at });
      return true;
    },
    async setLinkedinKillSwitch(orgId, on, by, at) {
      const s = ensureSettings(orgId, at);
      Object.assign(s, { kill_switch: on, updated_at: at, updated_by: by });
      return strip(s);
    },

    async insertPairing(orgId, p) {
      const cutoff = Date.parse(p.created_at) - 24 * 3_600_000;
      store.companionPairings = store.companionPairings.filter((x) => !(x.org_id === orgId && Date.parse(x.expires_at) < cutoff));
      if (store.companionPairings.some((x) => x.code_hash === p.code_hash)) throw new Error("pairing code hash is unique");
      store.companionPairings.push({ org_id: orgId, id: p.id, code_hash: p.code_hash, created_by: p.created_by, created_at: p.created_at, expires_at: p.expires_at, used_at: null });
    },
    async completePairing(a) {
      const now = Date.parse(a.at);
      store.pairingFailures = store.pairingFailures.filter((t) => t > now - 24 * 3_600_000);
      const recent = store.pairingFailures.filter((t) => t > now - PAIRING_FAILURE_WINDOW_MINUTES * 60_000).length;
      if (recent >= PAIRING_FAILURE_LIMIT) return { ok: false };
      const p = store.companionPairings.find((x) => x.code_hash === a.codeHash && x.used_at === null && Date.parse(x.expires_at) > now);
      if (!p) {
        store.pairingFailures.push(now);
        return { ok: false };
      }
      p.used_at = a.at;
      const device: StoredDevice = { id: store.id("0d0d0d0d"), org_id: p.org_id, label: a.label, paired_by: p.created_by, created_at: a.at, last_seen_at: null, revoked_at: null, token_hash: a.tokenHash };
      if (store.companionDevices.some((d) => d.token_hash === a.tokenHash)) throw new Error("device token hash is unique");
      store.companionDevices.push(device);
      return { ok: true, device: stripDevice(device) };
    },
    async listDevices(orgId) {
      return store.companionDevices.filter((d) => d.org_id === orgId).sort((a, b) => b.created_at.localeCompare(a.created_at) || b.id.localeCompare(a.id)).map(stripDevice);
    },
    async getDevice(orgId, id) {
      const d = store.companionDevices.find((x) => x.org_id === orgId && x.id === id);
      return d ? stripDevice(d) : null;
    },
    async revokeDevice(orgId, id, at) {
      const d = store.companionDevices.find((x) => x.org_id === orgId && x.id === id && x.revoked_at === null);
      if (!d) return null;
      d.revoked_at = at;
      return stripDevice(d);
    },
    async findDeviceByTokenHash(tokenHash) {
      const d = store.companionDevices.find((x) => x.token_hash === tokenHash);
      return d ? stripDevice(d) : null;
    },
    async touchDevice(orgId, id, at) {
      const d = store.companionDevices.find((x) => x.org_id === orgId && x.id === id);
      if (d) d.last_seen_at = at;
    },
    async countActiveDevices(orgId) {
      return store.companionDevices.filter((d) => d.org_id === orgId && d.revoked_at === null).length;
    },
    async revokeDevicesPairedBy(orgId, userId, at) {
      const revoked = store.companionDevices.filter((d) => d.org_id === orgId && d.paired_by === userId && d.revoked_at === null);
      for (const d of revoked) d.revoked_at = at;
      return revoked.map((d) => d.id);
    },
    async expirePairingsCreatedBy(orgId, userId, at) {
      const now = Date.parse(at);
      const before = store.companionPairings.length;
      store.companionPairings = store.companionPairings.filter((p) => !(p.org_id === orgId && p.created_by === userId && p.used_at === null && Date.parse(p.expires_at) > now));
      return before - store.companionPairings.length;
    },

    async listContacts(orgId, companyId) {
      return contacts(orgId).filter((c) => c.company_id === companyId).sort((a, b) => a.created_at.localeCompare(b.created_at) || a.id.localeCompare(b.id)).map(strip);
    },
    async getContact(orgId, id) {
      const c = contacts(orgId).find((x) => x.id === id);
      return c ? strip(c) : null;
    },
    async getContacts(orgId, ids) {
      return contacts(orgId).filter((c) => ids.includes(c.id)).map(strip);
    },
    async insertContact(orgId, c) {
      if (!store.companies.some((x) => x.id === c.company_id && x.org_id === orgId)) throw new Error("a contact must belong to a company of its own organization");
      if (contacts(orgId).some((x) => x.company_id === c.company_id && x.profile_url === c.profile_url)) return { ok: false, reason: "duplicate" };
      if (contacts(orgId).filter((x) => x.company_id === c.company_id).length >= LINKEDIN_CONTACTS_PER_COMPANY_MAX) return { ok: false, reason: "limit" };
      const row: StoredContact = {
        org_id: orgId,
        id: c.id,
        company_id: c.company_id,
        name: c.name,
        profile_url: c.profile_url,
        connection_state: "NOT_CONNECTED",
        connection_changed_at: null,
        connection_checked_at: null,
        last_request_at: null,
        added_by: c.added_by,
        source: c.source ?? "person",
        do_not_contact: false,
        thread_closed_at: null,
        reply_checked_at: null,
        created_at: store.linkedinClock(),
      };
      store.linkedinContacts.push(row);
      return { ok: true, row: strip(row) };
    },
    async updateContact(orgId, id, patch) {
      const c = contacts(orgId).find((x) => x.id === id);
      if (!c) return null;
      if (patch.profile_url !== undefined && contacts(orgId).some((x) => x.id !== id && x.company_id === c.company_id && x.profile_url === patch.profile_url)) return { duplicate: true };
      Object.assign(c, patch);
      return strip(c);
    },
    async moveConnection(orgId, id, from, to, patch, only) {
      const c = contacts(orgId).find((x) => x.id === id && x.connection_state === from);
      if (!c) return null;
      if (only && (c.connection_changed_at === null ? only.changed_at !== null : only.changed_at === null || Math.floor(Date.parse(c.connection_changed_at)) !== Date.parse(only.changed_at))) return null;
      if (!contactGuardAllows(from, to)) throw new Error(`Illegal connection move ${from} to ${to}`);
      assertConnectionStamp(c, patch.changed_at);
      c.connection_state = to;
      c.connection_changed_at = patch.changed_at;
      if (patch.checked_at !== undefined) c.connection_checked_at = patch.checked_at;
      if (patch.last_request_at !== undefined) c.last_request_at = patch.last_request_at;
      return strip(c);
    },
    async resetConnection(orgId, id, patch, at) {
      const c = contacts(orgId).find((x) => x.id === id);
      if (!c) return null;
      if (contacts(orgId).some((x) => x.id !== id && x.company_id === c.company_id && x.profile_url === patch.profile_url)) return { duplicate: true };
      if (c.connection_state !== "NOT_CONNECTED" && !contactGuardAllows(c.connection_state, "NOT_CONNECTED")) throw new Error(`Illegal connection move ${c.connection_state} to NOT_CONNECTED`);
      if (c.connection_state !== "NOT_CONNECTED") assertConnectionStamp(c, at); // a move: the database guard checks the time (an unchanged state is no move)
      Object.assign(c, patch, { connection_state: "NOT_CONNECTED", connection_changed_at: at, connection_checked_at: null, last_request_at: null, thread_closed_at: null, reply_checked_at: null });
      return strip(c);
    },
    async deleteContact(orgId, id) {
      const before = store.linkedinContacts.length;
      store.linkedinContacts = store.linkedinContacts.filter((c) => !(c.org_id === orgId && c.id === id));
      if (store.linkedinContacts.length === before) return false;
      store.linkedinTasks = store.linkedinTasks.filter((t) => !(t.org_id === orgId && t.contact_id === id)); // on delete cascade
      return true;
    },
    async listContactsInStates(orgId, states, limit) {
      return contacts(orgId)
        .filter((c) => states.includes(c.connection_state))
        .sort((a, b) => (a.last_request_at ?? "").localeCompare(b.last_request_at ?? "") || a.id.localeCompare(b.id))
        .slice(0, limit)
        .map(strip);
    },
    async contactCounts(orgId) {
      const all = contacts(orgId);
      return { total: all.length, connected: all.filter((c) => c.connection_state === "CONNECTED").length, pending: all.filter((c) => c.connection_state === "REQUEST_PENDING").length };
    },
    async markReplyChecked(orgId, contactId, at) {
      const c = contacts(orgId).find((x) => x.id === contactId);
      if (!c) return false;
      c.reply_checked_at = at;
      return true;
    },

    async insertTask(orgId, t) {
      if (!store.companies.some((c) => c.id === t.company_id && c.org_id === orgId)) return { ok: false, reason: "refused" };
      if (t.kind === "FIND_CONTACTS") {
        // the guard and the check: a people search is about a company (no contact, no draft), starts QUEUED
        if (t.contact_id !== null || t.draft_id !== null || t.draft_version !== null || t.text_hash !== null || t.follow_up_days !== null || t.state !== "QUEUED") return { ok: false, reason: "refused" };
      } else if (t.contact_id === null) {
        return { ok: false, reason: "refused" }; // linkedin_tasks_contact_kind_chk: only a people search has no contact
      }
      const contact = t.contact_id === null ? undefined : contacts(orgId).find((c) => c.id === t.contact_id);
      if (t.kind !== "FIND_CONTACTS") {
        if (!contact || contact.company_id !== t.company_id) return { ok: false, reason: "refused" }; // the guard: same organization, same company
        if (contact.do_not_contact) return { ok: false, reason: "refused" }; // the guard: nothing is queued for a person who asked to be left alone
      }
      if (t.kind === "MESSAGE" && contact) {
        const draft = store.drafts.find((d) => d.id === t.draft_id && d.org_id === orgId);
        if (!draft || draft.company_id !== t.company_id || !isApprovedDraft(draft) || draft.version !== t.draft_version || t.text_hash === null) return { ok: false, reason: "refused" };
        if (t.state === "QUEUED" && contact.connection_state !== "CONNECTED") return { ok: false, reason: "refused" };
        if (t.state === "WAITING_FOR_CONNECTION" && contact.connection_state !== "REQUEST_QUEUED" && contact.connection_state !== "REQUEST_PENDING") return { ok: false, reason: "refused" };
      } else if (t.kind !== "FIND_CONTACTS" && contact) {
        if (t.draft_id !== null || t.draft_version !== null || t.text_hash !== null || t.follow_up_days !== null || t.state !== "QUEUED") return { ok: false, reason: "refused" };
        if (t.kind === "CONNECT" && contact.connection_state !== "REQUEST_QUEUED") return { ok: false, reason: "refused" };
        if (t.kind === "CHECK_CONNECTION" && contact.connection_state !== "REQUEST_PENDING" && contact.connection_state !== "UNKNOWN") return { ok: false, reason: "refused" };
      }
      const probe = activeTaskKeys(t);
      for (const x of tasks(orgId)) {
        const k = activeTaskKeys(x);
        if (probe.message && k.message && t.draft_id === x.draft_id) return { ok: false, reason: "duplicate" };
        if (probe.open && k.open && t.kind === x.kind && t.contact_id === x.contact_id) return { ok: false, reason: "duplicate" };
        if (probe.find && k.find && t.company_id === x.company_id) return { ok: false, reason: "duplicate" };
        if (probe.reply && k.reply && t.contact_id === x.contact_id) return { ok: false, reason: "duplicate" };
      }
      const row: StoredTask = {
        org_id: orgId,
        id: t.id,
        kind: t.kind,
        state: t.state,
        company_id: t.company_id,
        contact_id: t.contact_id,
        draft_id: t.draft_id,
        draft_version: t.draft_version,
        text_hash: t.text_hash,
        follow_up_days: t.follow_up_days,
        queued_by: t.queued_by,
        queued_at: t.queued_at,
        run_after: t.run_after,
        device_id: null,
        claimed_at: null,
        lease_expires_at: null,
        finished_at: null,
        attempts: 0,
        rehearsed_at: null,
        result_code: null,
        needs_person_code: null,
        outreach_id: null,
      };
      store.linkedinTasks.push(row);
      return { ok: true, row: strip(row) };
    },
    async getTask(orgId, id) {
      const t = tasks(orgId).find((x) => x.id === id);
      return t ? strip(t) : null;
    },
    async listTasks(orgId, filter, limit) {
      const states: readonly TaskState[] = filter === "active" ? ACTIVE_STATES : filter === "finished" ? FINAL_STATES : [...ACTIVE_STATES, ...FINAL_STATES];
      const all = tasks(orgId).filter((t) => states.includes(t.state));
      const order = (a: StoredTask, b: StoredTask): number => (filter === "active" ? 1 : -1) * (a.queued_at.localeCompare(b.queued_at) || a.id.localeCompare(b.id));
      return { rows: all.sort(order).slice(0, limit).map(strip), total: all.length };
    },
    async listTasksInStates(orgId, states, limit) {
      return tasks(orgId).filter((t) => states.includes(t.state)).sort((a, b) => a.queued_at.localeCompare(b.queued_at) || a.id.localeCompare(b.id)).slice(0, limit).map(strip);
    },
    async listTasksOfContact(orgId, contactId, states) {
      return tasks(orgId).filter((t) => t.contact_id === contactId && states.includes(t.state)).sort((a, b) => a.queued_at.localeCompare(b.queued_at)).map(strip);
    },
    async listFindTasksOfCompanies(orgId, companyIds) {
      return tasks(orgId)
        .filter((t) => t.kind === "FIND_CONTACTS" && companyIds.includes(t.company_id))
        .sort((a, b) => b.queued_at.localeCompare(a.queued_at) || b.id.localeCompare(a.id))
        .map(strip);
    },
    async listRecentFindTasks(orgId, sinceIso) {
      return tasks(orgId)
        .filter((t) => t.kind === "FIND_CONTACTS" && (t.state === "QUEUED" || t.state === "CLAIMED" || (t.finished_at !== null && t.finished_at >= sinceIso)))
        .sort((a, b) => b.queued_at.localeCompare(a.queued_at) || b.id.localeCompare(a.id))
        .map(strip);
    },
    async listTasksOfDraft(orgId, draftId, states) {
      return tasks(orgId).filter((t) => t.draft_id === draftId && states.includes(t.state)).sort((a, b) => a.queued_at.localeCompare(b.queued_at)).map(strip);
    },
    async listTasksQueuedBy(orgId, userId, states, limit, kinds) {
      return tasks(orgId).filter((t) => t.queued_by === userId && states.includes(t.state) && (kinds === undefined || kinds.includes(t.kind))).sort((a, b) => a.queued_at.localeCompare(b.queued_at) || a.id.localeCompare(b.id)).slice(0, limit).map(strip);
    },
    async getClaimedTaskOfDevice(orgId, deviceId) {
      const t = tasks(orgId).find((x) => x.device_id === deviceId && x.state === "CLAIMED");
      return t ? strip(t) : null;
    },
    async transitionTask(orgId, id, from, to, patch = {}, heldBy) {
      const t = tasks(orgId).find((x) => x.id === id && from.includes(x.state) && (heldBy === undefined || x.device_id === heldBy));
      if (!t) return null;
      assertTaskMove(t.state, to);
      if (to === "QUEUED" && t.kind === "MESSAGE" && t.state === "WAITING_FOR_CONNECTION") {
        const c = contacts(orgId).find((x) => x.id === t.contact_id);
        if (!c || c.connection_state !== "CONNECTED") throw new Error("a waiting message is queued only for a connected contact");
      }
      if (to === "CLAIMED") throw new Error("a task is claimed through claimTask");
      // the guard: a message that was claimed for real never goes back to the queue (only a rehearsal claim, which sent nothing, does)
      if (to === "QUEUED" && t.kind === "MESSAGE" && t.state === "CLAIMED" && t.rehearsed_at === null) throw new Error("a message that was claimed cannot be queued again");
      if (isFinalTask(to) && patch.finished_at == null) throw new Error("a finished task has a finish time");
      Object.assign(t, patch, { state: to });
      return strip(t);
    },
    async claimTask(a) {
      const s = settingsOf(a.orgId);
      if (!s || !s.enabled) return { ok: false, reason: "DISABLED" };
      if (s.kill_switch) return { ok: false, reason: "KILL_SWITCH" };
      if (s.paused) return { ok: false, reason: "PAUSED" };
      const device = store.companionDevices.find((d) => d.id === a.deviceId && d.org_id === a.orgId);
      if (!device || device.revoked_at !== null) return { ok: false, reason: "DEVICE_REVOKED" };
      if (tasks(a.orgId).some((t) => t.state === "CLAIMED" && t.device_id === a.deviceId)) return { ok: false, reason: "DEVICE_BUSY" };
      const t = tasks(a.orgId).find((x) => x.id === a.taskId);
      if (!t || t.state !== "QUEUED" || (t.kind === "MESSAGE" && t.attempts >= 1) || (!a.rehearse && t.attempts >= maxClaims(t.kind))) return { ok: false, reason: "TASK_TAKEN" };
      if (t.kind === "MESSAGE") {
        const c = contacts(a.orgId).find((x) => x.id === t.contact_id);
        if (!c || c.connection_state !== "CONNECTED") throw new Error("a message is claimed only for a connected contact");
      }
      if (t.kind === "CHECK_REPLY") {
        // like the claim function: a conversation read is claimed only for a contact that may still be written to
        const c = contacts(a.orgId).find((x) => x.id === t.contact_id);
        if (!c || c.do_not_contact || c.thread_closed_at !== null) return { ok: false, reason: "TASK_TAKEN" };
      }
      const events: ClaimEvent[] = tasks(a.orgId).filter((x) => x.claimed_at !== null).map((x) => ({ kind: x.kind, at: x.claimed_at as string }));
      // like the database function: every recorded claim counts, also one stamped later than this call's time (claimBlockReason)
      const block = claimBlockReason(t.kind, events, s.limits, new Date(a.at), s.timezone);
      if (block) return { ok: false, reason: block };
      t.state = "CLAIMED";
      t.device_id = a.deviceId;
      t.lease_expires_at = new Date(Date.parse(a.at) + a.leaseSeconds * 1000).toISOString();
      if (a.rehearse) t.rehearsed_at = a.at;
      else {
        t.claimed_at = a.at;
        t.attempts += 1;
        t.rehearsed_at = null;
      }
      return { ok: true, row: strip(t) };
    },
    async listClaimEvents(orgId, sinceIso) {
      return tasks(orgId).filter((t) => t.claimed_at !== null && t.claimed_at >= sinceIso).map((t) => ({ kind: t.kind, at: t.claimed_at as string }));
    },
    async taskCounts(orgId) {
      const n = (s: TaskState) => tasks(orgId).filter((t) => t.state === s).length;
      return { queued: n("QUEUED"), waiting: n("WAITING_FOR_CONNECTION"), claimed: n("CLAIMED"), needs_person: n("NEEDS_PERSON") };
    },
    async recentWorkedStates(orgId, limit) {
      return tasks(orgId)
        .filter((t) => ["COMPLETED", "FAILED", "NEEDS_PERSON"].includes(t.state) && t.result_code !== "CONTACT_NOT_QUALIFIED" && t.device_id !== null && t.finished_at !== null)
        .sort((a, b) => (b.finished_at as string).localeCompare(a.finished_at as string) || b.id.localeCompare(a.id))
        .slice(0, limit)
        .map((t) => t.state);
    },
    async linkedinHomeCounts(orgId, dayStartIso, dayEndIso) {
      const start = Date.parse(dayStartIso);
      const end = Date.parse(dayEndIso);
      const mine = contacts(orgId);
      const n = (s: TaskState) => tasks(orgId).filter((t) => t.state === s).length;
      return {
        requested_companies: new Set(mine.filter((c) => c.last_request_at !== null).map((c) => c.company_id)).size,
        connected_companies: new Set(mine.filter((c) => c.connection_state === "CONNECTED").map((c) => c.company_id)).size,
        waiting_tasks: n("QUEUED") + n("WAITING_FOR_CONNECTION"),
        needs_person_tasks: n("NEEDS_PERSON"),
        delivered_today: tasks(orgId).filter((t) => t.kind === "MESSAGE" && t.state === "COMPLETED" && t.finished_at !== null && Date.parse(t.finished_at) >= start && Date.parse(t.finished_at) < end).length,
      };
    },
  };
}
