/**
 * CR-016 phase E1, the pure rules (lib/domain/linkedin.ts, lib/domain/draft-linkedin.ts, lib/domain/linkedin-codes.ts): the sending window and the weekday rule in a time zone, the
 * calendar day, the hour and the week, the limit and minimum-gap arithmetic, the next time a task may run, the settings, the connection and task rules, the views, the text hash, the
 * device token and the pairing code. No database, no network, no clock of its own: every function is given the time it works with.
 */
import { describe, expect, it } from "vitest";
import {
  CONNECTION_STATES,
  DEVICE_TOKEN_RE,
  FOLLOW_UP_NOT_NEEDED_MESSAGE,
  LINKEDIN_AUDIT_ACTIONS,
  LINKEDIN_LIMIT_CEILINGS,
  LINKEDIN_MAX_ATTEMPTS,
  LINKEDIN_MESSAGE_MAX_CHARS,
  LINKEDIN_SETTINGS_DEFAULTS,
  NEEDS_PERSON_CODES,
  NO_TASK_REASONS,
  PAIRING_CODE_RE,
  TASK_FINAL_STATES,
  TASK_STATES,
  ContactView,
  DeviceView,
  LinkedinHomeNumbers,
  LinkedinSettingsView,
  LinkedinUsage,
  TaskView,
  connectionMoveAllowed,
  type ConnectionState,
  type LinkedinLimits,
  type TaskKind,
} from "@/lib/contracts";
import { claimDraftProblem, companionText, queueDraftProblem } from "./draft-linkedin";
import { linkedinCopyText, type DraftRow } from "./draft-facts";
import { CANCEL_CODES, CANCEL_MESSAGE, isCancelCode, LINKEDIN_DELIVERY_UNKNOWN_MESSAGE, LINKEDIN_OFFBOARDED_ACTION, RESULT_REFUSAL_REASONS, SERVER_FAILURE_CODES } from "./linkedin-codes";
import {
  PAIRING_CODE_ALPHABET,
  PAIRING_CODE_LENGTH,
  UNKNOWN_MEMBER,
  bearerTokenOf,
  checkDue,
  companionStateOf,
  contactGuardAllows,
  daysBetween,
  effectiveSettings,
  generateDeviceToken,
  generatePairingCode,
  hashDeviceToken,
  hashPairingCode,
  hhmmToMinutes,
  isFinalTask,
  isKnownTimeZone,
  isPairingCode,
  lastClaimOf,
  leaseExpired,
  leaseOutcome,
  claimBlockReason,
  limitBlock,
  limitsWithinCeilings,
  maxClaims,
  nextAllowedAt,
  requestExpired,
  retryAfterSeconds,
  runAfterOf,
  sha256Hex,
  toContactView,
  toDeviceView,
  toHomeNumbers,
  toSettingsView,
  toTaskView,
  toUsageView,
  usageOf,
  weekdayOfDate,
  windowStatus,
  zonedDate,
  zonedDayStart,
  zonedLocalToInstant,
  zonedMinutesOfDay,
  zonedNextDayStart,
  zonedParts,
  type ClaimEvent,
  type ContactRow,
  type DeviceRow,
  type SendingWindow,
  type TaskRow,
} from "./linkedin";

const at = (iso: string) => new Date(iso);
const HOUR = 3_600_000;
const LIMITS: LinkedinLimits = { ...LINKEDIN_SETTINGS_DEFAULTS.limits };
const ev = (kind: TaskKind, iso: string): ClaimEvent => ({ kind, at: iso });
const WINDOW: SendingWindow = { window_start: "08:00", window_end: "18:00", weekdays_only: true, timezone: "UTC" };

describe("time zones: the wall clock of an instant, the calendar day and its edges", () => {
  it("reads the wall clock in winter and summer time (London, New York) and in a zone with a half hour offset (Kolkata)", () => {
    expect(zonedParts(at("2026-12-15T10:00:00Z"), "Europe/London")).toMatchObject({ year: 2026, month: 12, day: 15, hour: 10, minute: 0, weekday: 2 });
    expect(zonedParts(at("2026-06-15T10:00:00Z"), "Europe/London")).toMatchObject({ hour: 11 });
    expect(zonedParts(at("2026-12-15T14:00:00Z"), "America/New_York")).toMatchObject({ hour: 9 });
    expect(zonedParts(at("2026-06-15T13:00:00Z"), "America/New_York")).toMatchObject({ hour: 9 });
    expect(zonedParts(at("2026-12-15T10:00:00Z"), "Asia/Kolkata")).toMatchObject({ hour: 15, minute: 30 });
  });

  it("moves the calendar date across midnight in both directions (Tokyo ahead of UTC, Los Angeles behind it)", () => {
    expect(zonedDate(at("2026-12-15T23:30:00Z"), "Asia/Tokyo")).toBe("2026-12-16");
    expect(zonedDate(at("2026-12-15T00:30:00Z"), "America/Los_Angeles")).toBe("2026-12-14");
    expect(zonedMinutesOfDay(at("2026-12-15T23:30:00Z"), "Asia/Tokyo")).toBe(8 * 60 + 30);
    expect(zonedParts(at("2026-12-15T00:00:00Z"), "UTC").hour).toBe(0); // 24 is never reported for midnight
  });

  it("turns a wall-clock time back into an instant, and the two agree (also on a summer-time day)", () => {
    expect(zonedLocalToInstant("2026-12-15", 9 * 60, "America/New_York").toISOString()).toBe("2026-12-15T14:00:00.000Z");
    expect(zonedLocalToInstant("2026-06-15", 9 * 60, "America/New_York").toISOString()).toBe("2026-06-15T13:00:00.000Z");
    expect(zonedLocalToInstant("2026-12-16", 0, "Asia/Tokyo").toISOString()).toBe("2026-12-15T15:00:00.000Z");
    for (const tz of ["UTC", "Europe/London", "America/New_York", "Asia/Kolkata", "Pacific/Auckland"]) {
      const instant = zonedLocalToInstant("2026-03-20", 17 * 60 + 30, tz);
      expect(zonedDate(instant, tz)).toBe("2026-03-20");
      expect(zonedMinutesOfDay(instant, tz)).toBe(17 * 60 + 30);
    }
  });

  it("the calendar day starts at local midnight: 23 hours long on the spring clock change, 25 on the autumn one, 24 otherwise", () => {
    const length = (iso: string, tz: string) => (zonedNextDayStart(at(iso), tz).getTime() - zonedDayStart(at(iso), tz).getTime()) / HOUR;
    expect(length("2026-03-08T18:00:00Z", "America/New_York")).toBe(23);
    expect(length("2026-11-01T18:00:00Z", "America/New_York")).toBe(25);
    expect(length("2026-12-15T10:00:00Z", "America/New_York")).toBe(24);
    expect(zonedDayStart(at("2026-12-15T10:00:00Z"), "Asia/Tokyo").toISOString()).toBe("2026-12-14T15:00:00.000Z");
    expect(zonedDayStart(at("2026-12-15T10:00:00Z"), "UTC").toISOString()).toBe("2026-12-15T00:00:00.000Z");
  });

  it("knows the weekday of a date, and which zone names exist", () => {
    expect(weekdayOfDate("2026-12-15")).toBe(2);
    expect(weekdayOfDate("2026-12-19")).toBe(6);
    expect(weekdayOfDate("2026-12-20")).toBe(0);
    expect(isKnownTimeZone("Europe/London")).toBe(true);
    expect(isKnownTimeZone("Mars/Olympus")).toBe(false);
    expect(isKnownTimeZone("")).toBe(false);
    expect(hhmmToMinutes("08:30")).toBe(510);
  });
});

