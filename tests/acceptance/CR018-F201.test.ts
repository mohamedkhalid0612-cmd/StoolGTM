/**
 * CR-018 phase F2 (WS-QA): the PEOPLE SEARCH on the real app with the mock AI and a fake companion (project-docs/cr018-kickoff.md decision A4; lib/server/autopilot-people-step.ts, people-service.ts,
 * companion-claim-service.ts, companion-result-service.ts). WRITTEN, NOT RUN by its author: the coordinator runs it after the 11 CR-018 migrations are applied and the app is rebuilt and restarted.
 * It never starts, stops or touches a server.
 *
 * NEEDS (the skip prints which is missing; every case here needs a working tick, so without the secret the WHOLE file skips):
 *   - the three Supabase variables; APP_BASE_URL = the MOCK-AI app on 3057 started with   STOOL_ALLOW_DEV_PROVIDERS=1 AI_PROVIDER=mock RUN_DISPATCHER=inprocess AUTOPILOT_TICK_SECRET=<16+ characters>
 *     and M5_READY=1; AUTOPILOT_TICK_SECRET in THIS process too (the same value; never printed). AUTOPILOT_TICK=inprocess must NOT be set: the tests call the tick themselves.
 * Run one file at a time:   node node_modules/vitest/vitest.mjs run tests/acceptance/CR018-F201.test.ts --no-file-parallelism
 *
 * THE TICK IS GLOBAL (one call works for every organization whose Autopilot is on): every assertion is about this file's own organizations, companies and tasks; the counters are read per organization.
 *
 * WORLDS: WA = Autopilot on with "find contacts" on, ICP WITH decision roles, one computer (the tick cases and one real claim); WP = LinkedIn on, roles, NO Autopilot (a person queues, a device "holds"
 * the task through one legal move and reports: the result cases, without the 2-minute gap of a real claim); WL = Autopilot on, ICP WITHOUT roles; WQ = LinkedIn on, roles (the claim limits).
 *
 * CASES (A = tick and claim in WA, L = WL, P = result and person rules in WP, Q = limits in WQ):
 *   A0  premises: running, the switch is on, nothing waits
 *   A1  a researched company with no contact gets ONE search queued by the system (QUEUED, no contact, nobody as queuer); Germany, suppressed, on hold, not researched, a company with a contact and one with a
 *       draft get none; audit rows hold ids only; the day's counter; a second pass queues nothing more
 *   A1b a company with a blank country gets none (ASSUMPTION: the table accepts a two-space country)
 *   A2  the day's search limit: with room for one, exactly one of two companies is queued; with room again the other follows
 *   A3  retry rules: a search finished 31 days ago is repeated, one finished 29 days ago is not; a failed one is repeated after 24 hours, not before; a cancelled one does not hold a company back; a live one does
 *   A4  one real claim: the companion is handed the company name and the title phrases (lower case, the ICP's order) and nothing about a person; the result with five cards saves the ONE card that names the
 *       company and a title, as a contact (source companion_search, nobody as adder, not connected); the others are stored nowhere
 *   A5  a queued search older than 48 hours is cancelled (QUEUE_EXPIRED) by the claim's housekeeping, one of 47 hours is not; the company can be searched again
 *   A6  switching "find contacts" off takes back the system's queued searches (not a person's) and queues no more; switching on queues again
 *   A7  LinkedIn paused: nothing is queued; resumed: it is
 *   A8  the claim cancels a system search whose company became Germany, blank or suppressed (COMPANY_BLOCKED)
 *   L1  an ICP without decision roles: the tick queues nothing and spends no search of the day
 *   L2  a search a person queued is cancelled at the claim (NO_TITLE_KEYWORDS)
 *   P1  five cards, one qualifies: SAVED; the task is COMPLETED with the companion's code; the two audit rows hold ids, a count and the outcome word; the other four cards are stored in no table
 *   P2  the choice: more matching titles win, then the earlier title of the ICP, then the earlier card
 *   P3  NONE_FOUND: NO_CARDS, nothing saved
 *   P4  NO_MATCH: no card names the company (a part of the name is not enough), none has a title; a company that is suppressed at result time saves nothing
 *   P5  ALL_DUPLICATES: every card is a saved contact; a duplicate next to a qualifying new card saves only the new one
 *   P6  CONTACT_LIMIT: the 10th contact arrives while the search runs; at 10 a person cannot queue a search (409)
 *   P7  a result that does not fit its task or the contract is refused (400, VALIDATION_FAILED) and the task stays CLAIMED; a correct result is then still accepted
 *   P8  a person's queue rules: one live search per company (409), a repeat after a finished one is allowed, a suppressed company is refused (409), a Researcher is refused (403), another organization's
 *       company is 404; the task view of a search has no contact
 *   P9  a person may search a company in Germany (the claim hands it out); the claim cancels a person's search when the company became suppressed
 *   Q1  the hourly search limit (HOURLY_LIMIT) and Q2 the daily one (DAILY_LIMIT) refuse a claim and leave the task queued
 *
 * ASSUMPTIONS (an unverifiable one is a TEST fault if a case fails on it; the message names it):
 *   - the mock AI plays no part here: the people search never asks an AI (the kickoff decision A4);
 *   - a search task row may be INSERTED with an explicit past `queued_at`, and a QUEUED task may be moved to CLAIMED with a past `claimed_at` and then ended with a past `finished_at` (the guard of
 *     migration 020000 is read as allowing it; the CR-016 helpers do the same for other kinds);
 *   - a company row may carry the two-space country "  " (the column is char(2), no check was found), and may be moved RESEARCHED to ON_HOLD or SUPPRESSED by the service role (F102 does it);
 *   - the person who switches "find contacts" off takes back only what the system queued (queued_by null), as the settings service says ("what it queued");
 *   - the tick of WA, with no offer selected, may count a failed draft attempt for a company that gets a contact: it writes nothing and queues nothing of kind FIND_CONTACTS.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  ClaimResponse, ContactList, TaskList, TaskView, LINKEDIN_ALREADY_QUEUED_MESSAGE, LINKEDIN_COMPANY_BLOCKED_MESSAGE, LINKEDIN_CONTACT_LIMIT_MESSAGE, LINKEDIN_CONTACTS_PER_COMPANY_MAX,
} from "../../lib/contracts/linkedin";
import { FIND_OUTCOMES } from "../../lib/contracts/people";
import { announceSkip, appBase, live } from "../support/env";
import {
  DAY, HOUR, MINUTE, NO_SUCH_UUID, body, conflict, dbTask, enable, expectError, forceCancel, forceClaim, leakCounts, leaksIn, lk, pairDevice, runZone, seedContact, setCompanyStatus, waitForGap,
  type FakeCompanion, type Leaks, type M5World,
} from "../support/cr016-live";
import { cr018SkipReason, dayIn, dbCount, getSettings, getStatus, retune, runTick, seedSystemDraft, switchOn, tickSkipReason, tickUntil } from "../support/cr018-live";
import {
  LONG, ROLES, auditRows, cancelQueued, cardOf, companyName, contactsFull, dbFinds, detailsOf, makeRoleWorld, mustPatch, patchCompany, pastFind, retireResearched, runFind, scanTables, seedFindTask, sendCards, sendNoCards,
  settle, type Card,
} from "../support/cr018-f2f4-live";
import { seedCompany } from "../support/m5";
import { createHarness, type Harness } from "../support/supabase";

const gate = cr018SkipReason(true) ?? tickSkipReason();
announceSkip("CR018-F201 (the people search: needs the app, M5_READY=1 and AUTOPILOT_TICK_SECRET)", gate);

describe.skipIf(!!gate)("CR-018 F2: the people search (real app, mock AI, fake companion)", () => {
  let h: Harness;
  let WA: M5World;
  let WP: M5World;
  let WL: M5World;
  let WQ: M5World;
  let cA: FakeCompanion;
  let cP: FakeCompanion;
  let cL: FakeCompanion;
  let cQ: FakeCompanion;
  let zone = "";
  let before: Leaks;
  const base = (): string => appBase!;
  const tick = () => runTick(base());
  const org = (w: M5World): string => w.org.id;
  const lower = (xs: readonly string[]): string[] => xs.map((x) => x.toLowerCase());
  /** A headline with a made-up word on the end, so a leak sweep finds it and nothing generic matches. */
  const stray = (headline: string): string => `${headline} zxh${h.runId}`;
  const ids = (xs: readonly { id: string }[]): string[] => xs.map((x) => x.id).sort();
  /** A researched company that waits for a contact (its name identifies it for the card match). */
  const waiting = (w: M5World, tag: string, o: { country?: string; status?: string } = {}) => seedCompany(w, { name: companyName(h, tag), country: o.country, status: o.status });
  const findsOf = (w: M5World, companyId: string) => dbFinds(h, org(w), `&company_id=eq.${companyId}`);
  const tickUntilFinds = (w: M5World, companyIds: readonly string[], n: number, tries = 6) =>
    tickUntil(base(), async () => (await dbFinds(h, org(w))).filter((t) => companyIds.includes(t.company_id) && t.state === "QUEUED").length >= n, { tries, delayMs: 1_500 });

  beforeAll(async () => {
    h = createHarness(live!, { appBase });
    before = await leakCounts(h);
    zone = runZone();
    WA = await makeRoleWorld(h, "ap2a", ROLES);
    WP = await makeRoleWorld(h, "ap2p", ROLES);
    WL = await makeRoleWorld(h, "ap2l", null);
    WQ = await makeRoleWorld(h, "ap2q", ROLES);
    for (const w of [WA, WP, WL, WQ]) await enable(w.admin, zone, { limits: { search_daily: 30, search_hourly: 6 }, message_wait_days_after_accept: 0 });
    cA = await pairDevice(WA.admin, base(), "QA computer F201 a");
    cP = await pairDevice(WP.admin, base(), "QA computer F201 p");
    cL = await pairDevice(WL.admin, base(), "QA computer F201 l");
    cQ = await pairDevice(WQ.admin, base(), "QA computer F201 q");
    await switchOn(WA.admin, { find_contacts: true });
    await switchOn(WL.admin, { find_contacts: true });
  }, LONG);

  afterAll(async () => {
    await h?.cleanup();
    if (before) expect(await leakCounts(h), "this file leaves no organization, task, contact or computer behind").toEqual(before);
  }, LONG);

  // =================================================================================================================
  // WA: the tick
  // =================================================================================================================
  describe("WA: the tick and the claim", () => {
    beforeEach(async () => {
      await cancelQueued(WA, ["FIND_CONTACTS"]);
      await retireResearched(WA);
    }, LONG);

    it("A0. premises: Autopilot is RUNNING with the switch on, and no company waits", async () => {
      expect(await getStatus(WA.admin)).toMatchObject({ state: "RUNNING", blocked_by: [], waiting_for_contact: 0 });
      expect(await getSettings(WA.admin)).toMatchObject({ enabled: true, find_contacts: true, read_replies: false, answer_replies: false, booking_link: null });
    }, LONG);

    it("A1. ONE search is queued by the system for each researched company with no contact; none for Germany, suppressed, on hold, not researched, a company with a contact or with a draft", async () => {
      const p1 = await waiting(WA, "a1p1");
      const p2 = await waiting(WA, "a1p2", { country: "IE" });
      const de = await waiting(WA, "a1de", { country: "DE" });
      const sup = await waiting(WA, "a1sup");
      await setCompanyStatus(WA, sup.id, "SUPPRESSED");
      const hold = await waiting(WA, "a1hold");
      await setCompanyStatus(WA, hold.id, "ON_HOLD");
      const imported = await waiting(WA, "a1imp", { status: "IMPORTED" });
      const withContact = await waiting(WA, "a1con");
      await seedContact(WA, withContact.id, "a1con");
      await seedSystemDraft(WA, withContact.id, { requestedBy: WA.reviewer.user.id });
      const withDraft = await waiting(WA, "a1dr");
      await seedSystemDraft(WA, withDraft.id, { requestedBy: WA.reviewer.user.id });
      const positives = [p1.id, p2.id];
      const negatives = [de.id, sup.id, hold.id, imported.id, withContact.id, withDraft.id];
      const used0 = await dbCount(h, org(WA), dayIn(zone), "searches_queued");

      const r = await tickUntilFinds(WA, positives, 2);
      expect(r.reached, `after ${r.passes} passes a search is queued for both companies (is the app started with the CR-018 build, is "find contacts" on, does the ICP have decision roles?)`).toBe(true);
      await tick();
      await tick();

      const mine = (await dbFinds(h, org(WA))).filter((t) => [...positives, ...negatives].includes(t.company_id));
      expect(ids(mine.map((t) => ({ id: t.company_id }))), "exactly the two researched companies with no contact were searched, once each").toEqual([...positives].sort());
      for (const t of mine) expect({ kind: t.kind, state: t.state, contact: t.contact_id, queuedBy: t.queued_by, device: t.device_id }, "queued by the system, about a company, held by nobody").toEqual({ kind: "FIND_CONTACTS", state: "QUEUED", contact: null, queuedBy: null, device: null });

      const queuedAudit = (await auditRows(h, org(WA), ["AUTOPILOT_SEARCH_QUEUED"])).filter((r2) => positives.includes(detailsOf(r2).company_id as string));
      expect(queuedAudit.map((r2) => detailsOf(r2).company_id).sort(), "one audit row each").toEqual([...positives].sort());
      for (const row of queuedAudit) {
        expect([row.actor, row.target_type, row.target_id], "no person, no target").toEqual([null, null, null]);
        expect(detailsOf(row), "the company id and the system mark, nothing else").toEqual({ company_id: detailsOf(row).company_id, actor_kind: "autopilot" });
      }
      const taskAudit = (await auditRows(h, org(WA), ["LINKEDIN_TASK_QUEUED"])).filter((r2) => mine.some((t) => t.id === r2.target_id));
      expect(taskAudit, "and the queue's own audit row").toHaveLength(2);
      for (const row of taskAudit) expect([row.actor, detailsOf(row).kind, detailsOf(row).state, detailsOf(row).actor_kind]).toEqual([null, "FIND_CONTACTS", "QUEUED", "autopilot"]);

      expect((await dbCount(h, org(WA), dayIn(zone), "searches_queued")) - used0, "the day's counter counts exactly the two").toBe(2);
      const s = await getStatus(WA.admin);
      expect([s.waiting_for_contact, s.today.searches_queued], "the status says two companies still wait for a contact and the day's number").toEqual([2, await dbCount(h, org(WA), dayIn(zone), "searches_queued")]);
    }, LONG);

    it("A1b. a company with a blank country gets no search (ASSUMPTION: the table accepts the two-space country)", async () => {
      const blank = await waiting(WA, "a1bl", { country: "  " });
      const control = await waiting(WA, "a1blc");
      const r = await tickUntilFinds(WA, [control.id], 1);
      expect(r.reached, "the control company was searched").toBe(true);
      await tick();
      expect(await findsOf(WA, blank.id), "the blank-country company was not").toEqual([]);
    }, LONG);

    it("A2. the day's search limit: with room for one, exactly one of two companies is queued; with room for the other, it follows", async () => {
      const used = await dbCount(h, org(WA), dayIn(zone), "searches_queued");
      const x1 = await waiting(WA, "a2x1");
      const x2 = await waiting(WA, "a2x2");
      try {
        await enable(WA.admin, zone, { limits: { search_daily: used + 1, search_hourly: Math.min(6, used + 1) }, message_wait_days_after_accept: 0 });
        expect((await tickUntilFinds(WA, [x1.id, x2.id], 1)).reached, "one search is queued").toBe(true);
        await tick();
        await tick();
        expect([(await findsOf(WA, x1.id)).length, (await findsOf(WA, x2.id)).length], "the older company has it, the other waits (the day's number is used up)").toEqual([1, 0]);
        expect(await dbCount(h, org(WA), dayIn(zone), "searches_queued"), "the counter equals the limit").toBe(used + 1);
        await enable(WA.admin, zone, { limits: { search_daily: used + 5, search_hourly: 6 }, message_wait_days_after_accept: 0 });
        expect((await tickUntilFinds(WA, [x2.id], 1)).reached, "with room again the other is queued").toBe(true);
        expect((await findsOf(WA, x1.id)).length, "and the first is not queued again").toBe(1);
      } finally {
        await enable(WA.admin, zone, { limits: { search_daily: 30, search_hourly: 6 }, message_wait_days_after_accept: 0 });
      }
    }, LONG);

    it("A3. retry rules: finished 31 days ago repeats, 29 days not; failed 25 hours ago repeats, 1 hour not; a cancelled search does not hold a company back, a live one does", async () => {
      const dev = cA.deviceId!;
      const done31 = await waiting(WA, "a3d31");
      const done29 = await waiting(WA, "a3d29");
      const fail25 = await waiting(WA, "a3f25");
      const fail1 = await waiting(WA, "a3f1");
      const cancelled = await waiting(WA, "a3can");
      const live1 = await waiting(WA, "a3live");
      await pastFind(WA, dev, done31.id, { agoMs: 31 * DAY });
      await pastFind(WA, dev, done29.id, { agoMs: 29 * DAY });
      await pastFind(WA, dev, fail25.id, { agoMs: 25 * HOUR, end: "FAILED" });
      await pastFind(WA, dev, fail1.id, { agoMs: HOUR, end: "FAILED" });
      await forceCancel(h, org(WA), await seedFindTask(WA, cancelled.id));
      const liveTask = await seedFindTask(WA, live1.id);
      const repeats = [done31.id, fail25.id, cancelled.id];
      expect((await tickUntilFinds(WA, repeats, 3)).reached, "the three companies that may be searched again are queued").toBe(true);
      await tick();
      const queuedNow = async (id: string) => (await findsOf(WA, id)).filter((t) => t.state === "QUEUED");
      for (const id of repeats) expect(await queuedNow(id), "queued once, by the system").toHaveLength(1);
      expect((await queuedNow(done31.id))[0]!.queued_by).toBeNull();
      expect(await queuedNow(done29.id), "a search that finished 29 days ago is not repeated").toEqual([]);
      expect(await queuedNow(fail1.id), "a search that failed an hour ago is not repeated yet").toEqual([]);
      expect((await queuedNow(live1.id)).map((t) => t.id), "a live search is not queued a second time").toEqual([liveTask]);
    }, LONG);

    it("A4. one real claim: the companion gets the company name and the title phrases only; five cards, the ONE that names the company and a title is saved as a contact, the others are stored nowhere", async () => {
      const co = await waiting(WA, "a4");
      expect((await tickUntilFinds(WA, [co.id], 1)).reached, "the search is queued").toBe(true);
      const task = (await findsOf(WA, co.id))[0]!;
      await waitForGap(h, org(WA), 2);
      const raw = await cA.claimRaw();
      const claim = body(raw, 200, ClaimResponse);
      expect(claim.task, `a search is handed out (reason: ${claim.reason})`).not.toBeNull();
      const t = claim.task!;
      expect(t.kind).toBe("FIND_CONTACTS");
      expect(t.task_id, "the task the tick queued").toBe(task.id);
      expect(Object.keys((raw.json as { task: Record<string, unknown> }).task).sort(), "exactly the company, the phrases and the limit on the wire: no profile link, no person").toEqual(["company_name", "kind", "lease_expires_at", "max_results", "task_id", "title_keywords"]);
      if (t.kind === "FIND_CONTACTS") {
        expect(Object.keys(t).sort(), "the parsed task").toEqual(["company_name", "kind", "lease_expires_at", "max_results", "task_id", "title_keywords"]);
        expect([t.company_name, t.title_keywords, t.max_results], "the business name, the ICP's roles in lower case and in order, five cards at most").toEqual([co.name, lower(ROLES), 5]);
      }
      expect(await dbTask(h, org(WA), task.id)).toMatchObject({ state: "CLAIMED", device_id: cA.deviceId, queued_by: null });

      const q = cardOf(h, "a4q", `Head of Marketing at ${co.name}`);
      const noise: Card[] = [
        cardOf(h, "a4n1", stray("Head of Marketing at Otherco Ltd")),
        cardOf(h, "a4n2", stray("Managing Director")),
        cardOf(h, "a4n3", stray(`Intern at ${co.name}`)),
        cardOf(h, "a4n4", stray("Head of Marketing at Harborline")),
      ];
      const res = await sendCards(cA, task.id, [noise[0], noise[1], q, noise[2], noise[3]]);
      expect(res.status, res.text.slice(0, 300)).toBe(200);
      expect(leaksIn(res.text, [q.name, q.profile_url, ...noise.flatMap((c) => [c.name, c.headline, c.profile_url])]), "the answer to the companion echoes no card").toEqual([]);
      expect(await dbTask(h, org(WA), task.id)).toMatchObject({ state: "COMPLETED", result_code: "FOUND" });
      const saved = (await contactsFull(h, org(WA), `&company_id=eq.${co.id}`));
      expect(saved.map((c) => [c.name, c.profile_url, c.source, c.added_by, c.connection_state, c.do_not_contact, c.thread_closed_at]), "exactly the qualifying card, as the companion's find").toEqual([
        [q.name, q.profile_url, "companion_search", null, "NOT_CONNECTED", false, null],
      ]);
      expect(await scanTables(h, org(WA), noise.flatMap((c) => [c.name, c.headline, c.profile_url, c.profile_url.split("/in/")[1]!]), ["audit_events", "linkedin_tasks", "outreach_contacts", "drafts", "replies", "autopilot_decisions"]), "the four other cards are stored nowhere").toEqual([]);
      const searched = (await auditRows(h, org(WA), ["LINKEDIN_PEOPLE_SEARCHED"])).filter((r2) => r2.target_id === task.id);
      expect(searched).toHaveLength(1);
      expect(detailsOf(searched[0]!), "ids, the number of cards and the outcome word").toMatchObject({ company_id: co.id, cards: 5, outcome: "SAVED" });
      const found = (await auditRows(h, org(WA), ["LINKEDIN_CONTACT_FOUND"])).filter((r2) => r2.target_id === saved[0]!.id);
      expect(found.map((r2) => [r2.target_type, detailsOf(r2).company_id, detailsOf(r2).contact_id])).toEqual([["linkedin_contact", co.id, saved[0]!.id]]);
      expect(await dbCount(h, org(WA), dayIn(zone), "contacts_found"), "the day's contacts_found counts the saved contact").toBeGreaterThanOrEqual(1);
      const view = body(await lk(WA.reviewer).contacts(co.id), 200, ContactList);
      expect(view.contacts.map((c) => [c.name, c.source, c.added_by, c.do_not_contact ?? false])).toEqual([[q.name, "companion_search", null, false]]);
      await settle();
    }, LONG);

    it("A5. a queued search older than 48 hours is cancelled (QUEUE_EXPIRED) by the claim's housekeeping, one of 47 hours is not; the company can be searched again", async () => {
      const old = await waiting(WA, "a5old");
      const fresh = await waiting(WA, "a5new");
      const oldTask = await seedFindTask(WA, old.id, { queuedAgoMs: 49 * HOUR });
      const freshTask = await seedFindTask(WA, fresh.id, { queuedAgoMs: 47 * HOUR });
      await tick();
      expect((await findsOf(WA, old.id)).map((t) => t.id), "while it lives, a queued search holds its company back, however old").toEqual([oldTask]);
      const claim = body(await cA.claimRaw(true), 200, ClaimResponse);
      if (claim.task) expect((await cA.rehearsed(claim.task.task_id)).status, "a rehearsed task goes back").toBe(200);
      expect(await dbTask(h, org(WA), oldTask)).toMatchObject({ state: "CANCELLED", result_code: "QUEUE_EXPIRED" });
      expect((await dbTask(h, org(WA), freshTask)).state, "47 hours is not old enough").toBe("QUEUED");
      expect((await tickUntilFinds(WA, [old.id], 1)).reached, "the expired company is searched again").toBe(true);
      expect((await findsOf(WA, old.id)).filter((t) => t.state === "QUEUED").map((t) => t.id)).not.toContain(oldTask);
    }, LONG);

    it("A6. switching find contacts OFF takes back the system's queued searches (not a person's) and queues no more; switching it on queues again", async () => {
      const sysCo = await waiting(WA, "a6s");
      expect((await tickUntilFinds(WA, [sysCo.id], 1)).reached, "the system queued a search").toBe(true);
      const sysTask = (await findsOf(WA, sysCo.id))[0]!;
      const personCo = await waiting(WA, "a6p");
      await seedFindTask(WA, personCo.id, { queuedBy: WA.reviewer.user.id });
      const personTask = (await findsOf(WA, personCo.id))[0]!;
      const later = await waiting(WA, "a6l");
      try {
        await retune(WA.admin, { find_contacts: false });
        expect(await dbTask(h, org(WA), sysTask.id), "the system's search is taken back").toMatchObject({ state: "CANCELLED" });
        expect((await dbTask(h, org(WA), sysTask.id)).result_code, "with a code").not.toBeNull();
        expect((await dbTask(h, org(WA), personTask.id)).state, "a person's search stays (ASSUMPTION: only what the system queued is taken back)").toBe("QUEUED");
        const saved = (await auditRows(h, org(WA), ["AUTOPILOT_SETTINGS_SAVED"])).slice(-1)[0]!;
        expect(detailsOf(saved).tasks_cancelled, "the audit row counts what was taken back").toBeGreaterThanOrEqual(1);
        expect(detailsOf(saved).changed, "and names the switch").toContain("find_contacts");
        await tick();
        await tick();
        expect(await findsOf(WA, later.id), "nothing is queued while the switch is off").toEqual([]);
      } finally {
        await retune(WA.admin, { find_contacts: true });
      }
      expect((await tickUntilFinds(WA, [later.id], 1)).reached, "switched on again: the waiting company is searched").toBe(true);
    }, LONG);

    it("A7. LinkedIn paused: no search is queued; resumed: it is", async () => {
      const co = await waiting(WA, "a7");
      expect((await lk(WA.admin).control("PAUSE")).status).toBe(200);
      try {
        await tick();
        await tick();
        expect(await findsOf(WA, co.id), "nothing while the companion is paused").toEqual([]);
      } finally {
        expect((await lk(WA.admin).control("RESUME")).status).toBe(200);
      }
      expect((await tickUntilFinds(WA, [co.id], 1)).reached, "after the resume the company is searched").toBe(true);
    }, LONG);

    it("A8. the claim cancels a system search whose company became Germany, blank or suppressed (COMPANY_BLOCKED)", async () => {
      const scenes: [string, (id: string) => Promise<unknown>][] = [
        ["Germany", async (id) => mustPatch(await patchCompany(WA, id, { country: "DE" }), "country DE")],
        ["blank country (ASSUMPTION: a two-space country is accepted)", async (id) => mustPatch(await patchCompany(WA, id, { country: "  " }), "a blank country (two spaces)")],
        ["suppressed", (id) => setCompanyStatus(WA, id, "SUPPRESSED")],
      ];
      for (const [i, [why, change]] of scenes.entries()) {
        const co = await waiting(WA, `a8${i}`);
        const task = await seedFindTask(WA, co.id);
        await change(co.id);
        const claim = body(await cA.claimRaw(true), 200, ClaimResponse);
        expect(claim.task, `${why}: nothing is handed out`).toBeNull();
        expect(await dbTask(h, org(WA), task), `${why}: the search is cancelled`).toMatchObject({ state: "CANCELLED", result_code: "COMPANY_BLOCKED" });
      }
    }, LONG);
  });

  // =================================================================================================================
  // WL: an ICP without decision roles
  // =================================================================================================================
  describe("WL: no decision roles", () => {
    it("L1. the tick queues nothing and spends no search of the day", async () => {
      const co = await waiting(WL, "l1");
      await tick();
      await tick();
      expect(await findsOf(WL, co.id), "no role to search for: no task").toEqual([]);
      expect(await dbCount(h, org(WL), dayIn(zone), "searches_queued"), "and no place of the day is used").toBe(0);
      expect((await getStatus(WL.admin)).waiting_for_contact, "the company still waits for a contact").toBeGreaterThanOrEqual(1);
    }, LONG);

    it("L2. a search a person queued is cancelled at the claim (NO_TITLE_KEYWORDS)", async () => {
      const co = await waiting(WL, "l2");
      const queued = body(await lk(WL.reviewer).queue({ kind: "FIND_CONTACTS", company_id: co.id }), 201, TaskView);
      const claim = body(await cL.claimRaw(true), 200, ClaimResponse);
      expect(claim.task, "nothing is handed out").toBeNull();
      expect(await dbTask(h, org(WL), queued.id)).toMatchObject({ state: "CANCELLED", result_code: "NO_TITLE_KEYWORDS" });
    }, LONG);
  });

  // =================================================================================================================
  // WP: what the server does with the result (a person queues, a device reports)
  // =================================================================================================================
  describe("WP: results and a person's rules", () => {
    beforeEach(async () => {
      await cancelQueued(WP, ["FIND_CONTACTS"]);
    }, LONG);

    /** Runs a search for a fresh company and returns what a case needs. */
    async function search(tag: string, cards: (co: { id: string; name: string }) => readonly unknown[]) {
      const co = await waiting(WP, tag);
      const { taskId, res } = await runFind(WP, cP, co.id, (id) => sendCards(cP, id, cards(co)));
      return { co, taskId, res };
    }
    const outcomeOf = async (taskId: string) =>
      (await auditRows(h, org(WP), ["LINKEDIN_PEOPLE_SEARCHED"])).filter((r2) => r2.target_id === taskId).map((r2) => {
        expect(FIND_OUTCOMES, "the outcome is one of the contract's words").toContain(detailsOf(r2).outcome);
        return [detailsOf(r2).outcome, detailsOf(r2).cards];
      });

    it("P1. five cards, one qualifies: SAVED; the task is COMPLETED with the companion's code; the audit rows hold ids, a count and the outcome word; the other four cards are stored in no table", async () => {
      const q = (co: { name: string }) => cardOf(h, "p1q", stray(`Managing Director at ${co.name}`));
      const noise = [cardOf(h, "p1a", stray("Managing Director at Elsewhere Plc")), cardOf(h, "p1b", stray("Marketing Manager")), cardOf(h, "p1c", stray("Head of Marketing")), cardOf(h, "p1d", stray("Founder at Harborline"))];
      const { co, taskId, res } = await search("p1", (c) => [noise[0], q(c), noise[1], noise[2], noise[3]]);
      expect(res.status, res.text.slice(0, 300)).toBe(200);
      expect(await dbTask(h, org(WP), taskId)).toMatchObject({ state: "COMPLETED", result_code: "FOUND", queued_by: WP.reviewer.user.id });
      const contacts = await contactsFull(h, org(WP), `&company_id=eq.${co.id}`);
      expect(contacts.map((c) => [c.name, c.profile_url, c.source, c.added_by, c.connection_state])).toEqual([[q(co).name, q(co).profile_url, "companion_search", null, "NOT_CONNECTED"]]);
      expect(await outcomeOf(taskId)).toEqual([["SAVED", 5]]);
      const found = (await auditRows(h, org(WP), ["LINKEDIN_CONTACT_FOUND"])).filter((r2) => r2.target_id === contacts[0]!.id);
      expect(found, "one contact-found row").toHaveLength(1);
      const every = (await auditRows(h, org(WP), ["LINKEDIN_PEOPLE_SEARCHED", "LINKEDIN_CONTACT_FOUND", "LINKEDIN_TASK_QUEUED"])).filter((r2) => r2.target_id === taskId || r2.target_id === contacts[0]!.id);
      expect(leaksIn(every, [q(co).name, q(co).profile_url, q(co).headline, ...noise.flatMap((c) => [c.name, c.headline, c.profile_url])]), "no name, headline or link in an audit row").toEqual([]);
      expect(await scanTables(h, org(WP), [q(co).headline, ...noise.flatMap((c) => [c.name, c.headline, c.profile_url])]), "no headline anywhere, and the other cards nowhere").toEqual([]);
    }, LONG);

    it("P2. the choice: more matching titles win, then the title earlier in the ICP, then the earlier card", async () => {
      const tab: { tag: string; heads: (n: string) => string[]; want: number }[] = [
        { tag: "p2a", heads: (n) => [`Operations Manager at ${n}`, `Managing Director at ${n}`, `Head of Marketing and Managing Director at ${n}`], want: 2 },
        { tag: "p2b", heads: (n) => [`Operations Manager at ${n}`, `Managing Director at ${n}`], want: 1 },
        { tag: "p2c", heads: (n) => [`Managing Director at ${n}`, `Managing Director at ${n}`], want: 0 },
      ];
      for (const t of tab) {
        const made: Card[] = [];
        const { co } = await search(t.tag, (c) => t.heads(c.name).map((hd, i) => (made[i] = cardOf(h, `${t.tag}${i}`, hd))));
        expect((await contactsFull(h, org(WP), `&company_id=eq.${co.id}`)).map((c) => c.profile_url), `${t.tag}: the chosen card`).toEqual([made[t.want]!.profile_url]);
      }
    }, LONG);

    it("P3. NONE_FOUND: outcome NO_CARDS, nothing saved, no contact-found row", async () => {
      const co = await waiting(WP, "p3");
      const { taskId, res } = await runFind(WP, cP, co.id, (id) => sendNoCards(cP, id));
      expect(res.status, res.text.slice(0, 200)).toBe(200);
      expect(await dbTask(h, org(WP), taskId)).toMatchObject({ state: "COMPLETED", result_code: "NONE_FOUND" });
      expect(await contactsFull(h, org(WP), `&company_id=eq.${co.id}`)).toEqual([]);
      expect(await outcomeOf(taskId)).toEqual([["NO_CARDS", 0]]);
    }, LONG);

    it("P4. NO_MATCH: no card names the company (a part of the name is not enough) or none has a title; a company suppressed at result time saves nothing", async () => {
      const a = await search("p4a", (c) => [cardOf(h, "p4a1", "Head of Marketing at Elsewhere Ltd"), cardOf(h, "p4a2", `Head of Marketing at Harborline ${h.runId}`), cardOf(h, "p4a3", `Intern at ${c.name}`)]);
      expect(a.res.status).toBe(200);
      expect(await outcomeOf(a.taskId), "three cards, none qualifies").toEqual([["NO_MATCH", 3]]);
      expect(await contactsFull(h, org(WP), `&company_id=eq.${a.co.id}`)).toEqual([]);
      const b = await search("p4b", (c) => [cardOf(h, "p4b1", `Head of Marketing at ${c.name}`)]);
      expect(b.res.status).toBe(200);
      expect((await contactsFull(h, org(WP), `&company_id=eq.${b.co.id}`)).length, "control: a qualifying card is saved").toBe(1);
      const co = await waiting(WP, "p4c");
      const { taskId, res } = await runFind(WP, cP, co.id, async (id) => {
        await setCompanyStatus(WP, co.id, "SUPPRESSED");
        return sendCards(cP, id, [cardOf(h, "p4c1", `Head of Marketing at ${co.name}`)]);
      });
      expect(res.status).toBe(200);
      expect(await outcomeOf(taskId), "a blocked company: NO_MATCH").toEqual([["NO_MATCH", 1]]);
      expect(await contactsFull(h, org(WP), `&company_id=eq.${co.id}`)).toEqual([]);
    }, LONG);

    it("P5. ALL_DUPLICATES: every card is a saved contact; a duplicate next to a qualifying new card saves only the new one", async () => {
      const co = await waiting(WP, "p5a");
      const known = await seedContact(WP, co.id, "p5a");
      const dup = cardOf(h, "p5dup", `Head of Marketing at ${co.name}`, { slug: known.slug });
      const r1 = await runFind(WP, cP, co.id, (id) => sendCards(cP, id, [dup]));
      expect(r1.res.status).toBe(200);
      expect(await outcomeOf(r1.taskId)).toEqual([["ALL_DUPLICATES", 1]]);
      expect((await contactsFull(h, org(WP), `&company_id=eq.${co.id}`)).map((c) => c.id), "nothing new").toEqual([known.id]);
      const co2 = await waiting(WP, "p5b");
      const known2 = await seedContact(WP, co2.id, "p5b");
      const fresh = cardOf(h, "p5new", `Managing Director at ${co2.name}`);
      const r2 = await runFind(WP, cP, co2.id, (id) => sendCards(cP, id, [cardOf(h, "p5d2", `Head of Marketing at ${co2.name}`, { slug: known2.slug }), fresh]));
      expect(r2.res.status).toBe(200);
      expect(await outcomeOf(r2.taskId)).toEqual([["SAVED", 2]]);
      expect((await contactsFull(h, org(WP), `&company_id=eq.${co2.id}`)).map((c) => c.profile_url).sort(), "the known one and the new one").toEqual([known2.url, fresh.profile_url].sort());
    }, LONG);

    it("P6. CONTACT_LIMIT: the tenth contact arrives while the search runs, nothing is saved; at ten a person cannot queue a search (409)", async () => {
      const co = await waiting(WP, "p6");
      for (let i = 0; i < LINKEDIN_CONTACTS_PER_COMPANY_MAX - 1; i += 1) await seedContact(WP, co.id, `p6c${i}`);
      const { taskId, res } = await runFind(WP, cP, co.id, async (id) => {
        await seedContact(WP, co.id, "p6last");
        return sendCards(cP, id, [cardOf(h, "p6q", `Head of Marketing at ${co.name}`)]);
      });
      expect(res.status).toBe(200);
      expect(await outcomeOf(taskId)).toEqual([["CONTACT_LIMIT", 1]]);
      expect((await contactsFull(h, org(WP), `&company_id=eq.${co.id}`)).length, "still ten").toBe(LINKEDIN_CONTACTS_PER_COMPANY_MAX);
      conflict(await lk(WP.reviewer).queue({ kind: "FIND_CONTACTS", company_id: co.id }), LINKEDIN_CONTACT_LIMIT_MESSAGE);
    }, LONG);

    it("P7. a result that does not fit its task or the contract is refused (400) and the task stays CLAIMED; a correct result is then still accepted", async () => {
      const co = await waiting(WP, "p7");
      const good = cardOf(h, "p7g", `Head of Marketing at ${co.name}`);
      const queued = body(await lk(WP.reviewer).queue({ kind: "FIND_CONTACTS", company_id: co.id }), 201, TaskView);
      await forceClaim(h, org(WP), queued.id, cP.deviceId!, { claimedAgoMs: 2 * DAY, leaseInMs: HOUR });
      const bad: [string, unknown][] = [
        ["FOUND with no card", { outcome: "DONE", code: "FOUND" }],
        ["FOUND with an empty list", { outcome: "DONE", code: "FOUND", candidates: [] }],
        ["NONE_FOUND with a card", { outcome: "DONE", code: "NONE_FOUND", candidates: [good] }],
        ["a reply code on a search", { outcome: "DONE", code: "NEW_MESSAGES", messages: [{ text: "hello" }] }],
        ["FOUND with texts", { outcome: "DONE", code: "FOUND", candidates: [good], messages: [{ text: "hello" }] }],
        ["six cards", { outcome: "DONE", code: "FOUND", candidates: Array.from({ length: 6 }, (_, i) => cardOf(h, `p7s${i}`, `Head of Marketing at ${co.name}`)) }],
        ["a company page link", { outcome: "DONE", code: "FOUND", candidates: [{ ...good, profile_url: "https://www.linkedin.com/company/acme-ltd" }] }],
        ["an upper-case link", { outcome: "DONE", code: "FOUND", candidates: [{ ...good, profile_url: "https://www.linkedin.com/in/Zc-UPPER" }] }],
        ["an extra field on a card", { outcome: "DONE", code: "FOUND", candidates: [{ ...good, title: "Head of Marketing" }] }],
        ["a card with no name", { outcome: "DONE", code: "FOUND", candidates: [{ ...good, name: "" }] }],
      ];
      for (const [why, payload] of bad) {
        const res = await cP.result(queued.id, payload);
        expectError(res, 400, "VALIDATION_FAILED");
        expect((await dbTask(h, org(WP), queued.id)).state, `${why}: the task stays CLAIMED`).toBe("CLAIMED");
      }
      expect(await contactsFull(h, org(WP), `&company_id=eq.${co.id}`), "nothing was saved by a refused result").toEqual([]);
      const refused = (await auditRows(h, org(WP), ["LINKEDIN_RESULT_REFUSED"])).filter((r2) => detailsOf(r2).task_id === queued.id);
      expect(refused.length, "a result that does not fit its task is audited").toBeGreaterThanOrEqual(1);
      for (const r2 of refused) expect(Object.keys(detailsOf(r2)).sort(), "the task, the device and a fixed reason: no card, no text").toEqual(["device_id", "reason", "task_id"]);
      const ok = await sendCards(cP, queued.id, [good]);
      expect(ok.status, ok.text.slice(0, 200)).toBe(200);
      expect((await contactsFull(h, org(WP), `&company_id=eq.${co.id}`)).length, "the correct result is accepted").toBe(1);
    }, LONG);

    it("P8. a person's rules: one live search per company (409), a repeat after a finished one is allowed, a suppressed company is refused (409), a Researcher is refused (403), another organization's company is 404; the task view has no contact", async () => {
      const co = await waiting(WP, "p8");
      const first = body(await lk(WP.reviewer).queue({ kind: "FIND_CONTACTS", company_id: co.id }), 201, TaskView);
      expect([first.kind, first.state, first.contact_id, first.contact_name, first.company_name, first.queued_by], "a search names a company and no person").toEqual(["FIND_CONTACTS", "QUEUED", null, null, co.name, WP.reviewer.user.id]);
      conflict(await lk(WP.reviewer).queue({ kind: "FIND_CONTACTS", company_id: co.id }), LINKEDIN_ALREADY_QUEUED_MESSAGE);
      conflict(await lk(WP.admin).queue({ kind: "FIND_CONTACTS", company_id: co.id }), LINKEDIN_ALREADY_QUEUED_MESSAGE);
      expect((await lk(WP.reviewer).cancel(first.id)).status, "a person may cancel a queued search").toBe(200);
      const second = body(await lk(WP.admin).queue({ kind: "FIND_CONTACTS", company_id: co.id }), 201, TaskView);
      expect((await lk(WP.reviewer).cancel(second.id)).status).toBe(200);
      const done = await waiting(WP, "p8d");
      await runFind(WP, cP, done.id, (id) => sendNoCards(cP, id));
      const again = body(await lk(WP.reviewer).queue({ kind: "FIND_CONTACTS", company_id: done.id }), 201, TaskView);
      expect(again.state, "a person may search again after a finished search (only the system waits 30 days)").toBe("QUEUED");
      const sup = await waiting(WP, "p8s");
      await setCompanyStatus(WP, sup.id, "SUPPRESSED");
      conflict(await lk(WP.reviewer).queue({ kind: "FIND_CONTACTS", company_id: sup.id }), LINKEDIN_COMPANY_BLOCKED_MESSAGE);
      expectError(await lk(WP.researcher).queue({ kind: "FIND_CONTACTS", company_id: co.id }), 403, "FORBIDDEN");
      expectError(await lk(WP.reviewer).queue({ kind: "FIND_CONTACTS", company_id: NO_SUCH_UUID }), 404, "NOT_FOUND");
      const other = await waiting(WQ, "p8x");
      expectError(await lk(WP.reviewer).queue({ kind: "FIND_CONTACTS", company_id: other.id }), 404, "NOT_FOUND");
      expect((await auditRows(h, org(WP), ["CROSS_ORG_ACCESS_DENIED"])).length, "the attempt on another organization's company is audited").toBeGreaterThanOrEqual(1);
      const tasks = body(await lk(WP.reviewer).tasks("all"), 200, TaskList);
      expect(tasks.items.filter((t) => t.kind === "FIND_CONTACTS").every((t) => t.contact_id === null && t.contact_name === null), "no search shows a contact").toBe(true);
    }, LONG);

    it("P9. a person may search a company in Germany (the claim hands it out); the claim cancels a person's search when the company became suppressed", async () => {
      const de = await waiting(WP, "p9de", { country: "DE" });
      const queued = body(await lk(WP.reviewer).queue({ kind: "FIND_CONTACTS", company_id: de.id }), 201, TaskView);
      const claim = body(await cP.claimRaw(true), 200, ClaimResponse);
      expect([claim.task?.kind, claim.task?.task_id], "the search of a person is handed out for Germany too").toEqual(["FIND_CONTACTS", queued.id]);
      expect((await cP.rehearsed(queued.id)).status).toBe(200);
      expect((await dbTask(h, org(WP), queued.id)).state, "back in the queue").toBe("QUEUED");
      await lk(WP.reviewer).cancel(queued.id);
      const co = await waiting(WP, "p9s");
      const q2 = body(await lk(WP.reviewer).queue({ kind: "FIND_CONTACTS", company_id: co.id }), 201, TaskView);
      await setCompanyStatus(WP, co.id, "SUPPRESSED");
      const claim2 = body(await cP.claimRaw(true), 200, ClaimResponse);
      expect(claim2.task, "nothing is handed out").toBeNull();
      expect(await dbTask(h, org(WP), q2.id)).toMatchObject({ state: "CANCELLED", result_code: "COMPANY_BLOCKED" });
    }, LONG);
  });

  // =================================================================================================================
  // WQ: the claim limits
  // =================================================================================================================
  describe("WQ: the claim limits", () => {
    it("Q1. the hourly search limit refuses a claim (HOURLY_LIMIT) and leaves the task queued", async () => {
      await cancelQueued(WQ, ["FIND_CONTACTS"]);
      const earlier = await waiting(WQ, "q1e");
      const co = await waiting(WQ, "q1");
      try {
        await enable(WQ.admin, zone, { limits: { search_daily: 30, search_hourly: 1 }, message_wait_days_after_accept: 0 });
        await pastFind(WQ, cQ.deviceId!, earlier.id, { agoMs: 30 * MINUTE });
        const queued = body(await lk(WQ.reviewer).queue({ kind: "FIND_CONTACTS", company_id: co.id }), 201, TaskView);
        const claim = body(await cQ.claimRaw(), 200, ClaimResponse);
        expect([claim.task, claim.reason]).toEqual([null, "HOURLY_LIMIT"]);
        expect((await dbTask(h, org(WQ), queued.id)).state, "the search is still queued").toBe("QUEUED");
        await lk(WQ.reviewer).cancel(queued.id);
      } finally {
        await enable(WQ.admin, zone, { limits: { search_daily: 30, search_hourly: 6 }, message_wait_days_after_accept: 0 });
      }
    }, LONG);

    it("Q2. the daily search limit refuses a claim (DAILY_LIMIT) and leaves the task queued", async () => {
      await cancelQueued(WQ, ["FIND_CONTACTS"]);
      const earlier = await waiting(WQ, "q2e");
      const co = await waiting(WQ, "q2");
      try {
        await enable(WQ.admin, zone, { limits: { search_daily: 1, search_hourly: 1 }, message_wait_days_after_accept: 0 });
        await pastFind(WQ, cQ.deviceId!, earlier.id, { agoMs: 70 * MINUTE });
        const queued = body(await lk(WQ.reviewer).queue({ kind: "FIND_CONTACTS", company_id: co.id }), 201, TaskView);
        const claim = body(await cQ.claimRaw(), 200, ClaimResponse);
        expect([claim.task, claim.reason]).toEqual([null, "DAILY_LIMIT"]);
        expect((await dbTask(h, org(WQ), queued.id)).state, "the search is still queued").toBe("QUEUED");
        await lk(WQ.reviewer).cancel(queued.id);
      } finally {
        await enable(WQ.admin, zone, { limits: { search_daily: 30, search_hourly: 6 }, message_wait_days_after_accept: 0 });
      }
    }, LONG);
  });

});
