/**
 * CR016-E02 (LIVE, route level): limits and safety of the LinkedIn companion, phase E1 (project-docs/cr016-kickoff.md E1.4 to E1.6; lib/contracts/linkedin.ts; NFR-SEC-1/2/4, NFR-PRIV-1).
 * WS-QA. WRITTEN, NOT RUN: the CR-016 migrations are not applied yet; the coordinator runs this after the owner's yes (evidence stub: project-docs/milestone-05b-outreach/evidence/phase-e1-live-2026-12-15.md).
 *
 * A fake companion speaks to the REAL companion routes over HTTP with a device token and nothing else. Nothing talks to LinkedIn or any other host; every name is a marker string.
 *
 * What is proved:
 *   1. the reasons nothing is handed out, in their order (DISABLED, KILL_SWITCH, PAUSED, OUTSIDE_WINDOW, DEVICE_BUSY, DAILY_LIMIT, HOURLY_LIMIT, MIN_GAP, NOTHING_QUEUED), and that the heartbeat says the same;
 *   2. the kill switch: queued and waiting tasks are cancelled, a task a device already holds finishes;
 *   3. the window (before it opens, after it closes, weekdays only at a weekend); the daily, hourly, weekly and minimum-gap limits (counted from claims that were fabricated at known times; a message limit
 *      never holds back a connection request); two devices share the minimum gap; a rehearsal counts nothing;
 *   4. a result that says a person must act (every code) pauses the organization with the reason NEEDS_PERSON and only an Admin resumes; three failures in a row pause it with REPEATED_FAILURES;
 *   5. a lease that ran out: a connection request or a check goes back to the queue and ends FAILED after two claims; a message that was claimed for real ends NEEDS_PERSON / DELIVERY_UNKNOWN, pauses,
 *      is never handed out again and its draft can never be queued again; a rehearsal that ran out simply goes back;
 *   6. a wrong text hash ends an unknown delivery and records nothing as sent; a missing or malformed hash, a code that does not fit the kind, a result for a task the device does not hold: all refused,
 *      audited as LINKEDIN_RESULT_REFUSED with ids and a reason code only; a repeated result is accepted again and does nothing twice;
 *   7. the rules that came after the first brief: a task handed out as a rehearsal accepts only REHEARSED (a rehearsed MESSAGE that gets anything else ends an unknown delivery), a rehearsal result for a
 *      real claim is refused, a message that fails with TIMEOUT or UNEXPECTED_ERROR is an unknown delivery as well, a contact left in REQUEST_QUEUED with no task is released by the next claim;
 *   8. tokens: unknown, malformed, revoked, a session token, no header: 401 with the same body and not one audit row; a device token on a dashboard route is 401; a revoked device cannot claim;
 *   9. pairing: a wrong, used or expired code gets one and the same answer; a malformed one is a field error; the code is single use; nothing secret reaches an audit row;
 *  10. nothing personal (a name, a link, a text, a hash) in any audit row of this file.
 *
 * TIME: the server reads the real clock, so time travel is done ONLY by editing this file's own rows through the service role: claims are fabricated in ONE move from QUEUED to CLAIMED with an old
 * `claimed_at` (the database refuses a claim time that goes back) and leases are moved with `lease_expires_at`. The minimum gap after a REAL claim is never waited for here (E01 waits for it twice, about four minutes in all).
 * The weekend case needs a time zone where it is Saturday or Sunday right now: it prints why when there is none and is skipped (run the file between Friday and Monday).
 *
 * Skips cleanly (printed reason) without the Supabase variables, APP_BASE_URL (a build with the mock AI) or M5_READY=1. Every organization is a `test_` organization; the harness removes all of it, the
 * rows of the six CR-016 tables are counted before and after, and the lock-out table (no organization) is emptied after the pairing cases.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  ClaimResponse, HeartbeatResponse, LINKEDIN_KILLED_MESSAGE, LINKEDIN_PAIRING_INVALID_MESSAGE, LinkedinSettingsView, LinkedinUsage, NEEDS_PERSON_CODES, PairingCreated, TaskView, type LinkedinLimits,
} from "../../lib/contracts/linkedin";
import {
  LINKEDIN_DELIVERY_UNKNOWN_MESSAGE, LINKEDIN_DEVICE_UNKNOWN_MESSAGE, LINKEDIN_RESULT_HASH_MESSAGE, LINKEDIN_RESULT_KIND_MESSAGE, LINKEDIN_RESULT_NOT_HELD_MESSAGE, LINKEDIN_RESULT_NOT_REHEARSAL_MESSAGE,
  LINKEDIN_RESULT_REHEARSAL_ONLY_MESSAGE, RESULT_REFUSAL_REASONS,
} from "../../lib/domain/linkedin-codes";
import { expectCrossOrgDenied } from "../support/assertions";
import { announceSkip, appBase, live } from "../support/env";
import { createHarness, type Harness, type HttpResult } from "../support/supabase";
import {
  DAY, FakeCompanion, HOUR, MINUTE, NO_SUCH_UUID, RANDOM_TOKEN, WRONG_HASH, allAuditRows, body, countRows, cr016SkipReason, dbContact, dbDevices, dbDraft, dbOutreach, dbTask, dbTasks, deletePairingFailures,
  enable, expectError, forceClaim, isoAgo, leakCounts, leaksIn, localParts, lk, makeLight, messageKit, newCompany, pairDevice, pastClaim, patchTask, pickZone, runZone, seedContact, seedTask, sha256,
  type Kit, type Leaks, type M5World, type SettingsOver,
} from "../support/cr016-live";

const skip = cr016SkipReason(true);
announceSkip("CR016-E02 (LinkedIn companion, limits and safety)", skip);

const T = 600_000;
const BASE = appBase ?? "";
const LONG_AGO = 2 * HOUR;
/** Generous limits: a case that is not about a limit must never meet one. */
const LOOSE: LinkedinLimits = { message_daily: 40, message_hourly: 10, min_gap_minutes: 2, connect_daily: 25, connect_hourly: 5, connect_weekly: 100, check_daily: 100 };
const weekendZone = skip ? null : pickZone({ weekend: true });
const weekdayZone = skip ? null : pickZone({ weekend: false });
if (!skip && weekendZone === null) console.info("[CR016-E02] the weekdays-only weekend case is skipped: no time zone is on a Saturday or Sunday right now (run this file between Friday and Monday)");

