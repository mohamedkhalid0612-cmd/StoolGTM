/**
 * CR-018 phase F1, part 1 (WS-QA): the Autopilot's ROUTES against the real app and the real database (project-docs/cr018-kickoff.md; contract lib/contracts/autopilot.ts). WRITTEN, NOT RUN by its author:
 * the coordinator runs it after the two migrations are applied and the app is rebuilt and restarted. It never starts, stops or touches a server.
 *
 * NEEDS (the skip prints which is missing):
 *   - the three Supabase variables (NEXT_PUBLIC_SUPABASE_URL, NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY, SUPABASE_SECRET_KEY: loaded by node from .env);
 *   - APP_BASE_URL = the MOCK-AI app on 3057 (a production build started with STOOL_ALLOW_DEV_PROVIDERS=1 AI_PROVIDER=mock RUN_DISPATCHER=inprocess and AUTOPILOT_TICK_SECRET set), and M5_READY=1;
 *   - for the tick cases: AUTOPILOT_TICK_SECRET in THIS process too (at least 16 characters, the SAME value the server was started with; it is read at the moment of a call, put into one request header and
 *     never printed, logged or stored). Without it those cases skip with a printed reason; the 401 cases of the route still run. AUTOPILOT_TICK_UNSET=1 says the server was started WITHOUT a secret: then the
 *     route must answer 503 to everybody and only that case runs.
 *   AUTOPILOT_TICK=inprocess is NOT needed and should NOT be set for this file: the tests call the route themselves.
 * Run one file at a time:   node node_modules/vitest/vitest.mjs run tests/acceptance/CR018-F101.test.ts --no-file-parallelism
 *
 * WHAT IT PROVES, each as its own case:
 *   settings   defaults per role (off, HIGH, 1, 3, 5, ceilings 5 and 25, nothing saved by a read); Admin only writes (Reviewer and Researcher 403, nobody signed in 401); every number above its ceiling, an unknown key
 *              and a wrong type are 400 and save nothing; switching ON needs the exact phrase (409 AUTOPILOT_CONFIRMATION_REQUIRED, nothing saved), a change while on needs none; one audit row per change with the NAMES
 *              of the fields, the Admin as actor, and never the phrase;
 *   control    PAUSE and RESUME are the Admin's, idempotent, audited once; RESUME while off is 409; a save does not lift a pause;
 *   status     OFF, PAUSED, BLOCKED (with blocked_by: LinkedIn off, paused, kill switch, no computer) and RUNNING; every role reads it; the held total and the companies waiting for a contact; the day's numbers and
 *              the summary of a day;
 *   held       403 for a Researcher (audited), paged for a Reviewer and an Admin (a cursor that never skips or repeats), all eleven reasons, a RELEASED decision and a draft that is no longer waiting are never listed;
 *   isolation  another organization sees none of this organization's settings, numbers or held drafts and changes none; a removed member gets nothing;
 *   tick       no header, a wrong secret, a malformed header and a signed-in person alone are all 401 (503 only when the server has no secret); the right secret is 200 with counts only; an organization named in the
 *              body or the URL is ignored;
 *   queue      PAUSE and switching OFF take back what the SYSTEM queued and no device holds (QUEUED or waiting, no queuer, cancel code AUTOPILOT_STOPPED), and nothing else (a person's task, a check, a task a device
 *              already holds); after RESUME the next tick queues the released draft exactly once;
 *   leaks      no user id key, no contact name, no profile link, no message text in any answer or audit row.
 *
 * ASSUMPTIONS (an unverifiable one is a TEST fault if a case fails on it; the message names it):
 *   - a removed member is refused with 401, 403 or 404 (the CR-016 E04 file accepts the same set);
 *   - the Researcher's 403 on the held list leaves a ROLE_DENIED audit row (requireRole in lib/server/auth.ts);
 *   - a schema failure answers 400 VALIDATION_FAILED, and `fields` (when present) names the field;
 *   - the tick visits EVERY organization whose Autopilot is on and not paused (lib/server/autopilot-tick-service.ts), so on the shared development database it may also work for another organization: only the
 *     SHAPE of its counts is asserted here, and every effect is asserted for this file's own organizations.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { AutopilotDayNumbers, AutopilotSettingsView, AUTOPILOT_CONFIRMATION_PHRASE, AUTOPILOT_HOLD_REASONS, AutopilotTickResult, type AutopilotSettingsInput } from "../../lib/contracts/autopilot";
import { announceSkip, appBase, live } from "../support/env";
import {
  DAY, HOUR, body, enable, expectError, forceClaim, leakCounts, leaksIn, lk, newCompany, pairDevice, runZone, seedContact, seedDevice, seedTask, sha256, sleep, dbTask, dbTasks, dbContact,
  allAuditRows, makeLight, type Leaks, type M5World,
} from "../support/cr016-live";
import {
  ap, callTick, dayIn, dbAutopilotSettings, dbCounters, errorCodeOf, forbiddenKeys, getHeld, getSettings, getStatus, getSummary, retune, rightAuthorization, runTick, seedAutopilotApproved,
  seedCounter, seedDecision, seedSystemDraft, settingsBody, switchOff, switchOn, tickSecret, tickServerUnset, tickSkipReason, tickUntil, autopilotAudit, cr018SkipReason, setAutopilotRow,
} from "../support/cr018-live";
import { seedDraft } from "../support/m5";
import { createHarness, type Harness, type HttpResult, type TestClient } from "../support/supabase";

const skip = cr018SkipReason(true);
const tickSkip = tickSkipReason();
announceSkip("CR018-F101 (the Autopilot routes)", skip);
announceSkip("CR018-F101 (tick cases that need AUTOPILOT_TICK_SECRET)", skip ? null : tickSkip);

const LONG = 900_000;
// All the day counters of the contract (seven in F1; F2 to F4 added more): the test follows the contract so a new counter does not make an old number wrong.
// One held draft for each reason of the contract, plus one draft that holds two reasons (F1 had eleven reasons; F4 added two).
const HELD_TOTAL = AUTOPILOT_HOLD_REASONS.length + 1;
const ZEROS = Object.fromEntries(Object.keys(AutopilotDayNumbers.shape).map((k) => [k, 0]));
const DEFAULT_VIEW = {
  enabled: false, min_band: "HIGH", discovery_runs_per_day: 1, companies_per_day: 3, follow_up_after_days: 5, paused: false, pause_reason: null, paused_at: null, updated_at: null,
  // F2 to F4: every new switch is OFF (and the booking link empty) until a person sets it.
  find_contacts: false, read_replies: false, answer_replies: false, booking_link: null,
  ceilings: { discovery_runs_per_day: 5, companies_per_day: 25 },
};
const VIEW_KEYS = Object.keys(DEFAULT_VIEW).sort();

describe.skipIf(!!skip)("CR-018 F1 (part 1): the Autopilot routes (real app, real sessions)", () => {
  let h: Harness;
  let A: M5World; // settings, status, held, numbers
  let B: M5World; // another organization
  let P: M5World; // the organization the queue and the tick cases work in (LinkedIn on, a paired computer, Autopilot on)
  let removed: TestClient;
  let zone = "";
  let before: Leaks;
  let mark = "";
  /** Every answer this file got, for the final sweep. */
  const seen: string[] = [];
  const note = (res: HttpResult): HttpResult => {
    seen.push(res.text);
    return res;
  };
  const base = (): string => appBase!;

  const auditRows = (w: M5World, action: string) => h.auditEvents(w.org.id, action);
  const savedRows = (w: M5World) => auditRows(w, "AUTOPILOT_SETTINGS_SAVED");
  const noneSaved = async (w: M5World, why: string): Promise<void> => {
    expect(await dbAutopilotSettings(h, w.org.id), `${why}: nothing was saved`).toBeNull();
    expect((await savedRows(w)).length, `${why}: no audit row`).toBe(0);
  };
  const ensureOn = async (w: M5World, o: Partial<AutopilotSettingsInput> = {}): Promise<void> => {
    const v = await getSettings(w.admin);
    if (!v.enabled) await switchOn(w.admin, o);
    else await retune(w.admin, o);
    if ((await getSettings(w.admin)).paused) body(await ap(w.admin).control("RESUME"), 200, AutopilotSettingsView);
  };
  const ensureOff = async (w: M5World): Promise<void> => {
    if ((await getSettings(w.admin)).enabled) await switchOff(w.admin);
  };

  beforeAll(async () => {
    h = createHarness(live!, { appBase });
    before = await leakCounts(h);
    zone = runZone();
    A = await makeLight(h, "ap1a");
    B = await makeLight(h, "ap1b");
    P = await makeLight(h, "ap1p");
    // a member whose membership was removed: they still have a valid sign-in, but no organization
    const gone = await h.createTestUser(null, ["admin"]);
    await h.addMembership(A.org.id, gone, ["admin"], "removed");
    removed = h.clientFor(gone);
    mark = `ZXMARK${h.runId.replace(/[^a-z0-9]/gi, "")}`;
  }, LONG);

  afterAll(async () => {
    await h?.cleanup();
    if (before) expect(await leakCounts(h), "this file leaves no organization, task, contact or computer behind").toEqual(before);
  }, LONG);

  // =================================================================================================================
  // Settings
  // =================================================================================================================
  describe("settings", () => {
    it("every role reads the defaults of an organization that never saved: off, High, 1, 3, 5, not paused, the ceilings 5 and 25; a read saves nothing", async () => {
      for (const c of [A.admin, A.reviewer, A.researcher]) {
        const res = note(await ap(c).settings());
        const view = body(res, 200, AutopilotSettingsView);
        expect(view, `${c.user.roles.join("+")}: the defaults`).toEqual(DEFAULT_VIEW);
        expect(Object.keys(res.json as object).sort(), "the answer holds exactly the contract's fields (no user, no tick bookkeeping)").toEqual(VIEW_KEYS);
      }
      expect(await dbAutopilotSettings(h, A.org.id), "a read creates no row").toBeNull();
      // and the status of an organization that never saved (it is OFF; LinkedIn is off and no computer is paired)
      for (const c of [A.admin, A.reviewer, A.researcher]) {
        expect(await getStatus(c), `${c.user.roles.join("+")}: status`).toEqual({ state: "OFF", blocked_by: ["LINKEDIN_OFF", "NO_DEVICE"], today: ZEROS, held_total: 0, waiting_for_contact: 0, replies_waiting: 0, meetings_total: 0, last_tick_at: null });
      }
    }, LONG);

    it("nobody signed in is refused with 401 on every route, and nothing is created", async () => {
      const out = h.clientFor(A.admin.user, { accessToken: null });
      for (const [label, res] of [
        ["GET settings", await ap(out).settings()], ["PUT settings", await ap(out).save(settingsBody({ enabled: false }))], ["POST control", await ap(out).control("PAUSE")],
        ["GET status", await ap(out).status()], ["GET held", await ap(out).held()], ["GET summary", await ap(out).summary()],
      ] as [string, HttpResult][]) {
        expectError(res, 401, "UNAUTHENTICATED");
        expect(res.text, `${label}: no organization data in a refusal`).not.toContain(A.org.id);
      }
      await noneSaved(A, "after the refused calls");
    }, LONG);

    it("only an Admin saves settings or pauses: a Reviewer and a Researcher get 403 (even with the phrase), nothing is saved", async () => {
      for (const c of [A.reviewer, A.researcher]) {
        const who = c.user.roles.join("+");
        expectError(await ap(c).save(settingsBody({ enabled: true, confirmation: AUTOPILOT_CONFIRMATION_PHRASE })), 403, "FORBIDDEN");
        expectError(await ap(c).save(settingsBody({ enabled: false })), 403, "FORBIDDEN");
        expectError(await ap(c).control("PAUSE"), 403, "FORBIDDEN");
        expectError(await ap(c).control("RESUME"), 403, "FORBIDDEN");
        expect(await getSettings(c), `${who}: still the defaults`).toEqual(DEFAULT_VIEW);
      }
      await noneSaved(A, "after the refused saves");
    }, LONG);

    it("a number above its ceiling, below its floor, a wrong type, a wrong band and an unknown key are 400 VALIDATION_FAILED and save nothing", async () => {
      const bad: [string, Record<string, unknown>, string?][] = [
        ["discovery_runs_per_day 6 (ceiling 5)", { discovery_runs_per_day: 6 }, "discovery_runs_per_day"],
        ["discovery_runs_per_day -1", { discovery_runs_per_day: -1 }, "discovery_runs_per_day"],
        ["companies_per_day 26 (ceiling 25)", { companies_per_day: 26 }, "companies_per_day"],
        ["companies_per_day -1", { companies_per_day: -1 }, "companies_per_day"],
        ["companies_per_day 2.5", { companies_per_day: 2.5 }, "companies_per_day"],
        ["companies_per_day as text", { companies_per_day: "3" }, "companies_per_day"],
        ["follow_up_after_days 1 (floor 2)", { follow_up_after_days: 1 }, "follow_up_after_days"],
        ["follow_up_after_days 0", { follow_up_after_days: 0 }, "follow_up_after_days"],
        ["follow_up_after_days 31 (ceiling 30)", { follow_up_after_days: 31 }, "follow_up_after_days"],
        ["min_band LOW", { min_band: "LOW" }, "min_band"],
        ["min_band in lower case", { min_band: "high" }, "min_band"],
        ["enabled as text", { enabled: "yes" }, "enabled"],
        ["a confirmation longer than 40 characters", { confirmation: "x".repeat(41) }, "confirmation"],
        ["an unknown key", { extra: 1 }],
        ["a user id key (approved_by)", { approved_by: A.admin.user.id }],
        ["another organization's id (org_id)", { org_id: B.org.id }],
      ];
      for (const [why, over, field] of bad) {
        const e = expectError(await ap(A.admin).save({ ...settingsBody({ enabled: false }), ...over }), 400, "VALIDATION_FAILED");
        if (field && e.fields) expect(Object.keys(e.fields), `${why}: the refusal names the field`).toContain(field);
      }
      for (const missing of ["enabled", "min_band", "discovery_runs_per_day", "companies_per_day", "follow_up_after_days"]) {
        const incomplete: Record<string, unknown> = { ...settingsBody({ enabled: false }) };
        delete incomplete[missing];
        expectError(await ap(A.admin).save(incomplete), 400, "VALIDATION_FAILED");
      }
      expectError(await ap(A.admin).save([]), 400, "VALIDATION_FAILED");
      await noneSaved(A, "after every refused body");
    }, LONG);

    it("switching ON needs the exact phrase (409, nothing saved); with it the Admin switches on; a change while on, and switching off, need none; every change leaves ONE audit row with field names only", async () => {
      // 1. without the phrase, or with a wrong one: 409 and nothing saved (the first save creates the row, so there must be none yet)
      for (const confirmation of [undefined, "", "start autopilot", "START AUTOPILOT ", " START AUTOPILOT", "START  AUTOPILOT", "yes"]) {
        const res = await ap(A.admin).save(settingsBody({ enabled: true, ...(confirmation === undefined ? {} : { confirmation }) }));
        const e = expectError(res, 409, "AUTOPILOT_CONFIRMATION_REQUIRED");
        expect(e.message, "the refusal tells the Admin what to type").toContain(AUTOPILOT_CONFIRMATION_PHRASE);
      }
      await noneSaved(A, "after the refused switch-on");

      // 2. with the phrase: on (the row is created; discovery 0 so no test ever starts a search)
      const onRes = note(await ap(A.admin).save(settingsBody({ enabled: true, companies_per_day: 3, confirmation: AUTOPILOT_CONFIRMATION_PHRASE })));
      const on = body(onRes, 200, AutopilotSettingsView);
      expect(on).toMatchObject({ enabled: true, min_band: "HIGH", discovery_runs_per_day: 0, companies_per_day: 3, follow_up_after_days: 5, paused: false, pause_reason: null, paused_at: null });
      expect(on.updated_at, "the save time is an ISO time").not.toBeNull();
      expect(onRes.text, "the phrase is never echoed").not.toContain(AUTOPILOT_CONFIRMATION_PHRASE);
      const row = await dbAutopilotSettings(h, A.org.id);
      expect(row, "the row is stored").toMatchObject({ enabled: true, min_band: "HIGH", discovery_runs_per_day: 0, companies_per_day: 3, follow_up_after_days: 5, updated_by: A.admin.user.id });
      expect(JSON.stringify(row), "the phrase is never stored").not.toContain(AUTOPILOT_CONFIRMATION_PHRASE);
      // every role now reads the saved values
      for (const c of [A.reviewer, A.researcher]) expect(await getSettings(c)).toMatchObject({ enabled: true, companies_per_day: 3 });

      // 3. a number and the band change while on: no phrase
      body(note(await ap(A.admin).save(settingsBody({ enabled: true, min_band: "MEDIUM", companies_per_day: 7, follow_up_after_days: 9 }))), 200, AutopilotSettingsView);
      // 4. off needs no phrase; on again after being off needs it again
      const off = body(note(await ap(A.admin).save(settingsBody({ enabled: false, min_band: "MEDIUM", companies_per_day: 7, follow_up_after_days: 9 }))), 200, AutopilotSettingsView);
      expect(off.enabled).toBe(false);
      expectError(await ap(A.admin).save(settingsBody({ enabled: true, min_band: "MEDIUM", companies_per_day: 7, follow_up_after_days: 9 })), 409, "AUTOPILOT_CONFIRMATION_REQUIRED");
      expect((await getSettings(A.admin)).enabled, "the refused switch-on changed nothing").toBe(false);
      body(note(await ap(A.admin).save(settingsBody({ enabled: true, min_band: "MEDIUM", companies_per_day: 7, follow_up_after_days: 9, confirmation: AUTOPILOT_CONFIRMATION_PHRASE }))), 200, AutopilotSettingsView);

      // the audit log: four saves, four rows, in order
      const rows = await savedRows(A);
      expect(rows, "one audit row per saved change (the refused ones left none)").toHaveLength(4);
      const changed = rows.map((r) => [...(((r.details as { changed?: string[] })?.changed) ?? [])].sort());
      expect(changed).toEqual([["created"], ["companies_per_day", "follow_up_after_days", "min_band"], ["enabled"], ["enabled"]]);
      expect(rows.map((r) => (r.details as { enabled?: boolean }).enabled), "the state after each save").toEqual([true, true, false, true]);
      expect((rows[2]!.details as { tasks_cancelled?: number }).tasks_cancelled, "switching off says how many tasks it took back").toBe(0);
      expect((rows[3]!.details as { tasks_cancelled?: number }).tasks_cancelled, "switching on takes nothing back").toBeUndefined();
      for (const r of rows) {
        expect([r.actor, r.target_type, r.target_id], "the Admin is the actor, the target is the settings").toEqual([A.admin.user.id, "autopilot_settings", A.org.id]);
        expect(Object.keys(r.details as object).sort().every((k) => ["changed", "enabled", "tasks_cancelled"].includes(k)), `details hold field names, the state and a count only: ${JSON.stringify(r.details)}`).toBe(true);
        expect((r.details as { actor_kind?: string }).actor_kind, "a person acted: no system mark").toBeUndefined();
      }
      expect(JSON.stringify(rows), "the phrase and the word confirmation are in no audit row").not.toMatch(/START AUTOPILOT|confirmation/i);
    }, LONG);
  });

  // =================================================================================================================
  // Control
  // =================================================================================================================
  describe("control (pause and resume)", () => {
    it("PAUSE and RESUME are the Admin's and idempotent, each audited once; a save does not lift a pause; a bad body is 400", async () => {
      await ensureOn(A, { companies_per_day: 5 });
      const pausedBefore = (await auditRows(A, "AUTOPILOT_PAUSED")).length;
      const resumedBefore = (await auditRows(A, "AUTOPILOT_RESUMED")).length;
      for (const c of [A.reviewer, A.researcher]) expectError(await ap(c).control("PAUSE"), 403, "FORBIDDEN");
      expectError(await ap(h.clientFor(A.admin.user, { accessToken: null })).control("PAUSE"), 401, "UNAUTHENTICATED");
      for (const bad of [{ action: "STOP" }, { action: "KILL" }, {}, { action: "PAUSE", extra: 1 }, { action: 1 }]) expectError(await ap(A.admin).controlRaw(bad), 400, "VALIDATION_FAILED");

      const paused = body(note(await ap(A.admin).control("PAUSE")), 200, AutopilotSettingsView);
      expect(paused).toMatchObject({ enabled: true, paused: true, pause_reason: "MANUAL" });
      expect(Date.parse(paused.paused_at ?? ""), "the pause time is an ISO time").toBeGreaterThan(0);
      expect(await dbAutopilotSettings(h, A.org.id)).toMatchObject({ paused: true, pause_reason: "MANUAL" });
      expect((await getStatus(A.researcher)).state, "every role sees PAUSED").toBe("PAUSED");
      body(await ap(A.admin).control("PAUSE"), 200, AutopilotSettingsView); // twice: nothing changes
      expect((await auditRows(A, "AUTOPILOT_PAUSED")).length - pausedBefore, "a second PAUSE is not audited again").toBe(1);

      // a save of numbers keeps the pause
      const kept = await retune(A.admin, { companies_per_day: 8 });
      expect(kept, "saving numbers does not lift a pause").toMatchObject({ paused: true, pause_reason: "MANUAL", companies_per_day: 8 });

      const resumed = body(note(await ap(A.admin).control("RESUME")), 200, AutopilotSettingsView);
      expect(resumed).toMatchObject({ enabled: true, paused: false, pause_reason: null, paused_at: null });
      expect(await dbAutopilotSettings(h, A.org.id)).toMatchObject({ paused: false, pause_reason: null, paused_at: null });
      body(await ap(A.admin).control("RESUME"), 200, AutopilotSettingsView); // twice
      expect((await auditRows(A, "AUTOPILOT_RESUMED")).length - resumedBefore, "a second RESUME is not audited again").toBe(1);

      const p = (await auditRows(A, "AUTOPILOT_PAUSED")).at(-1)!;
      const r = (await auditRows(A, "AUTOPILOT_RESUMED")).at(-1)!;
      expect([p.actor, p.target_type, p.target_id, p.details], "the pause row").toEqual([A.admin.user.id, "autopilot_settings", A.org.id, { reason: "MANUAL", tasks_cancelled: 0 }]);
      expect([r.actor, r.target_type, r.target_id, r.details], "the resume row").toEqual([A.admin.user.id, "autopilot_settings", A.org.id, { previous_reason: "MANUAL" }]);
    }, LONG);

    it("RESUME while Autopilot is off is 409 CONFLICT and changes nothing", async () => {
      await ensureOff(A);
      const row = await dbAutopilotSettings(h, A.org.id);
      expectError(await ap(A.admin).control("RESUME"), 409, "CONFLICT", "Autopilot is off. Switch it on first.");
      expect(await dbAutopilotSettings(h, A.org.id), "the row is as it was").toEqual(row);
      expect((await getStatus(A.admin)).state).toBe("OFF");
    }, LONG);
  });

  // =================================================================================================================
  // Status and the numbers
  // =================================================================================================================
  describe("status and numbers", () => {
    it("OFF, PAUSED, BLOCKED (with what blocks it) and RUNNING, read the same by every role", async () => {
      await ensureOff(A);
      const state = async (c: TestClient = A.admin) => getStatus(c);
      expect(await state()).toMatchObject({ state: "OFF", blocked_by: ["LINKEDIN_OFF", "NO_DEVICE"] });
      await ensureOn(A);
      expect(await state(), "on, but LinkedIn is off and no computer is paired").toMatchObject({ state: "BLOCKED", blocked_by: ["LINKEDIN_OFF", "NO_DEVICE"] });
      body(await ap(A.admin).control("PAUSE"), 200, AutopilotSettingsView);
      expect(await state(), "paused: blocked_by is shown in every state").toMatchObject({ state: "PAUSED", blocked_by: ["LINKEDIN_OFF", "NO_DEVICE"] });
      body(await ap(A.admin).control("RESUME"), 200, AutopilotSettingsView);

      await enable(A.admin, zone, { message_wait_days_after_accept: 0 });
      expect(await state(), "LinkedIn is on, no computer yet").toMatchObject({ state: "BLOCKED", blocked_by: ["NO_DEVICE"] });
      expect((await lk(A.admin).control("PAUSE")).status).toBe(200);
      expect(await state(), "LinkedIn is paused").toMatchObject({ state: "BLOCKED", blocked_by: ["LINKEDIN_PAUSED", "NO_DEVICE"] });
      expect((await lk(A.admin).control("RESUME")).status).toBe(200);
      await pairDevice(A.admin, base(), "QA computer A");
      expect(await state(), "on, LinkedIn on, a computer paired").toMatchObject({ state: "RUNNING", blocked_by: [] });
      expect((await lk(A.admin).control("KILL")).status).toBe(200);
      expect(await state(), "the LinkedIn kill switch").toMatchObject({ state: "BLOCKED", blocked_by: ["LINKEDIN_KILL_SWITCH"] });
      expect((await lk(A.admin).control("CLEAR_KILL")).status).toBe(200);
      const running = await state();
      expect(running).toMatchObject({ state: "RUNNING", blocked_by: [], last_tick_at: null });
      for (const c of [A.reviewer, A.researcher]) expect(await state(c), `${c.user.roles.join("+")} reads the same status`).toEqual(running);
      body(await ap(A.admin).control("PAUSE"), 200, AutopilotSettingsView);
      expect((await state()).state, "an Admin's pause wins over a ready companion").toBe("PAUSED");
      body(await ap(A.admin).control("RESUME"), 200, AutopilotSettingsView);
      for (const res of [await ap(A.researcher).status(), await ap(A.researcher).summary()]) note(res);
    }, LONG);

    it("companies waiting for a contact are counted (researched, not in Germany, no draft, no saved contact); the day's numbers are the counters of the organization's LinkedIn day; the summary reads any day", async () => {
      await ensureOn(A);
      await enable(A.admin, zone, { message_wait_days_after_accept: 0 });
      const waitingBefore = (await getStatus(A.admin)).waiting_for_contact;
      const c1 = await newCompany(A, { name: `Waiting one ${mark}` });
      await newCompany(A, { name: `Waiting two ${mark}` });
      await newCompany(A, { name: `Germany ${mark}` }).then((c) => h.service("PATCH", `/companies?org_id=eq.${A.org.id}&id=eq.${c.id}`, { country: "DE" }));
      await newCompany(A, { name: `Imported ${mark}`, status: "IMPORTED" });
      expect((await getStatus(A.admin)).waiting_for_contact - waitingBefore, "two researched companies without a contact; Germany and a company not yet researched do not count").toBe(2);
      // a draft of its own takes a company out of the count (the system never writes over a draft)
      await seedDraft(A, { companyId: c1.id, subject: `Subject ${mark}`, segments: [{ type: "question", text: `Is this ${mark} a good time?`, fact_ids: [] }], evidence: [], requestedBy: A.reviewer.user.id });
      expect((await getStatus(A.admin)).waiting_for_contact - waitingBefore, "a company that has a draft is not waiting").toBe(1);

      // the day's numbers: seven counters of the LinkedIn day of today, and the summary of today, of an old day, and of a day with no numbers
      const today = dayIn(zone);
      const nums = Object.fromEntries(Object.keys(AutopilotDayNumbers.shape).map((k, i) => [k, i + 1])) as Record<string, number>;
      for (const [metric, count] of Object.entries(nums)) await seedCounter(h, A.org.id, today, metric, count);
      const old = "2026-11-30";
      await seedCounter(h, A.org.id, old, "released", 4);
      await seedCounter(h, A.org.id, old, "held", 2);
      const status = await getStatus(A.admin);
      expect(status.today, "today's numbers are all the counters").toEqual(nums);
      for (const c of [A.reviewer, A.researcher]) {
        expect((await getStatus(c)).today).toEqual(nums);
        expect(await getSummary(c), "the summary of today").toEqual({ day: today, numbers: nums });
      }
      expect(await getSummary(A.admin, `?day=${old}`)).toEqual({ day: old, numbers: { ...ZEROS, released: 4, held: 2 } });
      expect(await getSummary(A.admin, "?day=2026-01-01"), "a day with no numbers is all zeros").toEqual({ day: "2026-01-01", numbers: ZEROS });
      for (const day of ["tomorrow", "2026-13-40", "26-01-01", ""]) expectError(await ap(A.admin).summary(`?day=${day}`), 400, "VALIDATION_FAILED");
      note(await ap(A.admin).summary());
      expect((await dbCounters(h, A.org.id, `&day=eq.${today}`)).length, "a read wrote nothing").toBe(Object.keys(AutopilotDayNumbers.shape).length);
    }, LONG);
  });

  // =================================================================================================================
  // The held list
  // =================================================================================================================
  describe("held list", () => {
    const seededOrder: string[] = [];
    const expected = new Map<string, { company: string; reasons: string[]; band: string | null; overall: number | null; kind: string; at: number }>();
    const hidden: string[] = []; // drafts the list must never show
    let held = false;

    const seedHeld = async (): Promise<void> => {
      if (held) return;
      held = true;
      const t0 = Date.now() - 3 * HOUR;
      const mk = async (name: string, state: "DRAFT_READY" | "APPROVED" | "REJECTED" = "DRAFT_READY"): Promise<{ companyId: string; draftId: string; name: string }> => {
        const c = await newCompany(A, { name });
        const draftId = await seedDraft(A, {
          companyId: c.id, subject: `Subject ${mark}`, segments: [{ type: "question", text: `Is this ${mark} a good time?`, fact_ids: [] }], evidence: [], state,
          requestedBy: A.reviewer.user.id, ...(state === "APPROVED" ? { approvedBy: A.reviewer.user.id } : {}),
        });
        return { companyId: c.id, draftId, name };
      };
      // a person asked for these drafts, so the Autopilot's own tick never touches them while this file runs
      const rows: [string, string[], string | null, number | null, "FIRST" | "FOLLOW_UP"][] = [
        ...AUTOPILOT_HOLD_REASONS.map((r, i) => [r, [r], r === "BAND_TOO_LOW" ? "LOW" : i % 2 ? "MEDIUM" : null, r === "BAND_TOO_LOW" ? 50 : i % 2 ? 63 : null, i === AUTOPILOT_HOLD_REASONS.length - 1 ? "FOLLOW_UP" : "FIRST"] as [string, string[], string | null, number | null, "FIRST" | "FOLLOW_UP"]),
        ["two reasons", ["BAND_TOO_LOW", "REWRITES_USED"], "MEDIUM", 63, "FIRST"],
      ];
      for (const [i, [label, reasons, band, overall, kind]] of rows.entries()) {
        const d = await mk(`Held ${label} ${mark}`);
        const at = t0 + i * 60_000;
        await seedDecision(h, A.org.id, d.draftId, { reasons, band, overall, kind, firstHeldAt: new Date(at).toISOString() });
        seededOrder.push(d.draftId);
        expected.set(d.draftId, { company: d.name, reasons: AUTOPILOT_HOLD_REASONS.filter((x) => reasons.includes(x)), band, overall, kind, at });
      }
      const released = await mk(`Released ${mark}`);
      await seedDecision(h, A.org.id, released.draftId, { decision: "RELEASED", band: "HIGH", overall: 75 });
      const approved = await mk(`Approved ${mark}`, "APPROVED");
      await seedDecision(h, A.org.id, approved.draftId, { reasons: ["NO_CONTACT"], firstHeldAt: new Date(t0 - HOUR).toISOString() });
      const rejected = await mk(`Rejected ${mark}`, "REJECTED");
      await seedDecision(h, A.org.id, rejected.draftId, { reasons: ["NO_CONTACT"], firstHeldAt: new Date(t0 - 2 * HOUR).toISOString() });
      hidden.push(released.draftId, approved.draftId, rejected.draftId);
    };

    it("a Researcher gets 403 (and a ROLE_DENIED audit row); nobody signed in gets 401; a Reviewer and an Admin read the same list", async () => {
      await seedHeld();
      const denied = (await auditRows(A, "ROLE_DENIED")).length;
      expectError(await ap(A.researcher).held(), 403, "FORBIDDEN");
      expect((await auditRows(A, "ROLE_DENIED")).length, "the refusal is audited").toBeGreaterThan(denied);
      expectError(await ap(h.clientFor(A.admin.user, { accessToken: null })).held(), 401, "UNAUTHENTICATED");
      const reviewer = note(await ap(A.reviewer).held());
      const admin = note(await ap(A.admin).held());
      expect(reviewer.json, "Reviewer and Admin read the same list").toEqual(admin.json);
      expect(getHeld).toBeDefined();
    }, LONG);

    it("lists the eleven reasons of the contract, in the order of their first-held time, with company name, kind, band and score, and never a RELEASED decision or a draft that is no longer waiting", async () => {
      await seedHeld();
      const res = note(await ap(A.reviewer).held());
      const list = await getHeld(A.reviewer);
      expect(list.total, "one held draft per reason wait, and one with two reasons").toBe(HELD_TOTAL);
      expect(list.items.map((i) => i.draft_id), "oldest first, as seeded").toEqual(seededOrder);
      expect(list.next_cursor, "the default page (20) holds all of them").toBeNull();
      const reasonsSeen = new Set(list.items.flatMap((i) => i.reasons));
      expect([...reasonsSeen].sort(), "every reason of the contract is shown").toEqual([...AUTOPILOT_HOLD_REASONS].sort());
      for (const item of list.items) {
        const want = expected.get(item.draft_id)!;
        expect({ company: item.company.name, reasons: item.reasons, band: item.band, overall: item.overall, kind: item.draft_kind, at: Date.parse(item.held_at) }, item.company.name).toEqual({ company: want.company, reasons: want.reasons, band: want.band, overall: want.overall, kind: want.kind, at: want.at });
      }
      for (const id of hidden) expect(list.items.some((i) => i.draft_id === id), "a released decision, an approved draft and a rejected draft are never listed").toBe(false);
      for (const item of (res.json as { items: object[] }).items) {
        expect(Object.keys(item).sort(), "an item holds exactly the contract's fields").toEqual(["band", "company", "draft_kind", "draft_id", "held_at", "overall", "reasons"].sort());
      }
      expect((await getStatus(A.admin)).held_total, "the status counts the same list").toBe(HELD_TOTAL);
    }, LONG);

    it("pages with a cursor, never skipping or repeating a draft, and says the total every time; a made-up cursor or limit is 400", async () => {
      await seedHeld();
      const pages: string[][] = [];
      let cursor: string | null = null;
      for (let guard = 0; guard < 6; guard += 1) {
        const list = await getHeld(A.admin, `?limit=5${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`);
        expect(list.total).toBe(HELD_TOTAL);
        pages.push(list.items.map((i) => i.draft_id));
        cursor = list.next_cursor;
        if (!cursor) break;
      }
      expect(pages.map((p) => p.length), "pages of 5 and the rest").toEqual([5, 5, HELD_TOTAL - 10]);
      expect(pages.flat(), "every draft once, in order").toEqual(seededOrder);
      const exact = await getHeld(A.admin, `?limit=${HELD_TOTAL}`);
      expect([exact.items.length, exact.next_cursor], "a page that holds exactly all of them has no next page").toEqual([HELD_TOTAL, null]);
      expect((await getHeld(A.admin, "?limit=50")).items.length).toBe(HELD_TOTAL);
      for (const q of ["?limit=0", "?limit=51", "?limit=abc", "?limit=-1", "?cursor=", "?cursor=%25%25%25", "?cursor=bm9wZQ", `?cursor=${Buffer.from("o-1").toString("base64url")}`, `?cursor=${Buffer.from("o1x").toString("base64url")}`]) {
        expectError(await ap(A.admin).held(q), 400, "VALIDATION_FAILED");
      }
    }, LONG);

    it("a draft that is no longer waiting (a person rejected it) leaves the list and the status total", async () => {
      await seedHeld();
      const victim = seededOrder.at(-1)!;
      const r = await h.service("PATCH", `/drafts?org_id=eq.${A.org.id}&id=eq.${victim}`, { state: "REJECTED", rejection_reason: "Rejected by the test setup", rejected_at: new Date().toISOString() });
      expect(r.status, `the draft was rejected: HTTP ${r.status} ${r.text.slice(0, 160)}`).toBeLessThan(300);
      const list = await getHeld(A.reviewer);
      expect(list.total).toBe(HELD_TOTAL - 1);
      expect(list.items.some((i) => i.draft_id === victim)).toBe(false);
      expect((await getStatus(A.researcher)).held_total).toBe(HELD_TOTAL - 1);
    }, LONG);
  });

  // =================================================================================================================
  // Isolation
  // =================================================================================================================
  describe("other organizations and a removed member", () => {
    it("another organization sees none of this organization's settings, numbers or held drafts, and changes none of them", async () => {
      await ensureOn(A, { companies_per_day: 11, min_band: "MEDIUM" });
      const mine = await dbAutopilotSettings(h, A.org.id);
      expect(await getSettings(B.admin), "B reads ITS defaults, not A's values").toEqual(DEFAULT_VIEW);
      expect(await getStatus(B.admin)).toEqual({ state: "OFF", blocked_by: ["LINKEDIN_OFF", "NO_DEVICE"], today: ZEROS, held_total: 0, waiting_for_contact: 0, replies_waiting: 0, meetings_total: 0, last_tick_at: null });
      expect(await getHeld(B.reviewer), "B has no held drafts: A's twelve are not visible").toEqual({ items: [], next_cursor: null, total: 0 });
      expect(await getSummary(B.admin, `?day=2026-11-30`), "A's numbers of that day are not B's").toEqual({ day: "2026-11-30", numbers: ZEROS });
      // a query or a body that names A's organization is not obeyed
      expect(await getSettings(B.admin), "B reads B whatever the query says").toEqual(DEFAULT_VIEW);
      const named = await B.admin.app("GET", `/api/autopilot/settings?org_id=${A.org.id}`);
      expect(body(named, 200, AutopilotSettingsView)).toEqual(DEFAULT_VIEW);
      expectError(await ap(B.admin).save({ ...settingsBody({ enabled: false }), org_id: A.org.id }), 400, "VALIDATION_FAILED");
      expectError(await B.admin.app("PUT", `/api/autopilot/settings?org_id=${A.org.id}`, settingsBody({ enabled: true, confirmation: "wrong" })), 409, "AUTOPILOT_CONFIRMATION_REQUIRED");
      expect(await dbAutopilotSettings(h, A.org.id), "A's row did not change").toEqual(mine);

      // B changes its own settings: A does not move, and each audit row stays in its own organization
      const aRows = (await savedRows(A)).length;
      await switchOn(B.admin, { companies_per_day: 2 });
      expect(await getSettings(B.admin)).toMatchObject({ enabled: true, companies_per_day: 2 });
      expect(await getSettings(A.admin), "A still has its own numbers").toMatchObject({ enabled: true, companies_per_day: 11, min_band: "MEDIUM" });
      expect((await savedRows(A)).length, "B's save left no row in A's log").toBe(aRows);
      expect((await savedRows(B)).length).toBe(1);
      expectError(await ap(B.reviewer).save(settingsBody({ enabled: false })), 403, "FORBIDDEN");
    }, LONG);

    it("a member whose membership was removed gets nothing from any Autopilot route", async () => {
      await ensureOn(A);
      const calls: [string, HttpResult][] = [
        ["GET settings", await ap(removed).settings()], ["PUT settings", await ap(removed).save(settingsBody({ enabled: false }))], ["POST control", await ap(removed).control("PAUSE")],
        ["GET status", await ap(removed).status()], ["GET held", await ap(removed).held()], ["GET summary", await ap(removed).summary()],
      ];
      for (const [label, res] of calls) {
        expect([401, 403, 404], `${label}: a removed member is refused (HTTP ${res.status})`).toContain(res.status);
        expect(res.text, `${label}: no organization data`).not.toMatch(/companies_per_day|held_at|min_band|waiting_for_contact/);
        expect(res.text, `${label}: no organization id`).not.toContain(A.org.id);
      }
      expect((await getSettings(A.admin)).paused, "the removed member's PAUSE did nothing").toBe(false);
    }, LONG);
  });

  // =================================================================================================================
  // The tick route
  // =================================================================================================================
  describe("the tick route", () => {
    const unset = tickServerUnset();

    it("no header, a wrong secret, a malformed header and a signed-in person alone are refused (401; 503 when the server has no secret) and nothing runs", async () => {
      const wantStatus = unset ? 503 : 401;
      const wantCode = unset ? "AUTOPILOT_TICK_NOT_CONFIGURED" : "UNAUTHENTICATED";
      const guess = `Zq${h.runId}-not-the-secret-${Date.now()}`;
      const calls: [string, HttpResult][] = [
        ["no header", await callTick(base())],
        ["a wrong secret", await callTick(base(), { authorization: `Bearer ${guess}` })],
        ["the word Bearer alone", await callTick(base(), { authorization: "Bearer" })],
        ["another scheme", await callTick(base(), { authorization: `Basic ${guess}` })],
        ["no scheme at all", await callTick(base(), { authorization: guess })],
        ["two words after the scheme", await callTick(base(), { authorization: `Bearer ${guess} ${guess}` })],
        ["a signed-in Admin's own session (token and cookie)", await ap(A.admin).tickAsPerson()],
        ["a signed-in Reviewer's own session", await ap(A.reviewer).tickAsPerson()],
        ["a wrong secret with the organization named in the URL and the body", await callTick(base(), { authorization: `Bearer ${guess}`, query: `?org_id=${A.org.id}&org=${A.org.id}`, payload: { org_id: A.org.id, orgId: A.org.id } })],
        ["a signed-in Admin naming its organization", await ap(A.admin).tickAsPerson({ org_id: A.org.id }, `?org_id=${A.org.id}`)],
      ];
      for (const [label, res] of calls) {
        expectError(res, wantStatus, wantCode);
        expect(res.text, `${label}: the refusal never says why and never echoes the guess`).not.toContain(guess);
        expect(res.text, `${label}: no organization data`).not.toContain(A.org.id);
      }
      // near misses of the RIGHT secret (only when this process knows it)
      const s = tickSecret();
      if (s && !unset) {
        const nearMisses: [string, string][] = [
          ["the secret without a scheme", s], ["another scheme", `Basic ${s}`], ["a longer secret", `Bearer ${s}x`], ["a shorter secret", `Bearer ${s.slice(0, -1)}`],
          ["two spaces after the scheme", `Bearer  ${s}`], ["the scheme in lower case", `bearer ${s}`], ["a second word", `Bearer ${s} extra`],
        ];
        const otherCase = s === s.toUpperCase() ? s.toLowerCase() : s.toUpperCase();
        if (otherCase !== s) nearMisses.push(["the secret in the other letter case", `Bearer ${otherCase}`]); // a secret with no letters has no such variant
        for (const [label, authorization] of nearMisses) {
          const res = await callTick(base(), { authorization });
          expectError(res, 401, "UNAUTHENTICATED");
          expect(res.text, `${label}: the secret is never echoed`).not.toContain(s);
        }
      }
      // the route has no other method
      const get = await fetch(`${base()}/api/autopilot/tick`, { method: "GET", redirect: "manual" });
      expect([404, 405], `GET on the tick route (HTTP ${get.status})`).toContain(get.status);
    }, LONG);

    it.skipIf(!!tickSkip)("the right secret is 200 with counts only, twice in a row; the secret is in no answer", async () => {
      const header = rightAuthorization();
      const secret = tickSecret()!;
      for (let i = 0; i < 2; i += 1) {
        const res = await callTick(base(), { authorization: header });
        expect(res.status, `HTTP ${res.status} ${errorCodeOf(res)}`).toBe(200);
        const parsed = AutopilotTickResult.parse(res.json);
        expect(Object.keys(res.json as object).sort(), "counts only: exactly the contract's fields").toEqual(Object.keys(AutopilotTickResult.shape).sort());
        for (const v of Object.values(parsed)) expect(Number.isInteger(v) && v >= 0).toBe(true);
        expect(res.text, "the secret is never echoed").not.toContain(secret);
      }
      // A and B are on and not paused, so a pass visits them (a pass that finds an organization's lease taken skips it, so the loop tries again); each leaves its time on its own row
      const { reached, passes } = await tickUntil(base(), async () => (await dbAutopilotSettings(h, A.org.id))?.last_tick_at != null && (await dbAutopilotSettings(h, B.org.id))?.last_tick_at != null, { tries: 5, delayMs: 1_000 });
      expect(reached, `after ${passes} passes both organizations whose Autopilot is on have a last-tick time (does the tick visit every enabled, unpaused organization?)`).toBe(true);
      expect((await getStatus(A.admin)).last_tick_at, "and the status shows it").not.toBeNull();
      expect(Date.parse((await getStatus(A.researcher)).last_tick_at ?? ""), "it is a real time").toBeGreaterThan(Date.now() - 10 * 60_000);
    }, LONG);

    it.skipIf(!!tickSkip)("an organization named in the body or the URL is ignored: an organization whose Autopilot is off is never worked for", async () => {
      // P has Autopilot OFF (never saved), a researched company in the UK and a saved contact, and NO draft: a tick that worked for P would write one
      const company = await newCompany(P, { name: `Never drafted ${mark}` });
      await seedContact(P, company.id, "ign", { state: "CONNECTED", changedAgoMs: 3 * DAY });
      const res = await callTick(base(), { authorization: rightAuthorization(), query: `?org_id=${P.org.id}&org=${P.org.id}&orgId=${P.org.id}`, payload: { org_id: P.org.id, orgId: P.org.id, organization: P.org.id } });
      expect(res.status, `HTTP ${res.status} ${errorCodeOf(res)}`).toBe(200);
      AutopilotTickResult.parse(res.json);
      await sleep(1_000);
      expect((await h.readAdmin("drafts", `select=id&org_id=eq.${P.org.id}`)).length, "no draft was written for an organization that is off").toBe(0);
      expect(await dbAutopilotSettings(h, P.org.id), "no settings row was created by the tick").toBeNull();
      expect((await auditRows(P, "AUTOPILOT_TICK")).length, "no tick row for it").toBe(0);
      // the company is taken out of the work for the cases that follow
      const r = await h.service("PATCH", `/companies?org_id=eq.${P.org.id}&id=eq.${company.id}`, { status: "IMPORTED" });
      expect(r.status).toBeLessThan(300);
    }, LONG);
  });

  // =================================================================================================================
  // What PAUSE and OFF take back, and what a tick queues
  // =================================================================================================================
  describe("the queue: PAUSE and OFF take back what the system queued; RESUME and a tick queue it again, once", () => {
    let setup = false;
    let deviceId = "";

    /** P: LinkedIn on (day-long window, no wait after an accept), one computer paired, Autopilot on and running. */
    const ensureWorld = async (): Promise<void> => {
      if (!setup) {
        setup = true;
        await enable(P.admin, zone, { message_wait_days_after_accept: 0 });
        await pairDevice(P.admin, base(), "QA computer P");
        deviceId = await seedDevice(P, { label: "QA second computer" });
      }
      await ensureOn(P);
    };
    /** A company (not yet researched, so no tick drafts for it) with a CONNECTED contact. */
    const bundle = async (tag: string, state: "CONNECTED" | "REQUEST_QUEUED" | "REQUEST_PENDING" = "CONNECTED") => {
      const company = await newCompany(P, { name: `Queue ${tag} ${mark}`, status: "IMPORTED" });
      const contact = await seedContact(P, company.id, tag, { state, changedAgoMs: 3 * DAY, ...(state === "REQUEST_PENDING" ? { checkedAgoMs: HOUR } : {}) });
      return { company, contact };
    };
    const systemMessage = async (tag: string) => {
      const { company, contact } = await bundle(tag);
      const draft = await seedAutopilotApproved(P, company.id);
      const task = await seedTask(P, { kind: "MESSAGE", companyId: company.id, contactId: contact.id, draftId: draft.id, textHash: sha256(draft.text) });
      return { company, contact, draft, task };
    };
    /** The system's own unclaimed tasks of P (what a stop must take back): no queuer, a request or a message, not yet held by a computer. */
    const systemOpen = async () => (await dbTasks(P.h, P.org.id)).filter((t) => t.queued_by === null && (t.kind === "CONNECT" || t.kind === "MESSAGE") && (t.state === "QUEUED" || t.state === "WAITING_FOR_CONNECTION"));

    it("PAUSE cancels exactly the system's unclaimed requests and messages (AUTOPILOT_STOPPED, count in the one audit row); a person's task, a check and a task a computer holds are untouched; a second PAUSE changes nothing", async () => {
      await ensureWorld();
      const sys1 = await systemMessage("pm1");
      const sys2 = await systemMessage("pm2");
      const connect = await bundle("pc1", "REQUEST_QUEUED");
      const connectTask = await seedTask(P, { kind: "CONNECT", companyId: connect.company.id, contactId: connect.contact.id });
      const check = await bundle("pk1", "REQUEST_PENDING");
      const checkTask = await seedTask(P, { kind: "CHECK_CONNECTION", companyId: check.company.id, contactId: check.contact.id });
      const personal = await bundle("pp1");
      const personDraft = await seedSystemDraft(P, personal.company.id, { state: "APPROVED", approvedBy: P.reviewer.user.id });
      const personTask = await seedTask(P, { kind: "MESSAGE", companyId: personal.company.id, contactId: personal.contact.id, draftId: personDraft.id, textHash: sha256(personDraft.text), queuedBy: P.reviewer.user.id });
      const held = await systemMessage("ph1");
      await forceClaim(h, P.org.id, held.task, deviceId, { claimedAgoMs: 10 * 60_000 });
      const expectCancelled = (await systemOpen()).map((t) => t.id).sort();
      expect(expectCancelled, "the setup has the tasks this case is about").toEqual(expect.arrayContaining([sys1.task, sys2.task, connectTask]));
      const pausedRows = (await auditRows(P, "AUTOPILOT_PAUSED")).length;

      const paused = body(note(await ap(P.admin).control("PAUSE")), 200, AutopilotSettingsView);
      expect(paused.paused).toBe(true);
      for (const id of expectCancelled) {
        const t = await dbTask(h, P.org.id, id);
        expect({ state: t.state, code: t.result_code, finished: t.finished_at !== null, queuedBy: t.queued_by }, `task ${id}`).toEqual({ state: "CANCELLED", code: "AUTOPILOT_STOPPED", finished: true, queuedBy: null });
      }
      expect((await dbContact(h, P.org.id, connect.contact.id)).connection_state, "a cancelled connection request puts its contact back to not connected").toBe("NOT_CONNECTED");
      expect((await dbTask(h, P.org.id, checkTask)).state, "the server's own check is not Autopilot's").toBe("QUEUED");
      expect((await dbTask(h, P.org.id, personTask)).state, "a person's task is untouched").toBe("QUEUED");
      expect((await dbTask(h, P.org.id, held.task)).state, "a task a computer already holds is finished, not cancelled").toBe("CLAIMED");
      expect(await systemOpen(), "no unclaimed system task is left").toEqual([]);
      const rows = await auditRows(P, "AUTOPILOT_PAUSED");
      expect(rows.length - pausedRows, "one audit row for the pause").toBe(1);
      expect(rows.at(-1)!.details, "the row says how many were taken back").toEqual({ reason: "MANUAL", tasks_cancelled: expectCancelled.length });

      // a second PAUSE finds nothing: no second row, nothing moves
      body(await ap(P.admin).control("PAUSE"), 200, AutopilotSettingsView);
      expect((await auditRows(P, "AUTOPILOT_PAUSED")).length - pausedRows, "a second pause with nothing to take back is not audited").toBe(1);
      expect((await dbTask(h, P.org.id, personTask)).state).toBe("QUEUED");
      body(await ap(P.admin).control("RESUME"), 200, AutopilotSettingsView);
    }, LONG);

    it("switching Autopilot OFF takes back the same tasks and says how many; a person's task is untouched", async () => {
      await ensureWorld();
      const sys = await systemMessage("om1");
      const mine = await bundle("op1");
      const myDraft = await seedSystemDraft(P, mine.company.id, { state: "APPROVED", approvedBy: P.reviewer.user.id });
      const myTask = await seedTask(P, { kind: "MESSAGE", companyId: mine.company.id, contactId: mine.contact.id, draftId: myDraft.id, textHash: sha256(myDraft.text), queuedBy: P.reviewer.user.id });
      const open = (await systemOpen()).map((t) => t.id);
      expect(open, "the case has a system task to take back").toContain(sys.task);
      const savedBefore = (await savedRows(P)).length;
      const off = await switchOff(P.admin);
      expect(off.enabled).toBe(false);
      for (const id of open) expect(await dbTask(h, P.org.id, id), `task ${id}`).toMatchObject({ state: "CANCELLED", result_code: "AUTOPILOT_STOPPED" });
      expect((await dbTask(h, P.org.id, myTask)).state, "a person's task is untouched").toBe("QUEUED");
      const last = (await savedRows(P)).at(-1)!;
      expect((await savedRows(P)).length - savedBefore).toBe(1);
      expect(last.details, "the audit row of the switch-off holds the count").toMatchObject({ changed: ["enabled"], enabled: false, tasks_cancelled: open.length });
      await ensureOn(P);
    }, LONG);

    it.skipIf(!!tickSkip)("after RESUME the next tick queues a released draft again, exactly once (a task a person cancelled is never put back)", async () => {
      await ensureWorld();
      const s = await systemMessage("rq1");
      // a draft the system released whose task a PERSON cancelled: the tick must leave it alone
      const person = await systemMessage("rq2");
      const byPerson = await lk(P.reviewer).cancel(person.task);
      expect(byPerson.status, `a Reviewer cancels the queued message: HTTP ${byPerson.status} ${byPerson.text.slice(0, 160)}`).toBe(200);
      expect(await dbTask(h, P.org.id, person.task)).toMatchObject({ state: "CANCELLED", result_code: "CANCELLED_BY_PERSON" });
      const paused = await ap(P.admin).control("PAUSE");
      expect(paused.status).toBe(200);
      expect(await dbTask(h, P.org.id, s.task), "the stop takes back the system's own task").toMatchObject({ state: "CANCELLED", result_code: "AUTOPILOT_STOPPED" });
      expect((await dbTask(h, P.org.id, person.task)).result_code, "and leaves the person's cancel as it was").toBe("CANCELLED_BY_PERSON");
      body(await ap(P.admin).control("RESUME"), 200, AutopilotSettingsView);

      const active = async (draftId: string) => (await dbTasks(h, P.org.id, `&draft_id=eq.${draftId}`)).filter((t) => t.state !== "CANCELLED");
      const { reached, passes } = await tickUntil(base(), async () => (await active(s.draft.id)).length >= 1, { tries: 6, delayMs: 1_200 });
      expect(reached, `the tick queued the released draft again (after ${passes} passes). Is the companion ready (LinkedIn on, not paused, no kill switch, a computer paired)?`).toBe(true);
      await runTick(base());
      await runTick(base());
      const all = await dbTasks(h, P.org.id, `&draft_id=eq.${s.draft.id}`);
      expect(all.length, "the old cancelled task and exactly ONE new one").toBe(2);
      const fresh = (await active(s.draft.id))[0]!;
      expect({ kind: fresh.kind, state: fresh.state, queuedBy: fresh.queued_by, hash: fresh.text_hash, version: fresh.draft_version, followUp: fresh.follow_up_days }).toEqual({ kind: "MESSAGE", state: "QUEUED", queuedBy: null, hash: sha256(s.draft.text), version: 1, followUp: null });
      expect((await dbTasks(h, P.org.id, `&draft_id=eq.${person.draft.id}`)).filter((t) => t.state !== "CANCELLED"), "a task a person cancelled is not queued again").toEqual([]);
    }, LONG);
  });

  // =================================================================================================================
  // No leaks
  // =================================================================================================================
  describe("leaks", () => {
    it("no answer or audit row of this file holds a user id key, a person's id, a contact's name or link, or any message text", async () => {
      const people = [A, B, P].flatMap((w) => [w.admin, w.reviewer, w.researcher].map((c) => c.user.id));
      const needles = [`Zqmark ${h.runId}`, `zq-${h.runId}`, "linkedin.com/in/", `Subject ${mark}`, `Is this ${mark} a good time`, "A note about your Leeds site", "Congratulations on opening your new Leeds warehouse", ...people];
      expect(seen.length, "the file collected answers to sweep").toBeGreaterThan(10);
      for (const text of seen) {
        const json = text ? (JSON.parse(text) as unknown) : null;
        expect(forbiddenKeys(json), "no key that names a person").toEqual([]);
        expect(leaksIn(text, needles), `an answer holds a contact, a message or a person: ${text.slice(0, 160)}`).toEqual([]);
      }
      for (const w of [A, B, P]) {
        const audit = await allAuditRows(h, w.org.id);
        const own = audit.filter((r) => r.action.startsWith("AUTOPILOT_") || r.action === "ROLE_DENIED");
        const ownNeedles = needles.filter((n) => !people.includes(n)); // an Admin's id is the ACTOR of a settings row, by design
        expect(leaksIn(own.map((r) => r.details), ownNeedles), "no contact, message or link in the details of an Autopilot audit row").toEqual([]);
        expect(JSON.stringify(own), "the phrase is in no audit row").not.toContain(AUTOPILOT_CONFIRMATION_PHRASE);
        for (const r of await autopilotAudit(h, w.org.id)) expect(forbiddenKeys(r.details), `details of ${r.action}`).toEqual([]);
      }
      // the settings row of A is still readable by an Admin and holds no phrase
      expect(JSON.stringify(await dbAutopilotSettings(h, A.org.id))).not.toContain(AUTOPILOT_CONFIRMATION_PHRASE);
      expect(setAutopilotRow).toBeDefined();
    }, LONG);
  });
});