describe("the sending window: start inclusive, end exclusive, weekdays only, in the settings' time zone", () => {
  it("is open from the start minute until the minute before the end, and closed outside", () => {
    expect(windowStatus(at("2026-12-15T07:59:00Z"), WINDOW)).toMatchObject({ open: false, why: "BEFORE_START" });
    expect(windowStatus(at("2026-12-15T08:00:00Z"), WINDOW)).toEqual({ open: true });
    expect(windowStatus(at("2026-12-15T17:59:00Z"), WINDOW)).toEqual({ open: true });
    expect(windowStatus(at("2026-12-15T18:00:00Z"), WINDOW)).toMatchObject({ open: false, why: "AFTER_END" });
  });

  it("says when it opens next: later today before the start, tomorrow after the end, Monday from Friday evening and from the weekend", () => {
    const opens = (iso: string, w: SendingWindow = WINDOW) => {
      const s = windowStatus(at(iso), w);
      return s.open ? "open" : s.opensAt.toISOString();
    };
    expect(opens("2026-12-15T06:00:00Z")).toBe("2026-12-15T08:00:00.000Z");
    expect(opens("2026-12-15T19:00:00Z")).toBe("2026-12-16T08:00:00.000Z");
    expect(opens("2026-12-18T19:00:00Z")).toBe("2026-12-21T08:00:00.000Z"); // Friday evening: Monday
    expect(opens("2026-12-19T12:00:00Z")).toBe("2026-12-21T08:00:00.000Z"); // Saturday
    expect(opens("2026-12-20T12:00:00Z")).toBe("2026-12-21T08:00:00.000Z"); // Sunday
    expect(windowStatus(at("2026-12-19T12:00:00Z"), WINDOW)).toMatchObject({ why: "WEEKEND" });
    expect(opens("2026-12-19T12:00:00Z", { ...WINDOW, weekdays_only: false })).toBe("open");
    expect(opens("2026-12-19T19:00:00Z", { ...WINDOW, weekdays_only: false })).toBe("2026-12-20T08:00:00.000Z");
  });

  it("uses the wall clock of the zone: 09:00 in New York is open at 14:00 UTC in winter and 13:00 UTC in summer, and 18:00 there is closed", () => {
    const ny: SendingWindow = { window_start: "09:00", window_end: "18:00", weekdays_only: true, timezone: "America/New_York" };
    expect(windowStatus(at("2026-12-15T13:59:00Z"), ny)).toMatchObject({ open: false, why: "BEFORE_START" });
    expect(windowStatus(at("2026-12-15T14:00:00Z"), ny)).toEqual({ open: true });
    expect(windowStatus(at("2026-12-15T22:59:00Z"), ny)).toEqual({ open: true });
    expect(windowStatus(at("2026-12-15T23:00:00Z"), ny)).toMatchObject({ open: false, why: "AFTER_END" });
    expect(windowStatus(at("2026-06-15T12:59:00Z"), ny)).toMatchObject({ open: false });
    expect(windowStatus(at("2026-06-15T13:00:00Z"), ny)).toEqual({ open: true });
  });

  it("decides the weekday in the zone, not in UTC: Friday 23:30 UTC is already Saturday in Tokyo, Monday 00:30 UTC is still Sunday in Los Angeles", () => {
    const tokyo: SendingWindow = { window_start: "08:00", window_end: "18:00", weekdays_only: true, timezone: "Asia/Tokyo" };
    expect(windowStatus(at("2026-12-18T23:30:00Z"), tokyo)).toMatchObject({ open: false, why: "WEEKEND" }); // Saturday 08:30 in Tokyo
    expect(windowStatus(at("2026-12-20T23:30:00Z"), tokyo)).toEqual({ open: true }); // Monday 08:30 in Tokyo, still Sunday in UTC
    const la: SendingWindow = { window_start: "08:00", window_end: "18:00", weekdays_only: true, timezone: "America/Los_Angeles" };
    expect(windowStatus(at("2026-12-21T00:30:00Z"), la)).toMatchObject({ open: false }); // Sunday 16:30 in Los Angeles
    expect(windowStatus(at("2026-12-21T16:00:00Z"), la)).toEqual({ open: true }); // Monday 08:00 in Los Angeles
  });
});

