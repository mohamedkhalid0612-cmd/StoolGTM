import { describe, expect, it } from "vitest";
import { DashboardSummary } from "./dashboard";
import { NOTIFICATION_KINDS, NotificationItem, notificationKey } from "./notifications";
import { CompanyStatus } from "./status";
import {
  CHECK_RESULT_CODES,
  LinkedinHomeNumbers,
  LinkedinSettingsView,
  NEEDS_PERSON_CODES,
  CompanionResult,
  CONNECTION_SERVER_EDGES,
  CONNECTION_STATES,
  ClaimResponse,
  ClaimedTask,
  ContactInput,
  ContactPatch,
  ContactView,
  DEVICE_TOKEN_RE,
  LINKEDIN_AUDIT_ACTIONS,
  LINKEDIN_LIMIT_CEILINGS,
  LINKEDIN_LIMIT_DEFAULTS,
  LINKEDIN_MESSAGE_MAX_CHARS,
  LINKEDIN_SETTINGS_DEFAULTS,
  LinkedinControlInput,
  LinkedinLimits,
  LinkedinSettingsInput,
  NO_TASK_REASONS,
  PAIRING_CODE_RE,
  PairRequest,
  QueueTaskInput,
  SetConnectionInput,
  TASK_FINAL_STATES,
  TASK_STATES,
  TASK_TRANSITIONS,
  TaskQuery,
  connectionMoveAllowed,
  doneCodeFitsKind,
  normalizeLinkedInProfileUrl,
  taskMoveAllowed,
} from "./index";

const ID = "11111111-1111-4111-8111-111111111111";
const ID2 = "22222222-2222-4222-8222-222222222222";
const HASH = "a".repeat(64);

describe("normalizeLinkedInProfileUrl", () => {
  it.each([
    ["https://www.linkedin.com/in/jane-doe", "https://www.linkedin.com/in/jane-doe"],
    ["linkedin.com/in/Jane-Doe/", "https://www.linkedin.com/in/jane-doe"],
    ["http://linkedin.com/in/jane-doe?utm_source=share&trk=x", "https://www.linkedin.com/in/jane-doe"],
    ["  www.linkedin.com/in/jane-doe#about  ", "https://www.linkedin.com/in/jane-doe"],
    ["https://www.linkedin.com/in/j%C3%A9r%C3%B4me-1a2b3c", "https://www.linkedin.com/in/j%c3%a9r%c3%b4me-1a2b3c"],
  ])("accepts %s", (input, expected) => {
    expect(normalizeLinkedInProfileUrl(input)).toBe(expected);
  });

  it.each([
    "",
    "   ",
    "https://www.linkedin.com/company/acme",
    "https://www.linkedin.com/search/results/people/?keywords=jane",
    "https://www.linkedin.com/feed/update/urn:li:activity:1",
    "https://www.linkedin.com/in/",
    "https://www.linkedin.com/in/ab",
    "https://www.linkedin.com/in/jane/details/experience",
    "https://uk.linkedin.com/in/jane-doe",
    "https://linkedin.com.evil.example/in/jane-doe",
    "https://evil.example/in/jane-doe",
    "https://user:pw@www.linkedin.com/in/jane-doe",
    "https://www.linkedin.com:8443/in/jane-doe",
    "javascript:alert(1)",
    "ftp://www.linkedin.com/in/jane-doe",
    "not a link",
    `https://www.linkedin.com/in/${"a".repeat(101)}`,
  ])("refuses %s", (input) => {
    expect(normalizeLinkedInProfileUrl(input)).toBeNull();
  });

  it("refuses a very long input without trying to parse it", () => {
    expect(normalizeLinkedInProfileUrl(`linkedin.com/in/jane-doe?${"x".repeat(400)}`)).toBeNull();
  });
});

