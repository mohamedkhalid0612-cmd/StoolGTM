/**
 * CR-016 phase E1, the LinkedIn companion: the pure rules (kickoff "Phase E1 design" E1.2 to E1.6; contract lib/contracts/linkedin.ts). No database, no framework, no clock of its own: every
 * function takes the time it works with. The service that uses these rules is lib/server/linkedin-*.ts and lib/server/companion-*.ts.
 *
 *  - the sending window and the weekday rule in an IANA time zone, the calendar day, the hour and the week boundaries;
 *  - limit and minimum-gap arithmetic, and the next time a task may be handed out;
 *  - the text hash, the device token and the pairing code (generated with node:crypto, shown once, stored as a SHA-256 hash only);
 *  - the rows the store holds and the views the routes answer.
 *
 * Nothing here talks to LinkedIn, holds a LinkedIn credential or sends anything. A contact's name and profile link are personal data: only `toContactView` and `toTaskView`
 * carry them and only for Reviewer and Admin; no function here puts one into an audit row, a log line or an error.
 */
import { createHash, randomBytes, randomInt } from "node:crypto";
import {
  addDays,
  COMPANION_STATES,
  connectionMoveAllowed,
  DEVICE_TOKEN_RE,
  LINKEDIN_LIMIT_CEILINGS,
  LINKEDIN_LIMIT_DEFAULTS,
  LINKEDIN_MAX_ATTEMPTS,
  LINKEDIN_MIN_GAP_FLOOR,
  LINKEDIN_SETTINGS_DEFAULTS,
  PAIRING_CODE_RE,
  type ConnectionState,
  type ContactView,
  type DeviceView,
  type LinkedinHomeNumbers,
  type LinkedinLimits,
  type LinkedinSettingsInput,
  type LinkedinSettingsView,
  type LinkedinUsage,
  type NoTaskReason,
  type PauseReason,
  type TaskKind,
  type TaskState,
  type TaskView,
} from "@/lib/contracts";

// ---------------------------------------------------------------------------------------------------------------------
// Rows (what the store holds; the organization id is never part of a row, every store method takes it)
// ---------------------------------------------------------------------------------------------------------------------

/** Where a contact came from (CR-018 F2): a person typed it in, or the companion's people search found it and the server saved the one chosen card. */
export type ContactSource = "person" | "companion_search";

/** One saved contact of a company: personal data (a name and a profile link) that a person typed in, or that the companion's people search found (CR-018 F2). */
export interface ContactRow {
  id: string;
  company_id: string;
  name: string;
  profile_url: string;
  connection_state: ConnectionState;
  connection_changed_at: string | null;
  connection_checked_at: string | null;
  last_request_at: string | null;
  /** The person who added it; null when the people search found it (`source` says which) and after that person's account was deleted. */
  added_by: string | null;
  /** CR-018 F2: 'person' (typed in) or 'companion_search' (found by the people search). Fixed at insert. */
  source: ContactSource;
  /** CR-018 F3: the contact asked to be left alone (or a complaint was read): nothing more is ever written to this person. Set only by the server, never cleared by a person. */
  do_not_contact: boolean;
  /** CR-018 F3: the conversation with this contact is closed (the server stopped reading and answering it). Set only by the server. */
  thread_closed_at: string | null;
  /** CR-018 F3: when a CHECK_REPLY last finished for this contact (the reply step reads it to decide who is due). */
  reply_checked_at: string | null;
  created_at: string;
}

export interface NewContact {
  id: string;
  company_id: string;
  name: string;
  profile_url: string;
  /** The member who typed it in; null for a contact the companion's people search found (source 'companion_search'). */
  added_by: string | null;
  /** Defaults to 'person'. */
  source?: ContactSource;
}

/** The organization's companion settings. No row at all means `effectiveSettings(null)`: the defaults, switched off. */
export interface SettingsRow extends LinkedinSettingsInput {
  paused: boolean;
  pause_reason: PauseReason | null;
  paused_at: string | null;
  kill_switch: boolean;
  updated_at: string;
  updated_by: string | null;
}

export interface DeviceRow {
  id: string;
  org_id: string;
  label: string;
  paired_by: string | null;
  created_at: string;
  last_seen_at: string | null;
  revoked_at: string | null;
}

/** A one-time pairing code, as stored: only its hash. */
export interface PairingRow {
  id: string;
  code_hash: string;
  created_by: string | null;
  created_at: string;
  expires_at: string;
  used_at: string | null;
}

export type FollowUpDays = 3 | 5 | 7;

