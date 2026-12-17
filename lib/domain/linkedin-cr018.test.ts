/**
 * CR-018 phase F2 (WS-BE-1): the pure rules of the two new task kinds, a people search (FIND_CONTACTS) and a conversation read (CHECK_REPLY). No store, no clock but the arguments given.
 * Privacy: the rows used here hold made-up ids and a made-up name only to prove the views never leak extra fields; nothing here is real data.
 *
 * Proved here: each kind counts against its OWN limits (a search never uses a message place, a read never a check place); the new limits fall back to the contract's defaults when a saved row lacks them;
 * a read has no hourly limit; the minimum gap still counts a claim of any kind; the usage view carries the new counts; a lease that ran out ends a search or a read FAILED at once (never handed out twice) while a
 * rehearsal goes back to the queue; the views of a task without a contact and of a contact that a search found.
 */
import { describe, expect, it } from "vitest";
import { LINKEDIN_LIMIT_CEILINGS, LINKEDIN_LIMIT_DEFAULTS, LINKEDIN_SETTINGS_DEFAULTS, type LinkedinLimits, type TaskKind } from "@/lib/contracts";
import {
  claimBlockReason,
  dailyLimitOf,
  effectiveSettings,
  fullLimits,
  hourlyLimitOf,
  leaseOutcome,
  limitBlock,
  limitsWithinCeilings,
  maxClaims,
  toContactView,
  toTaskView,
  toUsageView,
  usageOf,
  UNKNOWN_MEMBER,
  type ClaimEvent,
  type ContactRow,
  type TaskRow,
} from "./linkedin";

const at = (iso: string) => new Date(iso);
const now = at("2026-12-15T10:00:00Z");
const ev = (kind: TaskKind, iso: string): ClaimEvent => ({ kind, at: iso });
/** A saved row from before F2: the three new limits are missing. */
const OLD_LIMITS = ((): LinkedinLimits => {
  const { search_daily: _a, search_hourly: _b, reply_check_daily: _c, ...rest } = LINKEDIN_SETTINGS_DEFAULTS.limits;
  void _a;
  void _b;
  void _c;
  return rest;
})();
const LIMITS: LinkedinLimits = { ...LINKEDIN_SETTINGS_DEFAULTS.limits, min_gap_minutes: 2 };

describe("the new limits: defaults, ceilings, and which limit counts which kind", () => {
  it("a saved row without the three new limits takes the contract's defaults, and every number is a number", () => {
    expect(fullLimits(OLD_LIMITS)).toMatchObject({ search_daily: 15, search_hourly: 3, reply_check_daily: 40 });
    expect(fullLimits(OLD_LIMITS)).toMatchObject({ search_daily: LINKEDIN_LIMIT_DEFAULTS.search_daily, search_hourly: LINKEDIN_LIMIT_DEFAULTS.search_hourly, reply_check_daily: LINKEDIN_LIMIT_DEFAULTS.reply_check_daily });
    expect(fullLimits({ ...OLD_LIMITS, search_daily: 0, reply_check_daily: 0 })).toMatchObject({ search_daily: 0, reply_check_daily: 0 }); // 0 is a real value, not "missing"
    expect(effectiveSettings(null).limits).toMatchObject({ search_daily: 15, search_hourly: 3, reply_check_daily: 40 });
    const row = { ...effectiveSettings(null), limits: OLD_LIMITS, updated_at: "2026-12-01T00:00:00Z", updated_by: null };
    expect(effectiveSettings(row).limits.search_daily).toBe(15);
  });

  it("each kind has its own daily limit and only a search has an hourly limit besides a connect and a message", () => {
    const l = fullLimits({ ...LIMITS, search_daily: 7, search_hourly: 2, reply_check_daily: 9 });
    expect(dailyLimitOf("FIND_CONTACTS", l)).toBe(7);
    expect(dailyLimitOf("CHECK_REPLY", l)).toBe(9);
    expect(dailyLimitOf("CHECK_CONNECTION", l)).toBe(l.check_daily);
    expect(hourlyLimitOf("FIND_CONTACTS", l)).toBe(2);
    expect(hourlyLimitOf("CHECK_REPLY", l)).toBeNull();
    expect(hourlyLimitOf("CHECK_CONNECTION", l)).toBeNull();
  });

  it("the ceilings hold: the new limits at their ceiling pass, one above fails, and a row without them passes", () => {
    expect(limitsWithinCeilings(OLD_LIMITS)).toBe(true);
    const top = { ...LIMITS, search_daily: LINKEDIN_LIMIT_CEILINGS.search_daily, search_hourly: LINKEDIN_LIMIT_CEILINGS.search_hourly, reply_check_daily: LINKEDIN_LIMIT_CEILINGS.reply_check_daily };
    expect(limitsWithinCeilings(top)).toBe(true);
    expect(LINKEDIN_LIMIT_CEILINGS).toMatchObject({ search_daily: 30, search_hourly: 6, reply_check_daily: 100 });
    for (const key of ["search_daily", "search_hourly", "reply_check_daily"] as const) expect(limitsWithinCeilings({ ...top, [key]: LINKEDIN_LIMIT_CEILINGS[key] + 1 }), key).toBe(false);
  });
});