describe("ContactInput and ContactPatch", () => {
  it("normalises the link and trims the name", () => {
    const v = ContactInput.parse({ name: "  Jane Doe ", profile_url: "linkedin.com/in/Jane-Doe/" });
    expect(v).toEqual({ name: "Jane Doe", profile_url: "https://www.linkedin.com/in/jane-doe" });
  });
  it("refuses a company page link with the plain sentence", () => {
    const r = ContactInput.safeParse({ name: "Jane", profile_url: "https://www.linkedin.com/company/acme" });
    expect(r.success).toBe(false);
    expect(JSON.stringify(r.error?.issues)).toContain("own LinkedIn profile");
  });
  it("refuses an empty name, a long name and extra keys", () => {
    expect(ContactInput.safeParse({ name: " ", profile_url: "linkedin.com/in/jane-doe" }).success).toBe(false);
    expect(ContactInput.safeParse({ name: "x".repeat(121), profile_url: "linkedin.com/in/jane-doe" }).success).toBe(false);
    expect(ContactInput.safeParse({ name: "Jane", profile_url: "linkedin.com/in/jane-doe", email: "a@b.c" }).success).toBe(false);
  });
  it("a patch needs at least one field", () => {
    expect(ContactPatch.safeParse({}).success).toBe(false);
    expect(ContactPatch.safeParse({ name: "Jane" }).success).toBe(true);
    expect(ContactPatch.parse({ profile_url: "linkedin.com/in/jane-doe" }).profile_url).toBe("https://www.linkedin.com/in/jane-doe");
  });
  it("a ContactView carries the connection state and no company text", () => {
    const v = ContactView.parse({
      id: ID,
      company_id: ID2,
      name: "Jane",
      profile_url: "https://www.linkedin.com/in/jane-doe",
      connection_state: "NOT_CONNECTED",
      connection_changed_at: null,
      connection_checked_at: null,
      last_request_at: null,
      added_by: ID,
      created_at: "2026-12-15T10:00:00Z",
    });
    expect(v.connection_state).toBe("NOT_CONNECTED");
  });
});

describe("connection state moves", () => {
  it("the server edges follow K1", () => {
    expect([...CONNECTION_STATES]).toEqual(["NOT_CONNECTED", "REQUEST_QUEUED", "REQUEST_PENDING", "CONNECTED", "NOT_ACCEPTED", "UNKNOWN"]);
    expect(connectionMoveAllowed("NOT_CONNECTED", "REQUEST_QUEUED", "server")).toBe(true);
    expect(connectionMoveAllowed("REQUEST_QUEUED", "REQUEST_PENDING", "server")).toBe(true);
    expect(connectionMoveAllowed("REQUEST_QUEUED", "CONNECTED", "server")).toBe(true);
    expect(connectionMoveAllowed("REQUEST_PENDING", "CONNECTED", "server")).toBe(true);
    expect(connectionMoveAllowed("REQUEST_PENDING", "NOT_ACCEPTED", "server")).toBe(true);
    expect(connectionMoveAllowed("NOT_ACCEPTED", "REQUEST_QUEUED", "server")).toBe(true);
  });
  it("the server cannot skip the request or leave CONNECTED", () => {
    expect(connectionMoveAllowed("NOT_CONNECTED", "REQUEST_PENDING", "server")).toBe(false);
    expect(connectionMoveAllowed("NOT_CONNECTED", "CONNECTED", "server")).toBe(false);
    expect(connectionMoveAllowed("CONNECTED", "NOT_CONNECTED", "server")).toBe(false);
    expect(CONNECTION_SERVER_EDGES.CONNECTED).toEqual([]);
    expect(connectionMoveAllowed("REQUEST_PENDING", "REQUEST_PENDING", "server")).toBe(false);
  });
  it("a person may only set CONNECTED or NOT_CONNECTED, and never during a queued request", () => {
    expect(connectionMoveAllowed("REQUEST_PENDING", "CONNECTED", "person")).toBe(true);
    expect(connectionMoveAllowed("CONNECTED", "NOT_CONNECTED", "person")).toBe(true);
    expect(connectionMoveAllowed("UNKNOWN", "CONNECTED", "person")).toBe(true);
    expect(connectionMoveAllowed("NOT_ACCEPTED", "NOT_CONNECTED", "person")).toBe(true);
    expect(connectionMoveAllowed("REQUEST_QUEUED", "CONNECTED", "person")).toBe(false);
    expect(connectionMoveAllowed("NOT_CONNECTED", "REQUEST_PENDING", "person")).toBe(false);
    expect(SetConnectionInput.safeParse({ state: "REQUEST_PENDING" }).success).toBe(false);
    expect(SetConnectionInput.safeParse({ state: "CONNECTED" }).success).toBe(true);
  });
});

