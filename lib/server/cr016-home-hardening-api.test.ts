/**
 * CR-016 phase E2 (Home numbers) and the hardening of phase E4 (back end), offline: the fake store, the real routes called directly, no database, no network, no LinkedIn.
 *
 *   1. GET /api/dashboard/summary carries the optional `linkedin` object (`LinkedinHomeNumbers`, contract lib/contracts/linkedin.ts): the switch and the pause from the settings, companies asked
 *      and connected (each company once), tasks waiting and tasks that need a person, messages delivered today in the settings time zone. Numbers only, for every role, never across
 *      organizations, never an audit row; a read that fails leaves the object out and Home still opens.
 *   2. M5b-I20: a contact that stays UNKNOWN for longer than the expiry days goes to NOT_CONNECTED in the claim's housekeeping, its waiting tasks are cancelled, one audit row with counts only.
 *   3. M5b-I24: removing a member revokes the devices that person paired and cancels the tasks they queued that no device holds yet; one summary audit row with counts only; a claimed task
 *      is left to finish; nothing of another organization is touched.
 *
 * A contact's name and profile link are typed in (tests/support/cr016.ts) and searched for in every answer, audit row and log line.
 */
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError as ApiErrorBody, DashboardSummary, LinkedinHomeNumbers } from "@/lib/contracts";
import { GET as summaryRoute } from "@/app/api/dashboard/summary/route";
import { DELETE as removeRoute } from "@/app/api/members/[userId]/route";
import { LINKEDIN_OFFBOARDED_ACTION, CANCEL_CODES, CANCEL_MESSAGE } from "@/lib/domain/linkedin-codes";
import { OFFBOARD_MAX_TASKS, OFFBOARD_TOO_MANY_MESSAGE } from "./linkedin-offboarding";
import {
  ADMIN,
  ADMIN_B,
  CONTACT_NAME,
  CONTACT_SLUG,
  CONTACT_URL,
  DAY,
  HOUR,
  MINUTE,
  ORG,
  ORG_B,
  REVIEWER,
  RESEARCHER,
  api,
  as,
  auditText,
  auditsOf,
  enableCompanion,
  newWorld,
  pairDevice,
  pairWith,
  resetWorld,
  seedCompany,
  seedContact,
  seedDraft,
  seedTask,
  Companion,
  type World,
} from "../../tests/support/cr016";
import type { FakeStore } from "./fake-store";

const ADMIN2 = "11111111-0000-4000-8000-000000000009";
const MULTI = "11111111-0000-4000-8000-00000000000a";
const GONE = "33333333-0000-4000-8000-000000000002";
const PERSONAL = [CONTACT_NAME, CONTACT_SLUG, CONTACT_URL, "linkedin.com", "profile_url", "Zephyrwood"];
const WIDE = { window_start: "00:00", window_end: "23:59", weekdays_only: false } as const;
const iso = (t: number) => new Date(t).toISOString();

let w: World;
let store: FakeStore;
let consoleSpies: ReturnType<typeof vi.spyOn>[] = [];

const expectNoPersonalData = (what: unknown, where: string) => {
  const text = typeof what === "string" ? what : JSON.stringify(what);
  for (const secret of PERSONAL) expect(text, `${where}: ${secret}`).not.toContain(secret);
};
const del = (userId: string) => removeRoute(new Request("http://x/api/members/x", { method: "DELETE" }), { params: Promise.resolve({ userId }) });

beforeEach(() => {
  w = newWorld();
  store = w.store;
  store.addMember(ORG, ADMIN2, ["admin"]);
  consoleSpies = (["log", "info", "warn", "error", "debug"] as const).map((m) => vi.spyOn(console, m).mockImplementation(() => undefined));
});
afterEach(() => {
  const logged = consoleSpies.flatMap((s) => s.mock.calls);
  consoleSpies.forEach((s) => s.mockRestore());
  resetWorld();
  expect(
    logged.filter((c) => !String(c[0]).startsWith("LinkedIn numbers could not be read: ")),
    "no route may log (the one fixed warning of a failed numbers read is allowed)",
  ).toEqual([]);
  expectNoPersonalData(logged, "the console");
});

// ---------------------------------------------------------------------------------------------------------------------
// 1. Home numbers
// ---------------------------------------------------------------------------------------------------------------------

async function summary() {
  const res = await summaryRoute();
  expect(res.status, await res.clone().text()).toBe(200);
  return DashboardSummary.parse(await res.json());
}
const numbers = async () => {
  const s = await summary();
  expect(s.linkedin, "the summary must carry the LinkedIn numbers").toBeDefined();
  return s.linkedin as LinkedinHomeNumbers;
};

let seq = 0;
async function contactIn(companyId: string, o: Parameters<typeof seedContact>[3]) {
  seq += 1;
  return seedContact(store, ORG, companyId, { slug: `${CONTACT_SLUG}-${seq}`, ...o });
}
const taskOf = async (state: Parameters<typeof seedTask>[2]["state"], o: Partial<Parameters<typeof seedTask>[2]> = {}, org = ORG) => {
  const companyId = await seedCompany(store, org, `Task company ${(seq += 1)}`);
  const contact = seedContact(store, org, companyId, { state: "CONNECTED", slug: `${CONTACT_SLUG}-t${seq}` });
  return seedTask(store, org, { kind: "CHECK_CONNECTION", state, company_id: companyId, contact_id: contact.id, queued_by: null, ...o });
};

