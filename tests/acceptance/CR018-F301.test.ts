/**
 * CR-018 phase F3 (WS-QA): READING REPLIES and the STOP WORDS on the real app with the mock AI and a fake companion (project-docs/cr018-kickoff.md decision A2; lib/server/autopilot-reply-read-step.ts,
 * reply-service.ts, lib/domain/reply-schedule.ts, lib/domain/reply-rules.ts, lib/ai/reply-classify-mock.ts). WRITTEN, NOT RUN by its author: the coordinator runs it after the 11 CR-018 migrations are
 * applied and the app is rebuilt and restarted. It never starts, stops or touches a server.
 *
 * NEEDS (the skip prints which is missing; every case needs a working tick, so without the secret the WHOLE file skips): the three Supabase variables; APP_BASE_URL = the MOCK-AI app on 3057 started with
 *   STOOL_ALLOW_DEV_PROVIDERS=1 AI_PROVIDER=mock RUN_DISPATCHER=inprocess AUTOPILOT_TICK_SECRET=<16+ characters>   and M5_READY=1; AUTOPILOT_TICK_SECRET in THIS process too (never printed).
 * Run one file at a time:   node node_modules/vitest/vitest.mjs run tests/acceptance/CR018-F301.test.ts --no-file-parallelism
 *
 * THE TICK IS GLOBAL: every assertion is about this file's own organization, contacts and replies; counters are read per organization as deltas.
 *
 * ONE WORLD (W3: an offer, LinkedIn on, one computer, Autopilot on with "read replies" on and "answer replies" OFF). Every case builds its own delivered message (`seedDelivered`: the way F102 N7 builds
 * one) with a made-up contact; before each case every queued read is cancelled and every researched company is put on hold, so a pass of one case never works on another's rows. The reply texts are
 * given to the product the way the companion gives them: a read the test's person queues (or the tick queues), a device "holds" it (one legal move) and the fake companion reports NEW_MESSAGES;
 * only S3 uses a real claim (so only one 2-minute gap is waited).
 *
 * CASES:
 *   R0  premises: running, the switches
 *   S1  which contacts the tick reads: 5 h after the delivery and not 3 h; again after 25 h and not 23 h; within 14 days (13 yes, 15 no); never a contact who asked to be left alone, a closed thread, a
 *       suppressed, on-hold, German or country-less company, a contact who already wrote back, a contact with a live read; one task, queued by the system, one audit row, the counter
 *   S2  switching "read replies" off takes back the system's queued reads (not a person's) and queues no more; on again queues
 *   S3  one real claim: the companion gets the profile link and the limit, no name; NO_NEW_MESSAGES stamps the read and stores nothing
 *   S4  NEW_MESSAGES: the reply is stored (time, 30 days of retention, the delivered message), classified, the outcome REPLIED is set by the system; audit rows with counts only, never the text
 *   S5  NO_NEW_MESSAGES and NO_THREAD store nothing, stamp the read time, change no outcome
 *   S6  the same text is stored once (whitespace does not make a new one); several texts keep their order; one audit row per read with the number of NEW texts
 *   S7  the classification of eight texts (interested, question, not now, not interested, meeting, unsure, price, legal, bot, special request, German) and the fixed hand-over words
 *   S8  UNSUBSCRIBE ("Please unsubscribe me from this."): reply CLOSED, contact do-not-contact, thread closed, company suppressed with the reason, queued tasks cancelled, no pause; a person cannot queue for the contact
 *   S8b two more stop wordings
 *   S9  a negated stop wording is not a stop: handed over for a person to read (UNCLEAR)
 *   S10 COMPLAINT: HANDED_OVER, contact stopped, company suppressed, Autopilot PAUSED with reason SAFETY, the system's queued tasks cancelled; it outranks UNSUBSCRIBE; resumed afterwards
 *   S11 INTERESTED with answering off: HANDED_OVER with ANSWERING_OFF, no answer written, nothing queued
 *   S12 retention: a text past its retention time is removed by a pass (class and state stay), a younger one is kept; the audit row holds a count only
 *   S13 follow-ups: only with "read replies" on AND a clean read within 24 hours and no reply, no closed thread, no do-not-contact
 *
 * ASSUMPTIONS (an unverifiable one is a TEST fault if a case fails on it; the message names it):
 *   - the delivered-message recipe of F102 N7 works live for a seeded approved draft (outreach insert accepted while its message task is CLAIMED); the reply schedule reads the finish time of that task;
 *   - the mock classifier answers as lib/ai/reply-classify-mock.ts says (first matching rule on the lower-cased text) and the code rules add the hand-over words named in S7;
 *   - the table allows do_not_contact = true on its own (S1), a two-space country (S1), and a second queued MESSAGE task for a connected contact (S8, S10);
 *   - the company's suppression entry is listed by its domain (S8, S10);
 *   - the mock writer can write a follow-up for a seeded first draft (S13: the positive control; if it fails the negatives prove nothing).
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { ClaimResponse, TaskView } from "../../lib/contracts/linkedin";
import { HAND_OVER_REASONS, REPLY_RETENTION_DAYS } from "../../lib/contracts/replies";
import { LINKEDIN_DO_NOT_CONTACT_MESSAGE } from "../../lib/domain/linkedin-codes";
import { announceSkip, appBase, live } from "../support/env";
import {
  DAY, HOUR, MINUTE, body, conflict, dbTasks, draftTextOf, enable, leakCounts, leaksIn, lk, pairDevice, patchContactRow, runZone, seedDraftOn, seedTask, setCompanyStatus, sha256, waitForGap,
  type FakeCompanion, type Leaks, type M5World,
} from "../support/cr016-live";
import { ap, cr018SkipReason, dbCountAll, getSettings, getStatus, retune, runTick, switchOn, tickSkipReason, tickUntil } from "../support/cr018-live";
import {
  LONG, answersOf, auditAll, auditMark, auditOrgless, auditRows, cancelQueued, contactFull, dbDraftsFull, dbReplies, detailsOf, mustPatch, outreachRow, patchCompany, readTexts, retireResearched, runRead, seedDelivered,
  seedReplyRow, sendNoNew, sendNoThread, settle, type AuditRow, type Delivered, type DeliveredOpts,
} from "../support/cr018-f2f4-live";
import { readList } from "../support/m2";
import { makeM5World } from "../support/m5";
import { createHarness, type Harness } from "../support/supabase";

const gate = cr018SkipReason(true) ?? tickSkipReason();
announceSkip("CR018-F301 (reading replies and stop words: needs the app, M5_READY=1 and AUTOPILOT_TICK_SECRET)", gate);

/** The texts of the cases. Each is the one a person could write; the expected classes are the mock classifier's and the code rules' (see the header). */
const T = {
  interested: "Thanks for reaching out, this sounds good. I would be interested in a quick chat about it.",
  question: "How does that work for a site like ours?",
  notNow: "Not now, maybe later in the year.",
  notInterested: "Thanks, but we are not interested.",
  meeting: "Thanks, I have booked a time for Tuesday. Looking forward to our call.",
  unsure: "Hmm ok.",
  price: "How much does this cost?",
  legal: "Is this compliant with GDPR?",
  bot: "Are you a bot?",
  special: "Sounds good, could you send the deck?",
  german: "Danke, das klingt gut, wir haben Interesse und sind noch sehr offen.",
  unsubscribe: "Please unsubscribe me from this.",
  complaint: "Unsubscribe me now, this is spam.",
  negated: "Please do not unsubscribe me, I like hearing from you.",
} as const;

