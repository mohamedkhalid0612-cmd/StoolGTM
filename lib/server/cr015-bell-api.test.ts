/**
 * CR-015 phase B, API half: the bell's `follow_up_due` reminders (project-docs/cr015-kickoff.md decision 7 and "Phase B design"; contract lib/contracts/notifications.ts).
 * Offline: the fake store, the real routes, no database, no network. Rows are seeded straight into `store.outreachMessages` (the table the Supabase half reads) and changed
 * through the real outreach routes, so the bell, the Due filter and the Home card are proved to agree. The server's day comes from the outreach clock (`setOutreachClock`),
 * which is what the bell uses too. The bell's window starts 30 days before the real now, so every date here is counted from the real UTC day (never from a fixed date).
 * Covered: due and not-due cases (future, today, past inside the window, older than the window, outcome set, NO_REPLY, cleared date, other organization), every role, a date
 * moved later (unread again), mark as read of the new key, another organization's key (404, same body, CROSS_ORG_ACCESS_DENIED).
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ApiError as ApiErrorBody, DashboardSummary, NotificationList, NotificationReadResult, OutreachList, addDays, type DraftState, type NotificationItem, type OutreachOutcome } from "@/lib/contracts";
import { GET as listRoute } from "@/app/api/notifications/route";
import { POST as readRoute } from "@/app/api/notifications/read/route";
import { POST as readAllRoute } from "@/app/api/notifications/read-all/route";
import { GET as getOutreach } from "@/app/api/outreach/route";
import { PUT as putOutcome } from "@/app/api/outreach/[id]/outcome/route";
import { PUT as putFollowUp } from "@/app/api/outreach/[id]/follow-up/route";
import { POST as postSent } from "@/app/api/drafts/[id]/sent/route";
import { GET as getSummary } from "@/app/api/dashboard/summary/route";
import type { DraftRow } from "@/lib/domain/draft-facts";
import { setDeps } from "./deps";
import { setDraftClock } from "./draft-service";
import { fakeDeps, FakeStore } from "./fake-store";
import { setOutreachClock } from "./outreach-service";
import type { NewCompany } from "./store";

const ORG = "aaaaaaaa-0000-4000-8000-000000000001";
const ORG_B = "bbbbbbbb-0000-4000-8000-000000000002";
const ADMIN = "11111111-0000-4000-8000-000000000001";
const RESEARCHER = "11111111-0000-4000-8000-000000000002";
const REVIEWER = "11111111-0000-4000-8000-000000000003";
const ADMIN_B = "22222222-0000-4000-8000-000000000001";
const NEWBIE = "33333333-0000-4000-8000-000000000001";
const GONE = "33333333-0000-4000-8000-000000000002";
const UNKNOWN = "99999999-0000-4000-8000-000000000009";
const SECRET_NAME = "ORG-B-SECRET-COMPANY";

let store: FakeStore;
let TODAY: string; // the server's day (UTC), from the real clock at the start of each test
const day = (n: number) => addDays(TODAY, n);
const noonOf = (date: string) => new Date(`${date}T12:00:00.000Z`);
const clockAt = (date: string) => setOutreachClock(() => noonOf(date));

const as = (id: string | null) => setDeps(fakeDeps(store, id ? { id, email: `${id}@example.test` } : null));
const req = (method: string, body?: unknown, url = "http://x/api/x") => new Request(url, { method, body: body === undefined ? undefined : JSON.stringify(body) });
const idp = (id: string) => ({ params: Promise.resolve({ id }) });
const list = (query = "") => listRoute(new Request(`http://x/api/notifications${query}`));
const read = (body: unknown) => readRoute(new Request("http://x/api/notifications/read", { method: "POST", body: JSON.stringify(body) }));
const readAll = (body: unknown = {}) => readAllRoute(new Request("http://x/api/notifications/read-all", { method: "POST", body: JSON.stringify(body) }));
const bell = async (query = "") => {
  const res = await list(query);
  expect(res.status).toBe(200);
  return NotificationList.parse(await res.json());
};
const result = async (res: Response) => {
  expect(res.status).toBe(200);
  return NotificationReadResult.parse(await res.json());
};
const dueItems = (items: NotificationItem[]) => items.filter((i) => i.kind === "follow_up_due");
const reminderKeys = async () => dueItems((await bell()).notifications).map((i) => i.key);
const byKey = (items: NotificationItem[], key: string) => items.find((i) => i.key === key)!;
const written = () => JSON.stringify([store.notificationCursors, store.notificationReads]);
const crossOrgAudits = () => store.audits.filter((a) => a.action === "CROSS_ORG_ACCESS_DENIED");
const keyOf = (id: string) => `follow_up_due:${id}`;
const NOT_FOUND = { error: { code: "NOT_FOUND", message: "Not found" } };

const outcome = (id: string, o: OutreachOutcome | null) => putOutcome(req("PUT", { outcome: o }), idp(id));
const followUp = (id: string, d: string | null) => putFollowUp(req("PUT", { follow_up_on: d }), idp(id));

// ---------- seed ----------
async function company(org: string, name: string): Promise<string> {
  const id = store.id("cccccccc");
  const row: NewCompany = { id, name, domain: `c-${id.slice(-4)}.example`, companyNumber: null, country: "GB", employees: 50, sourceOfRecord: "test", collectedOn: "2026-11-01", status: "RESEARCHED", holdReason: null, possibleDuplicateOf: null, notes: null, contact: null, placedBy: ADMIN };
  await store.insertCompanies(org, [row]);
  return id;
}

/** A message a person marked as sent, with the columns the bell reads. */
function message(org: string, companyId: string, o: { follow_up_on: string | null; outcome?: OutreachOutcome | null; channel?: "email" | "linkedin" }): string {
  const id = store.id("0a0a0a0a");
  const outcomeSet = o.outcome ?? null;
  store.outreachMessages.push({
    org_id: org,
    id,
    draft_id: store.id("0d0d0d0d"),
    company_id: companyId,
    channel: o.channel ?? "email",
    sent_on: day(-60),
    sent_by: ADMIN,
    outcome: outcomeSet,
    outcome_at: outcomeSet ? new Date().toISOString() : null,
    outcome_by: outcomeSet ? ADMIN : null,
    follow_up_on: o.follow_up_on,
    campaign_id: null,
    created_at: new Date().toISOString(),
  });
  return id;
}

