/**
 * CR-018 phase F4, THE ANSWER'S WAY OUT: a classified reply is answered by the answer step, the gate decides (the reply rules, never the score), the Autopilot releases it, and the queue hands ONE message task
 * for the reply's own contact to the companion. Offline: the fake store, the REAL tick called directly (every step, in its real order), the mock writer, no database, no network, no LinkedIn.
 *
 * Proved here: the whole way with no person (answer written, gated, released, MESSAGE queued for the contact who wrote, every row marked as the system, the day's numbers right); each thing that must stop
 * an answer AFTER it was written holds it (companion not ready, link removed, the contact asked to be left alone, the conversation closed, Germany, the turn limit, the month's limit) and nothing is queued;
 * an answer waits for a connected contact and is queued once the companion is ready; a second tick queues nothing twice; a person's approval is not needed and a person can still reject it; and no audit
 * row, log line or task holds a reply text, a name, a link or an answer text.
 */
import { createHash } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AutopilotTickResult, BOOKING_LINK_MESSAGE, DraftView, type ReplyClass } from "@/lib/contracts";
import { POST as postControl } from "@/app/api/autopilot/control/route";
import { POST as postReject } from "@/app/api/drafts/[id]/reject/route";
import { PUT as putSettings } from "@/app/api/autopilot/settings/route";
import { GET as getDraft } from "@/app/api/drafts/[id]/route";
import { AUTOPILOT_MONTHLY_DRAFTS } from "@/lib/domain/draft-gate";
import type { DraftRow } from "@/lib/domain/draft-facts";
import { usagePeriod } from "@/lib/domain/run";
import { ADMIN, CONTACT_NAME, DAY, ORG, REVIEWER, api, as, auditsOf, idp, newWorld, request, resetWorld, seedContact, seedDraft, seedTask, type World } from "../../tests/support/cr016";
import { autopilotOn, companionReady, installDoubles, removeDoubles, seedIcpAndOffer, seedResearched } from "../../tests/support/cr018";
import { resetAutopilotTickMemory, runAutopilotTick } from "./autopilot-tick-service";
import { resetClaimTickMemory, setAutopilotTick } from "./autopilot-runner";
import type { FakeStore } from "./fake-store";
import { idlePersonaScoring, setPersonaClock } from "./persona-service";
import { resetReplyAnswerMemory } from "./reply-answer-service";
import type { ReplyRow } from "./reply-store";

const LINK = "https://calendly.com/acme/intro";
const REPLY_TEXT = "Yes please, I would like to hear more about this.";

let w: World;
let store: FakeStore;
let fetchSpy: ReturnType<typeof vi.spyOn>;
let consoleSpies: ReturnType<typeof vi.spyOn>[] = [];
let nonce = 0;

beforeEach(async () => {
  w = newWorld();
  store = w.store;
  installDoubles();
  setPersonaClock(() => w.now());
  let drafted = 0;
  store.draftClock = () => new Date(w.now().getTime() + (drafted += 1) * 1000).toISOString();
  resetAutopilotTickMemory();
  resetClaimTickMemory();
  resetReplyAnswerMemory();
  setAutopilotTick(async () => ({ organizations: 0, discovery_runs: 0, companies_started: 0, drafts_written: 0, released: 0, held: 0, queued: 0, follow_ups_requested: 0, searches_queued: 0, contacts_found: 0, reply_checks_queued: 0, answers_written: 0, handed_over: 0, meetings_booked: 0 }));
  vi.stubEnv("AI_PROVIDER", "mock");
  fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(() => {
    throw new Error("the Autopilot must not call any other system");
  });
  consoleSpies = (["log", "info", "warn", "error", "debug"] as const).map((m) => vi.spyOn(console, m).mockImplementation(() => undefined));
  await seedIcpAndOffer(store);
  await autopilotOn(store, { read_replies: true, answer_replies: true, booking_link: LINK });
});
afterEach(async () => {
  await idlePersonaScoring(50);
  expect(fetchSpy).not.toHaveBeenCalled();
  consoleSpies.forEach((s) => s.mockRestore());
  fetchSpy.mockRestore();
  vi.unstubAllEnvs();
  resetWorld();
  removeDoubles();
  setPersonaClock(null);
  setAutopilotTick(null);
  resetReplyAnswerMemory();
});

// ---------------------------------------------------------------------------------------------------------------------
// The world
// ---------------------------------------------------------------------------------------------------------------------

async function tick(): Promise<AutopilotTickResult> {
  const result = AutopilotTickResult.parse(await runAutopilotTick());
  await idlePersonaScoring();
  return result;
}

interface Thread {
  company: { id: string; name: string };
  contact: ReturnType<typeof seedContact>;
  outreachId: string;
}

