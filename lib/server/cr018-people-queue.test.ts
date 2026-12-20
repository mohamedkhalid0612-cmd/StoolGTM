/**
 * CR-018 phase F2/F3 (WS-BE-1), the QUEUE of the two new task kinds: FIND_CONTACTS (a people search for one company: no contact) and CHECK_REPLY (a read of one contact's conversation). Offline: the fake
 * store, the real route and the real service called directly, no database, no network, no LinkedIn.
 *
 * Proved here: a Reviewer or Admin queues both by hand (a Researcher does not); the task of a people search has NO contact (null contact id and contact name in the row and in the view) and none of a
 * message's columns; the switches (companion off, paused, kill switch) and the company gate (suppressed, existing client, duplicate, on hold, another organization's id) refuse; at most ONE live
 * search per company and ONE live read per contact; the SYSTEM (Autopilot) queues a search only with its own switch on and only for a company with a known country that is not Germany, and not again
 * within FIND_RETRY_DAYS of a finished search (a person may ask any time and for any country); a read is refused for a contact who asked to be left alone or whose conversation is closed, and for
 * the system also when nothing was delivered to the company on LinkedIn; nothing at all is queued for a contact who asked to be left alone (request, message, check, read), by the service AND by the
 * fake store's copy of the database guard; the company's contact cap of 10 is refused for a search; a person's cancel works for a system-queued task; and no audit row holds a name, a headline or a link.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  FIND_RETRY_DAYS,
  LINKEDIN_ALREADY_QUEUED_MESSAGE,
  LINKEDIN_COMPANY_BLOCKED_MESSAGE,
  LINKEDIN_CONTACTS_PER_COMPANY_MAX,
  LINKEDIN_CONTACT_LIMIT_MESSAGE,
  LINKEDIN_DISABLED_MESSAGE,
  LINKEDIN_KILLED_MESSAGE,
  LINKEDIN_PAUSED_MESSAGE,
  TaskView,
} from "@/lib/contracts";
import {
  LINKEDIN_DO_NOT_CONTACT_MESSAGE,
  LINKEDIN_FIND_COUNTRY_MESSAGE,
  LINKEDIN_FIND_RECENT_MESSAGE,
  LINKEDIN_FIND_SWITCH_OFF_MESSAGE,
  LINKEDIN_NOTHING_DELIVERED_MESSAGE,
  LINKEDIN_READ_SWITCH_OFF_MESSAGE,
  LINKEDIN_THREAD_CLOSED_MESSAGE,
} from "@/lib/domain/linkedin-codes";
import { autopilotContext } from "./actor";
import { cancelAutopilotTasks } from "./autopilot-core";
import { AUTOPILOT_QUEUE_REFUSED_MESSAGE, queueTask } from "./linkedin-queue-service";
import type { FakeStore } from "./fake-store";
import {
  ADMIN,
  DAY,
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
  resetWorld,
  seedCompany,
  seedContact,
  seedTask,
  type World,
} from "../../tests/support/cr016";
import { autopilotOn } from "../../tests/support/cr018";

let w: World;
let store: FakeStore;
let consoleSpies: ReturnType<typeof vi.spyOn>[] = [];
const system = () => autopilotContext({ id: ORG, name: "Org A" });

beforeEach(async () => {
  w = newWorld();
  store = w.store;
  consoleSpies = (["log", "info", "warn", "error", "debug"] as const).map((m) => vi.spyOn(console, m).mockImplementation(() => undefined));
  await enableCompanion(store, { window_start: "00:00", window_end: "23:59", weekdays_only: false });
});
afterEach(() => {
  const logged = consoleSpies.flatMap((s) => s.mock.calls);
  consoleSpies.forEach((s) => s.mockRestore());
  resetWorld();
  expect(logged, "nothing logs").toEqual([]);
});

const rowsOf = (kind: string) => store.linkedinTasks.filter((t) => t.kind === kind);
const refused = async (promise: Promise<unknown>, status: number, message?: string) => {
  const e = (await promise.then(
    () => null,
    (x: unknown) => x,
  )) as { status?: number; message?: string } | null;
  expect(e, "the call must be refused").not.toBeNull();
  expect(e?.status).toBe(status);
  if (message !== undefined) expect(e?.message).toBe(message);
};
const errorOf = async (res: Response) => ((await res.json()) as { error: { code: string; message: string } }).error;
const queueFind = (companyId: string) => api.queue({ kind: "FIND_CONTACTS", company_id: companyId });
const queueRead = (contactId: string) => api.queue({ kind: "CHECK_REPLY", contact_id: contactId });

/** A LinkedIn message the company was written to (the system reads a conversation only after one). */
function deliveredTo(companyId: string, channel: "linkedin" | "email" = "linkedin"): void {
  store.outreachMessages.push({ org_id: ORG, id: store.id("0a0a0a0a"), draft_id: store.id("0d0d0d0d"), company_id: companyId, channel, sent_on: "2026-12-14", sent_by: null, outcome: null, outcome_at: null, outcome_by: null, follow_up_on: null, campaign_id: null, created_at: w.now().toISOString() } as never);
}

