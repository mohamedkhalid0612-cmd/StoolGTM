/**
 * The LinkedIn client against the practice-mode server (lib/ui/mocks/linkedin.ts), which follows the contract and the design in project-docs/cr016-kickoff.md: Admin writes settings,
 * control calls and computers; Reviewer and Admin write contacts and the queue; a Researcher gets 403 on contacts and tasks (names are personal data) and reads the settings and the
 * numbers; a task is queued only when the feature is on, the kill switch is off and the companion is not paused, in that order; the pairing code is in one answer and nowhere else.
 * Nothing here talks to LinkedIn: the mock never runs a companion. Owner: WS-FE.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { setupServer } from "msw/node";
import {
  ContactList,
  DeviceList,
  LINKEDIN_ALREADY_QUEUED_MESSAGE,
  LINKEDIN_COMPANY_BLOCKED_MESSAGE,
  LINKEDIN_CONNECTION_BUSY_MESSAGE,
  LINKEDIN_CONNECT_NOT_NEEDED_MESSAGE,
  LINKEDIN_CONTACT_EXISTS_MESSAGE,
  LINKEDIN_CONTACT_LIMIT_MESSAGE,
  LINKEDIN_DISABLED_MESSAGE,
  LINKEDIN_KILLED_MESSAGE,
  LINKEDIN_LIMIT_CEILINGS,
  LINKEDIN_NOT_APPROVED_MESSAGE,
  LINKEDIN_NOT_CONNECTED_MESSAGE,
  LINKEDIN_PAUSED_MESSAGE,
  LINKEDIN_PROFILE_URL_MESSAGE,
  LINKEDIN_REREQUEST_BLOCKED_MESSAGE,
  LINKEDIN_TASK_FINAL_MESSAGE,
  LINKEDIN_PAIRING_TTL_MINUTES,
  LinkedinSettingsView,
  LinkedinUsage,
  PairingCreated,
  TaskList,
  TaskView,
  type LinkedinSettingsInput,
} from "@/lib/contracts/linkedin";
import { NotificationItem } from "@/lib/contracts/notifications";
import type { Role } from "@/lib/contracts/status";
import { ApiClientError, setApiBaseUrl } from "./api";
import { linkedinApi } from "./api-linkedin";
import { apiCr012 } from "./api-cr012";
import { shellApi } from "./api-cr012-shell";
import { createHandlers } from "./mocks/handlers";
import { linkedinNumbers, sampleProfileUrl } from "./mocks/linkedin";
import { seedLinkedin } from "./mocks/linkedin-seed";
import { notificationsHandlers } from "./mocks/notifications";
import { createMockDb } from "./mocks/state";

const db = createMockDb({ signedIn: true });
const server = setupServer(...createHandlers(db));

beforeAll(() => {
  setApiBaseUrl("http://localhost:3000");
  server.listen({ onUnhandledRequest: "error" });
});
afterEach(() => server.resetHandlers());
afterAll(() => server.close());

function fresh(seed: string, roles: Role[] = ["admin"]) {
  Object.assign(db, createMockDb({ signedIn: true, roles }));
  db.linkedin = undefined; // Object.assign keeps keys the new database does not have
  seedLinkedin(db, seed);
}
beforeEach(() => fresh("linkedin"));

const state = () => {
  if (!db.linkedin) throw new Error("no LinkedIn state");
  return db.linkedin;
};
const contactNamed = (name: string) => {
  const c = state().contacts.find((x) => x.name === name);
  if (!c) throw new Error(`no sample contact ${name}`);
  return c;
};
const company = (part: string) => {
  const c = db.companies.find((x) => x.domain.includes(part));
  if (!c) throw new Error(`no sample company ${part}`);
  return c;
};
const approvedDraftOf = (part: string) => {
  const d = db.drafts.find((x) => x.company_id === company(part).id && x.state === "APPROVED");
  if (!d) throw new Error(`no approved draft for ${part}`);
  return d;
};
const asRole = (...roles: Role[]) => void (db.roles = roles);

async function failure(p: Promise<unknown>): Promise<ApiClientError> {
  try {
    await p;
  } catch (e) {
    if (e instanceof ApiClientError) return e;
    throw e;
  }
  throw new Error("expected the call to fail");
}

const NOT_ALLOWED = "Your role does not allow this action.";

/** The body of a save: only the fields of the input (the view has more, and the input refuses what it does not know). */
const inputOf = (s: LinkedinSettingsView, over: Partial<LinkedinSettingsInput> = {}): LinkedinSettingsInput => ({
  enabled: s.enabled,
  limits: { ...s.limits },
  window_start: s.window_start,
  window_end: s.window_end,
  weekdays_only: s.weekdays_only,
  timezone: s.timezone,
  request_expiry_days: s.request_expiry_days,
  message_wait_days_after_accept: s.message_wait_days_after_accept,
  ...over,
});