export interface TaskRow {
  id: string;
  kind: TaskKind;
  state: TaskState;
  company_id: string;
  /** Null for a FIND_CONTACTS task only (it is about a company, not a person); every other kind has a contact. */
  contact_id: string | null;
  draft_id: string | null;
  draft_version: number | null;
  text_hash: string | null;
  follow_up_days: FollowUpDays | null;
  /** The person who queued it; null for a CHECK_CONNECTION the server created itself (and after that person's account was deleted). */
  queued_by: string | null;
  queued_at: string;
  run_after: string | null;
  device_id: string | null;
  claimed_at: string | null;
  lease_expires_at: string | null;
  finished_at: string | null;
  attempts: number;
  /** Set while the CURRENT claim is a rehearsal; a real claim clears it. A rehearsal never touches `claimed_at` or `attempts`. */
  rehearsed_at: string | null;
  result_code: string | null;
  needs_person_code: string | null;
  outreach_id: string | null;
}

export interface NewTask {
  id: string;
  kind: TaskKind;
  state: "QUEUED" | "WAITING_FOR_CONNECTION";
  company_id: string;
  /** Null for a FIND_CONTACTS task only. */
  contact_id: string | null;
  draft_id: string | null;
  draft_version: number | null;
  text_hash: string | null;
  follow_up_days: FollowUpDays | null;
  queued_by: string | null;
  queued_at: string;
  run_after: string | null;
}

/** One real claim of a task (a rehearsal is never one): what the limits count. */
export interface ClaimEvent {
  kind: TaskKind;
  at: string;
}

// ---------------------------------------------------------------------------------------------------------------------
// Time zones (E1.4: the window is the time zone of the settings; day = the calendar day in that zone)
// ---------------------------------------------------------------------------------------------------------------------