/** An audit row's details hold exactly these ids, words and counts (and the system mark, which is the product's own): never a name, a link or a text. */
const shape = (row: AuditRow, expected: Record<string, unknown>): void => {
  const keys = Object.keys(detailsOf(row));
  expect(keys.every((k) => k in expected || k === "actor_kind"), `the audit details hold ids, words and counts only (found: ${keys.join(", ")})`).toBe(true);
  expect(detailsOf(row)).toMatchObject(expected);
};

describe.skipIf(!!gate)("CR-018 F3: reading replies and stop words (real app, mock AI, fake companion)", () => {
  let h: Harness;
  let W3: M5World;
  let cW: FakeCompanion;
  let zone = "";
  let before: Leaks;
  const base = (): string => appBase!;
  const tick = () => runTick(base());
  const org = (): string => W3.org.id;
  const scene = (tag: string, o: DeliveredOpts = {}): Promise<Delivered> => seedDelivered(W3, cW.deviceId!, tag, o);
  const repliesOf = (d: Delivered) => dbReplies(h, org(), `&contact_id=eq.${d.contact.id}`);
  const readsOf = (contactId: string) => dbTasks(h, org(), `&kind=eq.CHECK_REPLY&contact_id=eq.${contactId}`);
  const needles = (): string[] => [...Object.values(T), "Zqmark"];

  beforeAll(async () => {
    h = createHarness(live!, { appBase });
    before = await leakCounts(h);
    zone = runZone();
    W3 = await makeM5World(h, "ap3a");
    await enable(W3.admin, zone, { message_wait_days_after_accept: 0 });
    cW = await pairDevice(W3.admin, base(), "QA computer F301");
    await switchOn(W3.admin, { read_replies: true });
  }, LONG);

  afterAll(async () => {
    await h?.cleanup();
    if (before) expect(await leakCounts(h), "this file leaves no organization, task, contact or computer behind").toEqual(before);
  }, LONG);

  beforeEach(async () => {
    await cancelQueued(W3, ["CHECK_REPLY", "MESSAGE"]);
    await retireResearched(W3);
  }, LONG);

  it("R0. premises: Autopilot is RUNNING, reading is on, answering and finding are off", async () => {
    expect(await getStatus(W3.admin)).toMatchObject({ state: "RUNNING", blocked_by: [] });
    expect(await getSettings(W3.admin)).toMatchObject({ enabled: true, find_contacts: false, read_replies: true, answer_replies: false });
  }, LONG);

  // =================================================================================================================
  // The schedule
  // =================================================================================================================
  it("S1. the tick reads a contact 5 h after delivery, again after 25 h, within 14 days; never a stopped contact, a closed thread, a blocked, German or country-less company, a contact who wrote back, or one with a live read", async () => {
    interface Spec { tag: string; o: DeliveredOpts; after?: (d: Delivered) => Promise<unknown>; queued: boolean; person?: boolean }
    const specs: Spec[] = [
      { tag: "s1due", o: { agoMs: 5 * HOUR, checkedAgoMs: null }, queued: true },
      { tag: "s1young", o: { agoMs: 3 * HOUR, checkedAgoMs: null }, queued: false },
      { tag: "s1again", o: { agoMs: 3 * DAY, checkedAgoMs: 25 * HOUR }, queued: true },
      { tag: "s1soon", o: { agoMs: 3 * DAY, checkedAgoMs: 23 * HOUR }, queued: false },
      { tag: "s1d13", o: { agoMs: 13 * DAY, checkedAgoMs: null }, queued: true },
      { tag: "s1d15", o: { agoMs: 15 * DAY, checkedAgoMs: null }, queued: false },
      { tag: "s1dnc", o: { checkedAgoMs: null }, after: async (d) => mustPatch(await patchContactRow(h, org(), d.contact.id, { do_not_contact: true }), "do-not-contact"), queued: false },
      { tag: "s1closed", o: { checkedAgoMs: null }, after: async (d) => mustPatch(await patchContactRow(h, org(), d.contact.id, { thread_closed_at: new Date().toISOString() }), "a closed conversation"), queued: false },
      { tag: "s1sup", o: { checkedAgoMs: null }, after: (d) => setCompanyStatus(W3, d.companyId, "SUPPRESSED"), queued: false },
      { tag: "s1hold", o: { checkedAgoMs: null }, after: (d) => setCompanyStatus(W3, d.companyId, "ON_HOLD"), queued: false },
      { tag: "s1de", o: { checkedAgoMs: null }, after: async (d) => mustPatch(await patchCompany(W3, d.companyId, { country: "DE" }), "country DE"), queued: false },
      { tag: "s1blank", o: { checkedAgoMs: null }, after: async (d) => mustPatch(await patchCompany(W3, d.companyId, { country: "  " }), "a blank country (two spaces)"), queued: false },
      { tag: "s1wrote", o: { checkedAgoMs: null }, after: (d) => seedReplyRow(W3, { companyId: d.companyId, contactId: d.contact.id, outreachId: d.outreachId, state: "CLOSED", receivedAgoMs: MINUTE }), queued: false },
      { tag: "s1live", o: { checkedAgoMs: null }, after: (d) => lk(W3.reviewer).queue({ kind: "CHECK_REPLY", contact_id: d.contact.id }), queued: true, person: true },
    ];
    const made: { spec: Spec; d: Delivered }[] = [];
    for (const spec of specs) {
      const d = await scene(spec.tag, spec.o);
      if (spec.after) await spec.after(d);
      made.push({ spec, d });
    }
    const systemQueued = made.filter((m) => m.spec.queued && !m.spec.person);
    const r = await tickUntil(base(), async () => (await Promise.all(systemQueued.map((m) => readsOf(m.d.contact.id)))).every((t) => t.length >= 1), { tries: 6, delayMs: 1_500 });
    expect(r.reached, `after ${r.passes} passes every due contact has a read queued (is "read replies" on, is the delivery older than 4 hours: the finish time of the message task?)`).toBe(true);
    await tick();
    await tick();
    const audit = await auditRows(h, org(), ["AUTOPILOT_REPLY_CHECK_QUEUED"]);
    for (const { spec, d } of made) {
      const tasks = await readsOf(d.contact.id);
      if (!spec.queued) {
        expect(tasks, `${spec.tag}: no read is queued`).toEqual([]);
        expect(audit.filter((a) => detailsOf(a).contact_id === d.contact.id), `${spec.tag}: no audit row`).toEqual([]);
        continue;
      }
      expect(tasks, `${spec.tag}: exactly ONE read, however many passes`).toHaveLength(1);
      expect([tasks[0]!.state, tasks[0]!.company_id, tasks[0]!.contact_id, tasks[0]!.draft_id], `${spec.tag}: a queued read of this contact`).toEqual(["QUEUED", d.companyId, d.contact.id, null]);
      if (spec.person) {
        expect(tasks[0]!.queued_by, "the person's read is the live one: the system queued none beside it").toBe(W3.reviewer.user.id);
        expect(audit.filter((a) => detailsOf(a).contact_id === d.contact.id), "and wrote no audit row of its own").toEqual([]);
      } else {
        expect(tasks[0]!.queued_by, `${spec.tag}: queued by the system`).toBeNull();
        const own = audit.filter((a) => detailsOf(a).contact_id === d.contact.id);
        expect(own, `${spec.tag}: one audit row`).toHaveLength(1);
        expect([own[0]!.actor, own[0]!.target_type, detailsOf(own[0]!)], "ids and the system mark only").toEqual([null, null, { contact_id: d.contact.id, company_id: d.companyId, actor_kind: "autopilot" }]);
      }
    }
    // `reply_checks_queued` is a number of the tick's answer only (no stored day counter): what the system queued is proved by its one audit row per contact (above)
    expect(audit.filter((a) => a.action === "AUTOPILOT_REPLY_CHECK_QUEUED"), "one audit row for each read the system queued").toHaveLength(systemQueued.length);
  }, LONG);

  it("S2. switching read replies OFF takes back the system's queued reads (not a person's) and queues no more; switching it on queues again", async () => {
    const sys = await scene("s2sys", { agoMs: 5 * HOUR, checkedAgoMs: null });
    expect((await tickUntil(base(), async () => (await readsOf(sys.contact.id)).length === 1, { tries: 6, delayMs: 1_500 })).reached, "the system queued a read").toBe(true);
    const person = await scene("s2per", { agoMs: 3 * HOUR });
    body(await lk(W3.reviewer).queue({ kind: "CHECK_REPLY", contact_id: person.contact.id }), 201, TaskView);
    const later = await scene("s2late", { agoMs: 5 * HOUR, checkedAgoMs: null });
    try {
      await retune(W3.admin, { read_replies: false });
      expect((await readsOf(sys.contact.id))[0], "the system's read is taken back").toMatchObject({ state: "CANCELLED" });
      expect((await readsOf(person.contact.id))[0]!.state, "a person's read stays").toBe("QUEUED");
      const saved = (await auditRows(h, org(), ["AUTOPILOT_SETTINGS_SAVED"])).slice(-1)[0]!;
      expect([detailsOf(saved).changed, detailsOf(saved).tasks_cancelled], "the audit row names the switch and counts what was taken back").toEqual([expect.arrayContaining(["read_replies"]), 1]);
      await tick();
      await tick();
      expect(await readsOf(later.contact.id), "nothing is queued while the switch is off").toEqual([]);
    } finally {
      await retune(W3.admin, { read_replies: true });
    }
    expect((await tickUntil(base(), async () => (await readsOf(later.contact.id)).length === 1, { tries: 6, delayMs: 1_500 })).reached, "switched on again: the due contact is read").toBe(true);
  }, LONG);

  // =================================================================================================================
  // The read and its result
  // =================================================================================================================
  it("S3. one real claim: the companion gets the profile link and the limit, never a name; NO_NEW_MESSAGES stamps the read time and stores nothing", async () => {
    const d = await scene("s3", { agoMs: 6 * HOUR, checkedAgoMs: null });
    expect((await tickUntil(base(), async () => (await readsOf(d.contact.id)).length === 1, { tries: 6, delayMs: 1_500 })).reached, "the read is queued").toBe(true);
    const task = (await readsOf(d.contact.id))[0]!;
    await waitForGap(h, org(), 2);
    const raw = await cW.claimRaw();
    const claim = body(raw, 200, ClaimResponse);
    expect(claim.task, `a read is handed out (reason: ${claim.reason})`).not.toBeNull();
    expect(claim.task!.task_id, "the task the tick queued").toBe(task.id);
    expect(Object.keys((raw.json as { task: Record<string, unknown> }).task).sort(), "on the wire: the link and the limit").toEqual(["kind", "lease_expires_at", "max_messages", "profile_url", "task_id"]);
    expect([claim.task!.kind, (claim.task as { profile_url: string }).profile_url, (claim.task as { max_messages: number }).max_messages]).toEqual(["CHECK_REPLY", d.contact.url, 5]);
    expect(leaksIn(raw.text, [d.contact.name, "Zqmark"]), "never the contact's name").toEqual([]);
    const res = await sendNoNew(cW, task.id);
    expect(res.status, res.text.slice(0, 200)).toBe(200);
    expect((await readsOf(d.contact.id))[0]).toMatchObject({ state: "COMPLETED", result_code: "NO_NEW_MESSAGES" });
    expect((await contactFull(h, org(), d.contact.id)).reply_checked_at, "the read time is stamped").not.toBeNull();
    expect(await repliesOf(d), "nothing stored").toEqual([]);
    const done = (await auditRows(h, org(), ["LINKEDIN_CHECK_DONE"])).filter((a) => a.target_id === task.id);
    expect(done.map((a) => [a.target_type, detailsOf(a).kind, detailsOf(a).company_id, detailsOf(a).contact_id, detailsOf(a).code, detailsOf(a).messages, detailsOf(a).device_id])).toEqual([
      ["linkedin_task", "CHECK_REPLY", d.companyId, d.contact.id, "NO_NEW_MESSAGES", 0, cW.deviceId],
    ]);
    await settle();
  }, LONG);

  it("S4. NEW_MESSAGES: the reply is stored with its time, 30 days of retention and the delivered message, classified; the outcome REPLIED is set by the system; audit rows hold counts only", async () => {
    const d = await scene("s4");
    const received0 = await dbCountAll(h, org(), "replies_read");
    const t0 = Date.now();
    const taskId = await readTexts(W3, cW, d.contact.id, [T.interested]);
    expect(await readsOf(d.contact.id)).toMatchObject([{ id: taskId, state: "COMPLETED", result_code: "NEW_MESSAGES" }]);
    const rows = await repliesOf(d);
    expect(rows, "one reply").toHaveLength(1);
    const r = rows[0]!;
    expect([r.text, r.state, r.class, r.class_source, r.hand_over, r.outreach_id, r.answer_draft_id, r.classify_attempts], "stored, classified INTERESTED by the AI, on the delivered message").toEqual([T.interested, "CLASSIFIED", "INTERESTED", "ai", [], d.outreachId, null, 0]);
    expect(Math.abs(Date.parse(r.received_at) - t0), "the server's own time").toBeLessThan(2 * MINUTE);
    expect(Math.abs(Date.parse(r.expires_at) - Date.parse(r.received_at) - REPLY_RETENTION_DAYS * DAY), `${REPLY_RETENTION_DAYS} days of retention`).toBeLessThan(MINUTE);
    const outreach = await outreachRow(h, org(), d.outreachId);
    expect([outreach.outcome, outreach.outcome_source, outreach.outcome_by, outreach.follow_up_on], "REPLIED, by the system, no person").toEqual(["REPLIED", "autopilot", null, null]);
    expect(outreach.outcome_at).not.toBeNull();
    expect((await contactFull(h, org(), d.contact.id)).reply_checked_at).not.toBeNull();
    const read = (await auditRows(h, org(), ["REPLIES_READ"])).filter((a) => a.target_id === d.contact.id);
    expect(read.map((a) => [a.target_type, a.actor]), "one row about the contact, no person").toEqual([["linkedin_contact", null]]);
    shape(read[0]!, { contact_id: d.contact.id, company_id: d.companyId, count: 1 });
    const classified = (await auditRows(h, org(), ["REPLY_CLASSIFIED"])).filter((a) => a.target_id === r.id);
    expect(classified.map((a) => [a.target_type, detailsOf(a).class, detailsOf(a).class_source])).toEqual([["reply", "INTERESTED", "ai"]]);
    expect((await dbCountAll(h, org(), "replies_read")) - received0, "the day's count").toBe(1);
    expect(leaksIn(await auditAll(h, org()), needles()), "no audit row holds a text or a name").toEqual([]);
  }, LONG);

  it("S5. NO_NEW_MESSAGES and NO_THREAD store nothing, stamp the read time and change no outcome", async () => {
    for (const [code, send] of [["NO_NEW_MESSAGES", sendNoNew], ["NO_THREAD", sendNoThread]] as const) {
      const d = await scene(`s5${code.length}`, { checkedAgoMs: null });
      const { taskId, res } = await runRead(W3, cW, d.contact.id, (id) => send(cW, id));
      expect(res.status, `${code}: ${res.text.slice(0, 200)}`).toBe(200);
      expect(await repliesOf(d), `${code}: nothing stored`).toEqual([]);
      expect((await contactFull(h, org(), d.contact.id)).reply_checked_at, `${code}: the read time is stamped`).not.toBeNull();
      expect((await outreachRow(h, org(), d.outreachId)).outcome, `${code}: no outcome`).toBeNull();
      const done = (await auditRows(h, org(), ["LINKEDIN_CHECK_DONE"])).filter((a) => a.target_id === taskId);
      expect([detailsOf(done[0]!).code, detailsOf(done[0]!).messages], `${code}: the audit row`).toEqual([code, 0]);
      expect((await auditRows(h, org(), ["REPLIES_READ"])).filter((a) => a.target_id === d.contact.id), `${code}: no replies-read row`).toEqual([]);
    }
  }, LONG);

  it("S6. the same text is stored once (whitespace makes no new one); several texts keep their order; one audit row per read with the number of NEW texts", async () => {
    const d = await scene("s6");
    await readTexts(W3, cW, d.contact.id, [T.interested, T.notNow, T.notInterested]);
    let rows = await repliesOf(d);
    expect(rows.map((r) => r.text), "three texts, in the order given").toEqual([T.interested, T.notNow, T.notInterested]);
    const times = rows.map((r) => Date.parse(r.received_at));
    expect([times[0]! < times[1]!, times[1]! < times[2]!], "the server's own times keep that order").toEqual([true, true]);
    await readTexts(W3, cW, d.contact.id, [`  ${T.notNow.replace(" ", "  ")} \n`, T.question]);
    rows = await repliesOf(d);
    expect(rows.map((r) => r.text), "the repeated text (with other whitespace) is not stored again; the new one is").toEqual([T.interested, T.notNow, T.notInterested, T.question]);
    const read = (await auditRows(h, org(), ["REPLIES_READ"])).filter((a) => a.target_id === d.contact.id);
    expect(read.map((a) => detailsOf(a).count), "one row per read with the number of new texts").toEqual([3, 1]);
  }, LONG);

  it("S7. the classification: interested, question, not now, not interested, meeting; unsure and the code rules hand over with fixed words", async () => {
    const d = await scene("s7");
    await readTexts(W3, cW, d.contact.id, [T.interested, T.question, T.notNow, T.notInterested, T.meeting]);
    await readTexts(W3, cW, d.contact.id, [T.unsure, T.price, T.legal, T.bot, T.special]);
    await readTexts(W3, cW, d.contact.id, [T.german]);
    const byText = new Map((await repliesOf(d)).map((r) => [r.text, r]));
    const plain: [string, string][] = [[T.interested, "INTERESTED"], [T.question, "QUESTION"], [T.notNow, "NOT_NOW"], [T.notInterested, "NOT_INTERESTED"], [T.meeting, "MEETING_CONFIRMED"]];
    for (const [text, cls] of plain) expect([byText.get(text)?.class, byText.get(text)?.state, byText.get(text)?.hand_over], `"${text.slice(0, 30)}": its class, waiting, no reason`).toEqual([cls, "CLASSIFIED", []]);
    expect([byText.get(T.unsure)?.state, byText.get(T.unsure)?.hand_over], "an answer the AI is not sure about is handed over at once").toEqual(["HANDED_OVER", expect.arrayContaining(["AI_UNSURE"])]);
    const reasons: [string, string][] = [[T.price, "PRICE_OR_CONTRACT"], [T.legal, "LEGAL_OR_PRIVACY"], [T.bot, "ARE_YOU_A_BOT"], [T.special, "SPECIAL_REQUEST"], [T.german, "NOT_ENGLISH"]];
    for (const [text, reason] of reasons) {
      const r = byText.get(text)!;
      expect(r.hand_over, `"${text.slice(0, 30)}": the code adds ${reason}`).toContain(reason);
      expect(["CLASSIFIED", "HANDED_OVER"], `"${text.slice(0, 30)}": a person reads it, the system does not answer it or close it`).toContain(r.state);
    }
    for (const r of byText.values()) for (const w of r.hand_over) expect(HAND_OVER_REASONS as readonly string[], "fixed words, never text").toContain(w);
    expect((await contactFull(h, org(), d.contact.id)).do_not_contact, "none of these is a stop").toBe(false);
  }, LONG);

  // =================================================================================================================
  // Stop words
  // =================================================================================================================
  it("S8. UNSUBSCRIBE: the reply is CLOSED, the contact is do-not-contact with the thread closed, the company is suppressed with the reason, queued tasks are cancelled; Autopilot keeps running; a person cannot queue for the contact", async () => {
    const d = await scene("s8");
    const second = await seedDraftOn(W3, d.companyId, { state: "APPROVED", version: 2 });
    const queuedMessage = await seedTask(W3, { kind: "MESSAGE", companyId: d.companyId, contactId: d.contact.id, draftId: second, draftVersion: 2, textHash: sha256(await draftTextOf(h, org(), second)), queuedBy: W3.reviewer.user.id });
    await readTexts(W3, cW, d.contact.id, [T.unsubscribe]);
    const r = (await repliesOf(d))[0]!;
    expect([r.state, r.class, r.class_source, r.hand_over], "closed by the rule, whatever the AI says").toEqual(["CLOSED", "UNSUBSCRIBE", "rule", []]);
    const contact = await contactFull(h, org(), d.contact.id);
    expect([contact.do_not_contact, contact.thread_closed_at !== null], "the contact is stopped for good and the thread is closed").toEqual([true, true]);
    expect((await h.readAdmin<{ status: string }>("companies", `select=status&org_id=eq.${org()}&id=eq.${d.companyId}`))[0]!.status, "the company is suppressed").toBe("SUPPRESSED");
    const entry = (await readList(W3.admin, "suppression")).find((e) => e.value === d.domain);
    expect(entry?.reason, "the suppression entry says why (ASSUMPTION: it is listed by the company's domain)").toBe("The contact asked us to stop writing.");
    expect(await dbTasks(h, org(), `&id=eq.${queuedMessage}`), "the message that waited is cancelled").toMatchObject([{ state: "CANCELLED", result_code: "DO_NOT_CONTACT" }]);
    const stopped = (await auditRows(h, org(), ["CONTACT_STOPPED"])).filter((a) => a.target_id === d.contact.id);
    expect(stopped.map((a) => a.target_type), "one row about the contact").toEqual(["linkedin_contact"]);
    shape(stopped[0]!, { contact_id: d.contact.id, company_id: d.companyId, class: "UNSUBSCRIBE", reply_id: r.id, tasks_cancelled: 1, company_suppressed: true, class_source: "rule" });
    expect((await getSettings(W3.admin)).paused, "an unsubscribe does not pause Autopilot").toBe(false);
    conflict(await lk(W3.reviewer).queue({ kind: "CONNECT", contact_id: d.contact.id }), LINKEDIN_DO_NOT_CONTACT_MESSAGE);
    expect((await lk(W3.reviewer).contacts(d.companyId)).json).toMatchObject({ contacts: [{ id: d.contact.id, do_not_contact: true }] });
    await tick();
    expect((await repliesOf(d))[0]!.state, "later passes leave it closed").toBe("CLOSED");
    expect(leaksIn(await auditAll(h, org()), needles()), "no audit row holds a text or a name").toEqual([]);
  }, LONG);

  it("S8b. two more stop wordings are stops too: 'Please remove me from your list.' and 'Stop messaging me.'", async () => {
    for (const [i, text] of ["Please remove me from your list.", "Stop messaging me."].entries()) {
      const d = await scene(`s8b${i}`);
      await readTexts(W3, cW, d.contact.id, [text]);
      const r = (await repliesOf(d))[0]!;
      expect([r.state, r.class, r.class_source], `"${text}"`).toEqual(["CLOSED", "UNSUBSCRIBE", "rule"]);
      expect((await contactFull(h, org(), d.contact.id)).do_not_contact, `"${text}": stopped`).toBe(true);
    }
  }, LONG);

  it("S9. a negated stop wording is not a stop: nobody is stopped and a person reads it (UNCLEAR)", async () => {
    const d = await scene("s9");
    await readTexts(W3, cW, d.contact.id, [T.negated]);
    expect((await tickUntil(base(), async () => (await repliesOf(d))[0]?.state === "HANDED_OVER", { tries: 6, delayMs: 1_500 })).reached, "the reply is handed over").toBe(true);
    const r = (await repliesOf(d))[0]!;
    expect(r.hand_over, "a doubtful stop wording is UNCLEAR (ASSUMPTION: the rule adds it even when the AI is unsure)").toContain("UNCLEAR");
    const contact = await contactFull(h, org(), d.contact.id);
    expect([contact.do_not_contact, contact.thread_closed_at, r.class === "UNSUBSCRIBE"], "not stopped, not closed, not classed as a stop").toEqual([false, null, false]);
    expect((await h.readAdmin<{ status: string }>("companies", `select=status&org_id=eq.${org()}&id=eq.${d.companyId}`))[0]!.status, "the company is not suppressed").not.toBe("SUPPRESSED");
  }, LONG);

  it("S10. COMPLAINT: handed over, the contact stopped, the company suppressed, Autopilot PAUSED for SAFETY, the system's queued tasks cancelled; a complaint outranks an unsubscribe; a person resumes", async () => {
    const other = await scene("s10b", { agoMs: 5 * HOUR, checkedAgoMs: null });
    expect((await tickUntil(base(), async () => (await readsOf(other.contact.id)).length === 1, { tries: 6, delayMs: 1_500 })).reached, "the system queued a read of the other contact").toBe(true);
    const d = await scene("s10");
    try {
      await readTexts(W3, cW, d.contact.id, [T.complaint]);
      const r = (await repliesOf(d))[0]!;
      expect([r.state, r.class, r.class_source, r.hand_over], "handed over for a person, class COMPLAINT by the rule").toEqual(["HANDED_OVER", "COMPLAINT", "rule", expect.arrayContaining(["COMPLAINT"])]);
      const contact = await contactFull(h, org(), d.contact.id);
      expect([contact.do_not_contact, contact.thread_closed_at !== null]).toEqual([true, true]);
      expect((await readList(W3.admin, "suppression")).find((e) => e.value === d.domain)?.reason, "the entry says why").toBe("The contact complained about our message.");
      const settings = await getSettings(W3.admin);
      expect([settings.paused, settings.pause_reason], "Autopilot is paused for safety").toEqual([true, "SAFETY"]);
      expect((await getStatus(W3.admin)).state).toBe("PAUSED");
      const paused = (await auditRows(h, org(), ["AUTOPILOT_PAUSED"])).slice(-1)[0]!;
      expect([detailsOf(paused).reason, typeof detailsOf(paused).tasks_cancelled], "the audit row: the reason and a count").toEqual(["SAFETY", "number"]);
      expect((await readsOf(other.contact.id))[0]!.state, "the system's queued read of the other contact is taken back").toBe("CANCELLED");
      const stopped = (await auditRows(h, org(), ["CONTACT_STOPPED"])).filter((a) => a.target_id === d.contact.id);
      expect([detailsOf(stopped[0]!).class, detailsOf(stopped[0]!).company_suppressed]).toEqual(["COMPLAINT", true]);
      expect(leaksIn(await auditAll(h, org()), needles()), "no audit row holds a text or a name").toEqual([]);
    } finally {
      expect((await ap(W3.admin).control("RESUME")).status, "a person resumes").toBe(200);
    }
    expect((await getSettings(W3.admin)).paused).toBe(false);
  }, LONG);

  it("S11. INTERESTED with answering off: HANDED_OVER with ANSWERING_OFF; no answer is written and nothing is queued", async () => {
    const d = await scene("s11");
    const handed0 = await dbCountAll(h, org(), "handed_over");
    await readTexts(W3, cW, d.contact.id, [T.interested]);
    expect((await tickUntil(base(), async () => (await repliesOf(d))[0]?.state === "HANDED_OVER", { tries: 6, delayMs: 1_500 })).reached, "the reply is handed over").toBe(true);
    const r = (await repliesOf(d))[0]!;
    expect([r.state, r.class, r.hand_over, r.answer_draft_id]).toEqual(["HANDED_OVER", "INTERESTED", ["ANSWERING_OFF"], null]);
    expect(await answersOf(h, org(), `&company_id=eq.${d.companyId}`), "no answer draft").toEqual([]);
    expect((await dbTasks(h, org(), `&contact_id=eq.${d.contact.id}&state=eq.QUEUED`)).filter((t) => t.kind === "MESSAGE"), "no message queued").toEqual([]);
    const handed = (await auditRows(h, org(), ["REPLY_HANDED_OVER"])).filter((a) => a.target_id === r.id);
    expect(handed, "one audit row").toHaveLength(1);
    expect([detailsOf(handed[0]!).reasons, detailsOf(handed[0]!).reply_id], "the fixed reason and the ids").toEqual([["ANSWERING_OFF"], r.id]);
    expect(leaksIn(handed, needles()), "no text").toEqual([]);
    expect((await dbCountAll(h, org(), "handed_over")) - handed0, "the day's handed_over count").toBeGreaterThanOrEqual(1);
  }, LONG);

  // =================================================================================================================
  // Retention and follow-ups
  // =================================================================================================================
  it("S12. retention: a text past its retention time is removed by a pass (class and state stay), a younger one is kept; the audit row holds a count only", async () => {
    const d = await scene("s12");
    const old = await seedReplyRow(W3, { companyId: d.companyId, contactId: d.contact.id, outreachId: d.outreachId, state: "CLOSED", text: `Zq old reply ${h.runId}`, receivedAgoMs: 40 * DAY, expiresInMs: -5 * MINUTE });
    const young = await seedReplyRow(W3, { companyId: d.companyId, contactId: d.contact.id, outreachId: d.outreachId, state: "CLOSED", text: `Zq young reply ${h.runId}`, receivedAgoMs: 2 * DAY, expiresInMs: 10 * DAY });
    const mark = await auditMark(h);
    await tick();
    const rows = new Map((await repliesOf(d)).map((r) => [r.id, r]));
    expect([rows.get(old.id)!.text, rows.get(old.id)!.state, rows.get(old.id)!.class], "the old text is gone, the class and the state stay").toEqual([null, "CLOSED", "OTHER"]);
    expect(rows.get(young.id)!.text, "the younger text is kept").toBe(`Zq young reply ${h.runId}`);
    const purged = await auditOrgless(h, "REPLIES_PURGED", mark);
    expect(purged.length, "a retention row with no organization (the batch covers every organization)").toBeGreaterThanOrEqual(1);
    for (const p of purged) expect([Object.keys(detailsOf(p)).sort(), typeof detailsOf(p).count, p.target_id], "a count and the system mark only").toEqual([["actor_kind", "count"], "number", null]);
    expect(leaksIn(purged, [`Zq old reply`, `Zq young reply`]), "no text").toEqual([]);
  }, LONG);

  it("S13. follow-ups only with read replies ON and a clean read within 24 hours: a stale read, a reply, a closed thread, do-not-contact and no read at all each get none", async () => {
    const ago = 10 * DAY;
    const clean = await scene("s13a", { agoMs: ago, checkedAgoMs: HOUR });
    const stale = await scene("s13b", { agoMs: ago, checkedAgoMs: 2 * DAY });
    const wrote = await scene("s13c", { agoMs: ago, checkedAgoMs: HOUR });
    await seedReplyRow(W3, { companyId: wrote.companyId, contactId: wrote.contact.id, outreachId: wrote.outreachId, state: "CLOSED", receivedAgoMs: 2 * DAY });
    const closed = await scene("s13d", { agoMs: ago, checkedAgoMs: HOUR });
    mustPatch(await patchContactRow(h, org(), closed.contact.id, { thread_closed_at: new Date().toISOString() }), "a closed conversation");
    const dnc = await scene("s13e", { agoMs: ago, checkedAgoMs: HOUR });
    mustPatch(await patchContactRow(h, org(), dnc.contact.id, { do_not_contact: true }), "do-not-contact");
    const never = await scene("s13f", { agoMs: ago, checkedAgoMs: null });
    const followsOf = (d: Delivered) => dbDraftsFull(h, org(), `&company_id=eq.${d.companyId}&sequence=eq.2`);
    const delta0 = await dbCountAll(h, org(), "follow_ups_requested");
    const r = await tickUntil(base(), async () => (await followsOf(clean)).length > 0, { tries: 10, delayMs: 2_000 });
    expect(r.reached, `after ${r.passes} passes the clean contact has a follow-up draft (ASSUMPTION: the mock writer can write a follow-up for a seeded first draft; the first draft cites two facts)`).toBe(true);
    await tick();
    await tick();
    const first = (await followsOf(clean))[0]!;
    expect([first.sequence, first.parent_draft_id, first.requested_by], "a follow-up of the first draft, asked for by the system").toEqual([2, clean.draftId, null]);
    for (const [why, d] of [["a read two days old", stale], ["a reply", wrote], ["a closed thread", closed], ["do-not-contact", dnc], ["no read at all", never]] as const) {
      expect(await followsOf(d), `${why}: no follow-up`).toEqual([]);
    }
    expect((await dbCountAll(h, org(), "follow_ups_requested")) - delta0, "one follow-up counted").toBe(1);
    // read replies OFF: even a clean read gets none
    const off = await scene("s13g", { agoMs: ago, checkedAgoMs: HOUR });
    try {
      await retune(W3.admin, { read_replies: false });
      await tick();
      await tick();
      await tick();
      expect(await followsOf(off), "read replies is off: the system cannot know whether the person wrote back").toEqual([]);
    } finally {
      await retune(W3.admin, { read_replies: true });
    }
  }, LONG);
});
