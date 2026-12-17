/**
 * CR-016 phase E1, the DASHBOARD half of the LinkedIn companion API (contract lib/contracts/linkedin.ts; kickoff project-docs/cr016-kickoff.md). Offline: the fake store, the real routes
 * called directly, no database, no network, no key, no LinkedIn. The companion's own routes (pair, heartbeat, claim, result) are proved in lib/server/cr016-companion-api.test.ts.
 *
 * Covered: who may read and who may change (the role matrix, every route, anonymous too), the settings and their ceilings, pause and the kill switch, pairing and devices, the contacts of a
 * company (a name and a link a person typed in), the queue (every refusal sentence), cancelling, the usage numbers, another organization's ids (404, same body, one audit row), and that no
 * audit row, log line or error ever holds a contact's name, a profile link, a message text, a pairing code or a token.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  DeviceList,
  DeviceView,
  ContactList,
  ContactView,
  LINKEDIN_ALREADY_QUEUED_MESSAGE,
  LINKEDIN_COMPANY_BLOCKED_MESSAGE,
  LINKEDIN_CONNECT_NOT_NEEDED_MESSAGE,
  LINKEDIN_CONNECTION_BUSY_MESSAGE,
  LINKEDIN_CONTACT_EXISTS_MESSAGE,
  LINKEDIN_CONTACT_LIMIT_MESSAGE,
  LINKEDIN_CONTACTS_PER_COMPANY_MAX,
  LINKEDIN_DISABLED_MESSAGE,
  LINKEDIN_KILLED_MESSAGE,
  LINKEDIN_LIMIT_CEILINGS,
  LINKEDIN_MESSAGE_MAX_CHARS,
  LINKEDIN_NOT_APPROVED_MESSAGE,
  LINKEDIN_NOT_CONNECTED_MESSAGE,
  LINKEDIN_PAIRING_TTL_MINUTES,
  LINKEDIN_PAUSED_MESSAGE,
  LINKEDIN_PROFILE_URL_MESSAGE,
  LINKEDIN_REREQUEST_BLOCKED_MESSAGE,
  LINKEDIN_SETTINGS_DEFAULTS,
  LINKEDIN_TASK_FINAL_MESSAGE,
  LINKEDIN_TEXT_TOO_LONG_MESSAGE,
  FOLLOW_UP_NOT_NEEDED_MESSAGE,
  LinkedinSettingsView,
  LinkedinUsage,
  PAIRING_CODE_RE,
  PairingCreated,
  TaskList,
  TaskView,
  type LinkedinSettingsInput,
} from "@/lib/contracts";
import { NEWER_VERSION_MESSAGE } from "@/lib/domain/draft-states";
import { hashPairingCode } from "@/lib/domain/linkedin";
import { LINKEDIN_CHANGED_MESSAGE, LINKEDIN_CONTACT_COMPANY_MESSAGE, LINKEDIN_CONTACT_WORKING_MESSAGE, LINKEDIN_NO_TEXT_MESSAGE } from "@/lib/domain/linkedin-codes";
import {
  ADMIN,
  ADMIN_B,
  CONTACT_NAME,
  CONTACT_SLUG,
  CONTACT_URL,
  DAY,
  DRAFT_TEXT,
  HOUR,
  MINUTE,
  ORG,
  ORG_B,
  REVIEWER,
  RESEARCHER,
  UNKNOWN_ID,
  api,
  as,
  auditText,
  auditsOf,
  enableCompanion,
  idp,
  newWorld,
  resetWorld,
  seedCompany,
  seedContact,
  seedDraft,
  seedTask,
  type World,
} from "../../tests/support/cr016";
import type { FakeStore } from "./fake-store";

let w: World;
let store: FakeStore;
let company: string;
let consoleSpies: ReturnType<typeof vi.spyOn>[] = [];

/** The settings view without `ceilings`: the contract's own `LinkedinSettingsView` cannot parse that one field (see the report); everything else is parsed. */
const parseSettings = (body: unknown) => {
  const { ceilings, ...rest } = body as Record<string, unknown>;
  expect(ceilings).toEqual({ ...LINKEDIN_LIMIT_CEILINGS, min_gap_floor: 2 });
  return LinkedinSettingsView.omit({ ceilings: true }).parse(rest);
};
const NOT_FOUND = { error: { code: "NOT_FOUND", message: "Not found" } };
const jsonOf = async <T = unknown>(res: Response, status: number): Promise<T> => {
  const body = (await res.json()) as T;
  expect(res.status, JSON.stringify(body)).toBe(status);
  return body;
};
const errorOf = async (res: Response, status: number, code: string) => {
  const body = (await res.json()) as { error: { code: string; message: string; fields?: Record<string, string> } };
  expect(res.status, JSON.stringify(body)).toBe(status);
  expect(body.error.code).toBe(code);
  return body.error;
};
const conflictWith = async (res: Response, message: string) => expect((await errorOf(res, 409, "CONFLICT")).message).toBe(message);
const contactRow = (id: string) => store.linkedinContacts.find((c) => c.id === id)!;
const taskRow = (id: string) => store.linkedinTasks.find((t) => t.id === id)!;
const settingsRow = () => store.linkedinSettings.find((s) => s.org_id === ORG);
const crossOrg = () => auditsOf(store, "CROSS_ORG_ACCESS_DENIED");
const FREE_OF_PERSONAL_DATA = [CONTACT_NAME, CONTACT_SLUG, CONTACT_URL, "linkedin.com", DRAFT_TEXT];

beforeEach(async () => {
  w = newWorld();
  store = w.store;
  company = await seedCompany(store, ORG);
  consoleSpies = (["log", "info", "warn", "error", "debug"] as const).map((m) => vi.spyOn(console, m).mockImplementation(() => undefined));
});
afterEach(() => {
  const logged = consoleSpies.flatMap((s) => s.mock.calls);
  consoleSpies.forEach((s) => s.mockRestore());
  resetWorld();
  expect(logged, "no route may log").toEqual([]);
});

/** A connected contact, an approved draft, the companion switched on, and the Reviewer signed in: what a person needs to queue a message. */
async function readyToQueue() {
  await enableCompanion(store);
  const contact = seedContact(store, ORG, company, { state: "CONNECTED" });
  const draft = seedDraft(store, ORG, company, {});
  as(store, REVIEWER);
  return { contact, draft };
}