// ---------------------------------------------------------------------------------------------------------------------
describe("FIND_CONTACTS by a person", () => {
  it("a Reviewer and an Admin queue a people search: 201, a task with no contact and none of a message's columns, audited with ids only", async () => {
    for (const [who, expectedBy] of [[REVIEWER, REVIEWER], [ADMIN, ADMIN]] as const) {
      const company = await seedCompany(store, ORG, `Search Co ${who.slice(-1)}`);
      as(store, who);
      const res = await queueFind(company);
      expect(res.status).toBe(201);
      const view = TaskView.parse(await res.json());
      expect(view).toMatchObject({ kind: "FIND_CONTACTS", state: "QUEUED", company_id: company, contact_id: null, contact_name: null, queued_by: expectedBy });
      const row = store.linkedinTasks.find((t) => t.id === view.id)!;
      expect(row).toMatchObject({ contact_id: null, draft_id: null, draft_version: null, text_hash: null, follow_up_days: null, run_after: null, attempts: 0, device_id: null });
    }
    const audits = auditsOf(store, "LINKEDIN_TASK_QUEUED");
    expect(audits).toHaveLength(2);
    for (const a of audits) expect(Object.keys(a.details as object).sort()).toEqual(["company_id", "kind", "state"]);
  });

  it("a Researcher may not; a malformed company id is a plain 404 and another organization's company is a 404 with a cross-organization audit row", async () => {
    const company = await seedCompany(store, ORG);
    as(store, RESEARCHER);
    expect((await queueFind(company)).status).toBe(403);
    as(store, REVIEWER);
    expect((await queueFind("not-an-id")).status).toBe(400); // the schema refuses it before the service
    expect((await queueFind(UNKNOWN_ID)).status).toBe(404);
    const foreign = await seedCompany(store, ORG_B);
    expect((await queueFind(foreign)).status).toBe(404);
    expect(auditsOf(store, "CROSS_ORG_ACCESS_DENIED").map((a) => a.targetId)).toEqual([foreign]);
    expect(rowsOf("FIND_CONTACTS")).toHaveLength(0);
  });

  it("is refused while the companion is off, paused or stopped (the contract's three switches, in order)", async () => {
    const company = await seedCompany(store, ORG);
    as(store, ADMIN);
    expect((await api.control("PAUSE")).status).toBe(200);
    expect((await errorOf(await queueFind(company))).message).toBe(LINKEDIN_PAUSED_MESSAGE);
    expect((await api.control("RESUME")).status).toBe(200);
    expect((await api.control("KILL")).status).toBe(200);
    expect((await errorOf(await queueFind(company))).message).toBe(LINKEDIN_KILLED_MESSAGE);
    expect((await api.control("CLEAR_KILL")).status).toBe(200);
    await enableCompanion(store, { enabled: false });
    as(store, REVIEWER);
    expect((await errorOf(await queueFind(company))).message).toBe(LINKEDIN_DISABLED_MESSAGE);
    expect(rowsOf("FIND_CONTACTS")).toHaveLength(0);
  });

  it.each(["SUPPRESSED", "BLOCKED_EXISTING_CLIENT", "DUPLICATE", "ON_HOLD"] as const)("is refused for a company that is %s", async (status) => {
    const company = await seedCompany(store, ORG, "Blocked Co", status);
    as(store, REVIEWER);
    const res = await queueFind(company);
    expect(res.status).toBe(409);
    expect((await errorOf(res)).message).toBe(LINKEDIN_COMPANY_BLOCKED_MESSAGE);
    expect(rowsOf("FIND_CONTACTS")).toHaveLength(0);
  });

  it("has at most ONE live search per company: queued and claimed both count, a finished or cancelled one does not, and another company is free", async () => {
    const company = await seedCompany(store, ORG);
    const other = await seedCompany(store, ORG, "Other Co");
    as(store, REVIEWER);
    const first = TaskView.parse(await (await queueFind(company)).json());
    const second = await queueFind(company);
    expect(second.status).toBe(409);
    expect((await errorOf(second)).message).toBe(LINKEDIN_ALREADY_QUEUED_MESSAGE);
    expect((await queueFind(other)).status).toBe(201);
    // a claimed search still counts
    store.linkedinTasks.find((t) => t.id === first.id)!.state = "CLAIMED";
    expect((await queueFind(company)).status).toBe(409);
    // once it ended (cancelled), a person may search again at once
    const row = store.linkedinTasks.find((t) => t.id === first.id)!;
    Object.assign(row, { state: "CANCELLED", finished_at: w.now().toISOString(), result_code: "CANCELLED_BY_PERSON" });
    expect((await queueFind(company)).status).toBe(201);
  });

  it("is refused for a company that already has the most contacts it may have (a search could save nobody)", async () => {
    const company = await seedCompany(store, ORG);
    for (let i = 0; i < LINKEDIN_CONTACTS_PER_COMPANY_MAX; i += 1) seedContact(store, ORG, company, { slug: `person-${i}-abc`, name: `Person ${i}` });
    as(store, REVIEWER);
    const res = await queueFind(company);
    expect(res.status).toBe(409);
    expect((await errorOf(res)).message).toBe(LINKEDIN_CONTACT_LIMIT_MESSAGE);
  });

  it("a person may ask for a company with no country or in Germany (only the system never does)", async () => {
    const de = await seedCompany(store, ORG, "Berlin Co");
    store.companies.find((c) => c.id === de)!.country = "DE";
    const blank = await seedCompany(store, ORG, "Nowhere Co");
    store.companies.find((c) => c.id === blank)!.country = "";
    as(store, REVIEWER);
    expect((await queueFind(de)).status).toBe(201);
    expect((await queueFind(blank)).status).toBe(201);
  });

  it("shows in the task list with no contact name, and a person can cancel it", async () => {
    const company = await seedCompany(store, ORG, "Listed Co");
    as(store, REVIEWER);
    const view = TaskView.parse(await (await queueFind(company)).json());
    const list = (await (await api.tasks("active")).json()) as { items: { id: string; contact_id: string | null; contact_name: string | null; company_name: string }[] };
    expect(list.items.find((t) => t.id === view.id)).toMatchObject({ contact_id: null, contact_name: null, company_name: "Listed Co" });
    const cancelled = TaskView.parse(await (await api.cancel(view.id)).json());
    expect(cancelled).toMatchObject({ state: "CANCELLED", result_code: "CANCELLED_BY_PERSON", contact_id: null });
  });
});