describe("Home numbers: GET /api/dashboard/summary carries `linkedin`", () => {
  beforeEach(() => {
    seq = 0;
  });

  it("an organization that never touched the companion: switched off, not paused, every number 0 (the defaults when no settings row exists)", async () => {
    expect(await numbers()).toEqual({ enabled: false, paused: false, kill_switch: false, requested_companies: 0, connected_companies: 0, waiting_tasks: 0, needs_person_tasks: 0, delivered_today: 0 });
    expect(store.linkedinSettings ?? []).toEqual([]);
  });

  it("counts companies once however many contacts they have: asked (a contact with a request date) and connected (a contact CONNECTED), each its own number", async () => {
    const a = await seedCompany(store, ORG, "Company A");
    const b = await seedCompany(store, ORG, "Company B");
    const c = await seedCompany(store, ORG, "Company C");
    const d = await seedCompany(store, ORG, "Company D");
    const e = await seedCompany(store, ORG, "Company E");
    await contactIn(a, { state: "REQUEST_PENDING", last_request_at: iso(Date.now() - 2 * DAY) });
    await contactIn(a, { state: "NOT_ACCEPTED", last_request_at: iso(Date.now() - 40 * DAY) }); // a second asked contact: company A still counts once
    await contactIn(b, { state: "CONNECTED", last_request_at: iso(Date.now() - 5 * DAY) });
    await contactIn(b, { state: "CONNECTED" }); // connected without a request of ours: B counts once as connected
    await contactIn(c, { state: "NOT_CONNECTED" }); // nobody asked, nobody connected
    await contactIn(d, { state: "CONNECTED" }); // connected, never asked
    await contactIn(e, { state: "REQUEST_QUEUED" }); // queued, not asked yet (no request date)
    expect(await numbers()).toMatchObject({ requested_companies: 2, connected_companies: 2 });
  });

  it("waiting tasks are QUEUED plus WAITING_FOR_CONNECTION; tasks that need a person are NEEDS_PERSON; claimed, finished, failed and cancelled tasks are neither", async () => {
    await taskOf("QUEUED");
    await taskOf("QUEUED");
    await taskOf("WAITING_FOR_CONNECTION");
    await taskOf("CLAIMED", { device_id: "0d0d0d0d-0000-4000-8000-0000000000aa" });
    await taskOf("NEEDS_PERSON");
    await taskOf("NEEDS_PERSON", { needs_person_code: "CHALLENGE_SHOWN" });
    for (const state of ["COMPLETED", "FAILED", "CANCELLED"] as const) await taskOf(state);
    expect(await numbers()).toMatchObject({ waiting_tasks: 3, needs_person_tasks: 2, delivered_today: 0 });
  });

  it("delivered today are the MESSAGE tasks COMPLETED today in the settings time zone (UTC by default): the day's first instant counts, the last instant before the next one counts, the next day does not, a connection request does not", async () => {
    const day = Date.parse("2026-12-15T00:00:00.000Z"); // the pinned clock is 10:00 UTC on this day
    const done = (finished_at: string, kind: "MESSAGE" | "CONNECT" = "MESSAGE", state: "COMPLETED" | "FAILED" = "COMPLETED") => taskOf(state, { kind, finished_at });
    await done(iso(day)); // counts
    await done(iso(day + 10 * HOUR)); // counts
    await done(iso(day + DAY - 1)); // counts
    await done(iso(day - 1)); // yesterday
    await done(iso(day + DAY)); // tomorrow (exclusive end)
    await done(iso(day + 2 * HOUR), "CONNECT"); // a request, not a message
    await done(iso(day + 2 * HOUR), "MESSAGE", "FAILED"); // not delivered
    expect((await numbers()).delivered_today).toBe(3);
  });

  it("'today' is the calendar day of the settings time zone: a zone far east counts the late-evening deliveries the UTC day would call tomorrow, and not those the UTC day would call today", async () => {
    await enableCompanion(store, { timezone: "Pacific/Auckland" }); // 10:00 UTC on 15 December is 23:00 on the 15th in Auckland (UTC+13): the day began at 11:00 UTC on the 14th
    const done = (finished_at: string) => taskOf("COMPLETED", { kind: "MESSAGE", finished_at });
    await done("2026-12-14T11:00:00.000Z"); // the first instant of the Auckland day: counts (yesterday in UTC)
    await done("2026-12-14T10:59:59.000Z"); // the last second of the Auckland 14th: does not
    await done("2026-12-15T10:59:59.000Z"); // counts
    await done("2026-12-15T11:00:00.000Z"); // the Auckland 16th: does not (still the 15th in UTC)
    as(store, REVIEWER);
    expect((await numbers()).delivered_today).toBe(2);
  });

  it("enabled and paused follow the settings: off by default, on after the Admin switches it on, paused after a pause and again not after a resume", async () => {
    await enableCompanion(store, WIDE);
    expect(await numbers()).toMatchObject({ enabled: true, paused: false });
    as(store, ADMIN);
    expect((await api.control("PAUSE")).status).toBe(200);
    expect(await numbers()).toMatchObject({ enabled: true, paused: true });
    expect((await api.control("RESUME")).status).toBe(200);
    expect(await numbers()).toMatchObject({ enabled: true, paused: false });
  });

  it("every role gets the same numbers, and only its own organization's: another organization's rows never count", async () => {
    await enableCompanion(store, WIDE);
    await taskOf("QUEUED");
    await taskOf("NEEDS_PERSON");
    const mine = await seedCompany(store, ORG, "Mine");
    await contactIn(mine, { state: "CONNECTED", last_request_at: iso(Date.now() - DAY) });
    // organization B has far more of everything, and its own settings
    for (let i = 0; i < 3; i += 1) {
      await taskOf("QUEUED", {}, ORG_B);
      await taskOf("WAITING_FOR_CONNECTION", {}, ORG_B);
      await taskOf("NEEDS_PERSON", {}, ORG_B);
      await taskOf("COMPLETED", { kind: "MESSAGE", finished_at: w.now().toISOString() }, ORG_B);
      const other = await seedCompany(store, ORG_B, `B ${i}`);
      seedContact(store, ORG_B, other, { state: "CONNECTED", slug: `b-${i}`, last_request_at: iso(Date.now() - DAY) });
    }
    // organization A: three companies hold a connected contact (the two task companies and "Mine"), one of them asked
    const expected = { enabled: true, paused: false, kill_switch: false, requested_companies: 1, connected_companies: 3, waiting_tasks: 1, needs_person_tasks: 1, delivered_today: 0 };
    for (const who of [ADMIN, REVIEWER, RESEARCHER]) {
      as(store, who);
      expect(await numbers(), who).toEqual(expected);
    }
    // organization B: its own settings (never switched on), and per round four task companies plus one more company with a connected contact
    as(store, ADMIN_B);
    expect(await numbers()).toEqual({ enabled: false, paused: false, kill_switch: false, requested_companies: 3, connected_companies: 15, waiting_tasks: 6, needs_person_tasks: 3, delivered_today: 3 });
  });

  it("the object holds the contract's eight fields, all of them numbers or booleans: no name, no link, no id and no text can be in it", async () => {
    await taskOf("NEEDS_PERSON");
    const company = await seedCompany(store, ORG, "Marigold Dental");
    await contactIn(company, { state: "CONNECTED", name: CONTACT_NAME, last_request_at: iso(Date.now() - DAY) });
    const res = await summaryRoute();
    const body = (await res.json()) as { linkedin: Record<string, unknown> };
    expect(Object.keys(body.linkedin).sort()).toEqual(["connected_companies", "delivered_today", "enabled", "kill_switch", "needs_person_tasks", "paused", "requested_companies", "waiting_tasks"]);
    for (const [k, v] of Object.entries(body.linkedin)) expect(["boolean", "number"], k).toContain(typeof v);
    expect(LinkedinHomeNumbers.parse(body.linkedin)).toEqual(body.linkedin);
    expectNoPersonalData(body, "the summary");
    expect(JSON.stringify(body.linkedin)).not.toContain("Marigold");
  });

  it("reading Home writes nothing: no audit row, no setting, no task changes", async () => {
    await taskOf("QUEUED");
    const before = JSON.stringify([store.audits, store.linkedinTasks, store.linkedinContacts, store.companionDevices]);
    await summary();
    await summary();
    expect(JSON.stringify([store.audits, store.linkedinTasks, store.linkedinContacts, store.companionDevices])).toBe(before);
  });

  it("a read that fails leaves `linkedin` out (Home still opens, 200) and logs one fixed warning: the error's text, which may hold anything, is never logged", async () => {
    const spy = vi.spyOn(store, "linkedinHomeCounts").mockRejectedValue(new Error(`database said: ${CONTACT_NAME} ${CONTACT_URL}`));
    const res = await summaryRoute();
    expect(res.status).toBe(200);
    const body = (await res.json()) as Record<string, unknown>;
    expect(DashboardSummary.parse(body).linkedin).toBeUndefined();
    expect("linkedin" in body).toBe(false);
    expect(body).toHaveProperty("companies_total"); // the rest of Home is there
    expect(spy).toHaveBeenCalledTimes(1);
    const warned = consoleSpies.flatMap((s) => s.mock.calls).map((c) => String(c[0]));
    expect(warned).toEqual(["LinkedIn numbers could not be read: Error"]);
    expectNoPersonalData(warned, "the warning");
    spy.mockRestore();
  });

  it("the settings row failing does the same (no `linkedin`, 200, the fixed warning)", async () => {
    const spy = vi.spyOn(store, "getLinkedinSettings").mockRejectedValue(new TypeError("boom"));
    const res = await summaryRoute();
    expect(res.status).toBe(200);
    expect(((await res.json()) as Record<string, unknown>).linkedin).toBeUndefined();
    expect(consoleSpies.flatMap((s) => s.mock.calls).map((c) => String(c[0]))).toEqual(["LinkedIn numbers could not be read: TypeError"]);
    spy.mockRestore();
  });

  it("no session is 401 and a person without a membership is ORG_NOT_FOUND: no number is ever returned to them", async () => {
    store.addMember(ORG, GONE, ["reviewer"], "removed");
    as(store, null);
    expect((await summaryRoute()).status).toBe(401);
    as(store, GONE);
    const res = await summaryRoute();
    expect(res.status).toBe(404);
    expect(ApiErrorBody.parse(await res.json()).error.code).toBe("ORG_NOT_FOUND");
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// 2. M5b-I20: a contact that stays UNKNOWN expires
// ---------------------------------------------------------------------------------------------------------------------

describe("M5b-I20: a contact in UNKNOWN does not stay there for ever", () => {
  let seqU = 0;
  async function unknownContact(o: { changedDaysAgo: number; checkedHoursAgo?: number | null; lastRequestDaysAgo?: number } = { changedDaysAgo: 30 }) {
    seqU += 1;
    const companyId = await seedCompany(store, ORG, `Unknown company ${seqU}`);
    const contact = seedContact(store, ORG, companyId, {
      state: "UNKNOWN",
      slug: `${CONTACT_SLUG}-u${seqU}`,
      changed_at: iso(w.now().getTime() - o.changedDaysAgo * DAY),
      checked_at: o.checkedHoursAgo == null ? null : iso(w.now().getTime() - o.checkedHoursAgo * HOUR),
      last_request_at: iso(w.now().getTime() - (o.lastRequestDaysAgo ?? o.changedDaysAgo + 3) * DAY),
    });
    return { companyId, contact };
  }
  const row = (id: string) => store.linkedinContacts.find((c) => c.id === id)!;
  const sweep = async () => {
    const c = await pairDevice(store);
    as(store, ADMIN);
    return c.claimed();
  };
  beforeEach(async () => {
    seqU = 0;
    await enableCompanion(store, WIDE);
  });

  it("past the expiry (21 days by default, counted from the day it became UNKNOWN) it goes to NOT_CONNECTED at the sweep's time; before it, it stays; the request date stays", async () => {
    const old = await unknownContact({ changedDaysAgo: 22 });
    const fresh = await unknownContact({ changedDaysAgo: 20 });
    const edge = await unknownContact({ changedDaysAgo: 21 });
    const requestedAt = row(old.contact.id).last_request_at;
    await sweep();
    expect(row(old.contact.id)).toMatchObject({ connection_state: "NOT_CONNECTED", connection_changed_at: w.now().toISOString(), last_request_at: requestedAt });
    expect(row(edge.contact.id).connection_state).toBe("NOT_CONNECTED"); // exactly the expiry counts, like a pending request
    expect(row(fresh.contact.id).connection_state).toBe("UNKNOWN");
  });

  it("a check that again tells nothing only stamps its check time: it does not start the clock again (the clock is the day it BECAME unknown)", async () => {
    const stale = await unknownContact({ changedDaysAgo: 25, checkedHoursAgo: 2 });
    await sweep();
    expect(row(stale.contact.id).connection_state).toBe("NOT_CONNECTED");
  });

  it("the expiry setting is the person's own: 7 days expires a 9-day-old UNKNOWN, 60 days keeps a 40-day-old one", async () => {
    const nine = await unknownContact({ changedDaysAgo: 9 });
    const forty = await unknownContact({ changedDaysAgo: 40 });
    await enableCompanion(store, { ...WIDE, request_expiry_days: 7 });
    await sweep();
    expect(row(nine.contact.id).connection_state).toBe("NOT_CONNECTED");
    expect(row(forty.contact.id).connection_state).toBe("NOT_CONNECTED");
    const later = await unknownContact({ changedDaysAgo: 40 });
    await enableCompanion(store, { ...WIDE, request_expiry_days: 60 });
    w.advance(HOUR);
    const c2 = await pairDevice(store);
    await c2.claimed();
    expect(row(later.contact.id).connection_state).toBe("UNKNOWN");
  });

  it("cancels the contact's waiting tasks (a message waiting for the connection, a queued check) with a fixed code and keeps other contacts' tasks", async () => {
    const stuck = await unknownContact({ changedDaysAgo: 30 });
    const other = await unknownContact({ changedDaysAgo: 3 });
    const draft = seedDraft(store, ORG, stuck.companyId, {});
    const waiting = seedTask(store, ORG, { kind: "MESSAGE", state: "WAITING_FOR_CONNECTION", company_id: stuck.companyId, contact_id: stuck.contact.id, draft });
    const check = seedTask(store, ORG, { kind: "CHECK_CONNECTION", state: "QUEUED", company_id: stuck.companyId, contact_id: stuck.contact.id, queued_by: null });
    const untouched = seedTask(store, ORG, { kind: "CHECK_CONNECTION", state: "QUEUED", company_id: other.companyId, contact_id: other.contact.id, queued_by: null });
    await sweep();
    const state = (id: string) => store.linkedinTasks.find((t) => t.id === id)!;
    for (const t of [waiting, check]) expect(state(t.id), t.kind).toMatchObject({ state: "CANCELLED", result_code: "NOT_ACCEPTED", finished_at: w.now().toISOString() });
    expect(CANCEL_CODES).toContain("NOT_ACCEPTED");
    expect(CANCEL_MESSAGE.NOT_ACCEPTED.length).toBeGreaterThan(10);
    expect(state(untouched.id).state).not.toBe("CANCELLED");
  });

  it("one audit row for the sweep with counts only (action LINKEDIN_CONNECTION_EXPIRED, no actor, no target, no contact id, no name, no link); no row when nothing expired", async () => {
    await unknownContact({ changedDaysAgo: 30 });
    const second = await unknownContact({ changedDaysAgo: 31 });
    seedTask(store, ORG, { kind: "CHECK_CONNECTION", state: "QUEUED", company_id: second.companyId, contact_id: second.contact.id, queued_by: null });
    await unknownContact({ changedDaysAgo: 1 });
    const c = await pairDevice(store);
    as(store, ADMIN);
    const before = auditsOf(store, "LINKEDIN_CONNECTION_EXPIRED").length;
    await c.claimed();
    const rows = auditsOf(store, "LINKEDIN_CONNECTION_EXPIRED").slice(before);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ orgId: ORG, actor: null, details: { from: "UNKNOWN", to: "NOT_CONNECTED", count: 2, cancelled_tasks: 1, by: "server" } });
    expect(rows[0].targetType ?? null).toBeNull();
    expect(rows[0].targetId ?? null).toBeNull();
    expect(Object.keys(rows[0].details as object).sort()).toEqual(["by", "cancelled_tasks", "count", "from", "to"]);
    expect(auditsOf(store, "LINKEDIN_TASK_CANCELLED")).toEqual([]); // the sweep's own row says it all: no row per cancelled task
    expectNoPersonalData(auditText(store), "the audit log");
    w.advance(MINUTE);
    await c.claimed();
    expect(auditsOf(store, "LINKEDIN_CONNECTION_EXPIRED").slice(before)).toHaveLength(1); // nothing left to expire: no second row
  });

  it("a contact a device is working on right now is left for a later sweep; a person's own correction made first is never overwritten", async () => {
    const held = await unknownContact({ changedDaysAgo: 30 });
    const device = await pairDevice(store);
    seedTask(store, ORG, { kind: "CHECK_CONNECTION", state: "CLAIMED", company_id: held.companyId, contact_id: held.contact.id, queued_by: null, device_id: device.deviceId, claimed_at: w.now().toISOString(), lease_expires_at: iso(w.now().getTime() + 5 * MINUTE) });
    const corrected = await unknownContact({ changedDaysAgo: 30 });
    as(store, REVIEWER);
    expect((await api.setConnection(corrected.contact.id, "CONNECTED")).status).toBe(200);
    as(store, ADMIN);
    await device.claimed();
    expect(row(held.contact.id).connection_state).toBe("UNKNOWN");
    expect(row(corrected.contact.id).connection_state).toBe("CONNECTED");
  });

  it("the 90-day rule is kept: the contact cannot be asked again until 90 days after the last request, even though it is NOT_CONNECTED now", async () => {
    const stuck = await unknownContact({ changedDaysAgo: 30, lastRequestDaysAgo: 35 });
    await sweep();
    expect(row(stuck.contact.id).connection_state).toBe("NOT_CONNECTED");
    as(store, REVIEWER);
    const res = await api.queue({ kind: "CONNECT", contact_id: stuck.contact.id });
    expect(res.status).toBe(409);
    expect(store.linkedinTasks.filter((t) => t.contact_id === stuck.contact.id && t.kind === "CONNECT")).toEqual([]);
  });

  it("works for the organization's own contacts only: another organization's UNKNOWN contact is not touched by this organization's claim", async () => {
    const foreignCompany = await seedCompany(store, ORG_B, "Other company");
    const foreign = seedContact(store, ORG_B, foreignCompany, { state: "UNKNOWN", slug: "other-org", changed_at: iso(w.now().getTime() - 90 * DAY) });
    await unknownContact({ changedDaysAgo: 30 });
    await sweep();
    expect(row(foreign.id).connection_state).toBe("UNKNOWN");
  });

  it("the sweep also runs when the companion is switched off or paused (the claim sweeps first, then answers DISABLED or PAUSED)", async () => {
    const stuck = await unknownContact({ changedDaysAgo: 30 });
    as(store, ADMIN);
    expect((await api.control("PAUSE")).status).toBe(200);
    const answer = await sweep();
    expect(answer.reason).toBe("PAUSED");
    expect(row(stuck.contact.id).connection_state).toBe("NOT_CONNECTED");
  });

  describe("the move is a compare-and-set on what the sweep saw (L-10b)", () => {
    const spyOnce = <K extends "listTasksOfContact" | "listContactsInStates">(name: K, before: () => void) => {
      const original = store[name].bind(store) as (...a: unknown[]) => Promise<unknown>;
      return vi.spyOn(store, name).mockImplementationOnce((async (...a: unknown[]) => {
        before();
        return original(...a);
      }) as never);
    };

    it("a contact that became UNKNOWN again meanwhile (a new time) is not moved on the old reading: it stays UNKNOWN with its new time, no audit row, and its own clock starts again", async () => {
      const stuck = await unknownContact({ changedDaysAgo: 30 });
      const newTime = iso(w.now().getTime() - DAY);
      spyOnce("listTasksOfContact", () => {
        row(stuck.contact.id).connection_changed_at = newTime; // a check settled and came back to UNKNOWN between the sweep's reading and its update
      });
      const before = auditsOf(store, "LINKEDIN_CONNECTION_EXPIRED").length;
      await sweep();
      expect(row(stuck.contact.id)).toMatchObject({ connection_state: "UNKNOWN", connection_changed_at: newTime });
      expect(auditsOf(store, "LINKEDIN_CONNECTION_EXPIRED")).toHaveLength(before);
    });

    it("a contact whose state changed meanwhile (a person set CONNECTED) is left as the person made it, and counted nowhere", async () => {
      const stuck = await unknownContact({ changedDaysAgo: 30 });
      spyOnce("listTasksOfContact", () => {
        Object.assign(row(stuck.contact.id), { connection_state: "CONNECTED", connection_changed_at: w.now().toISOString() });
      });
      const before = auditsOf(store, "LINKEDIN_CONNECTION_EXPIRED").length;
      await sweep();
      expect(row(stuck.contact.id).connection_state).toBe("CONNECTED");
      expect(auditsOf(store, "LINKEDIN_CONNECTION_EXPIRED")).toHaveLength(before);
    });

    it("the contact is read again right before the move: a snapshot that says 'expired' while the stored contact says 'fresh' does not move it, and the others in the same sweep still do", async () => {
      const racy = await unknownContact({ changedDaysAgo: 30 });
      const plain = await unknownContact({ changedDaysAgo: 40 });
      const listed = await store.listContactsInStates(ORG, ["UNKNOWN"], 200); // what the sweep reads: both contacts, both old
      expect(listed.map((c) => c.id).sort()).toEqual([racy.contact.id, plain.contact.id].sort());
      row(racy.contact.id).connection_changed_at = w.now().toISOString(); // then it settles and comes back to UNKNOWN: fresh in the table, old in the list
      vi.spyOn(store, "listContactsInStates").mockResolvedValueOnce(listed);
      await sweep();
      expect(row(racy.contact.id).connection_state).toBe("UNKNOWN");
      expect(row(plain.contact.id).connection_state).toBe("NOT_CONNECTED");
    });

    it("moveConnection with `only`: moves when the time is still the one read (a time with the same millisecond, or null for never set), and refuses a different time or a different state", async () => {
      const a = await unknownContact({ changedDaysAgo: 30 });
      const readAt = row(a.contact.id).connection_changed_at;
      const at = w.now().toISOString();
      expect(await store.moveConnection(ORG, a.contact.id, "UNKNOWN", "NOT_CONNECTED", { changed_at: at }, { changed_at: iso(w.now().getTime() - DAY) })).toBeNull(); // another time
      expect(await store.moveConnection(ORG, a.contact.id, "UNKNOWN", "NOT_CONNECTED", { changed_at: at }, { changed_at: null })).toBeNull(); // it was set
      expect(await store.moveConnection(ORG, a.contact.id, "CONNECTED", "NOT_CONNECTED", { changed_at: at }, { changed_at: readAt })).toBeNull(); // another state
      expect(row(a.contact.id).connection_state).toBe("UNKNOWN");
      expect(await store.moveConnection(ORG, a.contact.id, "UNKNOWN", "NOT_CONNECTED", { changed_at: at }, { changed_at: readAt })).toMatchObject({ connection_state: "NOT_CONNECTED", connection_changed_at: at });
      const never = seedContact(store, ORG, await seedCompany(store, ORG, "Never set"), { state: "UNKNOWN", slug: "never-set", changed_at: null });
      expect(await store.moveConnection(ORG, never.id, "UNKNOWN", "NOT_CONNECTED", { changed_at: at }, { changed_at: readAt })).toBeNull();
      expect(await store.moveConnection(ORG, never.id, "UNKNOWN", "NOT_CONNECTED", { changed_at: at }, { changed_at: null })).toMatchObject({ connection_state: "NOT_CONNECTED" });
      // without `only` the old behaviour holds: the state alone is compared
      const plain = await unknownContact({ changedDaysAgo: 5 });
      expect(await store.moveConnection(ORG, plain.contact.id, "UNKNOWN", "NOT_CONNECTED", { changed_at: at })).toMatchObject({ connection_state: "NOT_CONNECTED" });
    });
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// 3. M5b-I24: offboarding
// ---------------------------------------------------------------------------------------------------------------------

describe("M5b-I24: removing a member revokes their devices and cancels the tasks they queued", () => {
  let n = 0;
  async function queued(by: string, o: { kind?: "MESSAGE" | "CHECK_CONNECTION"; state?: "QUEUED" | "WAITING_FOR_CONNECTION" | "CLAIMED" | "COMPLETED" | "NEEDS_PERSON"; org?: string; device?: string } = {}) {
    n += 1;
    const org = o.org ?? ORG;
    const companyId = await seedCompany(store, org, `Offboarding company ${n}`);
    const kind = o.kind ?? "CHECK_CONNECTION";
    const contact = seedContact(store, org, companyId, { state: kind === "MESSAGE" ? "CONNECTED" : "REQUEST_PENDING", slug: `${CONTACT_SLUG}-o${n}`, last_request_at: iso(w.now().getTime() - 2 * DAY) });
    const draft = kind === "MESSAGE" ? seedDraft(store, org, companyId, {}) : null;
    const task = seedTask(store, org, {
      kind,
      state: o.state ?? "QUEUED",
      company_id: companyId,
      contact_id: contact.id,
      draft,
      queued_by: by,
      queued_at: iso(w.now().getTime() - n * MINUTE),
      ...(o.state === "CLAIMED" ? { device_id: o.device ?? "0d0d0d0d-0000-4000-8000-0000000000bb", claimed_at: w.now().toISOString(), lease_expires_at: iso(w.now().getTime() + 5 * MINUTE) } : {}),
    });
    return { companyId, contact, task };
  }
  const task = (id: string) => store.linkedinTasks.find((t) => t.id === id)!;
  const device = (id: string) => store.companionDevices.find((d) => d.id === id)!;
  const member = (user: string, org = ORG) => store.members.find((m) => m.org_id === org && m.user_id === user)!;
  const offboardRows = () => auditsOf(store, LINKEDIN_OFFBOARDED_ACTION);

  beforeEach(async () => {
    n = 0;
    await enableCompanion(store, WIDE);
  });

  it("every device the person paired is revoked at once (the next call of that device is 401), devices other people paired keep working, one summary row with counts only", async () => {
    const mine1 = await pairDevice(store, "Laptop one", ADMIN2);
    const mine2 = await pairDevice(store, "Laptop two", ADMIN2);
    const others = await pairDevice(store, "Laptop three", ADMIN);
    as(store, ADMIN);
    const res = await del(ADMIN2);
    expect(res.status).toBe(204);
    expect(device(mine1.deviceId).revoked_at).toBe(w.now().toISOString());
    expect(device(mine2.deviceId).revoked_at).toBe(w.now().toISOString());
    expect(device(others.deviceId).revoked_at).toBeNull();
    expect((await mine1.heartbeat()).status).toBe(401);
    expect((await mine2.claim()).status).toBe(401);
    expect((await others.heartbeat()).status).toBe(200);
    expect(member(ADMIN2).status).toBe("removed");
    expect(offboardRows()).toEqual([{ orgId: ORG, actor: ADMIN, action: LINKEDIN_OFFBOARDED_ACTION, details: { devices_revoked: 2, tasks_cancelled: 0, pairings_expired: 0 } }]);
  });

  it("cancels the tasks the person queued that no device holds (QUEUED and WAITING_FOR_CONNECTION), with one fixed code; a claimed task, finished tasks and other people's tasks are left alone", async () => {
    const a = await queued(REVIEWER, { kind: "MESSAGE", state: "QUEUED" });
    const b = await queued(REVIEWER, { kind: "MESSAGE", state: "WAITING_FOR_CONNECTION" });
    const c = await queued(REVIEWER, { kind: "CHECK_CONNECTION", state: "QUEUED" });
    const claimed = await queued(REVIEWER, { kind: "MESSAGE", state: "CLAIMED" });
    const completed = await queued(REVIEWER, { state: "COMPLETED" });
    const needsPerson = await queued(REVIEWER, { state: "NEEDS_PERSON" });
    const theirs = await queued(ADMIN, { kind: "MESSAGE", state: "QUEUED" });
    const system = await queued(null as unknown as string, { state: "QUEUED" });
    as(store, ADMIN);
    expect((await del(REVIEWER)).status).toBe(204);
    for (const t of [a, b, c]) expect(task(t.task.id), t.task.kind).toMatchObject({ state: "CANCELLED", result_code: "QUEUER_REMOVED", finished_at: w.now().toISOString(), run_after: null });
    expect(task(claimed.task.id).state).toBe("CLAIMED");
    expect(task(completed.task.id).state).toBe("COMPLETED");
    expect(task(needsPerson.task.id).state).toBe("NEEDS_PERSON");
    expect(task(theirs.task.id).state).toBe("QUEUED");
    expect(task(system.task.id).state).toBe("QUEUED");
    expect(offboardRows()).toEqual([{ orgId: ORG, actor: ADMIN, action: LINKEDIN_OFFBOARDED_ACTION, details: { devices_revoked: 0, tasks_cancelled: 3, pairings_expired: 0 } }]);
    expect(CANCEL_CODES).toContain("QUEUER_REMOVED");
    expect(CANCEL_MESSAGE.QUEUER_REMOVED).toMatch(/removed/);
  });

  it("a cancelled connection request puts its contact back to NOT_CONNECTED (nothing was sent), and the request date is not invented", async () => {
    const companyId = await seedCompany(store, ORG, "Connect company");
    const contact = seedContact(store, ORG, companyId, { state: "NOT_CONNECTED", slug: `${CONTACT_SLUG}-cn` });
    as(store, REVIEWER);
    const queuedRes = await api.queue({ kind: "CONNECT", contact_id: contact.id });
    expect(queuedRes.status).toBe(201);
    expect(store.linkedinContacts.find((c) => c.id === contact.id)!.connection_state).toBe("REQUEST_QUEUED");
    w.advance(MINUTE);
    as(store, ADMIN);
    expect((await del(REVIEWER)).status).toBe(204);
    expect(store.linkedinContacts.find((c) => c.id === contact.id)).toMatchObject({ connection_state: "NOT_CONNECTED", last_request_at: null });
    expect(store.linkedinTasks.filter((t) => t.contact_id === contact.id)).toMatchObject([{ kind: "CONNECT", state: "CANCELLED", result_code: "QUEUER_REMOVED" }]);
  });

  it("devices and tasks together: one row, both counts; the person may be an Admin who paired devices and also queued tasks", async () => {
    const d = await pairDevice(store, "Laptop", ADMIN2);
    const t = await queued(ADMIN2, { kind: "MESSAGE", state: "QUEUED" });
    await queued(ADMIN2, { kind: "CHECK_CONNECTION", state: "WAITING_FOR_CONNECTION" });
    as(store, ADMIN);
    expect((await del(ADMIN2)).status).toBe(204);
    expect(device(d.deviceId).revoked_at).not.toBeNull();
    expect(task(t.task.id).state).toBe("CANCELLED");
    expect(offboardRows().map((r) => r.details)).toEqual([{ devices_revoked: 1, tasks_cancelled: 2, pairings_expired: 0 }]);
  });

  it("a person who paired nothing and queued nothing: the removal writes only the usual MEMBER_REMOVED row, no LinkedIn row", async () => {
    as(store, ADMIN);
    expect((await del(RESEARCHER)).status).toBe(204);
    expect(offboardRows()).toEqual([]);
    expect(auditsOf(store, "MEMBER_REMOVED")).toEqual([{ orgId: ORG, actor: ADMIN, action: "MEMBER_REMOVED", targetType: "membership", targetId: RESEARCHER }]);
  });

  it("a device that was already revoked is not counted again; a person's earlier revoked device and finished tasks do not make a row", async () => {
    const d = await pairDevice(store, "Old laptop", ADMIN2);
    as(store, ADMIN2);
    expect((await api.revoke(d.deviceId)).status).toBe(200);
    const revokedAt = device(d.deviceId).revoked_at;
    w.advance(HOUR);
    as(store, ADMIN);
    expect((await del(ADMIN2)).status).toBe(204);
    expect(device(d.deviceId).revoked_at).toBe(revokedAt);
    expect(offboardRows()).toEqual([]);
  });

  it("only this organization: the same person's devices and tasks in another organization are not touched, and another organization's Admin cannot remove them", async () => {
    store.addMember(ORG, MULTI, ["reviewer"]);
    store.addMember(ORG_B, MULTI, ["reviewer"]);
    const mine = await queued(MULTI, { kind: "MESSAGE", state: "QUEUED" });
    const foreign = await queued(MULTI, { kind: "MESSAGE", state: "QUEUED", org: ORG_B });
    store.companionDevices.push({ id: "0dec0dec-0000-4000-8000-0000000000b1", org_id: ORG_B, label: "Other org device", paired_by: MULTI, created_at: w.now().toISOString(), last_seen_at: null, revoked_at: null } as never);
    as(store, ADMIN_B);
    expect((await del(MULTI)).status).toBe(204); // ADMIN_B removes them from ORG_B
    expect(task(foreign.task.id).state).toBe("CANCELLED");
    expect(task(mine.task.id).state).toBe("QUEUED"); // organization A's task: untouched by B's removal
    as(store, ADMIN);
    expect((await del(MULTI)).status).toBe(204);
    expect(task(mine.task.id).state).toBe("CANCELLED");
    expect(offboardRows().map((r) => [r.orgId, r.details])).toEqual([
      [ORG_B, { devices_revoked: 1, tasks_cancelled: 1, pairings_expired: 0 }],
      [ORG, { devices_revoked: 0, tasks_cancelled: 1, pairings_expired: 0 }],
    ]);
  });

  it("the row and everything else hold no contact name, no link, no task id, no company, no device id and no text: counts only", async () => {
    const d = await pairDevice(store, "Maria's laptop", ADMIN2);
    const t = await queued(ADMIN2, { kind: "MESSAGE", state: "QUEUED" });
    as(store, ADMIN);
    const res = await del(ADMIN2);
    const text = await res.text();
    expectNoPersonalData(text, "the answer");
    expectNoPersonalData(auditText(store), "the audit log");
    const row = offboardRows()[0];
    expect(Object.keys(row).sort()).toEqual(["action", "actor", "details", "orgId"]);
    expect(Object.keys(row.details as object).sort()).toEqual(["devices_revoked", "pairings_expired", "tasks_cancelled"]);
    // the pairing rows of the earlier days name the device (that is theirs); what the removal wrote names none of the ids and no label
    const written = JSON.stringify([...offboardRows(), ...auditsOf(store, "MEMBER_REMOVED")]);
    for (const id of [d.deviceId, t.task.id, t.contact.id, t.companyId]) expect(written).not.toContain(id);
    expect(written).not.toContain("Maria's laptop");
  });

  it("the other guards of the removal still hold: only an Admin, the last Admin stays, an unknown person is 404, and a refused removal does not offboard anyone", async () => {
    const t = await queued(REVIEWER, { kind: "MESSAGE", state: "QUEUED" });
    for (const who of [REVIEWER, RESEARCHER]) {
      as(store, who);
      expect((await del(REVIEWER)).status, who).toBe(403);
    }
    as(store, ADMIN);
    expect((await del("33333333-0000-4000-8000-0000000000ff")).status).toBe(404);
    expect(task(t.task.id).state).toBe("QUEUED");
    expect(offboardRows()).toEqual([]);
    // the last Admin: remove one Admin, then the other is refused (409), and their devices stay
    expect((await del(ADMIN2)).status).toBe(204);
    const mine = await pairDevice(store, "Last admin laptop", ADMIN);
    as(store, ADMIN);
    expect((await del(ADMIN)).status).toBe(409);
    expect(device(mine.deviceId).revoked_at).toBeNull();
    expect(member(ADMIN).status).toBe("active");
  });

  it("removing the same person twice is safe: the second call is 404, writes nothing and cancels nothing more", async () => {
    await queued(REVIEWER, { kind: "MESSAGE", state: "QUEUED" });
    as(store, ADMIN);
    expect((await del(REVIEWER)).status).toBe(204);
    const before = JSON.stringify([store.audits, store.linkedinTasks, store.companionDevices]);
    expect((await del(REVIEWER)).status).toBe(404);
    expect(JSON.stringify([store.audits, store.linkedinTasks, store.companionDevices])).toBe(before);
  });

  it("a failure while offboarding stops the removal (the person stays a member and the Admin can try again), and nothing is logged with the error's text", async () => {
    await queued(REVIEWER, { kind: "MESSAGE", state: "QUEUED" });
    const spy = vi.spyOn(store, "listTasksQueuedBy").mockRejectedValueOnce(new Error(`broke on ${CONTACT_NAME}`));
    as(store, ADMIN);
    const res = await del(REVIEWER);
    expect(res.status).toBe(500);
    expectNoPersonalData(await res.text(), "the error answer");
    // the one line the API's own handler writes for an unexpected error: the error's NAME only, never its text
    expect(consoleSpies.flatMap((x) => x.mock.calls)).toEqual([["Unhandled API error:", "Error"]]);
    consoleSpies.forEach((x) => x.mockClear());
    expect(member(REVIEWER).status).toBe("active");
    spy.mockRestore();
    expect((await del(REVIEWER)).status).toBe(204); // the retry works
    expect(member(REVIEWER).status).toBe("removed");
  });

  it("a removed person's claimed task is left to finish: the device that holds it can still report, and the task ends as the device says", async () => {
    const device1 = await pairDevice(store, "Laptop", ADMIN);
    const held = await queued(REVIEWER, { kind: "CHECK_CONNECTION", state: "CLAIMED", device: device1.deviceId });
    as(store, ADMIN);
    expect((await del(REVIEWER)).status).toBe(204);
    expect(task(held.task.id).state).toBe("CLAIMED");
    const res = await device1.result(held.task.id, { outcome: "DONE", code: "STILL_PENDING" });
    expect(res.status).toBe(200);
    expect(task(held.task.id).state).toBe("COMPLETED");
  });

  // ----- the pairing codes and the second sweep (M-3) -----
  const pairingCode = async (by: string) => {
    as(store, by);
    const res = await api.pairing();
    expect(res.status).toBe(201);
    return ((await res.json()) as { code: string }).code;
  };
  const warned = () => consoleSpies.flatMap((x) => x.mock.calls).map((c) => String(c[0]));

  it("an unused pairing code the person made stops working with the removal; a used one, an expired one and other people's codes are not touched; the row counts the codes removed", async () => {
    const mineUnused = await pairingCode(ADMIN2);
    const mineUsed = await pairingCode(ADMIN2);
    expect((await pairWith(mineUsed)).status).toBe(200); // redeemed before the removal: a device paired by the person
    const mineExpired = await pairingCode(ADMIN2);
    w.advance(11 * MINUTE); // that one ran out; so did the others, so make the codes that matter fresh again
    const freshMine = await pairingCode(ADMIN2);
    const others = await pairingCode(ADMIN);
    const before = store.companionPairings.length;
    as(store, ADMIN);
    expect((await del(ADMIN2)).status).toBe(204);
    const rows = store.companionPairings;
    expect(before - rows.length).toBe(1); // only freshMine was unused and unexpired
    expect(rows.some((p) => p.created_by === ADMIN2 && p.used_at === null && Date.parse(p.expires_at) > w.now().getTime())).toBe(false);
    expect(rows.some((p) => p.created_by === ADMIN && p.used_at === null)).toBe(true);
    expect((await pairWith(freshMine)).status).not.toBe(200); // the code that was still good is refused as any wrong code
    expect((await pairWith(mineUnused)).status).not.toBe(200);
    expect((await pairWith(mineExpired)).status).not.toBe(200);
    expect((await pairWith(others)).status).toBe(200); // another person's code still pairs
    expect(offboardRows().map((r) => r.details)).toEqual([{ devices_revoked: 1, tasks_cancelled: 0, pairings_expired: 1 }]);
    expect(store.companionDevices.filter((d) => d.paired_by === ADMIN2 && d.revoked_at !== null)).toHaveLength(1);
  });

  it("a removal where only a pairing code was unused still writes the one row (that is something the removal did), with the other two counts at 0", async () => {
    await pairingCode(ADMIN2);
    as(store, ADMIN);
    expect((await del(ADMIN2)).status).toBe(204);
    expect(offboardRows().map((r) => r.details)).toEqual([{ devices_revoked: 0, tasks_cancelled: 0, pairings_expired: 1 }]);
  });

  it("the second sweep, after the membership ended, catches what happened in between: a code redeemed (its device is revoked), a code left unused (removed) and a task queued (cancelled); both sweeps' counts add up in the one row", async () => {
    const early = await pairDevice(store, "Early laptop", ADMIN2); // found by the first sweep
    const earlyTask = await queued(ADMIN2, { kind: "MESSAGE", state: "QUEUED" });
    const midTaskCompany = await seedCompany(store, ORG, "In between");
    const midContact = seedContact(store, ORG, midTaskCompany, { state: "REQUEST_PENDING", slug: "in-between", last_request_at: iso(w.now().getTime() - DAY) });
    let late: Companion | undefined;
    let lateCode = "";
    let lateTask: string | undefined;
    const removeMember = store.removeMember.bind(store);
    vi.spyOn(store, "removeMember").mockImplementationOnce(async (org: string, user: string) => {
      // the first sweep is over, the membership has not ended: the person is still a member, so they can still do all of this
      const code = await pairingCode(ADMIN2);
      const paired = await pairWith(code, "Late laptop");
      expect(paired.status).toBe(200);
      const body = (await paired.json()) as { device_id: string; token: string };
      late = new Companion(body.token, body.device_id);
      lateCode = await pairingCode(ADMIN2);
      as(store, ADMIN2);
      lateTask = seedTask(store, ORG, { kind: "CHECK_CONNECTION", state: "QUEUED", company_id: midTaskCompany, contact_id: midContact.id, queued_by: ADMIN2 }).id;
      as(store, ADMIN);
      return removeMember(org, user);
    });
    as(store, ADMIN);
    expect((await del(ADMIN2)).status).toBe(204);
    expect(member(ADMIN2).status).toBe("removed");
    expect(device(early.deviceId).revoked_at).not.toBeNull(); // first sweep
    expect(task(earlyTask.task.id).state).toBe("CANCELLED"); // first sweep
    expect(device((late as Companion).deviceId).revoked_at).toBe(w.now().toISOString()); // second sweep
    expect(task(lateTask as string)).toMatchObject({ state: "CANCELLED", result_code: "QUEUER_REMOVED" }); // second sweep
    expect((await pairWith(lateCode)).status).not.toBe(200); // second sweep
    expect((await early.heartbeat()).status).toBe(401);
    expect(((await (late as Companion).heartbeat()) as Response).status).toBe(401); // the device that was paired in between is dead
    expect(offboardRows().map((r) => r.details)).toEqual([{ devices_revoked: 2, tasks_cancelled: 2, pairings_expired: 1 }]); // the codes that were redeemed are not 'expired': only the one left unused counts
    expect(offboardRows()).toHaveLength(1);
    expect(warned()).toEqual([]);
  });

  it("the second sweep never fails the removal: its error is the fixed warning (the name only), the removal is answered 204, the member is removed, the row holds the first sweep's counts and MEMBER_REMOVED is still written", async () => {
    await queued(REVIEWER, { kind: "MESSAGE", state: "QUEUED" });
    const original = store.listTasksQueuedBy.bind(store);
    const spy = vi
      .spyOn(store, "listTasksQueuedBy")
      .mockImplementationOnce(original)
      .mockRejectedValueOnce(new Error(`database said: ${CONTACT_NAME} ${CONTACT_URL}`));
    as(store, ADMIN);
    const res = await del(REVIEWER);
    expect(res.status).toBe(204);
    expect(spy).toHaveBeenCalledTimes(2);
    expect(member(REVIEWER).status).toBe("removed");
    expect(warned()).toEqual(["LinkedIn offboarding: the second sweep failed: Error"]);
    expectNoPersonalData(warned(), "the warning");
    expect(offboardRows().map((r) => r.details)).toEqual([{ devices_revoked: 0, tasks_cancelled: 1, pairings_expired: 0 }]);
    expect(auditsOf(store, "MEMBER_REMOVED")).toHaveLength(1);
    consoleSpies.forEach((x) => x.mockClear());
    spy.mockRestore();
  });

  it("a second sweep that fails on the device or the pairing statement is handled the same way; the first sweep still fails closed on either", async () => {
    for (const method of ["revokeDevicesPairedBy", "expirePairingsCreatedBy"] as const) {
      const who = method === "revokeDevicesPairedBy" ? REVIEWER : RESEARCHER;
      const original = (store[method] as (...a: unknown[]) => Promise<unknown>).bind(store);
      // the first sweep fails: the removal does not happen
      let spy = vi.spyOn(store, method).mockRejectedValueOnce(new TypeError("broke"));
      as(store, ADMIN);
      const refused = await del(who);
      expect(refused.status, method).toBe(500);
      expect(member(who).status, method).toBe("active");
      consoleSpies.forEach((x) => x.mockClear());
      spy.mockRestore();
      // the second sweep fails: the removal stands
      spy = vi.spyOn(store, method).mockImplementationOnce(original as never).mockRejectedValueOnce(new TypeError("broke"));
      as(store, ADMIN);
      expect((await del(who)).status, method).toBe(204);
      expect(member(who).status, method).toBe("removed");
      expect(warned(), method).toEqual(["LinkedIn offboarding: the second sweep failed: TypeError"]);
      consoleSpies.forEach((x) => x.mockClear());
      spy.mockRestore();
    }
  });

  it("a failure to write the summary row after the removal does not fail it either: the warning names the error only", async () => {
    await pairDevice(store, "Laptop", ADMIN2);
    const original = store.audit.bind(store);
    vi.spyOn(store, "audit").mockImplementation(async (e) => {
      if (e.action === LINKEDIN_OFFBOARDED_ACTION) throw new RangeError(`row held ${CONTACT_NAME}`);
      return original(e);
    });
    as(store, ADMIN);
    expect((await del(ADMIN2)).status).toBe(204);
    expect(warned()).toEqual(["LinkedIn offboarding: the audit row could not be written: RangeError"]);
    expect(auditsOf(store, "MEMBER_REMOVED")).toHaveLength(1);
    consoleSpies.forEach((x) => x.mockClear());
  });

  it("FAILS CLOSED when more tasks are waiting than one removal clears (2000): the removal does not happen, nothing else is written, what was cancelled stays cancelled, and running it again finishes the job", async () => {
    const companyId = await seedCompany(store, ORG, "Many tasks");
    const contact = seedContact(store, ORG, companyId, { state: "REQUEST_PENDING", slug: "many-tasks", last_request_at: iso(w.now().getTime() - DAY) });
    const ids: string[] = [];
    for (let i = 0; i < OFFBOARD_MAX_TASKS + 1; i += 1) ids.push(seedTask(store, ORG, { kind: "CHECK_CONNECTION", state: "QUEUED", company_id: companyId, contact_id: contact.id, queued_by: REVIEWER, queued_at: iso(w.now().getTime() - (OFFBOARD_MAX_TASKS + 5 - i) * 1000) }).id);
    as(store, ADMIN);
    const refused = await del(REVIEWER);
    expect(refused.status).toBe(409);
    const body = (await refused.json()) as { error: { code: string; message: string } };
    expect(body.error).toEqual({ code: "CONFLICT", message: OFFBOARD_TOO_MANY_MESSAGE });
    expect(member(REVIEWER).status).toBe("active");
    expect(offboardRows()).toEqual([]);
    expect(auditsOf(store, "MEMBER_REMOVED")).toEqual([]);
    expect(store.linkedinTasks.filter((t) => t.queued_by === REVIEWER && t.state === "CANCELLED")).toHaveLength(OFFBOARD_MAX_TASKS);
    expect(store.linkedinTasks.filter((t) => t.queued_by === REVIEWER && t.state === "QUEUED")).toHaveLength(1);
    expect(ids).toHaveLength(OFFBOARD_MAX_TASKS + 1);
    expect(warned()).toEqual([]); // the handler writes its own line only for an unexpected error; this one is an expected CONFLICT
    expect((await del(REVIEWER)).status).toBe(204);
    expect(member(REVIEWER).status).toBe("removed");
    expect(store.linkedinTasks.filter((t) => t.queued_by === REVIEWER && t.state === "QUEUED")).toEqual([]);
    expect(offboardRows().map((r) => r.details)).toEqual([{ devices_revoked: 0, tasks_cancelled: 1, pairings_expired: 0 }]);
  });

  it("exactly 2000 waiting tasks are cleared in one removal (the limit is the most one removal clears, not one less)", async () => {
    const companyId = await seedCompany(store, ORG, "Exactly many tasks");
    const contact = seedContact(store, ORG, companyId, { state: "REQUEST_PENDING", slug: "exactly-many", last_request_at: iso(w.now().getTime() - DAY) });
    for (let i = 0; i < OFFBOARD_MAX_TASKS; i += 1) seedTask(store, ORG, { kind: "CHECK_CONNECTION", state: "QUEUED", company_id: companyId, contact_id: contact.id, queued_by: REVIEWER });
    as(store, ADMIN);
    expect((await del(REVIEWER)).status).toBe(204);
    expect(offboardRows().map((r) => r.details)).toEqual([{ devices_revoked: 0, tasks_cancelled: OFFBOARD_MAX_TASKS, pairings_expired: 0 }]);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// 4. The Supabase half of the Home counts reads no name, no link and no more than one column per contact (L-10d)
// ---------------------------------------------------------------------------------------------------------------------

describe("the Home counts of the database half read one column of the contacts", () => {
  const source = readFileSync(new URL("./linkedin-store.ts", import.meta.url), "utf8").replace(/\r\n/g, "\n");
  const start = source.indexOf("    async linkedinHomeCounts(orgId, dayStartIso, dayEndIso) {\n      // Contacts");
  const body = source
    .slice(start, source.indexOf("\n    },\n  };\n}", start))
    .split("\n")
    .filter((line) => !line.trim().startsWith("//")) // the comments say what is NOT read; only the code counts
    .join("\n");

  it("is found, selects only company_id from outreach_contacts (two paged reads, one per question), never the name, the link or the contact id, and does not scan with the removed OR filter", () => {
    expect(start).toBeGreaterThan(0);
    const selects = [...body.matchAll(/\.select\("([^"]*)"/g)].map((m) => m[1]);
    expect(selects.filter((c) => c === "company_id")).toHaveLength(1); // one helper, called for both questions
    expect(body).toMatch(/from\("outreach_contacts"\)\.select\("company_id"\)/);
    for (const forbidden of ["profile_url", "name", "connection_changed_at", 'select("id, company_id']) expect(body.includes(forbidden), forbidden).toBe(false);
    expect(body).not.toContain(".or(");
    expect(body).toContain('which === "asked"');
    expect(body).toMatch(/\.range\(from, to\)/); // paged
  });
});