function seedDraft(companyId: string, state: DraftState): DraftRow {
  const row: DraftRow & { org_id: string } = {
    org_id: ORG,
    id: store.id("0d0d0d0d"),
    company_id: companyId,
    version: 1,
    sequence: 1,
    parent_draft_id: null,
    subject: "Your new Leeds clinic",
    segments: [{ type: "statement", text: "Your newest clinic opened in Leeds in October.", fact_ids: [] }],
    validator_result: { passed: true, failures: [] },
    evidence: [],
    state,
    requested_by: RESEARCHER,
    approved_by: REVIEWER,
    approved_at: new Date().toISOString(),
    consent_confirmed_by: null,
    consent_confirmed_at: null,
    rejection_reason: null,
    rejected_by: null,
    rejected_at: null,
    revoked_at: null,
    exported_at: new Date().toISOString(),
    created_at: store.draftClock(),
  };
  store.drafts.push(row);
  return row;
}

let seed: {
  draycott: string; inchmore: string; marigold: string; larkfield: string; other: string;
  dueToday: string; duePast: string; dueEarlier: string;
  future: string; tomorrow: string; tooOld: string; noReply: string; cleared: string; replied: string;
  otherDue: string; otherNotDue: string;
};

beforeEach(async () => {
  TODAY = new Date().toISOString().slice(0, 10);
  store = new FakeStore();
  store.addOrg(ORG, "Org A");
  store.addOrg(ORG_B, "Org B");
  store.addMember(ORG, ADMIN, ["admin"]);
  store.addMember(ORG, RESEARCHER, ["researcher"]);
  store.addMember(ORG, REVIEWER, ["reviewer"]);
  store.addMember(ORG, GONE, ["researcher"], "removed");
  store.addMember(ORG_B, ADMIN_B, ["admin"]);
  setDraftClock(() => noonOf(TODAY));
  clockAt(TODAY);
  const draycott = await company(ORG, "Draycott Chilled Foods");
  const inchmore = await company(ORG, "Inchmore Freight");
  const marigold = await company(ORG, "Marigold Dental");
  const larkfield = await company(ORG, "Larkfield Logistics");
  const other = await company(ORG_B, SECRET_NAME);
  seed = {
    draycott, inchmore, marigold, larkfield, other,
    // the reminders: a date that has arrived and no outcome yet
    dueToday: message(ORG, draycott, { follow_up_on: TODAY }),
    duePast: message(ORG, inchmore, { follow_up_on: day(-5), channel: "linkedin" }),
    dueEarlier: message(ORG, larkfield, { follow_up_on: day(-20) }),
    // everything that must not be one
    future: message(ORG, marigold, { follow_up_on: day(3) }),
    tomorrow: message(ORG, marigold, { follow_up_on: day(1) }),
    tooOld: message(ORG, draycott, { follow_up_on: day(-45) }), // due, but older than the bell's 30 days: it stays on the Outreach page only
    noReply: message(ORG, inchmore, { follow_up_on: day(-2), outcome: "NO_REPLY" }), // NO_REPLY keeps its date but is an outcome: not due
    cleared: message(ORG, marigold, { follow_up_on: null }),
    replied: message(ORG, draycott, { follow_up_on: null, outcome: "REPLIED" }),
    otherDue: message(ORG_B, other, { follow_up_on: day(-1) }),
    otherNotDue: message(ORG_B, other, { follow_up_on: day(5) }),
  };
  as(ADMIN);
});
afterEach(() => {
  setDeps(null);
  setDraftClock(null);
  setOutreachClock(null);
});

