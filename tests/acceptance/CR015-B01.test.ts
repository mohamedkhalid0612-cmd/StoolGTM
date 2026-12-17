/**
 * CR015-B01: the bell shows a follow-up reminder (`follow_up_due`) for a sent message whose follow-up date has arrived and that has no outcome yet
 * (CR-015 phase B; kickoff decision 7 and "Phase B design" items 1 and 2; lib/contracts/notifications.ts; milestone-05b-outreach).
 *
 * Live, route level, against the development database and the phase B build. Messages are marked sent, given an outcome, a date or no date ONLY through the real routes
 * (POST /api/drafts/[id]/sent, PUT /api/outreach/[id]/outcome, PUT /api/outreach/[id]/follow-up); EXPORTED drafts are seeded through the guarded helpers. The expected set of
 * reminders is also counted HERE from the tables with the secret key (tests/support/cr015.ts, `expectedReminders`; never the product's own functions).
 *
 * What is proved:
 *  (a) a message marked sent with `follow_up_on` = the server's UTC day is ONE `follow_up_due` item, key `follow_up_due:<outreach id>`, at = that date at UTC midnight, actor null,
 *      the company name, the channel and the date, unread, and counted in `unread_count`; a company with two due messages gives two items;
 *  (b) a future date (also tomorrow), an outcome (REPLIED, MEETING, BOUNCED, NO_REPLY), a cleared date and no date at all are NOT listed;
 *  (c) setting an outcome, or clearing the date, through the routes takes the item away (and an outcome taken back brings it back);
 *  (d) every role sees the same reminders, and another organization never does (and sees only its own);
 *  (e) POST /api/notifications/read with the new key works for every role (so the database guard, migration 20261215050000, accepts the tenth kind: a refusal would be a
 *      server error), the item then reads as read and the unread count drops; read-all clears it too; read state is per person;
 *  (f) the key of ANOTHER organization's message is 404 with the same body as an unknown uuid, audited CROSS_ORG_ACCESS_DENIED in the caller's organization only, nothing written;
 *  (g) the bell, GET /api/outreach?filter=due and GET /api/dashboard/summary `outreach.follow_ups_due` agree on one set (equal to the table count);
 *  (h) a date moved from today to tomorrow makes the item leave (and back again), and a message due today whose read mark exists stays read.
 *
 * NOT possible live, and not faked: a due message OLDER THAN THE BELL'S 30-DAY WINDOW (it would show on the Due filter and the Home card but not in the bell). A follow-up date can
 * not be in the past (the routes refuse it, 400), so no message can get one through the product; the offline file lib/server/cr015-bell-api.test.ts covers it with a movable clock.
 * Likewise "a date moved LATER while still due" needs an earlier date first: it is covered by the one fixture case at the end (labelled there), which writes a past date INSIDE the
 * window straight into the table with the secret key, the way CR015-A06 writes an outcome. That case is the only place a row is changed without a route.
 *
 * Needs the app as a MOCK-AI production build of the phase B code (AI_PROVIDER=mock STOOL_ALLOW_DEV_PROVIDERS=1 RUN_DISPATCHER=inprocess), the migrations 20261215010000,
 * 20261215030000 and 20261215050000 applied. Skipped (never passed) until APP_BASE_URL and M5_READY=1 are set.
 *
 * Test name -> requirement / test ID
 *   "CR015-B01 (a) ... (h)"   C15-B01   kickoff decision 7, FR-OUT-1 (follow-up), AC68 (bell isolation)
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { NotificationList } from "../../lib/contracts/notifications";
import { expectCrossOrgDenied } from "../support/assertions";
import { announceSkip, appBase, live } from "../support/env";
import { createHarness, type Harness, type TestClient } from "../support/supabase";
import { makeM5World, type M5World } from "../support/m5";
import {
  NO_SUCH_UUID, addDaysIso, bellList, bellRaw, cr015SkipReason, dbCursors, dbOutreachById, dbReadMarks, expectedNumbers, expectedReminders, followUpKey, getSummary, inBatches, listOutreach,
  markRead, markReadRaw, markSent, readAll, remindersOf, seedExportedOn, seedSent, setFollowUp, setFollowUpRaw, setOutcome, uniqueName, utcToday,
  type FollowUpDueItem, type SentSeed,
} from "../support/cr015";

const skip = cr015SkipReason(true);
announceSkip("CR015-B01", skip);

const sorted = (a: readonly string[]): string[] => [...a].sort();
const idsOf = (items: readonly FollowUpDueItem[]): string[] => items.map((i) => i.outreach_id);
/** The unread follow-up reminders of a bell answer. Since CR-018 F3 a MEETING outcome is ALSO a `meeting_booked` item, so `unread_count` can hold more than the reminders. */
const unreadReminders = (l: NotificationList): number => remindersOf(l).filter((i) => !i.read).length;
const midnight = (date: string): string => `${date}T00:00:00.000Z`;