describe("limits and settings", () => {
  it("the defaults sit below the ceilings and the feature starts off", () => {
    expect(LINKEDIN_SETTINGS_DEFAULTS.enabled).toBe(false);
    expect(LinkedinSettingsInput.safeParse(LINKEDIN_SETTINGS_DEFAULTS).success).toBe(true);
    for (const k of ["message_daily", "message_hourly", "connect_daily", "connect_hourly", "connect_weekly", "check_daily"] as const) {
      expect(LINKEDIN_LIMIT_DEFAULTS[k]).toBeLessThanOrEqual(LINKEDIN_LIMIT_CEILINGS[k]);
    }
    expect(LINKEDIN_LIMIT_DEFAULTS.message_daily).toBe(20);
    expect(LINKEDIN_LIMIT_CEILINGS.message_daily).toBe(40);
    expect(LINKEDIN_LIMIT_CEILINGS.connect_daily).toBe(25);
    expect(LINKEDIN_LIMIT_CEILINGS.connect_weekly).toBe(100);
  });
  it("a limit above its ceiling or a gap below the floor is refused", () => {
    expect(LinkedinLimits.safeParse({ ...LINKEDIN_LIMIT_DEFAULTS, message_daily: 41 }).success).toBe(false);
    expect(LinkedinLimits.safeParse({ ...LINKEDIN_LIMIT_DEFAULTS, connect_daily: 26 }).success).toBe(false);
    expect(LinkedinLimits.safeParse({ ...LINKEDIN_LIMIT_DEFAULTS, connect_weekly: 101 }).success).toBe(false);
    expect(LinkedinLimits.safeParse({ ...LINKEDIN_LIMIT_DEFAULTS, min_gap_minutes: 1 }).success).toBe(false);
    expect(LinkedinLimits.safeParse({ ...LINKEDIN_LIMIT_DEFAULTS, message_daily: 0 }).success).toBe(true); // 0 = off
    expect(LinkedinLimits.safeParse({ ...LINKEDIN_LIMIT_DEFAULTS, message_daily: 1.5 }).success).toBe(false);
    expect(LinkedinLimits.safeParse({ ...LINKEDIN_LIMIT_DEFAULTS, extra: 1 }).success).toBe(false);
  });
  it("the window must end after it starts and use real times", () => {
    expect(LinkedinSettingsInput.safeParse({ ...LINKEDIN_SETTINGS_DEFAULTS, window_start: "18:00", window_end: "08:00" }).success).toBe(false);
    expect(LinkedinSettingsInput.safeParse({ ...LINKEDIN_SETTINGS_DEFAULTS, window_start: "08:00", window_end: "08:00" }).success).toBe(false);
    expect(LinkedinSettingsInput.safeParse({ ...LINKEDIN_SETTINGS_DEFAULTS, window_end: "24:00" }).success).toBe(false);
    expect(LinkedinSettingsInput.safeParse({ ...LINKEDIN_SETTINGS_DEFAULTS, window_start: "9:00" }).success).toBe(false);
  });
  it("the time zone must exist, the expiry and the wait stay in range", () => {
    expect(LinkedinSettingsInput.safeParse({ ...LINKEDIN_SETTINGS_DEFAULTS, timezone: "Europe/London" }).success).toBe(true);
    expect(LinkedinSettingsInput.safeParse({ ...LINKEDIN_SETTINGS_DEFAULTS, timezone: "Mars/Olympus" }).success).toBe(false);
    expect(LinkedinSettingsInput.safeParse({ ...LINKEDIN_SETTINGS_DEFAULTS, request_expiry_days: 6 }).success).toBe(false);
    expect(LinkedinSettingsInput.safeParse({ ...LINKEDIN_SETTINGS_DEFAULTS, request_expiry_days: 61 }).success).toBe(false);
    expect(LinkedinSettingsInput.safeParse({ ...LINKEDIN_SETTINGS_DEFAULTS, message_wait_days_after_accept: 15 }).success).toBe(false);
    expect(LINKEDIN_SETTINGS_DEFAULTS.request_expiry_days).toBe(21);
    expect(LINKEDIN_SETTINGS_DEFAULTS.message_wait_days_after_accept).toBe(1);
  });
  it("control takes one of four actions and nothing else", () => {
    for (const action of ["PAUSE", "RESUME", "KILL", "CLEAR_KILL"]) expect(LinkedinControlInput.safeParse({ action }).success).toBe(true);
    expect(LinkedinControlInput.safeParse({ action: "STOP" }).success).toBe(false);
    expect(LinkedinControlInput.safeParse({ action: "PAUSE", reason: "free text" }).success).toBe(false);
  });
});