// ---------------------------------------------------------------------------------------------------------------------
describe("who may do what: every route, every role, and nobody", () => {
  const someId = "0a0a0a0a-0000-4000-8000-0000000000aa";
  const calls: { name: string; admin: boolean; reviewer: boolean; researcher: boolean; call: () => Promise<Response> }[] = [
    { name: "GET settings", admin: true, reviewer: true, researcher: true, call: () => api.settings() },
    { name: "PUT settings", admin: true, reviewer: false, researcher: false, call: () => api.saveSettings(LINKEDIN_SETTINGS_DEFAULTS) },
    { name: "POST control", admin: true, reviewer: false, researcher: false, call: () => api.control("PAUSE") },
    { name: "POST pairing", admin: true, reviewer: false, researcher: false, call: () => api.pairing() },
    { name: "GET devices", admin: true, reviewer: false, researcher: false, call: () => api.devices() },
    { name: "DELETE device", admin: true, reviewer: false, researcher: false, call: () => api.revoke(someId) },
    { name: "GET contacts", admin: true, reviewer: true, researcher: false, call: () => api.contacts(company) },
    { name: "POST contact", admin: true, reviewer: true, researcher: false, call: () => api.addContact(company, { name: "Someone", profile_url: "linkedin.com/in/someone-else" }) },
    { name: "PATCH contact", admin: true, reviewer: true, researcher: false, call: () => api.patchContact(someId, { name: "Other" }) },
    { name: "DELETE contact", admin: true, reviewer: true, researcher: false, call: () => api.removeContact(someId) },
    { name: "PUT connection", admin: true, reviewer: true, researcher: false, call: () => api.setConnection(someId, "CONNECTED") },
    { name: "POST task", admin: true, reviewer: true, researcher: false, call: () => api.queue({ kind: "CONNECT", contact_id: someId }) },
    { name: "GET tasks", admin: true, reviewer: true, researcher: false, call: () => api.tasks() },
    { name: "POST cancel", admin: true, reviewer: true, researcher: false, call: () => api.cancel(someId) },
    { name: "GET usage", admin: true, reviewer: true, researcher: true, call: () => api.usage() },
  ];

  it.each(calls)("$name: Admin $admin, Reviewer $reviewer, Researcher $researcher; nobody signed in is 401", async (c) => {
    for (const [who, id, allowed] of [["Admin", ADMIN, c.admin], ["Reviewer", REVIEWER, c.reviewer], ["Researcher", RESEARCHER, c.researcher]] as const) {
      as(store, id);
      const res = await c.call();
      if (allowed) expect([403, 401], `${c.name} as ${who}`).not.toContain(res.status);
      else await errorOf(res, 403, "FORBIDDEN");
    }
    as(store, null);
    await errorOf(await c.call(), 401, "UNAUTHENTICATED");
  });

  it("a person who belongs to no organization gets the same refusal as anywhere else, and nothing is written", async () => {
    as(store, "44444444-0000-4000-8000-000000000001");
    await errorOf(await api.settings(), 404, "ORG_NOT_FOUND");
    expect(store.linkedinSettings).toEqual([]);
  });

  it("a refused role is audited the way the rest of the product does (ROLE_DENIED) and changes nothing", async () => {
    as(store, REVIEWER);
    await api.saveSettings({ ...LINKEDIN_SETTINGS_DEFAULTS, enabled: true });
    await api.control("KILL");
    expect(auditsOf(store, "ROLE_DENIED")).toHaveLength(2);
    expect(store.linkedinSettings).toEqual([]);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
describe("settings", () => {
  it("an organization that never saved settings gets the contract's defaults, switched off, and every role can read them", async () => {
    for (const id of [ADMIN, REVIEWER, RESEARCHER]) {
      as(store, id);
      const view = parseSettings(await jsonOf(await api.settings(), 200));
      expect(view).toMatchObject({ ...LINKEDIN_SETTINGS_DEFAULTS, paused: false, pause_reason: null, paused_at: null, kill_switch: false, devices: 0, updated_at: null });
      expect(view.enabled).toBe(false);
    }
    expect(store.linkedinSettings).toEqual([]); // reading writes nothing
  });

  it("an Admin saves; the answer and a later read agree; the audit row names the fields that changed, not their values", async () => {
    const body: LinkedinSettingsInput = { ...LINKEDIN_SETTINGS_DEFAULTS, enabled: true, limits: { ...LINKEDIN_SETTINGS_DEFAULTS.limits, message_daily: 12 }, timezone: "Europe/London", window_start: "09:00" };
    const saved = parseSettings(await jsonOf(await api.saveSettings(body), 200));
    expect(saved).toMatchObject({ enabled: true, timezone: "Europe/London", window_start: "09:00", limits: { message_daily: 12 }, updated_at: w.now().toISOString() });
    expect(parseSettings(await jsonOf(await api.settings(), 200))).toEqual(saved);
    const rows = auditsOf(store, "LINKEDIN_SETTINGS_SAVED");
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ orgId: ORG, actor: ADMIN, targetType: "linkedin_settings", targetId: ORG, details: { changed: ["created"], enabled: true } });
  });

  it("a second save audits only the fields that differ", async () => {
    await enableCompanion(store);
    await enableCompanion(store, { limits: { message_daily: 12, min_gap_minutes: 6 }, weekdays_only: false });
    const last = auditsOf(store, "LINKEDIN_SETTINGS_SAVED").at(-1)!;
    expect((last.details as { changed: string[] }).changed.sort()).toEqual(["limits.message_daily", "limits.min_gap_minutes", "weekdays_only"]);
    await enableCompanion(store, { limits: { message_daily: 12, min_gap_minutes: 6 }, weekdays_only: false });
    expect((auditsOf(store, "LINKEDIN_SETTINGS_SAVED").at(-1)!.details as { changed: string[] }).changed).toEqual([]);
  });

  it("saving does not touch the pause or the kill switch", async () => {
    await enableCompanion(store);
    await api.control("PAUSE");
    await api.control("KILL");
    await enableCompanion(store, { limits: { message_daily: 5 } });
    expect(settingsRow()).toMatchObject({ paused: true, kill_switch: true, enabled: true });
  });

  it("refuses what the contract refuses, with a field message, and saves nothing", async () => {
    const bad: [string, unknown, string][] = [
      ["a message limit above its ceiling", { ...LINKEDIN_SETTINGS_DEFAULTS, limits: { ...LINKEDIN_SETTINGS_DEFAULTS.limits, message_daily: LINKEDIN_LIMIT_CEILINGS.message_daily + 1 } }, "limits.message_daily"],
      ["a hourly connect limit above its ceiling", { ...LINKEDIN_SETTINGS_DEFAULTS, limits: { ...LINKEDIN_SETTINGS_DEFAULTS.limits, connect_hourly: 6 } }, "limits.connect_hourly"],
      ["a minimum gap below the floor", { ...LINKEDIN_SETTINGS_DEFAULTS, limits: { ...LINKEDIN_SETTINGS_DEFAULTS.limits, min_gap_minutes: 1 } }, "limits.min_gap_minutes"],
      ["a negative limit", { ...LINKEDIN_SETTINGS_DEFAULTS, limits: { ...LINKEDIN_SETTINGS_DEFAULTS.limits, check_daily: -1 } }, "limits.check_daily"],
      ["a window that ends before it starts", { ...LINKEDIN_SETTINGS_DEFAULTS, window_start: "18:00", window_end: "08:00" }, "window_end"],
      ["a time that is not a time", { ...LINKEDIN_SETTINGS_DEFAULTS, window_start: "8am" }, "window_start"],
      ["an unknown time zone", { ...LINKEDIN_SETTINGS_DEFAULTS, timezone: "Mars/Olympus" }, "timezone"],
      ["an expiry of 3 days", { ...LINKEDIN_SETTINGS_DEFAULTS, request_expiry_days: 3 }, "request_expiry_days"],
      ["a wait of 30 days", { ...LINKEDIN_SETTINGS_DEFAULTS, message_wait_days_after_accept: 30 }, "message_wait_days_after_accept"],
      ["a field that is not one", { ...LINKEDIN_SETTINGS_DEFAULTS, kill_switch: false }, "_"],
      ["a missing field", { enabled: true }, "limits"],
    ];
    for (const [what, body, field] of bad) {
      const error = await errorOf(await api.saveSettings(body), 400, "VALIDATION_FAILED");
      expect(Object.keys(error.fields ?? {}), what).toContain(field);
    }
    expect(store.linkedinSettings).toEqual([]);
    expect(auditsOf(store, "LINKEDIN_SETTINGS_SAVED")).toEqual([]);
  });

  it("a limit of zero is allowed (it stops that kind for good) and the ceilings themselves are allowed", async () => {
    await enableCompanion(store, { limits: { ...LINKEDIN_LIMIT_CEILINGS, check_daily: 0 } });
    expect(settingsRow()?.limits).toMatchObject({ message_daily: 40, check_daily: 0, min_gap_minutes: 60 });
  });

  it("the settings of one organization are not the settings of another", async () => {
    await enableCompanion(store, { limits: { message_daily: 7 } });
    as(store, ADMIN_B);
    expect(parseSettings(await jsonOf(await api.settings(), 200))).toMatchObject({ enabled: false, limits: { message_daily: 20 } });
    await api.saveSettings({ ...LINKEDIN_SETTINGS_DEFAULTS, enabled: true });
    expect(store.linkedinSettings.map((s) => s.org_id).sort()).toEqual([ORG, ORG_B].sort());
    expect(settingsRow()?.limits.message_daily).toBe(7);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
describe("pause, resume and the kill switch", () => {
  it("pause and resume: the view says why, a repeat changes and audits nothing", async () => {
    await enableCompanion(store);
    const paused = parseSettings(await jsonOf(await api.control("PAUSE"), 200));
    expect(paused).toMatchObject({ paused: true, pause_reason: "MANUAL", paused_at: w.now().toISOString() });
    await api.control("PAUSE");
    expect(auditsOf(store, "LINKEDIN_PAUSED")).toHaveLength(1);
    expect(auditsOf(store, "LINKEDIN_PAUSED")[0]).toMatchObject({ actor: ADMIN, details: { reason: "MANUAL" } });
    const resumed = parseSettings(await jsonOf(await api.control("RESUME"), 200));
    expect(resumed).toMatchObject({ paused: false, pause_reason: null, paused_at: null });
    await api.control("RESUME");
    expect(auditsOf(store, "LINKEDIN_RESUMED")).toHaveLength(1);
    expect(auditsOf(store, "LINKEDIN_RESUMED")[0]?.details).toEqual({ previous_reason: "MANUAL" });
  });

  it("an Admin resumes a pause the server made itself, and the first reason is the one that is shown", async () => {
    await enableCompanion(store);
    await store.pauseLinkedinIfRunning(ORG, "NEEDS_PERSON", w.now().toISOString());
    await store.pauseLinkedinIfRunning(ORG, "REPEATED_FAILURES", w.now().toISOString());
    expect(parseSettings(await jsonOf(await api.settings(), 200)).pause_reason).toBe("NEEDS_PERSON");
    await api.control("RESUME");
    expect(settingsRow()).toMatchObject({ paused: false, pause_reason: null });
    expect(auditsOf(store, "LINKEDIN_RESUMED")[0]?.details).toEqual({ previous_reason: "NEEDS_PERSON" });
  });

  it("an unknown action is 400", async () => {
    const error = await errorOf(await api.control("REBOOT"), 400, "VALIDATION_FAILED");
    expect(Object.keys(error.fields ?? {})).toContain("action");
  });

  it("the kill switch stops queueing at once, cancels every queued and waiting task with its code, leaves a claimed task alone, and a connect task's contact goes back to NOT_CONNECTED", async () => {
    await enableCompanion(store);
    const own = async (name: string) => {
      const companyId = await seedCompany(store, ORG, name); // a draft chain per company: only the newest version of a chain can be queued
      return { companyId, draft: seedDraft(store, ORG, companyId, {}) };
    };
    const a = await own("Kill A");
    const b = await own("Kill B");
    const d = await own("Kill D");
    const connected = seedContact(store, ORG, a.companyId, { state: "CONNECTED", slug: "kill-a" });
    const pending = seedContact(store, ORG, b.companyId, { state: "REQUEST_PENDING", slug: "kill-b" });
    const idle = seedContact(store, ORG, company, { state: "NOT_CONNECTED", slug: "kill-c" });
    const busy = seedContact(store, ORG, d.companyId, { state: "CONNECTED", slug: "kill-d" });
    as(store, REVIEWER);
    const queuedMessage = await jsonOf<TaskView>(await api.queue({ kind: "MESSAGE", draft_id: a.draft.id, contact_id: connected.id }), 201);
    const waiting = await jsonOf<TaskView>(await api.queue({ kind: "MESSAGE", draft_id: b.draft.id, contact_id: pending.id }), 201);
    const connect = await jsonOf<TaskView>(await api.queue({ kind: "CONNECT", contact_id: idle.id }), 201);
    expect([queuedMessage.state, waiting.state, connect.state]).toEqual(["QUEUED", "WAITING_FOR_CONNECTION", "QUEUED"]);
    const held = seedTask(store, ORG, { kind: "MESSAGE", state: "CLAIMED", company_id: d.companyId, contact_id: busy.id, draft: d.draft, device_id: "dddddddd-0000-4000-8000-000000000001", claimed_at: w.now().toISOString(), lease_expires_at: new Date(w.now().getTime() + 5 * MINUTE).toISOString(), attempts: 1 });

    as(store, ADMIN);
    const view = parseSettings(await jsonOf(await api.control("KILL"), 200));
    expect(view.kill_switch).toBe(true);
    for (const t of [queuedMessage, waiting, connect]) expect(taskRow(t.id)).toMatchObject({ state: "CANCELLED", result_code: "KILL_SWITCH", finished_at: w.now().toISOString() });
    expect(taskRow(held.id).state).toBe("CLAIMED");
    expect(contactRow(idle.id).connection_state).toBe("NOT_CONNECTED");
    expect(auditsOf(store, "LINKEDIN_KILL_SWITCH_SET")).toHaveLength(1);
    expect(auditsOf(store, "LINKEDIN_KILL_SWITCH_SET")[0]?.details).toEqual({ cancelled: 3 });
    expect(auditsOf(store, "LINKEDIN_TASK_CANCELLED")).toHaveLength(3);

    as(store, REVIEWER);
    await conflictWith(await api.queue({ kind: "CONNECT", contact_id: idle.id }), LINKEDIN_KILLED_MESSAGE);
  });

  it("the kill switch is idempotent (the second press audits nothing) and clearing it lets queueing start again, with its own audit row", async () => {
    await enableCompanion(store);
    const idle = seedContact(store, ORG, company, { state: "NOT_CONNECTED" });
    await api.control("KILL");
    await api.control("KILL");
    expect(auditsOf(store, "LINKEDIN_KILL_SWITCH_SET")).toHaveLength(1);
    await api.control("CLEAR_KILL");
    await api.control("CLEAR_KILL");
    expect(auditsOf(store, "LINKEDIN_KILL_SWITCH_CLEARED")).toHaveLength(1);
    expect(settingsRow()?.kill_switch).toBe(false);
    as(store, REVIEWER);
    await jsonOf(await api.queue({ kind: "CONNECT", contact_id: idle.id }), 201);
  });

  it("a kill switch on an organization that never saved settings creates the row, switched off, and cancels nothing", async () => {
    parseSettings(await jsonOf(await api.control("KILL"), 200));
    expect(settingsRow()).toMatchObject({ enabled: false, kill_switch: true });
    expect(auditsOf(store, "LINKEDIN_KILL_SWITCH_SET")[0]?.details).toEqual({ cancelled: 0 });
  });
});

// ---------------------------------------------------------------------------------------------------------------------
describe("pairing and devices", () => {
  it("creates a one-time code that is valid for 10 minutes, answers 201, and the server keeps only its hash", async () => {
    const created = PairingCreated.parse(await jsonOf(await api.pairing(), 201));
    expect(created.code).toMatch(PAIRING_CODE_RE);
    expect(created.expires_at).toBe(new Date(w.now().getTime() + LINKEDIN_PAIRING_TTL_MINUTES * MINUTE).toISOString());
    expect(store.companionPairings).toHaveLength(1);
    expect(store.companionPairings[0]).toMatchObject({ org_id: ORG, created_by: ADMIN, used_at: null, code_hash: hashPairingCode(created.code) });
    expect(JSON.stringify(store.companionPairings)).not.toContain(created.code);
    expect(auditsOf(store, "LINKEDIN_PAIRING_CREATED")).toHaveLength(1);
    expect(auditText(store)).not.toContain(created.code);
  });

  it("two codes are two codes; a device list starts empty and carries no token, no hash and no code", async () => {
    const a = PairingCreated.parse(await jsonOf(await api.pairing(), 201));
    const b = PairingCreated.parse(await jsonOf(await api.pairing(), 201));
    expect(a.code).not.toBe(b.code);
    expect(DeviceList.parse(await jsonOf(await api.devices(), 200))).toEqual({ devices: [] });
  });

  it("lists the organization's devices, newest first, and not another organization's", async () => {
    const mk = (org: string, label: string, at: string) => {
      const id = store.id("0d0d0d0d");
      store.companionDevices.push({ id, org_id: org, label, paired_by: ADMIN, created_at: at, last_seen_at: null, revoked_at: null, token_hash: `h-${id}` });
      return id;
    };
    const old = mk(ORG, "Old laptop", "2026-12-01T09:00:00.000Z");
    const recent = mk(ORG, "New laptop", "2026-12-10T09:00:00.000Z");
    mk(ORG_B, "Someone else's laptop", "2026-12-11T09:00:00.000Z");
    const list = DeviceList.parse(await jsonOf(await api.devices(), 200));
    expect(list.devices.map((d) => d.id)).toEqual([recent, old]);
    expect(JSON.stringify(list)).not.toContain("h-");
    expect(JSON.stringify(list)).not.toContain("laptop's");
    expect(parseSettings(await jsonOf(await api.settings(), 200)).devices).toBe(2);
  });

  it("revokes a device at once: the view says when, the count drops, a repeat answers the same view and audits nothing more", async () => {
    const id = store.id("0d0d0d0d");
    store.companionDevices.push({ id, org_id: ORG, label: "Maria's laptop", paired_by: ADMIN, created_at: "2026-12-10T09:00:00.000Z", last_seen_at: null, revoked_at: null, token_hash: "h1" });
    const first = DeviceView.parse(await jsonOf(await api.revoke(id), 200));
    expect(first.revoked_at).toBe(w.now().toISOString());
    w.advance(5 * MINUTE);
    const again = DeviceView.parse(await jsonOf(await api.revoke(id), 200));
    expect(again).toEqual(first);
    expect(auditsOf(store, "LINKEDIN_DEVICE_REVOKED")).toHaveLength(1);
    expect(auditsOf(store, "LINKEDIN_DEVICE_REVOKED")[0]).toMatchObject({ actor: ADMIN, targetType: "companion_device", targetId: id, details: { device_id: id } });
    expect(parseSettings(await jsonOf(await api.settings(), 200)).devices).toBe(0);
  });

  it("another organization's device and an id that does not exist are the same 404, and the first is audited as a cross-organization attempt", async () => {
    const id = store.id("0d0d0d0d");
    store.companionDevices.push({ id, org_id: ORG_B, label: "B", paired_by: ADMIN_B, created_at: "2026-12-10T09:00:00.000Z", last_seen_at: null, revoked_at: null, token_hash: "hB" });
    const other = await api.revoke(id);
    expect(other.status).toBe(404);
    const unknown = await api.revoke(UNKNOWN_ID);
    expect(unknown.status).toBe(404);
    expect(await other.json()).toEqual(NOT_FOUND);
    expect(await unknown.json()).toEqual(NOT_FOUND);
    expect((await api.revoke("not-an-id")).status).toBe(404);
    expect(store.companionDevices[0]?.revoked_at).toBeNull();
    expect(crossOrg()).toHaveLength(1);
    expect(crossOrg()[0]).toMatchObject({ orgId: ORG, actor: ADMIN, targetType: "companion_device", targetId: id });
  });
});

// ---------------------------------------------------------------------------------------------------------------------
describe("contacts of a company", () => {
  beforeEach(() => as(store, REVIEWER));

  it("saves a name and a profile link, answers 201, normalises the link, and lists it back to a Reviewer and an Admin", async () => {
    const view = ContactView.parse(await jsonOf(await api.addContact(company, { name: `  ${CONTACT_NAME} `, profile_url: `HTTP://LinkedIn.com/in/${CONTACT_SLUG.toUpperCase()}/?utm=1#x` }), 201));
    expect(view).toMatchObject({ company_id: company, name: CONTACT_NAME, profile_url: CONTACT_URL, connection_state: "NOT_CONNECTED", connection_changed_at: null, connection_checked_at: null, last_request_at: null, added_by: REVIEWER });
    for (const id of [REVIEWER, ADMIN]) {
      as(store, id);
      const list = ContactList.parse(await jsonOf(await api.contacts(company), 200));
      expect(list).toMatchObject({ company_id: company, max: LINKEDIN_CONTACTS_PER_COMPANY_MAX });
      expect(list.contacts).toEqual([view]);
    }
    expect(auditsOf(store, "LINKEDIN_CONTACT_ADDED")).toHaveLength(1);
    expect(auditsOf(store, "LINKEDIN_CONTACT_ADDED")[0]).toMatchObject({ actor: REVIEWER, targetType: "linkedin_contact", targetId: view.id, details: { company_id: company } });
  });

  it("refuses a link that is not a person's own profile, an empty name, a name that is too long and a field that is not one, each with a message", async () => {
    const bad: [string, unknown, string, string?][] = [
      ["a company page", { name: "X", profile_url: "https://www.linkedin.com/company/acme" }, "profile_url", LINKEDIN_PROFILE_URL_MESSAGE],
      ["a search link", { name: "X", profile_url: "https://www.linkedin.com/search/results/people/?keywords=a" }, "profile_url", LINKEDIN_PROFILE_URL_MESSAGE],
      ["another site", { name: "X", profile_url: "https://example.com/in/someone" }, "profile_url", LINKEDIN_PROFILE_URL_MESSAGE],
      ["a link with a password in it", { name: "X", profile_url: "https://user:pass@www.linkedin.com/in/someone" }, "profile_url"],
      ["no link", { name: "X" }, "profile_url"],
      ["an empty name", { name: "   ", profile_url: "linkedin.com/in/someone" }, "name"],
      ["a long name", { name: "x".repeat(121), profile_url: "linkedin.com/in/someone" }, "name"],
      ["an extra field", { name: "X", profile_url: "linkedin.com/in/someone", connection_state: "CONNECTED" }, "_"],
    ];
    for (const [what, body, field, message] of bad) {
      const error = await errorOf(await api.addContact(company, body), 400, "VALIDATION_FAILED");
      expect(Object.keys(error.fields ?? {}), what).toContain(field);
      if (message) expect(error.fields?.[field], what).toBe(message);
    }
    expect(store.linkedinContacts).toEqual([]);
  });

  it("the same link twice for one company is 409; the same link for another company is fine; the eleventh contact is 409", async () => {
    const other = await seedCompany(store, ORG, "Other Co");
    await jsonOf(await api.addContact(company, { name: "A", profile_url: "linkedin.com/in/twin-1" }), 201);
    await conflictWith(await api.addContact(company, { name: "B", profile_url: "https://www.linkedin.com/in/TWIN-1/" }), LINKEDIN_CONTACT_EXISTS_MESSAGE);
    await jsonOf(await api.addContact(other, { name: "A", profile_url: "linkedin.com/in/twin-1" }), 201);
    for (let i = 2; i <= LINKEDIN_CONTACTS_PER_COMPANY_MAX; i += 1) await jsonOf(await api.addContact(company, { name: `P${i}`, profile_url: `linkedin.com/in/person-${i}` }), 201);
    await conflictWith(await api.addContact(company, { name: "One too many", profile_url: "linkedin.com/in/person-11" }), LINKEDIN_CONTACT_LIMIT_MESSAGE);
    expect(store.linkedinContacts.filter((c) => c.company_id === company)).toHaveLength(LINKEDIN_CONTACTS_PER_COMPANY_MAX);
  });

  it("lists oldest first, only this company's, and nothing of another organization", async () => {
    const other = await seedCompany(store, ORG, "Other Co");
    const first = ContactView.parse(await jsonOf(await api.addContact(company, { name: "First", profile_url: "linkedin.com/in/first-one" }), 201));
    const second = ContactView.parse(await jsonOf(await api.addContact(company, { name: "Second", profile_url: "linkedin.com/in/second-one" }), 201));
    await api.addContact(other, { name: "Elsewhere", profile_url: "linkedin.com/in/elsewhere" });
    const foreign = await seedCompany(store, ORG_B, "Foreign Co");
    seedContact(store, ORG_B, foreign, { name: "Foreign Person" });
    const list = ContactList.parse(await jsonOf(await api.contacts(company), 200));
    expect(list.contacts.map((c) => c.id)).toEqual([first.id, second.id]);
    expect(JSON.stringify(list)).not.toContain("Foreign Person");
  });

  it("a company of another organization or a company that does not exist is the same 404, audited once as a cross-organization attempt", async () => {
    const foreign = await seedCompany(store, ORG_B, "Foreign Co");
    const a = await api.contacts(foreign);
    const b = await api.contacts(UNKNOWN_ID);
    const c = await api.addContact(foreign, { name: "X", profile_url: "linkedin.com/in/someone" });
    expect([a.status, b.status, c.status]).toEqual([404, 404, 404]);
    expect(await a.json()).toEqual(NOT_FOUND);
    expect(await b.json()).toEqual(NOT_FOUND);
    expect(store.linkedinContacts).toEqual([]);
    expect(crossOrg().map((r) => r.targetType)).toEqual(["company", "company"]);
  });

  it("a new name keeps the connection state; the same name changes and audits nothing", async () => {
    const contact = seedContact(store, ORG, company, { state: "REQUEST_PENDING", last_request_at: "2026-12-10T09:00:00.000Z" });
    const view = ContactView.parse(await jsonOf(await api.patchContact(contact.id, { name: "Renamed Person" }), 200));
    expect(view).toMatchObject({ name: "Renamed Person", connection_state: "REQUEST_PENDING", last_request_at: "2026-12-10T09:00:00.000Z" });
    const audits = auditsOf(store, "LINKEDIN_CONTACT_UPDATED");
    expect(audits).toHaveLength(1);
    expect(audits[0]?.details).toEqual({ company_id: company, changed: ["name"], connection_reset: false, cancelled_tasks: 0 });
    await api.patchContact(contact.id, { name: "Renamed Person" });
    expect(auditsOf(store, "LINKEDIN_CONTACT_UPDATED")).toHaveLength(1);
  });

  it("a NEW link is another person: the state goes back to NOT_CONNECTED, the request date is forgotten, and the contact's unclaimed tasks are cancelled with their own code", async () => {
    await enableCompanion(store);
    as(store, REVIEWER);
    const contact = seedContact(store, ORG, company, { state: "CONNECTED", last_request_at: "2026-09-01T09:00:00.000Z", checked_at: "2026-12-14T09:00:00.000Z" });
    const draft = seedDraft(store, ORG, company, {});
    const task = await jsonOf<TaskView>(await api.queue({ kind: "MESSAGE", draft_id: draft.id, contact_id: contact.id }), 201);
    const view = ContactView.parse(await jsonOf(await api.patchContact(contact.id, { profile_url: "linkedin.com/in/someone-new" }), 200));
    expect(view).toMatchObject({ profile_url: "https://www.linkedin.com/in/someone-new", connection_state: "NOT_CONNECTED", last_request_at: null, connection_checked_at: null, connection_changed_at: w.now().toISOString() });
    expect(taskRow(task.id)).toMatchObject({ state: "CANCELLED", result_code: "CONTACT_CHANGED" });
    expect(auditsOf(store, "LINKEDIN_CONTACT_UPDATED").at(-1)?.details).toEqual({ company_id: company, changed: ["profile_url"], connection_reset: true, cancelled_tasks: 1 });
  });

  it("a NEW link cancels the contact's open tasks BEFORE the contact is reset to the new person: when the reset runs, the tasks are already CANCELLED (never a task that could still be claimed against the changed contact)", async () => {
    await enableCompanion(store);
    as(store, REVIEWER);
    const contact = seedContact(store, ORG, company, { state: "CONNECTED", slug: "order-1" });
    const draft = seedDraft(store, ORG, company, {});
    const task = await jsonOf<TaskView>(await api.queue({ kind: "MESSAGE", draft_id: draft.id, contact_id: contact.id }), 201);
    const seen: string[] = [];
    const reset = store.resetConnection.bind(store);
    vi.spyOn(store, "resetConnection").mockImplementation(async (...args) => {
      seen.push(`${taskRow(task.id).state}/${contactRow(contact.id).profile_url.includes("order-1") ? "old link" : "new link"}`);
      return reset(...args);
    });
    await jsonOf(await api.patchContact(contact.id, { profile_url: "linkedin.com/in/order-2" }), 200);
    expect(seen).toEqual(["CANCELLED/old link"]);
    expect(contactRow(contact.id).profile_url).toContain("order-2");
  });

  it("a new link another contact of the company already has is refused BEFORE anything is cancelled: the queued task stays queued and the contact keeps its link and state", async () => {
    await enableCompanion(store);
    as(store, REVIEWER);
    const contact = seedContact(store, ORG, company, { state: "CONNECTED", slug: "dup-a" });
    seedContact(store, ORG, company, { state: "NOT_CONNECTED", slug: "dup-b" });
    const task = await jsonOf<TaskView>(await api.queue({ kind: "MESSAGE", draft_id: seedDraft(store, ORG, company, {}).id, contact_id: contact.id }), 201);
    await conflictWith(await api.patchContact(contact.id, { profile_url: "linkedin.com/in/dup-b" }), LINKEDIN_CONTACT_EXISTS_MESSAGE);
    expect(taskRow(task.id).state).toBe("QUEUED");
    expect(contactRow(contact.id)).toMatchObject({ connection_state: "CONNECTED" });
    expect(contactRow(contact.id).profile_url).toContain("dup-a");
  });

  it("a new link is refused while the contact's connection request waits for the companion, while a device holds a task of the contact, and when another contact already has that link", async () => {
    const queued = seedContact(store, ORG, company, { state: "REQUEST_QUEUED", slug: "busy-1" });
    await conflictWith(await api.patchContact(queued.id, { profile_url: "linkedin.com/in/other-1" }), LINKEDIN_CONNECTION_BUSY_MESSAGE);
    const held = seedContact(store, ORG, company, { state: "CONNECTED", slug: "busy-2" });
    seedTask(store, ORG, { kind: "MESSAGE", state: "CLAIMED", company_id: company, contact_id: held.id, draft: seedDraft(store, ORG, company, {}), device_id: store.id("0d0d0d0d"), claimed_at: START_ISO(), lease_expires_at: START_ISO(300) });
    await conflictWith(await api.patchContact(held.id, { profile_url: "linkedin.com/in/other-2" }), LINKEDIN_CONTACT_WORKING_MESSAGE);
    const twin = seedContact(store, ORG, company, { state: "NOT_CONNECTED", slug: "twin-a" });
    seedContact(store, ORG, company, { state: "NOT_CONNECTED", slug: "twin-b" });
    await conflictWith(await api.patchContact(twin.id, { profile_url: "linkedin.com/in/twin-b" }), LINKEDIN_CONTACT_EXISTS_MESSAGE);
    expect(contactRow(queued.id).profile_url).toContain("busy-1");
    expect(contactRow(twin.id).profile_url).toContain("twin-a");
  });

  it("an empty change, a field that is not one and a bad link are 400", async () => {
    const contact = seedContact(store, ORG, company, {});
    for (const body of [{}, { connection_state: "CONNECTED" }, { profile_url: "https://www.linkedin.com/company/acme" }, { name: "" }]) {
      await errorOf(await api.patchContact(contact.id, body), 400, "VALIDATION_FAILED");
    }
  });

  it("removes a contact with its tasks and says so; refuses while a device holds one of its tasks", async () => {
    await enableCompanion(store);
    as(store, REVIEWER);
    const contact = seedContact(store, ORG, company, { state: "NOT_CONNECTED" });
    const connect = await jsonOf<TaskView>(await api.queue({ kind: "CONNECT", contact_id: contact.id }), 201);
    expect(await jsonOf(await api.removeContact(contact.id), 200)).toEqual({ removed: true });
    expect(store.linkedinContacts).toEqual([]);
    expect(store.linkedinTasks.find((t) => t.id === connect.id)).toBeUndefined();
    expect(auditsOf(store, "LINKEDIN_CONTACT_REMOVED")[0]).toMatchObject({ targetId: contact.id, details: { company_id: company, removed_tasks: 1 } });
    expect((await api.removeContact(contact.id)).status).toBe(404);

    const held = seedContact(store, ORG, company, { state: "CONNECTED", slug: "held" });
    seedTask(store, ORG, { kind: "MESSAGE", state: "CLAIMED", company_id: company, contact_id: held.id, draft: seedDraft(store, ORG, company, {}), device_id: store.id("0d0d0d0d"), claimed_at: START_ISO(), lease_expires_at: START_ISO(300) });
    await conflictWith(await api.removeContact(held.id), LINKEDIN_CONTACT_WORKING_MESSAGE);
    expect(store.linkedinContacts).toHaveLength(1);
  });

  it("another organization's contact is the same 404 as an unknown one for every contact route, audited once per attempt", async () => {
    const foreign = await seedCompany(store, ORG_B, "Foreign Co");
    const theirs = seedContact(store, ORG_B, foreign, { state: "CONNECTED" });
    const results = [await api.patchContact(theirs.id, { name: "X" }), await api.removeContact(theirs.id), await api.setConnection(theirs.id, "NOT_CONNECTED"), await api.queue({ kind: "CONNECT", contact_id: theirs.id })];
    for (const res of results) {
      expect(res.status).toBe(404);
      expect(await res.json()).toEqual(NOT_FOUND);
    }
    expect(await (await api.removeContact(UNKNOWN_ID)).json()).toEqual(NOT_FOUND);
    expect(contactRow(theirs.id)).toMatchObject({ name: CONTACT_NAME, connection_state: "CONNECTED" });
    expect(crossOrg()).toHaveLength(4);
    expect(new Set(crossOrg().map((r) => `${r.orgId}|${r.targetType}|${r.targetId}`))).toEqual(new Set([`${ORG}|linkedin_contact|${theirs.id}`]));
  });

  it("a person corrects the connection state: CONNECTED, NOT_CONNECTED, nothing else, never while a request waits for the companion, and setting the state it has is a no-op", async () => {
    const contact = seedContact(store, ORG, company, { state: "NOT_CONNECTED", changed_at: null });
    const view = ContactView.parse(await jsonOf(await api.setConnection(contact.id, "CONNECTED"), 200));
    expect(view).toMatchObject({ connection_state: "CONNECTED", connection_changed_at: w.now().toISOString() });
    expect(auditsOf(store, "LINKEDIN_CONNECTION_SET")[0]?.details).toEqual({ company_id: company, from: "NOT_CONNECTED", to: "CONNECTED", released_tasks: 0, cancelled_tasks: 0 });
    await jsonOf(await api.setConnection(contact.id, "CONNECTED"), 200);
    expect(auditsOf(store, "LINKEDIN_CONNECTION_SET")).toHaveLength(1);
    for (const state of ["REQUEST_PENDING", "REQUEST_QUEUED", "NOT_ACCEPTED", "UNKNOWN", "nonsense", ""]) await errorOf(await api.setConnection(contact.id, state), 400, "VALIDATION_FAILED");
    const queued = seedContact(store, ORG, company, { state: "REQUEST_QUEUED", slug: "q-1" });
    await conflictWith(await api.setConnection(queued.id, "CONNECTED"), LINKEDIN_CONNECTION_BUSY_MESSAGE);
    await conflictWith(await api.setConnection(queued.id, "NOT_CONNECTED"), LINKEDIN_CONNECTION_BUSY_MESSAGE);
    expect(contactRow(queued.id).connection_state).toBe("REQUEST_QUEUED");
  });

  it("CONNECTED lets a waiting message run after the wait (set run_after now, queued later) and cancels a check; NOT_CONNECTED cancels the unclaimed tasks with its code", async () => {
    await enableCompanion(store, { message_wait_days_after_accept: 1 });
    const contact = seedContact(store, ORG, company, { state: "REQUEST_PENDING", slug: "wait-1" });
    const draft = seedDraft(store, ORG, company, {});
    as(store, REVIEWER);
    const waiting = await jsonOf<TaskView>(await api.queue({ kind: "MESSAGE", draft_id: draft.id, contact_id: contact.id }), 201);
    expect(waiting.state).toBe("WAITING_FOR_CONNECTION");
    const check = seedTask(store, ORG, { kind: "CHECK_CONNECTION", state: "QUEUED", company_id: company, contact_id: contact.id, queued_by: null });
    await jsonOf(await api.setConnection(contact.id, "CONNECTED"), 200);
    expect(taskRow(waiting.id)).toMatchObject({ state: "WAITING_FOR_CONNECTION", run_after: new Date(w.now().getTime() + DAY).toISOString() });
    expect(taskRow(check.id)).toMatchObject({ state: "CANCELLED", result_code: "CONTACT_CHANGED" });
    expect(auditsOf(store, "LINKEDIN_CONNECTION_SET")[0]?.details).toMatchObject({ released_tasks: 0, cancelled_tasks: 1 });

    const second = seedContact(store, ORG, company, { state: "REQUEST_PENDING", slug: "wait-2" });
    const draft2 = seedDraft(store, ORG, company, { version: 2 });
    const waiting2 = await jsonOf<TaskView>(await api.queue({ kind: "MESSAGE", draft_id: draft2.id, contact_id: second.id }), 201);
    await jsonOf(await api.setConnection(second.id, "NOT_CONNECTED"), 200);
    expect(taskRow(waiting2.id)).toMatchObject({ state: "CANCELLED", result_code: "NOT_CONNECTED" });
  });

  it("with no wait after acceptance, CONNECTED makes the waiting message QUEUED at once", async () => {
    await enableCompanion(store, { message_wait_days_after_accept: 0 });
    const contact = seedContact(store, ORG, company, { state: "REQUEST_PENDING", slug: "nowait" });
    const draft = seedDraft(store, ORG, company, {});
    as(store, REVIEWER);
    const waiting = await jsonOf<TaskView>(await api.queue({ kind: "MESSAGE", draft_id: draft.id, contact_id: contact.id }), 201);
    await api.setConnection(contact.id, "CONNECTED");
    expect(taskRow(waiting.id)).toMatchObject({ state: "QUEUED", run_after: w.now().toISOString() });
    expect(auditsOf(store, "LINKEDIN_CONNECTION_SET")[0]?.details).toMatchObject({ released_tasks: 1 });
  });
});

/** The test clock's start (plus seconds) as an ISO string, for rows seeded straight into the store. */
function START_ISO(plusSeconds = 0): string {
  return new Date(w.now().getTime() + plusSeconds * 1000).toISOString();
}

// ---------------------------------------------------------------------------------------------------------------------
describe("queueing a connection request", () => {
  it("is refused while the companion is switched off, killed or paused, in that order, with the contract's sentences, and queues nothing", async () => {
    const contact = seedContact(store, ORG, company, { state: "NOT_CONNECTED", changed_at: null });
    as(store, REVIEWER);
    await conflictWith(await api.queue({ kind: "CONNECT", contact_id: contact.id }), LINKEDIN_DISABLED_MESSAGE);
    await enableCompanion(store);
    await api.control("PAUSE");
    as(store, REVIEWER);
    await conflictWith(await api.queue({ kind: "CONNECT", contact_id: contact.id }), LINKEDIN_PAUSED_MESSAGE);
    as(store, ADMIN);
    await api.control("KILL");
    as(store, REVIEWER);
    await conflictWith(await api.queue({ kind: "CONNECT", contact_id: contact.id }), LINKEDIN_KILLED_MESSAGE);
    expect(store.linkedinTasks).toEqual([]);
    expect(contactRow(contact.id).connection_state).toBe("NOT_CONNECTED");
  });

  it("queues for a contact who is not connected: 201, the task, the contact waits for the companion, one audit row with ids only", async () => {
    await enableCompanion(store);
    const contact = seedContact(store, ORG, company, { state: "NOT_CONNECTED", changed_at: null });
    as(store, REVIEWER);
    const task = TaskView.parse(await jsonOf(await api.queue({ kind: "CONNECT", contact_id: contact.id }), 201));
    expect(task).toMatchObject({ kind: "CONNECT", state: "QUEUED", company_id: company, company_name: "Acme Clinics", contact_id: contact.id, contact_name: CONTACT_NAME, draft_id: null, draft_version: null, queued_by: REVIEWER, attempts: 0, result_code: null, finished_at: null });
    expect(contactRow(contact.id)).toMatchObject({ connection_state: "REQUEST_QUEUED", connection_changed_at: w.now().toISOString() });
    expect(auditsOf(store, "LINKEDIN_TASK_QUEUED")).toHaveLength(1);
    expect(auditsOf(store, "LINKEDIN_TASK_QUEUED")[0]).toMatchObject({ actor: REVIEWER, targetType: "linkedin_task", targetId: task.id, details: { kind: "CONNECT", state: "QUEUED", company_id: company, contact_id: contact.id } });
  });

  it("a second request for the same contact, a contact who is pending, queued or connected: 409 with the sentence", async () => {
    await enableCompanion(store);
    const fresh = seedContact(store, ORG, company, { state: "NOT_CONNECTED", slug: "c-fresh" });
    as(store, REVIEWER);
    await jsonOf(await api.queue({ kind: "CONNECT", contact_id: fresh.id }), 201);
    await conflictWith(await api.queue({ kind: "CONNECT", contact_id: fresh.id }), LINKEDIN_CONNECT_NOT_NEEDED_MESSAGE);
    for (const state of ["REQUEST_PENDING", "CONNECTED"] as const) {
      const c = seedContact(store, ORG, company, { state, slug: `c-${state}` });
      await conflictWith(await api.queue({ kind: "CONNECT", contact_id: c.id }), LINKEDIN_CONNECT_NOT_NEEDED_MESSAGE);
    }
    expect(store.linkedinTasks).toHaveLength(1);
  });

  it("the 90-day rule: a request less than 90 days ago is refused, 90 days or more is allowed, for NOT_ACCEPTED and for a contact who was reset", async () => {
    await enableCompanion(store);
    const days = (n: number) => new Date(w.now().getTime() - n * DAY).toISOString();
    const recent = seedContact(store, ORG, company, { state: "NOT_ACCEPTED", last_request_at: days(89), slug: "r-89" });
    const old = seedContact(store, ORG, company, { state: "NOT_ACCEPTED", last_request_at: days(90), slug: "r-90" });
    const declined = seedContact(store, ORG, company, { state: "NOT_CONNECTED", last_request_at: days(10), slug: "r-10" });
    as(store, REVIEWER);
    await conflictWith(await api.queue({ kind: "CONNECT", contact_id: recent.id }), LINKEDIN_REREQUEST_BLOCKED_MESSAGE);
    await conflictWith(await api.queue({ kind: "CONNECT", contact_id: declined.id }), LINKEDIN_REREQUEST_BLOCKED_MESSAGE);
    await jsonOf(await api.queue({ kind: "CONNECT", contact_id: old.id }), 201);
    expect(contactRow(old.id).connection_state).toBe("REQUEST_QUEUED");
    expect(contactRow(recent.id).connection_state).toBe("NOT_ACCEPTED");
  });

  it("a contact whose state could not be told (UNKNOWN) may be asked again: the state goes through NOT_CONNECTED to REQUEST_QUEUED", async () => {
    await enableCompanion(store);
    const c = seedContact(store, ORG, company, { state: "UNKNOWN" });
    as(store, REVIEWER);
    await jsonOf(await api.queue({ kind: "CONNECT", contact_id: c.id }), 201);
    expect(contactRow(c.id).connection_state).toBe("REQUEST_QUEUED");
  });

  it("an UNKNOWN contact whose last request is more than 90 days old is queued: both moves (UNKNOWN to NOT_CONNECTED to REQUEST_QUEUED) are made at one instant, which the database guard allows (never earlier, equal is fine)", async () => {
    await enableCompanion(store);
    const c = seedContact(store, ORG, company, { state: "UNKNOWN", changed_at: new Date(w.now().getTime() - 120 * DAY).toISOString(), last_request_at: new Date(w.now().getTime() - 100 * DAY).toISOString() });
    const oldRequest = c.last_request_at;
    as(store, REVIEWER);
    const task = TaskView.parse(await jsonOf(await api.queue({ kind: "CONNECT", contact_id: c.id }), 201));
    expect(task).toMatchObject({ kind: "CONNECT", state: "QUEUED", contact_id: c.id });
    expect(contactRow(c.id)).toMatchObject({ connection_state: "REQUEST_QUEUED", connection_changed_at: w.now().toISOString(), last_request_at: oldRequest });
    expect(store.linkedinTasks.filter((t) => t.contact_id === c.id)).toHaveLength(1);
  });

  it("the task could not be created after the contact was moved to REQUEST_QUEUED (refused, or one is open already): 409, and the contact goes back to NOT_CONNECTED at the same instant, so a person can try again", async () => {
    await enableCompanion(store);
    const fresh = seedContact(store, ORG, company, { state: "NOT_CONNECTED", slug: "rb-fresh", changed_at: null });
    const unknown = seedContact(store, ORG, company, { state: "UNKNOWN", slug: "rb-unknown" });
    const dup = seedContact(store, ORG, company, { state: "NOT_CONNECTED", slug: "rb-dup" });
    seedTask(store, ORG, { kind: "CONNECT", state: "QUEUED", company_id: company, contact_id: dup.id }); // an open connect task the contact does not know about
    as(store, REVIEWER);

    const insert = vi.spyOn(store, "insertTask").mockResolvedValueOnce({ ok: false, reason: "refused" });
    await conflictWith(await api.queue({ kind: "CONNECT", contact_id: fresh.id }), LINKEDIN_CHANGED_MESSAGE);
    expect(contactRow(fresh.id)).toMatchObject({ connection_state: "NOT_CONNECTED", connection_changed_at: w.now().toISOString() });
    insert.mockResolvedValueOnce({ ok: false, reason: "refused" });
    await conflictWith(await api.queue({ kind: "CONNECT", contact_id: unknown.id }), LINKEDIN_CHANGED_MESSAGE);
    expect(contactRow(unknown.id)).toMatchObject({ connection_state: "NOT_CONNECTED", connection_changed_at: w.now().toISOString() }); // it passed through NOT_CONNECTED and stays there
    insert.mockRestore();
    await conflictWith(await api.queue({ kind: "CONNECT", contact_id: dup.id }), LINKEDIN_ALREADY_QUEUED_MESSAGE);
    expect(contactRow(dup.id)).toMatchObject({ connection_state: "NOT_CONNECTED", connection_changed_at: w.now().toISOString() });
    expect(store.linkedinTasks.filter((t) => t.contact_id !== dup.id)).toEqual([]);
    expect(auditsOf(store, "LINKEDIN_TASK_QUEUED")).toEqual([]);

    // nothing is stuck: the same contact is queued by the next try
    await jsonOf(await api.queue({ kind: "CONNECT", contact_id: fresh.id }), 201);
    expect(contactRow(fresh.id).connection_state).toBe("REQUEST_QUEUED");
  });

  it("the fake store models the database guard of a connection move: a missing or EARLIER connection_changed_at is refused, the same instant or a later one is allowed", async () => {
    const c = seedContact(store, ORG, company, { state: "NOT_CONNECTED", slug: "g-1", changed_at: "2026-12-10T10:00:00.000Z" });
    await expect(store.moveConnection(ORG, c.id, "NOT_CONNECTED", "REQUEST_QUEUED", { changed_at: "2026-12-10T09:59:59.999Z" })).rejects.toThrow(/not earlier than before/);
    await expect(store.moveConnection(ORG, c.id, "NOT_CONNECTED", "REQUEST_QUEUED", { changed_at: null as unknown as string })).rejects.toThrow(/records when it changed/);
    expect(contactRow(c.id)).toMatchObject({ connection_state: "NOT_CONNECTED", connection_changed_at: "2026-12-10T10:00:00.000Z" });
    expect(await store.moveConnection(ORG, c.id, "NOT_CONNECTED", "REQUEST_QUEUED", { changed_at: "2026-12-10T10:00:00.000Z" })).toMatchObject({ connection_state: "REQUEST_QUEUED" }); // equal
    expect(await store.moveConnection(ORG, c.id, "REQUEST_QUEUED", "NOT_CONNECTED", { changed_at: "2026-12-10T10:00:01.000Z" })).toMatchObject({ connection_state: "NOT_CONNECTED" }); // later
    const fresh = seedContact(store, ORG, company, { state: "NOT_CONNECTED", slug: "g-2", changed_at: null });
    expect(await store.moveConnection(ORG, fresh.id, "NOT_CONNECTED", "REQUEST_QUEUED", { changed_at: "2026-12-10T10:00:00.000Z" })).not.toBeNull(); // no old time: any time
  });

  it.each(["ON_HOLD", "SUPPRESSED", "BLOCKED_EXISTING_CLIENT", "DUPLICATE"] as const)("a company that is %s is refused with the blocked sentence", async (status) => {
    await enableCompanion(store);
    const blocked = await seedCompany(store, ORG, "Blocked Co", status);
    const c = seedContact(store, ORG, blocked, { state: "NOT_CONNECTED" });
    as(store, REVIEWER);
    await conflictWith(await api.queue({ kind: "CONNECT", contact_id: c.id }), LINKEDIN_COMPANY_BLOCKED_MESSAGE);
    expect(store.linkedinTasks).toEqual([]);
    expect(contactRow(c.id).connection_state).toBe("NOT_CONNECTED");
  });

  it("an invalid body is 400: no contact id, an id that is not an id, another kind, an extra field", async () => {
    await enableCompanion(store);
    as(store, REVIEWER);
    for (const body of [{ kind: "CONNECT" }, { kind: "CONNECT", contact_id: "nope" }, { kind: "SEND", contact_id: UNKNOWN_ID }, { kind: "CONNECT", contact_id: UNKNOWN_ID, draft_id: UNKNOWN_ID }, {}]) {
      await errorOf(await api.queue(body), 400, "VALIDATION_FAILED");
    }
  });
});

// ---------------------------------------------------------------------------------------------------------------------
describe("queueing a message", () => {
  it("a connected contact and an approved draft: 201, QUEUED, the draft's version and the follow-up days, and the view carries no text and no hash", async () => {
    const { contact, draft } = await readyToQueue();
    const res = await api.queue({ kind: "MESSAGE", draft_id: draft.id, contact_id: contact.id, follow_up_days: 5 });
    const raw = await jsonOf<unknown>(res, 201);
    const task = TaskView.parse(raw);
    expect(task).toMatchObject({ kind: "MESSAGE", state: "QUEUED", draft_id: draft.id, draft_version: 1, run_after: null, queued_by: REVIEWER });
    expect(taskRow(task.id)).toMatchObject({ follow_up_days: 5 });
    expect(taskRow(task.id).text_hash).toMatch(/^[0-9a-f]{64}$/);
    expect(JSON.stringify(raw)).not.toContain(DRAFT_TEXT);
    expect(JSON.stringify(raw)).not.toContain(taskRow(task.id).text_hash as string);
    expect(auditsOf(store, "LINKEDIN_TASK_QUEUED")[0]?.details).toEqual({ kind: "MESSAGE", state: "QUEUED", company_id: company, contact_id: contact.id, draft_id: draft.id, draft_version: 1, follow_up_days: 5 });
  });

  it("follow-up days are optional, null is allowed, and only the three quick picks are accepted", async () => {
    const { contact, draft } = await readyToQueue();
    await errorOf(await api.queue({ kind: "MESSAGE", draft_id: draft.id, contact_id: contact.id, follow_up_days: 4 }), 400, "VALIDATION_FAILED");
    const none = await jsonOf<TaskView>(await api.queue({ kind: "MESSAGE", draft_id: draft.id, contact_id: contact.id, follow_up_days: null }), 201);
    expect(taskRow(none.id).follow_up_days).toBeNull();
  });

  it("a person must have approved the draft: any other state is refused with the sentence", async () => {
    await enableCompanion(store);
    const contact = seedContact(store, ORG, company, { state: "CONNECTED" });
    as(store, REVIEWER);
    for (const state of ["DRAFT_READY", "DRAFT_REJECTED", "EXPORTED", "REVOKED", "NEEDS_REVIEW"] as const) {
      const draft = seedDraft(store, ORG, company, { state: state as never, version: 1 });
      store.drafts = store.drafts.filter((d) => d.id === draft.id); // one draft at a time: version 1 is the newest
      await conflictWith(await api.queue({ kind: "MESSAGE", draft_id: draft.id, contact_id: contact.id }), LINKEDIN_NOT_APPROVED_MESSAGE);
    }
    expect(store.linkedinTasks).toEqual([]);
  });

  it("only the newest version of the draft's chain can be queued", async () => {
    await enableCompanion(store);
    const contact = seedContact(store, ORG, company, { state: "CONNECTED" });
    const v1 = seedDraft(store, ORG, company, { version: 1 });
    seedDraft(store, ORG, company, { version: 2 });
    as(store, REVIEWER);
    await conflictWith(await api.queue({ kind: "MESSAGE", draft_id: v1.id, contact_id: contact.id }), NEWER_VERSION_MESSAGE);
  });

  it("a text that is empty is refused; a text of exactly the longest length is accepted; one character more is refused with the sentence", async () => {
    await enableCompanion(store);
    as(store, REVIEWER);
    const c1 = seedContact(store, ORG, company, { state: "CONNECTED", slug: "len-1" });
    const empty = seedDraft(store, ORG, company, { version: 1, text: "   " });
    await conflictWith(await api.queue({ kind: "MESSAGE", draft_id: empty.id, contact_id: c1.id }), LINKEDIN_NO_TEXT_MESSAGE);
    store.drafts = [];
    const exact = seedDraft(store, ORG, company, { version: 1, text: "x".repeat(LINKEDIN_MESSAGE_MAX_CHARS) });
    await jsonOf(await api.queue({ kind: "MESSAGE", draft_id: exact.id, contact_id: c1.id }), 201);
    store.drafts = [];
    const c2 = seedContact(store, ORG, company, { state: "CONNECTED", slug: "len-2" });
    const long = seedDraft(store, ORG, company, { version: 1, text: "x".repeat(LINKEDIN_MESSAGE_MAX_CHARS + 1) });
    await conflictWith(await api.queue({ kind: "MESSAGE", draft_id: long.id, contact_id: c2.id }), LINKEDIN_TEXT_TOO_LONG_MESSAGE);
  });

  it("a contact who is waiting for the companion or whose request is pending gets a WAITING_FOR_CONNECTION message; one who is not connected is refused", async () => {
    await enableCompanion(store);
    as(store, REVIEWER);
    const queuedStates = ["REQUEST_QUEUED", "REQUEST_PENDING"] as const;
    for (const state of queuedStates) {
      const c = seedContact(store, ORG, company, { state, slug: `w-${state}` });
      store.drafts = [];
      const draft = seedDraft(store, ORG, company, {});
      const task = await jsonOf<TaskView>(await api.queue({ kind: "MESSAGE", draft_id: draft.id, contact_id: c.id }), 201);
      expect(task.state).toBe("WAITING_FOR_CONNECTION");
    }
    store.drafts = [];
    const draft = seedDraft(store, ORG, company, {});
    for (const state of ["NOT_CONNECTED", "NOT_ACCEPTED", "UNKNOWN"] as const) {
      const c = seedContact(store, ORG, company, { state, slug: `n-${state}` });
      await conflictWith(await api.queue({ kind: "MESSAGE", draft_id: draft.id, contact_id: c.id }), LINKEDIN_NOT_CONNECTED_MESSAGE);
    }
  });

  it("the same draft cannot be queued twice (409), also for another contact", async () => {
    const { contact, draft } = await readyToQueue();
    const other = seedContact(store, ORG, company, { state: "CONNECTED", slug: "twice" });
    await jsonOf(await api.queue({ kind: "MESSAGE", draft_id: draft.id, contact_id: contact.id }), 201);
    await conflictWith(await api.queue({ kind: "MESSAGE", draft_id: draft.id, contact_id: contact.id }), LINKEDIN_ALREADY_QUEUED_MESSAGE);
    await conflictWith(await api.queue({ kind: "MESSAGE", draft_id: draft.id, contact_id: other.id }), LINKEDIN_ALREADY_QUEUED_MESSAGE);
    expect(store.linkedinTasks).toHaveLength(1);
  });

  it("the contact and the draft must belong to the same company: 400 on the contact field", async () => {
    await enableCompanion(store);
    const otherCompany = await seedCompany(store, ORG, "Other Co");
    const contact = seedContact(store, ORG, otherCompany, { state: "CONNECTED" });
    const draft = seedDraft(store, ORG, company, {});
    as(store, REVIEWER);
    const error = await errorOf(await api.queue({ kind: "MESSAGE", draft_id: draft.id, contact_id: contact.id }), 400, "VALIDATION_FAILED");
    expect(error.fields).toEqual({ contact_id: LINKEDIN_CONTACT_COMPANY_MESSAGE });
  });

  it("is refused for a blocked company and while switched off, paused or killed (the three sentences, in that order)", async () => {
    const contact = seedContact(store, ORG, company, { state: "CONNECTED" });
    const draft = seedDraft(store, ORG, company, {});
    as(store, REVIEWER);
    await conflictWith(await api.queue({ kind: "MESSAGE", draft_id: draft.id, contact_id: contact.id }), LINKEDIN_DISABLED_MESSAGE);
    await enableCompanion(store);
    await api.control("PAUSE");
    as(store, REVIEWER);
    await conflictWith(await api.queue({ kind: "MESSAGE", draft_id: draft.id, contact_id: contact.id }), LINKEDIN_PAUSED_MESSAGE);
    as(store, ADMIN);
    await api.control("RESUME");
    await api.control("KILL");
    as(store, REVIEWER);
    await conflictWith(await api.queue({ kind: "MESSAGE", draft_id: draft.id, contact_id: contact.id }), LINKEDIN_KILLED_MESSAGE);
    as(store, ADMIN);
    await api.control("CLEAR_KILL");
    store.companies.find((c) => c.id === company)!.status = "SUPPRESSED";
    as(store, REVIEWER);
    await conflictWith(await api.queue({ kind: "MESSAGE", draft_id: draft.id, contact_id: contact.id }), LINKEDIN_COMPANY_BLOCKED_MESSAGE);
    expect(store.linkedinTasks).toEqual([]);
  });

  it("a follow-up whose first message got a reply is refused with the follow-up sentence", async () => {
    await enableCompanion(store);
    const contact = seedContact(store, ORG, company, { state: "CONNECTED" });
    const first = seedDraft(store, ORG, company, { state: "EXPORTED", version: 1, sequence: 1 });
    const followUp = seedDraft(store, ORG, company, { version: 1, sequence: 2, parent: first.id });
    store.outreachMessages.push({ org_id: ORG, id: store.id("0a0a0a0a"), draft_id: first.id, company_id: company, channel: "linkedin", sent_on: "2026-12-08", sent_by: REVIEWER, outcome: "REPLIED", outcome_at: START_ISO(), outcome_by: REVIEWER, follow_up_on: null, campaign_id: null, created_at: START_ISO() });
    as(store, REVIEWER);
    await conflictWith(await api.queue({ kind: "MESSAGE", draft_id: followUp.id, contact_id: contact.id }), FOLLOW_UP_NOT_NEEDED_MESSAGE);
  });

  it("another organization's draft is the same 404 as an unknown one, audited as a cross-organization attempt", async () => {
    const { contact } = await readyToQueue();
    const foreign = await seedCompany(store, ORG_B, "Foreign Co");
    const theirs = seedDraft(store, ORG_B, foreign, {});
    const a = await api.queue({ kind: "MESSAGE", draft_id: theirs.id, contact_id: contact.id });
    const b = await api.queue({ kind: "MESSAGE", draft_id: UNKNOWN_ID, contact_id: contact.id });
    expect([a.status, b.status]).toEqual([404, 404]);
    expect(await a.json()).toEqual(await b.json());
    expect(crossOrg().map((r) => [r.targetType, r.targetId])).toEqual([["draft", theirs.id]]);
  });

  it("a draft that is queued is not changed: it stays APPROVED and nothing is exported", async () => {
    const { contact, draft } = await readyToQueue();
    await api.queue({ kind: "MESSAGE", draft_id: draft.id, contact_id: contact.id });
    expect(store.drafts.find((d) => d.id === draft.id)).toMatchObject({ state: "APPROVED", exported_at: null });
    expect(auditsOf(store, "DRAFT_EXPORTED")).toEqual([]);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
describe("the task list and cancelling", () => {
  async function seedQueue() {
    await enableCompanion(store);
    as(store, REVIEWER);
    const c1 = seedContact(store, ORG, company, { state: "NOT_CONNECTED", slug: "list-1", name: "List One" });
    const c2 = seedContact(store, ORG, company, { state: "CONNECTED", slug: "list-2", name: "List Two" });
    const d = seedDraft(store, ORG, company, {});
    const connect = await jsonOf<TaskView>(await api.queue({ kind: "CONNECT", contact_id: c1.id }), 201);
    w.advance(MINUTE);
    const message = await jsonOf<TaskView>(await api.queue({ kind: "MESSAGE", draft_id: d.id, contact_id: c2.id }), 201);
    w.advance(MINUTE);
    const finished = seedTask(store, ORG, { kind: "CHECK_CONNECTION", state: "COMPLETED", company_id: company, contact_id: c2.id, queued_by: null, queued_at: new Date(w.now().getTime() - HOUR).toISOString() });
    const claimed = seedTask(store, ORG, { kind: "CHECK_CONNECTION", state: "CLAIMED", company_id: company, contact_id: c1.id, queued_by: null, device_id: store.id("0d0d0d0d"), claimed_at: START_ISO(), lease_expires_at: START_ISO(300), attempts: 1 });
    return { c1, c2, connect, message, finished, claimed };
  }

  it("lists the active tasks oldest first by default (queued, waiting and claimed), with the names, and finished tasks newest first", async () => {
    const { connect, message, finished, claimed } = await seedQueue();
    const active = TaskList.parse(await jsonOf(await api.tasks(), 200));
    expect(active.items.map((t) => t.id)).toEqual([connect.id, message.id, claimed.id].sort((a, b) => (taskRow(a).queued_at < taskRow(b).queued_at ? -1 : taskRow(a).queued_at > taskRow(b).queued_at ? 1 : a < b ? -1 : 1)));
    expect(active.total).toBe(3);
    expect(active.items.find((t) => t.id === connect.id)).toMatchObject({ contact_name: "List One", company_name: "Acme Clinics" });
    const done = TaskList.parse(await jsonOf(await api.tasks("finished"), 200));
    expect(done.items.map((t) => t.id)).toEqual([finished.id]);
    const all = TaskList.parse(await jsonOf(await api.tasks("all"), 200));
    expect(all.total).toBe(4);
    expect(all.items.map((t) => t.queued_at)).toEqual([...all.items.map((t) => t.queued_at)].sort().reverse());
  });

  it("an unknown filter is 400, and another organization's tasks are never listed", async () => {
    await seedQueue();
    await errorOf(await api.tasks("everything"), 400, "VALIDATION_FAILED");
    const foreign = await seedCompany(store, ORG_B, "Foreign Co");
    const theirs = seedContact(store, ORG_B, foreign, { name: "Foreign Person" });
    seedTask(store, ORG_B, { kind: "CONNECT", state: "QUEUED", company_id: foreign, contact_id: theirs.id });
    const list = await jsonOf<TaskList>(await api.tasks("all"), 200);
    expect(list.total).toBe(4);
    expect(JSON.stringify(list)).not.toContain("Foreign");
  });

  it("cancels a queued or a waiting task with the person's code; a cancelled connect task puts its contact back to NOT_CONNECTED; each is audited with ids only", async () => {
    const { c1, connect, message } = await seedQueue();
    const cancelled = TaskView.parse(await jsonOf(await api.cancel(connect.id), 200));
    expect(cancelled).toMatchObject({ state: "CANCELLED", result_code: "CANCELLED_BY_PERSON", finished_at: w.now().toISOString() });
    expect(contactRow(c1.id).connection_state).toBe("NOT_CONNECTED");
    const second = TaskView.parse(await jsonOf(await api.cancel(message.id), 200));
    expect(second.state).toBe("CANCELLED");
    expect(auditsOf(store, "LINKEDIN_TASK_CANCELLED").map((r) => [r.actor, (r.details as { code: string }).code])).toEqual([[REVIEWER, "CANCELLED_BY_PERSON"], [REVIEWER, "CANCELLED_BY_PERSON"]]);
  });

  it("a task a device holds, or one that is finished, cannot be cancelled: 409 with the sentence, and nothing changes", async () => {
    const { finished, claimed } = await seedQueue();
    await conflictWith(await api.cancel(claimed.id), LINKEDIN_TASK_FINAL_MESSAGE);
    await conflictWith(await api.cancel(finished.id), LINKEDIN_TASK_FINAL_MESSAGE);
    expect(taskRow(claimed.id).state).toBe("CLAIMED");
    expect(taskRow(finished.id).state).toBe("COMPLETED");
  });

  it("another organization's task, an unknown id and a bad id: the same 404, audited once for the foreign one", async () => {
    const foreign = await seedCompany(store, ORG_B, "Foreign Co");
    const theirs = seedContact(store, ORG_B, foreign, {});
    const task = seedTask(store, ORG_B, { kind: "CONNECT", state: "QUEUED", company_id: foreign, contact_id: theirs.id });
    as(store, REVIEWER);
    const results = [await api.cancel(task.id), await api.cancel(UNKNOWN_ID), await api.cancel("nope")];
    for (const r of results) {
      expect(r.status).toBe(404);
      expect(await r.json()).toEqual(NOT_FOUND);
    }
    expect(taskRow(task.id).state).toBe("QUEUED");
    expect(crossOrg().map((r) => [r.targetType, r.targetId])).toEqual([["linkedin_task", task.id]]);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
describe("usage", () => {
  const claimedAt = (minutesAgo: number) => new Date(w.now().getTime() - minutesAgo * MINUTE).toISOString();

  it("is numbers only, readable by every role, with the defaults before any settings are saved", async () => {
    for (const id of [ADMIN, REVIEWER, RESEARCHER]) {
      as(store, id);
      const usage = LinkedinUsage.parse(await jsonOf(await api.usage(), 200));
      expect(usage).toEqual({
        day: { connect: 0, message: 0, check: 0, search: 0, reply_check: 0 },
        hour: { connect: 0, message: 0, search: 0 },
        week: { connect: 0 },
        limits: LINKEDIN_SETTINGS_DEFAULTS.limits,
        next_allowed_at: null,
        tasks: { queued: 0, waiting: 0, claimed: 0, needs_person: 0 },
        contacts: { total: 0, connected: 0, pending: 0 },
      });
    }
  });

  it("counts what the companion claimed today, this hour and this week, and what is queued, waiting, held, needs a person, connected and pending", async () => {
    const c = seedContact(store, ORG, company, { state: "CONNECTED", slug: "u-1" });
    const p = seedContact(store, ORG, company, { state: "REQUEST_PENDING", slug: "u-2" });
    const n = seedContact(store, ORG, company, { state: "NOT_CONNECTED", slug: "u-3" });
    const base = { company_id: company, queued_by: null } as const;
    seedTask(store, ORG, { ...base, kind: "MESSAGE", state: "COMPLETED", contact_id: c.id, claimed_at: claimedAt(30) });
    seedTask(store, ORG, { ...base, kind: "CONNECT", state: "COMPLETED", contact_id: p.id, claimed_at: claimedAt(90) });
    seedTask(store, ORG, { ...base, kind: "CONNECT", state: "COMPLETED", contact_id: n.id, claimed_at: new Date(w.now().getTime() - 3 * DAY).toISOString() });
    seedTask(store, ORG, { ...base, kind: "CHECK_CONNECTION", state: "COMPLETED", contact_id: p.id, claimed_at: claimedAt(15) });
    seedTask(store, ORG, { ...base, kind: "MESSAGE", state: "QUEUED", contact_id: c.id });
    seedTask(store, ORG, { ...base, kind: "MESSAGE", state: "WAITING_FOR_CONNECTION", contact_id: p.id });
    seedTask(store, ORG, { ...base, kind: "CONNECT", state: "NEEDS_PERSON", contact_id: n.id, claimed_at: new Date(w.now().getTime() - 2 * DAY).toISOString() });
    const usage = LinkedinUsage.parse(await jsonOf(await api.usage(), 200));
    expect(usage.day).toEqual({ connect: 1, message: 1, check: 1, search: 0, reply_check: 0 });
    expect(usage.hour).toEqual({ connect: 0, message: 1, search: 0 });
    expect(usage.week).toEqual({ connect: 3 });
    expect(usage.tasks).toEqual({ queued: 1, waiting: 1, claimed: 0, needs_person: 1 });
    expect(usage.contacts).toEqual({ total: 3, connected: 1, pending: 1 });
  });

  it("the time of the next task: outside the window it is when the window opens, on a Friday evening it is Monday, inside the window with no limit reached it is null", async () => {
    await enableCompanion(store);
    expect((await jsonOf<LinkedinUsage>(await api.usage(), 200)).next_allowed_at).toBeNull();
    w.setNow("2026-12-15T19:00:00.000Z");
    expect((await jsonOf<LinkedinUsage>(await api.usage(), 200)).next_allowed_at).toBe("2026-12-16T08:00:00.000Z");
    w.setNow("2026-12-18T19:00:00.000Z");
    expect((await jsonOf<LinkedinUsage>(await api.usage(), 200)).next_allowed_at).toBe("2026-12-21T08:00:00.000Z");
  });

  it("uses the organization's time zone for the day: 23:30 the evening before is not today in Los Angeles but is in London", async () => {
    const c = seedContact(store, ORG, company, { state: "CONNECTED" });
    seedTask(store, ORG, { kind: "MESSAGE", state: "COMPLETED", company_id: company, contact_id: c.id, queued_by: null, claimed_at: "2026-12-15T07:30:00.000Z" });
    w.setNow("2026-12-15T09:00:00.000Z");
    await enableCompanion(store, { timezone: "America/Los_Angeles", window_start: "00:00", window_end: "23:59" });
    expect((await jsonOf<LinkedinUsage>(await api.usage(), 200)).day.message).toBe(0); // 01:00 on the 15th there: the message was sent on the 14th
    await enableCompanion(store, { timezone: "Europe/London", window_start: "00:00", window_end: "23:59" });
    expect((await jsonOf<LinkedinUsage>(await api.usage(), 200)).day.message).toBe(1);
  });

  it("shows only the organization's own numbers", async () => {
    const foreign = await seedCompany(store, ORG_B, "Foreign Co");
    const theirs = seedContact(store, ORG_B, foreign, { state: "CONNECTED" });
    seedTask(store, ORG_B, { kind: "MESSAGE", state: "QUEUED", company_id: foreign, contact_id: theirs.id });
    seedTask(store, ORG_B, { kind: "MESSAGE", state: "COMPLETED", company_id: foreign, contact_id: theirs.id, claimed_at: claimedAt(5) });
    const usage = await jsonOf<LinkedinUsage>(await api.usage(), 200);
    expect(usage.tasks.queued).toBe(0);
    expect(usage.day.message).toBe(0);
    expect(usage.contacts.total).toBe(0);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
describe("personal data stays out of audit rows, logs and errors", () => {
  it("a full walk through every dashboard action leaves no name, link, message text, pairing code or token in any audit row", async () => {
    await enableCompanion(store);
    const code = (await jsonOf<PairingCreated>(await api.pairing(), 201)).code;
    as(store, REVIEWER);
    const contact = ContactView.parse(await jsonOf(await api.addContact(company, { name: CONTACT_NAME, profile_url: CONTACT_URL }), 201));
    await api.patchContact(contact.id, { name: "Another Name Entirely" });
    await api.patchContact(contact.id, { profile_url: "linkedin.com/in/moved-away-4455" });
    const connect = await jsonOf<TaskView>(await api.queue({ kind: "CONNECT", contact_id: contact.id }), 201);
    await api.cancel(connect.id);
    await api.setConnection(contact.id, "CONNECTED");
    const draft = seedDraft(store, ORG, company, {});
    const message = await jsonOf<TaskView>(await api.queue({ kind: "MESSAGE", draft_id: draft.id, contact_id: contact.id, follow_up_days: 3 }), 201);
    await api.cancel(message.id);
    await api.setConnection(contact.id, "NOT_CONNECTED");
    await api.removeContact(contact.id);
    as(store, ADMIN);
    await api.control("PAUSE");
    await api.control("RESUME");
    await api.control("KILL");
    await api.control("CLEAR_KILL");
    const foreign = await seedCompany(store, ORG_B, "Foreign Co");
    await api.contacts(foreign);
    expect(store.audits.length).toBeGreaterThan(15);
    const text = auditText(store);
    for (const secret of [...FREE_OF_PERSONAL_DATA, "Another Name Entirely", "moved-away-4455", code]) expect(text, secret).not.toContain(secret);
    for (const a of store.audits) {
      const keys = Object.keys((a.details ?? {}) as object);
      for (const key of keys) expect(key, `${a.action}.${key}`).not.toMatch(/^(name|profile_url|url|text|message|body|content|subject|token|label)$/);
    }
  });

  it("every audit action written by this half is one the contract names", async () => {
    await enableCompanion(store);
    await api.pairing();
    await api.control("PAUSE");
    const contact = seedContact(store, ORG, company, { state: "NOT_CONNECTED" });
    as(store, REVIEWER);
    await api.queue({ kind: "CONNECT", contact_id: contact.id });
    const { LINKEDIN_AUDIT_ACTIONS } = await import("@/lib/contracts");
    const known = new Set<string>([...LINKEDIN_AUDIT_ACTIONS, "ROLE_DENIED", "CROSS_ORG_ACCESS_DENIED"]);
    for (const a of store.audits) expect(known.has(a.action), a.action).toBe(true);
  });

  it("an error body is only the contract's code, a fixed sentence and field messages: it never echoes a typed name or link", async () => {
    as(store, REVIEWER);
    const res = await api.addContact(company, { name: CONTACT_NAME, profile_url: "https://example.com/in/someone-with-a-long-secret-slug" });
    expect(JSON.stringify(await res.json())).not.toContain("someone-with-a-long-secret-slug");
    const dup = seedContact(store, ORG, company, { slug: CONTACT_SLUG });
    const again = await api.addContact(company, { name: CONTACT_NAME, profile_url: CONTACT_URL });
    expect(again.status).toBe(409);
    const body = JSON.stringify(await again.json());
    expect(body).not.toContain(CONTACT_NAME);
    expect(body).not.toContain(CONTACT_SLUG);
    void dup;
  });
});

// ---------------------------------------------------------------------------------------------------------------------
describe("idp helper and route shapes", () => {
  it("every dashboard route that takes an id reads it from the path, not from the body or the query", async () => {
    const contact = seedContact(store, ORG, company, { name: "Path Person" });
    as(store, REVIEWER);
    const res = await api.patchContact(contact.id, { name: "Path Renamed", id: UNKNOWN_ID });
    expect(res.status).toBe(400); // `id` is not a field: the body is strict
    expect(contactRow(contact.id).name).toBe("Path Person");
    expect(idp("x").params).toBeInstanceOf(Promise);
  });
});