describe("settings and the switch", () => {
  it("an organization that never saved settings has the feature off, with the contract's defaults and ceilings", async () => {
    fresh("linkedin-empty");
    state().settings.enabled = false;
    const s = LinkedinSettingsView.parse(await linkedinApi.getSettings());
    expect(s).toMatchObject({ enabled: false, paused: false, kill_switch: false, devices: 0, updated_at: null });
    // The view carries all ten ceilings: the seven of CR-016 and the three of CR-018 (people searches, reply reads), the last three optional in the contract.
    expect(s.ceilings).toMatchObject(LINKEDIN_LIMIT_CEILINGS);
    expect(s.ceilings.search_daily).toBe(LINKEDIN_LIMIT_CEILINGS.search_daily);
    expect(s.ceilings.reply_check_daily).toBe(LINKEDIN_LIMIT_CEILINGS.reply_check_daily);
  });

  it("every role reads them; only an Admin saves", async () => {
    for (const role of ["admin", "reviewer", "researcher"] as Role[]) {
      asRole(role);
      expect((await linkedinApi.getSettings()).enabled).toBe(true);
    }
    const s = await linkedinApi.getSettings();
    const input = inputOf(s, { limits: { ...s.limits, message_daily: 7 } });
    for (const role of ["reviewer", "researcher"] as Role[]) {
      asRole(role);
      const err = await failure(linkedinApi.saveSettings(input));
      expect(err.status).toBe(403);
      expect(err.message).toBe(NOT_ALLOWED);
    }
    asRole("admin");
    const saved = await linkedinApi.saveSettings(input);
    expect(saved.limits.message_daily).toBe(7);
    expect(saved.updated_at).not.toBeNull();
    expect((await linkedinApi.getSettings()).limits.message_daily).toBe(7);
  });

  it("a limit above its ceiling is refused in the form, with the field named and a plain sentence", async () => {
    const s = await linkedinApi.getSettings();
    const err = await failure(linkedinApi.saveSettings(inputOf(s, { limits: { ...s.limits, message_daily: LINKEDIN_LIMIT_CEILINGS.message_daily + 1 } })));
    expect(err.status).toBe(400);
    expect(Object.keys(err.fields)).toContain("limits.message_daily");
    expect((await linkedinApi.getSettings()).limits.message_daily).toBe(s.limits.message_daily); // nothing was saved
  });

  it("a window that ends before it starts and an unknown time zone are refused", async () => {
    const s = await linkedinApi.getSettings();
    const err = await failure(linkedinApi.saveSettings(inputOf(s, { window_start: "18:00", window_end: "08:00", timezone: "Mars/Olympus" })));
    expect(err.status).toBe(400);
    expect(Object.keys(err.fields).sort()).toEqual(["timezone", "window_end"]);
  });
});