describe.skipIf(!!skip)("CR015-B01: the bell's follow-up reminders", () => {
  let h: Harness;
  let w: M5World;
  let other: M5World;
  let today: string;
  let otherDue: SentSeed;
  let otherLater: SentSeed;
  /** the messages the cases below build on, by name */
  const m: Record<string, SentSeed> = {};

  const roles = (): [string, TestClient][] => [["admin", w.admin], ["reviewer", w.reviewer], ["researcher", w.researcher], ["two-role", w.both]];
  /** The outreach ids of the reminders in one person's bell. */
  const bellIds = async (c: TestClient): Promise<string[]> => idsOf(remindersOf(await bellList(c)));
  const dueListIds = async (c: TestClient): Promise<string[]> => (await listOutreach(c, "due")).items.map((i) => i.id);
  const summaryDue = async (c: TestClient): Promise<number | undefined> => (await getSummary(c)).outreach?.follow_ups_due;
  /** The bell's own rules, whatever the case: the count is the unread items, the newest `at` is first, nothing is cut off by the page. */
  const expectBellConsistent = (l: NotificationList, label: string): void => {
    expect(l.notifications.length, `${label}: fewer than one page, so nothing is cut off`).toBeLessThan(50);
    expect(l.unread_count, `${label}: unread_count is the number of unread items`).toBe(l.notifications.filter((i) => !i.read).length);
    const at = l.notifications.map((i) => Date.parse(i.at));
    expect(at, `${label}: newest first`).toEqual([...at].sort((a, b) => b - a));
  };
  /** Bell, Due list and Home card for one person, against the table count. */
  const agree = async (label: string): Promise<string[]> => {
    const want = sorted((await expectedReminders(h, w.org.id)).map((r) => r.id));
    const nums = await expectedNumbers(h, w.org.id);
    expect(nums.follow_ups_due, `${label}: the table count (no due message is older than the window)`).toBe(want.length);
    for (const [role, c] of [["reviewer", w.reviewer], ["researcher", w.researcher]] as [string, TestClient][]) {
      const bell = await bellList(c);
      expectBellConsistent(bell, `${label}, ${role}`);
      expect(sorted(idsOf(remindersOf(bell))), `${label}: the bell (${role}) equals the table`).toEqual(want);
      const due = await listOutreach(c, "due");
      expect(sorted(due.items.map((i) => i.id)), `${label}: the Due filter (${role}) equals the table`).toEqual(want);
      expect(due.counts.due, `${label}: the Due count (${role})`).toBe(want.length);
      expect(await summaryDue(c), `${label}: Home follow_ups_due (${role})`).toBe(want.length);
    }
    return want;
  };

  beforeAll(async () => {
    h = createHarness(live!, { appBase });
    w = await makeM5World(h, "c15b01", { offer: false });
    other = await makeM5World(h, "c15b01b", { offer: false });
    today = utcToday();
    // the other organization has one reminder of its own and one that is not due; its names carry a marker that must never appear in this organization's answers
    otherDue = await seedSent(other, { name: uniqueName("B01 OtherOrgSecret Due"), channel: "email", follow_up_on: today });
    otherLater = await seedSent(other, { name: uniqueName("B01 OtherOrgSecret Later"), channel: "linkedin", follow_up_on: addDaysIso(today, 3) });
  }, 600_000);
  afterAll(async () => { await h?.cleanup(); }, 300_000);

  it("CR015-B01 setup control: before any message is marked sent the organization's bell is empty for every role; the other organization has exactly its own due reminder", async () => {
    for (const [role, c] of roles()) {
      const l = await bellList(c);
      expect(l.notifications, `${role}: nothing in the bell yet (so the counts below are exact)`).toEqual([]);
      expect(l.unread_count, role).toBe(0);
    }
    const b = await bellList(other.admin);
    expect(idsOf(remindersOf(b)), "the due message is listed, the one dated in three days is not").toEqual([otherDue.msg.id]);
    expect(b.unread_count).toBe(1);
    expect(await expectedReminders(h, other.org.id)).toMatchObject([{ id: otherDue.msg.id, company_name: otherDue.name, channel: "email", follow_up_on: today }]);
  }, 180_000);

  // ---------------------------------------------------------------------------------------------------------------------
  it("CR015-B01 (a): a message marked sent with a follow-up date of today is ONE follow_up_due item with the key, time, company, channel and date the contract says; it is unread and counted", async () => {
    m.main = await seedSent(w, { name: uniqueName("B01 Due Today"), channel: "email", follow_up_on: today });
    const res = await bellRaw(w.reviewer, "?limit=50");
    expect(res.status, `the bell answers 200 (${res.text.slice(0, 200)})`).toBe(200);
    const list = NotificationList.parse(res.json);
    expect(list.notifications, "one message, one item, nothing else in the bell").toHaveLength(1);
    expect(list.unread_count).toBe(1);
    expect(list.window_days).toBe(30);
    // the raw item, so that a field the contract would strip still fails the case
    const raw = (res.json as { notifications: unknown[] }).notifications[0];
    expect(raw).toEqual({
      key: `follow_up_due:${m.main.msg.id}`, kind: "follow_up_due", at: midnight(today), read: false, actor: null,
      company: { id: m.main.companyId, name: m.main.name }, outreach_id: m.main.msg.id, channel: "email", follow_up_on: today,
    });
    expect(Date.parse(list.notifications[0].at), "at is the follow-up date at UTC midnight").toBe(Date.parse(`${today}T00:00:00Z`));
    // facts only: no person, no message text
    for (const secret of [w.reviewer.user.id, w.admin.user.id, m.main.draftId, "sent_by", "outcome_by", "A note about your Leeds site"]) expect(res.text, `the bell never carries ${secret}`).not.toContain(secret);
    // the oracle agrees
    expect(await expectedReminders(h, w.org.id)).toMatchObject([{ id: m.main.msg.id, company_id: m.main.companyId, company_name: m.main.name, channel: "email", follow_up_on: today }]);
  }, 300_000);

  it("CR015-B01 (a): a LinkedIn message gives its own item; a company with two due messages gives two items (one per message); unread_only, the page size and the cursor work with the new kind", async () => {
    m.linkedin = await seedSent(w, { name: uniqueName("B01 Due LinkedIn"), channel: "linkedin", follow_up_on: today });
    m.twiceA = await seedSent(w, { name: uniqueName("B01 Due Twice"), channel: "email", follow_up_on: today });
    const second = await seedExportedOn(w, m.twiceA.companyId, 2);
    const twiceB = await markSent(w.reviewer, second, { channel: "linkedin", follow_up_on: today });
    m.twiceB = { ...m.twiceA, draftId: second, msg: twiceB };
    const l = await bellList(w.reviewer);
    expectBellConsistent(l, "four reminders");
    const items = remindersOf(l);
    expect(sorted(idsOf(items))).toEqual(sorted([m.main.msg.id, m.linkedin.msg.id, m.twiceA.msg.id, twiceB.id]));
    expect(items.find((i) => i.outreach_id === m.linkedin.msg.id)).toMatchObject({ key: followUpKey(m.linkedin.msg.id), channel: "linkedin", company: { id: m.linkedin.companyId, name: m.linkedin.name }, follow_up_on: today, read: false, actor: null });
    const twice = items.filter((i) => i.company.id === m.twiceA.companyId);
    expect(twice.map((i) => [i.key, i.channel]).sort(), "two messages of one company are two items").toEqual([[followUpKey(m.twiceA.msg.id), "email"], [followUpKey(twiceB.id), "linkedin"]].sort());
    expect(new Set(items.map((i) => i.key)).size, "every key once").toBe(4);
    expect(l.unread_count).toBe(4);
    // unread_only keeps them
    expect(sorted(idsOf(remindersOf(await bellList(w.reviewer, "?limit=50&unread_only=true"))))).toEqual(sorted(idsOf(items)));
    // pages of two: the cursor carries on, no item twice, none lost
    const page1 = await bellList(w.reviewer, "?limit=2");
    expect(page1.notifications).toHaveLength(2);
    expect(page1.next_cursor).not.toBeNull();
    expect(page1.unread_count, "the count is for the whole window, not the page").toBe(4);
    const page2 = await bellList(w.reviewer, `?limit=2&cursor=${encodeURIComponent(page1.next_cursor!)}`);
    expect(page2.notifications).toHaveLength(2);
    expect(page2.next_cursor).toBeNull();
    expect(sorted([...page1.notifications, ...page2.notifications].map((i) => i.key))).toEqual(sorted(items.map((i) => i.key)));
  }, 300_000);

  // ---------------------------------------------------------------------------------------------------------------------
  it("CR015-B01 (b): a future date (also tomorrow), a date that was cleared, no date, and every outcome are NOT listed (set through the real routes); the Due filter and Home do not count them either", async () => {
    const before = sorted(await bellIds(w.reviewer));
    expect(before).toHaveLength(4);
    const dueBefore = sorted(await dueListIds(w.reviewer));
    const specs: { tag: string; follow_up_on?: string | null; then?: "REPLIED" | "MEETING" | "BOUNCED" | "NO_REPLY" | "clear" }[] = [
      { tag: "in three days", follow_up_on: addDaysIso(today, 3) },
      { tag: "tomorrow", follow_up_on: addDaysIso(today, 1) },
      { tag: "no date at all" },
      { tag: "explicit no reminder", follow_up_on: null },
      { tag: "date then REPLIED", follow_up_on: today, then: "REPLIED" },
      { tag: "date then MEETING", follow_up_on: today, then: "MEETING" },
      { tag: "date then BOUNCED", follow_up_on: today, then: "BOUNCED" },
      { tag: "date then NO_REPLY", follow_up_on: today, then: "NO_REPLY" },
      { tag: "date then cleared", follow_up_on: today, then: "clear" },
    ];
    const made = await inBatches(specs, async (s) => {
      const seed = await seedSent(w, { name: uniqueName(`B01 Not Due ${s.tag}`), follow_up_on: s.follow_up_on });
      if (s.then === "clear") await setFollowUp(w.reviewer, seed.msg.id, null);
      else if (s.then) await setOutcome(w.reviewer, seed.msg.id, s.then);
      return { s, seed };
    });
    // what each one is in the table (a control on the case itself)
    for (const { s, seed } of made) {
      const row = await dbOutreachById(h, w.org.id, seed.msg.id);
      const kept = s.then === "NO_REPLY" ? today : s.then === "clear" || s.then === "REPLIED" || s.then === "MEETING" || s.then === "BOUNCED" ? null : (s.follow_up_on ?? null);
      expect({ outcome: row.outcome, follow_up_on: row.follow_up_on }, s.tag).toEqual({ outcome: s.then && s.then !== "clear" ? s.then : null, follow_up_on: kept });
    }
    const notDue = made.map(({ seed }) => seed.msg.id);
    for (const [role, c] of roles()) {
      const l = await bellList(c);
      expectBellConsistent(l, role);
      expect(sorted(idsOf(remindersOf(l))), `${role}: the bell still shows only the four due messages`).toEqual(before);
      // reminders only: the MEETING message is a `meeting_booked` item since CR-018 F3 (checked below), never a reminder
      for (const id of notDue) expect(JSON.stringify(remindersOf(l)), `${role}: ${id} is not among the reminders`).not.toContain(id);
    }
    expect(sorted(await dueListIds(w.reviewer)), "the Due filter does not list them").toEqual(dueBefore);
    expect(await summaryDue(w.reviewer), "Home does not count them").toBe(4);
    expect((await expectedReminders(h, w.org.id)).map((r) => r.id).sort()).toEqual(before);
    // the ones with a date and no outcome are still on the Outreach page (not due yet), so the bell is not "missing" them by accident
    const all = (await listOutreach(w.reviewer)).items;
    for (const seed of [made[0].seed, made[1].seed]) expect(all.find((i) => i.id === seed.msg.id), "a future date is a real message that is not due yet").toMatchObject({ outcome: null, follow_up_due: false });
    // CR-018 F3: the MEETING message is a `meeting_booked` item in the bell (never a reminder). It is taken back here, so the later cases still see reminders only.
    const meeting = made.find(({ s }) => s.then === "MEETING")!.seed;
    expect((await bellList(w.reviewer)).notifications.some((i) => i.kind === "meeting_booked" && i.outreach_id === meeting.msg.id), "a MEETING outcome is a meeting_booked item").toBe(true);
    await setOutcome(w.reviewer, meeting.msg.id, null);
    expect((await bellList(w.reviewer)).notifications.filter((i) => i.kind === "meeting_booked"), "taken back, it leaves the bell").toEqual([]);
    expect(sorted(await bellIds(w.reviewer)), "taking the MEETING back does not bring a reminder back (the outcome cleared the date)").toEqual(before);
  }, 600_000);

  // ---------------------------------------------------------------------------------------------------------------------
  it("CR015-B01 (c): an outcome (REPLIED, MEETING, BOUNCED, NO_REPLY) or a cleared date, set through the routes, takes the reminder away and drops the unread count; taking a NO_REPLY back, or setting the date again, brings it back", async () => {
    const outcomes = ["REPLIED", "MEETING", "BOUNCED", "NO_REPLY"] as const;
    const made = await inBatches([...outcomes, "clear"] as const, (tag) => seedSent(w, { name: uniqueName(`B01 Leaves ${tag}`), follow_up_on: today }));
    const reviewer = w.reviewer;
    for (const [i, tag] of ([...outcomes, "clear"] as const).entries()) {
      const seed = made[i];
      const startBell = await bellList(reviewer);
      expect(idsOf(remindersOf(startBell)), `${tag}: the reminder is there before the change`).toContain(seed.msg.id);
      if (tag === "clear") await setFollowUp(reviewer, seed.msg.id, null);
      else await setOutcome(reviewer, seed.msg.id, tag);
      const after = await bellList(reviewer);
      expectBellConsistent(after, tag);
      expect(idsOf(remindersOf(after)), `${tag}: the reminder is gone`).not.toContain(seed.msg.id);
      expect(unreadReminders(after), `${tag}: the unread reminders dropped by one`).toBe(unreadReminders(startBell) - 1);
      if (tag === "MEETING") expect(after.notifications.some((i) => i.kind === "meeting_booked" && i.outreach_id === seed.msg.id), "MEETING: the message is a meeting_booked item now (CR-018 F3)").toBe(true);
      else expect(after.unread_count, `${tag}: the unread count dropped by one`).toBe(startBell.unread_count - 1);
      expect(await dueListIds(reviewer), `${tag}: also gone from the Due filter`).not.toContain(seed.msg.id);
      for (const [role, c] of roles()) expect(await bellIds(c), `${tag}: gone for ${role}`).not.toContain(seed.msg.id);
    }
    // NO_REPLY keeps the date: when the person takes the outcome back, the reminder is back, unread, at the same time
    const noReply = made[3];
    expect((await dbOutreachById(h, w.org.id, noReply.msg.id)).follow_up_on, "NO_REPLY kept the date").toBe(today);
    await setOutcome(reviewer, noReply.msg.id, null);
    const back = remindersOf(await bellList(reviewer)).find((i) => i.outreach_id === noReply.msg.id);
    expect(back, "the outcome was taken back: due again").toMatchObject({ key: followUpKey(noReply.msg.id), at: midnight(today), read: false, follow_up_on: today });
    // a cleared date comes back when a person sets a date that has arrived (today) again
    const cleared = made[4];
    await setFollowUp(reviewer, cleared.msg.id, today);
    expect(remindersOf(await bellList(reviewer)).find((i) => i.outreach_id === cleared.msg.id), "a date of today set again").toMatchObject({ at: midnight(today), follow_up_on: today, read: false });
    // REPLIED, MEETING and BOUNCED cleared the date, so taking the outcome back does not bring the reminder back
    for (const seed of made.slice(0, 3)) {
      await setOutcome(reviewer, seed.msg.id, null);
      expect(await bellIds(reviewer), "the date was cleared by the outcome and stays cleared").not.toContain(seed.msg.id);
      expect((await dbOutreachById(h, w.org.id, seed.msg.id)).follow_up_on).toBeNull();
    }
    // the table is the oracle for what is there now: the four of case (a) plus the two that came back
    expect(sorted(await bellIds(reviewer))).toEqual(sorted((await expectedReminders(h, w.org.id)).map((r) => r.id)));
    expect(await bellIds(reviewer)).toHaveLength(6);
  }, 600_000);

  // ---------------------------------------------------------------------------------------------------------------------
  it("CR015-B01 (d): every role (Admin, Reviewer, Researcher, two-role) sees the same reminders; another organization never sees them and sees only its own", async () => {
    const expected = await expectedReminders(h, w.org.id);
    expect(expected.length).toBeGreaterThanOrEqual(6);
    const want = sorted(expected.map((r) => r.id));
    for (const [role, c] of roles()) {
      const l = await bellList(c);
      expectBellConsistent(l, role);
      const items = remindersOf(l);
      expect(sorted(idsOf(items)), `${role}: the same set as the table`).toEqual(want);
      expect(l.unread_count, `${role}: nobody has read anything yet, so all are unread`).toBe(want.length);
      for (const e of expected) {
        expect(items.find((i) => i.outreach_id === e.id), `${role}: ${e.company_name}`).toEqual({
          key: followUpKey(e.id), kind: "follow_up_due", at: midnight(e.follow_up_on), read: false, actor: null, company: { id: e.company_id, name: e.company_name }, outreach_id: e.id,
          channel: e.channel, follow_up_on: e.follow_up_on,
        });
      }
    }
    // the other organization: its own reminder only, and nothing of this organization
    const mine = [...expected.map((e) => e.id), ...expected.map((e) => e.company_id), ...expected.map((e) => e.company_name)];
    for (const c of [other.admin, other.reviewer, other.researcher, other.both]) {
      const res = await bellRaw(c, "?limit=50");
      expect(res.status).toBe(200);
      const l = NotificationList.parse(res.json);
      expect(idsOf(remindersOf(l)), "the other organization sees its own due message only").toEqual([otherDue.msg.id]);
      for (const x of mine) expect(res.text, "nothing of the first organization").not.toContain(x);
    }
    const ours = await bellRaw(w.admin, "?limit=50");
    for (const x of [otherDue.msg.id, otherDue.companyId, otherDue.name, otherLater.msg.id, otherLater.name]) expect(ours.text, "nothing of the other organization").not.toContain(x);
  }, 300_000);

  // ---------------------------------------------------------------------------------------------------------------------
  it("CR015-B01 (e): marking a follow_up_due key as read works for every role (the database guard accepts the tenth kind), the item then reads as read, the unread count drops, and read-all clears the rest; read state is per person", async () => {
    const expected = await expectedReminders(h, w.org.id);
    const keys = expected.map((e) => followUpKey(e.id));
    const n = keys.length;
    expect(n).toBe(6);
    const rv = w.reviewer;
    const at = (k: string, items: FollowUpDueItem[]) => items.find((i) => i.key === k)!;
    // one key: HTTP 200 (a database refusal of the key would be a server error) and one stored mark with the item's own time
    const r1 = await markRead(rv, [keys[0]]);
    expect(r1, "unread count down by one, no read-all cursor yet").toEqual({ unread_count: n - 1, read_all_at: null });
    const marks = await dbReadMarks(h, w.org.id, rv.user.id);
    expect(marks.map((x) => x.event_key), "one mark stored, with the new key").toEqual([keys[0]]);
    const l1 = await bellList(rv);
    expect(Date.parse(marks[0].event_at), "the mark holds the item's time").toBe(Date.parse(at(keys[0], remindersOf(l1)).at));
    expect(at(keys[0], remindersOf(l1)).read).toBe(true);
    expect(remindersOf(l1).filter((i) => !i.read).map((i) => i.key).sort(), "the others stay unread").toEqual(keys.slice(1).sort());
    expect(l1.unread_count).toBe(n - 1);
    expect(idsOf(remindersOf(await bellList(rv, "?limit=50&unread_only=true"))), "unread_only leaves it out").not.toContain(expected[0].id);
    // read state is per person
    const adminBell = await bellList(w.admin);
    expect(adminBell.unread_count, "the Admin's bell is untouched").toBe(n);
    expect(at(keys[0], remindersOf(adminBell)).read).toBe(false);
    expect(await dbReadMarks(h, w.org.id, w.admin.user.id)).toEqual([]);
    // twice (also in one call): still one mark per key
    expect((await markRead(rv, [keys[0], keys[0]])).unread_count).toBe(n - 1);
    expect((await dbReadMarks(h, w.org.id, rv.user.id)).filter((x) => x.event_key === keys[0])).toHaveLength(1);
    // two keys in one call
    expect((await markRead(rv, [keys[1], keys[2]])).unread_count).toBe(n - 3);
    expect((await dbReadMarks(h, w.org.id, rv.user.id)).map((x) => x.event_key).sort()).toEqual(keys.slice(0, 3).sort());
    // every role may mark one
    const r = await markRead(w.researcher, [keys[3]]);
    expect(r.unread_count, "the Researcher's own count").toBe(n - 1);
    expect((await dbReadMarks(h, w.org.id, w.researcher.user.id)).map((x) => x.event_key)).toEqual([keys[3]]);
    expect((await markRead(w.both, [keys[4]])).unread_count, "the two-role person").toBe(n - 1);
    expect((await markRead(w.admin, [keys[5]])).unread_count, "the Admin").toBe(n - 1);
    // read-all clears the rest for the Reviewer and moves their cursor; the others are untouched
    const t0 = Date.now();
    const all = await readAll(rv);
    expect(all.unread_count, "read-all leaves nothing unread").toBe(0);
    expect(Math.abs(Date.parse(all.read_all_at!) - t0), "the cursor is the server's clock").toBeLessThan(120_000);
    const afterAll = await bellList(rv);
    expect(remindersOf(afterAll).every((i) => i.read), "every reminder reads as read").toBe(true);
    expect(afterAll.unread_count).toBe(0);
    expect((await dbCursors(h, w.org.id)).map((x) => x.user_id), "only the Reviewer has a cursor").toEqual([rv.user.id]);
    expect((await bellList(w.researcher)).unread_count, "the Researcher is not affected by the Reviewer's read-all").toBe(n - 1);
    // the two-role person uses read-all too (used by the observation case below)
    expect((await readAll(w.both)).unread_count).toBe(0);
    expect((await bellList(w.admin)).unread_count).toBe(n - 1);
  }, 600_000);

  it("CR015-B01 (e): a reminder dated TODAY that is created after the person used 'Mark all as read' reads as read at once: its time is the midnight that started today, which the cursor already covers (observation, by the contract's `at`)", async () => {
    const late = await seedSent(w, { name: uniqueName("B01 Late Today"), follow_up_on: today });
    const key = followUpKey(late.msg.id);
    const covered = remindersOf(await bellList(w.both)).find((i) => i.key === key);
    expect(covered, "it is in the bell").toMatchObject({ at: midnight(today), read: true });
    expect((await bellList(w.both)).unread_count).toBe(0);
    const fresh = remindersOf(await bellList(w.admin)).find((i) => i.key === key);
    expect(fresh, "a person who did not use read-all sees it as unread").toMatchObject({ read: false });
    // it is a real reminder: it is on the Due filter and the Home card, and it can still be marked (200) by the person for whom it is unread
    expect(await dueListIds(w.admin)).toContain(late.msg.id);
    expect((await markRead(w.admin, [key])).unread_count).toBe((await bellList(w.admin)).unread_count);
    m.late = late;
  }, 300_000);

  // ---------------------------------------------------------------------------------------------------------------------
  it("CR015-B01 (f): the key of another organization's message is 404 with the same body as an unknown uuid, audited CROSS_ORG_ACCESS_DENIED in the caller's organization only, and nothing is written", async () => {
    const caller = w.admin;
    const snapshot = async () => JSON.stringify([await dbReadMarks(h, w.org.id), await dbCursors(h, w.org.id), await dbReadMarks(h, other.org.id), await dbCursors(h, other.org.id)]);
    const denied = async (org: string) => (await h.auditEvents(org, "CROSS_ORG_ACCESS_DENIED")).filter((a) => a.target_type === "notification");
    const unknown = await markReadRaw(caller, [followUpKey(NO_SUCH_UUID)]);
    expect(unknown.status).toBe(404);
    expect((await denied(w.org.id)).length, "an unknown key is not audited").toBe(0);

    const written = await snapshot();
    const otherAuditsBefore = (await denied(other.org.id)).length;
    // another organization's message: due and not due
    for (const foreign of [otherDue, otherLater]) {
      const key = followUpKey(foreign.msg.id);
      const res = await markReadRaw(caller, [key]);
      expectCrossOrgDenied(res, unknown);
      expect(res.text, "the body names nothing").not.toContain(foreign.msg.id);
      expect(res.text).not.toContain("OtherOrgSecret");
      const rows = (await denied(w.org.id)).filter((a) => a.target_id === key);
      expect(rows, `${key}: audited once, in the caller's organization`).toHaveLength(1);
      expect(rows[0]).toMatchObject({ actor: caller.user.id, target_type: "notification", target_id: key });
      expect(JSON.stringify(rows[0].details ?? {}), "the audit row names no company").not.toContain("OtherOrgSecret");
    }
    expect(await snapshot(), "nothing was written in either organization").toBe(written);
    expect((await denied(other.org.id)).length, "the other organization's log is untouched").toBe(otherAuditsBefore);
    expect(await dbReadMarks(h, other.org.id), "no read mark in the other organization").toEqual([]);

    // a foreign key among good ones: 404, and the good key is not marked
    const callerBell = await bellList(caller);
    const unreadBefore = callerBell.unread_count;
    const goodKey = remindersOf(callerBell).find((i) => !i.read)?.key;
    expect(goodKey, "the caller has an unread reminder of their own to try with").toBeDefined();
    const mixed = await markReadRaw(caller, [goodKey!, followUpKey(otherDue.msg.id)]);
    expectCrossOrgDenied(mixed, unknown);
    expect(await snapshot(), "the good key was not marked either").toBe(written);
    expect((await bellList(caller)).unread_count).toBe(unreadBefore);
    expect((await denied(w.org.id)).filter((a) => a.target_id === followUpKey(otherDue.msg.id))).toHaveLength(2);

    // the caller's OWN messages that are not due (a future date, an outcome) are unknown keys too: 404, same body, no audit, nothing written
    const own = await inBatches(["future", "replied"] as const, (tag) => seedSent(w, { name: uniqueName(`B01 Own ${tag}`), follow_up_on: tag === "future" ? addDaysIso(today, 3) : today }));
    await setOutcome(w.reviewer, own[1].msg.id, "REPLIED");
    const auditsBeforeOwn = (await denied(w.org.id)).length;
    const writtenOwn = await snapshot();
    for (const seed of own) {
      const res = await markReadRaw(caller, [followUpKey(seed.msg.id)]);
      expectCrossOrgDenied(res, unknown);
    }
    expect((await denied(w.org.id)).length, "no audit for the caller's own message").toBe(auditsBeforeOwn);
    expect(await snapshot()).toBe(writtenOwn);

    // the kind names the table: this organization's reminder under a hold key, and another organization's message under a hold key, are no row of any hold
    const auditsBeforeKind = (await denied(w.org.id)).length;
    for (const key of [`hold_placed:${m.main.msg.id}`, `research_finished:${otherDue.msg.id}`]) expectCrossOrgDenied(await markReadRaw(caller, [key]), unknown);
    expect((await denied(w.org.id)).length, "not audited: the id is no row of the table the kind names").toBe(auditsBeforeKind);

    // and the other way round: this organization's due message, named by the other organization's person
    const wanted = followUpKey(m.main.msg.id);
    const back = await markReadRaw(other.admin, [wanted]);
    expect(back.status).toBe(404);
    expect(back.text, "the same body as an unknown key").toBe((await markReadRaw(other.admin, [followUpKey(NO_SUCH_UUID)])).text);
    expect((await denied(other.org.id)).filter((a) => a.target_id === wanted), "audited in the CALLER's organization").toHaveLength(1);
    expect((await denied(w.org.id)).filter((a) => a.target_id === wanted), "not in the owner's log").toHaveLength(0);
    expect(await dbReadMarks(h, w.org.id, w.admin.user.id), "the owner's marks are as they were").toEqual(JSON.parse(written)[0].filter((x: { user_id: string }) => x.user_id === w.admin.user.id));
  }, 600_000);

  // ---------------------------------------------------------------------------------------------------------------------
  it("CR015-B01 (g): the bell, the Due filter and Home's follow-ups due are the same set (equal to the table), before and after a change, for more than one role", async () => {
    const first = await agree("now");
    expect(first.length).toBeGreaterThanOrEqual(7);
    // a message leaves all three together
    await setOutcome(w.reviewer, m.main.msg.id, "MEETING");
    const second = await agree("after a MEETING");
    expect(second).toEqual(first.filter((id) => id !== m.main.msg.id));
    // a message arrives in all three together (a date of today)
    const fresh = await seedSent(w, { name: uniqueName("B01 Agree"), follow_up_on: today });
    const third = await agree("after a new due message");
    expect(third).toEqual(sorted([...second, fresh.msg.id]));
    // a date moved to the future leaves all three, and the message is not lost: it is on the Outreach page
    await setFollowUp(w.reviewer, fresh.msg.id, addDaysIso(today, 2));
    const fourth = await agree("after a date moved to the future");
    expect(fourth).toEqual(second);
    expect((await listOutreach(w.reviewer)).items.find((i) => i.id === fresh.msg.id)).toMatchObject({ follow_up_on: addDaysIso(today, 2), follow_up_due: false });
  }, 600_000);

  // ---------------------------------------------------------------------------------------------------------------------
  it("CR015-B01 (h): a date moved from today to tomorrow makes the item leave (bell, Due filter and Home), and moving it back brings it back; a message due today whose read mark exists stays read, also through a move away and back", async () => {
    const tomorrow = addDaysIso(today, 1);
    const seed = await seedSent(w, { name: uniqueName("B01 Moves"), follow_up_on: today });
    const key = followUpKey(seed.msg.id);
    const admin = w.admin;
    const find = async () => remindersOf(await bellList(admin)).find((i) => i.key === key);
    const dueBefore = (await bellIds(admin)).length;
    expect(await find(), "due today").toMatchObject({ at: midnight(today), read: false });
    // mark it read, then watch it stay read
    const countBefore = (await bellList(admin)).unread_count;
    expect((await markRead(admin, [key])).unread_count).toBe(countBefore - 1);
    for (let i = 0; i < 3; i++) expect(await find(), `poll ${i + 1}: the mark holds`).toMatchObject({ read: true, at: midnight(today) });
    // the same date set again is the same time: still read
    await setFollowUp(w.reviewer, seed.msg.id, today);
    expect(await find(), "the same date again").toMatchObject({ read: true, at: midnight(today) });
    // moved to tomorrow: it leaves everywhere, the message is still there, the key is no longer an event
    await setFollowUp(w.reviewer, seed.msg.id, tomorrow);
    expect(await find(), "moved to tomorrow: gone from the bell").toBeUndefined();
    expect(await bellIds(admin)).toHaveLength(dueBefore - 1);
    expect(await dueListIds(admin), "gone from the Due filter").not.toContain(seed.msg.id);
    expect(await summaryDue(admin), "Home counts one fewer").toBe(dueBefore - 1);
    expect((await listOutreach(admin)).items.find((i) => i.id === seed.msg.id)).toMatchObject({ follow_up_on: tomorrow, follow_up_due: false });
    const gone = await markReadRaw(admin, [key]);
    expect(gone.status, "a message that is not due is not an event: 404").toBe(404);
    // back to today: the same key at the same time, so the older mark still covers it
    await setFollowUp(w.reviewer, seed.msg.id, today);
    expect(await find(), "moved back to today: back, and still read (same key, same time)").toMatchObject({ read: true, at: midnight(today), follow_up_on: today });
    expect(await bellIds(admin)).toHaveLength(dueBefore);
    expect(await dueListIds(admin)).toContain(seed.msg.id);
    expect(await summaryDue(admin)).toBe(dueBefore);
    expect((await dbReadMarks(h, w.org.id, admin.user.id)).filter((x) => x.event_key === key), "one mark, kept through the move").toHaveLength(1);
    // an outcome ends it, whatever the read state
    await setOutcome(w.reviewer, seed.msg.id, "NO_REPLY");
    expect(await find()).toBeUndefined();
    // a refused date (the past) changes nothing
    const refused = await setFollowUpRaw(w.reviewer, seed.msg.id, addDaysIso(today, -1));
    expect(refused.status, "the routes never accept a past date").toBe(400);
  }, 600_000);

  // ---------------------------------------------------------------------------------------------------------------------
  it("CR015-B01 (fixture, the only case that changes a row without a route): a past date INSIDE the window is listed with its own time; a date moved later makes the item unread again; the three views still agree", async () => {
    // The routes refuse a past follow-up date, so a message dated before today is made here, with the secret key, by writing the date into the table (as CR015-A06 does for an
    // outcome). The table's own check wants follow_up_on >= sent_on (outreach_messages_follow_up_chk), so the messages are marked sent 35 days ago, through the route (a sent date
    // up to 365 days back is allowed). Only dates inside the window (5 and 29 days ago) are used; a date older than the window is NOT made (see the header).
    const sentOn = addDaysIso(today, -35);
    const seed = await seedSent(w, { name: uniqueName("B01 Past"), sent_on: sentOn, follow_up_on: today });
    const old = await seedSent(w, { name: uniqueName("B01 Past Edge"), sent_on: sentOn, follow_up_on: today });
    const fiveAgo = addDaysIso(today, -5);
    const edge = addDaysIso(today, -29);
    for (const [id, date] of [[seed.msg.id, fiveAgo], [old.msg.id, edge]] as const) {
      const r = await h.service("PATCH", `/outreach_messages?org_id=eq.${w.org.id}&id=eq.${id}`, { follow_up_on: date });
      expect(r.status, `fixture: the table accepts the date (HTTP ${r.status}: ${r.text.slice(0, 160)})`).toBeLessThan(300);
      expect((await dbOutreachById(h, w.org.id, id)).follow_up_on).toBe(date);
    }
    const admin = w.admin;
    const l = await bellList(admin);
    expectBellConsistent(l, "with past dates");
    const items = remindersOf(l);
    expect(items.find((i) => i.outreach_id === seed.msg.id), "5 days ago: listed, at that date").toMatchObject({ key: followUpKey(seed.msg.id), at: midnight(fiveAgo), follow_up_on: fiveAgo, read: false });
    expect(items.find((i) => i.outreach_id === old.msg.id), "29 days ago: still inside the window").toMatchObject({ at: midnight(edge), follow_up_on: edge, read: false });
    const order = items.map((i) => i.follow_up_on);
    expect(order, "newest date first").toEqual([...order].sort((a, b) => b.localeCompare(a)));
    const want = await agree("with dates in the past");
    expect(want).toContain(seed.msg.id);
    expect(want).toContain(old.msg.id);
    // read it, then move the date LATER (to today, still due): a new time, so the old mark no longer covers it and the item is unread again
    const key = followUpKey(seed.msg.id);
    const unread0 = (await bellList(admin)).unread_count;
    expect((await markRead(admin, [key])).unread_count).toBe(unread0 - 1);
    expect(remindersOf(await bellList(admin)).find((i) => i.key === key)).toMatchObject({ read: true, at: midnight(fiveAgo) });
    await setFollowUp(w.reviewer, seed.msg.id, today);
    const moved = remindersOf(await bellList(admin)).find((i) => i.key === key);
    expect(moved, "moved later: a new time, unread again").toMatchObject({ read: false, at: midnight(today), follow_up_on: today });
    expect((await bellList(admin)).unread_count).toBe(unread0);
    // marking it again replaces the old mark (one mark per key) with the new time
    expect((await markRead(admin, [key])).unread_count).toBe(unread0 - 1);
    const marks = (await dbReadMarks(h, w.org.id, admin.user.id)).filter((x) => x.event_key === key);
    expect(marks).toHaveLength(1);
    expect(Date.parse(marks[0].event_at)).toBe(Date.parse(midnight(today)));
    await agree("after the date moved later");
  }, 600_000);
});