describe("pairing and device tokens", () => {
  it("a pairing code is 8 characters without look-alikes and is upper-cased", () => {
    expect(PAIRING_CODE_RE.test("ABCD2345")).toBe(true);
    expect(PAIRING_CODE_RE.test("ABCD234O")).toBe(false); // O
    expect(PAIRING_CODE_RE.test("ABCD2341")).toBe(false); // 1
    expect(PAIRING_CODE_RE.test("ABCD234")).toBe(false);
    expect(PairRequest.parse({ code: " abcd2345 ", label: " My laptop " })).toEqual({ code: "ABCD2345", label: "My laptop" });
    expect(PairRequest.safeParse({ code: "ABCD2345", label: "" }).success).toBe(false);
    expect(PairRequest.safeParse({ code: "ABCD2345", label: "x".repeat(61) }).success).toBe(false);
  });
  it("a device token is stc_ plus 64 hex characters", () => {
    expect(DEVICE_TOKEN_RE.test(`stc_${"0".repeat(64)}`)).toBe(true);
    expect(DEVICE_TOKEN_RE.test(`stc_${"0".repeat(63)}`)).toBe(false);
    expect(DEVICE_TOKEN_RE.test(`${"0".repeat(64)}`)).toBe(false);
    expect(DEVICE_TOKEN_RE.test(`stc_${"G".repeat(64)}`)).toBe(false);
  });
});

describe("tasks", () => {
  it("queues a connect or a message and nothing else", () => {
    expect(QueueTaskInput.parse({ kind: "CONNECT", contact_id: ID })).toEqual({ kind: "CONNECT", contact_id: ID });
    expect(QueueTaskInput.parse({ kind: "MESSAGE", draft_id: ID, contact_id: ID2, follow_up_days: 5 }).kind).toBe("MESSAGE");
    expect(QueueTaskInput.parse({ kind: "MESSAGE", draft_id: ID, contact_id: ID2, follow_up_days: null }).kind).toBe("MESSAGE");
    expect(QueueTaskInput.safeParse({ kind: "MESSAGE", draft_id: ID, contact_id: ID2, follow_up_days: 4 }).success).toBe(false);
    expect(QueueTaskInput.safeParse({ kind: "CHECK_CONNECTION", contact_id: ID }).success).toBe(false); // the server creates checks itself
    expect(QueueTaskInput.safeParse({ kind: "CONNECT", contact_id: ID, text: "hello" }).success).toBe(false); // no note in version one
    expect(QueueTaskInput.safeParse({ kind: "MESSAGE", contact_id: ID2 }).success).toBe(false);
    expect(QueueTaskInput.safeParse({ kind: "MESSAGE", draft_id: "x", contact_id: ID2 }).success).toBe(false);
  });
  it("the state machine has no way out of a final state", () => {
    expect([...TASK_STATES]).toEqual(["QUEUED", "WAITING_FOR_CONNECTION", "CLAIMED", "COMPLETED", "FAILED", "CANCELLED", "NEEDS_PERSON"]);
    for (const s of TASK_FINAL_STATES) expect(TASK_TRANSITIONS[s]).toEqual([]);
    expect(taskMoveAllowed("QUEUED", "CLAIMED")).toBe(true);
    expect(taskMoveAllowed("WAITING_FOR_CONNECTION", "QUEUED")).toBe(true);
    expect(taskMoveAllowed("CLAIMED", "QUEUED")).toBe(true); // a rehearsal or an expired lease
    expect(taskMoveAllowed("CLAIMED", "COMPLETED")).toBe(true);
  });
  it("a claimed task cannot be cancelled and a waiting one cannot be claimed", () => {
    expect(taskMoveAllowed("CLAIMED", "CANCELLED")).toBe(false);
    expect(taskMoveAllowed("WAITING_FOR_CONNECTION", "CLAIMED")).toBe(false);
    expect(taskMoveAllowed("QUEUED", "COMPLETED")).toBe(false);
    expect(taskMoveAllowed("COMPLETED", "QUEUED")).toBe(false);
  });
  it("the list filter defaults to the active tasks", () => {
    expect(TaskQuery.parse({}).state).toBe("active");
    expect(TaskQuery.safeParse({ state: "x" }).success).toBe(false);
  });
});