describe("usage: the day is the calendar day of the zone, the hour the last 60 minutes, the week the last 7 days", () => {
  it("counts by kind and ignores a claim in the future", () => {
    const events = [ev("MESSAGE", "2026-12-15T08:00:00Z"), ev("MESSAGE", "2026-12-15T09:00:00Z"), ev("CONNECT", "2026-12-15T09:30:00Z"), ev("CHECK_CONNECTION", "2026-12-15T09:40:00Z"), ev("MESSAGE", "2026-12-15T11:00:00Z")];
    const u = usageOf(events, at("2026-12-15T10:00:00Z"), "UTC");
    expect(u.day).toEqual({ connect: 1, message: 2, check: 1, search: 0, reply_check: 0 });
    expect(u.hour).toEqual({ connect: 1, message: 0, search: 0 }); // the message at 09:00 is exactly 60 minutes ago
    expect(u.week).toEqual({ connect: 1 });
  });

  it("the day starts at local midnight (Los Angeles: 23:30 on the 14th is a different day from 00:30 on the 15th, though one hour apart in UTC)", () => {
    const events = [ev("MESSAGE", "2026-12-15T07:30:00Z")]; // 23:30 on the 14th in Los Angeles
    expect(usageOf(events, at("2026-12-15T07:45:00Z"), "America/Los_Angeles").day.message).toBe(1);
    expect(usageOf(events, at("2026-12-15T08:30:00Z"), "America/Los_Angeles").day.message).toBe(0); // 00:30 on the 15th
    expect(usageOf(events, at("2026-12-15T08:30:00Z"), "UTC").day.message).toBe(1);
  });

  it("the hour is the last 60 minutes with the oldest edge outside, and the week the last 7 days of connection requests only", () => {
    const now = at("2026-12-15T10:00:00Z");
    expect(usageOf([ev("MESSAGE", "2026-12-15T09:00:00Z")], now, "UTC").hour.message).toBe(0); // exactly 60 minutes ago is outside
    expect(usageOf([ev("MESSAGE", "2026-12-15T09:00:01Z")], now, "UTC").hour.message).toBe(1);
    expect(usageOf([ev("CONNECT", "2026-12-08T10:00:00Z")], now, "UTC").week.connect).toBe(0); // exactly 7 days ago is outside
    expect(usageOf([ev("CONNECT", "2026-12-08T10:00:01Z")], now, "UTC").week.connect).toBe(1);
    expect(usageOf([ev("MESSAGE", "2026-12-14T10:00:00Z")], now, "UTC").week).toEqual({ connect: 0 });
  });

  it("finds the latest claim at or before the instant", () => {
    const events = [ev("MESSAGE", "2026-12-15T08:00:00Z"), ev("CONNECT", "2026-12-15T09:30:00Z"), ev("MESSAGE", "2026-12-15T12:00:00Z")];
    expect(lastClaimOf(events, at("2026-12-15T10:00:00Z"))?.toISOString()).toBe("2026-12-15T09:30:00.000Z");
    expect(lastClaimOf(events, at("2026-12-15T07:00:00Z"))).toBeNull();
    expect(lastClaimOf([], at("2026-12-15T07:00:00Z"))).toBeNull();
  });
});