/** A researched company, a connected contact and the first message that was delivered to them (with its recorded facts). */
async function thread(o: { country?: string; state?: "CONNECTED" | "NOT_CONNECTED" } = {}): Promise<Thread> {
  const company = await seedResearched(store, { country: o.country ?? "GB" });
  const contact = seedContact(store, ORG, company.id, { state: o.state ?? "CONNECTED" });
  const first = seedDraft(store, ORG, company.id, { state: "EXPORTED" });
  first.evidence = store.findings
    .filter((f) => f.company_id === company.id && f.label === "VERIFIED_SOURCE")
    .map((f) => ({ fact_id: f.id, label: "VERIFIED_SOURCE" as const, claim: f.claim, snippet: f.snippet, source_url: f.source_url, retrieved_at: f.retrieved_at, ...(f.published_on ? { published_on: f.published_on } : {}) }));
  const outreachId = store.id("0e0e0e0e");
  const inserted = await store.insertOutreach(ORG, { id: outreachId, draft_id: first.id, company_id: company.id, channel: "linkedin", sent_on: "2026-12-10", sent_by: null, follow_up_on: null, source: "companion" });
  if (!inserted.ok) throw new Error("seed failed");
  return { company, contact, outreachId };
}

/** A reply that was read and classified. */
async function reply(t: Thread, cls: ReplyClass = "INTERESTED", text = REPLY_TEXT): Promise<ReplyRow> {
  nonce += 1;
  const received = new Date(w.now().getTime() - 6 * 3_600_000 + nonce * 1000).toISOString();
  const [row] = await store.insertReplies(ORG, [{ company_id: t.company.id, contact_id: t.contact.id, outreach_id: t.outreachId, text, text_hash: createHash("sha256").update(`${text}|${nonce}`).digest("hex"), received_at: received, expires_at: new Date(w.now().getTime() + 30 * DAY).toISOString() }], received);
  if (!row) throw new Error("seed failed");
  const done = await store.updateReply(ORG, row.id, "NEW", { state: "CLASSIFIED", class: cls, class_source: "rule", hand_over: [] }, received);
  if (!done) throw new Error("seed failed");
  return done;
}

/** An answer that was written and released earlier (a reply of the same contact, answered, with its draft approved). */
async function earlierAnswer(t: Thread, state: DraftRow["state"] = "APPROVED"): Promise<void> {
  const r = await reply(t);
  const d = seedDraft(store, ORG, t.company.id, { state, version: 100 + nonce });
  d.sequence = 3;
  d.reply_to_id = r.id;
  d.requested_by = null;
  d.approved_by = null;
  d.subject = "Re: your reply";
  await store.updateReply(ORG, r.id, "CLASSIFIED", { state: "ANSWERED", answer_draft_id: d.id }, w.now().toISOString());
}

const answers = (): DraftRow[] => store.drafts.filter((d) => d.sequence === 3 && d.state !== "VOIDED" && d.created_at >= "2026-12-15T10:00:00.000Z");
const messageTasks = () => store.linkedinTasks.filter((t) => t.kind === "MESSAGE");
const decisionOf = (draftId: string) => store.autopilotDecisions.find((x) => x.draft_id === draftId);
const replyOf = (id: string): ReplyRow => store.replies.find((r) => r.id === id)!;