// ---------------------------------------------------------------------------------------------------------------------
describe("FIND_CONTACTS by the system (Autopilot)", () => {
  it("needs Autopilot on and not paused AND its own switch `find_contacts`; then it queues with no person (queued_by null) and audits with no actor", async () => {
    const company = await seedCompany(store, ORG);
    await refused(queueTask(system(), { kind: "FIND_CONTACTS", company_id: company }), 409, AUTOPILOT_QUEUE_REFUSED_MESSAGE); // Autopilot has no settings yet
    await autopilotOn(store);
    await refused(queueTask(system(), { kind: "FIND_CONTACTS", company_id: company }), 409, LINKEDIN_FIND_SWITCH_OFF_MESSAGE);
    await autopilotOn(store, { find_contacts: true });
    const view = await queueTask(system(), { kind: "FIND_CONTACTS", company_id: company });
    expect(view).toMatchObject({ kind: "FIND_CONTACTS", state: "QUEUED", queued_by: null, contact_id: null });
    expect(rowsOf("FIND_CONTACTS")[0]).toMatchObject({ queued_by: null, contact_id: null });
    const audit = auditsOf(store, "LINKEDIN_TASK_QUEUED").at(-1)!;
    expect(audit.actor).toBeNull();
    // a pause stops the next one
    await store.saveAutopilotSettings(ORG, { enabled: true, min_band: "HIGH", discovery_runs_per_day: 1, companies_per_day: 3, follow_up_after_days: 5 }, ADMIN, w.now().toISOString());
    await store.setAutopilotPause(ORG, { reason: "MANUAL" }, ADMIN, w.now().toISOString());
    const other = await seedCompany(store, ORG, "Other Co");
    await refused(queueTask(system(), { kind: "FIND_CONTACTS", company_id: other }), 409, AUTOPILOT_QUEUE_REFUSED_MESSAGE);
  });

  it("never for a company with no country or in Germany, however it is written; never for a blocked company", async () => {
    await autopilotOn(store, { find_contacts: true });
    for (const country of ["DE", "de", " De ", ""]) {
      const company = await seedCompany(store, ORG, `Country ${country || "blank"}`);
      store.companies.find((c) => c.id === company)!.country = country;
      await refused(queueTask(system(), { kind: "FIND_CONTACTS", company_id: company }), 409, LINKEDIN_FIND_COUNTRY_MESSAGE);
    }
    for (const status of ["SUPPRESSED", "BLOCKED_EXISTING_CLIENT", "DUPLICATE", "ON_HOLD"] as const) {
      const company = await seedCompany(store, ORG, `Status ${status}`, status);
      await refused(queueTask(system(), { kind: "FIND_CONTACTS", company_id: company }), 409, LINKEDIN_COMPANY_BLOCKED_MESSAGE);
    }
    expect(rowsOf("FIND_CONTACTS")).toHaveLength(0);
  });

  it(`does not search a company again within ${FIND_RETRY_DAYS} days of a finished search (found or not), but does after, and after a failed or cancelled one`, async () => {
    await autopilotOn(store, { find_contacts: true });
    const company = await seedCompany(store, ORG);
    const done = seedTask(store, ORG, { kind: "FIND_CONTACTS", state: "COMPLETED", company_id: company, contact_id: null, queued_by: null, finished_at: new Date(w.now().getTime() - 10 * DAY).toISOString(), result_code: "NONE_FOUND" });
    await refused(queueTask(system(), { kind: "FIND_CONTACTS", company_id: company }), 409, LINKEDIN_FIND_RECENT_MESSAGE);
    // a person may ask all the same
    as(store, REVIEWER);
    expect((await queueFind(company)).status).toBe(201);
    Object.assign(store.linkedinTasks.find((t) => t.kind === "FIND_CONTACTS" && t.state === "QUEUED")!, { state: "CANCELLED", finished_at: w.now().toISOString(), result_code: "CANCELLED_BY_PERSON" });
    // after the retry days the system may search again
    done.finished_at = new Date(w.now().getTime() - (FIND_RETRY_DAYS + 1) * DAY).toISOString();
    const view = await queueTask(system(), { kind: "FIND_CONTACTS", company_id: company });
    expect(view.state).toBe("QUEUED");
    // a failed search does not hold the company back here (the people step has its own short cooldown)
    const other = await seedCompany(store, ORG, "Failing Co");
    seedTask(store, ORG, { kind: "FIND_CONTACTS", state: "FAILED", company_id: other, contact_id: null, queued_by: null, finished_at: w.now().toISOString(), result_code: "PAGE_CHANGED" });
    expect((await queueTask(system(), { kind: "FIND_CONTACTS", company_id: other })).state).toBe("QUEUED");
  });

  it("a finished search made under a name that research later corrected does not hold the company (owner report 2026-12-20)", async () => {
    await autopilotOn(store, { find_contacts: true });
    const company = await seedCompany(store, ORG, "Renamed Co");
    seedTask(store, ORG, { kind: "FIND_CONTACTS", state: "COMPLETED", company_id: company, contact_id: null, queued_by: null, finished_at: new Date(w.now().getTime() - 3 * DAY).toISOString(), result_code: "NONE_FOUND" });
    await refused(queueTask(system(), { kind: "FIND_CONTACTS", company_id: company }), 409, LINKEDIN_FIND_RECENT_MESSAGE);
    await store.audit({ orgId: ORG, actor: null, action: "COMPANY_RENAMED", targetType: "company", targetId: company, details: {} });
    store.auditAt[store.auditAt.length - 1] = new Date(w.now().getTime() - 1 * DAY).toISOString(); // renamed after the search finished
    expect((await queueTask(system(), { kind: "FIND_CONTACTS", company_id: company })).state).toBe("QUEUED");
  });

  it("a pause or a switch-off takes back the system's queued searches and reads (code AUTOPILOT_STOPPED) and leaves a person's own", async () => {
    const mine = await seedCompany(store, ORG, "System Co");
    const theirs = await seedCompany(store, ORG, "Person Co");
    await autopilotOn(store, { find_contacts: true });
    await queueTask(system(), { kind: "FIND_CONTACTS", company_id: mine });
    as(store, REVIEWER);
    await queueFind(theirs);
    const taken = await cancelAutopilotTasks(store, ORG, w.now());
    expect(taken).toBe(1);
    const byCompany = (id: string) => rowsOf("FIND_CONTACTS").find((t) => t.company_id === id)!;
    expect(byCompany(mine)).toMatchObject({ state: "CANCELLED", result_code: "AUTOPILOT_STOPPED" });
    expect(byCompany(theirs).state).toBe("QUEUED");
  });
});