describe("limits and the minimum gap", () => {
  const now = at("2026-12-15T10:00:00Z");

  it("nothing blocks when nothing was claimed", () => {
    for (const kind of ["CONNECT", "MESSAGE", "CHECK_CONNECTION"] as const) expect(limitBlock(kind, [], LIMITS, now, "UTC")).toBeNull();
  });

  it("the daily limit blocks at the limit and clears at the next local midnight", () => {
    const events = [ev("MESSAGE", "2026-12-15T06:00:00Z"), ev("MESSAGE", "2026-12-15T07:00:00Z")];
    expect(limitBlock("MESSAGE", events, { ...LIMITS, message_daily: 3 }, now, "UTC")).toBeNull();
    const block = limitBlock("MESSAGE", events, { ...LIMITS, message_daily: 2 }, now, "UTC");
    expect(block?.reason).toBe("DAILY_LIMIT");
    expect(block?.until?.toISOString()).toBe("2026-12-16T00:00:00.000Z");
    expect(limitBlock("MESSAGE", events, { ...LIMITS, message_daily: 2 }, at("2026-12-16T00:00:00Z"), "UTC")).toBeNull();
  });

  it("the daily limit is counted per calendar day of the zone", () => {
    const events = [ev("MESSAGE", "2026-12-15T07:30:00Z")]; // 23:30 on the 14th in Los Angeles
    const l = { ...LIMITS, message_daily: 1, min_gap_minutes: 2 };
    expect(limitBlock("MESSAGE", events, l, at("2026-12-15T09:00:00Z"), "America/Los_Angeles")).toBeNull(); // 01:00 on the 15th: a new day there
    expect(limitBlock("MESSAGE", events, l, at("2026-12-15T09:00:00Z"), "UTC")?.reason).toBe("DAILY_LIMIT");
  });

  it("the hourly limit blocks until the oldest claim in the hour ages out", () => {
    const events = [ev("MESSAGE", "2026-12-15T09:10:00Z"), ev("MESSAGE", "2026-12-15T09:30:00Z")];
    const block = limitBlock("MESSAGE", events, { ...LIMITS, message_hourly: 2, min_gap_minutes: 2 }, now, "UTC");
    expect(block?.reason).toBe("HOURLY_LIMIT");
    expect(block?.until?.toISOString()).toBe("2026-12-15T10:10:00.000Z");
  });

  it("the minimum gap counts the last claim of ANY kind, and its end is when it may run again", () => {
    const events = [ev("CHECK_CONNECTION", "2026-12-15T09:58:00Z")];
    const block = limitBlock("MESSAGE", events, LIMITS, now, "UTC"); // 4 minutes: 09:58 + 4 = 10:02
    expect(block?.reason).toBe("MIN_GAP");
    expect(block?.until?.toISOString()).toBe("2026-12-15T10:02:00.000Z");
    expect(limitBlock("MESSAGE", events, LIMITS, at("2026-12-15T10:02:00Z"), "UTC")).toBeNull();
  });

  it("claimBlockReason is the database's own rule: it counts EVERY recorded claim, also one stamped after the instant (limitBlock ignores such a claim: it is the service's look, the atomic claim decides)", () => {
    const later = [ev("MESSAGE", "2026-12-15T10:30:00Z")];
    expect(limitBlock("MESSAGE", later, { ...LIMITS, message_daily: 1 }, now, "UTC")).toBeNull();
    expect(claimBlockReason("MESSAGE", later, { ...LIMITS, message_daily: 1 }, now, "UTC")).toBe("DAILY_LIMIT");
    expect(claimBlockReason("MESSAGE", later, { ...LIMITS, message_daily: 5, message_hourly: 1 }, now, "UTC")).toBe("HOURLY_LIMIT");
    expect(claimBlockReason("MESSAGE", [ev("CHECK_CONNECTION", "2026-12-15T10:03:59Z")], LIMITS, now, "UTC")).toBe("MIN_GAP"); // 4 minutes: 10:03:59 + 4 minutes is after 10:00
    expect(claimBlockReason("MESSAGE", [ev("CHECK_CONNECTION", "2026-12-15T09:56:00Z")], LIMITS, now, "UTC")).toBeNull(); // exactly 4 minutes: the gap is over
    expect(claimBlockReason("CONNECT", [ev("CONNECT", "2026-12-16T10:00:00Z")], { ...LIMITS, connect_weekly: 1 }, now, "UTC")).toBe("DAILY_LIMIT"); // the weekly cap, a claim a day later
    expect(claimBlockReason("MESSAGE", [ev("CONNECT", "2026-12-15T11:00:00Z")], { ...LIMITS, message_daily: 1, message_hourly: 1, min_gap_minutes: 2 }, now, "UTC")).toBe("MIN_GAP"); // another kind counts for the gap only
    expect(claimBlockReason("MESSAGE", [], LIMITS, now, "UTC")).toBeNull();
  });

  it("the three limits are reported in the contract's order (daily, hourly, gap) and clear together: `until` is the latest of them", () => {
    const events = [ev("MESSAGE", "2026-12-15T09:58:00Z")];
    const block = limitBlock("MESSAGE", events, { ...LIMITS, message_daily: 1, message_hourly: 1 }, now, "UTC");
    expect(block?.reason).toBe("DAILY_LIMIT");
    expect(block?.until?.toISOString()).toBe("2026-12-16T00:00:00.000Z");
    expect(NO_TASK_REASONS.indexOf("DAILY_LIMIT")).toBeLessThan(NO_TASK_REASONS.indexOf("HOURLY_LIMIT"));
    expect(NO_TASK_REASONS.indexOf("HOURLY_LIMIT")).toBeLessThan(NO_TASK_REASONS.indexOf("MIN_GAP"));
  });

  it("each kind has its own budget: a message limit never holds back a connection request, but the gap holds back every kind", () => {
    const events = [ev("MESSAGE", "2026-12-15T06:00:00Z"), ev("MESSAGE", "2026-12-15T07:00:00Z")];
    const l = { ...LIMITS, message_daily: 2 };
    expect(limitBlock("MESSAGE", events, l, now, "UTC")?.reason).toBe("DAILY_LIMIT");
    expect(limitBlock("CONNECT", events, l, now, "UTC")).toBeNull();
    expect(limitBlock("CHECK_CONNECTION", events, l, now, "UTC")).toBeNull();
    expect(limitBlock("CONNECT", [ev("MESSAGE", "2026-12-15T09:59:00Z")], l, now, "UTC")?.reason).toBe("MIN_GAP");
  });

  it("the weekly connection cap blocks too (reported as the daily limit), and a check has no hourly limit", () => {
    const week = ["2026-12-09T10:00:00Z", "2026-12-10T10:00:00Z", "2026-12-11T10:00:00Z"].map((t) => ev("CONNECT", t));
    const block = limitBlock("CONNECT", week, { ...LIMITS, connect_weekly: 3 }, now, "UTC");
    expect(block?.reason).toBe("DAILY_LIMIT");
    expect(block?.until?.toISOString()).toBe("2026-12-16T10:00:00.000Z"); // the oldest of the three leaves the week
    const checks = Array.from({ length: 5 }, (_, i) => ev("CHECK_CONNECTION", `2026-12-15T0${i + 1}:00:00Z`));
    expect(limitBlock("CHECK_CONNECTION", checks, { ...LIMITS, check_daily: 100 }, now, "UTC")).toBeNull();
  });

  it("a limit of 0 blocks for good: no time is named", () => {
    expect(limitBlock("MESSAGE", [], { ...LIMITS, message_daily: 0 }, now, "UTC")).toEqual({ reason: "DAILY_LIMIT", until: null });
    expect(limitBlock("CONNECT", [], { ...LIMITS, connect_hourly: 0 }, now, "UTC")).toEqual({ reason: "HOURLY_LIMIT", until: null });
  });

  it("the next allowed time is the later of the window opening and the limit clearing, for the kind that gets there first; null when nothing holds anything back", () => {
    const s = { limits: { ...LIMITS, message_daily: 1 }, ...WINDOW };
    expect(nextAllowedAt(["MESSAGE", "CONNECT"], [], s, now)).toBeNull();
    expect(nextAllowedAt(["MESSAGE"], [ev("MESSAGE", "2026-12-15T08:00:00Z")], s, now)?.toISOString()).toBe("2026-12-16T08:00:00.000Z"); // limit clears at midnight, the window opens at 08:00
    expect(nextAllowedAt(["MESSAGE", "CONNECT"], [ev("MESSAGE", "2026-12-15T08:00:00Z")], s, now)).toBeNull(); // a connection request may run now
    expect(nextAllowedAt(["MESSAGE"], [], s, at("2026-12-15T19:00:00Z"))?.toISOString()).toBe("2026-12-16T08:00:00.000Z"); // the window is closed
    expect(nextAllowedAt(["MESSAGE"], [], { ...s, limits: { ...s.limits, message_daily: 0 } }, now)).toBeNull(); // never
  });

  it("the retry interval is the wait, never shorter than the minimum or longer than the cap, and the fallback when no time is known", () => {
    const o = { min: 30, fallbackSeconds: 120, capSeconds: 900 };
    expect(retryAfterSeconds(at("2026-12-15T10:10:00Z"), now, o)).toBe(600);
    expect(retryAfterSeconds(at("2026-12-15T10:00:05Z"), now, o)).toBe(30);
    expect(retryAfterSeconds(at("2026-12-16T10:00:00Z"), now, o)).toBe(900);
    expect(retryAfterSeconds(null, now, o)).toBe(120);
    expect(retryAfterSeconds(at("2026-12-14T10:00:00Z"), now, o)).toBe(30);
  });
});