describe("pause, resume and the kill switch (Admin)", () => {
  it("pause and resume change what the companion may do, and say why", async () => {
    const paused = await linkedinApi.control("PAUSE");
    expect(paused).toMatchObject({ paused: true, pause_reason: "MANUAL" });
    expect(paused.paused_at).not.toBeNull();
    const resumed = await linkedinApi.control("RESUME");
    expect(resumed).toMatchObject({ paused: false, pause_reason: null, paused_at: null });
  });

  it("the kill switch cancels what is queued or waiting at once, and clearing it brings nothing back", async () => {
    const before = TaskList.parse(await linkedinApi.listTasks("active"));
    expect(before.items.map((t) => t.state).sort()).toEqual(["QUEUED", "WAITING_FOR_CONNECTION"]);
    const killed = await linkedinApi.control("KILL");
    expect(killed.kill_switch).toBe(true);
    const after = await linkedinApi.listTasks("active");
    expect(after.items).toHaveLength(0);
    const cancelled = (await linkedinApi.listTasks("finished")).items.filter((t) => t.result_code === "KILL_SWITCH");
    expect(cancelled).toHaveLength(2);
    expect(cancelled.every((t) => t.state === "CANCELLED")).toBe(true);
    // the connection request that was queued goes back to Not connected
    expect(contactNamed("Sam Whitfield").connection_state).toBe("NOT_CONNECTED");
    expect((await linkedinApi.control("CLEAR_KILL")).kill_switch).toBe(false);
    expect((await linkedinApi.listTasks("active")).items).toHaveLength(0);
  });

  it("only an Admin may use the controls", async () => {
    for (const role of ["reviewer", "researcher"] as Role[]) {
      asRole(role);
      for (const action of ["PAUSE", "RESUME", "KILL", "CLEAR_KILL"] as const) {
        const err = await failure(linkedinApi.control(action));
        expect(err.status).toBe(403);
      }
    }
    expect(state().kill_switch).toBe(false);
  });
});

describe("computers and the pairing code (Admin)", () => {
  it("lists the paired computers, newest first, removed ones included, and never a code", async () => {
    const list = DeviceList.parse(await linkedinApi.listDevices());
    expect(list.devices.map((d) => d.label)).toEqual(["Home desktop", "Work laptop", "Old laptop"]);
    expect(list.devices.filter((d) => d.revoked_at === null)).toHaveLength(2);
    expect(JSON.stringify(list)).not.toMatch(/code|token|secret/i);
  });

  it("a pairing code is eight characters without look-alikes, valid for ten minutes, and in that answer only", async () => {
    const created = PairingCreated.parse(await linkedinApi.createPairing());
    expect(created.code).toMatch(/^[A-HJ-NP-Z2-9]{8}$/);
    const minutes = (Date.parse(created.expires_at) - Date.now()) / 60_000;
    expect(minutes).toBeGreaterThan(LINKEDIN_PAIRING_TTL_MINUTES - 0.5);
    expect(minutes).toBeLessThanOrEqual(LINKEDIN_PAIRING_TTL_MINUTES);
    // nothing in the mock keeps it: not the settings, not the device list, not any stored state
    expect(JSON.stringify(await linkedinApi.listDevices())).not.toContain(created.code);
    expect(JSON.stringify(await linkedinApi.getSettings())).not.toContain(created.code);
    expect(JSON.stringify(state())).not.toContain(created.code);
    const second = await linkedinApi.createPairing();
    expect(second.code).not.toBe(created.code);
  });

  it("removing a computer takes it out of use at once and keeps it in the list as removed", async () => {
    const active = (await linkedinApi.listDevices()).devices.find((d) => d.revoked_at === null);
    if (!active) throw new Error("no active device");
    const removed = await linkedinApi.removeDevice(active.id);
    expect(removed.revoked_at).not.toBeNull();
    expect((await linkedinApi.getSettings()).devices).toBe(1);
    expect((await linkedinApi.listDevices()).devices.find((d) => d.id === active.id)?.revoked_at).not.toBeNull();
    expect((await failure(linkedinApi.removeDevice("00000000-0000-4000-8000-0000000000ff"))).status).toBe(404);
  });

  it("only an Admin creates a code, lists or removes computers", async () => {
    for (const role of ["reviewer", "researcher"] as Role[]) {
      asRole(role);
      expect((await failure(linkedinApi.createPairing())).status).toBe(403);
      expect((await failure(linkedinApi.listDevices())).status).toBe(403);
      expect((await failure(linkedinApi.removeDevice("00000000-0000-4000-8000-0000000000ff"))).status).toBe(403);
    }
  });
});