// ---------------------------------------------------------------------------------------------------------------------
describe("the whole way, with no person", () => {
  it("a classified INTERESTED reply ends as ONE queued message task for the contact who wrote, with the answer released by the Autopilot (no person, no score)", async () => {
    await companionReady(store);
    const t = await thread();
    const r = await reply(t);
    const before = store.audits.length;

    const sum = await tick();

    expect(sum).toMatchObject({ answers_written: 1, released: 1, queued: 1 });
    const [answer] = answers();
    expect(answer).toMatchObject({ sequence: 3, reply_to_id: r.id, state: "APPROVED", approved_via: "autopilot", approved_by: null, requested_by: null, consent_confirmed_by: null });
    expect(answer!.approved_at).not.toBeNull();
    expect(replyOf(r.id)).toMatchObject({ state: "ANSWERED", answer_draft_id: answer!.id });
    expect(decisionOf(answer!.id)).toMatchObject({ decision: "RELEASED", draft_kind: "REPLY", band: null, overall: null, reasons: [] });
    expect(store.personaScores).toHaveLength(0); // no reader scored the answer
    expect(messageTasks()).toHaveLength(1);
    expect(messageTasks()[0]).toMatchObject({ state: "QUEUED", queued_by: null, draft_id: answer!.id, contact_id: t.contact.id, company_id: t.company.id });
    expect(store.linkedinTasks.filter((x) => x.kind === "CONNECT")).toHaveLength(0); // the contact is connected: no request
    expect(await store.readAutopilotDay(ORG, "2026-12-15")).toMatchObject({ answers_written: 1, released: 1, queued: 1 });
    expect(await store.getUsage(ORG, usagePeriod(w.now()), "drafts")).toBe(1);

    for (const row of store.audits.slice(before)) {
      expect(row.actor, `${row.action} has no person`).toBeNull();
      expect((row.details as { actor_kind?: string } | undefined)?.actor_kind, `${row.action} is marked`).toBe("autopilot");
    }
    for (const action of ["REPLY_ANSWER_WRITTEN", "DRAFT_APPROVED", "AUTOPILOT_DRAFT_RELEASED", "LINKEDIN_TASK_QUEUED"]) expect(auditsOf(store, action).length, action).toBeGreaterThanOrEqual(1);
  });

  it("a QUESTION reply is answered the same way", async () => {
    await companionReady(store);
    const t = await thread();
    await reply(t, "QUESTION", "What do you actually do for clinics like ours?");
    await tick();
    expect(messageTasks()).toHaveLength(1);
    expect(answers()[0]!.segments.map((s) => s.text).join(" ")).toContain(LINK);
  });

  it("a second and a third tick change nothing: one answer, one release, one task", async () => {
    await companionReady(store);
    const t = await thread();
    await reply(t);
    await tick();
    const again = await tick();
    await tick();
    expect(again).toMatchObject({ answers_written: 0, released: 0, queued: 0 });
    expect(answers()).toHaveLength(1);
    expect(messageTasks()).toHaveLength(1);
    expect(auditsOf(store, "REPLY_ANSWER_WRITTEN")).toHaveLength(1);
  });

  it("the answer is shown with its reply id, as the system's, and nobody can edit it; a Reviewer can still reject it, which stops the task from being made", async () => {
    // not yet released: the companion is not ready, so the answer waits as a held draft
    const t = await thread();
    const r = await reply(t);
    await tick();
    const [answer] = answers();
    expect(decisionOf(answer!.id)).toMatchObject({ decision: "HELD", reasons: ["COMPANION_NOT_READY"] });
    as(store, REVIEWER);
    const view = DraftView.parse(await (await getDraft(request("GET"), idp(answer!.id))).json());
    expect(view.reply_to_id).toBe(r.id);
    expect(view.sequence).toBe(3);
    expect(view.can.edit).toBe(false);
    const rejected = await postReject(request("POST", { reason: "Not the right tone" }), idp(answer!.id));
    expect(rejected.status).toBe(200);
    await companionReady(store);
    await tick();
    expect(store.drafts.find((d) => d.id === answer!.id)!.state).toBe("REJECTED");
    expect(messageTasks()).toHaveLength(0);
  });
});

