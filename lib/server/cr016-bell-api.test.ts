/**
 * CR-016 phase E2, API half: the bell's two LinkedIn companion kinds, `linkedin_needs_person` and `linkedin_connection_accepted` (contract lib/contracts/notifications.ts; kickoff
 * project-docs/cr016-kickoff.md). Offline: the fake store, the real routes called directly, no database, no network, no LinkedIn. The items are made through the real routes (a fake companion
 * that reports NEEDS_PERSON or an accepted check, a person who corrects a contact) and, where a case needs a row the routes would not make, straight in the fake store.
 *
 * The LinkedIn clock is pinned to the real "now" at the start of each test (the bell's 30-day window starts at the real now), so a date in this file never goes out of the window as the years pass.
 *
 * Covered: the item of each kind with every field the contract says; who sees it (every role, its own organization only); that no contact name or profile link is in any item, answer, audit
 * row or log line; the unread rule (unread until read, mark as read, read all, a later event is unread, unread_only); leaving the bell (a contact that is no longer CONNECTED, a removed contact and
 * its tasks, a task that is not NEEDS_PERSON, outside the window); another organization's key (404, the same body as an unknown key, nothing written, CROSS_ORG_ACCESS_DENIED).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError as ApiErrorBody, NotificationList, NotificationReadResult, type NotificationItem } from "@/lib/contracts";
import { GET as listRoute } from "@/app/api/notifications/route";
import { POST as readRoute } from "@/app/api/notifications/read/route";
import { POST as readAllRoute } from "@/app/api/notifications/read-all/route";
import {
  ADMIN,
  ADMIN_B,
  CONTACT_NAME,
  CONTACT_SLUG,
  CONTACT_URL,
  DAY,
  MINUTE,
  ORG,
  ORG_B,
  RESEARCHER,
  REVIEWER,
  UNKNOWN_ID,
  api,
  as,
  auditText,
  auditsOf,
  enableCompanion,
  newWorld,
  pairDevice,
  resetWorld,
  seedCompany,
  seedContact,
  seedDraft,
  seedTask,
  type Companion,
  type World,
} from "../../tests/support/cr016";
import type { FakeStore } from "./fake-store";

const NEWBIE = "33333333-0000-4000-8000-000000000001";
const GONE = "33333333-0000-4000-8000-000000000002";
const SECRET_NAME = "ORG-B-SECRET-COMPANY";
const NOT_FOUND = { error: { code: "NOT_FOUND", message: "Not found" } };
/** A window that is open at every minute of every day, so the companion can be asked for work whatever time the suite runs. */
const WIDE = { window_start: "00:00", window_end: "23:59", weekdays_only: false } as const;

let w: World;
let store: FakeStore;
let consoleSpies: ReturnType<typeof vi.spyOn>[] = [];

const req = (method: string, body?: unknown, url = "http://x/api/x") => new Request(url, { method, body: body === undefined ? undefined : JSON.stringify(body) });
const list = (query = "") => listRoute(new Request(`http://x/api/notifications${query}`));
const read = (body: unknown) => readRoute(req("POST", body, "http://x/api/notifications/read"));
const readAll = (body: unknown = {}) => readAllRoute(req("POST", body, "http://x/api/notifications/read-all"));
const bell = async (query = "") => {
  const res = await list(query);
  expect(res.status).toBe(200);
  return NotificationList.parse(await res.json());
};
const result = async (res: Response) => {
  expect(res.status).toBe(200);
  return NotificationReadResult.parse(await res.json());
};
type Needs = Extract<NotificationItem, { kind: "linkedin_needs_person" }>;
type Accepted = Extract<NotificationItem, { kind: "linkedin_connection_accepted" }>;
const needsOf = (items: NotificationItem[]): Needs[] => items.filter((i): i is Needs => i.kind === "linkedin_needs_person");
const acceptedOf = (items: NotificationItem[]): Accepted[] => items.filter((i): i is Accepted => i.kind === "linkedin_connection_accepted");
const keys = async (query = "") => (await bell(query)).notifications.map((i) => i.key);
const needsKey = (taskId: string) => `linkedin_needs_person:${taskId}`;
const acceptedKey = (contactId: string) => `linkedin_connection_accepted:${contactId}`;
const written = () => JSON.stringify([store.notificationCursors, store.notificationReads]);
const crossOrg = () => auditsOf(store, "CROSS_ORG_ACCESS_DENIED");
const iso = (t: number) => new Date(t).toISOString();
/** Personal data the tests type in, and the words that would give a profile link away. */
const PERSONAL = [CONTACT_NAME, CONTACT_SLUG, CONTACT_URL, "linkedin.com", "profile_url", "Zephyrwood"];
const expectNoPersonalData = (what: unknown, where: string) => {
  const text = typeof what === "string" ? what : JSON.stringify(what);
  for (const secret of PERSONAL) expect(text, `${where}: ${secret}`).not.toContain(secret);
};