describe("a search and a read count against their own limits", () => {
  it("a search is blocked by search_daily only by searches: messages, requests, checks and reads do not use its places", () => {
    const others = [ev("MESSAGE", "2026-12-15T06:00:00Z"), ev("CONNECT", "2026-12-15T06:30:00Z"), ev("CHECK_CONNECTION", "2026-12-15T07:00:00Z"), ev("CHECK_REPLY", "2026-12-15T07:30:00Z")];
    expect(limitBlock("FIND_CONTACTS", others, { ...LIMITS, search_daily: 1 }, now, "UTC")).toBeNull();
    const block = limitBlock("FIND_CONTACTS", [ev("FIND_CONTACTS", "2026-12-15T06:00:00Z")], { ...LIMITS, search_daily: 1 }, now, "UTC");
    expect(block?.reason).toBe("DAILY_LIMIT");
    expect(block?.until?.toISOString()).toBe("2026-12-16T00:00:00.000Z"); // clears at the next local midnight
    expect(claimBlockReason("FIND_CONTACTS", others, { ...LIMITS, search_daily: 1 }, now, "UTC")).toBeNull();
    expect(claimBlockReason("FIND_CONTACTS", [ev("FIND_CONTACTS", "2026-12-15T06:00:00Z")], { ...LIMITS, search_daily: 1 }, now, "UTC")).toBe("DAILY_LIMIT");
  });

  it("a search has an hourly limit that clears when the oldest search of the hour ages out; a read has none", () => {
    const searches = [ev("FIND_CONTACTS", "2026-12-15T09:10:00Z"), ev("FIND_CONTACTS", "2026-12-15T09:30:00Z")];
    const block = limitBlock("FIND_CONTACTS", searches, { ...LIMITS, search_hourly: 2 }, now, "UTC");
    expect(block?.reason).toBe("HOURLY_LIMIT");
    expect(block?.until?.toISOString()).toBe("2026-12-15T10:10:00.000Z");
    expect(claimBlockReason("FIND_CONTACTS", searches, { ...LIMITS, search_hourly: 2 }, now, "UTC")).toBe("HOURLY_LIMIT");
    const reads = [ev("CHECK_REPLY", "2026-12-15T08:00:00Z"), ev("CHECK_REPLY", "2026-12-15T08:30:00Z"), ev("CHECK_REPLY", "2026-12-15T09:00:00Z")];
    expect(limitBlock("CHECK_REPLY", reads, { ...LIMITS, reply_check_daily: 4 }, now, "UTC")).toBeNull();
    expect(limitBlock("CHECK_REPLY", reads, { ...LIMITS, reply_check_daily: 3 }, now, "UTC")?.reason).toBe("DAILY_LIMIT");
  });

  it("a limit of 0 switches the kind off for good (no time frees it)", () => {
    expect(limitBlock("FIND_CONTACTS", [], { ...LIMITS, search_daily: 0 }, now, "UTC")).toEqual({ reason: "DAILY_LIMIT", until: null });
    expect(limitBlock("CHECK_REPLY", [], { ...LIMITS, reply_check_daily: 0 }, now, "UTC")).toEqual({ reason: "DAILY_LIMIT", until: null });
    expect(claimBlockReason("CHECK_REPLY", [], { ...LIMITS, reply_check_daily: 0 }, now, "UTC")).toBe("DAILY_LIMIT");
  });

  it("the minimum gap still counts the last claim of ANY kind: a read right after a search waits", () => {
    const events = [ev("FIND_CONTACTS", "2026-12-15T09:59:00Z")];
    expect(limitBlock("CHECK_REPLY", events, LIMITS, now, "UTC")?.reason).toBe("MIN_GAP");
    expect(claimBlockReason("CHECK_REPLY", events, LIMITS, now, "UTC")).toBe("MIN_GAP");
    expect(claimBlockReason("CHECK_REPLY", events, LIMITS, at("2026-12-15T10:01:00Z"), "UTC")).toBeNull();
  });

  it("the usage view counts searches and reads, per day and (searches) per hour, and the old numbers are unchanged", () => {
    const events = [ev("FIND_CONTACTS", "2026-12-15T09:30:00Z"), ev("FIND_CONTACTS", "2026-12-15T05:00:00Z"), ev("CHECK_REPLY", "2026-12-15T06:00:00Z"), ev("MESSAGE", "2026-12-15T07:00:00Z"), ev("FIND_CONTACTS", "2026-12-14T23:00:00Z")];
    const usage = usageOf(events, now, "UTC");
    expect(usage.day).toEqual({ connect: 0, message: 1, check: 0, search: 2, reply_check: 1 });
    expect(usage.hour).toEqual({ connect: 0, message: 0, search: 1 });
    const settings = { ...effectiveSettings(null), limits: fullLimits({ ...LIMITS, search_daily: 5 }) };
    const view = toUsageView({ events, settings, at: now, tasks: { queued: 0, waiting: 0, claimed: 0, needs_person: 0 }, contacts: { total: 0, connected: 0, pending: 0 } });
    expect(view.day).toEqual({ connect: 0, message: 1, check: 0, search: 2, reply_check: 1 });
    expect(view.hour.search).toBe(1);
    expect(view.limits.search_daily).toBe(5);
  });
});