describe("the companion conversation", () => {
  const profile = "https://www.linkedin.com/in/jane-doe";
  const lease = "2026-12-15T10:05:00Z";
  it("a claimed message carries the text and its hash, never a name", () => {
    const t = ClaimedTask.parse({ kind: "MESSAGE", task_id: ID, profile_url: profile, lease_expires_at: lease, text: "Hello", text_hash: HASH });
    expect(t.kind).toBe("MESSAGE");
    expect(Object.keys(t)).not.toContain("name");
    expect(ClaimedTask.safeParse({ kind: "MESSAGE", task_id: ID, profile_url: profile, lease_expires_at: lease, text: "", text_hash: HASH }).success).toBe(false);
    expect(ClaimedTask.safeParse({ kind: "MESSAGE", task_id: ID, profile_url: profile, lease_expires_at: lease, text: "x".repeat(LINKEDIN_MESSAGE_MAX_CHARS + 1), text_hash: HASH }).success).toBe(false);
    expect(ClaimedTask.safeParse({ kind: "CONNECT", task_id: ID, profile_url: "https://example.com/in/jane", lease_expires_at: lease }).success).toBe(false);
  });
  it("a connect task carries no text", () => {
    const t = ClaimedTask.parse({ kind: "CONNECT", task_id: ID, profile_url: profile, lease_expires_at: lease });
    expect(Object.keys(t)).not.toContain("text");
  });
  it("a claim answer holds a task or a reason, never both and never neither", () => {
    const task = { kind: "CHECK_CONNECTION", task_id: ID, profile_url: profile, lease_expires_at: lease };
    expect(ClaimResponse.safeParse({ task, reason: null, retry_after_seconds: 30 }).success).toBe(true);
    expect(ClaimResponse.safeParse({ task: null, reason: "OUTSIDE_WINDOW", retry_after_seconds: 600 }).success).toBe(true);
    expect(ClaimResponse.safeParse({ task, reason: "PAUSED", retry_after_seconds: 30 }).success).toBe(false);
    expect(ClaimResponse.safeParse({ task: null, reason: null, retry_after_seconds: 30 }).success).toBe(false);
    expect(NO_TASK_REASONS[0]).toBe("DISABLED");
    expect(NO_TASK_REASONS).toContain("KILL_SWITCH");
  });
  it("a result is one of four outcomes with a fixed code, never free text", () => {
    expect(CompanionResult.safeParse({ outcome: "DONE", code: "REQUESTED" }).success).toBe(true);
    expect(CompanionResult.safeParse({ outcome: "DONE", code: "DELIVERED", text_hash: HASH }).success).toBe(true);
    expect(CompanionResult.safeParse({ outcome: "REHEARSED" }).success).toBe(true);
    expect(CompanionResult.safeParse({ outcome: "NEEDS_PERSON", code: "CHALLENGE_SHOWN" }).success).toBe(true);
    expect(CompanionResult.safeParse({ outcome: "FAILED", code: "TIMEOUT" }).success).toBe(true);
    expect(CompanionResult.safeParse({ outcome: "DONE", code: "WHATEVER" }).success).toBe(false);
    expect(CompanionResult.safeParse({ outcome: "NEEDS_PERSON", code: "CHALLENGE_SHOWN", detail: "page text" }).success).toBe(false);
    expect(CompanionResult.safeParse({ outcome: "FAILED", code: "TIMEOUT", message: "boom" }).success).toBe(false);
    expect(CompanionResult.safeParse({ outcome: "REHEARSED", code: "DELIVERED" }).success).toBe(false);
    expect(CompanionResult.safeParse({ outcome: "DONE", code: "DELIVERED", text_hash: "not-a-hash" }).success).toBe(false);
  });
  it("a DONE code must fit the task kind", () => {
    expect(doneCodeFitsKind("CONNECT", "REQUESTED")).toBe(true);
    expect(doneCodeFitsKind("CONNECT", "ACCEPTED")).toBe(false);
    expect(doneCodeFitsKind("CHECK_CONNECTION", "ACCEPTED")).toBe(true);
    expect(doneCodeFitsKind("CHECK_CONNECTION", "DELIVERED")).toBe(false);
    expect(doneCodeFitsKind("MESSAGE", "DELIVERED")).toBe(true);
    expect(doneCodeFitsKind("MESSAGE", "REQUESTED")).toBe(false);
    expect([...CHECK_RESULT_CODES]).toEqual(["ACCEPTED", "STILL_PENDING", "NOT_CONNECTED", "UNKNOWN"]);
  });
});