let seq = 0;
/** A company of its own with a contact in this state (name and link typed in: the personal data). */
async function companyWith(state: Parameters<typeof seedContact>[3] extends infer O ? (O extends { state?: infer S } ? S : never) : never, o: { name?: string; changed_at?: string | null; org?: string; last_request_at?: string | null } = {}) {
  seq += 1;
  const org = o.org ?? ORG;
  const companyId = await seedCompany(store, org, o.name ?? `Company ${seq}`);
  const contact = seedContact(store, org, companyId, { state, slug: `${CONTACT_SLUG}-${seq}`, changed_at: o.changed_at === undefined ? iso(w.now().getTime()) : o.changed_at, last_request_at: o.last_request_at ?? null });
  return { companyId, contact };
}

/** The companion paired and switched on; the Admin is signed in. */
async function companion(): Promise<Companion> {
  await enableCompanion(store, WIDE);
  return pairDevice(store);
}

/** A connection request queued by the Reviewer for a contact that is not connected, claimed by the companion, and ended with NEEDS_PERSON. */
async function stopOnChallenge(c: Companion, code: "CHALLENGE_SHOWN" | "LOGIN_NEEDED" = "CHALLENGE_SHOWN") {
  const { companyId, contact } = await companyWith("NOT_CONNECTED", { name: "Marigold Dental" });
  as(store, REVIEWER);
  const queued = await api.queue({ kind: "CONNECT", contact_id: contact.id });
  expect(queued.status).toBe(201);
  const claimed = await c.claimed();
  expect(claimed.task?.kind).toBe("CONNECT");
  const res = await c.result(claimed.task!.task_id, { outcome: "NEEDS_PERSON", code });
  expect(res.status).toBe(200);
  return { companyId, contact, taskId: claimed.task!.task_id };
}

beforeEach(() => {
  seq = 0;
  w = newWorld(new Date().toISOString());
  store = w.store;
  consoleSpies = (["log", "info", "warn", "error", "debug"] as const).map((m) => vi.spyOn(console, m).mockImplementation(() => undefined));
});
afterEach(() => {
  const logged = consoleSpies.flatMap((s) => s.mock.calls);
  consoleSpies.forEach((s) => s.mockRestore());
  resetWorld();
  expect(logged, "no route may log").toEqual([]);
});

