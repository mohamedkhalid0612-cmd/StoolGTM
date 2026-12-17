/**
 * CR016-E04 (LIVE, route level): the LinkedIn companion's phase E2 and E4 back end on the REAL database and routes (project-docs/cr016-kickoff.md phase table; lib/contracts/notifications.ts, kinds
 * `linkedin_needs_person` and `linkedin_connection_accepted`; lib/contracts/linkedin.ts `LinkedinHomeNumbers`; lib/server/linkedin-offboarding.ts (M5b-I24); lib/server/companion-claim-service.ts
 * `expireUnknownContacts` (M5b-I20); migration 20261216010000_sec_cr016_bell_guard.sql). WS-QA. WRITTEN, NOT RUN: the coordinator applies the migration after the owner's yes and runs this against a
 * build of the new code. What the OFFLINE tests already prove (lib/server/cr016-bell-api.test.ts, cr016-home-hardening-api.test.ts, tests/security/sql-policies-cr016-bell.test.ts) is not repeated as unit
 * logic: this file proves the same things through real HTTP, the real guard of the bell's read marks and the real tables, and checks every number against an ORACLE that reads the tables with the secret
 * key (tests/support/cr016-live.ts: `expectedLinkedinBellKeys`, `expectedHome`; they never import product code).
 *
 * A fake companion speaks to the REAL companion routes over HTTP with a device token and nothing else (it never contacts any other host). Every name and link is a marker string (`Zqmark <run> <tag>`,
 * `linkedin.com/in/zq-<run>-<tag>`), never a real person; every organization is a `test_` organization and every user a `qa-...@qa.example` one, so the harness removes all of it, and the rows of the
 * six CR-016 tables are counted before and after.
 *
 * ONE main organization (admin, reviewer, researcher) with ONE paired device, and ONE other organization (one Admin), for the whole file (Supabase Auth's rate limit); the offboarding cases add one more Admin.
 * The cases run in this order and each builds on the state the one before left (the main organization is enabled, not paused, not stopped at the end of every case):
 *   0   a new organization: empty bell, default numbers; switching it on changes only its own numbers.
 *   a1  A BELL: a contact CONNECTED by a person's correction is ONE `linkedin_connection_accepted` item per contact (two contacts at one company: two items), keyed by the contact, for Admin, Reviewer and
 *       Researcher, with the company only (the whole answer text holds no name or link), unread, `at` = the time of the change; nobody in another organization sees it.
 *   a2  ... and when the companion saw the acceptance (a check ends ACCEPTED).
 *   a3  marking such an item read works through the real guard for every role (the twelve-kind pattern is live), is per person, and a repeat is harmless (one mark, same count).
 *   a4  the item leaves the bell when the contact leaves CONNECTED (and the key is then a plain 404, not a cross-organization alarm), and comes back UNREAD with a later time when it is accepted again.
 *   a5  A BELL, a person must act: a task the device ends NEEDS_PERSON is ONE `linkedin_needs_person` item (task kind, fixed code, company, no name or link); read marks work; a cancel is refused (409, a
 *       finished task) and an Admin's resume leaves the item in the bell; it leaves when its contact (and so its task) is removed.
 *   a6  a message that ends NEEDS_PERSON / DELIVERY_UNKNOWN; the other organization's own two items never reach this bell and the reverse; a key of the other organization is the same 404 as an unknown key,
 *       audited CROSS_ORG_ACCESS_DENIED in the caller's organization only, and writes nothing.
 *   b1  HOME NUMBERS after a known sequence (companies counted once however many contacts, connected, waiting = QUEUED + WAITING_FOR_CONNECTION, a claimed task not counted, needs a person, delivered today),
 *       step by step against the hand-counted change AND against the oracle; the switches (enabled, paused) follow the settings.
 *   b2  the numbers are identical for every role, hold no name or link, never count another organization's rows (and the other organization's own numbers are its own).
 *   b3  "delivered today" is the calendar day of the settings time zone: a message finished ten minutes before the local midnight, two days ago, and ten minutes after it.
 *   b4  the kill switch shows `kill_switch: true`, empties `waiting_tasks`, and clears.
 *   d1  UNKNOWN EXPIRY (M5b-I20): at the next claim a contact UNKNOWN for longer than `request_expiry_days` (counted from when it BECAME unknown) returns to NOT_CONNECTED and its unclaimed waiting
 *       tasks end CANCELLED; one that is UNKNOWN for less time is untouched; the Admin's setting is what counts; one audit row with counts only; the 90-day rule of a new request stays.
 *   d2  a check that again tells nothing keeps the "became unknown" time; a contact a device is working on is left for the next claim.
 *   c1  OFFBOARDING (M5b-I24): an Admin removes a member who paired a device and queued tasks: the device is revoked (401 at once), the QUEUED and WAITING_FOR_CONNECTION tasks end CANCELLED / QUEUER_REMOVED,
 *       a CLAIMED task is left alone, the pairing codes the member made and nobody used are gone (a used one and another Admin's stay), other people's devices and tasks are untouched,
 *       ONE summary audit row with counts only (devices, tasks, codes), the removal is still 204 and the member is out.
 *   c2  removing a member who paired and queued nothing changes nothing (and writes no LinkedIn row).
 *   c3  a second removal of the same member is a plain 404 and writes nothing on the LinkedIn side.
 *
 * TIME: the server reads the real clock. No case waits for the minimum gap: every task a device must hold is put in the CLAIMED state in one move with `forceClaim` (a claim long ago) and then ended by the
 * device through the REAL result route; the one real claim of the file (a2) is the first of its organization. Backdating is done only by editing this file's own rows through the service role.
 *
 * Skips cleanly (printed reason) without the Supabase variables, APP_BASE_URL (a build with the mock AI) or M5_READY=1.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DashboardSummary } from "../../lib/contracts/dashboard";
import {
  ClaimResponse, ContactView, DeviceList, HeartbeatResponse, PairingCreated, LINKEDIN_REREQUEST_BLOCKED_MESSAGE, LINKEDIN_TASK_FINAL_MESSAGE, LinkedinSettingsView, TaskList, TaskView, type LinkedinHomeNumbers, type LinkedinLimits,
} from "../../lib/contracts/linkedin";
import { NotificationList, NotificationReadResult } from "../../lib/contracts/notifications";
import { LINKEDIN_DEVICE_UNKNOWN_MESSAGE } from "../../lib/domain/linkedin-codes";
import { expectCrossOrgDenied } from "../support/assertions";
import { bellRaw, dbReadMarks, getSummary, markRead, markReadRaw, summaryRaw } from "../support/cr015";
import { announceSkip, appBase, live } from "../support/env";
import { addUser, makeWorkspace } from "../support/m2";
import { createHarness, type Harness, type TestClient, type TestOrg } from "../support/supabase";
import {
  DAY, FakeCompanion, HOUR, MINUTE, NO_SUCH_UUID, allAuditRows, body, cr016SkipReason, dbContact, dbContacts, dbDevices, dbDraft, dbPairings, dbSettings, dbTask, dbTasks, draftTextOf, enable, expectError, expectedHome,
  expectedLinkedinBellKeys, forceClaim, forceEnd, forceEndAt, isoAgo, leakCounts, leaksIn, linkedinBellItems, linkedinBellKeys, lk, localDayStartMs, makeLight, marker, messageKit, newCompany, noDstZone,
  pairDevice, patchContactRow, plainCompany, seedContact, seedDevice, seedDraftOn, seedTask, sha256, sleep, type Leaks, type M5World, type SeededContact,
} from "../support/cr016-live";

const skip = cr016SkipReason(true);
announceSkip("CR016-E04 (LinkedIn companion: bell, Home numbers, offboarding, unknown expiry)", skip);

const T = 600_000;
const BASE = appBase ?? "";
/** Generous limits: a case that is not about a limit must never meet one. */
const LOOSE: LinkedinLimits = { message_daily: 40, message_hourly: 10, min_gap_minutes: 2, connect_daily: 25, connect_hourly: 5, connect_weekly: 100, check_daily: 100 };
const COUNT_KEYS = ["requested_companies", "connected_companies", "waiting_tasks", "needs_person_tasks", "delivered_today"] as const;
type CountKey = (typeof COUNT_KEYS)[number];
const SUMMARY_KEYS = ["connected_companies", "delivered_today", "enabled", "kill_switch", "needs_person_tasks", "paused", "requested_companies", "waiting_tasks"];
const ACCEPTED = "linkedin_connection_accepted";
const NEEDS = "linkedin_needs_person";