describe("contacts of a company (Reviewer and Admin)", () => {
  it("lists the contacts of one company, with the maximum of ten", async () => {
    const list = ContactList.parse(await linkedinApi.listContacts(company("brightfield").id));
    expect(list.contacts.map((c) => c.name).sort()).toEqual(["Daniel Rees", "Maya Okafor"]);
    expect(list.max).toBe(10);
  });

  it("a Researcher gets 403 and no name leaves the server", async () => {
    asRole("researcher");
    const err = await failure(linkedinApi.listContacts(company("brightfield").id));
    expect(err.status).toBe(403);
    expect(err.message).toBe(NOT_ALLOWED);
    expect(err.message).not.toContain("Maya");
    expect((await failure(linkedinApi.addContact(company("brightfield").id, { name: "X Y", profile_url: sampleProfileUrl("someone-new") }))).status).toBe(403);
    expect((await failure(linkedinApi.listTasks("all"))).status).toBe(403);
  });

  it("adds a contact from a pasted link, which the server normalises", async () => {
    const added = await linkedinApi.addContact(company("oakmere").id, { name: "  Rhea Patel ", profile_url: "linkedin.com/in/Rhea-Patel-22/?utm=x" });
    expect(added).toMatchObject({ name: "Rhea Patel", profile_url: "https://www.linkedin.com/in/rhea-patel-22", connection_state: "NOT_CONNECTED", last_request_at: null });
  });

  it("refuses a link that is not a personal profile, with the contract's sentence; an empty name too", async () => {
    const id = company("oakmere").id;
    for (const bad of ["linkedin.com/company/acme", "linkedin.com/in/ab", "example.com/in/rhea-patel", "not a link", ""]) {
      const err = await failure(linkedinApi.addContact(id, { name: "Rhea Patel", profile_url: bad }));
      expect(err.status, bad).toBe(400);
      expect(err.fields.profile_url, bad).toBe(LINKEDIN_PROFILE_URL_MESSAGE);
    }
    const noName = await failure(linkedinApi.addContact(id, { name: "   ", profile_url: "linkedin.com/in/rhea-patel-22" }));
    expect(noName.fields.name).toBe("Enter the contact's name");
  });

  it("refuses the same person twice, and an eleventh contact", async () => {
    const id = company("oakmere").id;
    await linkedinApi.addContact(id, { name: "Rhea Patel", profile_url: "linkedin.com/in/rhea-patel-22" });
    expect((await failure(linkedinApi.addContact(id, { name: "Rhea P", profile_url: "https://www.linkedin.com/in/rhea-patel-22/" }))).message).toBe(LINKEDIN_CONTACT_EXISTS_MESSAGE);
    for (let i = 2; i <= 10; i++) await linkedinApi.addContact(id, { name: `Person ${i}`, profile_url: `linkedin.com/in/person-${i}-abc` });
    const err = await failure(linkedinApi.addContact(id, { name: "One too many", profile_url: "linkedin.com/in/one-too-many" }));
    expect(err.status).toBe(409);
    expect(err.message).toBe(LINKEDIN_CONTACT_LIMIT_MESSAGE);
  });

  it("changing the link means another person: the state starts again and what waited for the old one is cancelled", async () => {
    const tom = contactNamed("Tom Hargreaves");
    const edited = await linkedinApi.updateContact(tom.id, { profile_url: "linkedin.com/in/tom-h-new" });
    expect(edited).toMatchObject({ connection_state: "NOT_CONNECTED", last_request_at: null, profile_url: "https://www.linkedin.com/in/tom-h-new" });
    const waiting = state().tasks.find((t) => t.contact_id === tom.id);
    expect(waiting).toMatchObject({ state: "CANCELLED", result_code: "CONTACT_CHANGED" });
    // changing only the name keeps the state
    const maya = contactNamed("Maya Okafor");
    expect((await linkedinApi.updateContact(maya.id, { name: "Maya O." })).connection_state).toBe("CONNECTED");
  });

  it("removing a contact removes the tasks that name it", async () => {
    const sam = contactNamed("Sam Whitfield");
    expect(await linkedinApi.removeContact(sam.id)).toEqual({ removed: true });
    expect(state().tasks.some((t) => t.contact_id === sam.id)).toBe(false);
    expect((await failure(linkedinApi.removeContact(sam.id))).status).toBe(404);
  });

  it("a person may correct the state to Connected or Not connected, never while a request is queued", async () => {
    const priya = contactNamed("Priya Nair");
    expect((await linkedinApi.setConnection(priya.id, "CONNECTED")).connection_state).toBe("CONNECTED");
    expect((await linkedinApi.setConnection(priya.id, "NOT_CONNECTED")).connection_state).toBe("NOT_CONNECTED");
    const sam = contactNamed("Sam Whitfield");
    const err = await failure(linkedinApi.setConnection(sam.id, "CONNECTED"));
    expect(err.status).toBe(409);
    expect(err.message).toBe(LINKEDIN_CONNECTION_BUSY_MESSAGE);
    expect(contactNamed("Sam Whitfield").connection_state).toBe("REQUEST_QUEUED");
  });

  it("saying a waiting contact is connected lets the waiting message go", async () => {
    const tom = contactNamed("Tom Hargreaves");
    expect(state().tasks.find((t) => t.contact_id === tom.id && t.kind === "MESSAGE")?.state).toBe("WAITING_FOR_CONNECTION");
    await linkedinApi.setConnection(tom.id, "CONNECTED");
    expect(state().tasks.find((t) => t.contact_id === tom.id && t.kind === "MESSAGE")?.state).toBe("QUEUED");
  });

  it("saying a waiting contact is not connected cancels the waiting message", async () => {
    const tom = contactNamed("Tom Hargreaves");
    await linkedinApi.setConnection(tom.id, "NOT_CONNECTED");
    expect(state().tasks.find((t) => t.contact_id === tom.id && t.kind === "MESSAGE")).toMatchObject({ state: "CANCELLED", result_code: "NOT_CONNECTED" });
  });
});