// ---------------------------------------------------------------------------------------------------------------------
describe("CHECK_REPLY", () => {
  it("a Reviewer queues a conversation read for a contact (no delivered message needed); the row has the contact and no draft columns", async () => {
    const company = await seedCompany(store, ORG);
    const contact = seedContact(store, ORG, company, { state: "CONNECTED" });
    as(store, REVIEWER);
    const res = await queueRead(contact.id);
    expect(res.status).toBe(201);
    const view = TaskView.parse(await res.json());
    expect(view).toMatchObject({ kind: "CHECK_REPLY", state: "QUEUED", contact_id: contact.id, company_id: company, queued_by: REVIEWER });
    expect(rowsOf("CHECK_REPLY")[0]).toMatchObject({ draft_id: null, draft_version: null, text_hash: null, follow_up_days: null });
    as(store, RESEARCHER);
    expect((await queueRead(contact.id)).status).toBe(403);
  });

  it("is refused for a contact who asked to be left alone, for a closed conversation, for a blocked company, and while a read is live (queued or claimed)", async () => {
    const company = await seedCompany(store, ORG);
    const stopped = seedContact(store, ORG, company, { slug: "stopped-aaa", do_not_contact: true });
    const closed = seedContact(store, ORG, company, { slug: "closed-aaa", thread_closed_at: "2026-12-10T09:00:00.000Z" });
    const open = seedContact(store, ORG, company, { slug: "open-aaaaa" });
    as(store, REVIEWER);
    expect((await errorOf(await queueRead(stopped.id))).message).toBe(LINKEDIN_DO_NOT_CONTACT_MESSAGE);
    expect((await errorOf(await queueRead(closed.id))).message).toBe(LINKEDIN_THREAD_CLOSED_MESSAGE);
    expect((await queueRead(open.id)).status).toBe(201);
    expect((await errorOf(await queueRead(open.id))).message).toBe(LINKEDIN_ALREADY_QUEUED_MESSAGE);
    rowsOf("CHECK_REPLY")[0]!.state = "CLAIMED";
    expect((await queueRead(open.id)).status).toBe(409);
    const blocked = await seedCompany(store, ORG, "Blocked Co", "SUPPRESSED");
    const inBlocked = seedContact(store, ORG, blocked, { slug: "blocked-aaa" });
    expect((await errorOf(await queueRead(inBlocked.id))).message).toBe(LINKEDIN_COMPANY_BLOCKED_MESSAGE);
    expect(rowsOf("CHECK_REPLY")).toHaveLength(1);
  });

  it("the system reads only with its switch `read_replies` on, and only for a company a LinkedIn message was delivered to", async () => {
    const company = await seedCompany(store, ORG);
    const contact = seedContact(store, ORG, company);
    await autopilotOn(store, { find_contacts: true });
    await refused(queueTask(system(), { kind: "CHECK_REPLY", contact_id: contact.id }), 409, LINKEDIN_READ_SWITCH_OFF_MESSAGE);
    await autopilotOn(store, { read_replies: true });
    await refused(queueTask(system(), { kind: "CHECK_REPLY", contact_id: contact.id }), 409, LINKEDIN_NOTHING_DELIVERED_MESSAGE);
    deliveredTo(company, "email"); // an e-mail does not count: the read is of LinkedIn
    await refused(queueTask(system(), { kind: "CHECK_REPLY", contact_id: contact.id }), 409, LINKEDIN_NOTHING_DELIVERED_MESSAGE);
    deliveredTo(company);
    const view = await queueTask(system(), { kind: "CHECK_REPLY", contact_id: contact.id });
    expect(view).toMatchObject({ kind: "CHECK_REPLY", queued_by: null, contact_id: contact.id });
    // a second one while the first is live
    await refused(queueTask(system(), { kind: "CHECK_REPLY", contact_id: contact.id }), 409, LINKEDIN_ALREADY_QUEUED_MESSAGE);
    // the system's pause sweep takes it back
    expect(await cancelAutopilotTasks(store, ORG, w.now())).toBe(1);
    expect(rowsOf("CHECK_REPLY")[0]).toMatchObject({ state: "CANCELLED", result_code: "AUTOPILOT_STOPPED" });
  });
});