describe("settings", () => {
  const row = (over: Partial<Parameters<typeof toSettingsView>[0] & object> = {}) => ({
    ...effectiveSettings(null),
    updated_at: "2026-12-15T10:00:00.000Z",
    updated_by: null,
    ...over,
  });

  it("an organization that never saved settings has the contract's defaults, switched off, not paused, no kill switch", () => {
    const s = effectiveSettings(null);
    expect(s).toMatchObject({ ...LINKEDIN_SETTINGS_DEFAULTS, paused: false, pause_reason: null, kill_switch: false, updated_at: null });
    expect(s.enabled).toBe(false);
    expect(s.limits).not.toBe(LINKEDIN_SETTINGS_DEFAULTS.limits); // a copy: nothing can change the defaults
  });

  it("the view carries the ceilings, the device count and the contract's shape, for a saved row and for none", () => {
    // `ceilings` is checked by hand: the contract's own `LinkedinSettingsView` cannot parse (it spreads plain numbers into z.object), reported to the coordinator; every other field is parsed.
    const parsed = (v: object) => LinkedinSettingsView.omit({ ceilings: true }).parse(Object.fromEntries(Object.entries(v).filter(([k]) => k !== "ceilings")));
    const none = toSettingsView(null, 0);
    parsed(none);
    expect(none).toMatchObject({ enabled: false, devices: 0, updated_at: null, ceilings: { ...LINKEDIN_LIMIT_CEILINGS, min_gap_floor: 2 } });
    const saved = toSettingsView({ ...row({ enabled: true, paused: true, pause_reason: "NEEDS_PERSON", paused_at: "2026-12-15T10:05:00.000Z" }) } as never, 2);
    parsed(saved);
    expect(saved).toMatchObject({ enabled: true, paused: true, pause_reason: "NEEDS_PERSON", devices: 2 });
  });

  it("tells the companion why it is idle in the contract's order: switched off, then kill switch, then pause", () => {
    expect(companionStateOf({ enabled: false, kill_switch: true, paused: true })).toBe("DISABLED");
    expect(companionStateOf({ enabled: true, kill_switch: true, paused: true })).toBe("KILLED");
    expect(companionStateOf({ enabled: true, kill_switch: false, paused: true })).toBe("PAUSED");
    expect(companionStateOf({ enabled: true, kill_switch: false, paused: false })).toBe("ACTIVE");
  });

  it("keeps limits inside the ceilings and the gap inside its range", () => {
    expect(limitsWithinCeilings(LIMITS)).toBe(true);
    expect(limitsWithinCeilings({ ...LIMITS, message_daily: LINKEDIN_LIMIT_CEILINGS.message_daily })).toBe(true);
    for (const key of ["message_daily", "message_hourly", "connect_daily", "connect_hourly", "connect_weekly", "check_daily"] as const) {
      expect(limitsWithinCeilings({ ...LIMITS, [key]: LINKEDIN_LIMIT_CEILINGS[key] + 1 }), key).toBe(false);
    }
    expect(limitsWithinCeilings({ ...LIMITS, min_gap_minutes: 1 })).toBe(false);
    expect(limitsWithinCeilings({ ...LIMITS, min_gap_minutes: 61 })).toBe(false);
  });
});