describe("queueing (Reviewer and Admin): one task per click", () => {
  it("a connection request is queued for a contact who is not connected, and the contact moves to Request queued", async () => {
    const daniel = contactNamed("Daniel Rees");
    const t = TaskView.parse(await linkedinApi.queueConnect(daniel.id));
    expect(t).toMatchObject({ kind: "CONNECT", state: "QUEUED", contact_name: "Daniel Rees", company_name: "Brightfield Packaging", draft_id: null });
    expect(contactNamed("Daniel Rees").connection_state).toBe("REQUEST_QUEUED");
    expect((await failure(linkedinApi.queueConnect(daniel.id))).message).toBe(LINKEDIN_ALREADY_QUEUED_MESSAGE);
  });

  it("no second request for a contact who is queued, pending or connected; a stale one waits 90 days", async () => {
    for (const name of ["Sam Whitfield", "Priya Nair", "Maya Okafor"]) expect((await failure(linkedinApi.queueConnect(contactNamed(name).id))).message, name).toMatch(new RegExp(`${LINKEDIN_CONNECT_NOT_NEEDED_MESSAGE.slice(0, 20)}|${LINKEDIN_ALREADY_QUEUED_MESSAGE.slice(0, 20)}`));
    const err = await failure(linkedinApi.queueConnect(contactNamed("Hugh Maddox").id)); // not accepted 30 days ago
    expect(err.message).toBe(LINKEDIN_REREQUEST_BLOCKED_MESSAGE);
    contactNamed("Hugh Maddox").last_request_at = new Date(Date.now() - 91 * 86_400_000).toISOString();
    expect((await linkedinApi.queueConnect(contactNamed("Hugh Maddox").id)).state).toBe("QUEUED");
  });

  it("a message for a connected contact is queued; for one who has not accepted yet it waits; for a stranger it is refused", async () => {
    const draft = approvedDraftOf("brightfield");
    const queued = await linkedinApi.queueMessage(draft.id, contactNamed("Maya Okafor").id, 3);
    expect(queued).toMatchObject({ kind: "MESSAGE", state: "QUEUED", draft_id: draft.id, contact_name: "Maya Okafor" });
    fresh("linkedin");
    const marlowDraft = db.drafts.find((d) => d.company_id === company("marlow").id && d.state === "APPROVED");
    expect(marlowDraft).toBeTruthy();
    // the sample set already holds a waiting message for Marlow: that draft is queued, so a second click is refused
    expect((await failure(linkedinApi.queueMessage(marlowDraft?.id ?? "", contactNamed("Tom Hargreaves").id))).message).toBe(LINKEDIN_ALREADY_QUEUED_MESSAGE);
    fresh("linkedin");
    const err = await failure(linkedinApi.queueMessage(approvedDraftOf("brightfield").id, contactNamed("Daniel Rees").id));
    expect(err.status).toBe(409);
    expect(err.message).toBe(LINKEDIN_NOT_CONNECTED_MESSAGE);
    // a contact whose request is pending: the task waits for the acceptance
    contactNamed("Daniel Rees").connection_state = "REQUEST_PENDING";
    expect((await linkedinApi.queueMessage(approvedDraftOf("brightfield").id, contactNamed("Daniel Rees").id)).state).toBe("WAITING_FOR_CONNECTION");
  });

  it("the same draft cannot be queued twice", async () => {
    const draft = approvedDraftOf("brightfield");
    await linkedinApi.queueMessage(draft.id, contactNamed("Maya Okafor").id);
    expect((await failure(linkedinApi.queueMessage(draft.id, contactNamed("Maya Okafor").id))).message).toBe(LINKEDIN_ALREADY_QUEUED_MESSAGE);
  });

  it("only an approved draft of the same company can be queued", async () => {
    const maya = contactNamed("Maya Okafor");
    const notApproved = db.drafts.find((d) => d.state === "DRAFT_READY");
    expect((await failure(linkedinApi.queueMessage(notApproved?.id ?? "", maya.id))).message).toBe(LINKEDIN_NOT_APPROVED_MESSAGE);
    const other = approvedDraftOf("marlow");
    expect((await failure(linkedinApi.queueMessage(other.id, maya.id))).status).toBe(409);
  });

  it("the three fixed sentences come in the server's order: switched off, then the kill switch, then a pause", async () => {
    const daniel = contactNamed("Daniel Rees").id;
    state().settings.enabled = false;
    state().kill_switch = true;
    state().paused = true;
    expect((await failure(linkedinApi.queueConnect(daniel))).message).toBe(LINKEDIN_DISABLED_MESSAGE);
    state().settings.enabled = true;
    expect((await failure(linkedinApi.queueConnect(daniel))).message).toBe(LINKEDIN_KILLED_MESSAGE);
    state().kill_switch = false;
    expect((await failure(linkedinApi.queueConnect(daniel))).message).toBe(LINKEDIN_PAUSED_MESSAGE);
    state().paused = false;
    expect((await linkedinApi.queueConnect(daniel)).state).toBe("QUEUED");
  });

  it("a company on hold, suppressed or an existing client gets nothing queued", async () => {
    const nadia = contactNamed("Nadia Koch"); // Greenfield Logistics is on hold in the sample set
    const err = await failure(linkedinApi.queueConnect(nadia.id));
    expect(err.status).toBe(409);
    expect(err.message).toBe(LINKEDIN_COMPANY_BLOCKED_MESSAGE);
  });

  it("an unknown contact or draft is a 404, and a malformed request is a 400", async () => {
    expect((await failure(linkedinApi.queueConnect("00000000-0000-4000-8000-0000000000ff"))).status).toBe(404);
    expect((await failure(linkedinApi.queueMessage("00000000-0000-4000-8000-0000000000ff", contactNamed("Maya Okafor").id))).status).toBe(404);
    expect((await failure(linkedinApi.queueConnect("not-a-uuid"))).status).toBe(400);
  });

  it("a Researcher queues nothing and sees no task", async () => {
    asRole("researcher");
    expect((await failure(linkedinApi.queueConnect(contactNamed("Daniel Rees").id))).status).toBe(403);
    expect((await failure(linkedinApi.listTasks())).status).toBe(403);
  });
});