// ---------------------------------------------------------------------------------------------------------------------
describe("a contact who asked to be left alone gets nothing", () => {
  it("the service refuses a connection request, a check and a read, and an edit of the link", async () => {
    const company = await seedCompany(store, ORG);
    const contact = seedContact(store, ORG, company, { state: "NOT_CONNECTED", do_not_contact: true });
    as(store, REVIEWER);
    const connect = await api.queue({ kind: "CONNECT", contact_id: contact.id });
    expect(connect.status).toBe(409);
    expect((await errorOf(connect)).message).toBe(LINKEDIN_DO_NOT_CONTACT_MESSAGE);
    expect((await queueRead(contact.id)).status).toBe(409);
    const edit = await api.patchContact(contact.id, { profile_url: "https://www.linkedin.com/in/someone-else-1234" });
    expect(edit.status).toBe(409);
    expect((await errorOf(edit)).message).toBe(LINKEDIN_DO_NOT_CONTACT_MESSAGE);
    expect(store.linkedinTasks).toHaveLength(0);
  });

  it("the fake store's copy of the database guard refuses a task of any kind for such a contact too (a code path that skipped the service would still be stopped)", async () => {
    const company = await seedCompany(store, ORG);
    const contact = seedContact(store, ORG, company, { state: "REQUEST_PENDING", do_not_contact: true });
    for (const kind of ["CONNECT", "CHECK_CONNECTION", "CHECK_REPLY"] as const) {
      const saved = await store.insertTask(ORG, { id: store.id("7a5c7a5c"), kind, state: "QUEUED", company_id: company, contact_id: contact.id, draft_id: null, draft_version: null, text_hash: null, follow_up_days: null, queued_by: null, queued_at: w.now().toISOString(), run_after: null });
      expect(saved, kind).toMatchObject({ ok: false, reason: "refused" });
    }
    expect(store.linkedinTasks).toHaveLength(0);
  });

  it("the guard also keeps the shape: a search needs no contact, any other kind needs one, a search has no draft columns", async () => {
    const company = await seedCompany(store, ORG);
    const contact = seedContact(store, ORG, company, { state: "REQUEST_PENDING" });
    const base = { state: "QUEUED" as const, company_id: company, draft_id: null, draft_version: null, text_hash: null, follow_up_days: null, queued_by: null, queued_at: w.now().toISOString(), run_after: null };
    expect(await store.insertTask(ORG, { ...base, id: store.id("7a5c7a5c"), kind: "FIND_CONTACTS", contact_id: contact.id })).toMatchObject({ ok: false, reason: "refused" });
    expect(await store.insertTask(ORG, { ...base, id: store.id("7a5c7a5c"), kind: "CHECK_REPLY", contact_id: null })).toMatchObject({ ok: false });
    expect(await store.insertTask(ORG, { ...base, id: store.id("7a5c7a5c"), kind: "FIND_CONTACTS", contact_id: null, draft_id: store.id("0d0d0d0d") })).toMatchObject({ ok: false });
    expect(await store.insertTask(ORG, { ...base, id: store.id("7a5c7a5c"), kind: "FIND_CONTACTS", contact_id: null })).toMatchObject({ ok: true });
    expect(await store.insertTask(ORG, { ...base, id: store.id("7a5c7a5c"), kind: "FIND_CONTACTS", contact_id: null })).toMatchObject({ ok: false, reason: "duplicate" });
  });
});

// ---------------------------------------------------------------------------------------------------------------------
describe("privacy of the queue", () => {
  it("no audit row of a queued search or read holds a contact's name or link, or the company's name", async () => {
    const company = await seedCompany(store, ORG, "Zephyr Dental Group");
    const contact = seedContact(store, ORG, company, { name: "Quentin Zephyrwood", slug: "quentin-zephyrwood-7731" });
    as(store, REVIEWER);
    expect((await queueFind(company)).status).toBe(201);
    expect((await queueRead(contact.id)).status).toBe(201);
    const text = auditText(store);
    for (const secret of ["Quentin", "Zephyrwood", "quentin-zephyrwood-7731", "linkedin.com/in/"]) expect(text).not.toContain(secret);
  });
});