describe("settings view and unknown delivery", () => {
  it("the settings view parses with its ceilings", () => {
    const v = LinkedinSettingsView.parse({
      ...LINKEDIN_SETTINGS_DEFAULTS,
      paused: false,
      pause_reason: null,
      paused_at: null,
      kill_switch: false,
      ceilings: { ...LINKEDIN_LIMIT_CEILINGS, min_gap_floor: 2 },
      devices: 0,
      updated_at: null,
    });
    expect(v.ceilings.message_daily).toBe(40);
  });
  it("a companion may report an unknown delivery", () => {
    expect(NEEDS_PERSON_CODES).toContain("DELIVERY_UNKNOWN");
    expect(CompanionResult.safeParse({ outcome: "NEEDS_PERSON", code: "DELIVERY_UNKNOWN" }).success).toBe(true);
  });
});

describe("audit and wording", () => {
  it("every audit action starts with LINKEDIN_ and no action names a sent state of a draft", () => {
    for (const a of LINKEDIN_AUDIT_ACTIONS) expect(a.startsWith("LINKEDIN_")).toBe(true);
    expect(LINKEDIN_AUDIT_ACTIONS.filter((a) => /(^|_)(SEND|SENT)(_|$)/.test(a))).toEqual([]);
    expect(new Set(LINKEDIN_AUDIT_ACTIONS).size).toBe(LINKEDIN_AUDIT_ACTIONS.length);
    expect(LINKEDIN_AUDIT_ACTIONS).toContain("LINKEDIN_MESSAGE_DELIVERED");
    expect(LINKEDIN_AUDIT_ACTIONS).toContain("LINKEDIN_RESULT_REFUSED");
  });
  it("no task state is called SENT", () => {
    expect(TASK_STATES.filter((s) => /SENT|SEND/.test(s))).toEqual([]);
  });
});