describe("connection and task rules", () => {
  it("the database guard allows exactly the union of the server's moves and the person's moves", () => {
    for (const from of CONNECTION_STATES) {
      for (const to of CONNECTION_STATES) {
        expect(contactGuardAllows(from, to), `${from} to ${to}`).toBe(connectionMoveAllowed(from, to, "server") || connectionMoveAllowed(from, to, "person"));
      }
    }
    expect(contactGuardAllows("CONNECTED", "REQUEST_QUEUED")).toBe(false);
    expect(contactGuardAllows("NOT_CONNECTED", "REQUEST_PENDING")).toBe(false);
    expect(contactGuardAllows("REQUEST_QUEUED", "NOT_CONNECTED")).toBe(true); // the server: the task ended without a request
    expect(contactGuardAllows("NOT_ACCEPTED", "CONNECTED")).toBe(true); // the person
  });

  it("counts whole days (rounded down) for the 90-day rule", () => {
    expect(daysBetween("2026-09-16T10:00:00.000Z", at("2026-12-15T10:00:00Z"))).toBe(90);
    expect(daysBetween("2026-09-16T10:00:01.000Z", at("2026-12-15T10:00:00Z"))).toBe(89);
    expect(daysBetween("2026-12-15T10:00:00.000Z", at("2026-12-15T10:00:00Z"))).toBe(0);
  });

  it("a waiting message may run the wait after the acceptance; a request expires after its days; a check is due after 20 hours; a lease runs out at its time", () => {
    expect(runAfterOf("2026-12-15T10:00:00.000Z", 1)).toBe("2026-12-16T10:00:00.000Z");
    expect(runAfterOf("2026-12-15T10:00:00.000Z", 0)).toBe("2026-12-15T10:00:00.000Z");
    expect(requestExpired("2026-11-24T10:00:00.000Z", 21, at("2026-12-15T10:00:00Z"))).toBe(true);
    expect(requestExpired("2026-11-24T10:00:01.000Z", 21, at("2026-12-15T10:00:00Z"))).toBe(false);
    expect(requestExpired(null, 21, at("2026-12-15T10:00:00Z"))).toBe(false);
    expect(checkDue(null, 20, at("2026-12-15T10:00:00Z"))).toBe(true);
    expect(checkDue("2026-12-14T14:00:00.000Z", 20, at("2026-12-15T10:00:00Z"))).toBe(true);
    expect(checkDue("2026-12-14T14:00:01.000Z", 20, at("2026-12-15T10:00:00Z"))).toBe(false);
    expect(leaseExpired("2026-12-15T10:00:00.000Z", at("2026-12-15T10:00:00Z"))).toBe(true);
    expect(leaseExpired("2026-12-15T10:00:01.000Z", at("2026-12-15T10:00:00Z"))).toBe(false);
    expect(leaseExpired(null, at("2026-12-15T10:00:00Z"))).toBe(false);
  });

  it("final task states are exactly the contract's four", () => {
    for (const s of TASK_STATES) expect(isFinalTask(s), s).toBe(TASK_FINAL_STATES.includes(s));
  });

  it("every cancel code has a plain sentence, the server's own failure codes are fixed words, and a code is recognised or not", () => {
    for (const code of CANCEL_CODES) {
      expect(CANCEL_MESSAGE[code].length, code).toBeGreaterThan(10);
      expect(code).toMatch(/^[A-Z_]{2,40}$/);
      expect(isCancelCode(code)).toBe(true);
    }
    for (const code of SERVER_FAILURE_CODES) expect(code).toMatch(/^[A-Z_]{2,40}$/);
    expect([...SERVER_FAILURE_CODES]).toEqual(["LEASE_LOST"]); // a hash that differs ends NEEDS_PERSON (DELIVERY_UNKNOWN), never FAILED
    expect(CANCEL_MESSAGE.FOLLOW_UP_NOT_NEEDED).toBe(FOLLOW_UP_NOT_NEEDED_MESSAGE); // one sentence for the refusal and the cancel
    expect(isCancelCode("TIMEOUT")).toBe(false);
    expect(isCancelCode(null)).toBe(false);
  });

  it("a member who left (M5b-I24): its cancel code is in the closed list with a plain sentence that names nobody, and the offboarding audit action is one fixed word that is not a contact or a person", () => {
    expect(CANCEL_CODES).toContain("QUEUER_REMOVED");
    expect(isCancelCode("QUEUER_REMOVED")).toBe(true);
    // CR-018: the system takes back what it queued when Autopilot is switched off or paused (a closed code with a plain sentence that names nobody)
    expect(CANCEL_CODES).toContain("AUTOPILOT_STOPPED");
    expect(isCancelCode("AUTOPILOT_STOPPED")).toBe(true);
    expect(CANCEL_MESSAGE.AUTOPILOT_STOPPED).toMatch(/switched off or paused/);
    expect(CANCEL_MESSAGE.AUTOPILOT_STOPPED).toMatch(/queues the message again/);
    expect(CANCEL_MESSAGE.QUEUER_REMOVED).toMatch(/removed from the organization/);
    expect(LINKEDIN_OFFBOARDED_ACTION).toMatch(/^[A-Z_]{2,60}$/);
    expect(LINKEDIN_OFFBOARDED_ACTION.startsWith("LINKEDIN_")).toBe(true);
  });
});

describe("the Home numbers (CR-016 phase E2): numbers only, from the settings and the counts", () => {
  const counts = { requested_companies: 4, connected_companies: 2, waiting_tasks: 7, needs_person_tasks: 1, delivered_today: 3 };

  it("copies the switch, the pause, the kill switch and the five counts, and the result is the contract's object", () => {
    const n = toHomeNumbers({ enabled: true, paused: true, kill_switch: false }, counts);
    expect(n).toEqual({ enabled: true, paused: true, kill_switch: false, ...counts });
    expect(LinkedinHomeNumbers.parse(n)).toEqual(n);
    expect(toHomeNumbers(effectiveSettings(null), { requested_companies: 0, connected_companies: 0, waiting_tasks: 0, needs_person_tasks: 0, delivered_today: 0 })).toEqual({
      enabled: false,
      paused: false,
      kill_switch: false,
      requested_companies: 0,
      connected_companies: 0,
      waiting_tasks: 0,
      needs_person_tasks: 0,
      delivered_today: 0,
    });
  });

  it("the kill switch is carried as its own flag and is not folded into the pause", () => {
    const n = toHomeNumbers({ enabled: true, paused: false, kill_switch: true }, counts);
    expect(n).toMatchObject({ enabled: true, paused: false, kill_switch: true });
    expect(LinkedinHomeNumbers.safeParse(n).success).toBe(true);
  });

  it("a count that is not a whole number of at least 0 never reaches Home (a negative or broken count is 0, a fraction is cut), so the contract's integers always hold", () => {
    const n = toHomeNumbers({ enabled: false, paused: false, kill_switch: false }, { requested_companies: -3, connected_companies: Number.NaN, waiting_tasks: 2.9, needs_person_tasks: Number.POSITIVE_INFINITY, delivered_today: 5 });
    expect(n).toMatchObject({ requested_companies: 0, connected_companies: 0, waiting_tasks: 2, needs_person_tasks: 0, delivered_today: 5 });
    expect(LinkedinHomeNumbers.safeParse(n).success).toBe(true);
  });

  it("holds exactly the eight fields of the contract and nothing else (nothing personal can be added by a later change without this test saying so)", () => {
    expect(Object.keys(toHomeNumbers({ enabled: true, paused: false, kill_switch: false }, counts)).sort()).toEqual(Object.keys(LinkedinHomeNumbers.shape).sort());
  });
});