describe("a thing that changes after the answer was written holds it", () => {
  it("the companion is not ready: the answer is HELD (COMPANION_NOT_READY), nothing is queued; when it is ready the next tick releases and queues it", async () => {
    const t = await thread();
    await reply(t);
    const first = await tick();
    expect(first).toMatchObject({ answers_written: 1, released: 0, queued: 0 });
    const [answer] = answers();
    expect(decisionOf(answer!.id)).toMatchObject({ decision: "HELD", reasons: ["COMPANION_NOT_READY"], draft_kind: "REPLY" });
    expect(answer!.state).toBe("DRAFT_READY");
    expect(messageTasks()).toHaveLength(0);
    await companionReady(store);
    const second = await tick();
    expect(second).toMatchObject({ released: 1, queued: 1, answers_written: 0 });
    expect(messageTasks()).toHaveLength(1);
    expect(store.drafts.find((d) => d.id === answer!.id)).toMatchObject({ state: "APPROVED", approved_via: "autopilot" });
  });

  it("the booking link is taken away after the answer was written: HELD (NO_BOOKING_LINK), never released", async () => {
    const t = await thread();
    await reply(t);
    await tick();
    const [answer] = answers();
    await autopilotOn(store, { read_replies: true, answer_replies: true, booking_link: null });
    await companionReady(store);
    await tick();
    expect(decisionOf(answer!.id)).toMatchObject({ decision: "HELD", reasons: ["NO_BOOKING_LINK"] });
    expect(store.drafts.find((d) => d.id === answer!.id)!.state).toBe("DRAFT_READY");
    expect(messageTasks()).toHaveLength(0);
  });

  it("the contact asks to be left alone after the answer was written: HELD (CONTACT_NOT_ALLOWED), never released", async () => {
    const t = await thread();
    await reply(t);
    await tick();
    const [answer] = answers();
    store.linkedinContacts.find((c) => c.id === t.contact.id)!.do_not_contact = true;
    await companionReady(store);
    await tick();
    expect(decisionOf(answer!.id)).toMatchObject({ decision: "HELD", reasons: ["CONTACT_NOT_ALLOWED"] });
    expect(store.drafts.find((d) => d.id === answer!.id)!.state).toBe("DRAFT_READY");
    expect(messageTasks()).toHaveLength(0);
  });

  it("the company is moved to the suppression list after the answer was written: HELD (COMPANY_NOT_ALLOWED), never released", async () => {
    const t = await thread();
    await reply(t);
    await tick();
    const [answer] = answers();
    store.companies.find((c) => c.id === t.company.id)!.status = "SUPPRESSED";
    await companionReady(store);
    await tick();
    expect(messageTasks()).toHaveLength(0);
    expect(store.drafts.find((d) => d.id === answer!.id)!.state).not.toBe("APPROVED");
  });

  it("the month's drafts are used up after the answer was written: the answer that exists is NOT held by it (the month is spent when a draft is written, never at release), and it goes out", async () => {
    const t = await thread();
    await reply(t);
    await tick();
    const [answer] = answers();
    for (let i = 0; i < AUTOPILOT_MONTHLY_DRAFTS; i += 1) await store.incrementUsage(ORG, usagePeriod(w.now()), "drafts");
    await companionReady(store);
    await tick();
    expect(decisionOf(answer!.id)).toMatchObject({ decision: "RELEASED", reasons: [] });
    expect(messageTasks()).toHaveLength(1);
  });

  it("the month's drafts are used up BEFORE the reply is read: no answer is written (it waits), so nothing is released", async () => {
    for (let i = 0; i < AUTOPILOT_MONTHLY_DRAFTS; i += 1) await store.incrementUsage(ORG, usagePeriod(w.now()), "drafts");
    await companionReady(store);
    const t = await thread();
    const r = await reply(t);
    await tick();
    expect(answers()).toHaveLength(0);
    expect(replyOf(r.id).state).toBe("CLASSIFIED");
    expect(messageTasks()).toHaveLength(0);
  });

  it("a conversation that already had four answers released holds a fifth that was written some other way (REPLY_TURN_LIMIT)", async () => {
    const t = await thread();
    for (let i = 0; i < 4; i += 1) await earlierAnswer(t, i === 0 ? "EXPORTED" : "APPROVED");
    const r = await reply(t);
    const d = seedDraft(store, ORG, t.company.id, { state: "DRAFT_READY", version: 200 });
    d.sequence = 3;
    d.reply_to_id = r.id;
    d.requested_by = null;
    d.approved_by = null;
    d.subject = "Re: your reply";
    d.segments = [{ type: "sender_statement", text: `Thanks for replying. You can pick a time here: ${LINK}`, fact_ids: [] }];
    await store.updateReply(ORG, r.id, "CLASSIFIED", { state: "ANSWERED", answer_draft_id: d.id }, w.now().toISOString());
    await companionReady(store);
    await tick();
    expect(decisionOf(d.id)).toMatchObject({ decision: "HELD", reasons: ["REPLY_TURN_LIMIT"] });
    expect(d.state).toBe("DRAFT_READY");
    expect(messageTasks()).toHaveLength(0);
  });
});

describe("an answer goes to the person who wrote, once they are connected", () => {
  it("a contact who is not connected gets NO connection request from an answer: the answer is released but nothing is queued", async () => {
    await companionReady(store);
    const t = await thread({ state: "NOT_CONNECTED" });
    await reply(t);
    await tick();
    expect(store.linkedinTasks.filter((x) => x.kind === "CONNECT")).toHaveLength(0);
    expect(messageTasks()).toHaveLength(0);
  });
});

describe("at the companion's claim: a queued answer is checked again", () => {
  it("an answer for an open conversation is handed to the companion with its text and the booking link", async () => {
    const dev = await companionReady(store);
    const t = await thread();
    await reply(t);
    await tick();
    const claimed = await dev.claimed();
    expect(claimed.task).toMatchObject({ kind: "MESSAGE", profile_url: t.contact.profile_url });
    expect(claimed.task!.text).toContain(LINK);
  });

  it("the conversation was closed after the answer was queued: the task is CANCELLED (THREAD_CLOSED) and nothing is handed out", async () => {
    const dev = await companionReady(store);
    const t = await thread();
    await reply(t);
    await tick();
    const [task] = messageTasks();
    expect(task!.state).toBe("QUEUED");
    await store.closeThread(ORG, t.contact.id, w.now().toISOString()); // another reply of the contact said "not now"
    const claimed = await dev.claimed();
    expect(claimed.task).toBeNull();
    expect(store.linkedinTasks.find((x) => x.id === task!.id)).toMatchObject({ state: "CANCELLED", result_code: "THREAD_CLOSED" });
  });

  it("the contact asked to be left alone after the answer was queued: the task is CANCELLED (DO_NOT_CONTACT)", async () => {
    const dev = await companionReady(store);
    const t = await thread();
    await reply(t);
    await tick();
    const [task] = messageTasks();
    store.linkedinContacts.find((c) => c.id === t.contact.id)!.do_not_contact = true;
    expect((await dev.claimed()).task).toBeNull();
    expect(store.linkedinTasks.find((x) => x.id === task!.id)).toMatchObject({ state: "CANCELLED", result_code: "DO_NOT_CONTACT" });
  });
});