describe("a lease that ran out on a search or a read", () => {
  const row = (kind: TaskKind, attempts: number, rehearsed: boolean) => ({ kind, attempts, rehearsed_at: rehearsed ? "2026-12-15T10:00:00.000Z" : null });

  it("ends FAILED at once for a real claim (it is not handed out twice) and goes back to the queue for a rehearsal", () => {
    for (const kind of ["FIND_CONTACTS", "CHECK_REPLY"] as const) {
      for (const attempts of [1, 2]) expect(leaseOutcome(row(kind, attempts, false)), `${kind} ${attempts}`).toBe("FAIL");
      expect(leaseOutcome(row(kind, 1, true)), `${kind} rehearsal`).toBe("REQUEUE");
      expect(maxClaims(kind), kind).toBe(1);
    }
  });

  it("the older kinds keep their rule", () => {
    expect(leaseOutcome(row("MESSAGE", 1, false))).toBe("DELIVERY_UNKNOWN");
    expect(leaseOutcome(row("CONNECT", 1, false))).toBe("REQUEUE");
    expect(leaseOutcome(row("CHECK_CONNECTION", 2, false))).toBe("FAIL");
    expect(maxClaims("MESSAGE")).toBe(1);
    expect(maxClaims("CONNECT")).toBeGreaterThan(1);
  });
});

describe("the views", () => {
  const contact: ContactRow = {
    id: "c1",
    company_id: "co1",
    name: "Pat Example",
    profile_url: "https://www.linkedin.com/in/pat-example-1234",
    connection_state: "NOT_CONNECTED",
    connection_changed_at: null,
    connection_checked_at: null,
    last_request_at: null,
    added_by: null,
    source: "companion_search",
    do_not_contact: false,
    thread_closed_at: null,
    reply_checked_at: "2026-12-15T09:00:00Z",
    created_at: "2026-12-15T08:00:00Z",
  };
  const task: TaskRow = { id: "t1", kind: "FIND_CONTACTS", state: "QUEUED", company_id: "co1", contact_id: null, draft_id: null, draft_version: null, text_hash: null, follow_up_days: null, queued_by: null, queued_at: "2026-12-15T10:00:00Z", run_after: null, device_id: null, claimed_at: null, lease_expires_at: null, finished_at: null, attempts: 0, rehearsed_at: null, result_code: null, needs_person_code: null, outreach_id: null };

  it("a contact a search found has no member who added it (null), the source and the flag; one a member added whose account is gone says so in words", () => {
    expect(toContactView(contact)).toMatchObject({ added_by: null, source: "companion_search", do_not_contact: false });
    expect(toContactView({ ...contact, source: "person", added_by: null }).added_by).toBe(UNKNOWN_MEMBER);
    expect(toContactView({ ...contact, source: "person", added_by: "u1", do_not_contact: true })).toMatchObject({ added_by: "u1", source: "person", do_not_contact: true });
  });

  it("the contact view never carries the internal columns (thread_closed_at, reply_checked_at)", () => {
    const keys = Object.keys(toContactView(contact));
    expect(keys).not.toContain("thread_closed_at");
    expect(keys).not.toContain("reply_checked_at");
  });

  it("a search has no contact: the task view says null and no name, and the system queued it (queued_by null)", () => {
    const view = toTaskView(task, { company_name: "Example Dental", contact_name: null });
    expect(view).toMatchObject({ kind: "FIND_CONTACTS", contact_id: null, contact_name: null, queued_by: null, draft_id: null });
  });
});