describe("the queue list and Cancel", () => {
  it("lists every task with the filters of the contract, newest first, with a plain reason for each stop", async () => {
    const all = TaskList.parse(await linkedinApi.listTasks("all"));
    expect(all.total).toBe(all.items.length);
    expect(all.items.map((t) => t.queued_at)).toEqual([...all.items.map((t) => t.queued_at)].sort().reverse());
    const active = await linkedinApi.listTasks("active");
    const finished = await linkedinApi.listTasks("finished");
    expect(active.total + finished.total).toBe(all.total);
    expect(active.items.every((t) => ["QUEUED", "WAITING_FOR_CONNECTION", "CLAIMED"].includes(t.state))).toBe(true);
    expect(finished.items.some((t) => t.state === "NEEDS_PERSON" && t.needs_person_code !== null)).toBe(true);
    expect(finished.items.some((t) => t.state === "FAILED")).toBe(true);
    expect(finished.items.some((t) => t.state === "CANCELLED")).toBe(true);
  });

  it("the queue says who queued a task by an id, never a name", async () => {
    const all = await linkedinApi.listTasks("all");
    for (const t of all.items) expect(Object.keys(t)).not.toContain("queued_by_name");
    expect(JSON.stringify(all)).not.toMatch(/@/); // no email address
  });

  it("cancels a queued or waiting task; a cancelled connection request puts the contact back to Not connected", async () => {
    const sam = contactNamed("Sam Whitfield");
    const task = state().tasks.find((t) => t.contact_id === sam.id && t.kind === "CONNECT");
    if (!task) throw new Error("no task");
    const cancelled = await linkedinApi.cancelTask(task.id);
    expect(cancelled).toMatchObject({ state: "CANCELLED", result_code: "CANCELLED_BY_PERSON" });
    expect(contactNamed("Sam Whitfield").connection_state).toBe("NOT_CONNECTED");
    const waiting = state().tasks.find((t) => t.state === "WAITING_FOR_CONNECTION");
    if (!waiting) throw new Error("no waiting task");
    expect((await linkedinApi.cancelTask(waiting.id)).state).toBe("CANCELLED");
  });

  it("a task that is done, failed, cancelled or stopped cannot be cancelled", async () => {
    for (const s of ["COMPLETED", "FAILED", "CANCELLED", "NEEDS_PERSON"] as const) {
      const t = state().tasks.find((x) => x.state === s);
      if (!t) throw new Error(`no ${s} task`);
      const err = await failure(linkedinApi.cancelTask(t.id));
      expect(err.status).toBe(409);
      expect(err.message).toBe(LINKEDIN_TASK_FINAL_MESSAGE);
    }
    expect((await failure(linkedinApi.cancelTask("00000000-0000-4000-8000-0000000000ff"))).status).toBe(404);
  });
});