describe("a lease that ran out: a message is never queued again", () => {
  const row = (kind: TaskKind, attempts: number, rehearsed: boolean) => ({ kind, attempts, rehearsed_at: rehearsed ? "2026-12-15T10:00:00.000Z" : null });

  it("a MESSAGE claimed for real ends DELIVERY_UNKNOWN whatever its attempt count (it may be in the inbox); a rehearsal sent nothing and goes back to the queue", () => {
    for (const attempts of [0, 1, 2]) expect(leaseOutcome(row("MESSAGE", attempts, false)), `attempts ${attempts}`).toBe("DELIVERY_UNKNOWN");
    expect(leaseOutcome(row("MESSAGE", 0, true))).toBe("REQUEUE");
  });

  it("a CONNECT or a CHECK_CONNECTION goes back to the queue while it has attempts left and is FAILED after LINKEDIN_MAX_ATTEMPTS claims; a rehearsal always goes back", () => {
    for (const kind of ["CONNECT", "CHECK_CONNECTION"] as const) {
      expect(leaseOutcome(row(kind, 1, false)), kind).toBe("REQUEUE");
      expect(leaseOutcome(row(kind, LINKEDIN_MAX_ATTEMPTS, false)), kind).toBe("FAIL");
      expect(leaseOutcome(row(kind, LINKEDIN_MAX_ATTEMPTS, true)), kind).toBe("REQUEUE");
    }
  });

  it("a message may be claimed once, anything else LINKEDIN_MAX_ATTEMPTS times", () => {
    expect(maxClaims("MESSAGE")).toBe(1);
    expect(maxClaims("CONNECT")).toBe(LINKEDIN_MAX_ATTEMPTS);
    expect(maxClaims("CHECK_CONNECTION")).toBe(LINKEDIN_MAX_ATTEMPTS);
  });

  it("the contract has the code the server writes (DELIVERY_UNKNOWN is a needs-person code, a fixed word) and the audit name for a refused result; the refusal reasons are a closed list of fixed words", () => {
    expect(NEEDS_PERSON_CODES).toContain("DELIVERY_UNKNOWN");
    expect(LINKEDIN_AUDIT_ACTIONS).toContain("LINKEDIN_RESULT_REFUSED");
    expect([...RESULT_REFUSAL_REASONS]).toEqual(["NOT_HELD", "KIND_MISMATCH", "HASH_MISMATCH", "NOT_REHEARSAL"]);
    for (const reason of RESULT_REFUSAL_REASONS) expect(reason).toMatch(/^[A-Z_]{2,40}$/);
    expect(LINKEDIN_DELIVERY_UNKNOWN_MESSAGE).not.toMatch(/https?:|@/);
  });
});

describe("views: a name and a link only where the contract says, and a missing person is named plainly", () => {
  const contact: ContactRow = { id: "c1", company_id: "co1", name: "Quentin Zephyrwood", profile_url: "https://www.linkedin.com/in/quentin-zephyrwood-7731", connection_state: "CONNECTED", connection_changed_at: "2026-12-14T09:00:00+00:00", connection_checked_at: null, last_request_at: "2026-12-01T09:00:00Z", added_by: "u1", source: "person", do_not_contact: false, thread_closed_at: null, reply_checked_at: null, created_at: "2026-12-10T09:00:00Z" };
  const task: TaskRow = { id: "t1", kind: "MESSAGE", state: "QUEUED", company_id: "co1", contact_id: "c1", draft_id: "d1", draft_version: 2, text_hash: "a".repeat(64), follow_up_days: 5, queued_by: "u1", queued_at: "2026-12-15T10:00:00Z", run_after: null, device_id: null, claimed_at: null, lease_expires_at: null, finished_at: null, attempts: 0, rehearsed_at: null, result_code: null, needs_person_code: null, outreach_id: null };
  const device: DeviceRow = { id: "dv1", org_id: "o1", label: "Maria's laptop", paired_by: "u1", created_at: "2026-12-15T09:00:00Z", last_seen_at: null, revoked_at: null };

  it("a contact view matches the contract, with times as ISO strings", () => {
    const v = ContactView.parse(toContactView(contact));
    expect(v.connection_changed_at).toBe("2026-12-14T09:00:00.000Z");
    expect(v.added_by).toBe("u1");
    expect(toContactView({ ...contact, added_by: null }).added_by).toBe(UNKNOWN_MEMBER);
  });

  it("a task view matches the contract; the text and its hash are never in it; a task the system queued has no person (null)", () => {
    const v = TaskView.parse(toTaskView(task, { company_name: "Acme", contact_name: "Quentin Zephyrwood" }));
    expect(JSON.stringify(v)).not.toContain(task.text_hash as string);
    expect(v.queued_by).toBe("u1");
    expect(toTaskView({ ...task, queued_by: null }, { company_name: "Acme", contact_name: "Q" }).queued_by).toBeNull();
  });

  it("a device view carries no token and no hash", () => {
    const v = DeviceView.parse(toDeviceView(device));
    expect(Object.keys(v).sort()).toEqual(["created_at", "id", "label", "last_seen_at", "paired_by", "revoked_at"]);
    expect(toDeviceView({ ...device, paired_by: null }).paired_by).toBe(UNKNOWN_MEMBER);
  });

  it("the usage view carries numbers only", () => {
    const u = LinkedinUsage.parse(
      toUsageView({
        events: [ev("MESSAGE", "2026-12-15T09:00:00Z"), ev("CONNECT", "2026-12-15T09:30:00Z")],
        settings: effectiveSettings(null),
        at: at("2026-12-15T10:00:00Z"),
        tasks: { queued: 2, waiting: 1, claimed: 0, needs_person: 0 },
        contacts: { total: 3, connected: 1, pending: 1 },
      }),
    );
    expect(u.day).toEqual({ connect: 1, message: 1, check: 0, search: 0, reply_check: 0 });
    expect(u.tasks.queued).toBe(2);
    expect(u.limits).toEqual(LIMITS);
  });
});