describe.skipIf(!!skip)("CR016-E02: limits and safety of the LinkedIn companion (live, route level)", () => {
  let h: Harness;
  let zone = "";
  let before: Leaks;
  const worlds: M5World[] = [];
  /** Every text and hash of a message that was handed to a device here: none of them may reach an audit row. */
  const secrets: string[] = [];
  let seq = 0;
  const tag = (p: string): string => `${p}${(seq += 1)}`;

  const org = (w: M5World): string => w.org.id;
  const audit = (w: M5World, action: string) => h.auditEvents(org(w), action);
  const idOf = (d: FakeCompanion): string => d.deviceId as string;
  const apply = (w: M5World, over: SettingsOver = {}) => enable(w.admin, zone, { ...over, limits: { ...LOOSE, ...(over.limits ?? {}) } });
  const resume = (w: M5World) => lk(w.admin).control("RESUME");
  const settingsOf = async (w: M5World) => body(await lk(w.admin).settings(), 200, LinkedinSettingsView);
  const task = (w: M5World, id: string) => dbTask(h, org(w), id);

  /** An enabled organization with a Reviewer and a paired device. */
  async function mk(prefix: string, over: SettingsOver = {}): Promise<{ w: M5World; dev: FakeCompanion }> {
    const w = await makeLight(h, prefix);
    worlds.push(w);
    await apply(w, over);
    return { w, dev: await pairDevice(w.admin, BASE, "QA device") };
  }

  /** The answer is "no task" with this reason and a sensible retry time. */
  async function expectNoTask(d: FakeCompanion, reason: string, rehearse?: boolean): Promise<ClaimResponse> {
    const r = body(await d.claimRaw(rehearse), 200, ClaimResponse);
    expect(r.task, `no task was expected (${reason}), the answer was ${JSON.stringify(r)}`).toBeNull();
    expect(r.reason).toBe(reason);
    expect(r.retry_after_seconds, "the companion is told when to ask again (30 s to 15 min)").toBeGreaterThanOrEqual(30);
    expect(r.retry_after_seconds).toBeLessThanOrEqual(900);
    return r;
  }
  const heartbeatState = async (d: FakeCompanion): Promise<string> => {
    const r = body(await d.heartbeat(), 200, HeartbeatResponse);
    expect(r.api_version).toBe(1);
    expect(r.min_poll_seconds).toBeGreaterThanOrEqual(30);
    return r.state;
  };

  /** A queued CONNECT made through the real route (a company, a contact that can be asked, the request). */
  async function connectTask(w: M5World, t = tag("cn")) {
    const company = await newCompany(w);
    const contact = await seedContact(w, company.id, t, {});
    const v = body(await lk(w.reviewer).queue({ kind: "CONNECT", contact_id: contact.id }), 201, TaskView);
    return { id: v.id, contact, companyId: company.id };
  }
  /** A queued MESSAGE made through the real route (an approved draft; the contact is CONNECTED, or pending: then the task waits). */
  async function messageTask(w: M5World, t = tag("mt"), state: "CONNECTED" | "REQUEST_PENDING" = "CONNECTED") {
    const kit = await messageKit(w, t, { contact: { state } });
    secrets.push(kit.text, kit.hash);
    const v = body(await lk(w.reviewer).queue({ kind: "MESSAGE", contact_id: kit.contact.id, draft_id: kit.draftId }), 201, TaskView);
    return { id: v.id, kit, state: v.state };
  }
  /** A CONNECT task written straight to the table (the contact waits for it): for a case that must not depend on the switches or the queue route. */
  async function seedConnect(w: M5World, t = tag("sc")) {
    const company = await newCompany(w);
    const contact = await seedContact(w, company.id, t, { state: "REQUEST_QUEUED" });
    const id = await seedTask(w, { kind: "CONNECT", companyId: company.id, contactId: contact.id });
    return { id, contact, companyId: company.id };
  }
  async function seedMsg(w: M5World, t = tag("sm")) {
    const kit = await messageKit(w, t);
    secrets.push(kit.text, kit.hash);
    const id = await seedTask(w, { kind: "MESSAGE", companyId: kit.companyId, contactId: kit.contact.id, draftId: kit.draftId, textHash: kit.hash, queuedBy: w.reviewer.user.id });
    return { id, kit };
  }
  /** The device holds this QUEUED task as if it had claimed it two hours ago (see the header: no wait for the minimum gap). */
  const hold = (w: M5World, d: FakeCompanion, taskId: string, o: { attempts?: number; leaseInMs?: number } = {}) => forceClaim(h, org(w), taskId, idOf(d), { claimedAgoMs: LONG_AGO, ...o });

  const refusedRows = async (w: M5World, taskId: string, deviceId: string) => (await audit(w, "LINKEDIN_RESULT_REFUSED")).filter((r) => r.target_id === taskId && (r.details as { device_id?: string }).device_id === deviceId);
  /** The refused-result audit rows of a task: ids and a reason code only, nobody as the actor. */
  async function expectRefused(w: M5World, taskId: string, deviceId: string, reasons: string[]): Promise<void> {
    const rows = await refusedRows(w, taskId, deviceId);
    expect(rows.map((r) => (r.details as { reason: string }).reason).sort(), "the reasons of the refused results").toEqual([...reasons].sort());
    for (const r of rows) {
      expect(r.details).toEqual({ task_id: taskId, device_id: deviceId, reason: (r.details as { reason: string }).reason });
      expect(RESULT_REFUSAL_REASONS as readonly string[]).toContain((r.details as { reason: string }).reason);
      expect(r.actor, "a device is not a person").toBeNull();
      expect(r.target_type).toBe("linkedin_task");
    }
  }
  /** A message whose delivery cannot be known: the task, the pause, the draft, the record, and that it can never be queued again. */
  async function expectUnknownDelivery(w: M5World, kit: Kit, taskId: string, deviceId: string, extra: Record<string, unknown> = {}): Promise<void> {
    const t = await task(w, taskId);
    expect(t, "the task ended as an unknown delivery").toMatchObject({ state: "NEEDS_PERSON", needs_person_code: "DELIVERY_UNKNOWN", device_id: deviceId, lease_expires_at: null, rehearsed_at: null });
    expect(t.finished_at).not.toBeNull();
    expect(await settingsOf(w), "the organization is paused for a person").toMatchObject({ paused: true, pause_reason: "NEEDS_PERSON" });
    expect((await dbDraft(h, org(w), kit.draftId)).state, "the draft was not exported").toBe("APPROVED");
    expect(await dbOutreach(h, org(w), `&draft_id=eq.${kit.draftId}`), "nothing was recorded as sent").toEqual([]);
    expect((await audit(w, "LINKEDIN_MESSAGE_DELIVERED")).filter((r) => r.target_id === taskId), "no delivery was audited").toEqual([]);
    expect((await dbContact(h, org(w), kit.contact.id)).connection_state, "the contact is as it was").toBe("CONNECTED");
    const needs = (await audit(w, "LINKEDIN_NEEDS_PERSON")).filter((r) => r.target_id === taskId);
    expect(needs.length, "one notice").toBe(1);
    expect(needs[0].details).toEqual({ kind: "MESSAGE", code: "DELIVERY_UNKNOWN", company_id: kit.companyId, contact_id: kit.contact.id, device_id: deviceId, ...extra });
    expect(needs[0].actor).toBeNull();
    await resume(w);
    expectError(await lk(w.reviewer).queue({ kind: "MESSAGE", contact_id: kit.contact.id, draft_id: kit.draftId }), 409, "CONFLICT", LINKEDIN_DELIVERY_UNKNOWN_MESSAGE);
  }

  beforeAll(async () => {
    h = createHarness(live!, { appBase });
    zone = runZone();
    before = await leakCounts(h);
  }, 600_000);
  afterAll(async () => {
    await deletePairingFailures().catch(() => undefined);
    await h?.cleanup();
    if (h && before) expect(await leakCounts(h), "a run leaves no CR-016 row behind (the lock-out table is emptied)").toEqual({ ...before, failures: 0 });
  }, 300_000);

  // ===================================================================================================================
  // 1 and 2. The switches
  // ===================================================================================================================
  it("1. a claim says why nothing is handed out in the order DISABLED, KILL_SWITCH, PAUSED (the heartbeat says the same), and a task that waits is never touched by it", async () => {
    const { w, dev } = await mk("c16e2a");
    const t = await connectTask(w);
    expect(await heartbeatState(dev), "ready").toBe("ACTIVE");
    await lk(w.admin).control("PAUSE");
    await expectNoTask(dev, "PAUSED");
    expect(await heartbeatState(dev)).toBe("PAUSED");
    await apply(w, { enabled: false });
    await expectNoTask(dev, "DISABLED"); // switched off beats paused
    expect(await heartbeatState(dev)).toBe("DISABLED");
    expect(await task(w, t.id), "nothing was handed out and the task waits").toMatchObject({ state: "QUEUED", device_id: null, claimed_at: null, attempts: 0 });
    await lk(w.admin).control("KILL"); // everything at once: switched off, paused and killed (the kill cancels the task)
    await expectNoTask(dev, "DISABLED");
    await apply(w);
    await expectNoTask(dev, "KILL_SWITCH"); // killed beats paused
    expect(await heartbeatState(dev)).toBe("KILLED");
    await lk(w.admin).control("CLEAR_KILL");
    await expectNoTask(dev, "PAUSED");
    await resume(w);
    await expectNoTask(dev, "NOTHING_QUEUED");
    expect(await heartbeatState(dev)).toBe("ACTIVE");
    expect((await audit(w, "LINKEDIN_TASK_CLAIMED")).length, "nothing was claimed in all of this").toBe(0);
    expect(await dbTasks(h, org(w), "&claimed_at=not.is.null"), "no claim time anywhere").toEqual([]);
  }, T);

  it("2. the kill switch cancels every queued and waiting task and lets the task a device already holds finish", async () => {
    const { w, dev } = await mk("c16e2b");
    const queued = await connectTask(w);
    const waiting = await messageTask(w, tag("kw"), "REQUEST_PENDING");
    expect(waiting.state).toBe("WAITING_FOR_CONNECTION");
    const held = await seedConnect(w);
    await hold(w, dev, held.id);
    body(await lk(w.admin).control("KILL"), 200, LinkedinSettingsView);
    for (const id of [queued.id, waiting.id]) expect(await task(w, id), `task ${id}`).toMatchObject({ state: "CANCELLED", result_code: "KILL_SWITCH" });
    expect((await dbContact(h, org(w), queued.contact.id)).connection_state, "the cancelled request freed its contact").toBe("NOT_CONNECTED");
    expect((await dbContact(h, org(w), waiting.kit.contact.id)).connection_state, "a pending request is not touched").toBe("REQUEST_PENDING");
    expect(await task(w, held.id), "the held task is not cancelled").toMatchObject({ state: "CLAIMED", device_id: idOf(dev) });
    expect((await audit(w, "LINKEDIN_KILL_SWITCH_SET")).map((r) => r.details)).toEqual([{ cancelled: 2 }]);
    const cancelled = (await audit(w, "LINKEDIN_TASK_CANCELLED")).filter((r) => [queued.id, waiting.id].includes(String(r.target_id)));
    expect(cancelled.length).toBe(2);
    for (const r of cancelled) expect(r.actor).toBe(w.admin.user.id);
    await expectNoTask(dev, "KILL_SWITCH"); // KILL_SWITCH comes before DEVICE_BUSY
    expectError(await lk(w.reviewer).queue({ kind: "CONNECT", contact_id: held.contact.id }), 409, "CONFLICT", LINKEDIN_KILLED_MESSAGE);
    // the device finishes what it holds, although everything is stopped
    const res = await dev.done(held.id, "REQUESTED");
    expect(res.status).toBe(200);
    expect(res.json).toEqual({ accepted: true });
    expect(await task(w, held.id)).toMatchObject({ state: "COMPLETED", result_code: "REQUESTED" });
    expect((await dbContact(h, org(w), held.contact.id)).connection_state).toBe("REQUEST_PENDING");
    await lk(w.admin).control("CLEAR_KILL");
    expect((await task(w, queued.id)).state, "clearing the kill switch does not bring a cancelled task back").toBe("CANCELLED");
  }, T);

  // ===================================================================================================================
  // 3. The window
  // ===================================================================================================================
  it("3. OUTSIDE_WINDOW before the window opens and after it closed; the task waits and goes out when the window is open", async () => {
    const { w, dev } = await mk("c16e2c");
    const t = await connectTask(w);
    const now = localParts(zone).minutes;
    const hhmm = (m: number): string => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
    await apply(w, { window_start: hhmm(now + 20), window_end: "23:59" }); // opens in 20 minutes
    await expectNoTask(dev, "OUTSIDE_WINDOW");
    await apply(w, { window_start: "00:00", window_end: hhmm(now - 20) }); // closed 20 minutes ago
    await expectNoTask(dev, "OUTSIDE_WINDOW");
    expect(await task(w, t.id), "the task waits").toMatchObject({ state: "QUEUED", claimed_at: null });
    await apply(w); // the day-long window
    const got = await dev.claimTask("CONNECT");
    expect(got.task_id).toBe(t.id);
  }, T);

  it.skipIf(!weekendZone)("4. weekdays only: nothing goes out on a Saturday or Sunday of the organization's time zone, and it goes out when the setting is off", async () => {
    const { w, dev } = await mk("c16e2d", { timezone: weekendZone as string, weekdays_only: true });
    const t = await connectTask(w);
    await expectNoTask(dev, "OUTSIDE_WINDOW");
    expect((await task(w, t.id)).state).toBe("QUEUED");
    await apply(w, { timezone: weekendZone as string, weekdays_only: false });
    expect((await dev.claimTask("CONNECT")).task_id).toBe(t.id);
  }, T);

  it.skipIf(!weekdayZone)("4b. weekdays only on a weekday of the organization's time zone: the task goes out (the control of the weekend case)", async () => {
    const { w, dev } = await mk("c16e2e", { timezone: weekdayZone as string, weekdays_only: true });
    const t = await connectTask(w);
    expect((await dev.claimTask("CONNECT")).task_id).toBe(t.id);
  }, T);

  // ===================================================================================================================
  // 3 continued. The limits
  // ===================================================================================================================
  it("5. connection requests: the daily limit, the hourly limit, the weekly cap (reported as DAILY_LIMIT), a limit of 0, the minimum gap; an old claim counts for nothing; the queued task waits throughout", async () => {
    const { w, dev } = await mk("c16e2f");
    await pastClaim(w, idOf(dev), "CONNECT", 10 * MINUTE);
    await pastClaim(w, idOf(dev), "CONNECT", 15 * MINUTE);
    const queued = await connectTask(w);
    const waits = async (label: string) => expect(await task(w, queued.id), label).toMatchObject({ state: "QUEUED", device_id: null, claimed_at: null, attempts: 0 });
    const limits = (over: Partial<LinkedinLimits>) => apply(w, { limits: over });

    await limits({ connect_daily: 2 }); // two today already
    await expectNoTask(dev, "DAILY_LIMIT");
    await waits("daily");
    const usage = body(await lk(w.reviewer).usage(), 200, LinkedinUsage);
    expect(usage.day.connect).toBe(2);
    expect(usage.hour.connect).toBe(2);
    expect(usage.week.connect).toBe(2);
    await limits({ connect_daily: 20, connect_hourly: 2 });
    await expectNoTask(dev, "HOURLY_LIMIT");
    await waits("hourly");
    await limits({ connect_daily: 20, connect_hourly: 5, connect_weekly: 2 }); // only the weekly cap can say no here: two of twenty today
    await expectNoTask(dev, "DAILY_LIMIT");
    await waits("weekly");
    await limits({ connect_hourly: 0 });
    await expectNoTask(dev, "HOURLY_LIMIT");
    await limits({ connect_daily: 0 });
    await expectNoTask(dev, "DAILY_LIMIT");
    await limits({ min_gap_minutes: 60 }); // the last claim was 10 minutes ago
    await expectNoTask(dev, "MIN_GAP");
    await waits("gap");
    // a claim of nine days ago is not this week: with a weekly cap of 3 and two this week the task goes out
    await pastClaim(w, idOf(dev), "CONNECT", 9 * DAY);
    await limits({ connect_weekly: 3 });
    const got = await dev.claimTask("CONNECT");
    expect(got.task_id, "handed out once every limit allows it").toBe(queued.id);
    expect(await task(w, queued.id)).toMatchObject({ state: "CLAIMED", attempts: 1, device_id: idOf(dev) });
  }, T);

  it("6. message limits (daily, hourly) never hold back a connection request; the minimum gap and a busy device are reported for every device of the organization", async () => {
    const { w, dev } = await mk("c16e2g");
    const dev2 = await pairDevice(w.admin, BASE, "QA two");
    await pastClaim(w, idOf(dev), "MESSAGE", 10 * MINUTE);
    const m1 = await messageTask(w, tag("ml"));
    const limits = (over: Partial<LinkedinLimits>) => apply(w, { limits: over });
    await limits({ message_daily: 1 });
    await expectNoTask(dev, "DAILY_LIMIT");
    await limits({ message_daily: 20, message_hourly: 1 });
    await expectNoTask(dev, "HOURLY_LIMIT");
    await limits({ message_daily: 0, message_hourly: 5 }); // no message at all today ...
    const c1 = await connectTask(w);
    const firstRaw = await dev.claimRaw(); // ... and the connection request goes
    const first = body(firstRaw, 200, ClaimResponse).task;
    expect(first?.task_id).toBe(c1.id);
    expect(Object.keys((firstRaw.json as { task: object }).task).sort(), "the companion is sent the link and nothing else (no name)").toEqual(["kind", "lease_expires_at", "profile_url", "task_id"]);
    expect((first as { profile_url?: string } | null)?.profile_url).toBe(c1.contact.url);
    const claimed = await task(w, c1.id);
    expect(claimed).toMatchObject({ state: "CLAIMED", attempts: 1, device_id: idOf(dev), rehearsed_at: null });
    expect(Math.abs(Date.parse(claimed.claimed_at as string) - Date.now()), "claimed now").toBeLessThan(2 * MINUTE);
    expect(Math.abs(Date.parse(claimed.lease_expires_at as string) - Date.parse(claimed.claimed_at as string) - 300_000), "a lease of five minutes").toBeLessThan(5_000);
    const claimRows = (await audit(w, "LINKEDIN_TASK_CLAIMED")).filter((r) => r.target_id === c1.id);
    expect(claimRows.map((r) => r.details)).toEqual([{ kind: "CONNECT", device_id: idOf(dev), attempt: 1, company_id: c1.companyId, contact_id: c1.contact.id }]);
    await expectNoTask(dev, "DEVICE_BUSY"); // the device that holds a task is told so before any limit
    await limits({ message_daily: 20, message_hourly: 5 });
    await expectNoTask(dev2, "MIN_GAP"); // the gap counts the claim of ANOTHER device
    const done = await dev.done(c1.id, "REQUESTED");
    expect(done.status).toBe(200);
    await expectNoTask(dev, "MIN_GAP"); // and it runs from the claim, not from the result
    expect((await task(w, m1.id)).state, "the message waited all along").toBe("QUEUED");
    const contact = await dbContact(h, org(w), c1.contact.id);
    expect(contact.connection_state).toBe("REQUEST_PENDING");
    expect(Math.abs(Date.parse(contact.last_request_at as string) - Date.now()), "the request date is the time of the result").toBeLessThan(2 * MINUTE);
  }, T);

  it("7. a rehearsal hands out a task but counts nothing: no claim time, no attempt, no audit row, no limit used, no check task made; its result puts the task back and a real claim follows at once", async () => {
    const { w, dev } = await mk("c16e2h");
    const pendingCompany = await newCompany(w);
    await seedContact(w, pendingCompany.id, tag("rh-p"), { state: "REQUEST_PENDING" }); // never looked at: a REAL claim with nothing queued would make a check for it
    await expectNoTask(dev, "NOTHING_QUEUED", true);
    expect(await dbTasks(h, org(w), "&kind=eq.CHECK_CONNECTION"), "a rehearsal makes no check task").toEqual([]);
    const q = await connectTask(w);
    const rehearsed = await dev.claimTask("CONNECT", true);
    expect(rehearsed.task_id).toBe(q.id);
    expect(await task(w, q.id)).toMatchObject({ state: "CLAIMED", device_id: idOf(dev), claimed_at: null, attempts: 0 });
    expect((await task(w, q.id)).rehearsed_at).not.toBeNull();
    expect((await audit(w, "LINKEDIN_TASK_CLAIMED")).length, "a rehearsal writes no claim row").toBe(0);
    const usage = body(await lk(w.reviewer).usage(), 200, LinkedinUsage);
    expect([usage.day.connect, usage.hour.connect, usage.week.connect], "no limit used").toEqual([0, 0, 0]);
    expect(usage.tasks.claimed).toBe(1);
    await expectNoTask(dev, "DEVICE_BUSY", true);
    const auditBefore = (await allAuditRows(h, org(w))).length;
    const back = await dev.rehearsed(q.id);
    expect(back.status).toBe(200);
    expect(back.json).toEqual({ accepted: true });
    expect(await task(w, q.id), "back in the queue, as it was").toMatchObject({ state: "QUEUED", device_id: null, lease_expires_at: null, rehearsed_at: null, attempts: 0, claimed_at: null });
    expect((await allAuditRows(h, org(w))).length, "a rehearsal result writes nothing").toBe(auditBefore);
    expect((await dbContact(h, org(w), q.contact.id)).connection_state).toBe("REQUEST_QUEUED");
    const real = await dev.claimTask("CONNECT"); // no minimum gap: the rehearsal did not count
    expect(real.task_id).toBe(q.id);
    expect(await task(w, q.id)).toMatchObject({ state: "CLAIMED", attempts: 1, rehearsed_at: null });
    expect((await audit(w, "LINKEDIN_TASK_CLAIMED")).length).toBe(1);
    expect(await dbTasks(h, org(w), "&kind=eq.CHECK_CONNECTION"), "a real claim that hands out a task makes no check either").toEqual([]);
  }, T);

  // ===================================================================================================================
  // 4. A person must act, and failures
  // ===================================================================================================================
  it("8. every NEEDS_PERSON code ends the task, pauses the organization with the reason NEEDS_PERSON and is audited; a Reviewer cannot resume, an Admin does; the first pause reason stays", async () => {
    const { w, dev } = await mk("c16e2i");
    expect(NEEDS_PERSON_CODES.length).toBe(8);
    for (const code of NEEDS_PERSON_CODES) {
      const isMessage = code === "DELIVERY_UNKNOWN";
      const seeded = isMessage ? await seedMsg(w) : await seedConnect(w);
      await hold(w, dev, seeded.id);
      const res = await dev.needsPerson(seeded.id, code);
      expect(res.status, `${code}: ${res.text}`).toBe(200);
      expect(res.json).toEqual({ accepted: true });
      const t = await task(w, seeded.id);
      expect(t, code).toMatchObject({ state: "NEEDS_PERSON", needs_person_code: code, device_id: idOf(dev), lease_expires_at: null });
      expect(t.finished_at).not.toBeNull();
      const contactId = "kit" in seeded ? seeded.kit.contact.id : seeded.contact.id;
      expect((await dbContact(h, org(w), contactId)).connection_state, `${code}: a request that never went out leaves its contact free, a message leaves it connected`).toBe(isMessage ? "CONNECTED" : "NOT_CONNECTED");
      expect(await settingsOf(w), code).toMatchObject({ paused: true, pause_reason: "NEEDS_PERSON" });
      const notice = (await audit(w, "LINKEDIN_NEEDS_PERSON")).filter((r) => r.target_id === seeded.id);
      expect(notice.map((r) => r.details), code).toEqual([{ kind: isMessage ? "MESSAGE" : "CONNECT", code, company_id: "kit" in seeded ? seeded.kit.companyId : seeded.companyId, contact_id: contactId, device_id: idOf(dev) }]);
      await expectNoTask(dev, "PAUSED");
      expect(await heartbeatState(dev)).toBe("PAUSED");
      expectError(await lk(w.reviewer).control("RESUME"), 403, "FORBIDDEN");
      expect((await settingsOf(w)).paused, "a Reviewer cannot resume").toBe(true);
      expect(body(await lk(w.admin).control("RESUME"), 200, LinkedinSettingsView)).toMatchObject({ paused: false, pause_reason: null, paused_at: null });
    }
    const paused = await audit(w, "LINKEDIN_PAUSED");
    expect(paused.length, "one pause per code").toBe(8);
    expect(paused.map((r) => (r.details as { code: string }).code).sort()).toEqual([...NEEDS_PERSON_CODES].sort());
    for (const r of paused) expect(r.details).toMatchObject({ reason: "NEEDS_PERSON" });
    expect((await audit(w, "LINKEDIN_RESUMED")).map((r) => r.details)).toEqual(Array.from({ length: 8 }, () => ({ previous_reason: "NEEDS_PERSON" })));
    // a person paused it by hand first: the device's notice does not change the reason and writes no second pause
    await lk(w.admin).control("PAUSE");
    const manual = await seedConnect(w);
    await hold(w, dev, manual.id);
    expect((await dev.needsPerson(manual.id, "CHALLENGE_SHOWN")).status).toBe(200);
    expect(await settingsOf(w), "the first reason stays").toMatchObject({ paused: true, pause_reason: "MANUAL" });
    expect((await audit(w, "LINKEDIN_PAUSED")).length, "no second pause row").toBe(9);
  }, T);

  it("9. three tasks in a row that FAILED pause the organization (REPEATED_FAILURES); a success in between starts the count again; the failure of a connection request frees its contact", async () => {
    const { w, dev } = await mk("c16e2j");
    const run = async (outcome: "F" | "D", code = "TIMEOUT") => {
      const t = await seedConnect(w);
      await hold(w, dev, t.id);
      const res = outcome === "F" ? await dev.failed(t.id, code) : await dev.done(t.id, "REQUESTED");
      expect(res.status, res.text).toBe(200);
      expect(res.json).toEqual({ accepted: true });
      return t;
    };
    const f1 = await run("F", "TIMEOUT");
    expect(await task(w, f1.id)).toMatchObject({ state: "FAILED", result_code: "TIMEOUT" });
    expect((await dbContact(h, org(w), f1.contact.id)).connection_state, "nothing went out: the contact is free").toBe("NOT_CONNECTED");
    await run("F", "UNEXPECTED_ERROR");
    expect((await settingsOf(w)).paused, "two failures").toBe(false);
    const ok = await run("D");
    expect((await dbContact(h, org(w), ok.contact.id)).connection_state).toBe("REQUEST_PENDING");
    await run("F", "LEASE_LOST");
    await run("F", "TIMEOUT");
    expect((await settingsOf(w)).paused, "two failures after a success").toBe(false);
    await run("F", "UNEXPECTED_ERROR");
    expect(await settingsOf(w), "three in a row").toMatchObject({ paused: true, pause_reason: "REPEATED_FAILURES" });
    const paused = await audit(w, "LINKEDIN_PAUSED");
    expect(paused.map((r) => r.details)).toEqual([{ reason: "REPEATED_FAILURES", failures: 3 }]);
    const failed = await audit(w, "LINKEDIN_TASK_FAILED");
    expect(failed.length).toBe(5);
    for (const r of failed) expect(Object.keys(r.details as object).sort()).toEqual(["attempts", "code", "company_id", "contact_id", "device_id", "kind"]);
    await expectNoTask(dev, "PAUSED");
    expectError(await lk(w.reviewer).control("RESUME"), 403, "FORBIDDEN");
    await resume(w);
    const next = await connectTask(w);
    expect((await dev.claimTask("CONNECT")).task_id, "after the Admin resumed it goes on").toBe(next.id);
  }, T);

  // ===================================================================================================================
  // 5. Leases
  // ===================================================================================================================
  it("10. a lease that ran out: a connection request or a check goes back to the queue and ends FAILED (LEASE_LOST) after two claims; the minimum gap holds the requeued task; a late result is refused", async () => {
    const { w, dev } = await mk("c16e2k", { limits: { min_gap_minutes: 10 } });
    const company = await newCompany(w);
    const pending = await seedContact(w, company.id, tag("ls-chk"), { state: "REQUEST_PENDING", checkedAgoMs: HOUR }); // looked at an hour ago: no new check is due
    const chk = await seedTask(w, { kind: "CHECK_CONNECTION", companyId: company.id, contactId: pending.id });
    await hold(w, dev, chk, { attempts: 1, leaseInMs: -MINUTE });
    const again = await dev.claimTask("CHECK_CONNECTION"); // swept back to the queue, then handed out again
    expect(again.task_id).toBe(chk);
    expect(await task(w, chk)).toMatchObject({ state: "CLAIMED", attempts: 2, device_id: idOf(dev) });
    await patchTask(h, org(w), chk, { lease_expires_at: isoAgo(MINUTE) }); // the second lease runs out too
    const after = body(await dev.claimRaw(), 200, ClaimResponse);
    expect(after.task).toBeNull();
    expect(await task(w, chk), "FAILED after two claims").toMatchObject({ state: "FAILED", result_code: "LEASE_LOST", attempts: 2, lease_expires_at: null });
    expect((await dbContact(h, org(w), pending.id)).connection_state, "a check changes nothing by itself").toBe("REQUEST_PENDING");
    const failed = (await audit(w, "LINKEDIN_TASK_FAILED")).filter((r) => r.target_id === chk);
    expect(failed.map((r) => r.details)).toEqual([{ kind: "CHECK_CONNECTION", code: "LEASE_LOST", attempts: 2, company_id: company.id, contact_id: pending.id, by: "server" }]);
    expect((await settingsOf(w)).paused, "one failure does not pause").toBe(false);

    const cn = await seedConnect(w);
    await hold(w, dev, cn.id, { attempts: 2, leaseInMs: -MINUTE });
    await dev.claimRaw();
    expect(await task(w, cn.id)).toMatchObject({ state: "FAILED", result_code: "LEASE_LOST" });
    expect((await dbContact(h, org(w), cn.contact.id)).connection_state, "the request never went out: the contact is free").toBe("NOT_CONNECTED");
    const late = await dev.done(cn.id, "REQUESTED"); // the device answers after the server gave up
    expectError(late, 409, "CONFLICT", LINKEDIN_RESULT_NOT_HELD_MESSAGE);
    expect((await dbContact(h, org(w), cn.contact.id)).connection_state, "a late result changes nothing").toBe("NOT_CONNECTED");
    await expectRefused(w, cn.id, idOf(dev), ["NOT_HELD"]);

    const cn2 = await seedConnect(w);
    await hold(w, dev, cn2.id, { attempts: 1, leaseInMs: -MINUTE });
    await expectNoTask(dev, "MIN_GAP"); // back in the queue, held back by the gap after the claim of the check
    expect(await task(w, cn2.id), "one claim is not enough to give up").toMatchObject({ state: "QUEUED", attempts: 1, device_id: null, lease_expires_at: null });
    expect((await dbContact(h, org(w), cn2.contact.id)).connection_state).toBe("REQUEST_QUEUED");
    expect((await audit(w, "LINKEDIN_TASK_FAILED")).filter((r) => r.target_id === cn2.id)).toEqual([]);
  }, T);

  it("11. a rehearsed MESSAGE whose lease ran out goes back to the queue (nothing was sent); a message claimed for real whose lease ran out ends NEEDS_PERSON / DELIVERY_UNKNOWN, pauses, is never handed out again and its draft is never queued again; this holds for a revoked device's task too", async () => {
    const { w, dev } = await mk("c16e2l");
    // a rehearsal
    const m = await messageTask(w, tag("lm"));
    const rehearsed = await dev.claimTask("MESSAGE", true);
    expect(rehearsed.task_id).toBe(m.id);
    await patchTask(h, org(w), m.id, { lease_expires_at: isoAgo(MINUTE) });
    const again = await dev.claimTask("MESSAGE", true); // swept back to the queue, handed out again as a rehearsal
    expect(again.task_id).toBe(m.id);
    expect(await task(w, m.id)).toMatchObject({ state: "CLAIMED", attempts: 0, claimed_at: null });
    expect((await task(w, m.id)).rehearsed_at).not.toBeNull();
    expect(await settingsOf(w), "a rehearsal that ran out sent nothing").toMatchObject({ paused: false });
    expect((await audit(w, "LINKEDIN_NEEDS_PERSON")).length).toBe(0);
    expect((await dev.rehearsed(m.id)).status).toBe(200);
    expect((await task(w, m.id)).state).toBe("QUEUED");

    // for real: the same task, claimed two hours ago with its lease run out
    await hold(w, dev, m.id, { attempts: 1, leaseInMs: -MINUTE });
    await expectNoTask(dev, "PAUSED"); // the sweep paused the organization before this call decided
    await expectUnknownDelivery(w, m.kit, m.id, idOf(dev), { by: "server" });
    expect((await audit(w, "LINKEDIN_PAUSED")).map((r) => r.details)).toEqual([{ reason: "NEEDS_PERSON", task_id: m.id, code: "DELIVERY_UNKNOWN" }]);
    await expectNoTask(dev, "NOTHING_QUEUED"); // resumed: the message is not handed out again
    expect((await task(w, m.id)).state).toBe("NEEDS_PERSON");
    const late = await dev.done(m.id, "DELIVERED", m.kit.hash); // the device reports it sent the message after all
    expectError(late, 409, "CONFLICT", LINKEDIN_RESULT_NOT_HELD_MESSAGE);
    await expectRefused(w, m.id, idOf(dev), ["NOT_HELD"]);
    expect(await dbOutreach(h, org(w), `&draft_id=eq.${m.kit.draftId}`), "nothing recorded: a person looks at the conversation").toEqual([]);
    expect((await dbDraft(h, org(w), m.kit.draftId)).state).toBe("APPROVED");

    // a revoked device's message
    const gone = await pairDevice(w.admin, BASE, "QA second");
    const m2 = await seedMsg(w);
    await forceClaim(h, org(w), m2.id, idOf(gone), { claimedAgoMs: LONG_AGO, attempts: 1, leaseInMs: -MINUTE });
    expect((await lk(w.admin).revoke(idOf(gone))).status).toBe(200);
    await expectNoTask(dev, "PAUSED");
    await expectUnknownDelivery(w, m2.kit, m2.id, idOf(gone), { by: "server" });
  }, T);

  // ===================================================================================================================
  // 6. Results the server refuses
  // ===================================================================================================================
  it("12. a wrong text hash ends an unknown delivery (409) and records nothing as sent; a missing hash is 400 and the task stays claimed; a malformed hash is 400 before anything is looked at", async () => {
    const { w, dev } = await mk("c16e2m");
    const wrong = await seedMsg(w);
    await hold(w, dev, wrong.id);
    expectError(await dev.done(wrong.id, "DELIVERED", WRONG_HASH), 409, "CONFLICT", LINKEDIN_RESULT_HASH_MESSAGE);
    await expectRefused(w, wrong.id, idOf(dev), ["HASH_MISMATCH"]);
    await expectUnknownDelivery(w, wrong.kit, wrong.id, idOf(dev));
    expect((await audit(w, "LINKEDIN_CHECK_DONE")).length + (await audit(w, "LINKEDIN_CONNECT_REQUESTED")).length, "nothing else was recorded").toBe(0);

    const missing = await seedMsg(w);
    await hold(w, dev, missing.id);
    const e = expectError(await dev.done(missing.id, "DELIVERED"), 400, "VALIDATION_FAILED");
    expect(Object.keys(e.fields ?? {})).toContain("text_hash");
    expect((await task(w, missing.id)).state, "the task stays claimed").toBe("CLAIMED");
    await expectRefused(w, missing.id, idOf(dev), ["HASH_MISMATCH"]);
    expect((await settingsOf(w)).paused, "a missing hash does not pause").toBe(false);
    for (const bad of ["xyz", missing.kit.hash.toUpperCase(), missing.kit.hash.slice(0, 63), `${missing.kit.hash}0`, 123]) {
      const res = await dev.result(missing.id, { outcome: "DONE", code: "DELIVERED", text_hash: bad });
      const err = expectError(res, 400, "VALIDATION_FAILED");
      expect(Object.keys(err.fields ?? {}), `hash ${JSON.stringify(bad)}`).toContain("text_hash");
    }
    expect((await task(w, missing.id)).state, "still claimed").toBe("CLAIMED");
    await expectRefused(w, missing.id, idOf(dev), ["HASH_MISMATCH"]); // the malformed ones never reached the rules: no further row
    expect((await dev.needsPerson(missing.id, "MESSAGE_BOX_NOT_FOUND")).status).toBe(200); // ends it, so that the device is free
    await resume(w);
  }, T);

  it("13. a result that does not fit the task is refused and audited with ids and a reason only: a code of another kind (400), a task nobody holds, a task another device holds, a different result for a finished task (409); a repeat of the same result is accepted again and does nothing twice", async () => {
    const { w, dev } = await mk("c16e2n");
    const dev2 = await pairDevice(w.admin, BASE, "QA two");
    // a code of another kind
    const cn = await seedConnect(w);
    await hold(w, dev, cn.id);
    const kind = expectError(await dev.done(cn.id, "ACCEPTED"), 400, "VALIDATION_FAILED", LINKEDIN_RESULT_KIND_MESSAGE);
    expect(kind.fields).toEqual({ code: LINKEDIN_RESULT_KIND_MESSAGE });
    expectError(await dev.done(cn.id, "DELIVERED", sha256("x")), 400, "VALIDATION_FAILED", LINKEDIN_RESULT_KIND_MESSAGE);
    expect((await task(w, cn.id)).state, "still claimed").toBe("CLAIMED");
    await expectRefused(w, cn.id, idOf(dev), ["KIND_MISMATCH", "KIND_MISMATCH"]);
    // another device cannot answer for it
    expectError(await dev2.done(cn.id, "REQUESTED"), 409, "CONFLICT", LINKEDIN_RESULT_NOT_HELD_MESSAGE);
    expect(await task(w, cn.id), "the task is still the first device's").toMatchObject({ state: "CLAIMED", device_id: idOf(dev) });
    await expectRefused(w, cn.id, idOf(dev2), ["NOT_HELD"]);
    // the holder answers
    const first = await dev.done(cn.id, "REQUESTED");
    expect(first.status).toBe(200);
    const stamped = await dbContact(h, org(w), cn.contact.id);
    expect(stamped.connection_state).toBe("REQUEST_PENDING");
    const rowsAfterFirst = (await allAuditRows(h, org(w))).length;
    // the same result again: accepted again, nothing done twice
    const repeat = await dev.done(cn.id, "REQUESTED");
    expect(repeat.status).toBe(200);
    expect(repeat.json).toEqual({ accepted: true });
    expect((await allAuditRows(h, org(w))).length, "a repeat writes nothing").toBe(rowsAfterFirst);
    expect((await dbContact(h, org(w), cn.contact.id)).last_request_at, "the request date is not moved by a repeat").toBe(stamped.last_request_at);
    expect((await audit(w, "LINKEDIN_CONNECT_REQUESTED")).filter((r) => r.target_id === cn.id).length).toBe(1);
    // a different result for the finished task, and the other device's repeat
    expectError(await dev.done(cn.id, "ALREADY_PENDING"), 409, "CONFLICT", LINKEDIN_RESULT_NOT_HELD_MESSAGE);
    expectError(await dev2.done(cn.id, "REQUESTED"), 409, "CONFLICT", LINKEDIN_RESULT_NOT_HELD_MESSAGE);
    // a task nobody holds
    const queued = await seedConnect(w);
    expectError(await dev.done(queued.id, "REQUESTED"), 409, "CONFLICT", LINKEDIN_RESULT_NOT_HELD_MESSAGE);
    expectError(await dev.needsPerson(queued.id, "LOGIN_NEEDED"), 409, "CONFLICT", LINKEDIN_RESULT_NOT_HELD_MESSAGE);
    expect(await task(w, queued.id), "nothing happened to it").toMatchObject({ state: "QUEUED", device_id: null });
    expect((await settingsOf(w)).paused, "a refused result pauses nothing").toBe(false);
    await expectRefused(w, queued.id, idOf(dev), ["NOT_HELD", "NOT_HELD"]);
    // a message and a check with a code of another kind
    const msg = await seedMsg(w);
    await hold(w, dev, msg.id);
    expectError(await dev.done(msg.id, "REQUESTED", msg.kit.hash), 400, "VALIDATION_FAILED", LINKEDIN_RESULT_KIND_MESSAGE);
    expect((await task(w, msg.id)).state).toBe("CLAIMED");
    await expectRefused(w, msg.id, idOf(dev), ["KIND_MISMATCH"]);
    expect((await dev.failed(msg.id, "LEASE_LOST")).status, "ends it, so that the device is free").toBe(200);
    // bodies that are not results at all
    const check = await seedTask(w, { kind: "CHECK_CONNECTION", companyId: stamped.company_id, contactId: stamped.id });
    await hold(w, dev, check);
    const rowsBefore = (await allAuditRows(h, org(w))).length;
    for (const bad of [{}, { outcome: "DONE" }, { outcome: "DONE", code: "NOPE" }, { outcome: "DONE", code: "ACCEPTED", extra: 1 }, { outcome: "NEEDS_PERSON", code: "NOPE" }, { outcome: "FAILED", code: "LOGIN_NEEDED" }, { outcome: "SHOUT" }, "text", [1]]) {
      expectError(await dev.result(check, bad), 400, "VALIDATION_FAILED");
    }
    expect((await allAuditRows(h, org(w))).length, "a body that is not a result is not even audited").toBe(rowsBefore);
    expect((await task(w, check)).state).toBe("CLAIMED");
    expectError(await dev.result("not-a-uuid", { outcome: "REHEARSED" }), 404, "NOT_FOUND");
    expect((await dev.done(check, "STILL_PENDING")).status).toBe(200);
    expect((await dbContact(h, org(w), stamped.id)).connection_checked_at, "a check stamps the time it looked").not.toBeNull();
  }, T);

  it("14. a result for another organization's task is 404 with the body of an unknown id, audited once in the device's own log (no person, only the device id) and never in the other organization's; nothing changes there", async () => {
    const { w, dev } = await mk("c16e2o");
    const other = await makeLight(h, "c16e2p");
    worlds.push(other);
    const foreign = await seedConnect(other);
    const baseline = await dev.done(NO_SUCH_UUID, "REQUESTED");
    expect(baseline.status).toBe(404);
    const res = await dev.done(foreign.id, "REQUESTED");
    expectCrossOrgDenied(res, baseline);
    expect(res.text).not.toContain(foreign.id);
    for (const r of [await dev.needsPerson(foreign.id, "LOGIN_NEEDED"), await dev.failed(foreign.id, "TIMEOUT"), await dev.rehearsed(foreign.id)]) expectCrossOrgDenied(r, baseline);
    const rows = (await audit(w, "CROSS_ORG_ACCESS_DENIED")).filter((r) => r.target_id === foreign.id);
    expect(rows.length, "one row per attempt").toBe(4);
    for (const r of rows) {
      expect(r.actor, "a device is not a person").toBeNull();
      expect(r.target_type).toBe("linkedin_task");
      expect(r.details).toEqual({ device_id: idOf(dev) });
    }
    expect((await audit(w, "CROSS_ORG_ACCESS_DENIED")).filter((r) => r.target_id === NO_SUCH_UUID).length, "an id that exists nowhere is not audited").toBe(0);
    expect((await audit(other, "CROSS_ORG_ACCESS_DENIED")).length, "nothing in the other organization's log").toBe(0);
    expect(await task(other, foreign.id), "the other organization's task is as it was").toMatchObject({ state: "QUEUED", device_id: null });
    expect((await dbContact(h, org(other), foreign.contact.id)).connection_state).toBe("REQUEST_QUEUED");
  }, T);

  // ===================================================================================================================
  // 7. The rules that came after the first brief
  // ===================================================================================================================
  it("15. a rehearsed MESSAGE accepts REHEARSED only: DONE, NEEDS_PERSON or FAILED end an unknown delivery (409, paused, nothing sent or recorded, never queued again) with a NOT_REHEARSAL refusal and a notice marked as a rehearsal", async () => {
    const { w, dev } = await mk("c16e2q");
    const outcomes: [string, (id: string, hash: string) => Promise<HttpResult>][] = [
      ["DONE with the right hash", (id, hash) => dev.done(id, "DELIVERED", hash)],
      ["NEEDS_PERSON", (id) => dev.needsPerson(id, "LOGIN_NEEDED")],
      ["FAILED TIMEOUT", (id) => dev.failed(id, "TIMEOUT")],
    ];
    for (const [label, send] of outcomes) {
      const m = await messageTask(w, tag("rm"));
      const claimed = await dev.claimTask("MESSAGE", true);
      expect(claimed.task_id, label).toBe(m.id);
      expect((await task(w, m.id)).rehearsed_at, `${label}: handed out as a rehearsal`).not.toBeNull();
      expectError(await send(m.id, m.kit.hash), 409, "CONFLICT", LINKEDIN_RESULT_REHEARSAL_ONLY_MESSAGE);
      await expectRefused(w, m.id, idOf(dev), ["NOT_REHEARSAL"]);
      await expectUnknownDelivery(w, m.kit, m.id, idOf(dev), { rehearsal: true });
      const paused = (await audit(w, "LINKEDIN_PAUSED")).filter((r) => (r.details as { task_id?: string }).task_id === m.id);
      expect(paused.map((r) => r.details), label).toEqual([{ reason: "NEEDS_PERSON", task_id: m.id, code: "DELIVERY_UNKNOWN" }]);
    }
  }, T);

  it("16. a rehearsed CONNECT or CHECK that gets anything but REHEARSED: 409 NOT_REHEARSAL, the task stays claimed, nothing changes, nothing pauses; REHEARSED then puts it back", async () => {
    const { w, dev } = await mk("c16e2r");
    const rehearsedKind = async (kind: "CONNECT" | "CHECK_CONNECTION", id: string, contactId: string, contactState: string, outcomes: [string, () => Promise<HttpResult>][]) => {
      const claimed = await dev.claimTask(kind, true);
      expect(claimed.task_id).toBe(id);
      const refused: string[] = [];
      for (const [label, send] of outcomes) {
        expectError(await send(), 409, "CONFLICT", LINKEDIN_RESULT_REHEARSAL_ONLY_MESSAGE);
        refused.push("NOT_REHEARSAL");
        expect(await task(w, id), `${kind} ${label}: still claimed as a rehearsal`).toMatchObject({ state: "CLAIMED", device_id: idOf(dev), attempts: 0 });
        expect((await task(w, id)).rehearsed_at).not.toBeNull();
        expect((await dbContact(h, org(w), contactId)).connection_state, `${kind} ${label}: the contact is as it was`).toBe(contactState);
        expect(await settingsOf(w), `${kind} ${label}: nothing pauses`).toMatchObject({ paused: false });
        await expectRefused(w, id, idOf(dev), refused);
      }
      const back = await dev.rehearsed(id);
      expect(back.status).toBe(200);
      expect(await task(w, id)).toMatchObject({ state: "QUEUED", device_id: null, lease_expires_at: null, rehearsed_at: null, attempts: 0, claimed_at: null });
    };
    const q = await connectTask(w);
    await rehearsedKind("CONNECT", q.id, q.contact.id, "REQUEST_QUEUED", [
      ["DONE REQUESTED", () => dev.done(q.id, "REQUESTED")],
      ["NEEDS_PERSON", () => dev.needsPerson(q.id, "LOGIN_NEEDED")],
      ["FAILED", () => dev.failed(q.id, "TIMEOUT")],
    ]);
    body(await lk(w.reviewer).cancel(q.id), 200, TaskView);
    const company = await newCompany(w);
    const pending = await seedContact(w, company.id, tag("rc"), { state: "REQUEST_PENDING", checkedAgoMs: HOUR });
    const chk = await seedTask(w, { kind: "CHECK_CONNECTION", companyId: company.id, contactId: pending.id });
    await rehearsedKind("CHECK_CONNECTION", chk, pending.id, "REQUEST_PENDING", [
      ["DONE ACCEPTED", () => dev.done(chk, "ACCEPTED")],
      ["NEEDS_PERSON", () => dev.needsPerson(chk, "CHALLENGE_SHOWN")],
      ["FAILED", () => dev.failed(chk, "UNEXPECTED_ERROR")],
    ]);
    expect((await audit(w, "LINKEDIN_TASK_CLAIMED")).length, "a rehearsal is never claimed in the log").toBe(0);
    expect((await audit(w, "LINKEDIN_NEEDS_PERSON")).length).toBe(0);
  }, T);

  it("17. REHEARSED for a task that was claimed for real is 409 (NOT_REHEARSAL): the task stays claimed and goes on to a real result", async () => {
    const { w, dev } = await mk("c16e2s");
    const cn = await seedConnect(w);
    await hold(w, dev, cn.id);
    expectError(await dev.rehearsed(cn.id), 409, "CONFLICT", LINKEDIN_RESULT_NOT_REHEARSAL_MESSAGE);
    expect(await task(w, cn.id)).toMatchObject({ state: "CLAIMED", device_id: idOf(dev) });
    await expectRefused(w, cn.id, idOf(dev), ["NOT_REHEARSAL"]);
    expect((await dev.done(cn.id, "REQUESTED")).status).toBe(200);
    expect((await dbContact(h, org(w), cn.contact.id)).connection_state).toBe("REQUEST_PENDING");
    // a message: the refusal does not end it (it was claimed for real: the device may be about to press Send)
    const msg = await seedMsg(w);
    await hold(w, dev, msg.id);
    expectError(await dev.rehearsed(msg.id), 409, "CONFLICT", LINKEDIN_RESULT_NOT_REHEARSAL_MESSAGE);
    expect((await task(w, msg.id)).state).toBe("CLAIMED");
    expect((await settingsOf(w)).paused).toBe(false);
    expect((await dev.needsPerson(msg.id, "LOGIN_NEEDED")).status).toBe(200);
    expect((await task(w, msg.id)).needs_person_code).toBe("LOGIN_NEEDED");
  }, T);

  it("18. a MESSAGE that FAILED with TIMEOUT or UNEXPECTED_ERROR is an unknown delivery (200, paused, never queued again, not a failure); LEASE_LOST is the one plain failure and the draft can be queued again", async () => {
    const { w, dev } = await mk("c16e2t");
    for (const code of ["TIMEOUT", "UNEXPECTED_ERROR"]) {
      const m = await seedMsg(w);
      await hold(w, dev, m.id);
      const res = await dev.failed(m.id, code);
      expect(res.status, `${code}: ${res.text}`).toBe(200);
      expect(res.json).toEqual({ accepted: true });
      const rowsBefore = (await allAuditRows(h, org(w))).length;
      const repeat = await dev.failed(m.id, code);
      expect(repeat.status, `${code}: a retried report is accepted`).toBe(200);
      expect((await allAuditRows(h, org(w))).length, `${code}: and writes nothing`).toBe(rowsBefore);
      expect((await audit(w, "LINKEDIN_TASK_FAILED")).filter((r) => r.target_id === m.id), `${code}: it is not a failure`).toEqual([]);
      await expectUnknownDelivery(w, m.kit, m.id, idOf(dev), { reported: code });
    }
    expect((await audit(w, "LINKEDIN_PAUSED")).map((r) => (r.details as { reason: string }).reason)).toEqual(["NEEDS_PERSON", "NEEDS_PERSON"]);
    const m3 = await seedMsg(w);
    await hold(w, dev, m3.id);
    expect((await dev.failed(m3.id, "LEASE_LOST")).status).toBe(200);
    expect(await task(w, m3.id), "the companion stopped before Send").toMatchObject({ state: "FAILED", result_code: "LEASE_LOST" });
    expect((await settingsOf(w)).paused, "one plain failure does not pause").toBe(false);
    expect((await dbDraft(h, org(w), m3.kit.draftId)).state).toBe("APPROVED");
    expect(body(await lk(w.reviewer).queue({ kind: "MESSAGE", contact_id: m3.kit.contact.id, draft_id: m3.kit.draftId }), 201, TaskView).state, "its draft can be queued again").toBe("QUEUED");
  }, T);

  it("19. a contact left in REQUEST_QUEUED with no open CONNECT task for more than 10 minutes goes back to NOT_CONNECTED on the next claim of any device of the organization (audited with a count); a young one, and one that has a task, stay", async () => {
    const { w, dev } = await mk("c16e2u");
    const dev2 = await pairDevice(w.admin, BASE, "QA two");
    const company = await newCompany(w);
    const old1 = await seedContact(w, company.id, tag("sk"), { state: "REQUEST_QUEUED", changedAgoMs: 20 * MINUTE });
    const old2 = await seedContact(w, company.id, tag("sk"), { state: "REQUEST_QUEUED", changedAgoMs: 30 * MINUTE });
    const young = await seedContact(w, company.id, tag("sk"), { state: "REQUEST_QUEUED", changedAgoMs: 5 * MINUTE });
    const open = await seedContact(w, company.id, tag("sk"), { state: "REQUEST_QUEUED", changedAgoMs: 20 * MINUTE });
    const openTask = await seedTask(w, { kind: "CONNECT", companyId: company.id, contactId: open.id });
    const held = await seedContact(w, company.id, tag("sk"), { state: "REQUEST_QUEUED", changedAgoMs: 20 * MINUTE });
    const heldTask = await seedTask(w, { kind: "CONNECT", companyId: company.id, contactId: held.id });
    await hold(w, dev, heldTask);
    // another device of the organization makes the call; the one task that is queued is handed to it
    const got = await dev2.claimTask("CONNECT");
    expect(got.task_id).toBe(openTask);
    for (const k of [old1, old2]) {
      const c = await dbContact(h, org(w), k.id);
      expect(c.connection_state, "released").toBe("NOT_CONNECTED");
      expect(Math.abs(Date.parse(c.connection_changed_at as string) - Date.now()), "stamped now").toBeLessThan(2 * MINUTE);
    }
    for (const [label, k] of [["young", young], ["with a queued task", open], ["with a task a device holds", held]] as const) {
      expect((await dbContact(h, org(w), k.id)).connection_state, label).toBe("REQUEST_QUEUED");
    }
    const sweeps = (await audit(w, "LINKEDIN_CONNECTION_SET")).filter((r) => (r.details as { cause?: string }).cause === "NO_OPEN_TASK");
    expect(sweeps.map((r) => r.details)).toEqual([{ from: "REQUEST_QUEUED", to: "NOT_CONNECTED", cause: "NO_OPEN_TASK", count: 2, by: "server" }]);
    expect(sweeps[0].actor).toBeNull();
    await dev2.claimRaw();
    expect((await audit(w, "LINKEDIN_CONNECTION_SET")).filter((r) => (r.details as { cause?: string }).cause === "NO_OPEN_TASK").length, "nothing more to release, no second row").toBe(1);
    expect(body(await lk(w.reviewer).queue({ kind: "CONNECT", contact_id: old1.id }), 201, TaskView).state, "a person can ask again").toBe("QUEUED");
  }, T);

  // ===================================================================================================================
  // 8 and 9. Tokens and pairing
  // ===================================================================================================================
  it("20. an unknown, malformed or revoked token, a session token or no header: 401 with one and the same body on every companion route and not one audit row; a device token on a dashboard route is 401; a revoked device cannot claim", async () => {
    const { w, dev } = await mk("c16e2v");
    const queued = await connectTask(w);
    const auditBefore = (await allAuditRows(h, org(w))).length;
    const bad: [string, { token?: string | null; authorization?: string | null }][] = [
      ["an unknown token", { token: RANDOM_TOKEN() }],
      ["a wrong prefix", { token: `stx_${"a".repeat(64)}` }],
      ["a short token", { token: "stc_abc" }],
      ["upper-case hex", { token: `stc_${"A".repeat(64)}` }],
      ["a bare word", { authorization: "Bearer" }],
      ["an empty token", { authorization: "Bearer " }],
      ["another scheme", { authorization: `Basic ${Buffer.from("a:b").toString("base64")}` }],
      ["no header", { authorization: null }],
      ["a signed-in person's session token", { token: w.admin.user.accessToken }],
    ];
    const answers: string[] = [];
    for (const [label, o] of bad) {
      for (const [route, call] of [
        ["heartbeat", () => dev.heartbeat(o)],
        ["claim", () => dev.claimRaw(false, o)],
        ["result", () => dev.result(queued.id, { outcome: "REHEARSED" }, o)],
      ] as const) {
        const res = await call();
        const e = expectError(res, 401, "UNAUTHENTICATED", LINKEDIN_DEVICE_UNKNOWN_MESSAGE);
        expect(e.fields, `${label} on ${route}`).toBeUndefined();
        answers.push(res.text);
      }
    }
    expect(new Set(answers).size, "every refusal has the same body: a guess learns nothing").toBe(1);
    expect((await allAuditRows(h, org(w))).length, "not one audit row for any of them").toBe(auditBefore);
    expect((await task(w, queued.id)).state).toBe("QUEUED");
    // the device token is for the companion routes only
    for (const [method, path, payload] of [
      ["GET", "/api/linkedin/settings", undefined], ["GET", "/api/linkedin/usage", undefined], ["GET", "/api/linkedin/tasks", undefined], ["GET", "/api/linkedin/devices", undefined],
      ["POST", "/api/linkedin/control", { action: "KILL" }], ["POST", "/api/linkedin/tasks", { kind: "CONNECT", contact_id: queued.contact.id }], ["POST", "/api/linkedin/devices/pairing", {}],
      ["PUT", "/api/linkedin/settings", { enabled: false }], ["DELETE", `/api/linkedin/devices/${idOf(dev)}`, undefined],
    ] as const) {
      expectError(await dev.send(method, path, payload), 401, "UNAUTHENTICATED", "Please sign in to continue.");
    }
    expect(await settingsOf(w), "nothing was switched").toMatchObject({ enabled: true, paused: false, kill_switch: false });
    expect((await dbDevices(h, org(w))).every((d) => d.revoked_at === null), "and no device was revoked").toBe(true);

    // revoked: the same answer, no stamp, no claim
    const revoked = await lk(w.admin).revoke(idOf(dev));
    expect(revoked.status).toBe(200);
    const again = await lk(w.admin).revoke(idOf(dev));
    expect(again.json, "revoking twice answers the same view").toEqual(revoked.json);
    expect((await audit(w, "LINKEDIN_DEVICE_REVOKED")).map((r) => r.details), "and is audited once").toEqual([{ device_id: idOf(dev) }]);
    const afterRevoke = (await allAuditRows(h, org(w))).length;
    const seenAfterRevoke = (await dbDevices(h, org(w))).find((d) => d.id === idOf(dev))?.last_seen_at ?? null;
    for (const call of [() => dev.heartbeat(), () => dev.claimRaw(), () => dev.result(queued.id, { outcome: "REHEARSED" })]) {
      expect((await call()).text).toBe(answers[0]);
    }
    expect((await allAuditRows(h, org(w))).length, "a revoked device writes nothing").toBe(afterRevoke);
    expect(await task(w, queued.id), "the revoked device claimed nothing").toMatchObject({ state: "QUEUED", device_id: null, attempts: 0 });
    expect((await dbDevices(h, org(w))).find((d) => d.id === idOf(dev))?.last_seen_at ?? null, "a revoked call does not stamp the device").toBe(seenAfterRevoke);
    // a new device of the same organization works
    const fresh = await pairDevice(w.admin, BASE, "QA replacement");
    expect((await fresh.claimTask("CONNECT")).task_id).toBe(queued.id);
  }, T);

  it("21. pairing: a wrong, used or expired code all get the same 400 answer; a malformed code and a bad label are field errors; a code works once and in either case; nothing secret reaches an audit row", async () => {
    const w = await makeLight(h, "c16e2w");
    worlds.push(w);
    const created = body(await lk(w.admin).pairing(), 201, PairingCreated);
    const failuresBefore = await countRows(h, "companion_pairing_failures");
    const wrong = await FakeCompanion.pairRaw(BASE, "AAAAAAAA", "QA wrong");
    expectError(wrong, 400, "VALIDATION_FAILED", LINKEDIN_PAIRING_INVALID_MESSAGE);
    expect((wrong.json as { error: { fields?: unknown } }).error.fields, "a wrong code tells nothing about why").toBeUndefined();
    expect(await countRows(h, "companion_pairing_failures"), "a wrong code is counted").toBeGreaterThan(failuresBefore);
    const failuresAfterWrong = await countRows(h, "companion_pairing_failures");
    const ok = await FakeCompanion.pairRaw(BASE, created.code.toLowerCase(), "  QA paired  ");
    expect(ok.status, ok.text).toBe(200);
    expect(await countRows(h, "companion_pairing_failures"), "a good code is not counted").toBe(failuresAfterWrong);
    const paired = ok.json as { device_id: string; token: string; api_version: number };
    expect(paired.token).toMatch(/^stc_[0-9a-f]{64}$/);
    const device = (await dbDevices(h, org(w))).find((d) => d.id === paired.device_id);
    expect(device, "the device exists").toBeDefined();
    expect(device!.label, "the label is trimmed").toBe("QA paired");
    expect(device!.token_hash, "only the hash of the token is stored").toBe(sha256(paired.token));
    const used = await FakeCompanion.pairRaw(BASE, created.code, "QA again");
    expect(used.text, "a used code is answered like a wrong one").toBe(wrong.text);
    expect(used.status).toBe(400);
    // an expired code (a row of its own: created 11 minutes ago, valid for 10)
    const now = Date.now();
    await h.seed("companion_pairings", { org_id: org(w), code_hash: sha256("BBBBBBBB"), created_at: isoAgo(11 * MINUTE, now), expires_at: isoAgo(MINUTE, now), created_by: w.admin.user.id });
    const expired = await FakeCompanion.pairRaw(BASE, "BBBBBBBB", "QA late");
    expect(expired.text, "an expired code is answered like a wrong one").toBe(wrong.text);
    expect((await dbDevices(h, org(w))).length, "only the one device was made").toBe(1);
    // not a code at all, and a bad label
    const fresh = body(await lk(w.admin).pairing(), 201, PairingCreated);
    for (const bad of ["abc", "", "AAAAAAA", "AAAAAAAAA", "AAAAAAA0", "AAAAAAAI", "AAAAAAAO", 12345678]) {
      const e = expectError(await new FakeCompanion(BASE).send("POST", "/api/companion/pair", { code: bad, label: "QA" }), 400, "VALIDATION_FAILED");
      expect(Object.keys(e.fields ?? {}), `code ${JSON.stringify(bad)}`).toContain("code");
    }
    for (const label of ["", "   ", "x".repeat(61), undefined, 7]) {
      const e = expectError(await new FakeCompanion(BASE).send("POST", "/api/companion/pair", { code: fresh.code, label }), 400, "VALIDATION_FAILED");
      expect(Object.keys(e.fields ?? {}), `label ${JSON.stringify(label)}`).toContain("label");
    }
    expectError(await new FakeCompanion(BASE).send("POST", "/api/companion/pair", { code: fresh.code, label: "QA", extra: 1 }), 400, "VALIDATION_FAILED");
    expect((await dbDevices(h, org(w))).length, "a refused request used no code").toBe(1);
    expect((await FakeCompanion.pairRaw(BASE, fresh.code, "x".repeat(60))).status, "a label of exactly 60 characters").toBe(200);
    // what reached the log
    const rows = await allAuditRows(h, org(w));
    expect(leaksIn(rows, [created.code, fresh.code, "BBBBBBBB", paired.token, sha256(paired.token), sha256(created.code)]), "no code, token or hash in an audit row").toEqual([]);
    expect((await h.auditEvents(org(w), "LINKEDIN_DEVICE_PAIRED")).map((r) => r.details).every((d) => Object.keys(d as object).join() === "device_id")).toBe(true);
  }, T);

  // ===================================================================================================================
  // 10. Nothing personal
  // ===================================================================================================================
  it("22. across every organization of this file: no audit row holds a name, a link, a message text or a text hash; every refused-result row holds a task id, a device id and a reason only", async () => {
    expect(worlds.length).toBeGreaterThan(10);
    for (const w of worlds) {
      const rows = await allAuditRows(h, org(w));
      expect(leaksIn(rows, ["Zqmark", "linkedin.com", WRONG_HASH, ...secrets]), `organization ${org(w)}`).toEqual([]);
      for (const r of rows.filter((x) => x.action === "LINKEDIN_RESULT_REFUSED")) expect(Object.keys(r.details as object).sort()).toEqual(["device_id", "reason", "task_id"]);
    }
  }, T);
});