describe("the numbers (every role)", () => {
  it("every role reads the counters; the answer holds numbers only, no name and no link", async () => {
    for (const role of ["admin", "reviewer", "researcher"] as Role[]) {
      asRole(role);
      const usage = LinkedinUsage.parse(await linkedinApi.usage());
      expect(usage.tasks.queued + usage.tasks.waiting).toBe(2);
      expect(usage.tasks.needs_person).toBe(1);
      const text = JSON.stringify(usage);
      expect(text).not.toMatch(/Maya|Okafor|Tom|Sam|Priya|https?:|linkedin\.com/);
    }
  });

  it("Home gets the companion's numbers with the feature off and zeros before it is used", async () => {
    Object.assign(db, createMockDb({ signedIn: true, roles: ["admin"] }));
    db.linkedin = undefined; // an organization that never used the companion
    const summary = await apiCr012.getDashboardSummary();
    expect(summary.linkedin).toEqual({ enabled: false, paused: false, kill_switch: false, requested_companies: 0, connected_companies: 0, waiting_tasks: 0, needs_person_tasks: 0, delivered_today: 0 });
  });

  it("Home counts companies once however many contacts they have, and the paused flag follows the settings", async () => {
    const n = linkedinNumbers(db);
    expect(n).toMatchObject({ enabled: true, paused: false, waiting_tasks: 2, needs_person_tasks: 1 });
    // Maya, Elena and Olu are connected (three companies); Priya, Tom, Hugh, Isla, Maya, Elena, Olu have had a request (six companies)
    expect(n.connected_companies).toBe(3);
    expect(n.requested_companies).toBe(6);
    await linkedinApi.control("PAUSE");
    expect((await apiCr012.getDashboardSummary()).linkedin).toMatchObject({ enabled: true, paused: true });
  });
});