describe("secrets: the text hash, the device token and the pairing code", () => {
  it("hashes with SHA-256 as 64 lower-case hex characters (a published test vector)", () => {
    expect(sha256Hex("abc")).toBe("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
    expect(sha256Hex("")).toMatch(/^[0-9a-f]{64}$/);
    expect(sha256Hex("a")).not.toBe(sha256Hex("b"));
  });

  it("a device token is `stc_` and 64 hex characters, never repeats, and is hashed to another value", () => {
    const tokens = Array.from({ length: 50 }, () => generateDeviceToken());
    for (const t of tokens) {
      expect(t).toMatch(DEVICE_TOKEN_RE);
      expect(hashDeviceToken(t)).toMatch(/^[0-9a-f]{64}$/);
      expect(hashDeviceToken(t)).not.toContain(t.slice(4));
    }
    expect(new Set(tokens).size).toBe(50);
  });

  it("a pairing code is 8 symbols of the alphabet without I, O, 0 and 1, and the contract accepts exactly those", () => {
    expect(PAIRING_CODE_ALPHABET).toHaveLength(32);
    expect(PAIRING_CODE_ALPHABET).not.toMatch(/[IO01]/);
    const codes = Array.from({ length: 200 }, () => generatePairingCode());
    for (const c of codes) {
      expect(c).toHaveLength(PAIRING_CODE_LENGTH);
      expect(c).toMatch(PAIRING_CODE_RE);
      expect(isPairingCode(c)).toBe(true);
    }
    expect(new Set(codes).size).toBeGreaterThan(190);
    expect(isPairingCode("ABCDEFG0")).toBe(false);
    expect(isPairingCode("abcdefgh")).toBe(false);
    expect(isPairingCode("ABCDEFG")).toBe(false);
  });

  it("a pairing code is hashed in its upper-case form, so how it was typed does not matter", () => {
    expect(hashPairingCode("abcd2345")).toBe(hashPairingCode("ABCD2345"));
    expect(hashPairingCode(" ABCD2345 ")).toBe(hashPairingCode("ABCD2345"));
    expect(hashPairingCode("ABCD2345")).not.toBe(hashPairingCode("ABCD2346"));
  });

  it("reads the token of an `Authorization: Bearer stc_...` header, and nothing else", () => {
    const token = generateDeviceToken();
    expect(bearerTokenOf(`Bearer ${token}`)).toBe(token);
    expect(bearerTokenOf(`Bearer  ${token}`)).toBeNull();
    expect(bearerTokenOf(`Basic ${token}`)).toBeNull();
    expect(bearerTokenOf(token)).toBeNull();
    expect(bearerTokenOf("Bearer stc_short")).toBeNull();
    expect(bearerTokenOf(`Bearer ${token}x`)).toBeNull();
    expect(bearerTokenOf("Bearer ")).toBeNull();
    expect(bearerTokenOf(null)).toBeNull();
  });
});

describe("the draft rules of the queue and the claim", () => {
  const draft = (over: Partial<DraftRow> = {}): DraftRow => ({
    id: "d1",
    company_id: "co1",
    version: 2,
    sequence: 1,
    parent_draft_id: null,
    subject: "Subject",
    segments: [{ type: "statement", text: "Hello there, a short note.", fact_ids: [] }],
    validator_result: null,
    evidence: [],
    state: "APPROVED",
    requested_by: null,
    approved_by: null,
    approved_at: null,
    consent_confirmed_by: null,
    consent_confirmed_at: null,
    rejection_reason: null,
    rejected_by: null,
    rejected_at: null,
    revoked_at: null,
    exported_at: null,
    created_at: "2026-12-14T09:00:00Z",
    ...over,
  });

  it("the text the companion sends is the Copy for LinkedIn text, and its hash is the SHA-256 of that text", () => {
    const d = draft();
    const { text, hash } = companionText(d);
    expect(text).toBe(linkedinCopyText(d));
    expect(hash).toBe(sha256Hex(text));
    expect(text).not.toContain("Subject");
  });

  it("queues only an approved draft at the newest version of its chain, with a text that is not empty and fits", () => {
    expect(queueDraftProblem(draft(), 2)).toBeNull();
    expect(queueDraftProblem(draft({ state: "DRAFT_READY" }), 2)).toBe("NOT_APPROVED");
    expect(queueDraftProblem(draft({ state: "EXPORTED" }), 2)).toBe("NOT_APPROVED");
    expect(queueDraftProblem(draft({ version: 1 }), 2)).toBe("NOT_NEWEST");
    expect(queueDraftProblem(draft({ segments: [{ type: "statement", text: "   ", fact_ids: [] }] }), 2)).toBe("TEXT_EMPTY");
    expect(queueDraftProblem(draft({ segments: [{ type: "statement", text: "x".repeat(LINKEDIN_MESSAGE_MAX_CHARS), fact_ids: [] }] }), 2)).toBeNull();
    expect(queueDraftProblem(draft({ segments: [{ type: "statement", text: "x".repeat(LINKEDIN_MESSAGE_MAX_CHARS + 1), fact_ids: [] }] }), 2)).toBe("TEXT_TOO_LONG");
  });

  it("the first problem wins, in the order: state, version, text", () => {
    expect(queueDraftProblem(draft({ state: "REJECTED", version: 1 }), 2)).toBe("NOT_APPROVED");
  });

  it("at claim time the draft must still be the approved version that was queued, with the same text hash, and the text must still fit", () => {
    const d = draft();
    const queued = { draft_version: 2, text_hash: companionText(d).hash };
    expect(claimDraftProblem(d, queued)).toBeNull();
    expect(claimDraftProblem(draft({ state: "EXPORTED" }), queued)).toBe("DRAFT_CHANGED");
    expect(claimDraftProblem(draft({ state: "DRAFT_READY" }), queued)).toBe("DRAFT_CHANGED");
    expect(claimDraftProblem(draft({ version: 3 }), queued)).toBe("DRAFT_CHANGED");
    expect(claimDraftProblem(draft({ segments: [{ type: "statement", text: "Hello there, an edited note.", fact_ids: [] }] }), queued)).toBe("DRAFT_CHANGED");
    const long = draft({ segments: [{ type: "statement", text: "y".repeat(LINKEDIN_MESSAGE_MAX_CHARS + 1), fact_ids: [] }] });
    expect(claimDraftProblem(long, { draft_version: 2, text_hash: companionText(long).hash })).toBe("TEXT_TOO_LONG");
  });

  it("a connection state name is one of the contract's six, and the guard union never lets a person leave REQUEST_QUEUED", () => {
    const states: readonly ConnectionState[] = CONNECTION_STATES;
    expect(states).toHaveLength(6);
    for (const to of states) if (to !== "NOT_CONNECTED" && to !== "REQUEST_PENDING" && to !== "CONNECTED") expect(connectionMoveAllowed("REQUEST_QUEUED", to, "person")).toBe(false);
    expect(connectionMoveAllowed("REQUEST_QUEUED", "CONNECTED", "person")).toBe(false);
  });
});