describe("CR-016 phase E2 contract additions", () => {
  it("LinkedinHomeNumbers holds numbers and two flags only, no name or link, and rejects extra keys by shape", () => {
    const ok = { enabled: true, paused: false, kill_switch: false, requested_companies: 3, connected_companies: 1, waiting_tasks: 2, needs_person_tasks: 0, delivered_today: 4 };
    expect(LinkedinHomeNumbers.parse(ok)).toEqual(ok);
    expect(Object.keys(LinkedinHomeNumbers.shape).sort()).toEqual(["connected_companies", "delivered_today", "enabled", "kill_switch", "needs_person_tasks", "paused", "requested_companies", "waiting_tasks"]);
    expect(LinkedinHomeNumbers.safeParse({ ...ok, waiting_tasks: -1 }).success).toBe(false);
  });
  it("the Home summary accepts the linkedin numbers and still parses without them", () => {
    const base = { companies_by_status: Object.fromEntries(CompanyStatus.options.map((k) => [k, 0])), companies_total: 0, holds_open: 0, research_active: 0, as_of: "2026-12-16T09:00:00Z" };
    expect(DashboardSummary.safeParse(base).success).toBe(true);
    expect(DashboardSummary.safeParse({ ...base, linkedin: { enabled: false, paused: false, kill_switch: false, requested_companies: 0, connected_companies: 0, waiting_tasks: 0, needs_person_tasks: 0, delivered_today: 0 } }).success).toBe(true);
  });
  it("the two new bell kinds are in the list, keyed by their own row id, carry the company and never a name", () => {
    expect(NOTIFICATION_KINDS).toContain("linkedin_needs_person");
    expect(NOTIFICATION_KINDS).toContain("linkedin_connection_accepted");
    expect(NOTIFICATION_KINDS).toContain("reply_needs_you");
    expect(NOTIFICATION_KINDS).toContain("meeting_booked");
    expect(NOTIFICATION_KINDS.length).toBe(14); // 12 before CR-018 F3/F4
    const company = { id: "c1", name: "Acme" };
    const taskId = "11111111-1111-4111-8111-111111111111";
    const contactId = "22222222-2222-4222-8222-222222222222";
    const needs = { key: notificationKey("linkedin_needs_person", taskId), at: "2026-12-16T09:00:00Z", read: false, actor: null, kind: "linkedin_needs_person", company, task_id: taskId, task_kind: "MESSAGE", code: "LOGIN_NEEDED" };
    expect(NotificationItem.safeParse(needs).success).toBe(true);
    expect(NotificationItem.safeParse({ ...needs, task_id: contactId }).success, "the key must end with the task id").toBe(false);
    const accepted = { key: notificationKey("linkedin_connection_accepted", contactId), at: "2026-12-16T09:00:00Z", read: true, actor: null, kind: "linkedin_connection_accepted", company, contact_id: contactId };
    expect(NotificationItem.safeParse(accepted).success).toBe(true);
    expect(NotificationItem.safeParse({ ...accepted, contact_id: taskId }).success, "the key must end with the contact id").toBe(false);
    expect(Object.keys(NotificationItem.options[11].shape).some((k) => /name$|url|link/.test(k) && k !== "company"), "no contact name or link field").toBe(false);
  });
});

describe("profile links: a slug that holds an encoded dot or slash is refused (review E3 LOW-6)", () => {
  it("the normalizer and the claimed task's profile_url refuse %2e, %2f and %5c in any case", () => {
    for (const bad of ["https://www.linkedin.com/in/%2e%2e", "linkedin.com/in/ab%2Ecd", "https://www.linkedin.com/in/ab%2fcd", "https://www.linkedin.com/in/ab%5Ccd"]) {
      expect(normalizeLinkedInProfileUrl(bad), bad).toBeNull();
    }
    expect(normalizeLinkedInProfileUrl("https://www.linkedin.com/in/ada-lovelace-1a2b3c")).toBe("https://www.linkedin.com/in/ada-lovelace-1a2b3c");
    expect(normalizeLinkedInProfileUrl("https://www.linkedin.com/in/%e4%b8%ad%e6%96%87")).toBe("https://www.linkedin.com/in/%e4%b8%ad%e6%96%87");
    const task = (profile_url: string) => ({ kind: "CONNECT", task_id: "t1", profile_url, lease_expires_at: "2026-12-16T09:00:00Z" });
    expect(ClaimedTask.safeParse(task("https://www.linkedin.com/in/ada-lovelace")).success, "positive control").toBe(true);
    expect(ClaimedTask.safeParse(task("https://www.linkedin.com/in/%2e%2e")).success).toBe(false);
  });
});