const formatters = new Map<string, Intl.DateTimeFormat>();
function formatterFor(timeZone: string): Intl.DateTimeFormat {
  let f = formatters.get(timeZone);
  if (!f) {
    f = new Intl.DateTimeFormat("en-US", { timeZone, hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric", second: "numeric", weekday: "short" });
    formatters.set(timeZone, f);
  }
  return f;
}

const WEEKDAYS: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };

export interface ZonedParts {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
  /** 0 = Sunday ... 6 = Saturday. */
  weekday: number;
}

/** The wall-clock parts of an instant in an IANA time zone. */
export function zonedParts(at: Date, timeZone: string): ZonedParts {
  const parts: Record<string, string> = {};
  for (const p of formatterFor(timeZone).formatToParts(at)) parts[p.type] = p.value;
  return {
    year: Number(parts.year),
    month: Number(parts.month),
    day: Number(parts.day),
    hour: Number(parts.hour) % 24,
    minute: Number(parts.minute),
    second: Number(parts.second),
    weekday: WEEKDAYS[parts.weekday] ?? 0,
  };
}

/** Milliseconds the zone is ahead of UTC at this instant (the wall clock read as UTC, minus the instant). */
function zoneOffsetMs(at: Date, timeZone: string): number {
  const p = zonedParts(at, timeZone);
  return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - (at.getTime() - at.getUTCMilliseconds());
}

const pad = (n: number, width = 2): string => String(n).padStart(width, "0");

/** The calendar date (YYYY-MM-DD) of an instant in the zone. */
export function zonedDate(at: Date, timeZone: string): string {
  const p = zonedParts(at, timeZone);
  return `${pad(p.year, 4)}-${pad(p.month)}-${pad(p.day)}`;
}

/** Minutes after midnight on the wall clock of the zone. */
export function zonedMinutesOfDay(at: Date, timeZone: string): number {
  const p = zonedParts(at, timeZone);
  return p.hour * 60 + p.minute;
}

/**
 * The instant at which the wall clock of the zone shows `isoDate` at `minutes` after midnight. A wall-clock time that does not exist (the hour a clock skips) is moved forward by the
 * skipped hour; one that exists twice is the first of the two. Two passes are enough for every real zone.
 */
export function zonedLocalToInstant(isoDate: string, minutes: number, timeZone: string): Date {
  const [y, m, d] = isoDate.split("-").map(Number);
  const naive = Date.UTC(y, m - 1, d, 0, minutes, 0);
  let t = naive - zoneOffsetMs(new Date(naive), timeZone);
  t = naive - zoneOffsetMs(new Date(t), timeZone);
  return new Date(t);
}

/** The first instant of the calendar day that contains `at`, in the zone. */
export function zonedDayStart(at: Date, timeZone: string): Date {
  return zonedLocalToInstant(zonedDate(at, timeZone), 0, timeZone);
}

/** The first instant of the NEXT calendar day in the zone. */
export function zonedNextDayStart(at: Date, timeZone: string): Date {
  return zonedLocalToInstant(addDays(zonedDate(at, timeZone), 1), 0, timeZone);
}

/** The weekday (0 = Sunday) of a calendar date; it does not depend on a zone. */
export function weekdayOfDate(isoDate: string): number {
  const [y, m, d] = isoDate.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}

/** True when the zone name is a time zone this runtime knows. */
export function isKnownTimeZone(timeZone: string): boolean {
  try {
    formatterFor(timeZone).format(0);
    return true;
  } catch {
    return false;
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// The sending window (D5: weekdays only when set; the window start is inclusive, its end is not)
// ---------------------------------------------------------------------------------------------------------------------

export interface SendingWindow {
  window_start: string;
  window_end: string;
  weekdays_only: boolean;
  timezone: string;
}

export const hhmmToMinutes = (hhmm: string): number => {
  const [h, m] = hhmm.split(":").map(Number);
  return h * 60 + m;
};

export type WindowStatus = { open: true } | { open: false; why: "WEEKEND" | "BEFORE_START" | "AFTER_END"; opensAt: Date };

const isWeekend = (weekday: number): boolean => weekday === 0 || weekday === 6;

/** Is the window open at this instant? When it is not, why, and the next instant at which it opens. */
export function windowStatus(at: Date, w: SendingWindow): WindowStatus {
  const p = zonedParts(at, w.timezone);
  const minutes = p.hour * 60 + p.minute;
  const start = hhmmToMinutes(w.window_start);
  const end = hhmmToMinutes(w.window_end);
  const today = `${pad(p.year, 4)}-${pad(p.month)}-${pad(p.day)}`;
  const dayAllowed = !w.weekdays_only || !isWeekend(p.weekday);
  if (dayAllowed && minutes >= start && minutes < end) return { open: true };
  const why = !dayAllowed ? "WEEKEND" : minutes < start ? "BEFORE_START" : "AFTER_END";
  // the next opening: today when it has not started yet and today is allowed, otherwise the next allowed day
  let date = dayAllowed && minutes < start ? today : addDays(today, 1);
  for (let i = 0; i < 8 && w.weekdays_only && isWeekend(weekdayOfDate(date)); i += 1) date = addDays(date, 1);
  return { open: false, why, opensAt: zonedLocalToInstant(date, start, w.timezone) };
}

// ---------------------------------------------------------------------------------------------------------------------
// Limits (E1.4: day = the calendar day in the zone; hour = the last 60 minutes; week = the last 7 days; the minimum gap counts since the last claim of ANY kind by ANY device)
// ---------------------------------------------------------------------------------------------------------------------

const HOUR_MS = 3_600_000;
const WEEK_MS = 7 * 24 * HOUR_MS;
const MINUTE_MS = 60_000;

export interface UsageCounts {
  day: { connect: number; message: number; check: number; search: number; reply_check: number };
  hour: { connect: number; message: number; search: number };
  week: { connect: number };
}

/**
 * The limits with every key filled: a saved row or a client that has only the CR-016 seven keys gets the defaults of the contract for the three CR-018 ones (people searches per day and per
 * hour, conversation reads per day). Every rule below reads limits through this, so an absent value is never read as 0 (which would stop the companion) or as unlimited.
 */
export type FullLimits = Required<LinkedinLimits>;
export function fullLimits(l: LinkedinLimits): FullLimits {
  return {
    ...l,
    search_daily: l.search_daily ?? LINKEDIN_LIMIT_DEFAULTS.search_daily,
    search_hourly: l.search_hourly ?? LINKEDIN_LIMIT_DEFAULTS.search_hourly,
    reply_check_daily: l.reply_check_daily ?? LINKEDIN_LIMIT_DEFAULTS.reply_check_daily,
  };
}

/** The daily limit that counts the claims of one kind. The people search and the conversation read have their own, so they never use up the message, connect or check numbers. */
export function dailyLimitOf(kind: TaskKind, l: FullLimits): number {
  switch (kind) {
    case "CONNECT":
      return l.connect_daily;
    case "MESSAGE":
      return l.message_daily;
    case "FIND_CONTACTS":
      return l.search_daily;
    case "CHECK_REPLY":
      return l.reply_check_daily;
    default:
      return l.check_daily;
  }
}

/** The hourly limit of one kind, or null when the kind has none (a check of a connection and a conversation read have only a daily one). */
export function hourlyLimitOf(kind: TaskKind, l: FullLimits): number | null {
  switch (kind) {
    case "CONNECT":
      return l.connect_hourly;
    case "MESSAGE":
      return l.message_hourly;
    case "FIND_CONTACTS":
      return l.search_hourly;
    default:
      return null;
  }
}

/** What the real claims count to, at this instant (a claim in the future of `at` is ignored). */
export function usageOf(events: readonly ClaimEvent[], at: Date, timeZone: string): UsageCounts {
  const now = at.getTime();
  const dayStart = zonedDayStart(at, timeZone).getTime();
  const out: UsageCounts = { day: { connect: 0, message: 0, check: 0, search: 0, reply_check: 0 }, hour: { connect: 0, message: 0, search: 0 }, week: { connect: 0 } };
  for (const e of events) {
    const t = Date.parse(e.at);
    if (t > now) continue;
    if (t >= dayStart) {
      if (e.kind === "CONNECT") out.day.connect += 1;
      else if (e.kind === "MESSAGE") out.day.message += 1;
      else if (e.kind === "FIND_CONTACTS") out.day.search += 1;
      else if (e.kind === "CHECK_REPLY") out.day.reply_check += 1;
      else out.day.check += 1;
    }
    if (t > now - HOUR_MS) {
      if (e.kind === "CONNECT") out.hour.connect += 1;
      else if (e.kind === "MESSAGE") out.hour.message += 1;
      else if (e.kind === "FIND_CONTACTS") out.hour.search += 1;
    }
    if (t > now - WEEK_MS && e.kind === "CONNECT") out.week.connect += 1;
  }
  return out;
}

/** The time of the latest real claim of any kind, or null. */
export function lastClaimOf(events: readonly ClaimEvent[], at: Date): Date | null {
  let last: number | null = null;
  for (const e of events) {
    const t = Date.parse(e.at);
    if (t <= at.getTime() && (last === null || t > last)) last = t;
  }
  return last === null ? null : new Date(last);
}

export interface LimitBlock {
  reason: Extract<NoTaskReason, "DAILY_LIMIT" | "HOURLY_LIMIT" | "MIN_GAP">;
  /** When the kind may run again once every limit that holds it back has cleared; null when no time will ever clear it (a limit of 0). */
  until: Date | null;
}

/** The sooner of the claims that must age out of `windowMs` for the count to drop below `limit`: `limit` is at least 1 here. */
function agesOutAt(times: readonly number[], limit: number, windowMs: number, now: number): number {
  const inside = times.filter((t) => t > now - windowMs && t <= now).sort((a, b) => a - b);
  return inside[inside.length - limit] + windowMs;
}

/**
 * What the database's atomic claim (`public.linkedin_claim_task`, second version) refuses, the reason only: it counts EVERY recorded claim, also one stamped LATER than `at` (a request that started
 * earlier but took the lock later carries an earlier time than a claim already recorded; no upper bound on a claim's time). The order is the database's: the day (and, for a connection request, the
 * week, reported as the daily limit), the hour, the minimum gap since the latest claim of any kind. `limitBlock` is the service's own look and ignores a claim in the future of `at`; the atomic claim is the
 * rule that decides, and the fake store uses this function for it.
 */
export function claimBlockReason(kind: TaskKind, events: readonly ClaimEvent[], limitsIn: LinkedinLimits, at: Date, timeZone: string): LimitBlock["reason"] | null {
  const now = at.getTime();
  const dayStart = zonedDayStart(at, timeZone).getTime();
  const limits = fullLimits(limitsIn);
  const own = events.filter((e) => e.kind === kind).map((e) => Date.parse(e.at));
  const dayLimit = dailyLimitOf(kind, limits);
  if (own.filter((t) => t >= dayStart).length >= dayLimit) return "DAILY_LIMIT";
  if (kind === "CONNECT" && own.filter((t) => t > now - WEEK_MS).length >= limits.connect_weekly) return "DAILY_LIMIT";
  const hourLimit = hourlyLimitOf(kind, limits);
  if (hourLimit !== null && own.filter((t) => t > now - HOUR_MS).length >= hourLimit) return "HOURLY_LIMIT";
  const all = events.map((e) => Date.parse(e.at));
  if (all.length > 0 && now < Math.max(...all) + limits.min_gap_minutes * MINUTE_MS) return "MIN_GAP";
  return null;
}

/**
 * The limits that hold one KIND of task back right now, in the order of the contract (daily, hourly, minimum gap), or null when none does. A message limit never holds back a
 * connect. `until` is the moment every limit of that kind has cleared (the latest of them); null when one of them is 0 (never).
 */
export function limitBlock(kind: TaskKind, events: readonly ClaimEvent[], limitsIn: LinkedinLimits, at: Date, timeZone: string): LimitBlock | null {
  const now = at.getTime();
  const limits = fullLimits(limitsIn);
  const usage = usageOf(events, at, timeZone);
  const of = events.filter((e) => e.kind === kind).map((e) => Date.parse(e.at));
  const blocks: { reason: LimitBlock["reason"]; until: number | null }[] = [];

  const dayLimit = dailyLimitOf(kind, limits);
  const dayCount = kind === "CONNECT" ? usage.day.connect : kind === "MESSAGE" ? usage.day.message : kind === "FIND_CONTACTS" ? usage.day.search : kind === "CHECK_REPLY" ? usage.day.reply_check : usage.day.check;
  if (dayCount >= dayLimit) blocks.push({ reason: "DAILY_LIMIT", until: dayLimit === 0 ? null : zonedNextDayStart(at, timeZone).getTime() });
  if (kind === "CONNECT" && usage.week.connect >= limits.connect_weekly) {
    blocks.push({ reason: "DAILY_LIMIT", until: limits.connect_weekly === 0 ? null : agesOutAt(of, limits.connect_weekly, WEEK_MS, now) }); // the weekly cap is reported as the larger daily one
  }
  const hourLimit = hourlyLimitOf(kind, limits);
  const hourCount = kind === "CONNECT" ? usage.hour.connect : kind === "MESSAGE" ? usage.hour.message : kind === "FIND_CONTACTS" ? usage.hour.search : 0;
  if (hourLimit !== null && hourCount >= hourLimit) blocks.push({ reason: "HOURLY_LIMIT", until: hourLimit === 0 ? null : agesOutAt(of, hourLimit, HOUR_MS, now) });
  const last = lastClaimOf(events, at);
  if (last !== null && now < last.getTime() + limits.min_gap_minutes * MINUTE_MS) blocks.push({ reason: "MIN_GAP", until: last.getTime() + limits.min_gap_minutes * MINUTE_MS });

  if (blocks.length === 0) return null;
  const never = blocks.some((b) => b.until === null);
  return { reason: blocks[0].reason, until: never ? null : new Date(Math.max(...blocks.map((b) => b.until as number))) };
}

/**
 * The earliest time any of these kinds may be handed out: the later of the window opening and the limits clearing, for the kind that gets there first. `null` when nothing is
 * holding any of the kinds back at `at`, and also when no time will ever free them (every limit is 0).
 */
export function nextAllowedAt(kinds: readonly TaskKind[], events: readonly ClaimEvent[], s: Pick<LinkedinSettingsInput, "limits" | keyof SendingWindow>, at: Date): Date | null {
  const status = windowStatus(at, s);
  const windowOpens = status.open ? at.getTime() : status.opensAt.getTime();
  let best: number | null = null;
  let heldBack = false;
  for (const kind of kinds) {
    const block = limitBlock(kind, events, s.limits, at, s.timezone);
    if (block && block.until === null) continue; // this kind can never run: it does not make the next time earlier
    let t = Math.max(windowOpens, block?.until?.getTime() ?? at.getTime());
    const there = windowStatus(new Date(t), s); // a limit that clears at midnight clears into a closed window: the kind runs when the window opens
    if (!there.open) t = there.opensAt.getTime();
    if (t > at.getTime()) heldBack = true;
    if (best === null || t < best) best = t;
  }
  return heldBack && best !== null && best > at.getTime() ? new Date(best) : null;
}

/** The poll interval the companion is told: the wait until `until` (or `fallbackSeconds`), never shorter than the contract's minimum and never longer than `capSeconds`. */
export function retryAfterSeconds(until: Date | null, at: Date, opts: { min: number; fallbackSeconds: number; capSeconds: number }): number {
  const raw = until === null ? opts.fallbackSeconds : Math.ceil((until.getTime() - at.getTime()) / 1000);
  return Math.max(opts.min, Math.min(opts.capSeconds, raw));
}

// ---------------------------------------------------------------------------------------------------------------------
// Settings
// ---------------------------------------------------------------------------------------------------------------------

/** The settings an organization has when it never saved any: the defaults of the contract, switched off, not paused, no kill switch. */
export function effectiveSettings(row: SettingsRow | null): Omit<SettingsRow, "updated_at" | "updated_by" | "limits"> & { limits: FullLimits; updated_at: string | null } {
  // a saved row may lack the three CR-018 limits (written before F2): they take the contract's defaults, so every limit below is a number
  if (row) return { ...row, limits: fullLimits(row.limits) };
  return {
    ...LINKEDIN_SETTINGS_DEFAULTS,
    limits: fullLimits(LINKEDIN_SETTINGS_DEFAULTS.limits),
    paused: false,
    pause_reason: null,
    paused_at: null,
    kill_switch: false,
    updated_at: null,
  };
}

/** What the companion is told in a heartbeat: why it is idle, in the contract's order (switched off, kill switch, pause), or ACTIVE. */
export function companionStateOf(s: { enabled: boolean; kill_switch: boolean; paused: boolean }): (typeof COMPANION_STATES)[number] {
  if (!s.enabled) return "DISABLED";
  if (s.kill_switch) return "KILLED";
  if (s.paused) return "PAUSED";
  return "ACTIVE";
}

const iso = (s: string): string => new Date(s).toISOString();

export function toSettingsView(row: SettingsRow | null, activeDevices: number): LinkedinSettingsView {
  const s = effectiveSettings(row);
  return {
    enabled: s.enabled,
    limits: { ...s.limits },
    window_start: s.window_start,
    window_end: s.window_end,
    weekdays_only: s.weekdays_only,
    timezone: s.timezone,
    request_expiry_days: s.request_expiry_days,
    message_wait_days_after_accept: s.message_wait_days_after_accept,
    paused: s.paused,
    pause_reason: s.pause_reason,
    paused_at: s.paused_at ? iso(s.paused_at) : null,
    kill_switch: s.kill_switch,
    ceilings: { ...LINKEDIN_LIMIT_CEILINGS, min_gap_floor: LINKEDIN_MIN_GAP_FLOOR },
    devices: activeDevices,
    updated_at: s.updated_at ? iso(s.updated_at) : null,
  };
}

/** Do these limits stay inside the ceilings and the minimum-gap range? A second line after the schema, used by the service before it writes. */
export function limitsWithinCeilings(l: LinkedinLimits): boolean {
  const C = LINKEDIN_LIMIT_CEILINGS;
  return (
    l.message_daily <= C.message_daily &&
    l.message_hourly <= C.message_hourly &&
    l.connect_daily <= C.connect_daily &&
    l.connect_hourly <= C.connect_hourly &&
    l.connect_weekly <= C.connect_weekly &&
    l.check_daily <= C.check_daily &&
    (l.search_daily ?? 0) <= C.search_daily &&
    (l.search_hourly ?? 0) <= C.search_hourly &&
    (l.reply_check_daily ?? 0) <= C.reply_check_daily &&
    l.min_gap_minutes >= LINKEDIN_MIN_GAP_FLOOR &&
    l.min_gap_minutes <= C.min_gap_minutes
  );
}

// ---------------------------------------------------------------------------------------------------------------------
// Connection and task rules that need only the rows
// ---------------------------------------------------------------------------------------------------------------------

const DAY_MS = 24 * HOUR_MS;

/**
 * The connection moves the DATABASE guard accepts. The guard cannot know who makes a move, so it enforces the union of the server's edges and the person's; the service enforces who.
 * The contact's SQL guard (supabase/migrations/20261215170000) lists exactly these, and tests/security/sql-policies-cr016.test.ts compares the two in both directions.
 */
export const contactGuardAllows = (from: ConnectionState, to: ConnectionState): boolean => connectionMoveAllowed(from, to, "server") || connectionMoveAllowed(from, to, "person");

/** Too many wrong pairing codes: this many in the last PAIRING_FAILURE_WINDOW_MINUTES refuse every attempt with the same sentence until the window has passed (E1.2). */
export const PAIRING_FAILURE_LIMIT = 300;
export const PAIRING_FAILURE_WINDOW_MINUTES = 10;

/** Whole days between two instants, rounded down; used by the 90-day rule. */
export const daysBetween = (fromIso: string, to: Date): number => Math.floor((to.getTime() - Date.parse(fromIso)) / DAY_MS);

/** The earliest moment a waiting message may run: the contact accepted at `connectedAt`, plus the wait after acceptance. */
export function runAfterOf(connectedAt: string, waitDays: number): string {
  return new Date(Date.parse(connectedAt) + waitDays * DAY_MS).toISOString();
}

/** Is this request pending for longer than the expiry days? */
export const requestExpired = (lastRequestAt: string | null, expiryDays: number, at: Date): boolean =>
  lastRequestAt !== null && at.getTime() >= Date.parse(lastRequestAt) + expiryDays * DAY_MS;

/** Is a pending contact due for a check: never checked, or not for LINKEDIN_CHECK_MIN_HOURS? */
export const checkDue = (checkedAt: string | null, minHours: number, at: Date): boolean => checkedAt === null || at.getTime() >= Date.parse(checkedAt) + minHours * HOUR_MS;

/** A lease runs out at this time; true when it has. */
export const leaseExpired = (leaseExpiresAt: string | null, at: Date): boolean => leaseExpiresAt !== null && Date.parse(leaseExpiresAt) <= at.getTime();

/** What a lease that ran out means for the task. */
export type LeaseOutcome = "REQUEUE" | "FAIL" | "DELIVERY_UNKNOWN";

/**
 * The one rule for a lease that ran out with no result. A rehearsal sent nothing, so it goes back to the queue. A MESSAGE that was claimed for real may already be in the person's inbox: it
 * is NEVER queued again (a second claim could send it twice) and ends NEEDS_PERSON with DELIVERY_UNKNOWN, with the organization paused. A connection request or a check goes back to the queue
 * while it has attempts left, and ends FAILED (LEASE_LOST) after LINKEDIN_MAX_ATTEMPTS claims; running one of them twice does no harm.
 */
export function leaseOutcome(t: Pick<TaskRow, "kind" | "attempts" | "rehearsed_at">): LeaseOutcome {
  if (t.rehearsed_at !== null) return "REQUEUE";
  if (t.kind === "MESSAGE") return "DELIVERY_UNKNOWN";
  // CR-018: a people search or a conversation read whose lease ran out ends FAILED at once (it is not handed out a second time: a page that did not answer in time is not asked again at once, and each claim
  // is one more look at LinkedIn). The system queues a new one later (the people step waits a day after a failure); a person may queue it again at once.
  if (t.kind === "FIND_CONTACTS" || t.kind === "CHECK_REPLY") return "FAIL";
  return t.attempts < LINKEDIN_MAX_ATTEMPTS ? "REQUEUE" : "FAIL";
}

/** How many real claims a task of this kind may have: a message, a people search and a conversation read one (never handed out twice), anything else LINKEDIN_MAX_ATTEMPTS. */
export const maxClaims = (kind: TaskKind): number => (kind === "MESSAGE" || kind === "FIND_CONTACTS" || kind === "CHECK_REPLY" ? 1 : LINKEDIN_MAX_ATTEMPTS);

export const isFinalTask = (state: TaskState): boolean => state === "COMPLETED" || state === "FAILED" || state === "CANCELLED" || state === "NEEDS_PERSON";

/** The usage a screen shows (numbers only, never a name). */
export function toUsageView(a: {
  events: readonly ClaimEvent[];
  settings: ReturnType<typeof effectiveSettings>;
  at: Date;
  tasks: { queued: number; waiting: number; claimed: number; needs_person: number };
  contacts: { total: number; connected: number; pending: number };
}): LinkedinUsage {
  const usage = usageOf(a.events, a.at, a.settings.timezone);
  return {
    day: { ...usage.day },
    hour: { ...usage.hour },
    week: { ...usage.week },
    limits: { ...a.settings.limits },
    next_allowed_at: nextAllowedAt(["CONNECT", "MESSAGE", "CHECK_CONNECTION"], a.events, a.settings, a.at)?.toISOString() ?? null,
    tasks: { ...a.tasks },
    contacts: { ...a.contacts },
  };
}

/**
 * What the Home numbers (CR-016 phase E2, `LinkedinHomeNumbers`) are counted from: numbers only, never a row. `requested_companies` and `connected_companies` count COMPANIES once however
 * many contacts they have; `waiting_tasks` is the tasks QUEUED or WAITING_FOR_CONNECTION; `needs_person_tasks` the tasks NEEDS_PERSON; `delivered_today` the MESSAGE tasks COMPLETED whose
 * finish time is inside the calendar day of the settings time zone.
 */
export interface LinkedinHomeCounts {
  requested_companies: number;
  connected_companies: number;
  waiting_tasks: number;
  needs_person_tasks: number;
  delivered_today: number;
}

/** The `linkedin` object of the Home summary: the switch and the pause from the settings (the defaults when the organization never saved any) and the counts. Numbers only. */
export function toHomeNumbers(settings: Pick<SettingsRow, "enabled" | "paused" | "kill_switch">, counts: LinkedinHomeCounts): LinkedinHomeNumbers {
  const n = (v: number): number => (Number.isFinite(v) && v > 0 ? Math.floor(v) : 0);
  return {
    enabled: settings.enabled,
    paused: settings.paused,
    kill_switch: settings.kill_switch,
    requested_companies: n(counts.requested_companies),
    connected_companies: n(counts.connected_companies),
    waiting_tasks: n(counts.waiting_tasks),
    needs_person_tasks: n(counts.needs_person_tasks),
    delivered_today: n(counts.delivered_today),
  };
}

// ---------------------------------------------------------------------------------------------------------------------
// Views (Reviewer and Admin only for the two that carry a name or a link)
// ---------------------------------------------------------------------------------------------------------------------

/** `added_by` is the member's user id (the same opaque id GET /api/members gives); "unknown" once that member's account was deleted. */
export const UNKNOWN_MEMBER = "unknown";

export function toContactView(row: ContactRow): ContactView {
  return {
    id: row.id,
    company_id: row.company_id,
    name: row.name,
    profile_url: row.profile_url,
    connection_state: row.connection_state,
    connection_changed_at: row.connection_changed_at ? iso(row.connection_changed_at) : null,
    connection_checked_at: row.connection_checked_at ? iso(row.connection_checked_at) : null,
    last_request_at: row.last_request_at ? iso(row.last_request_at) : null,
    // null: the people search found it (no member added it); "unknown": a member added it and that account was deleted
    added_by: row.added_by ?? (row.source === "companion_search" ? null : UNKNOWN_MEMBER),
    source: row.source,
    do_not_contact: row.do_not_contact,
    created_at: iso(row.created_at),
  };
}

export function toTaskView(row: TaskRow, names: { company_name: string; contact_name: string | null }): TaskView {
  return {
    id: row.id,
    kind: row.kind,
    state: row.state,
    company_id: row.company_id,
    company_name: names.company_name,
    contact_id: row.contact_id,
    contact_name: names.contact_name,
    draft_id: row.draft_id,
    draft_version: row.draft_version,
    queued_by: row.queued_by, // null: the system queued it (the Autopilot, or a check the server made itself); never a person's id
    queued_at: iso(row.queued_at),
    run_after: row.run_after ? iso(row.run_after) : null,
    claimed_at: row.claimed_at ? iso(row.claimed_at) : null,
    finished_at: row.finished_at ? iso(row.finished_at) : null,
    attempts: row.attempts,
    result_code: row.result_code,
    needs_person_code: row.needs_person_code,
    outreach_id: row.outreach_id,
  };
}

export function toDeviceView(row: DeviceRow): DeviceView {
  return {
    id: row.id,
    label: row.label,
    paired_by: row.paired_by ?? UNKNOWN_MEMBER,
    created_at: iso(row.created_at),
    last_seen_at: row.last_seen_at ? iso(row.last_seen_at) : null,
    revoked_at: row.revoked_at ? iso(row.revoked_at) : null,
  };
}

// ---------------------------------------------------------------------------------------------------------------------
// Hashes, device tokens and pairing codes (D4: shown once, stored as SHA-256 only)
// ---------------------------------------------------------------------------------------------------------------------

/** SHA-256 of a text, as 64 lower-case hex characters. */
export const sha256Hex = (text: string): string => createHash("sha256").update(text, "utf8").digest("hex");

/** The 32 symbols of a pairing code: no I, O, 0 or 1 (they are mistaken for each other). `PAIRING_CODE_RE` in the contract accepts exactly these. */
export const PAIRING_CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
export const PAIRING_CODE_LENGTH = 8;

/** A new one-time pairing code (8 symbols of the alphabet, 40 bits). */
export function generatePairingCode(): string {
  let code = "";
  for (let i = 0; i < PAIRING_CODE_LENGTH; i += 1) code += PAIRING_CODE_ALPHABET[randomInt(PAIRING_CODE_ALPHABET.length)];
  return code;
}

/** A new device token: `stc_` and 64 hex characters (256 random bits). */
export function generateDeviceToken(): string {
  return `stc_${randomBytes(32).toString("hex")}`;
}

/** The stored form of a pairing code: the hash of its upper-case form. */
export const hashPairingCode = (code: string): string => sha256Hex(code.trim().toUpperCase());
/** The stored form of a device token. */
export const hashDeviceToken = (token: string): string => sha256Hex(token);

export const isPairingCode = (code: string): boolean => PAIRING_CODE_RE.test(code);

/** The device token of an `Authorization: Bearer stc_...` header, or null when the header is missing or is not exactly that. */
export function bearerTokenOf(header: string | null): string | null {
  if (header === null) return null;
  const m = /^Bearer (\S+)$/.exec(header.trim());
  return m && DEVICE_TOKEN_RE.test(m[1]) ? m[1] : null;
}