describe("what never becomes an answer", () => {
  it("answering off: the reply is handed to a person (ANSWERING_OFF), nothing is written, released or queued, and switching it on later does not answer it", async () => {
    await autopilotOn(store, { read_replies: true, answer_replies: false, booking_link: LINK });
    await companionReady(store);
    const t = await thread();
    const r = await reply(t);
    await tick();
    expect(answers()).toHaveLength(0);
    expect(replyOf(r.id).state).toBe("HANDED_OVER");
    expect(replyOf(r.id).hand_over).toEqual(["ANSWERING_OFF"]);
    expect(messageTasks()).toHaveLength(0);
    await autopilotOn(store, { read_replies: true, answer_replies: true, booking_link: LINK });
    await tick();
    expect(replyOf(r.id).state).toBe("HANDED_OVER");
    expect(messageTasks()).toHaveLength(0);
  });

  it("Germany: the reply is handed to a person, nothing is written or queued", async () => {
    await companionReady(store);
    const t = await thread({ country: "DE" });
    const r = await reply(t);
    const sum = await tick();
    expect(sum).toMatchObject({ handed_over: 1, answers_written: 0 });
    expect(replyOf(r.id).state).toBe("HANDED_OVER");
    expect(replyOf(r.id).hand_over).toEqual(["NOT_ALLOWED"]);
    expect(answers()).toHaveLength(0);
    expect(messageTasks()).toHaveLength(0);
  });

  it("MEETING_CONFIRMED: no answer, the meeting is recorded by the system and counted", async () => {
    await companionReady(store);
    const t = await thread();
    const r = await reply(t, "MEETING_CONFIRMED", "Great, see you Thursday at 3.");
    const sum = await tick();
    expect(sum).toMatchObject({ meetings_booked: 1, answers_written: 0, queued: 0 });
    expect(replyOf(r.id).state).toBe("CLOSED");
    expect(store.outreachMessages.find((m) => m.id === t.outreachId)).toMatchObject({ outcome: "MEETING", outcome_source: "autopilot" });
    expect(messageTasks()).toHaveLength(0);
  });

  it("the Autopilot paused: nothing runs, so nothing is written, released or queued", async () => {
    await companionReady(store);
    const t = await thread();
    const r = await reply(t);
    as(store, ADMIN);
    expect((await postControl(request("POST", { action: "PAUSE" }))).status).toBe(200);
    await tick();
    expect(replyOf(r.id).state).toBe("CLASSIFIED");
    expect(messageTasks()).toHaveLength(0);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// Review fix: the switches and the booking link really stop work that was already approved or queued
// ---------------------------------------------------------------------------------------------------------------------
const OTHER_LINK = "https://calendly.com/acme/other-slot";
const draftOf = (id: string): DraftRow => store.drafts.find((d) => d.id === id)!;
const firstTask = () => messageTasks()[0]!;
/** The Admin saves the settings through the route with Autopilot staying on (so no confirmation phrase is needed). */
async function saveSettings(patch: Record<string, unknown>): Promise<Response> {
  as(store, ADMIN);
  return putSettings(request("PUT", { enabled: true, min_band: "HIGH", discovery_runs_per_day: 1, companies_per_day: 3, follow_up_after_days: 5, ...patch }));
}
/** The settings changed behind the route's back (nothing swept), the way a second tab or a late write can: what the queue step and the claim must catch themselves. */
const settingsBehindTheRoute = (patch: Record<string, unknown>) => autopilotOn(store, { read_replies: true, answer_replies: true, booking_link: LINK, ...patch });
/** A reply answered, released and queued. `untasked`: the queued task is removed again, leaving an approved answer that no task holds (what a lost write or an older build could leave). */
async function releasedAnswer(o: { untasked?: boolean } = {}) {
  const dev = await companionReady(store);
  const t = await thread();
  await reply(t);
  await tick();
  const [answer] = answers();
  expect(draftOf(answer!.id)).toMatchObject({ state: "APPROVED", approved_via: "autopilot" });
  if (o.untasked) store.linkedinTasks.splice(0, store.linkedinTasks.length, ...store.linkedinTasks.filter((x) => x.kind !== "MESSAGE"));
  return { dev, t, answer: answer! };
}

describe("the switches and the booking link stop an answer that was approved or queued", () => {
  it("answering switched off: the queued task is CANCELLED (ANSWERING_STOPPED), the approval is taken back, the count is in the one settings row, and nothing brings it back", async () => {
    const { dev, answer } = await releasedAnswer();
    expect(firstTask().state).toBe("QUEUED");
    expect((await saveSettings({ read_replies: true, answer_replies: false, booking_link: LINK })).status).toBe(200);
    expect(firstTask()).toMatchObject({ state: "CANCELLED", result_code: "ANSWERING_STOPPED" });
    expect(draftOf(answer.id)).toMatchObject({ state: "DRAFT_READY", approved_by: null, approved_via: null, approved_at: null });
    const saved = store.audits.filter((a) => a.action === "AUTOPILOT_SETTINGS_SAVED").at(-1)!;
    expect(saved.details).toMatchObject({ tasks_cancelled: 1, answers_taken_back: 1 });
    const revoked = store.audits.filter((a) => a.action === "DRAFT_REVOKED");
    expect(revoked).toHaveLength(1);
    expect(revoked[0]).toMatchObject({ actor: null, targetId: answer.id, details: { actor_kind: "autopilot", cause: "ANSWERING_STOPPED", sequence: 3 } });
    expect(JSON.stringify(revoked)).not.toContain("calendly");
    // neither a tick nor the companion brings it back, and switching answering on again does not release it a second time
    await tick();
    expect((await dev.claimed()).task).toBeNull();
    await saveSettings({ read_replies: true, answer_replies: true, booking_link: LINK });
    await tick();
    expect(draftOf(answer.id).state).toBe("DRAFT_READY");
    expect(messageTasks()).toHaveLength(1);
    expect((await dev.claimed()).task).toBeNull();
  });

  it("reading switched off forces answering off: the same stop", async () => {
    const { answer } = await releasedAnswer();
    expect((await saveSettings({ read_replies: false, booking_link: LINK })).status).toBe(200);
    expect(firstTask()).toMatchObject({ state: "CANCELLED", result_code: "ANSWERING_STOPPED" });
    expect(draftOf(answer.id).state).toBe("DRAFT_READY");
  });

  it("the booking link changed: the queued answer holds the old link, so its task is CANCELLED (LINK_CHANGED) and the approval is taken back", async () => {
    const { dev, answer } = await releasedAnswer();
    expect((await saveSettings({ read_replies: true, answer_replies: true, booking_link: OTHER_LINK })).status).toBe(200);
    expect(firstTask()).toMatchObject({ state: "CANCELLED", result_code: "LINK_CHANGED" });
    expect(draftOf(answer.id).state).toBe("DRAFT_READY");
    expect(store.audits.filter((a) => a.action === "DRAFT_REVOKED")[0]!.details).toMatchObject({ cause: "LINK_CHANGED" });
    expect((await dev.claimed()).task).toBeNull();
  });

  it("the booking link cleared (answering is off with it): the queued task is CANCELLED (ANSWERING_STOPPED)", async () => {
    const { answer } = await releasedAnswer();
    expect((await saveSettings({ read_replies: true, answer_replies: false, booking_link: null })).status).toBe(200);
    expect(firstTask()).toMatchObject({ state: "CANCELLED", result_code: "ANSWERING_STOPPED" });
    expect(draftOf(answer.id).state).toBe("DRAFT_READY");
  });

  it("a booking link with an empty host label is refused with the plain validation answer (400 VALIDATION_FAILED and the contract's sentence for the link), never a raw database error, and nothing changes: the queued answer stays queued", async () => {
    const { answer } = await releasedAnswer();
    for (const bad of ["https://cal..com/x", "https://.cal.com/x", "https://cal.com../x"]) {
      const res = await saveSettings({ read_replies: true, answer_replies: true, booking_link: bad });
      expect(res.status, bad).toBe(400);
      const e = ((await res.json()) as { error: { code: string; fields?: Record<string, string> } }).error;
      expect(e.code).toBe("VALIDATION_FAILED");
      expect(e.fields?.booking_link, bad).toBe(BOOKING_LINK_MESSAGE);
    }
    expect((await store.getAutopilotSettings(ORG))!.booking_link).toBe(LINK);
    expect(firstTask().state).toBe("QUEUED");
    expect(draftOf(answer.id).state).toBe("APPROVED");
  });

  it("saving the same settings again changes nothing (no task cancelled, no approval taken back)", async () => {
    const { answer } = await releasedAnswer();
    expect((await saveSettings({ read_replies: true, answer_replies: true, booking_link: LINK })).status).toBe(200);
    expect(firstTask().state).toBe("QUEUED");
    expect(draftOf(answer.id).state).toBe("APPROVED");
    expect(store.audits.filter((a) => a.action === "DRAFT_REVOKED")).toHaveLength(0);
  });

  it("an answer that is approved but has no task yet is taken back too, so it can never be queued later", async () => {
    const { answer } = await releasedAnswer({ untasked: true });
    expect(messageTasks()).toHaveLength(0);
    expect((await saveSettings({ read_replies: true, answer_replies: false, booking_link: LINK })).status).toBe(200);
    expect(draftOf(answer.id)).toMatchObject({ state: "DRAFT_READY", approved_via: null });
    await tick();
    expect(messageTasks()).toHaveLength(0);
  });

  it("a task a device already holds is not touched: the task stays CLAIMED and the draft stays approved", async () => {
    const { dev, answer } = await releasedAnswer();
    expect((await dev.claimed()).task).not.toBeNull();
    expect((await saveSettings({ read_replies: true, answer_replies: false, booking_link: LINK })).status).toBe(200);
    expect(firstTask().state).toBe("CLAIMED");
    expect(draftOf(answer.id).state).toBe("APPROVED");
  });

  it("a task a PERSON queued for the answer is not the system's to stop: it stays (the person decided)", async () => {
    const { answer } = await releasedAnswer();
    firstTask().queued_by = REVIEWER;
    expect((await saveSettings({ read_replies: true, answer_replies: false, booking_link: LINK })).status).toBe(200);
    expect(firstTask().state).toBe("QUEUED");
    expect(draftOf(answer.id).state).toBe("APPROVED");
  });

  it("a first message (sequence 1) the Autopilot approved and queued is NOT an answer: switching answering off leaves it queued", async () => {
    await companionReady(store);
    const t = await thread();
    const first = seedDraft(store, ORG, t.company.id, { state: "APPROVED" });
    first.approved_via = "autopilot";
    first.requested_by = null;
    const task = seedTask(store, ORG, { kind: "MESSAGE", state: "QUEUED", company_id: t.company.id, contact_id: t.contact.id, draft: first, queued_by: null });
    expect((await saveSettings({ read_replies: true, answer_replies: false, booking_link: LINK })).status).toBe(200);
    expect(store.linkedinTasks.find((x) => x.id === task.id)!.state).toBe("QUEUED");
    expect(draftOf(first.id).state).toBe("APPROVED");
  });
});

describe("the queue step, the gate and the companion's claim check an answer against the switches and the link as they are NOW", () => {
  it("claim: answering switched off behind the route's back -> CANCELLED (ANSWERING_STOPPED), nothing handed out", async () => {
    const { dev } = await releasedAnswer();
    await settingsBehindTheRoute({ answer_replies: false });
    expect((await dev.claimed()).task).toBeNull();
    expect(firstTask()).toMatchObject({ state: "CANCELLED", result_code: "ANSWERING_STOPPED" });
  });

  it("claim: reading switched off behind the route's back -> CANCELLED (ANSWERING_STOPPED)", async () => {
    const { dev } = await releasedAnswer();
    await settingsBehindTheRoute({ read_replies: false });
    expect((await dev.claimed()).task).toBeNull();
    expect(firstTask()).toMatchObject({ state: "CANCELLED", result_code: "ANSWERING_STOPPED" });
  });

  it("claim: the booking link cleared -> CANCELLED (ANSWERING_STOPPED)", async () => {
    const { dev } = await releasedAnswer();
    await settingsBehindTheRoute({ booking_link: null });
    expect((await dev.claimed()).task).toBeNull();
    expect(firstTask()).toMatchObject({ state: "CANCELLED", result_code: "ANSWERING_STOPPED" });
  });

  it("claim: the booking link changed -> CANCELLED (LINK_CHANGED): an old link is never handed out", async () => {
    const { dev } = await releasedAnswer();
    await settingsBehindTheRoute({ booking_link: OTHER_LINK });
    expect((await dev.claimed()).task).toBeNull();
    expect(firstTask()).toMatchObject({ state: "CANCELLED", result_code: "LINK_CHANGED" });
  });

  it("claim: a task a person queued still never carries an old link (LINK_CHANGED), while the answering switch is the system's own", async () => {
    const { dev } = await releasedAnswer();
    firstTask().queued_by = REVIEWER;
    await settingsBehindTheRoute({ booking_link: OTHER_LINK });
    expect((await dev.claimed()).task).toBeNull();
    expect(firstTask()).toMatchObject({ state: "CANCELLED", result_code: "LINK_CHANGED" });
  });

  it("claim: the Autopilot switched off behind the route's back -> CANCELLED (AUTOPILOT_STOPPED), the master switch wins", async () => {
    const { dev } = await releasedAnswer();
    await store.saveAutopilotSettings(ORG, { enabled: false, min_band: "HIGH", discovery_runs_per_day: 1, companies_per_day: 3, follow_up_after_days: 5, read_replies: true, answer_replies: true, booking_link: LINK }, ADMIN, "2026-12-15T09:30:00.000Z");
    expect((await dev.claimed()).task).toBeNull();
    expect(firstTask()).toMatchObject({ state: "CANCELLED", result_code: "AUTOPILOT_STOPPED" });
  });

  it("claim: the Autopilot paused behind the route's back -> CANCELLED (AUTOPILOT_STOPPED)", async () => {
    const { dev } = await releasedAnswer();
    await store.setAutopilotPause(ORG, { reason: "MANUAL" }, ADMIN, "2026-12-15T09:30:00.000Z");
    expect((await dev.claimed()).task).toBeNull();
    expect(firstTask()).toMatchObject({ state: "CANCELLED", result_code: "AUTOPILOT_STOPPED" });
  });

  it("queue step: an approved answer with no task, answering switched off behind the route's back, is taken back and NOT queued", async () => {
    const { answer } = await releasedAnswer({ untasked: true });
    await settingsBehindTheRoute({ answer_replies: false });
    await tick();
    expect(messageTasks()).toHaveLength(0);
    expect(draftOf(answer.id)).toMatchObject({ state: "DRAFT_READY", approved_via: null });
  });

  it("queue step: an approved answer with no task and an old link is taken back and NOT queued", async () => {
    const { answer } = await releasedAnswer({ untasked: true });
    await settingsBehindTheRoute({ booking_link: OTHER_LINK });
    await tick();
    expect(messageTasks()).toHaveLength(0);
    expect(draftOf(answer.id).state).toBe("DRAFT_READY");
    expect(store.audits.filter((a) => a.action === "DRAFT_REVOKED")[0]!.details).toMatchObject({ cause: "LINK_CHANGED" });
  });

  it("gate: a waiting answer that holds an old link is HELD (NO_BOOKING_LINK), never released", async () => {
    const t = await thread();
    await reply(t);
    await tick(); // the companion is not ready: the answer waits
    const [answer] = answers();
    await settingsBehindTheRoute({ booking_link: OTHER_LINK });
    await companionReady(store);
    await tick();
    expect(decisionOf(answer!.id)).toMatchObject({ decision: "HELD", reasons: ["NO_BOOKING_LINK"] });
    expect(draftOf(answer!.id).state).toBe("DRAFT_READY");
    expect(messageTasks()).toHaveLength(0);
  });
});

describe("the master switches keep winning over an answer that was queued", () => {
  it("Autopilot switched off through the route: the queued answer is CANCELLED with the master code (AUTOPILOT_STOPPED), not the answering code", async () => {
    const { dev } = await releasedAnswer();
    as(store, ADMIN);
    expect((await putSettings(request("PUT", { enabled: false, min_band: "HIGH", discovery_runs_per_day: 1, companies_per_day: 3, follow_up_after_days: 5 }))).status).toBe(200);
    expect(firstTask()).toMatchObject({ state: "CANCELLED", result_code: "AUTOPILOT_STOPPED" });
    expect((await dev.claimed()).task).toBeNull();
  });

  it("Autopilot paused through its control route: the queued answer is CANCELLED (AUTOPILOT_STOPPED)", async () => {
    const { dev } = await releasedAnswer();
    as(store, ADMIN);
    expect((await postControl(request("POST", { action: "PAUSE" }))).status).toBe(200);
    expect(firstTask()).toMatchObject({ state: "CANCELLED", result_code: "AUTOPILOT_STOPPED" });
    expect((await dev.claimed()).task).toBeNull();
  });

  it("the LinkedIn kill switch: nothing is handed out for the answer, and it is never CLAIMED", async () => {
    const { dev } = await releasedAnswer();
    as(store, ADMIN);
    expect((await api.control("KILL")).status).toBe(200);
    expect((await dev.claimed()).task).toBeNull();
    expect(firstTask().state).not.toBe("CLAIMED");
  });

  it("LinkedIn paused: nothing is handed out for the answer, it stays queued", async () => {
    const { dev } = await releasedAnswer();
    as(store, ADMIN);
    expect((await api.control("PAUSE")).status).toBe(200);
    expect((await dev.claimed()).task).toBeNull();
    expect(firstTask().state).toBe("QUEUED");
  });
});

describe("privacy", () => {
  it("no audit row, log line or task holds a reply text, a name, a link or an answer text", async () => {
    await companionReady(store);
    const t = await thread();
    await reply(t, "INTERESTED", "Quentin here, call me on 07700 900123, my mail is quentin.z@example.org, the zephyr package please");
    await tick();
    await tick();
    expect(messageTasks()).toHaveLength(1);
    const everything = JSON.stringify(store.audits) + JSON.stringify(store.linkedinTasks) + JSON.stringify(consoleSpies.flatMap((s) => s.mock.calls)) + JSON.stringify(store.autopilotDecisions);
    for (const secret of ["Quentin", CONTACT_NAME, "07700", "quentin.z", "zephyr package", "calendly", "Thanks for getting back", "Re: your reply", "linkedin.com/in/"]) expect(everything, secret).not.toContain(secret);
  });
});