// ---------------------------------------------------------------------------------------------------------------------
describe("linkedin_needs_person: the companion stopped and a person must act on LinkedIn", () => {
  it("one item per NEEDS_PERSON task, made through the real routes: key on the task id, at the finish time, the company, the task kind and the fixed code, actor null, unread", async () => {
    const c = await companion();
    const stopped = await stopOnChallenge(c);
    const b = await bell();
    expect(b.notifications.map((i) => i.key)).toEqual([needsKey(stopped.taskId)]);
    expect(b.unread_count).toBe(1);
    expect(b.notifications[0]).toEqual({
      key: needsKey(stopped.taskId),
      kind: "linkedin_needs_person",
      at: w.now().toISOString(),
      read: false,
      actor: null,
      company: { id: stopped.companyId, name: "Marigold Dental" },
      task_id: stopped.taskId,
      task_kind: "CONNECT",
      code: "CHALLENGE_SHOWN",
    });
    expectNoPersonalData(b, "the bell");
  });

  it("every code and every kind the server itself can end a task with: a message whose delivery is unknown (the lease ran out) shows the kind MESSAGE and the code DELIVERY_UNKNOWN", async () => {
    const c = await companion();
    const { companyId, contact } = await companyWith("CONNECTED", { name: "Inchmore Freight" });
    const draft = seedDraft(store, ORG, companyId, {});
    as(store, REVIEWER);
    const queued = await api.queue({ kind: "MESSAGE", draft_id: draft.id, contact_id: contact.id });
    expect(queued.status).toBe(201);
    const first = await c.claimed();
    expect(first.task?.kind).toBe("MESSAGE");
    w.advance(10 * MINUTE); // the lease ran out with no result: the next claim ends the task as an unknown delivery
    await c.claimed();
    const items = needsOf((await bell()).notifications);
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ kind: "linkedin_needs_person", task_kind: "MESSAGE", code: "DELIVERY_UNKNOWN", task_id: first.task!.task_id, company: { id: companyId, name: "Inchmore Freight" }, actor: null });
    expect(items[0].at).toBe(w.now().toISOString());
    expectNoPersonalData(items, "the item");
  });

  it("a CHECK_CONNECTION that needs a person shows its own kind; several stops are listed newest first", async () => {
    await enableCompanion(store, WIDE);
    const a = await companyWith("REQUEST_PENDING");
    const b = await companyWith("REQUEST_PENDING");
    const first = seedTask(store, ORG, { kind: "CHECK_CONNECTION", state: "NEEDS_PERSON", company_id: a.companyId, contact_id: a.contact.id, queued_by: null, finished_at: iso(w.now().getTime() - 2 * MINUTE), needs_person_code: "LOGIN_NEEDED" });
    const second = seedTask(store, ORG, { kind: "CHECK_CONNECTION", state: "NEEDS_PERSON", company_id: b.companyId, contact_id: b.contact.id, queued_by: null, finished_at: iso(w.now().getTime() - 1 * MINUTE), needs_person_code: "RESTRICTION_NOTICE" });
    as(store, ADMIN);
    const items = needsOf((await bell()).notifications);
    expect(items.map((i) => [i.key, i.task_kind, i.code])).toEqual([
      [needsKey(second.id), "CHECK_CONNECTION", "RESTRICTION_NOTICE"],
      [needsKey(first.id), "CHECK_CONNECTION", "LOGIN_NEEDED"],
    ]);
  });

  it("only a task in NEEDS_PERSON is an item: queued, waiting, claimed, completed, failed and cancelled tasks never are, and nothing in another organization", async () => {
    const mine = await companyWith("CONNECTED");
    const other = await companyWith("CONNECTED", { org: ORG_B, name: SECRET_NAME });
    for (const state of ["QUEUED", "WAITING_FOR_CONNECTION", "CLAIMED", "COMPLETED", "FAILED", "CANCELLED"] as const) {
      seedTask(store, ORG, { kind: "CHECK_CONNECTION", state, company_id: mine.companyId, contact_id: mine.contact.id, queued_by: null, device_id: state === "CLAIMED" ? "0d0d0d0d-0000-4000-8000-0000000000aa" : null });
    }
    const wanted = seedTask(store, ORG, { kind: "CONNECT", state: "NEEDS_PERSON", company_id: mine.companyId, contact_id: mine.contact.id, finished_at: iso(w.now().getTime()), needs_person_code: "PAGE_NOT_AS_EXPECTED" });
    const foreign = seedTask(store, ORG_B, { kind: "CONNECT", state: "NEEDS_PERSON", company_id: other.companyId, contact_id: other.contact.id, finished_at: iso(w.now().getTime()) });
    expect(needsOf((await bell()).notifications).map((i) => i.task_id)).toEqual([wanted.id]);
    expect(JSON.stringify(await bell())).not.toContain(foreign.id);
    expect(JSON.stringify(await bell())).not.toContain(SECRET_NAME);
  });

  it("is inside the bell's 30-day window like the other kinds: 29 days ago is listed, 31 days ago is not", async () => {
    const { companyId, contact } = await companyWith("NOT_CONNECTED");
    const near = seedTask(store, ORG, { kind: "CONNECT", state: "NEEDS_PERSON", company_id: companyId, contact_id: contact.id, finished_at: iso(Date.now() - 29 * DAY) });
    const far = seedTask(store, ORG, { kind: "CONNECT", state: "NEEDS_PERSON", company_id: companyId, contact_id: contact.id, finished_at: iso(Date.now() - 31 * DAY) });
    expect(await keys()).toEqual([needsKey(near.id)]);
    expect(await keys()).not.toContain(needsKey(far.id));
    expect((await read({ keys: [needsKey(far.id)] })).status).toBe(404); // out of the window: not an item, so not markable
  });

  it("stays in the bell while the task is NEEDS_PERSON: an Admin resuming sending does not take it away (the task is final); removing the contact, which removes its tasks, does", async () => {
    const c = await companion();
    const stopped = await stopOnChallenge(c);
    as(store, ADMIN);
    expect((await api.control("RESUME")).status).toBe(200);
    expect(await keys()).toEqual([needsKey(stopped.taskId)]);
    expect((await api.removeContact(stopped.contact.id)).status).toBe(200);
    expect(await keys()).toEqual([]);
    expect(store.linkedinTasks.find((t) => t.id === stopped.taskId)).toBeUndefined();
  });

  it("a task that is no longer NEEDS_PERSON leaves the bell (the row is read, never cached)", async () => {
    const { companyId, contact } = await companyWith("NOT_CONNECTED");
    const t = seedTask(store, ORG, { kind: "CONNECT", state: "NEEDS_PERSON", company_id: companyId, contact_id: contact.id, finished_at: iso(w.now().getTime()) });
    expect(await keys()).toEqual([needsKey(t.id)]);
    Object.assign(store.linkedinTasks.find((x) => x.id === t.id)!, { state: "QUEUED", finished_at: null, needs_person_code: null });
    expect(await keys()).toEqual([]);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
describe("linkedin_connection_accepted: a contact accepted the connection request", () => {
  it("a person's correction to CONNECTED makes one item: key on the contact id, at the change time, the company only, actor null, unread", async () => {
    const { companyId, contact } = await companyWith("REQUEST_PENDING", { name: "Draycott Chilled Foods", changed_at: iso(w.now().getTime() - 3 * DAY), last_request_at: iso(w.now().getTime() - 3 * DAY) });
    as(store, REVIEWER);
    expect((await api.setConnection(contact.id, "CONNECTED")).status).toBe(200);
    const b = await bell();
    expect(b.notifications).toEqual([
      { key: acceptedKey(contact.id), kind: "linkedin_connection_accepted", at: w.now().toISOString(), read: false, actor: null, company: { id: companyId, name: "Draycott Chilled Foods" }, contact_id: contact.id },
    ]);
    expect(b.unread_count).toBe(1);
    expectNoPersonalData(b, "the bell");
  });

  it("the companion seeing the acceptance (a check that finds the contact connected, or a request that finds them already connected) makes the item too", async () => {
    const c = await companion();
    const pending = await companyWith("REQUEST_PENDING", { name: "Marigold Dental", last_request_at: iso(w.now().getTime() - 2 * DAY) });
    const check = seedTask(store, ORG, { kind: "CHECK_CONNECTION", state: "QUEUED", company_id: pending.companyId, contact_id: pending.contact.id, queued_by: null });
    const checked = await c.claimed();
    expect(checked.task).toMatchObject({ task_id: check.id, kind: "CHECK_CONNECTION" });
    w.advance(MINUTE);
    expect((await c.result(check.id, { outcome: "DONE", code: "ACCEPTED" })).status).toBe(200);
    expect(acceptedOf((await bell()).notifications).map((i) => [i.key, i.at, i.company.name])).toEqual([[acceptedKey(pending.contact.id), w.now().toISOString(), "Marigold Dental"]]);

    const fresh = await companyWith("NOT_CONNECTED", { name: "Larkfield Logistics" });
    as(store, REVIEWER);
    expect((await api.queue({ kind: "CONNECT", contact_id: fresh.contact.id })).status).toBe(201);
    w.advance(10 * MINUTE); // the minimum gap since the last claim
    const asked = await c.claimed();
    expect(asked.task?.kind).toBe("CONNECT");
    w.advance(MINUTE);
    expect((await c.result(asked.task!.task_id, { outcome: "DONE", code: "ALREADY_CONNECTED" })).status).toBe(200);
    as(store, ADMIN);
    expect(acceptedOf((await bell()).notifications).map((i) => i.key)).toEqual([acceptedKey(fresh.contact.id), acceptedKey(pending.contact.id)]); // newest first
  });

  it("one item per contact, not per company: two contacts of one company are two items, each with the company only", async () => {
    const { companyId, contact } = await companyWith("CONNECTED", { name: "Inchmore Freight" });
    const second = seedContact(store, ORG, companyId, { state: "CONNECTED", slug: `${CONTACT_SLUG}-second`, changed_at: iso(w.now().getTime() - MINUTE) });
    const items = acceptedOf((await bell()).notifications);
    expect(items.map((i) => i.key)).toEqual([acceptedKey(contact.id), acceptedKey(second.id)]);
    for (const i of items) expect(i.company).toEqual({ id: companyId, name: "Inchmore Freight" });
    expectNoPersonalData(items, "the items");
  });

  it("leaves the bell when the contact is no longer CONNECTED: set back by a person, another person's link (a reset), or removed; connected again later it is an item again", async () => {
    const a = await companyWith("CONNECTED");
    const b = await companyWith("CONNECTED");
    const d = await companyWith("CONNECTED");
    expect((await keys()).sort()).toEqual([acceptedKey(a.contact.id), acceptedKey(b.contact.id), acceptedKey(d.contact.id)].sort());
    as(store, REVIEWER);
    w.advance(MINUTE);
    expect((await api.setConnection(a.contact.id, "NOT_CONNECTED")).status).toBe(200);
    expect((await api.patchContact(b.contact.id, { profile_url: "linkedin.com/in/another-person-1234" })).status).toBe(200); // another person: the state is reset
    expect((await api.removeContact(d.contact.id)).status).toBe(200);
    expect(await keys()).toEqual([]);
    w.advance(MINUTE);
    expect((await api.setConnection(a.contact.id, "CONNECTED")).status).toBe(200);
    expect(await keys()).toEqual([acceptedKey(a.contact.id)]);
    expect((await bell()).notifications[0].at).toBe(w.now().toISOString());
  });

  it("only a CONNECTED contact is an item: not connected, request queued, request pending, not accepted in time and could-not-tell contacts never are, nor another organization's", async () => {
    const connected = await companyWith("CONNECTED");
    for (const state of ["NOT_CONNECTED", "REQUEST_QUEUED", "REQUEST_PENDING", "NOT_ACCEPTED", "UNKNOWN"] as const) await companyWith(state);
    const other = await companyWith("CONNECTED", { org: ORG_B, name: SECRET_NAME });
    expect(await keys()).toEqual([acceptedKey(connected.contact.id)]);
    expect(JSON.stringify(await bell())).not.toContain(other.contact.id);
    expect(JSON.stringify(await bell())).not.toContain(SECRET_NAME);
  });

  it("is inside the bell's 30-day window: changed 29 days ago is listed, 31 days ago is not, and a contact with no change time is not", async () => {
    const near = await companyWith("CONNECTED", { changed_at: iso(Date.now() - 29 * DAY) });
    const far = await companyWith("CONNECTED", { changed_at: iso(Date.now() - 31 * DAY) });
    const never = await companyWith("CONNECTED", { changed_at: null });
    expect(await keys()).toEqual([acceptedKey(near.contact.id)]);
    for (const x of [far, never]) expect((await read({ keys: [acceptedKey(x.contact.id)] })).status).toBe(404);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
describe("who sees them, and what they never carry", () => {
  async function seedBoth() {
    const c = await companion();
    const stopped = await stopOnChallenge(c);
    const accepted = await companyWith("CONNECTED", { name: "Inchmore Freight" });
    const foreign = await companyWith("CONNECTED", { org: ORG_B, name: SECRET_NAME });
    const foreignTask = seedTask(store, ORG_B, { kind: "CONNECT", state: "NEEDS_PERSON", company_id: foreign.companyId, contact_id: foreign.contact.id, finished_at: iso(w.now().getTime()), needs_person_code: "LOGIN_NEEDED" });
    return { stopped, accepted, foreign, foreignTask };
  }

  it("every role of the organization sees both items, and the Researcher gets the company and the fixed code, never a contact's name or link", async () => {
    const s = await seedBoth();
    const want = [acceptedKey(s.accepted.contact.id), needsKey(s.stopped.taskId)].sort();
    for (const who of [ADMIN, REVIEWER, RESEARCHER]) {
      as(store, who);
      const b = await bell();
      expect(b.notifications.map((i) => i.key).sort(), who).toEqual(want);
      expect(b.unread_count, who).toBe(2);
      expectNoPersonalData(b, `the bell of ${who}`);
      expect(JSON.stringify(b)).not.toContain(SECRET_NAME);
      expect(JSON.stringify(b)).not.toContain(s.foreignTask.id);
    }
  });

  it("another organization sees only its own two kinds: never this organization's company names, ids or codes", async () => {
    const s = await seedBoth();
    as(store, ADMIN_B);
    const b = await bell();
    expect(b.notifications.map((i) => i.key).sort()).toEqual([acceptedKey(s.foreign.contact.id), needsKey(s.foreignTask.id)].sort());
    expect(needsOf(b.notifications)[0]).toMatchObject({ company: { id: s.foreign.companyId, name: SECRET_NAME }, code: "LOGIN_NEEDED", task_kind: "CONNECT" });
    const text = JSON.stringify(b);
    for (const mine of [s.stopped.taskId, s.stopped.contact.id, s.accepted.contact.id, "Marigold", "Inchmore", "CHALLENGE_SHOWN"]) expect(text).not.toContain(mine);
  });

  it("an item holds the fields of the contract and no more: nothing personal can hide in an extra field", async () => {
    await seedBoth();
    const b = await bell();
    for (const i of needsOf(b.notifications)) expect(Object.keys(i).sort()).toEqual(["actor", "at", "code", "company", "key", "kind", "read", "task_id", "task_kind"]);
    for (const i of acceptedOf(b.notifications)) expect(Object.keys(i).sort()).toEqual(["actor", "at", "company", "contact_id", "key", "kind", "read"]);
    expect(Object.keys(needsOf(b.notifications)[0].company).sort()).toEqual(["id", "name"]);
  });

  it("no audit row, log line or error holds a contact's name or link: not for the stop, not for reading the bell, not for marking an item, not for a refused key", async () => {
    const s = await seedBoth();
    as(store, REVIEWER);
    await result(await read({ keys: [needsKey(s.stopped.taskId), acceptedKey(s.accepted.contact.id)] }));
    const refused = await read({ keys: [acceptedKey(s.foreign.contact.id)] });
    expect(refused.status).toBe(404);
    expectNoPersonalData(await refused.text(), "the refusal");
    expectNoPersonalData(auditText(store), "the audit log");
    expectNoPersonalData(written(), "the read state");
  });
});

// ---------------------------------------------------------------------------------------------------------------------
describe("the unread rule and mark as read (the existing routes accept the two new kinds)", () => {
  let task: string;
  let contact: string;
  beforeEach(async () => {
    const c = await companion();
    task = (await stopOnChallenge(c)).taskId;
    contact = (await companyWith("CONNECTED", { name: "Inchmore Freight", changed_at: iso(w.now().getTime() - MINUTE) })).contact.id;
    as(store, ADMIN);
  });

  it("both items are unread and counted; marking one for the person writes one mark with the item's time, twice writes still one, and only that item reads as read", async () => {
    expect((await bell()).unread_count).toBe(2);
    const r = await result(await read({ keys: [needsKey(task)] }));
    expect(r).toEqual({ unread_count: 1, read_all_at: null });
    await result(await read({ keys: [needsKey(task), needsKey(task)] }));
    expect(store.notificationReads).toEqual([{ org_id: ORG, user_id: ADMIN, event_key: needsKey(task), event_at: w.now().toISOString(), read_at: expect.any(String) }]);
    const b = await bell();
    expect(b.notifications.find((i) => i.key === needsKey(task))?.read).toBe(true);
    expect(b.notifications.find((i) => i.key === acceptedKey(contact))?.read).toBe(false);
    expect((await bell("?unread_only=true")).notifications.map((i) => i.key)).toEqual([acceptedKey(contact)]);
  });

  it("every role may mark them, and each person has their own state", async () => {
    for (const who of [REVIEWER, RESEARCHER]) {
      as(store, who);
      expect((await result(await read({ keys: [needsKey(task), acceptedKey(contact)] }))).unread_count).toBe(0);
    }
    as(store, ADMIN);
    expect((await bell()).unread_count).toBe(2);
    expect(store.notificationReads.map((r) => r.user_id).sort()).toEqual([RESEARCHER, RESEARCHER, REVIEWER, REVIEWER].sort());
  });

  it("'Mark all as read' covers both; a stop that comes after it is unread, and so is a contact that is connected again after a read (same key, new time)", async () => {
    expect(await result(await readAll())).toMatchObject({ unread_count: 0 });
    w.advance(MINUTE);
    const { companyId, contact: another } = await companyWith("NOT_CONNECTED");
    const later = seedTask(store, ORG, { kind: "CONNECT", state: "NEEDS_PERSON", company_id: companyId, contact_id: another.id, finished_at: iso(Date.now() + 5 * MINUTE), needs_person_code: "RATE_LIMIT_MESSAGE" });
    const b = await bell();
    expect(b.notifications.find((i) => i.key === needsKey(later.id))?.read).toBe(false);
    expect(b.unread_count).toBe(1);

    as(store, REVIEWER);
    await result(await read({ keys: [acceptedKey(contact)] }));
    expect((await bell()).notifications.find((i) => i.key === acceptedKey(contact))?.read).toBe(true);
    w.advance(MINUTE);
    expect((await api.setConnection(contact, "NOT_CONNECTED")).status).toBe(200);
    w.advance(MINUTE);
    expect((await api.setConnection(contact, "CONNECTED")).status).toBe(200);
    expect((await bell()).notifications.find((i) => i.key === acceptedKey(contact))).toMatchObject({ read: false, at: w.now().toISOString() });
  });

  it("an item that left the bell is 404 with the same body as an unknown key, without an audit, and writes nothing", async () => {
    as(store, REVIEWER);
    expect((await api.removeContact(contact)).status).toBe(200);
    const before = written();
    for (const key of [acceptedKey(contact), acceptedKey(UNKNOWN_ID), needsKey(UNKNOWN_ID), needsKey(contact) /* a contact id under the task kind */]) {
      const res = await read({ keys: [key] });
      expect(res.status, key).toBe(404);
      expect(await res.json()).toEqual(NOT_FOUND);
    }
    expect(crossOrg()).toEqual([]);
    expect(written()).toBe(before);
  });

  it("another organization's key (a task or a contact) is 404 with the same body as an unknown key, writes nothing and is audited CROSS_ORG_ACCESS_DENIED with the key only", async () => {
    const foreign = await companyWith("CONNECTED", { org: ORG_B, name: SECRET_NAME });
    const foreignTask = seedTask(store, ORG_B, { kind: "CONNECT", state: "NEEDS_PERSON", company_id: foreign.companyId, contact_id: foreign.contact.id, finished_at: iso(w.now().getTime()) });
    const notYet = await companyWith("NOT_CONNECTED", { org: ORG_B }); // another organization's contact that is not even an item: still a cross-organization attempt
    for (const key of [needsKey(foreignTask.id), acceptedKey(foreign.contact.id), acceptedKey(notYet.contact.id)]) {
      const before = written();
      const foreignAnswer = await read({ keys: [key] });
      const unknownAnswer = await read({ keys: [key.replace(/:.*/, `:${UNKNOWN_ID}`)] });
      expect(foreignAnswer.status).toBe(404);
      expect(unknownAnswer.status).toBe(404);
      const body = await foreignAnswer.json();
      expect(body).toEqual(await unknownAnswer.json());
      expect(ApiErrorBody.parse(body).error.code).toBe("NOT_FOUND");
      expect(JSON.stringify(body)).not.toContain(key.split(":")[1]);
      expect(written()).toBe(before);
    }
    expect(crossOrg()).toEqual([
      { orgId: ORG, actor: ADMIN, action: "CROSS_ORG_ACCESS_DENIED", targetType: "notification", targetId: needsKey(foreignTask.id) },
      { orgId: ORG, actor: ADMIN, action: "CROSS_ORG_ACCESS_DENIED", targetType: "notification", targetId: acceptedKey(foreign.contact.id) },
      { orgId: ORG, actor: ADMIN, action: "CROSS_ORG_ACCESS_DENIED", targetType: "notification", targetId: acceptedKey(notYet.contact.id) },
    ]);
    expect(JSON.stringify(store.audits)).not.toContain(SECRET_NAME);
  });

  it("one foreign key among good ones: 404, none of the good ones is marked; the kind names the table (a task id under the contact kind is no organization's contact)", async () => {
    const foreign = await companyWith("CONNECTED", { org: ORG_B });
    const before = written();
    expect((await read({ keys: [needsKey(task), acceptedKey(foreign.contact.id)] })).status).toBe(404);
    expect(written()).toBe(before);
    expect(crossOrg().map((a) => a.targetId)).toEqual([acceptedKey(foreign.contact.id)]);
    expect((await read({ keys: [acceptedKey(task)] })).status).toBe(404); // a task id under the contact kind
    expect(crossOrg()).toHaveLength(1);
    expect((await bell()).unread_count).toBe(2);
  });

  it("the new kinds are validated like the others: kind:uuid, lower case, nothing else; the organization and the person come from the session", async () => {
    for (const body of [
      { keys: [needsKey(task).toUpperCase()] },
      { keys: ["linkedin_needs_person:task_1"] },
      { keys: [`${needsKey(task)} `] },
      { keys: [`${acceptedKey(contact)}x`] },
      { keys: ["linkedin_connection_accepted:"] },
      { keys: [`linkedin_connection:${contact}`] },
      { keys: [needsKey(task)], org_id: ORG_B },
      { keys: [acceptedKey(contact)], user_id: RESEARCHER },
    ]) {
      const res = await read(body);
      expect(res.status, JSON.stringify(body)).toBe(400);
      expect(ApiErrorBody.parse(await res.json()).error.code).toBe("VALIDATION_FAILED");
    }
    expect(written()).toBe("[[],[]]");
  });
});

// ---------------------------------------------------------------------------------------------------------------------
describe("guard: 401 without a session, 404 ORG_NOT_FOUND without an active membership", () => {
  it("the bell and both read routes, with the new kinds in the body", async () => {
    store.addMember(ORG, GONE, ["researcher"], "removed");
    const calls = () => [list(), read({ keys: [needsKey(UNKNOWN_ID), acceptedKey(UNKNOWN_ID)] }), readAll({})];
    as(store, null);
    for (const res of await Promise.all(calls())) expect(res.status).toBe(401);
    for (const who of [NEWBIE, GONE]) {
      as(store, who);
      for (const res of await Promise.all(calls())) {
        expect(res.status).toBe(404);
        expect(ApiErrorBody.parse(await res.json()).error.code).toBe("ORG_NOT_FOUND");
      }
    }
    expect(written()).toBe("[[],[]]");
  });
});