const DUE_KEYS = () => [keyOf(seed.dueToday), keyOf(seed.duePast), keyOf(seed.dueEarlier)]; // newest date first

describe("GET /api/notifications: one follow_up_due item for every message whose follow-up date has arrived and that has no outcome yet", () => {
  it("lists exactly the due messages of the window, newest date first, as contract items with the facts the screen needs", async () => {
    const b = await bell();
    expect(dueItems(b.notifications).map((i) => i.key)).toEqual(DUE_KEYS());
    expect(b.notifications.map((i) => i.key)).toEqual(DUE_KEYS()); // nothing else is seeded in this file
    expect(b.unread_count).toBe(3);
    expect(b.notifications.every((i) => !i.read)).toBe(true);
    expect(byKey(b.notifications, keyOf(seed.dueToday))).toEqual({
      key: keyOf(seed.dueToday), kind: "follow_up_due", at: `${TODAY}T00:00:00.000Z`, read: false, actor: null,
      company: { id: seed.draycott, name: "Draycott Chilled Foods" }, outreach_id: seed.dueToday, channel: "email", follow_up_on: TODAY,
    });
    expect(byKey(b.notifications, keyOf(seed.duePast))).toMatchObject({ at: `${day(-5)}T00:00:00.000Z`, channel: "linkedin", company: { id: seed.inchmore, name: "Inchmore Freight" }, follow_up_on: day(-5) });
    expect(byKey(b.notifications, keyOf(seed.dueEarlier))).toMatchObject({ follow_up_on: day(-20), company: { name: "Larkfield Logistics" } });
  });

  it("leaves out a future date (also tomorrow), a message with an outcome (NO_REPLY keeps its date but is not due), a cleared date, a date older than the window and another organization's messages", async () => {
    const keys = (await bell()).notifications.map((i) => i.key).join(" ");
    for (const id of [seed.future, seed.tomorrow, seed.noReply, seed.cleared, seed.replied, seed.tooOld, seed.otherDue, seed.otherNotDue]) expect(keys, id).not.toContain(id);
  });

  it("a date today is due today (the arrival day), a date tomorrow is not; a date 29 days ago is inside the window and 45 days ago is not", async () => {
    const edge = message(ORG, seed.marigold, { follow_up_on: day(-29) });
    expect(await reminderKeys()).toContain(keyOf(edge));
    expect(await reminderKeys()).toContain(keyOf(seed.dueToday));
    expect(await reminderKeys()).not.toContain(keyOf(seed.tomorrow));
    expect(await reminderKeys()).not.toContain(keyOf(seed.tooOld));
  });

  it("the server's day is the outreach clock's: moving it ahead makes a future date due, moving it back takes it away again", async () => {
    expect(await reminderKeys()).not.toContain(keyOf(seed.future));
    clockAt(day(3));
    const ahead = await reminderKeys();
    expect(ahead).toContain(keyOf(seed.future));
    expect(ahead).toContain(keyOf(seed.tomorrow));
    expect(ahead.slice(0, 2)).toEqual([keyOf(seed.future), keyOf(seed.tomorrow)]); // newest date first
    clockAt(day(1));
    expect(await reminderKeys()).toContain(keyOf(seed.tomorrow));
    expect(await reminderKeys()).not.toContain(keyOf(seed.future));
    clockAt(TODAY);
    expect(await reminderKeys()).toEqual(DUE_KEYS());
  });

  it("unread_only keeps the reminders that are unread, and the unread count includes them", async () => {
    await result(await read({ keys: [keyOf(seed.duePast)] }));
    const unread = await bell("?unread_only=true");
    expect(unread.notifications.map((i) => i.key)).toEqual([keyOf(seed.dueToday), keyOf(seed.dueEarlier)]);
    expect(unread.unread_count).toBe(2);
  });

  it("every role sees the reminders of its own organization, and never another organization's names or ids", async () => {
    for (const who of [ADMIN, REVIEWER, RESEARCHER]) {
      as(who);
      const b = await bell();
      expect(b.notifications.map((i) => i.key), who).toEqual(DUE_KEYS());
      expect(JSON.stringify(b)).not.toContain(SECRET_NAME);
      expect(JSON.stringify(b)).not.toContain(seed.otherDue);
    }
    as(ADMIN_B);
    const b = await bell();
    expect(b.notifications.map((i) => i.key)).toEqual([keyOf(seed.otherDue)]);
    expect(byKey(b.notifications, keyOf(seed.otherDue))).toMatchObject({ kind: "follow_up_due", company: { name: SECRET_NAME }, follow_up_on: day(-1) });
    expect(JSON.stringify(b)).not.toContain("Draycott");
  });

  it("is the same test as the Due filter and the Home card: the due list is the bell's reminders plus the ones older than the window", async () => {
    as(REVIEWER);
    const res = await getOutreach(req("GET", undefined, "http://x/api/outreach?filter=due"));
    expect(res.status).toBe(200);
    const due = OutreachList.parse(await res.json());
    expect(due.items.map((m) => m.id).sort()).toEqual([seed.dueToday, seed.duePast, seed.dueEarlier, seed.tooOld].sort());
    expect(due.counts.due).toBe(4);
    const inBell = new Set((await reminderKeys()).map((k) => k.slice("follow_up_due:".length)));
    expect(due.items.filter((m) => inBell.has(m.id)).map((m) => m.id).sort()).toEqual([seed.dueToday, seed.duePast, seed.dueEarlier].sort());
    expect(due.items.filter((m) => !inBell.has(m.id)).map((m) => m.id)).toEqual([seed.tooOld]);
    const summary = DashboardSummary.parse(await (await getSummary()).json());
    expect(summary.outreach?.follow_ups_due).toBe(4);
    // the same moves take a message out of all three
    as(ADMIN);
    expect((await outcome(seed.dueToday, "MEETING")).status).toBe(200);
    expect(await reminderKeys()).toEqual([keyOf(seed.duePast), keyOf(seed.dueEarlier)]);
    expect(DashboardSummary.parse(await (await getSummary()).json()).outreach?.follow_ups_due).toBe(3);
  });
});