interface OtherOrg { h: Harness; org: TestOrg; admin: TestClient }
/** What the other organization holds (made once, see `ensureOther`): rows only, made with the secret key. */
interface OtherWorld {
  acceptedKey: string;
  needsKey: string;
  /** Names, links, company names and ids that must never appear in the main organization's answers. */
  strings: string[];
}

describe.skipIf(!!skip)("CR016-E04: the LinkedIn bell, the Home numbers, the offboarding and the unknown expiry (live, real routes, fake companion)", () => {
  let h: Harness;
  let zone = "";
  let before: Leaks;
  let w: M5World;
  let other: OtherOrg;
  let dev: FakeCompanion;
  /** The names, profile slugs and links this file makes in the MAIN organization: none of them may reach a bell, a summary or an audit row. */
  const personal: string[] = [];
  /** The message texts and their hashes: none of them may reach an audit row. */
  const texts: string[] = [];
  const track = <T extends { name: string; slug: string; url: string }>(c: T): T => {
    personal.push(c.name, c.slug, c.url);
    return c;
  };
  const needles = (): string[] => [...personal, "Zqmark", "linkedin.com"];
  const org = (): string => w.org.id;
  const devId = (d: FakeCompanion): string => d.deviceId as string;
  const audit = (orgId: string, action: string) => h.auditEvents(orgId, action);
  const people = (): [string, TestClient][] => [["admin", w.admin], ["reviewer", w.reviewer], ["researcher", w.researcher]];
  const near = (iso: string | null, ms = 3 * MINUTE): boolean => iso !== null && Math.abs(Date.parse(iso) - Date.now()) < ms;
  const same = (a: string | null, b: string | null): boolean => a !== null && b !== null && Date.parse(a) === Date.parse(b);
  const queueBy = async (c: TestClient, input: unknown): Promise<TaskView> => body(await lk(c).queue(input), 201, TaskView);
  const resume = async (): Promise<void> => { body(await lk(w.admin).control("RESUME"), 200, LinkedinSettingsView); };
  const hold = (taskId: string): Promise<unknown> => forceClaim(h, org(), taskId, devId(dev), { claimedAgoMs: 2 * HOUR, leaseInMs: HOUR });
  const homeOf = async (c: TestClient): Promise<LinkedinHomeNumbers> => {
    const s = await getSummary(c);
    if (!s.linkedin) throw new Error("the summary has no `linkedin` object (is the phase E2 build running?)");
    return s.linkedin;
  };

  /** The whole bell answer of one person (up to 50 items), its raw text for the sweeps and its raw items (the parsed list drops keys the contract does not name; the raw one does not). */
  async function bell(c: TestClient): Promise<{ list: NotificationList; text: string; raw: Record<string, unknown>[] }> {
    const res = await bellRaw(c, "?limit=50");
    expect(res.status, `the bell answers 200 (${res.text.slice(0, 200)})`).toBe(200);
    return { list: NotificationList.parse(res.json), text: res.text, raw: (res.json as { notifications: Record<string, unknown>[] }).notifications };
  }
  const unreadOf = async (c: TestClient): Promise<number> => (await bell(c)).list.unread_count;
  /** Every role's bell lists exactly the LinkedIn keys the tables say, holds nothing personal, and its badge is the number of unread items. */
  async function expectBellMatchesTable(label: string): Promise<void> {
    const want = await expectedLinkedinBellKeys(h, org());
    for (const [role, c] of people()) {
      const { list, text } = await bell(c);
      expect(linkedinBellKeys(list), `${label}: the bell of the ${role} lists exactly what the tables say`).toEqual(want);
      expect(leaksIn(text, needles()), `${label}: no name or link in the bell text of the ${role}`).toEqual([]);
      expect(list.notifications.length, `${label}: fewer than one page, so nothing is cut off`).toBeLessThan(50);
      expect(list.unread_count, `${label}: the badge is the number of unread items (${role})`).toBe(list.notifications.filter((i) => !i.read).length);
    }
  }
  /** One person's LinkedIn item with this key, or a failed expectation. */
  async function itemOf(c: TestClient, key: string) {
    const { list } = await bell(c);
    const item = linkedinBellItems(list).find((i) => i.key === key);
    expect(item, `the bell lists ${key}`).toBeDefined();
    return item!;
  }
  const markRows = async (userId: string, keys: string[]) => (await dbReadMarks(h, org(), userId)).filter((r) => keys.includes(r.event_key));

  // -------------------------------------------------------------------------------------------------------------------
  // The other organization: its own two bell items and its own numbers (made once, only rows)
  // -------------------------------------------------------------------------------------------------------------------
  let otherWorld: Promise<OtherWorld> | null = null;
  const ensureOther = (): Promise<OtherWorld> => (otherWorld ??= seedOther());
  /**
   * The other organization: a company with a CONNECTED contact (bell item, connected 1), a company whose connection request is pending (requested 1), a company whose CONNECT task a device ended
   * NEEDS_PERSON (bell item, needs 1) and a company with a CONNECT task waiting in the queue (waiting 1). It was never switched on (no settings row): off, not paused, not stopped, delivered 0.
   */
  async function seedOther(): Promise<OtherWorld> {
    const names: string[] = [];
    const co = async (tag: string) => {
      const c = await plainCompany(other, `QA-B-${h.runId}-${tag}`);
      names.push(c.name, c.id);
      return c;
    };
    const mark = (c: SeededContact): SeededContact => {
      names.push(c.name, c.slug, c.url, c.id);
      return c;
    };
    const accepted = mark(await seedContact(other, (await co("accepted")).id, "b-acc", { state: "CONNECTED" }));
    await seedContact(other, (await co("pending")).id, "b-pen", { state: "REQUEST_PENDING", requestAgoMs: HOUR, checkedAgoMs: MINUTE }).then(mark);
    const needsCo = await co("needs");
    const needsContact = mark(await seedContact(other, needsCo.id, "b-need", { state: "REQUEST_QUEUED" }));
    const device = await seedDevice(other);
    const needsTask = await seedTask(other, { kind: "CONNECT", companyId: needsCo.id, contactId: needsContact.id });
    await forceClaim(h, other.org.id, needsTask, device, { claimedAgoMs: 2 * HOUR, leaseInMs: HOUR });
    await forceEnd(h, other.org.id, needsTask, "NEEDS_PERSON", "LOGIN_NEEDED");
    const waitCo = await co("waiting");
    const waitContact = mark(await seedContact(other, waitCo.id, "b-wait", { state: "REQUEST_QUEUED" }));
    names.push(await seedTask(other, { kind: "CONNECT", companyId: waitCo.id, contactId: waitContact.id }));
    names.push(needsTask);
    return { acceptedKey: `${ACCEPTED}:${accepted.id}`, needsKey: `${NEEDS}:${needsTask}`, strings: names };
  }

  // -------------------------------------------------------------------------------------------------------------------
  // Shared by the cases (each case builds on the one before)
  // -------------------------------------------------------------------------------------------------------------------
  let k1: ContactView;
  let k2: ContactView;
  let k1Company: { id: string; name: string };
  /** The contact the companion's check found accepted (case a2). */
  let k3Id = "";

  beforeAll(async () => {
    h = createHarness(live!, { appBase });
    zone = noDstZone();
    before = await leakCounts(h);
    w = await makeLight(h, "c16e4");
    const ws = await makeWorkspace(h, "c16e4b", ["admin"]);
    other = { h, org: ws.org, admin: ws.admin };
  }, 600_000);
  afterAll(async () => {
    await h?.cleanup();
    if (h && before) expect(await leakCounts(h), "a run leaves no CR-016 row behind").toEqual(before);
  }, 300_000);

  // ===================================================================================================================
  // 0. Setup control
  // ===================================================================================================================
  it("E04-0 setup control: a new organization has an empty bell and the default Home numbers (off, not paused, not stopped, all zero) for every role; switching one on and pairing a device changes only its own numbers", async () => {
    const everyone: [string, TestClient][] = [...people(), ["admin of the other organization", other.admin]];
    for (const [role, c] of everyone) {
      expect(linkedinBellKeys((await bell(c)).list), `${role}: no Linkedin item yet`).toEqual([]);
      const s = await getSummary(c);
      expect(s.linkedin, `${role}: the numbers are there even when the feature was never used`).toEqual({
        enabled: false, paused: false, kill_switch: false, requested_companies: 0, connected_companies: 0, waiting_tasks: 0, needs_person_tasks: 0, delivered_today: 0,
      });
    }
    const saved = await enable(w.admin, zone, { limits: LOOSE });
    expect(saved).toMatchObject({ enabled: true, paused: false, kill_switch: false, timezone: zone });
    dev = await pairDevice(w.admin, BASE, "QA E04 device");
    expect(await homeOf(w.reviewer), "the main organization is on").toMatchObject({ enabled: true, paused: false, kill_switch: false });
    expect((await homeOf(other.admin)).enabled, "the other organization was not touched").toBe(false);
    expect(await homeOf(w.admin), "the numbers equal the oracle").toEqual(await expectedHome(h, org()));
  }, T);

  // ===================================================================================================================
  // a. The bell
  // ===================================================================================================================
  it("E04-a1 a contact set to CONNECTED by a person is ONE `linkedin_connection_accepted` item per contact (two contacts of one company: two items) for Admin, Reviewer and Researcher, with the company only, and for no one in another organization", async () => {
    k1Company = await newCompany(w);
    const m1 = track(marker(h, "a1k1"));
    const m2 = track(marker(h, "a1k2"));
    k1 = body(await lk(w.reviewer).addContact(k1Company.id, { name: m1.name, profile_url: m1.url }), 201, ContactView);
    k2 = body(await lk(w.reviewer).addContact(k1Company.id, { name: m2.name, profile_url: m2.url }), 201, ContactView);
    await expectBellMatchesTable("two saved contacts, none connected");
    expect(await expectedLinkedinBellKeys(h, org())).toEqual([]);
    const u0 = Object.fromEntries(await Promise.all(people().map(async ([role, c]) => [role, await unreadOf(c)] as const)));

    expect(body(await lk(w.reviewer).setConnection(k1.id, "CONNECTED"), 200, ContactView).connection_state).toBe("CONNECTED");
    const accepted = await dbContact(h, org(), k1.id);
    for (const [role, c] of people()) {
      const { list, text, raw } = await bell(c);
      const items = linkedinBellItems(list);
      expect(items, `${role}: one contact, one item`).toHaveLength(1);
      const item = items[0];
      expect(item, role).toMatchObject({ kind: ACCEPTED, key: `${ACCEPTED}:${k1.id}`, contact_id: k1.id, company: { id: k1Company.id, name: k1Company.name }, actor: null, read: false });
      expect(Object.keys(raw.find((i) => i.key === item.key) as object).sort(), `${role}: the company and the contact id, no name and no link (the raw item)`).toEqual(["actor", "at", "company", "contact_id", "key", "kind", "read"]);
      expect(same(item.at, accepted.connection_changed_at), `${role}: the item is at the time the contact changed`).toBe(true);
      expect(list.unread_count, `${role}: one more unread item`).toBe(u0[role] + 1);
      expect(leaksIn(text, needles()), `${role}: not one name or link anywhere in the answer`).toEqual([]);
    }
    const stranger = await bell(other.admin);
    expect(linkedinBellKeys(stranger.list), "another organization sees nothing of it").toEqual([]);
    expect(leaksIn(stranger.text, [k1.id, k1Company.name, k1Company.id, ...needles()])).toEqual([]);

    expect(body(await lk(w.reviewer).setConnection(k2.id, "CONNECTED"), 200, ContactView).connection_state).toBe("CONNECTED");
    for (const [role, c] of people()) {
      const items = linkedinBellItems((await bell(c)).list);
      expect(items.map((i) => i.key).sort(), `${role}: one item per contact`).toEqual([`${ACCEPTED}:${k1.id}`, `${ACCEPTED}:${k2.id}`].sort());
      expect(items.every((i) => i.kind === ACCEPTED && i.company.id === k1Company.id), `${role}: both belong to the same company`).toBe(true);
    }
    await expectBellMatchesTable("both contacts connected");
  }, T);

  it("E04-a2 a contact the companion saw accept (a check ends ACCEPTED) makes the item as well, at the time of the result", async () => {
    const co = await newCompany(w);
    const k3 = track(await seedContact(w, co.id, "a2k3", { state: "REQUEST_PENDING", requestAgoMs: 2 * DAY, changedAgoMs: 2 * DAY })); // never looked at: a check is due
    k3Id = k3.id;
    const claim = await dev.claimTask("CHECK_CONNECTION"); // the first real claim of this organization: no gap to wait for
    expect(claim.profile_url).toBe(k3.url);
    const res = await dev.done(claim.task_id, "ACCEPTED");
    expect(res.status, res.text).toBe(200);
    const row = await dbContact(h, org(), k3.id);
    expect(row.connection_state).toBe("CONNECTED");
    expect(near(row.connection_changed_at), "the time of the result").toBe(true);
    for (const [role, c] of people()) {
      const item = await itemOf(c, `${ACCEPTED}:${k3.id}`);
      expect(item, role).toMatchObject({ kind: ACCEPTED, contact_id: k3.id, company: { id: co.id, name: co.name }, actor: null, read: false });
      expect(same(item.at, row.connection_changed_at), `${role}: at is the time of the change`).toBe(true);
    }
    await expectBellMatchesTable("accepted by the companion");
  }, T);

  it("E04-a3 marking a `linkedin_connection_accepted` item as read works for every role through the real guard, is per person, and a repeat is harmless", async () => {
    const keys = [`${ACCEPTED}:${k1.id}`, `${ACCEPTED}:${k2.id}`];
    const unread = unreadOf;
    const u0 = { admin: await unread(w.admin), reviewer: await unread(w.reviewer), researcher: await unread(w.researcher) };
    for (const [role, c] of people()) {
      expect(linkedinBellItems((await bell(c)).list).filter((i) => !i.read).map((i) => i.key).sort(), `${role}: the three accepted contacts, nothing read yet`).toEqual([...keys, `${ACCEPTED}:${k3Id}`].sort());
    }

    const first = await markRead(w.reviewer, keys);
    expect(first.unread_count, "two items are read").toBe(u0.reviewer - 2);
    const { list } = await bell(w.reviewer);
    expect(list.notifications.filter((i) => keys.includes(i.key)).map((i) => i.read), "read for the Reviewer").toEqual([true, true]);
    expect(await unread(w.admin), "read state is per person: the Admin still has all of them").toBe(u0.admin);
    const rows = await markRows(w.reviewer.user.id, keys);
    expect(rows.map((r) => r.event_key).sort(), "one mark per item, the guard accepted both keys").toEqual([...keys].sort());
    for (const r of rows) expect(same(r.event_at, (await itemOf(w.reviewer, r.event_key)).at), `${r.event_key}: the mark holds the time of the event`).toBe(true);

    const again = await markReadRaw(w.reviewer, keys);
    expect(again.status, again.text).toBe(200);
    expect(NotificationReadResult.parse(again.json).unread_count, "a repeat changes nothing").toBe(u0.reviewer - 2);
    expect(await markRows(w.reviewer.user.id, keys), "and writes no second mark").toHaveLength(2);

    expect((await markRead(w.researcher, [keys[0]])).unread_count, "a Researcher may mark too").toBe(u0.researcher - 1);
    expect((await markRead(w.admin, keys)).unread_count, "so may an Admin").toBe(u0.admin - 2);
    expect(await markRows(w.researcher.user.id, keys)).toHaveLength(1);
  }, T);

  it("E04-a4 the item leaves the bell when its contact leaves CONNECTED (its key is then a plain 404, not an alarm) and comes back UNREAD with a later time when the contact is accepted again", async () => {
    const key2 = `${ACCEPTED}:${k2.id}`;
    const was = (await itemOf(w.reviewer, key2)).at;
    expect(body(await lk(w.reviewer).setConnection(k2.id, "NOT_CONNECTED"), 200, ContactView).connection_state).toBe("NOT_CONNECTED");
    for (const [role, c] of people()) {
      const keys = linkedinBellKeys((await bell(c)).list);
      expect(keys, `${role}: the contact left CONNECTED, its item left`).not.toContain(key2);
      expect(keys, `${role}: the other contact's item stays`).toContain(`${ACCEPTED}:${k1.id}`);
    }
    await expectBellMatchesTable("one contact moved out of CONNECTED");
    // the key of an item that left is a plain unknown key: 404 with the same body, no cross-organization alarm, nothing written
    const alarms = (await audit(org(), "CROSS_ORG_ACCESS_DENIED")).length;
    const marks = (await dbReadMarks(h, org())).length;
    const gone = await markReadRaw(w.reviewer, [key2]);
    expectCrossOrgDenied(gone, await markReadRaw(w.reviewer, [`${ACCEPTED}:${NO_SUCH_UUID}`]));
    expect((await audit(org(), "CROSS_ORG_ACCESS_DENIED")).length, "the contact is in this organization: no alarm").toBe(alarms);
    expect((await dbReadMarks(h, org())).length, "nothing was written").toBe(marks);

    await sleep(50);
    expect(body(await lk(w.reviewer).setConnection(k2.id, "CONNECTED"), 200, ContactView).connection_state).toBe("CONNECTED");
    const back = await itemOf(w.reviewer, key2);
    expect(Date.parse(back.at), "the later time of the new acceptance").toBeGreaterThan(Date.parse(was));
    expect(back.read, "read at the earlier time: unread again").toBe(false);
    expect((await itemOf(w.reviewer, `${ACCEPTED}:${k1.id}`)).read, "the other item is still read").toBe(true);
    await expectBellMatchesTable("accepted again");
  }, T);

  it("E04-a5 a task the companion ends NEEDS_PERSON is ONE `linkedin_needs_person` item with the task kind, the fixed code and the company (no name, no link); read marks work; a cancel is refused; an Admin's resume leaves it; it leaves with its contact", async () => {
    const co = await newCompany(w);
    const n1 = track(await seedContact(w, co.id, "a5n1", {}));
    const task = await queueBy(w.reviewer, { kind: "CONNECT", contact_id: n1.id });
    await hold(task.id);
    const res = await dev.needsPerson(task.id, "CHALLENGE_SHOWN");
    expect(res.status, res.text).toBe(200);
    expect(res.json).toEqual({ accepted: true });
    const key = `${NEEDS}:${task.id}`;
    const row = await dbTask(h, org(), task.id);
    expect(row).toMatchObject({ state: "NEEDS_PERSON", needs_person_code: "CHALLENGE_SHOWN" });
    expect(body(await lk(w.admin).settings(), 200, LinkedinSettingsView), "the companion stopped, the organization is paused").toMatchObject({ paused: true, pause_reason: "NEEDS_PERSON" });

    for (const [role, c] of people()) {
      const { list, text, raw } = await bell(c);
      const item = linkedinBellItems(list).find((i) => i.key === key);
      expect(item, `${role}: the item is in the bell`).toMatchObject({ kind: NEEDS, task_id: task.id, task_kind: "CONNECT", code: "CHALLENGE_SHOWN", company: { id: co.id, name: co.name }, actor: null, read: false });
      expect(Object.keys(raw.find((i) => i.key === key) as object).sort(), `${role}: company, task and code only (the raw item)`).toEqual(["actor", "at", "code", "company", "key", "kind", "read", "task_id", "task_kind"]);
      expect(same((item as { at: string }).at, row.finished_at), `${role}: at is the time the task ended`).toBe(true);
      expect(leaksIn(text, [...needles(), n1.id]), `${role}: no name, link or contact id`).toEqual([]);
    }
    await expectBellMatchesTable("a task needs a person");

    // read marks through the real guard (the eleventh kind), per person, a repeat is harmless
    const u = (await bell(w.researcher)).list.unread_count;
    expect((await markRead(w.researcher, [key])).unread_count).toBe(u - 1);
    const again = await markReadRaw(w.researcher, [key]);
    expect(again.status, again.text).toBe(200);
    expect(NotificationReadResult.parse(again.json).unread_count).toBe(u - 1);
    expect(await markRows(w.researcher.user.id, [key])).toHaveLength(1);
    expect((await itemOf(w.reviewer, key)).read, "the Reviewer has not read it").toBe(false);
    const ur = await unreadOf(w.reviewer);
    expect((await markRead(w.reviewer, [key])).unread_count, "now the Reviewer has read it too").toBe(ur - 1);

    // a finished task cannot be cancelled and the Admin's resume does not clear the item
    expectError(await lk(w.reviewer).cancel(task.id), 409, "CONFLICT", LINKEDIN_TASK_FINAL_MESSAGE);
    expect(await dbTask(h, org(), task.id)).toMatchObject({ state: "NEEDS_PERSON" });
    await resume();
    for (const [role, c] of people()) expect(linkedinBellKeys((await bell(c)).list), `${role}: still listed after the resume`).toContain(key);

    // it leaves with its contact (the task is removed with it)
    const removed = await lk(w.reviewer).removeContact(n1.id);
    expect(removed.status, removed.text).toBe(200);
    expect(await dbTasks(h, org(), `&id=eq.${task.id}`), "the task went with the contact").toEqual([]);
    for (const [role, c] of people()) expect(linkedinBellKeys((await bell(c)).list), `${role}: the contact is gone, so is the item`).not.toContain(key);
    await expectBellMatchesTable("the contact of a needs-person task was removed");
  }, T);

  it("E04-a6 a message that ends NEEDS_PERSON / DELIVERY_UNKNOWN is an item too; the other organization's own items never reach this bell and the reverse; another organization's key is the same 404 as an unknown key, audited in the caller's organization only", async () => {
    const kit = await messageKit(w, "a6m");
    track(kit.contact);
    texts.push(kit.text, kit.hash);
    const task = await queueBy(w.reviewer, { kind: "MESSAGE", contact_id: kit.contact.id, draft_id: kit.draftId });
    expect(task.state).toBe("QUEUED");
    await hold(task.id);
    expect((await dev.needsPerson(task.id, "DELIVERY_UNKNOWN")).status).toBe(200);
    await resume();
    const key = `${NEEDS}:${task.id}`;
    for (const [role, c] of people()) {
      expect(await itemOf(c, key), role).toMatchObject({ kind: NEEDS, task_kind: "MESSAGE", code: "DELIVERY_UNKNOWN", company: { id: kit.companyId }, actor: null });
    }
    await expectBellMatchesTable("a message whose delivery is unknown");

    // the other organization: its two items are its own
    const o = await ensureOther();
    const bOracle = await expectedLinkedinBellKeys(h, other.org.id);
    expect(bOracle, "the other organization has exactly its two items").toEqual([o.acceptedKey, o.needsKey].sort());
    const b = await bell(other.admin);
    expect(linkedinBellKeys(b.list), "its Admin sees both").toEqual(bOracle);
    expect(leaksIn(b.text, [...needles(), kit.companyId, task.id, k1.id]), "and nothing of the main organization").toEqual([]);
    for (const [role, c] of people()) {
      const mine = await bell(c);
      expect(linkedinBellKeys(mine.list).filter((k) => bOracle.includes(k)), `${role}: none of the other organization's keys`).toEqual([]);
      expect(leaksIn(mine.text, o.strings), `${role}: no name, company or id of the other organization`).toEqual([]);
    }
    await expectBellMatchesTable("with another organization's items beside it");

    // a key of the other organization: the same 404 as an unknown uuid, audited here, nothing written
    const marksOther = (await dbReadMarks(h, other.org.id)).length;
    const marksMine = (await dbReadMarks(h, org())).length;
    const foreign = [o.acceptedKey, o.needsKey];
    for (const key2 of foreign) {
      const kind = key2.split(":")[0];
      const real = await markReadRaw(w.reviewer, [key2]);
      expectCrossOrgDenied(real, await markReadRaw(w.reviewer, [`${kind}:${NO_SUCH_UUID}`]));
      expect(real.text, "the answer does not repeat the id").not.toContain(key2.split(":")[1]);
    }
    const denied = (await audit(org(), "CROSS_ORG_ACCESS_DENIED")).filter((r) => foreign.includes(String(r.target_id)));
    expect(denied.map((r) => r.target_id).sort(), "one alarm per foreign key").toEqual([...foreign].sort());
    for (const r of denied) expect([r.target_type, r.actor]).toEqual(["notification", w.reviewer.user.id]);
    expect((await dbReadMarks(h, other.org.id)).length, "nothing was written in the other organization").toBe(marksOther);
    expect((await dbReadMarks(h, org())).length, "nothing was written here").toBe(marksMine);
    // and the other way round, for the task kind
    const ours = `${NEEDS}:${task.id}`;
    expectCrossOrgDenied(await markReadRaw(other.admin, [ours]), await markReadRaw(other.admin, [`${NEEDS}:${NO_SUCH_UUID}`]));
    expect((await audit(other.org.id, "CROSS_ORG_ACCESS_DENIED")).filter((r) => r.target_id === ours).length, "audited in the other organization").toBe(1);
    expect((await audit(org(), "CROSS_ORG_ACCESS_DENIED")).filter((r) => r.target_id === ours), "and not in this one").toEqual([]);
    // the other organization's own marking works (its own keys, the real guard)
    const ub = await unreadOf(other.admin);
    expect(ub, "both of its items are unread").toBeGreaterThanOrEqual(2);
    expect((await markRead(other.admin, [o.acceptedKey, o.needsKey])).unread_count).toBe(ub - 2);
  }, T);

  // ===================================================================================================================
  // b. The Home numbers
  // ===================================================================================================================
  it("E04-b1 the Home numbers after a known sequence: companies once however many contacts, connected, waiting (QUEUED + WAITING_FOR_CONNECTION, never a claimed task), needs a person, delivered today; every step against the hand count AND the oracle", async () => {
    const n0 = await homeOf(w.admin);
    expect(n0, "the starting point is the table").toEqual(await expectedHome(h, org()));
    expect(n0).toMatchObject({ enabled: true, paused: false, kill_switch: false });
    let cur: LinkedinHomeNumbers = n0;
    /** One step: the numbers moved by exactly `delta` (and the switches by `flags`), and still equal the table. */
    const step = async (label: string, delta: Partial<Record<CountKey, number>>, flags: Partial<Pick<LinkedinHomeNumbers, "enabled" | "paused" | "kill_switch">> = {}): Promise<void> => {
      const next = await homeOf(w.admin);
      const want: LinkedinHomeNumbers = { ...cur, ...flags };
      for (const k of COUNT_KEYS) want[k] = cur[k] + (delta[k] ?? 0);
      expect(next, label).toEqual(want);
      expect(next, `${label}: equal to the table`).toEqual(await expectedHome(h, org()));
      cur = next;
    };
    const pending = { state: "REQUEST_PENDING", requestAgoMs: HOUR, checkedAgoMs: MINUTE } as const;

    // requested: two contacts of one company count once
    const X = await newCompany(w);
    const Y = await newCompany(w);
    const x1 = track(await seedContact(w, X.id, "b1x1", pending));
    const x2 = track(await seedContact(w, X.id, "b1x2", pending));
    await step("two contacts of one company have a request out: one company", { requested_companies: 1 });
    const y1 = track(await seedContact(w, Y.id, "b1y1", pending));
    await step("a second company", { requested_companies: 1 });

    // connected: again once per company
    expect(body(await lk(w.reviewer).setConnection(x1.id, "CONNECTED"), 200, ContactView).connection_state).toBe("CONNECTED");
    await step("one contact of company X accepted", { connected_companies: 1 });
    expect(body(await lk(w.reviewer).setConnection(x2.id, "CONNECTED"), 200, ContactView).connection_state).toBe("CONNECTED");
    await step("the second contact of company X accepted: still one company", {});
    const Z = await newCompany(w);
    track(await seedContact(w, Z.id, "b1z1", { state: "CONNECTED" }));
    await step("a connected contact that was never asked (no request date) is connected, not requested", { connected_companies: 1 });

    // waiting: a QUEUED message, a WAITING message, a QUEUED connection request
    const dX = await seedDraftOn(w, X.id, { state: "APPROVED" });
    const textX = await draftTextOf(h, org(), dX);
    texts.push(textX, sha256(textX));
    const msgX = await queueBy(w.reviewer, { kind: "MESSAGE", contact_id: x1.id, draft_id: dX });
    expect(msgX.state).toBe("QUEUED");
    await step("a message for a connected contact is queued", { waiting_tasks: 1 });
    const dY = await seedDraftOn(w, Y.id, { state: "APPROVED" });
    texts.push(await draftTextOf(h, org(), dY));
    const msgY = await queueBy(w.reviewer, { kind: "MESSAGE", contact_id: y1.id, draft_id: dY });
    expect(msgY.state).toBe("WAITING_FOR_CONNECTION");
    await step("a message for a pending contact waits: counted as waiting", { waiting_tasks: 1 });
    const W = await newCompany(w);
    const w1 = track(await seedContact(w, W.id, "b1w1", {}));
    const conW = await queueBy(w.reviewer, { kind: "CONNECT", contact_id: w1.id });
    await step("a connection request is queued: waiting, and not yet requested", { waiting_tasks: 1 });

    // a claimed task is not waiting; the request going out makes the company requested
    await hold(conW.id);
    await step("a task a device holds is not waiting", { waiting_tasks: -1 });
    expect((await dev.done(conW.id, "REQUESTED")).status).toBe(200);
    await step("the request went out: company W is requested", { requested_companies: 1 });

    // needs a person (and the pause shows)
    const V = await newCompany(w);
    const v1 = track(await seedContact(w, V.id, "b1v1", {}));
    const conV = await queueBy(w.reviewer, { kind: "CONNECT", contact_id: v1.id });
    await step("another connection request is queued", { waiting_tasks: 1 });
    await hold(conV.id);
    await step("and held", { waiting_tasks: -1 });
    expect((await dev.needsPerson(conV.id, "LOGIN_NEEDED")).status).toBe(200);
    await step("the device stopped: one task needs a person and the organization is paused", { needs_person_tasks: 1 }, { paused: true });
    await resume();
    await step("an Admin resumed: paused again false, the task still needs a person", {}, { paused: false });

    // delivered today
    await hold(msgX.id);
    await step("the queued message is held", { waiting_tasks: -1 });
    const done = await dev.done(msgX.id, "DELIVERED", sha256(textX));
    expect(done.status, done.text).toBe(200);
    await step("the message was delivered today", { delivered_today: 1 });
    expect((await dbContact(h, org(), x1.id)).connection_state).toBe("CONNECTED");

    const change = Object.fromEntries(COUNT_KEYS.map((k) => [k, cur[k] - n0[k]]));
    expect(change, "the hand count of the whole sequence: companies X, Y and W requested; X and Z connected; the message of Y waits; one needs a person; one delivered").toEqual({
      requested_companies: 3, connected_companies: 2, waiting_tasks: 1, needs_person_tasks: 1, delivered_today: 1,
    });
    await expectBellMatchesTable("after the sequence");
  }, T);

  it("E04-b2 the numbers are identical for every role, hold no name or link, never count another organization's rows, and the other organization's own numbers are its own", async () => {
    const o = await ensureOther();
    const seen: string[] = [];
    for (const [role, c] of people()) {
      const res = await summaryRaw(c);
      expect(res.status, `${role}: ${res.text.slice(0, 200)}`).toBe(200);
      const parsed = DashboardSummary.parse(res.json);
      expect(parsed.linkedin, `${role}: the numbers are there`).toBeDefined();
      const rawLinkedin = (res.json as { linkedin?: Record<string, unknown> }).linkedin;
      expect(Object.keys(rawLinkedin as object).sort(), `${role}: the switches and the five counts, nothing else (the raw object)`).toEqual(SUMMARY_KEYS);
      seen.push(JSON.stringify(parsed.linkedin));
      expect(leaksIn(res.text, [...needles(), ...o.strings]), `${role}: no name or link of any person, no name or id of the other organization, anywhere in the summary`).toEqual([]);
    }
    expect(new Set(seen).size, "the same for every role").toBe(1);
    const mine = await homeOf(w.admin);
    expect(mine).toEqual(await expectedHome(h, org()));

    // the other organization: its own rows, counted once
    const b = await homeOf(other.admin);
    expect(b).toEqual({ enabled: false, paused: false, kill_switch: false, requested_companies: 1, connected_companies: 1, waiting_tasks: 1, needs_person_tasks: 1, delivered_today: 0 });
    expect(b).toEqual(await expectedHome(h, other.org.id));
    expect(b, "different from the main organization").not.toEqual(mine);
    // growing the other organization never moves ours, and ours never moves theirs
    const aBefore = JSON.stringify(await homeOf(w.admin));
    const bCo = await plainCompany(other, `QA-B-${h.runId}-more`);
    await seedContact(other, bCo.id, "b-more", { state: "REQUEST_PENDING", requestAgoMs: HOUR, checkedAgoMs: MINUTE });
    await seedContact(other, (await plainCompany(other, `QA-B-${h.runId}-more2`)).id, "b-more2", { state: "CONNECTED" });
    expect(JSON.stringify(await homeOf(w.admin)), "the main organization's numbers did not move").toBe(aBefore);
    const b2 = await homeOf(other.admin);
    expect(b2).toEqual({ ...b, requested_companies: 2, connected_companies: 2 });
    expect(b2).toEqual(await expectedHome(h, other.org.id));
  }, T);

  it("E04-b3 `delivered_today` is the calendar day of the settings time zone: a message finished ten minutes before the local midnight or two days ago is not today's; one finished ten minutes after it is", async () => {
    const dayStart = localDayStartMs(zone);
    const finish = async (tag: string, finishedAtMs: number): Promise<void> => {
      const kit = await messageKit(w, tag);
      track(kit.contact);
      texts.push(kit.text, kit.hash);
      const id = await seedTask(w, { kind: "MESSAGE", companyId: kit.companyId, contactId: kit.contact.id, draftId: kit.draftId, textHash: kit.hash, queuedBy: w.reviewer.user.id });
      await forceClaim(h, org(), id, devId(dev), { claimedAgoMs: Date.now() - finishedAtMs + 5 * MINUTE, leaseInMs: HOUR });
      await forceEndAt(h, org(), id, new Date(finishedAtMs).toISOString());
    };
    const n0 = await homeOf(w.admin);
    expect(await dbSettings(h, org()), "the settings time zone is the one the oracle reads").toMatchObject({ timezone: zone });
    // every message kit seeds its own company with a CONNECTED contact (a message can only go to a connected person), so each `finish` adds one connected company;
    // only `delivered_today` depends on the day of the finish time.
    await finish("b3a", dayStart - 10 * MINUTE);
    expect(await homeOf(w.admin), "yesterday, ten minutes before the local midnight").toEqual({ ...n0, connected_companies: n0.connected_companies + 1 });
    await finish("b3b", dayStart - 2 * DAY);
    expect(await homeOf(w.admin), "two days ago").toEqual({ ...n0, connected_companies: n0.connected_companies + 2 });
    await finish("b3c", dayStart + 10 * MINUTE);
    const n1 = await homeOf(w.admin);
    expect(n1, "ten minutes after the local midnight: today").toEqual({ ...n0, connected_companies: n0.connected_companies + 3, delivered_today: n0.delivered_today + 1 });
    expect(n1).toEqual(await expectedHome(h, org()));
  }, T);

  it("E04-b4 the kill switch shows `kill_switch: true` (switches independent of each other), empties `waiting_tasks`, changes no other number, and clears", async () => {
    const n0 = await homeOf(w.admin);
    expect(n0.waiting_tasks, "the message of company Y still waits").toBeGreaterThan(0);
    expect(body(await lk(w.admin).control("KILL"), 200, LinkedinSettingsView).kill_switch).toBe(true);
    for (const [role, c] of people()) {
      const n = await homeOf(c);
      expect(n, `${role}: stopped, and every waiting task was cancelled`).toEqual({ ...n0, kill_switch: true, waiting_tasks: 0 });
    }
    expect(await homeOf(w.admin)).toEqual(await expectedHome(h, org()));
    expect(body(await lk(w.admin).control("CLEAR_KILL"), 200, LinkedinSettingsView).kill_switch).toBe(false);
    expect(await homeOf(w.reviewer), "cleared: nothing comes back").toEqual({ ...n0, waiting_tasks: 0 });
    expect(await homeOf(w.reviewer)).toEqual(await expectedHome(h, org()));
  }, T);

  // ===================================================================================================================
  // d. UNKNOWN expiry (M5b-I20)
  // ===================================================================================================================
  it("E04-d1 at the next claim a contact UNKNOWN for longer than `request_expiry_days` returns to NOT_CONNECTED and its waiting tasks end CANCELLED; one UNKNOWN for less time is untouched; the setting is what counts; one audit row, counts only; the 90-day rule stays", async () => {
    // no pending or unknown contact is due for a check, so a claim has nothing to hand out and only sweeps
    for (const c of await dbContacts(h, org(), "&connection_state=in.(REQUEST_PENDING,UNKNOWN)")) await patchContactRow(h, org(), c.id, { connection_checked_at: isoAgo(HOUR) });
    /** A contact that became UNKNOWN `unknownForMs` ago (its request went out 40 days ago) with an approved message waiting for it. */
    const make = async (tag: string, unknownForMs: number) => {
      const co = await newCompany(w);
      const draft = await seedDraftOn(w, co.id, { state: "APPROVED" });
      texts.push(await draftTextOf(h, org(), draft));
      const c = track(await seedContact(w, co.id, tag, { state: "REQUEST_PENDING", requestAgoMs: 40 * DAY, changedAgoMs: unknownForMs + DAY, checkedAgoMs: HOUR }));
      const t = await queueBy(w.reviewer, { kind: "MESSAGE", contact_id: c.id, draft_id: draft });
      expect(t.state, `${tag}: the message waits for the pending contact`).toBe("WAITING_FOR_CONNECTION");
      await patchContactRow(h, org(), c.id, { connection_state: "UNKNOWN", connection_changed_at: isoAgo(unknownForMs), connection_checked_at: isoAgo(HOUR) });
      return { c, t, snap: await dbContact(h, org(), c.id) };
    };
    const old = await make("d1old", 25 * DAY);
    const over = await make("d1over", 21 * DAY + 2 * HOUR);
    const under = await make("d1under", 21 * DAY - 2 * HOUR);
    const young = await make("d1young", 5 * DAY);
    const all = [old, over, under, young];
    const expiredRows = async () => (await audit(org(), "LINKEDIN_CONNECTION_EXPIRED")).filter((r) => (r.details as { from?: string } | null)?.from === "UNKNOWN");
    const claimNothing = async (): Promise<void> => {
      const r = body(await dev.claimRaw(), 200, ClaimResponse);
      expect(r.task, `nothing is handed out (${JSON.stringify(r)})`).toBeNull();
    };

    // the Admin's setting counts: with 60 days nobody has waited long enough
    await enable(w.admin, zone, { limits: LOOSE, request_expiry_days: 60 });
    await claimNothing();
    for (const x of all) {
      expect(await dbContact(h, org(), x.c.id), "expiry 60: untouched").toMatchObject({ connection_state: "UNKNOWN" });
      expect((await dbTask(h, org(), x.t.id)).state).toBe("WAITING_FOR_CONNECTION");
    }
    expect(await expiredRows(), "no sweep row").toEqual([]);

    // with 21 days the two that are older than that go
    await enable(w.admin, zone, { limits: LOOSE, request_expiry_days: 21 });
    await claimNothing();
    for (const x of [old, over]) {
      const c = await dbContact(h, org(), x.c.id);
      expect(c.connection_state, "UNKNOWN for longer than the expiry: free again").toBe("NOT_CONNECTED");
      expect(near(c.connection_changed_at), "changed now").toBe(true);
      expect(c.last_request_at, "the request date stays: the 90-day rule").toBe(x.snap.last_request_at);
      expect(await dbTask(h, org(), x.t.id), "its waiting message ended").toMatchObject({ state: "CANCELLED", result_code: "NOT_ACCEPTED" });
      expect((await dbTask(h, org(), x.t.id)).finished_at).not.toBeNull();
      expect((await dbDraft(h, org(), (await dbTask(h, org(), x.t.id)).draft_id as string)).state, "the draft is untouched").toBe("APPROVED");
    }
    for (const x of [under, young]) {
      const c = await dbContact(h, org(), x.c.id);
      expect(c, "UNKNOWN for less time than the expiry (a request of 40 days ago does not matter)").toMatchObject({ connection_state: "UNKNOWN", connection_changed_at: x.snap.connection_changed_at, last_request_at: x.snap.last_request_at });
      expect((await dbTask(h, org(), x.t.id)).state).toBe("WAITING_FOR_CONNECTION");
    }
    const rows = await expiredRows();
    expect(rows, "ONE row for the sweep").toHaveLength(1);
    expect(rows[0].details).toEqual({ from: "UNKNOWN", to: "NOT_CONNECTED", count: 2, cancelled_tasks: 2, by: "server" });
    expect([rows[0].actor, rows[0].target_id, rows[0].target_type], "the server's act, no target").toEqual([null, null, null]);
    expect(leaksIn(rows[0], [...needles(), ...all.flatMap((x) => [x.c.id, x.t.id, x.c.companyId])]), "no contact, task or company id, no name, no link").toEqual([]);
    const cancelled = (await audit(org(), "LINKEDIN_TASK_CANCELLED")).filter((r) => [old.t.id, over.t.id].includes(String(r.target_id)));
    expect(cancelled, "a sweep writes its one row, not one per task").toEqual([]);
    await claimNothing();
    expect((await expiredRows()).length, "a second claim finds nothing more").toBe(1);
    expect(await dbContact(h, org(), under.c.id)).toMatchObject({ connection_state: "UNKNOWN" });

    // a person cannot ask again within 90 days of the last request, expired or not
    expectError(await lk(w.reviewer).queue({ kind: "CONNECT", contact_id: old.c.id }), 409, "CONFLICT", LINKEDIN_REREQUEST_BLOCKED_MESSAGE);
    expect((await dbContact(h, org(), old.c.id)).connection_state, "the refused request changed nothing").toBe("NOT_CONNECTED");
    await expectBellMatchesTable("after the unknown expiry");
    expect(leaksIn(await allAuditRows(h, org()), [...needles(), ...texts]), "no name, link or text in any audit row of the organization so far").toEqual([]);
  }, T);

  it("E04-d2 a check that again tells nothing keeps the time the contact BECAME unknown, and a contact a device is working on is left for the next claim", async () => {
    const co = await newCompany(w);
    const u = track(await seedContact(w, co.id, "d2u", { state: "UNKNOWN", changedAgoMs: 5 * DAY, requestAgoMs: 40 * DAY, checkedAgoMs: HOUR }));
    const became = (await dbContact(h, org(), u.id)).connection_changed_at;
    const check = async (): Promise<string> => {
      const id = await seedTask(w, { kind: "CHECK_CONNECTION", companyId: co.id, contactId: u.id });
      await hold(id);
      return id;
    };
    // a check that again says UNKNOWN: only the time of the check moves
    const c1 = await check();
    expect((await dev.done(c1, "UNKNOWN")).status).toBe(200);
    const after = await dbContact(h, org(), u.id);
    expect(after.connection_state).toBe("UNKNOWN");
    expect(after.connection_changed_at, "the time it became unknown is not renewed by a check").toBe(became);
    expect(near(after.connection_checked_at), "the check time is now").toBe(true);
    expect(body(await dev.claimRaw(), 200, ClaimResponse).task, "5 days is less than 21: untouched").toBeNull();
    expect((await dbContact(h, org(), u.id)).connection_state).toBe("UNKNOWN");

    // it became unknown 25 days ago; a device is working on a check of it right now: not touched at this claim
    await patchContactRow(h, org(), u.id, { connection_changed_at: isoAgo(25 * DAY) });
    const c2 = await check();
    const busy = body(await dev.claimRaw(), 200, ClaimResponse);
    expect(busy.task, "the device is busy").toBeNull();
    expect((await dbContact(h, org(), u.id)).connection_state, "a contact a device is working on is left for the next claim").toBe("UNKNOWN");
    expect((await dev.done(c2, "UNKNOWN")).status).toBe(200);
    expect((await dbContact(h, org(), u.id)).connection_state).toBe("UNKNOWN");
    // the next claim
    expect(body(await dev.claimRaw(), 200, ClaimResponse).task).toBeNull();
    const gone = await dbContact(h, org(), u.id);
    expect(gone.connection_state, "at the next claim it is free").toBe("NOT_CONNECTED");
    expect(near(gone.connection_changed_at)).toBe(true);
  }, T);

  // ===================================================================================================================
  // c. Offboarding (M5b-I24)
  // ===================================================================================================================
  it("E04-c1 an Admin removes a member who paired a device and queued tasks: the device is revoked at once, the QUEUED and WAITING tasks end CANCELLED / QUEUER_REMOVED, a CLAIMED task and everybody else's devices and tasks are left, ONE summary audit row with counts only, the removal is 204 and the member is out", async () => {
    const admin2 = await addUser(h, w.org, ["admin"]);
    const dev2 = await pairDevice(admin2, BASE, "QA leaver device");
    const devices0 = body(await lk(w.admin).devices(), 200, DeviceList).devices;
    expect(devices0.filter((d) => d.revoked_at === null).map((d) => d.id).sort(), "two active devices").toEqual([devId(dev), devId(dev2)].sort());
    expect(body(await dev2.heartbeat(), 200, HeartbeatResponse).state, "the new device works").toBe("ACTIVE");

    // what the leaver queued: a connection request (QUEUED), a message that waits, a message (QUEUED), and a connection request a device already holds (CLAIMED, by the leaver's own device)
    const q1co = await newCompany(w);
    const q1 = track(await seedContact(w, q1co.id, "c1a", {}));
    const t1 = await queueBy(admin2, { kind: "CONNECT", contact_id: q1.id });
    const kit2 = await messageKit(w, "c1b", { contact: { state: "REQUEST_PENDING", requestAgoMs: HOUR, checkedAgoMs: MINUTE } });
    const t2 = await queueBy(admin2, { kind: "MESSAGE", contact_id: kit2.contact.id, draft_id: kit2.draftId });
    const kit3 = await messageKit(w, "c1c");
    const t3 = await queueBy(admin2, { kind: "MESSAGE", contact_id: kit3.contact.id, draft_id: kit3.draftId });
    const q4co = await newCompany(w);
    const q4 = track(await seedContact(w, q4co.id, "c1d", {}));
    const t4 = await queueBy(admin2, { kind: "CONNECT", contact_id: q4.id });
    await forceClaim(h, org(), t4.id, devId(dev2), { claimedAgoMs: 2 * HOUR, leaseInMs: HOUR });
    // what other people queued
    const q5co = await newCompany(w);
    const q5 = track(await seedContact(w, q5co.id, "c1e", {}));
    const t5 = await queueBy(w.reviewer, { kind: "CONNECT", contact_id: q5.id });
    const kit6 = await messageKit(w, "c1f");
    const t6 = await queueBy(w.admin, { kind: "MESSAGE", contact_id: kit6.contact.id, draft_id: kit6.draftId });
    for (const kit of [kit2, kit3, kit6]) { track(kit.contact); texts.push(kit.text, kit.hash); }
    expect([t1.state, t2.state, t3.state, t4.state, t5.state, t6.state]).toEqual(["QUEUED", "WAITING_FOR_CONNECTION", "QUEUED", "QUEUED", "QUEUED", "QUEUED"]);
    expect(await dbTask(h, org(), t4.id)).toMatchObject({ state: "CLAIMED", device_id: devId(dev2) });
    const untouched = async (): Promise<string> => JSON.stringify([await dbTask(h, org(), t5.id), await dbTask(h, org(), t6.id), (await dbDevices(h, org())).find((d) => d.id === devId(dev))]);
    // two pairing codes nobody redeemed: the leaver's own, and the Admin's who stays (a used code is a finished act and is not touched)
    const openCodes = async (userId: string) => (await dbPairings(h, org())).filter((p) => p.created_by === userId && p.used_at === null);
    const usedCodes = async (userId: string) => (await dbPairings(h, org())).filter((p) => p.created_by === userId && p.used_at !== null);
    const adminOpen0 = (await openCodes(w.admin.user.id)).length;
    body(await lk(admin2).pairing(), 201, PairingCreated);
    body(await lk(w.admin).pairing(), 201, PairingCreated);
    expect(await openCodes(admin2.user.id), "the leaver has one code nobody used").toHaveLength(1);
    expect(await usedCodes(admin2.user.id), "and one that paired the device").toHaveLength(1);
    expect(await openCodes(w.admin.user.id)).toHaveLength(adminOpen0 + 1);
    const others0 = await untouched();
    const auditBefore = (await allAuditRows(h, org())).length;

    // the removal
    const del = await w.admin.app("DELETE", `/api/members/${admin2.user.id}`);
    expect(del.status, `the removal is still a plain 204 (${del.text.slice(0, 200)})`).toBe(204);

    // the leaver's tasks
    for (const t of [t1, t2, t3]) {
      const row = await dbTask(h, org(), t.id);
      expect(row, `${t.kind} ${t.id}: cancelled because its person was removed`).toMatchObject({ state: "CANCELLED", result_code: "QUEUER_REMOVED", device_id: null });
      expect(row.finished_at).not.toBeNull();
    }
    expect(await dbTask(h, org(), t4.id), "a task a device holds is left alone").toMatchObject({ state: "CLAIMED", device_id: devId(dev2) });
    expect((await dbTask(h, org(), t4.id)).lease_expires_at).not.toBeNull();
    expect((await dbContact(h, org(), q1.id)).connection_state, "the cancelled connection request freed its contact").toBe("NOT_CONNECTED");
    expect((await dbContact(h, org(), q4.id)).connection_state, "the held request still waits for the device").toBe("REQUEST_QUEUED");
    expect((await dbContact(h, org(), kit2.contact.id)).connection_state, "the pending request is not touched").toBe("REQUEST_PENDING");
    expect((await dbContact(h, org(), kit3.contact.id)).connection_state).toBe("CONNECTED");
    expect((await dbDraft(h, org(), kit3.draftId)).state, "the draft is untouched").toBe("APPROVED");
    const finished = body(await lk(w.reviewer).tasks("finished"), 200, TaskList).items.filter((i) => [t1.id, t2.id, t3.id].includes(i.id));
    expect(finished.map((i) => [i.state, i.result_code]), "the task list says why").toEqual([["CANCELLED", "QUEUER_REMOVED"], ["CANCELLED", "QUEUER_REMOVED"], ["CANCELLED", "QUEUER_REMOVED"]]);
    // everybody else's
    expect(await untouched(), "the other people's tasks and the other device are as they were").toBe(others0);

    // the device
    const devices1 = body(await lk(w.admin).devices(), 200, DeviceList).devices;
    expect(devices1.find((d) => d.id === devId(dev2))?.revoked_at, "the leaver's device is revoked").not.toBeNull();
    expect(devices1.find((d) => d.id === devId(dev))?.revoked_at, "the other device is not").toBeNull();
    expect(body(await lk(w.admin).settings(), 200, LinkedinSettingsView).devices, "one active device left").toBe(1);
    expectError(await dev2.heartbeat(), 401, "UNAUTHENTICATED", LINKEDIN_DEVICE_UNKNOWN_MESSAGE);
    expectError(await dev2.claimRaw(), 401, "UNAUTHENTICATED", LINKEDIN_DEVICE_UNKNOWN_MESSAGE);
    expectError(await dev2.done(t4.id, "REQUESTED"), 401, "UNAUTHENTICATED", LINKEDIN_DEVICE_UNKNOWN_MESSAGE);
    expect(await dbTask(h, org(), t4.id), "the revoked device's late result changed nothing").toMatchObject({ state: "CLAIMED" });
    expect(body(await dev.heartbeat(), 200, HeartbeatResponse).state, "the other device still works").toBe("ACTIVE");

    // the member
    for (const path of ["/api/me", "/api/linkedin/settings", "/api/notifications"]) {
      const res = await admin2.app("GET", path);
      expect([401, 403, 404], `the removed member cannot use ${path} (HTTP ${res.status})`).toContain(res.status);
    }

    // the audit trail: ONE summary row with counts only
    const rows = await audit(org(), "LINKEDIN_MEMBER_OFFBOARDED");
    expect(rows, "one summary row").toHaveLength(1);
    expect(rows[0].details, "counts only").toEqual({ devices_revoked: 1, tasks_cancelled: 3, pairings_expired: 1 });
    expect(await openCodes(admin2.user.id), "the leaver's unused pairing code is gone: it can pair nothing").toEqual([]);
    expect(await usedCodes(admin2.user.id), "the code that paired the device is a finished act and stays").toHaveLength(1);
    expect(await openCodes(w.admin.user.id), "the Admin who stays keeps the code nobody used").toHaveLength(adminOpen0 + 1);
    expect([rows[0].actor, rows[0].target_id, rows[0].target_type], "done by the Admin who removed the member, no target").toEqual([w.admin.user.id, null, null]);
    expect(leaksIn(rows[0], [t1.id, t2.id, t3.id, t4.id, q1.id, q4.id, kit2.contact.id, kit3.contact.id, devId(dev2), admin2.user.id, ...needles()]), "no task, contact, device or person id, no name, no link").toEqual([]);
    expect((await audit(org(), "MEMBER_REMOVED")).filter((r) => r.target_id === admin2.user.id), "the removal itself is audited as before").toHaveLength(1);
    expect((await audit(org(), "LINKEDIN_TASK_CANCELLED")).filter((r) => [t1.id, t2.id, t3.id].includes(String(r.target_id))), "no row per cancelled task").toEqual([]);
    expect((await audit(org(), "LINKEDIN_DEVICE_REVOKED")).filter((r) => r.target_id === devId(dev2)), "no row per revoked device").toEqual([]);
    expect((await allAuditRows(h, org())).length, "the summary and the removal: two rows, nothing else").toBe(auditBefore + 2);
    expect(leaksIn(await allAuditRows(h, org()), [...needles(), ...texts]), "no name, link or text in any audit row").toEqual([]);

    // "queue it again" is possible: the cancel freed the draft
    expect((await queueBy(w.reviewer, { kind: "MESSAGE", contact_id: kit3.contact.id, draft_id: kit3.draftId })).state).toBe("QUEUED");
  }, T);

  it("E04-c2 removing a member who paired nothing and queued nothing changes nothing on the LinkedIn side and writes no LinkedIn audit row", async () => {
    const snapshot = async (): Promise<string> => JSON.stringify([await dbTasks(h, org()), await dbDevices(h, org()), await dbContacts(h, org()), await dbSettings(h, org())]);
    const s0 = await snapshot();
    const offboarded = (await audit(org(), "LINKEDIN_MEMBER_OFFBOARDED")).length;
    const removed = (await audit(org(), "MEMBER_REMOVED")).length;
    const del = await w.admin.app("DELETE", `/api/members/${w.researcher.user.id}`);
    expect(del.status, `a plain 204 (${del.text.slice(0, 200)})`).toBe(204);
    expect(await snapshot(), "no task, device, contact or setting changed").toBe(s0);
    expect((await audit(org(), "LINKEDIN_MEMBER_OFFBOARDED")).length, "an empty summary row is never written").toBe(offboarded);
    expect((await audit(org(), "MEMBER_REMOVED")).length, "the removal is audited").toBe(removed + 1);
    const res = await w.researcher.app("GET", "/api/me");
    expect([401, 404], `the removed member is out (HTTP ${res.status})`).toContain(res.status);
  }, T);

  it("E04-c3 a second removal of the same member is a plain 404 and writes nothing on the LinkedIn side", async () => {
    const offboarded = (await audit(org(), "LINKEDIN_MEMBER_OFFBOARDED")).length;
    const tasks0 = JSON.stringify(await dbTasks(h, org()));
    const res = await w.admin.app("DELETE", `/api/members/${w.researcher.user.id}`);
    expect(res.status, res.text.slice(0, 200)).toBe(404);
    expect((await audit(org(), "LINKEDIN_MEMBER_OFFBOARDED")).length).toBe(offboarded);
    expect(JSON.stringify(await dbTasks(h, org()))).toBe(tasks0);
  }, T);
});
