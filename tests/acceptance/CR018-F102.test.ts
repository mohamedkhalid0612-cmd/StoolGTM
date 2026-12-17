/**
 * CR-018 phase F1, part 2 (WS-QA): the Autopilot PIPELINE end to end on the real app with the mock AI and a fake companion (project-docs/cr018-kickoff.md; lib/server/autopilot-tick-service.ts). WRITTEN,
 * NOT RUN by its author: the coordinator runs it after the two migrations are applied and the app is rebuilt and restarted. It never starts, stops or touches a server.
 *
 * NEEDS (the skip prints which is missing; every case here needs a working tick, so without the secret the WHOLE file skips):
 *   - the three Supabase variables (loaded by node from .env);
 *   - APP_BASE_URL = the MOCK-AI app on 3057, started with   STOOL_ALLOW_DEV_PROVIDERS=1 AI_PROVIDER=mock RUN_DISPATCHER=inprocess AUTOPILOT_TICK_SECRET=<at least 16 characters>   (DISCOVERY_PROVIDER=mock
 *     optional: no case here starts a search), and M5_READY=1;
 *   - AUTOPILOT_TICK_SECRET in THIS process: the SAME value as the server's. It is read at the moment of a call, goes into one request header and is never printed, logged or stored.
 *   AUTOPILOT_TICK=inprocess is NOT needed and should not be set: the tests call POST /api/autopilot/tick themselves, one pass at a time.
 * Run one file at a time:   node node_modules/vitest/vitest.mjs run tests/acceptance/CR018-F102.test.ts --no-file-parallelism
 *
 * THE TICK IS GLOBAL: one call works for EVERY organization on the database whose Autopilot is on and not paused (a few at most: this file's three, and any left by another run). Every assertion here is
 * about this file's own organizations and drafts; the counts a tick answers with are only checked for their shape.
 *
 * WHAT IT PROVES (W1 = the pipeline organization, W2 = the daily company number, W3 = the LinkedIn settings that stop a release):
 *   the pipeline    a researched company with a saved, connected contact and NO draft: the tick writes the first draft (no person asked: requested_by empty), the reader score comes, the gate releases it (approved_via
 *                   autopilot, no approver, a time, state APPROVED, RELEASED decision, one audit row with no actor and the system mark) and the SAME pass queues the message for the companion (queued_by empty, the text
 *                   hash of that exact version); a fake companion claims it and reports DELIVERED: the draft is EXPORTED, one companion outreach row exists, and no draft anywhere is in a SENT state;
 *   both branches   a version that still has rewrites left and a band that is too low is WRITTEN AGAIN and never held; with the rewrites used up it is HELD (BAND_TOO_LOW and REWRITES_USED, with its band and
 *                   score); a Medium score is held under a High bar and released the moment an Admin lowers the bar, the Low one stays held;
 *   what stops it   Germany, a suppressed company, a company on hold, no saved contact, a failed check, a draft a person asked for (never released, no decision), a draft that needs a person (never touched), Autopilot
 *                   paused, the LinkedIn kill switch, LinkedIn paused, a daily cap of 0: each holds or leaves the draft alone for exactly its reason(s), never approves, never queues, and releases once the cause is gone;
 *   no follow-ups   nothing is requested automatically without a clean recent read of the conversation (Read replies is off here and no read is on record), even for a first message delivered ten days ago;
 *   one only        three ticks at the same moment release one draft once (one decision, one audit row, one task, one count);
 *   the day's cap   companies_per_day 1 writes ONE draft of two and counts it; raising it writes the other;
 *   agreement       the status, the held list and the counters equal what the tables say; nothing an answer or an audit row says holds a contact's name or link or any message text.
 *
 * ASSUMPTIONS (an unverifiable one is a TEST fault if a case fails on it; the message names it):
 *   - the mock reader score of the mock AI's clean draft is High (ratings 4, 5, 5, 4 from every reader: overall 88), so the first draft of a mock organization is released under the High bar;
 *   - versions 1 and 2 of a chain may be seeded as EDITED with the newest as DRAFT_READY (the way a run with rewrites leaves them);
 *   - a delivered message of a draft queued by the system has an outreach row whose sent_by is empty, and follow_up_on empty (the system queues with no follow-up days);
 *   - the first tick after a draft is written cannot release it (its reader score is still being written) and a draft that only waits for its score is neither held nor audited (it waits 30 minutes).
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { AUTOPILOT_HOLD_REASONS, AutopilotHeldList, AutopilotStatus, AutopilotTickResult } from "../../lib/contracts/autopilot";
import { ClaimResponse } from "../../lib/contracts/linkedin";
import { announceSkip, appBase, live } from "../support/env";
import {
  DAY, HOUR, MINUTE, SECOND, body, dbOutreach, dbTask, dbTasks, draftTextOf, enable, forceClaim, leakCounts, leaksIn, lk, localParts, makeLight, pairDevice, runZone, seedContact, seedDevice,
  seedTask, setCompanyStatus, sha256, sleep, waitForGap, type FakeCompanion, type Leaks, type M5World, type SeededContact,
} from "../support/cr016-live";
import { addDaysIso, utcToday } from "../support/cr015";
import {
  ap, autopilotAudit, cr018SkipReason, dayIn, dbAutopilotSettings, dbCountAll, dbCounters, dbDecision, dbDecisions, dbDraftFull, dbDraftsByCompany, forbiddenKeys, retune, runTick, seedPersona, seedSystemChain,
  seedSystemDraft, switchOn, tickSkipReason, tickUntil, type SeedBand, type SeededDraft,
} from "../support/cr018-live";
import { getCompanyDrafts, getDraft, makeM5World, seedCompany, seedScenario } from "../support/m5";
import { createHarness, type Harness } from "../support/supabase";

const gate = cr018SkipReason(true) ?? tickSkipReason();
announceSkip("CR018-F102 (the Autopilot pipeline: needs the app, M5_READY=1 and AUTOPILOT_TICK_SECRET)", gate);

const LONG = 900_000;
type Audit = Awaited<ReturnType<Harness["auditEvents"]>>[number];
const detailsOf = (r: Audit): Record<string, unknown> => (r.details ?? {}) as Record<string, unknown>;
const inContractOrder = (reasons: readonly string[]): string[] => AUTOPILOT_HOLD_REASONS.filter((r) => reasons.includes(r));

describe.skipIf(!!gate)("CR-018 F1 (part 2): the Autopilot pipeline (real app, mock AI, fake companion)", () => {
  let h: Harness;
  let W1: M5World; // the pipeline: an offer, LinkedIn on, one computer, Autopilot on
  let W2: M5World; // the daily company number: an offer, Autopilot on, no LinkedIn
  let W3: M5World; // the LinkedIn settings that stop a release: no offer, LinkedIn on, one computer
  let companion: FakeCompanion;
  let zone = "";
  let before: Leaks;
  /** Everything an answer or an audit row of this file must never hold: a contact's name, slug and link, and the text of every draft. */
  const needles: string[] = ["Zqmark", "linkedin.com/in/", "A note about your Leeds site", "Leeds warehouse"];
  /** Every Autopilot answer of this file (status, held list, tick counts), for the final sweep. */
  const seen: string[] = [];
  const base = (): string => appBase!;
  const org = (w: M5World): string => w.org.id;
  const note = (v: unknown): void => {
    seen.push(typeof v === "string" ? v : JSON.stringify(v));
  };

  const statusOf = async (w: M5World, c = w.admin) => {
    const res = await ap(c).status();
    note(res.text);
    return body(res, 200, AutopilotStatus);
  };
  const heldOf = async (w: M5World, query = "") => {
    const res = await ap(w.reviewer).held(query);
    note(res.text);
    return body(res, 200, AutopilotHeldList);
  };
  const tick = async () => {
    const r = await runTick(base());
    note(r);
    return r;
  };
  const settle = (): Promise<void> => sleep(6 * SECOND); // a companion call can start a background pass of its own (at most one a minute): let it end before the next case seeds

  const auditOf = async (w: M5World, action: string, targetId?: string): Promise<Audit[]> => (await h.auditEvents(org(w), action)).filter((r) => targetId === undefined || r.target_id === targetId);
  const ownAudit = async (w: M5World, action: string, targetId: string): Promise<Audit[]> => (await autopilotAudit(h, org(w))).filter((r) => r.action === action && r.target_id === targetId) as Audit[];
  const tasksOf = (w: M5World, draftId: string) => dbTasks(h, org(w), `&draft_id=eq.${draftId}`);
  const sentDrafts = async (w: M5World): Promise<number> => (await h.readAdmin("drafts", `select=id&org_id=eq.${org(w)}&state=eq.SENT`)).length;

  /** A draft the SYSTEM wrote, waiting for its decision: its company, its text, its reader score and a saved, connected contact (each optional), reached through the guarded seeding only. */
  interface Scene { companyId: string; companyName: string; draft: SeededDraft; contact: SeededContact | null }
  let seq = 0;
  async function scene(
    w: M5World,
    tag: string,
    o: { country?: string; band?: SeedBand | null; contact?: boolean; version?: number; requestedBy?: string | null; state?: "DRAFT_READY" | "NEEDS_RESOLUTION" } = {},
  ): Promise<Scene> {
    seq += 1;
    const company = await seedCompany(w, { name: `F102 ${tag} ${seq}`, country: o.country });
    const draft = o.version && o.version > 1 ? await seedSystemChain(w, company.id, o.version) : await seedSystemDraft(w, company.id, { requestedBy: o.requestedBy, state: o.state });
    needles.push(draft.text);
    const state = o.state ?? "DRAFT_READY";
    if (o.band !== null && state === "DRAFT_READY") await seedPersona(h, org(w), draft, o.band ?? "HIGH");
    const contact = o.contact === false ? null : await seedContact(w, company.id, `${tag}${seq}`, { state: "CONNECTED", changedAgoMs: 3 * DAY });
    if (contact) needles.push(contact.name, contact.slug, contact.url);
    return { companyId: company.id, companyName: company.name, draft, contact };
  }
  /** Runs the tick until the draft has a decision (of the kind asked for, when given). */
  async function decided(w: M5World, draftId: string, want?: "RELEASED" | "HELD", tries = 8): Promise<boolean> {
    const r = await tickUntil(base(), async () => {
      const d = await dbDecision(h, org(w), draftId);
      return d !== null && (want === undefined || d.decision === want);
    }, { tries, delayMs: 1_500 });
    return r.reached;
  }
  /** The draft is exactly as it was written: waiting, no approval of any kind, and nothing queued for it. */
  async function expectWaiting(w: M5World, s: Scene, why: string): Promise<void> {
    const row = await dbDraftFull(h, org(w), s.draft.id);
    expect([row.state, row.approved_via, row.approved_by, row.approved_at], `${why}: the draft is still waiting, with no approval`).toEqual(["DRAFT_READY", null, null, null]);
    expect(await tasksOf(w, s.draft.id), `${why}: nothing is queued for it`).toEqual([]);
  }
  /** HELD for exactly these reasons: one decision, one audit row (however many ticks), nothing approved or queued. */
  async function expectHeld(w: M5World, s: Scene, reasons: readonly string[], why: string, o: { band?: string | null; overall?: number | null } = {}): Promise<void> {
    expect(await decided(w, s.draft.id, "HELD"), `${why}: the tick records a HELD decision (is the draft visible to the gate: requested_by empty, DRAFT_READY?)`).toBe(true);
    await tick();
    await tick();
    const d = (await dbDecision(h, org(w), s.draft.id))!;
    expect([d.decision, inContractOrder(d.reasons), d.draft_kind], `${why}: decision, reasons, kind`).toEqual(["HELD", inContractOrder(reasons), "FIRST"]);
    expect(d.first_held_at, `${why}: a first-held time`).not.toBeNull();
    // the score is compared only when the case names one (a High band is any overall from 75 up: the mock readers' own number is not the case's business)
    if (o.band !== undefined) expect(o.overall !== undefined ? [d.band, d.overall] : [d.band], `${why}: band and score as the readers rated`).toEqual(o.overall !== undefined ? [o.band, o.overall] : [o.band]);
    const row = await dbDraftFull(h, org(w), s.draft.id);
    expect([row.state, row.approved_via, row.approved_by, row.approved_at], `${why}: never approved`).toEqual(["DRAFT_READY", null, null, null]);
    expect(await tasksOf(w, s.draft.id), `${why}: nothing queued`).toEqual([]);
    const held = await ownAudit(w, "AUTOPILOT_DRAFT_HELD", s.draft.id);
    expect(held, `${why}: ONE audit row for this reason set, however many ticks looked at it`).toHaveLength(1);
    expect(held[0]).toMatchObject({ actor: null, target_type: "draft" });
    expect(held[0]!.details, `${why}: the audit row holds ids, the version, the kind and the codes`).toEqual({ company_id: s.companyId, version: s.draft.version, kind: "FIRST", reasons: inContractOrder(reasons), actor_kind: "autopilot" });
    expect(await ownAudit(w, "AUTOPILOT_DRAFT_RELEASED", s.draft.id), `${why}: no release`).toEqual([]);
  }
  /** RELEASED: the decision, the approval by the system, one audit row, and the task the companion will claim. */
  async function expectReleased(w: M5World, s: Scene, why: string, o: { band?: string; overall?: number } = {}): Promise<{ taskId: string }> {
    const d = (await dbDecision(h, org(w), s.draft.id))!;
    expect([d.decision, d.reasons, d.first_held_at, d.draft_kind], `${why}: a RELEASED decision`).toEqual(["RELEASED", [], null, "FIRST"]);
    // the score is compared only when the case names one (a High band is any overall from 75 up)
    if (o.band) expect(o.overall !== undefined ? [d.band, d.overall] : [d.band], `${why}: the band and score it was released on`).toEqual(o.overall !== undefined ? [o.band, o.overall] : [o.band]);
    const row = await dbDraftFull(h, org(w), s.draft.id);
    expect([row.state, row.approved_via, row.approved_by, row.requested_by, row.consent_confirmed_by], `${why}: approved by the system and by nobody else`).toEqual(["APPROVED", "autopilot", null, null, null]);
    expect(Date.parse(row.approved_at ?? ""), `${why}: an approval time`).toBeGreaterThan(0);
    const rel = await ownAudit(w, "AUTOPILOT_DRAFT_RELEASED", s.draft.id);
    expect(rel, `${why}: ONE release row`).toHaveLength(1);
    expect(rel[0]).toMatchObject({ actor: null, target_type: "draft" });
    expect(detailsOf(rel[0]!), `${why}: ids, version, kind, band and score only, and the system mark`).toEqual({ company_id: s.companyId, version: s.draft.version, kind: "FIRST", band: d.band, overall: d.overall, actor_kind: "autopilot" });
    const tasks = await tasksOf(w, s.draft.id);
    expect(tasks, `${why}: exactly ONE task`).toHaveLength(1);
    const t = tasks[0]!;
    expect({ kind: t.kind, state: t.state, queuedBy: t.queued_by, hash: t.text_hash, version: t.draft_version, followUp: t.follow_up_days, company: t.company_id, contact: t.contact_id }, `${why}: the message is queued by nobody, for this exact text`).toEqual({
      kind: "MESSAGE", state: "QUEUED", queuedBy: null, hash: sha256(s.draft.text), version: s.draft.version, followUp: null, company: s.companyId, contact: s.contact?.id,
    });
    return { taskId: t.id };
  }

  beforeAll(async () => {
    h = createHarness(live!, { appBase });
    before = await leakCounts(h);
    zone = runZone();
    W1 = await makeM5World(h, "ap2a");
    W2 = await makeM5World(h, "ap2b");
    W3 = await makeLight(h, "ap2c");
    // W1 and W3: LinkedIn on (the day-long window, no wait after an accept), one computer, Autopilot on with the High bar and no discovery
    await enable(W1.admin, zone, { message_wait_days_after_accept: 0 });
    companion = await pairDevice(W1.admin, base(), "QA computer F102 one");
    await switchOn(W1.admin, { discovery_runs_per_day: 0, companies_per_day: 5, follow_up_after_days: 5, min_band: "HIGH" });
    await enable(W3.admin, zone, { message_wait_days_after_accept: 0 });
    await pairDevice(W3.admin, base(), "QA computer F102 three");
    await switchOn(W3.admin, { discovery_runs_per_day: 0, companies_per_day: 5, follow_up_after_days: 5, min_band: "HIGH" });
  }, LONG);

  afterAll(async () => {
    await h?.cleanup();
    if (before) expect(await leakCounts(h), "this file leaves no organization, task, contact or computer behind").toEqual(before);
  }, LONG);

  // =================================================================================================================
  // W1: the pipeline
  // =================================================================================================================
  describe("W1: the pipeline, end to end", () => {
    let c1: { companyId: string; draftId: string; taskId: string; text: string; contactId: string } | null = null;

    it("premises: Autopilot is RUNNING (on, LinkedIn on, a computer paired), nothing has happened yet, and the tick answers with counts", async () => {
      const s = await statusOf(W1);
      expect(s, "RUNNING with nothing blocking it").toMatchObject({ state: "RUNNING", blocked_by: [], held_total: 0, waiting_for_contact: 0 });
      expect(Object.values(s.today).every((n) => n === 0), "no number yet").toBe(true);
      const r = await tick();
      expect(Object.keys(r).sort(), "exactly the contract's count fields").toEqual(Object.keys(AutopilotTickResult.shape).sort());
      expect(await dbDecisions(h, org(W1)), "an organization with nothing to do records nothing").toEqual([]);
    }, LONG);

    it("C1. a researched company with a connected contact and NO draft: the tick writes the first draft, the reader score comes, the gate releases it and the same pass queues the message", async () => {
      const sc = await seedScenario(W1, { name: "F102 pipeline company", country: "GB" });
      const contact = await seedContact(W1, sc.companyId, "c1", { state: "CONNECTED", changedAgoMs: 3 * DAY });
      needles.push(contact.name, contact.slug, contact.url);
      expect(await dbDraftsByCompany(h, org(W1), sc.companyId), "no draft yet").toEqual([]);
      expect((await statusOf(W1)).waiting_for_contact, "a company with a contact is not waiting for one").toBe(0);

      const { reached, passes } = await tickUntil(base(), async () => (await dbTasks(h, org(W1), `&company_id=eq.${sc.companyId}`)).length > 0, { tries: 12, delayMs: 2_000 });
      expect(reached, `after ${passes} passes a message is queued. If the draft was written but held: the mock reader score of the clean draft is assumed to be High (premise); if no draft was written: is the app started with AI_PROVIDER=mock and a selected offer?`).toBe(true);

      const drafts = await dbDraftsByCompany(h, org(W1), sc.companyId);
      expect(drafts.map((d) => d.version), "ONE draft, version 1 (a mock score below the bar would have caused a rewrite: premise)").toEqual([1]);
      const d = drafts[0]!;
      const text = await draftTextOf(h, org(W1), d.id);
      needles.push(text);
      expect(d.requested_by, "no person asked for it: the system did").toBeNull();
      expect(d.validator_result?.passed, "the checks passed").toBe(true);
      const draft: SeededDraft = { id: d.id, companyId: sc.companyId, version: 1, subject: d.subject ?? "", text };
      expect(await ownAudit(W1, "AUTOPILOT_DRAFT_HELD", d.id), "a draft that only waited for its reader score was never shown as held").toEqual([]);
      const { taskId } = await expectReleased(W1, { companyId: sc.companyId, companyName: sc.name, draft, contact }, "C1", { band: "HIGH" });
      c1 = { companyId: sc.companyId, draftId: d.id, taskId, text, contactId: contact.id };

      // everything the system did here says so in the audit log: no actor, the system mark
      const requested = (await auditOf(W1, "DRAFT_REQUESTED")).filter((r) => r.target_id === sc.companyId);
      expect(requested.map((r) => [r.actor, detailsOf(r).actor_kind]), "the first draft was asked for by the system").toEqual([[null, "autopilot"]]);
      const queued = (await auditOf(W1, "LINKEDIN_TASK_QUEUED")).filter((r) => r.target_id === taskId);
      expect(queued.map((r) => [r.actor, detailsOf(r).actor_kind]), "the task was queued by the system").toEqual([[null, "autopilot"]]);

      // the numbers of the day
      expect([await dbCountAll(h, org(W1), "drafts_written"), await dbCountAll(h, org(W1), "released"), await dbCountAll(h, org(W1), "queued"), await dbCountAll(h, org(W1), "held")], "written, released, queued, held").toEqual([1, 1, 1, 0]);
      const s = await statusOf(W1);
      expect(s.state).toBe("RUNNING");
      expect(s.held_total, "nothing is held").toBe(0);
      const rowsToday = await dbCounters(h, org(W1), `&day=eq.${dayIn(zone)}`);
      const fromTables = Object.fromEntries(Object.keys(s.today).map((m) => [m, rowsToday.find((r) => r.metric === m)?.count ?? 0]));
      expect(s.today, "today's numbers are the counters of the organization's LinkedIn day").toEqual(fromTables);
      expect((await heldOf(W1)).total).toBe(0);

      // the draft as a person sees it: approved by the Autopilot, a time, and the history says so too
      const view = await getDraft(W1.reviewer, d.id);
      expect([view.state, view.approved_via, view.requested_by_you], "the screen says the system approved it").toEqual(["APPROVED", "autopilot", false]);
      expect(view.approved_at).not.toBeNull();
      const history = await getCompanyDrafts(W1.reviewer, sc.companyId);
      expect(history.drafts.map((x) => [x.version, x.state, x.approved_via])).toEqual([[1, "APPROVED", "autopilot"]]);
      // more passes change nothing
      await tick();
      await tick();
      expect(await tasksOf(W1, d.id), "still ONE task").toHaveLength(1);
      expect(await ownAudit(W1, "AUTOPILOT_DRAFT_RELEASED", d.id)).toHaveLength(1);
    }, LONG);

    it("C2. the fake companion claims the message and reports DELIVERED: the task is COMPLETED, the draft is EXPORTED, ONE companion outreach row exists, and no draft is in a SENT state", async () => {
      expect(c1, "C1 ran").not.toBeNull();
      const k = c1!;
      await waitForGap(h, org(W1), 2);
      const raw = await companion.claimRaw();
      const claim = body(raw, 200, ClaimResponse);
      expect(claim.task, `a message was handed out (reason: ${claim.reason})`).not.toBeNull();
      const task = claim.task!;
      expect(task.kind).toBe("MESSAGE");
      expect(task.task_id, "the task the tick queued").toBe(k.taskId);
      if (task.kind === "MESSAGE") {
        expect(task.text_hash, "the hash of exactly the approved text").toBe(sha256(k.text));
        expect(task.text, "the approved text").toBe(k.text);
      }
      expect(leaksIn(raw.text, [needles[0]!]), "the companion is never sent the contact's name").toEqual([]);
      expect(await dbTask(h, org(W1), k.taskId)).toMatchObject({ state: "CLAIMED", queued_by: null, device_id: companion.deviceId });

      const done = await companion.done(k.taskId, "DELIVERED", sha256(k.text));
      expect(done.status, done.text).toBe(200);
      const finished = await dbTask(h, org(W1), k.taskId);
      expect(finished).toMatchObject({ state: "COMPLETED", result_code: "DELIVERED", queued_by: null });
      expect(finished.finished_at).not.toBeNull();
      expect((await dbDraftFull(h, org(W1), k.draftId)).state, "the draft left the product the way a copied one does").toBe("EXPORTED");
      expect((await dbDraftFull(h, org(W1), k.draftId)).approved_via, "and still says the system approved it").toBe("autopilot");

      const outreach = await dbOutreach(h, org(W1));
      expect(outreach, "exactly ONE sent message").toHaveLength(1);
      const sentOn = localParts(zone, new Date(finished.finished_at as string)).date;
      expect(outreach[0], "a companion record with no follow-up days (the system queues none)").toMatchObject({ draft_id: k.draftId, company_id: k.companyId, channel: "linkedin", source: "companion", sent_on: sentOn, follow_up_on: null });
      expect(outreach[0]!.sent_by, "nobody is recorded as the sender: the system queued it (ASSUMPTION: the record may be empty)").toBeNull();
      expect(await sentDrafts(W1), "the product never says SENT").toBe(0);
      expect((await getDraft(W1.reviewer, k.draftId)).state).toBe("EXPORTED");

      await settle();
      const tasksBefore = (await dbTasks(h, org(W1))).length;
      await tick();
      await tick();
      expect((await dbTasks(h, org(W1))).length, "a delivered draft is not queued again").toBe(tasksBefore);
      expect((await dbOutreach(h, org(W1))).length).toBe(1);
      expect(await dbCountAll(h, org(W1), "released"), "and not released again").toBe(1);
    }, LONG);

    it("B0. a low band with rewrites left is WRITTEN AGAIN and never held: the first version is replaced, the new one is the system's too and goes on to be released", async () => {
      const sc = await seedScenario(W1, { name: "F102 rewrite company", country: "GB", draft: {} });
      const v1Text = await draftTextOf(h, org(W1), sc.draftId!);
      needles.push(v1Text);
      await seedPersona(h, org(W1), { id: sc.draftId!, version: 1 }, "LOW");
      const contact = await seedContact(W1, sc.companyId, "b0", { state: "CONNECTED", changedAgoMs: 3 * DAY });
      needles.push(contact.name, contact.slug, contact.url);
      const writtenBefore = await dbCountAll(h, org(W1), "drafts_written");

      const wrote = await tickUntil(base(), async () => (await dbDraftsByCompany(h, org(W1), sc.companyId)).length >= 2, { tries: 6, delayMs: 1_500 });
      expect(wrote.reached, "a second version was written (a Low band with nothing else wrong is the one case a rewrite answers)").toBe(true);
      const chain = await dbDraftsByCompany(h, org(W1), sc.companyId);
      expect(chain.map((d) => [d.version, d.requested_by]), "version 2 is the system's").toEqual([[1, null], [2, null]]);
      expect(chain[0]!.state, "version 1 is replaced").toBe("EDITED");
      expect(await dbDecision(h, org(W1), sc.draftId!), "a draft that is rewritten is never recorded as held").toBeNull();
      expect(await ownAudit(W1, "AUTOPILOT_DRAFT_HELD", sc.draftId!)).toEqual([]);
      expect(await dbCountAll(h, org(W1), "drafts_written"), "the rewrite is one of the day's drafts").toBe(writtenBefore + 1);

      const v2 = chain[1]!;
      const released = await decided(W1, v2.id, "RELEASED", 10);
      expect(released, "the new version is scored and released (premise: the mock reader score of the clean draft is High)").toBe(true);
      expect((await dbDraftFull(h, org(W1), v2.id)).approved_via).toBe("autopilot");
      expect((await dbDraftFull(h, org(W1), sc.draftId!)).state, "the replaced version stays replaced").toBe("EDITED");
      expect((await tasksOf(W1, v2.id)).map((t) => [t.kind, t.state, t.queued_by]), "the new version is queued").toEqual([["MESSAGE", "QUEUED", null]]);
      expect(await tasksOf(W1, sc.draftId!), "the old version never is").toEqual([]);
    }, LONG);

    it("B1. a Low band with the rewrites used up (version 3) is HELD for BAND_TOO_LOW and REWRITES_USED, with its band and score; it is shown in the status and the held list and never written again", async () => {
      const s = await scene(W1, "low", { version: 3, band: "LOW" });
      const heldBefore = (await statusOf(W1)).held_total;
      await expectHeld(W1, s, ["BAND_TOO_LOW", "REWRITES_USED"], "Low at version 3", { band: "LOW", overall: 50 });
      expect((await dbDraftsByCompany(h, org(W1), s.companyId)).map((d) => d.version), "no fourth version was written").toEqual([1, 2, 3]);
      expect((await statusOf(W1)).held_total, "the status counts it").toBe(heldBefore + 1);
      const list = await heldOf(W1);
      const item = list.items.find((i) => i.draft_id === s.draft.id);
      expect(item, "the held list shows it").toBeDefined();
      expect([item!.reasons, item!.band, item!.overall, item!.draft_kind, item!.company.name]).toEqual([["BAND_TOO_LOW", "REWRITES_USED"], "LOW", 50, "FIRST", s.companyName]);
      expect(await dbCountAll(h, org(W1), "held"), "counted once").toBe(await countHeldRows(W1));
    }, LONG);

    it("B2. a Medium band is held under the High bar and RELEASED the moment an Admin lowers the bar to Medium; the Low draft stays held; then the bar goes back", async () => {
      const medium = await scene(W1, "medium", { version: 3, band: "MEDIUM" });
      const low = (await dbDecisions(h, org(W1), "&band=eq.LOW"))[0];
      expect(low, "the Low draft of B1 is held").toBeDefined();
      await expectHeld(W1, medium, ["BAND_TOO_LOW", "REWRITES_USED"], "Medium under High", { band: "MEDIUM", overall: 63 });
      await retune(W1.admin, { min_band: "MEDIUM" });
      expect(await decided(W1, medium.draft.id, "RELEASED", 8), "released under the Medium bar").toBe(true);
      await expectReleased(W1, medium, "Medium under Medium", { band: "MEDIUM", overall: 63 });
      expect(await dbDecision(h, org(W1), low!.draft_id), "the Low draft is still held, exactly as it was").toEqual(low);
      expect((await dbDraftFull(h, org(W1), low!.draft_id)).state).toBe("DRAFT_READY");
      await retune(W1.admin, { min_band: "HIGH" });
      expect((await statusOf(W1)).state).toBe("RUNNING");
    }, LONG);

    it("N1. a company in Germany is held for CONSENT_NEEDED and never approved", async () => {
      const s = await scene(W1, "germany", { country: "DE" });
      await expectHeld(W1, s, ["CONSENT_NEEDED"], "Germany", { band: "HIGH" });
    }, LONG);

    it("N2. a suppressed company and a company on hold are held for COMPANY_NOT_ALLOWED and never approved", async () => {
      const sup = await scene(W1, "suppressed");
      await setCompanyStatus(W1, sup.companyId, "SUPPRESSED");
      const hold = await scene(W1, "onhold");
      await setCompanyStatus(W1, hold.companyId, "ON_HOLD");
      await expectHeld(W1, sup, ["COMPANY_NOT_ALLOWED"], "suppressed", { band: "HIGH" });
      await expectHeld(W1, hold, ["COMPANY_NOT_ALLOWED"], "on hold", { band: "HIGH" });
    }, LONG);

    it("N3. a draft with no saved contact is held for NO_CONTACT; when a contact is saved it is released and queued", async () => {
      const s = await scene(W1, "nocontact", { contact: false });
      await expectHeld(W1, s, ["NO_CONTACT"], "no contact", { band: "HIGH" });
      const contact = await seedContact(W1, s.companyId, "nc", { state: "CONNECTED", changedAgoMs: 3 * DAY });
      needles.push(contact.name, contact.slug, contact.url);
      expect(await decided(W1, s.draft.id, "RELEASED", 8), "a held draft is looked at again and released once its contact exists").toBe(true);
      await expectReleased(W1, { ...s, contact }, "after the contact was saved");
    }, LONG);

    it("N4. a company with no draft and no contact is COUNTED as waiting for a contact and gets no draft; when its contact is saved the next tick writes the first draft", async () => {
      const waitingBefore = (await statusOf(W1)).waiting_for_contact;
      const company = await seedScenario(W1, { name: "F102 waiting company", country: "GB" });
      const companyId = company.companyId;
      expect((await statusOf(W1)).waiting_for_contact - waitingBefore, "counted").toBe(1);
      const writtenBefore = await dbCountAll(h, org(W1), "drafts_written");
      await tick();
      await tick();
      expect(await dbDraftsByCompany(h, org(W1), companyId), "no draft was written").toEqual([]);
      expect(await dbCountAll(h, org(W1), "drafts_written"), "and none was counted").toBe(writtenBefore);
      expect((await statusOf(W1)).waiting_for_contact - waitingBefore).toBe(1);
      const contact = await seedContact(W1, companyId, "nw", { state: "CONNECTED", changedAgoMs: 3 * DAY });
      needles.push(contact.name, contact.slug, contact.url);
      const r = await tickUntil(base(), async () => (await dbDraftsByCompany(h, org(W1), companyId)).length > 0, { tries: 6, delayMs: 1_500 });
      expect(r.reached, "the contact arrived: the next tick writes the draft").toBe(true);
      expect((await dbDraftsByCompany(h, org(W1), companyId))[0]!.requested_by).toBeNull();
      expect((await statusOf(W1)).waiting_for_contact, "no longer waiting").toBe(waitingBefore);
    }, LONG);

    it("N5. a draft a person asked for is never released and gets no decision; a draft that needs a person (failed checks) is never touched; a draft whose checks fail is held for CHECKS_NOT_PASSED", async () => {
      const asked = await scene(W1, "asked", { requestedBy: W1.reviewer.user.id });
      const needs = await scene(W1, "needs", { state: "NEEDS_RESOLUTION" });
      const failing = await scene(W1, "failing");
      const patched = await h.service("PATCH", `/drafts?org_id=eq.${org(W1)}&id=eq.${failing.draft.id}`, { validator_result: { passed: false, failures: [{ rule: "V3", segment: 0, message: "QA seeded failure" }] } }, "return=representation");
      await tick();
      await tick();
      for (const [s, label] of [[asked, "asked for by a person"], [needs, "needs a person"]] as [Scene, string][]) {
        expect(await dbDecision(h, org(W1), s.draft.id), `${label}: no decision at all`).toBeNull();
        expect(await tasksOf(W1, s.draft.id), `${label}: nothing queued`).toEqual([]);
        expect(await ownAudit(W1, "AUTOPILOT_DRAFT_HELD", s.draft.id), `${label}: no audit row`).toEqual([]);
        expect(await ownAudit(W1, "AUTOPILOT_DRAFT_RELEASED", s.draft.id), `${label}: no release`).toEqual([]);
      }
      expect(await expectUnchangedState(asked, "DRAFT_READY"), "asked for by a person: still waiting").toBe(true);
      expect(await expectUnchangedState(needs, "NEEDS_RESOLUTION"), "needs a person: still where it was").toBe(true);
      expect((await dbDraftFull(h, org(W1), asked.draft.id)).requested_by, "and still the person's").toBe(W1.reviewer.user.id);
      if (patched.status >= 300) {
        // the database already refuses a waiting draft whose checks failed: there is nothing for the gate to hold
        expect(patched.text, "the refusal is the database's own rule").toMatch(/validator result says passed/);
      } else {
        await expectHeld(W1, failing, ["CHECKS_NOT_PASSED"], "checks failed", { band: "HIGH" });
      }
    }, LONG);

    it("N6. Autopilot PAUSED: a draft that could be released waits (no decision, no audit row, no tick row); after RESUME it is released", async () => {
      const s = await scene(W1, "paused");
      const tickRows = (await autopilotAudit(h, org(W1))).filter((r) => r.action === "AUTOPILOT_TICK").length;
      const pause = await ap(W1.admin).control("PAUSE");
      expect(pause.status, pause.text).toBe(200);
      expect((await statusOf(W1)).state).toBe("PAUSED");
      await tick();
      await tick();
      expect(await dbDecision(h, org(W1), s.draft.id), "paused: no decision").toBeNull();
      await expectWaiting(W1, s, "paused");
      expect((await autopilotAudit(h, org(W1))).filter((r) => r.action === "AUTOPILOT_TICK").length, "the organization is not visited while paused").toBe(tickRows);
      const resume = await ap(W1.admin).control("RESUME");
      expect(resume.status, resume.text).toBe(200);
      expect(await decided(W1, s.draft.id, "RELEASED", 8), "after RESUME the draft is released").toBe(true);
      await expectReleased(W1, s, "after RESUME");
    }, LONG);

    it("N7. NO follow-up is requested automatically without a clean recent read of the conversation (Read replies is off and no read is on record), even for a first message the companion delivered ten days ago", async () => {
      // an old delivery built the way the companion leaves it: an approved draft, a message task a computer holds, the draft exported, the outreach record of the companion
      const company = await seedCompany(W1, { name: "F102 old delivery", country: "GB" });
      const contact = await seedContact(W1, company.id, "od", { state: "CONNECTED", changedAgoMs: 12 * DAY });
      needles.push(contact.name, contact.slug, contact.url);
      const first = await seedSystemDraft(W1, company.id, { state: "APPROVED", approvedBy: W1.reviewer.user.id });
      needles.push(first.text);
      const deviceId = await seedDevice(W1, { label: "QA old delivery computer" });
      const taskId = await seedTask(W1, { kind: "MESSAGE", companyId: company.id, contactId: contact.id, draftId: first.id, textHash: sha256(first.text), queuedBy: W1.reviewer.user.id });
      await forceClaim(h, org(W1), taskId, deviceId, { claimedAgoMs: MINUTE, leaseInMs: HOUR });
      const exported = await h.service("PATCH", `/drafts?org_id=eq.${org(W1)}&id=eq.${first.id}`, { state: "EXPORTED", exported_at: new Date().toISOString() });
      expect(exported.status, `the draft is exported: HTTP ${exported.status} ${exported.text.slice(0, 160)}`).toBeLessThan(300);
      const sentOn = addDaysIso(utcToday(), -10);
      const sent = await h.service("POST", "/outreach_messages", { org_id: org(W1), company_id: company.id, draft_id: first.id, channel: "linkedin", sent_on: sentOn, sent_by: W1.reviewer.user.id, follow_up_on: null, source: "companion" }, "return=representation");
      expect(sent.status, `the outreach record is stored (the guard asks for a claimed message task of this draft): HTTP ${sent.status} ${sent.text.slice(0, 200)}`).toBeLessThan(300);

      const followBefore = await dbCountAll(h, org(W1), "follow_ups_requested");
      await tick();
      await tick();
      await tick();
      expect((await dbDraftsByCompany(h, org(W1), company.id)).map((d) => [d.version, d.sequence ?? 1]), "no follow-up draft exists: only the first message").toEqual([[1, 1]]);
      expect(await dbCountAll(h, org(W1), "follow_ups_requested"), "none was requested or counted").toBe(followBefore);
      expect((await dbDecisions(h, org(W1), "&draft_kind=eq.FOLLOW_UP")).length, "no follow-up decision").toBe(0);
      expect((await statusOf(W1)).today.follow_ups_requested, "the status says none").toBe(0);
    }, LONG);

    it("N8. three ticks at the same moment release one draft once: one decision, one audit row, one task, one count", async () => {
      const s = await scene(W1, "race");
      const before = { released: await dbCountAll(h, org(W1), "released"), queued: await dbCountAll(h, org(W1), "queued") };
      const answers = await Promise.all([runTick(base()), runTick(base()), runTick(base())]);
      for (const a of answers) note(a);
      expect(await decided(W1, s.draft.id, "RELEASED", 6), "the draft is released").toBe(true);
      await tick();
      await tick();
      await expectReleased(W1, s, "after three ticks at once");
      expect(await dbCountAll(h, org(W1), "released"), "counted once").toBe(before.released + 1);
      expect(await dbCountAll(h, org(W1), "queued"), "queued once").toBe(before.queued + 1);
      expect((await dbDecisions(h, org(W1), `&draft_id=eq.${s.draft.id}`)).length).toBe(1);
    }, LONG);

    it("agreement: the status, the held list and the counters say what the tables say; no audit row or answer holds a contact or a message", async () => {
      const decisions = await dbDecisions(h, org(W1));
      const drafts = await h.readAdmin<{ id: string; state: string }>("drafts", `select=id,state&org_id=eq.${org(W1)}`);
      const stateOf = new Map(drafts.map((d) => [d.id, d.state]));
      const waiting = decisions.filter((d) => d.decision === "HELD" && stateOf.get(d.draft_id) === "DRAFT_READY");
      expect(waiting.length, "the premise of this case: the Low, Germany, suppressed and on-hold drafts are held").toBeGreaterThanOrEqual(4);
      const status = await statusOf(W1);
      expect(status.held_total, "the status counts the held drafts that still wait").toBe(waiting.length);
      const list = await heldOf(W1, "?limit=50");
      expect(list.total).toBe(waiting.length);
      const want = [...waiting].sort((a, b) => Date.parse(a.first_held_at!) - Date.parse(b.first_held_at!) || (a.draft_id < b.draft_id ? -1 : 1));
      expect(list.items.map((i) => i.draft_id), "oldest first").toEqual(want.map((d) => d.draft_id));
      for (const [i, item] of list.items.entries()) expect([item.reasons, item.band, item.overall, item.draft_kind], `item ${i}`).toEqual([inContractOrder(want[i]!.reasons), want[i]!.band, want[i]!.overall, want[i]!.draft_kind]);
      const released = decisions.filter((d) => d.decision === "RELEASED");
      expect(released.length, "at least the pipeline's, the rewrite's, the Medium and the resumed ones were released").toBeGreaterThanOrEqual(5);
      for (const r of released) expect(list.items.some((i) => i.draft_id === r.draft_id), "a released draft is never listed").toBe(false);
      expect(await dbCountAll(h, org(W1), "released"), "the released count is the RELEASED decisions and the release audit rows").toBe(released.length);
      expect((await autopilotAudit(h, org(W1))).filter((r) => r.action === "AUTOPILOT_DRAFT_RELEASED").length).toBe(released.length);
      expect(await dbCountAll(h, org(W1), "held"), "the held count is the HELD audit rows").toBe((await autopilotAudit(h, org(W1))).filter((r) => r.action === "AUTOPILOT_DRAFT_HELD").length);
      const systemTasks = (await dbTasks(h, org(W1))).filter((t) => t.queued_by === null && (t.kind === "MESSAGE" || t.kind === "CONNECT"));
      expect(await dbCountAll(h, org(W1), "queued"), "the queued count is the system's tasks").toBe(systemTasks.length);
      expect(await sentDrafts(W1), "the product never says SENT").toBe(0);
      const ticks = (await autopilotAudit(h, org(W1))).filter((r) => r.action === "AUTOPILOT_TICK");
      expect(ticks.length, "passes that did something are summarised").toBeGreaterThan(0);
      const countKeys = new Set([...Object.keys(AutopilotTickResult.shape).filter((k) => k !== "organizations"), "failures", "tasks_cancelled", "actor_kind"]);
      for (const r of ticks) for (const k of Object.keys(r.details ?? {})) expect(countKeys.has(k), `a tick row holds counts only, not "${k}"`).toBe(true);
    }, LONG);
  });

  // =================================================================================================================
  // W2: the daily company number
  // =================================================================================================================
  describe("W2: companies_per_day", () => {
    it("with the number 1 the tick writes ONE draft of two researched companies with contacts and counts it; raising the number writes the other", async () => {
      await switchOn(W2.admin, { discovery_runs_per_day: 0, companies_per_day: 1, follow_up_after_days: 5, min_band: "HIGH" });
      const a = await seedScenario(W2, { name: "F102 cap one", country: "GB" });
      const b = await seedScenario(W2, { name: "F102 cap two", country: "GB" });
      for (const [i, c] of [a, b].entries()) {
        const contact = await seedContact(W2, c.companyId, `cap${i}`, { state: "CONNECTED", changedAgoMs: 3 * DAY });
        needles.push(contact.name, contact.slug, contact.url);
      }
      const count = async (): Promise<[number, number]> => [(await dbDraftsByCompany(h, org(W2), a.companyId)).length, (await dbDraftsByCompany(h, org(W2), b.companyId)).length];
      const first = await tickUntil(base(), async () => { const [x, y] = await count(); return x + y > 0; }, { tries: 6, delayMs: 1_500 });
      expect(first.reached, "a draft was written (is the app started with AI_PROVIDER=mock and a selected offer?)").toBe(true);
      await tick();
      await tick();
      const [x, y] = await count();
      expect(x + y, "ONE draft of two: the day's number is 1").toBe(1);
      expect(await dbCountAll(h, org(W2), "drafts_written"), "and it is counted").toBe(1);
      expect((await statusOf(W2)).today.drafts_written, "the status says so").toBe(1);
      expect((await dbAutopilotSettings(h, org(W2)))?.companies_per_day).toBe(1);

      await retune(W2.admin, { companies_per_day: 2 });
      const second = await tickUntil(base(), async () => { const [p, q] = await count(); return p > 0 && q > 0; }, { tries: 6, delayMs: 1_500 });
      expect(second.reached, "with the number 2 the other company gets its draft").toBe(true);
      expect(await dbCountAll(h, org(W2), "drafts_written")).toBe(2);
      const [p, q] = await count();
      expect([p, q], "one draft each").toEqual([1, 1]);
      for (const id of [a.companyId, b.companyId]) expect((await dbDraftsByCompany(h, org(W2), id))[0]!.requested_by, "both written by the system").toBeNull();
      await tick();
      expect(await dbCountAll(h, org(W2), "drafts_written"), "and no third").toBe(2);
    }, LONG);

    it.skip("discovery: companies_per_day also caps the companies a search CONFIRMS (needs a discovery provider and an ICP with industries and countries: left to the discovery suites; set discovery_runs_per_day above 0 to try it by hand)", () => {
      // intentionally empty: this file never starts a search
    });
  });

  // =================================================================================================================
  // W3: the LinkedIn settings that stop a release
  // =================================================================================================================
  describe("W3: LinkedIn kill switch, pause and the daily cap", () => {
    it("the LinkedIn kill switch: held for COMPANION_NOT_READY (status BLOCKED), nothing queued; after the switch is cleared the draft is released and queued", async () => {
      const kill = await lk(W3.admin).control("KILL");
      expect(kill.status, kill.text).toBe(200);
      const s = await scene(W3, "kill");
      expect((await statusOf(W3)), "the kill switch blocks Autopilot").toMatchObject({ state: "BLOCKED", blocked_by: ["LINKEDIN_KILL_SWITCH"] });
      await expectHeld(W3, s, ["COMPANION_NOT_READY"], "kill switch", { band: "HIGH" });
      expect((await heldOf(W3)).items.map((i) => i.reasons)).toContainEqual(["COMPANION_NOT_READY"]);
      const clear = await lk(W3.admin).control("CLEAR_KILL");
      expect(clear.status, clear.text).toBe(200);
      expect(await decided(W3, s.draft.id, "RELEASED", 8), "released once the companion is ready").toBe(true);
      await expectReleased(W3, s, "after the kill switch was cleared");
      expect((await statusOf(W3)).state).toBe("RUNNING");
    }, LONG);

    it("LinkedIn paused: held for COMPANION_NOT_READY; after the resume the draft is released", async () => {
      const pause = await lk(W3.admin).control("PAUSE");
      expect(pause.status, pause.text).toBe(200);
      const s = await scene(W3, "lipause");
      expect((await statusOf(W3)).blocked_by).toEqual(["LINKEDIN_PAUSED"]);
      await expectHeld(W3, s, ["COMPANION_NOT_READY"], "LinkedIn paused", { band: "HIGH" });
      const resume = await lk(W3.admin).control("RESUME");
      expect(resume.status, resume.text).toBe(200);
      expect(await decided(W3, s.draft.id, "RELEASED", 8), "released after the resume").toBe(true);
      await expectReleased(W3, s, "after the LinkedIn resume");
    }, LONG);

    it("a daily message cap of 0 holds a draft for LIMIT_REACHED (the day's released number stays 0); with room again it is released", async () => {
      await enable(W3.admin, zone, { message_wait_days_after_accept: 0, limits: { message_daily: 0 } });
      const releasedBefore = await dbCountAll(h, org(W3), "released");
      const s = await scene(W3, "cap0");
      await expectHeld(W3, s, ["LIMIT_REACHED"], "message_daily 0", { band: "HIGH" });
      expect(await dbCountAll(h, org(W3), "released"), "nothing was released: the cap is 0").toBe(releasedBefore);
      await enable(W3.admin, zone, { message_wait_days_after_accept: 0 });
      expect(await decided(W3, s.draft.id, "RELEASED", 8), "released once the cap leaves room").toBe(true);
      await expectReleased(W3, s, "after the cap was raised");
      expect(await dbCountAll(h, org(W3), "released"), "one more released").toBe(releasedBefore + 1);
    }, LONG);
  });

  // =================================================================================================================
  // Leaks
  // =================================================================================================================
  describe("leaks", () => {
    it("no Autopilot answer, audit row or decision holds a contact's name or link, a message's text or a user-id key", async () => {
      expect(seen.length, "answers were collected").toBeGreaterThan(20);
      for (const text of seen) {
        expect(leaksIn(text, needles), `an answer holds a contact or a message: ${text.slice(0, 160)}`).toEqual([]);
        expect(forbiddenKeys(JSON.parse(text) as unknown), "no key that names a person").toEqual([]);
      }
      for (const w of [W1, W2, W3]) {
        const rows = await autopilotAudit(h, org(w));
        expect(rows.length, "the organization has Autopilot audit rows").toBeGreaterThan(0);
        expect(leaksIn(rows, needles), "no contact or message in an Autopilot audit row").toEqual([]);
        for (const r of rows) expect(forbiddenKeys(r.details), `details of ${r.action}`).toEqual([]);
        // the system acted with no person: every release, hold and tick row has no actor and carries the system mark
        for (const r of rows.filter((x) => x.action !== "AUTOPILOT_SETTINGS_SAVED" && x.action !== "AUTOPILOT_PAUSED" && x.action !== "AUTOPILOT_RESUMED")) {
          expect([r.actor, (r.details as { actor_kind?: string }).actor_kind], `${r.action} was written by the system`).toEqual([null, "autopilot"]);
        }
        const decisions = await dbDecisions(h, org(w));
        expect(leaksIn(decisions, needles), "no contact or message in a decision").toEqual([]);
        expect(forbiddenKeys(decisions), "a decision names no person").toEqual([]);
        expect(await sentDrafts(w), "the product says SENT nowhere").toBe(0);
      }
    }, LONG);
  });

  // ---------------------------------------------------------------------------------------------------------------
  // helpers that need the worlds above
  // ---------------------------------------------------------------------------------------------------------------
  async function countHeldRows(w: M5World): Promise<number> {
    return (await autopilotAudit(h, org(w))).filter((r) => r.action === "AUTOPILOT_DRAFT_HELD").length;
  }
  async function expectUnchangedState(s: Scene, state: string): Promise<boolean> {
    return (await dbDraftFull(h, org(W1), s.draft.id)).state === state;
  }
});