describe("a message that gets an outcome, a cleared date or a later date leaves the bell (through the real routes)", () => {
  it("an outcome takes the reminder away: REPLIED, MEETING, BOUNCED and NO_REPLY; clearing the outcome of a NO_REPLY brings it back with the same time", async () => {
    for (const o of ["REPLIED", "MEETING", "BOUNCED"] as const) {
      const id = message(ORG, seed.marigold, { follow_up_on: day(-1) });
      expect(await reminderKeys()).toContain(keyOf(id));
      expect((await outcome(id, o)).status).toBe(200);
      expect(await reminderKeys(), o).not.toContain(keyOf(id));
    }
    const at = byKey((await bell()).notifications, keyOf(seed.duePast)).at;
    await result(await read({ keys: [keyOf(seed.duePast)] }));
    expect((await outcome(seed.duePast, "NO_REPLY")).status).toBe(200); // keeps its date, but an outcome stands
    expect(await reminderKeys()).not.toContain(keyOf(seed.duePast));
    expect((await outcome(seed.duePast, null)).status).toBe(200); // the person takes the outcome back: due again, and still read (same key, same time)
    const back = byKey((await bell()).notifications, keyOf(seed.duePast));
    expect(back).toMatchObject({ at, read: true });
  });

  it("clearing the date, or moving it to the future, takes the reminder away; a later date that is still due keeps it under a new time", async () => {
    expect((await followUp(seed.dueToday, null)).status).toBe(200);
    expect(await reminderKeys()).toEqual([keyOf(seed.duePast), keyOf(seed.dueEarlier)]);
    expect((await followUp(seed.duePast, day(4))).status).toBe(200);
    expect(await reminderKeys()).toEqual([keyOf(seed.dueEarlier)]);
    expect((await followUp(seed.dueEarlier, TODAY)).status).toBe(200); // moved later, still due: the item stays
    const items = dueItems((await bell()).notifications);
    expect(items.map((i) => [i.key, i.at])).toEqual([[keyOf(seed.dueEarlier), `${TODAY}T00:00:00.000Z`]]);
  });

  it("a date moved later (still due) makes the item unread again: the person's older read mark no longer covers it", async () => {
    const key = keyOf(seed.dueEarlier);
    const marked = await result(await read({ keys: [key] }));
    expect(marked.unread_count).toBe(2);
    expect(byKey((await bell()).notifications, key).read).toBe(true);
    expect(store.notificationReads).toEqual([{ org_id: ORG, user_id: ADMIN, event_key: key, event_at: `${day(-20)}T00:00:00.000Z`, read_at: expect.any(String) }]);

    expect(byKey((await bell()).notifications, key).read).toBe(true); // nothing changed: still read

    expect((await followUp(seed.dueEarlier, TODAY)).status).toBe(200); // a later date: a new reminder
    const after = await bell();
    expect(byKey(after.notifications, key)).toMatchObject({ read: false, at: `${TODAY}T00:00:00.000Z`, follow_up_on: TODAY });
    expect(after.unread_count).toBe(3);
    await result(await read({ keys: [key] })); // marking it again replaces the old mark with the new time (one mark per key)
    expect(store.notificationReads).toHaveLength(1);
    expect(store.notificationReads[0].event_at).toBe(`${TODAY}T00:00:00.000Z`);
    expect(byKey((await bell()).notifications, key).read).toBe(true);
  });

  it("the whole path: mark a draft as sent with a follow-up in 7 days; the reminder is not there, then arrives with the date, then goes away with an outcome", async () => {
    const draft = seedDraft(seed.marigold, "EXPORTED");
    as(REVIEWER);
    const res = await postSent(req("POST", { channel: "linkedin", follow_up_on: day(7) }), idp(draft.id));
    expect(res.status).toBe(201);
    const sent = (await res.json()) as { id: string };
    expect(await reminderKeys()).toEqual(DUE_KEYS());
    clockAt(day(6));
    expect(await reminderKeys()).not.toContain(keyOf(sent.id));
    clockAt(day(7));
    const b = await bell();
    expect(byKey(b.notifications, keyOf(sent.id))).toMatchObject({ kind: "follow_up_due", channel: "linkedin", company: { name: "Marigold Dental" }, follow_up_on: day(7), read: false, actor: null });
    expect(b.notifications[0].key).toBe(keyOf(sent.id)); // the newest date is first
    expect((await outcome(sent.id, "REPLIED")).status).toBe(200);
    expect(await reminderKeys()).not.toContain(keyOf(sent.id));
  });
});