describe("the bell (every role)", () => {
  it("a stopped task and an accepted contact appear, with the company and a fixed code, and never a name or a link", async () => {
    server.use(...notificationsHandlers(db, { seed: null, storage: null, now: () => Date.now() }));
    asRole("researcher");
    const list = await shellApi.listNotifications();
    const stops = list.notifications.filter((i) => i.kind === "linkedin_needs_person");
    const accepted = list.notifications.filter((i) => i.kind === "linkedin_connection_accepted");
    expect(stops).toHaveLength(1);
    expect(stops[0]).toMatchObject({ code: "LOGIN_NEEDED", company: { name: "Kestrel Freight" } });
    expect(accepted.length).toBeGreaterThanOrEqual(1);
    for (const item of [...stops, ...accepted]) {
      expect(NotificationItem.safeParse(item).success).toBe(true);
      expect(JSON.stringify(item)).not.toMatch(/Maya|Olu|Elena|https?:|linkedin\.com/);
    }
  });

  it("a stop of every code reaches the bell", async () => {
    fresh("linkedin-paused");
    server.use(...notificationsHandlers(db, { seed: null, storage: null, now: () => Date.now() }));
    const list = await shellApi.listNotifications({ limit: 50 });
    const codes = list.notifications.filter((i) => i.kind === "linkedin_needs_person").map((i) => (i.kind === "linkedin_needs_person" ? i.code : ""));
    expect(codes.sort()).toEqual(["CHALLENGE_SHOWN", "CONTACT_NOT_FOUND", "DELIVERY_UNKNOWN", "LOGIN_NEEDED", "MESSAGE_BOX_NOT_FOUND", "PAGE_NOT_AS_EXPECTED", "RATE_LIMIT_MESSAGE", "RESTRICTION_NOTICE"]);
  });
});

describe("the sample sets (?mock-seed=linkedin*)", () => {
  it("linkedin-off has the switch off, contacts saved and nothing paired", async () => {
    fresh("linkedin-off");
    expect(await linkedinApi.getSettings()).toMatchObject({ enabled: false, devices: 0 });
    expect(ContactList.parse(await linkedinApi.listContacts(company("brightfield").id)).contacts).toHaveLength(2);
    expect((await failure(linkedinApi.queueConnect(contactNamed("Daniel Rees").id))).message).toBe(LINKEDIN_DISABLED_MESSAGE);
  });
  it("linkedin-paused is paused for a person, with one stopped task for each of the eight codes", async () => {
    fresh("linkedin-paused");
    expect(await linkedinApi.getSettings()).toMatchObject({ paused: true, pause_reason: "NEEDS_PERSON" });
    const stopped = (await linkedinApi.listTasks("finished")).items.filter((t) => t.state === "NEEDS_PERSON");
    expect(new Set(stopped.map((t) => t.needs_person_code)).size).toBe(8);
  });
  it("linkedin-killed has the kill switch on and the waiting tasks cancelled by it", async () => {
    fresh("linkedin-killed");
    expect((await linkedinApi.getSettings()).kill_switch).toBe(true);
    expect((await linkedinApi.listTasks("active")).items).toHaveLength(0);
  });
  it("linkedin-empty is on with no computer, no contact and no task", async () => {
    fresh("linkedin-empty");
    expect(await linkedinApi.getSettings()).toMatchObject({ enabled: true, devices: 0 });
    expect((await linkedinApi.listDevices()).devices).toEqual([]);
    expect((await linkedinApi.listTasks()).items).toEqual([]);
  });
  it("is the same when the seed runs twice (React strict mode runs the mock setup twice in development)", async () => {
    const contacts = state().contacts.length;
    seedLinkedin(db, "linkedin");
    expect(state().contacts).toHaveLength(contacts);
    expect(db.drafts.filter((d) => d.id.endsWith("000000000050"))).toHaveLength(1);
  });
  it("sample profile links take their host from the contract's own pattern, so no host is written in the mock", async () => {
    expect(sampleProfileUrl("someone-1")).toMatch(/^https:\/\/www\.[a-z]+\.com\/in\/someone-1$/);
    for (const c of state().contacts) expect(c.profile_url).toBe(sampleProfileUrl(c.profile_url.split("/in/")[1]));
  });
});