describe("mark as read: the existing routes accept follow_up_due keys", () => {
  it("POST /api/notifications/read marks one reminder for the person; marking it twice writes one mark", async () => {
    const key = keyOf(seed.dueToday);
    const r = await result(await read({ keys: [key] }));
    expect(r).toEqual({ unread_count: 2, read_all_at: null });
    await result(await read({ keys: [key, key] }));
    expect(store.notificationReads).toEqual([{ org_id: ORG, user_id: ADMIN, event_key: key, event_at: `${TODAY}T00:00:00.000Z`, read_at: expect.any(String) }]);
    const b = await bell();
    expect(byKey(b.notifications, key).read).toBe(true);
    expect(byKey(b.notifications, keyOf(seed.duePast)).read).toBe(false);
  });

  it("every role may mark a reminder, and each person has their own state", async () => {
    for (const who of [REVIEWER, RESEARCHER]) {
      as(who);
      expect((await result(await read({ keys: DUE_KEYS() }))).unread_count).toBe(0);
    }
    as(ADMIN);
    expect((await bell()).unread_count).toBe(3);
    expect(store.notificationReads.map((r) => r.user_id).sort()).toEqual([RESEARCHER, RESEARCHER, RESEARCHER, REVIEWER, REVIEWER, REVIEWER].sort());
  });

  it("'Mark all as read' covers the reminders that came before it; a reminder that arrives after it is unread", async () => {
    expect(await result(await readAll())).toMatchObject({ unread_count: 0 });
    expect((await bell()).notifications.every((i) => i.read)).toBe(true);
    clockAt(day(3)); // the dates of "tomorrow" and "future" arrive (their times are after the person's cursor)
    const b = await bell();
    expect(byKey(b.notifications, keyOf(seed.future)).read).toBe(false);
    expect(byKey(b.notifications, keyOf(seed.tomorrow)).read).toBe(false);
    expect(byKey(b.notifications, keyOf(seed.dueToday)).read).toBe(true);
    expect(b.unread_count).toBe(2);
  });

  it("a message that is not due (future date, outcome set, cleared date, older than the window) is 404 with the same body as an unknown key, without an audit, and writes nothing", async () => {
    const before = written();
    for (const id of [seed.future, seed.tomorrow, seed.noReply, seed.cleared, seed.replied, seed.tooOld, UNKNOWN]) {
      const res = await read({ keys: [keyOf(id)] });
      expect(res.status, id).toBe(404);
      expect(await res.json()).toEqual(NOT_FOUND);
    }
    expect(crossOrgAudits()).toEqual([]);
    expect(written()).toBe(before);
  });

  it("a key of another organization's message is 404 with the same body as an unknown key, writes nothing and is audited CROSS_ORG_ACCESS_DENIED (due or not)", async () => {
    for (const id of [seed.otherDue, seed.otherNotDue]) {
      const before = written();
      const foreign = await read({ keys: [keyOf(id)] });
      const unknown = await read({ keys: [keyOf(UNKNOWN)] });
      expect(foreign.status).toBe(404);
      expect(unknown.status).toBe(404);
      const body = await foreign.json();
      expect(body).toEqual(await unknown.json());
      expect(ApiErrorBody.parse(body).error.code).toBe("NOT_FOUND");
      expect(JSON.stringify(body)).not.toContain(id);
      expect(written()).toBe(before);
    }
    expect(crossOrgAudits()).toEqual([
      { orgId: ORG, actor: ADMIN, action: "CROSS_ORG_ACCESS_DENIED", targetType: "notification", targetId: keyOf(seed.otherDue) },
      { orgId: ORG, actor: ADMIN, action: "CROSS_ORG_ACCESS_DENIED", targetType: "notification", targetId: keyOf(seed.otherNotDue) },
    ]);
    expect(JSON.stringify(store.audits)).not.toContain(SECRET_NAME);
  });

  it("one foreign reminder among good ones: 404, none of the good ones is marked; the kind names the table (an outreach id under a hold kind is no organization's hold)", async () => {
    const before = written();
    expect((await read({ keys: [keyOf(seed.dueToday), keyOf(seed.otherDue)] })).status).toBe(404);
    expect(written()).toBe(before);
    expect(crossOrgAudits().map((a) => a.targetId)).toEqual([keyOf(seed.otherDue)]);
    expect((await read({ keys: [`hold_placed:${seed.otherDue}`] })).status).toBe(404);
    expect(crossOrgAudits()).toHaveLength(1); // not audited: the id is no hold of any organization
    expect((await bell()).unread_count).toBe(3);
  });

  it("the new kind is validated like the others: kind:uuid, lower case, nothing else; the organization and the person come from the session", async () => {
    const good = keyOf(seed.dueToday);
    for (const body of [{ keys: [good.toUpperCase()] }, { keys: ["follow_up_due:msg_1"] }, { keys: [`follow_up_due:${seed.dueToday} `] }, { keys: [good], org_id: ORG_B }, { keys: [good], user_id: RESEARCHER }]) {
      const res = await read(body);
      expect(res.status, JSON.stringify(body)).toBe(400);
      expect(ApiErrorBody.parse(await res.json()).error.code).toBe("VALIDATION_FAILED");
    }
    expect(written()).toBe("[[],[]]");
  });
});

describe("guard: 401 without a session, 404 ORG_NOT_FOUND without an active membership", () => {
  it("the bell and both read routes", async () => {
    const calls = () => [list(), read({ keys: [keyOf(seed.dueToday)] }), readAll({})];
    as(null);
    for (const res of await Promise.all(calls())) expect(res.status).toBe(401);
    for (const who of [NEWBIE, GONE]) {
      as(who);
      for (const res of await Promise.all(calls())) {
        expect(res.status).toBe(404);
        expect(ApiErrorBody.parse(await res.json()).error.code).toBe("ORG_NOT_FOUND");
      }
    }
    expect(written()).toBe("[[],[]]");
  });
});
