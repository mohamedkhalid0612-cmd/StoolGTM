/**
 * CR-018 phase F3 (WS-BE-2), THE REPLY-READ STEP of the Autopilot tick (lib/server/autopilot-reply-read-step.ts). Offline: the fake store, the real queue service, a hand-made step environment (the tick
 * builds the same shape for each step), the AI replaced by a fake, no database, no network.
 *
 * Proved here: reads are queued only while `read_replies` is on and the companion is on, not paused and not stopped; the schedule (4 hours after the delivery, then every 24 hours, for 14 days, until the
 * contact wrote; never a closed thread, a contact who asked to stop, a blocked, German or country-less company, a live read, a read queued less than an hour ago); the day's number of reads (the limit
 * minus the reads claimed today minus the reads waiting) and the tick's budget; stored NEW replies are classified, retried and handed over after three failures, also when the switch was turned off;
 * the purge (`purgeExpiredReplyTexts`, run by the tick before its organization loop since review fix 4; the step itself no longer purges) removes the text AND the hash of expired replies in a bounded batch
 * and writes the count only; the audit rows hold ids and counts only; a failure logs its kind only.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AutopilotCountKey, AutopilotStepEnv } from "./autopilot-step-env";
import { autopilotAuditStore, autopilotContext, runAsAutopilot } from "./actor";
import { REPLY_CANDIDATES_PER_PASS, REPLY_CLASSIFY_PER_PASS, REPLY_PURGE_PER_PASS, purgeExpiredReplyTexts, runReplyReadStep } from "./autopilot-reply-read-step";
import { setReplyAi } from "./reply-classify-seam";
import type { FakeStore } from "./fake-store";
import type { ReplyRow } from "./reply-store";
import { ADMIN, CONTACT_NAME, CONTACT_SLUG, DAY, HOUR, ORG, ORG_B, REVIEWER, as, auditText, auditsOf, enableCompanion, newWorld, resetWorld, seedCompany, seedContact, seedDraft, seedTask, type World } from "../../tests/support/cr016";
import { autopilotOn } from "../../tests/support/cr018";

let w: World;
let store: FakeStore;
let consoleSpies: ReturnType<typeof vi.spyOn>[] = [];
const DAY_KEY = "2026-12-15";
const SECRET_TEXT = "Sounds good, tell me more. zq-read-step-1";

beforeEach(async () => {
  w = newWorld();
  store = w.store;
  setReplyAi(null);
  consoleSpies = (["log", "info", "warn", "error", "debug"] as const).map((m) => vi.spyOn(console, m).mockImplementation(() => undefined));
  await enableCompanion(store, { window_start: "00:00", window_end: "23:59", weekdays_only: false });
  await autopilotOn(store, { read_replies: true });
});
afterEach(() => {
  consoleSpies.forEach((s) => s.mockRestore());
  setReplyAi(null);
  resetWorld();
});

const logged = () => consoleSpies.flatMap((s) => s.mock.calls).map((c: unknown[]) => String(c[0]));
const reads = (org = ORG) => store.linkedinTasks.filter((t) => t.org_id === org && t.kind === "CHECK_REPLY");

interface Run {
  counts: Partial<Record<AutopilotCountKey, number>>;
  failures: number;
  more: ReturnType<typeof vi.fn>;
}

/** One pass of the step, as the tick runs it: as the system, with the decorated store, the settings read now, the atomic take and the counts. */
async function pass(o: { more?: () => boolean; at?: Date } = {}): Promise<Run> {
  const run: Run = { counts: {}, failures: 0, more: vi.fn(async () => (o.more ? o.more() : true)) };
  const settings = (await store.getAutopilotSettings(ORG))!;
  const env: AutopilotStepEnv = {
    store: autopilotAuditStore(store),
    ctx: autopilotContext({ id: ORG, name: "Org A" }),
    settings: () => settings,
    at: o.at ?? w.now(),
    day: DAY_KEY,
    more: run.more as () => Promise<boolean>,
    take: (metric, limit) => store.takeAutopilot(ORG, DAY_KEY, metric, limit),
    count: (key, n = 1) => {
      run.counts[key] = (run.counts[key] ?? 0) + n;
    },
    failed: () => {
      run.failures += 1;
    },
  };
  await runAsAutopilot(() => runReplyReadStep(env));
  return run;
}

interface Delivered {
  companyId: string;
  contactId: string;
}

/** A company whose first message was delivered `hoursAgo` hours before the test clock: the outreach record (LinkedIn), its completed message task and a connected contact. */
async function delivered(hoursAgo: number, o: { org?: string; name?: string; country?: string; status?: Parameters<typeof seedCompany>[3]; contact?: Parameters<typeof seedContact>[3] } = {}): Promise<Delivered> {
  const org = o.org ?? ORG;
  const companyId = await seedCompany(store, org, o.name ?? `Marigold Dental ${store.companies.length}`, o.status ?? "RESEARCHED");
  if (o.country !== undefined) store.companies.find((c) => c.id === companyId)!.country = o.country;
  const contact = seedContact(store, org, companyId, { name: CONTACT_NAME, slug: `${CONTACT_SLUG}-${store.linkedinContacts.length}`, ...o.contact });
  const draft = seedDraft(store, org, companyId, { state: "EXPORTED", version: 1 });
  const inserted = await store.insertOutreach(org, { id: store.id("0e0e0e0e"), draft_id: draft.id, company_id: companyId, channel: "linkedin", sent_on: "2026-12-14", sent_by: REVIEWER, follow_up_on: null, source: "companion" });
  if (!inserted.ok) throw new Error("the outreach record was not stored");
  const task = seedTask(store, org, { kind: "MESSAGE", state: "COMPLETED", company_id: companyId, contact_id: contact.id, draft, finished_at: new Date(w.now().getTime() - hoursAgo * HOUR).toISOString() });
  task.outreach_id = inserted.row.id;
  return { companyId, contactId: contact.id };
}

const storeReply = (d: Delivered, o: { text?: string | null; received_at?: string; expires_at?: string; state?: ReplyRow["state"]; org?: string; attempts?: number } = {}): ReplyRow => {
  const row: ReplyRow = {
    id: store.id("reply"),
    org_id: o.org ?? ORG,
    company_id: d.companyId,
    contact_id: d.contactId,
    outreach_id: null,
    text: o.text === undefined ? SECRET_TEXT : o.text,
    text_hash: `hash-${store.replies.length}`,
    received_at: o.received_at ?? w.now().toISOString(),
    expires_at: o.expires_at ?? new Date(w.now().getTime() + 30 * DAY).toISOString(),
    state: o.state ?? "NEW",
    class: o.state === undefined || o.state === "NEW" ? null : "OTHER",
    class_source: o.state === undefined || o.state === "NEW" ? null : "rule",
    hand_over: [],
    answer_draft_id: null,
    classify_attempts: o.attempts ?? 0,
    created_at: w.now().toISOString(),
    updated_at: w.now().toISOString(),
  };
  store.replies.push(row);
  return row;
};

// ---------------------------------------------------------------------------------------------------------------------
describe("the gates", () => {
  it("queues nothing while `read_replies` is off (the default), whatever is due", async () => {
    await autopilotOn(store, { read_replies: false });
    await delivered(30);
    const run = await pass();
    expect(reads()).toHaveLength(0);
    expect(run.counts).toEqual({});
  });

  it.each([
    ["the companion is off", () => enableCompanion(store, { enabled: false })],
    ["the companion is paused", async () => {
      as(store, ADMIN);
      await store.setLinkedinPause(ORG, { reason: "MANUAL" }, ADMIN, w.now().toISOString());
    }],
    ["the kill switch is set", async () => {
      await store.setLinkedinKillSwitch(ORG, true, ADMIN, w.now().toISOString());
    }],
  ] as const)("queues nothing while %s", async (_name, stop) => {
    await delivered(30);
    await stop();
    await pass();
    expect(reads()).toHaveLength(0);
  });

  it("queues nothing when Autopilot itself is paused (the queue refuses the system, and the step reports no failure)", async () => {
    await delivered(30);
    await store.setAutopilotPause(ORG, { reason: "SAFETY" }, null, w.now().toISOString());
    const run = await pass();
    expect(reads()).toHaveLength(0);
    expect(run.failures).toBe(0);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
describe("the schedule", () => {
  it("nothing before 4 hours after the delivery; then ONE read, as the system, with an audit row of ids and the count", async () => {
    const d = await delivered(3);
    expect((await pass()).counts).toEqual({});
    expect(reads()).toHaveLength(0);
    w.advance(HOUR); // 4 hours
    const run = await pass();
    expect(reads()).toHaveLength(1);
    expect(reads()[0]).toMatchObject({ state: "QUEUED", kind: "CHECK_REPLY", queued_by: null, contact_id: d.contactId, company_id: d.companyId, draft_id: null });
    expect(run.counts).toEqual({ reply_checks_queued: 1 });
    expect(auditsOf(store, "AUTOPILOT_REPLY_CHECK_QUEUED")).toHaveLength(1);
    expect(auditsOf(store, "AUTOPILOT_REPLY_CHECK_QUEUED")[0]).toMatchObject({ actor: null, details: { contact_id: d.contactId, company_id: d.companyId } });
  });

  it("not again while that read is queued or claimed (a second pass changes nothing)", async () => {
    await delivered(5);
    await pass();
    expect((await pass()).counts).toEqual({});
    store.linkedinTasks.find((t) => t.kind === "CHECK_REPLY")!.state = "CLAIMED";
    w.advance(2 * HOUR);
    expect((await pass()).counts).toEqual({});
    expect(reads()).toHaveLength(1);
  });

  it("the next read comes 24 hours after the last finished one, and not before", async () => {
    const d = await delivered(50);
    const contact = store.linkedinContacts.find((c) => c.id === d.contactId)!;
    contact.reply_checked_at = new Date(w.now().getTime() - 23 * HOUR).toISOString();
    await pass();
    expect(reads()).toHaveLength(0);
    w.advance(HOUR);
    await pass();
    expect(reads()).toHaveLength(1);
  });

  it("a read that was queued less than an hour ago (and failed) is not queued again at the next pass, but is after the hour", async () => {
    await delivered(10);
    seedTask(store, ORG, { kind: "CHECK_REPLY", state: "FAILED", company_id: store.linkedinContacts[0]!.company_id, contact_id: store.linkedinContacts[0]!.id, queued_at: new Date(w.now().getTime() - 30 * 60_000).toISOString() });
    await pass();
    expect(reads().filter((t) => t.state === "QUEUED")).toHaveLength(0);
    w.advance(HOUR);
    await pass();
    expect(reads().filter((t) => t.state === "QUEUED")).toHaveLength(1);
  });

  it("the window is 14 days: a message delivered 15 days ago is not read", async () => {
    await delivered(15 * 24);
    await pass();
    expect(reads()).toHaveLength(0);
    await delivered(13 * 24);
    await pass();
    expect(reads()).toHaveLength(1);
  });

  it("the window ends when the contact wrote after the message; a newer message of ours opens it again", async () => {
    const d = await delivered(30);
    storeReply(d, { state: "CLASSIFIED", received_at: new Date(w.now().getTime() - 10 * HOUR).toISOString() });
    await pass();
    expect(reads()).toHaveLength(0);
    // our answer was delivered after their reply
    const draft = seedDraft(store, ORG, d.companyId, { state: "EXPORTED", version: 2 });
    seedTask(store, ORG, { kind: "MESSAGE", state: "COMPLETED", company_id: d.companyId, contact_id: d.contactId, draft, finished_at: new Date(w.now().getTime() - 5 * HOUR).toISOString() });
    await pass();
    expect(reads()).toHaveLength(1);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
describe("who is never read", () => {
  it.each([
    ["a contact who asked to be left alone", { contact: { do_not_contact: true } }],
    ["a closed thread", { contact: { thread_closed_at: "2026-12-14T12:00:00.000Z" } }],
    ["a suppressed company", { status: "SUPPRESSED" as const }],
    ["an existing client", { status: "BLOCKED_EXISTING_CLIENT" as const }],
    ["a company on hold", { status: "ON_HOLD" as const }],
    ["a duplicate", { status: "DUPLICATE" as const }],
    ["a company in Germany", { country: "DE" }],
    ["a company with no country", { country: "" }],
  ])("%s", async (_name, o) => {
    await delivered(30, o);
    await pass();
    expect(reads()).toHaveLength(0);
  });

  it("another organization's contacts are not read for this one", async () => {
    await delivered(30, { org: ORG_B });
    await pass();
    expect(store.linkedinTasks.filter((t) => t.kind === "CHECK_REPLY")).toHaveLength(0);
  });

  it("a contact with no message delivered (a request only) is not read", async () => {
    const companyId = await seedCompany(store, ORG, "Primrose Dental", "RESEARCHED");
    seedContact(store, ORG, companyId, {});
    await pass();
    expect(reads()).toHaveLength(0);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
describe("how many", () => {
  async function setLimit(n: number) {
    await enableCompanion(store, { window_start: "00:00", window_end: "23:59", weekdays_only: false, limits: { reply_check_daily: n } });
  }

  it("at most the day's limit: the limit minus the reads claimed today minus the reads already waiting", async () => {
    await setLimit(3);
    for (let i = 0; i < 6; i += 1) await delivered(30);
    seedTask(store, ORG, { kind: "CHECK_REPLY", state: "COMPLETED", company_id: store.linkedinContacts[0]!.company_id, contact_id: store.linkedinContacts[0]!.id, claimed_at: new Date(w.now().getTime() - HOUR).toISOString() }); // one claimed today
    const run = await pass();
    expect(run.counts).toEqual({ reply_checks_queued: 2 });
    expect(reads().filter((t) => t.state === "QUEUED")).toHaveLength(2);
    expect((await pass()).counts).toEqual({}); // the day is full: the waiting two use the rest
  });

  it("the reads claimed on an earlier day do not count", async () => {
    await setLimit(1);
    await delivered(30);
    seedTask(store, ORG, { kind: "CHECK_REPLY", state: "COMPLETED", company_id: store.linkedinContacts[0]!.company_id, contact_id: store.linkedinContacts[0]!.id, queued_at: new Date(w.now().getTime() - 2 * DAY).toISOString(), claimed_at: new Date(w.now().getTime() - 2 * DAY).toISOString() });
    expect((await pass()).counts).toEqual({ reply_checks_queued: 1 });
  });

  it("nothing when the limit is 0", async () => {
    await setLimit(0);
    await delivered(30);
    expect((await pass()).counts).toEqual({});
  });

  it("stops when the tick says stop (its time budget), and asks before each queued read", async () => {
    for (let i = 0; i < 4; i += 1) await delivered(30);
    let n = 0;
    const run = await pass({ more: () => (n += 1) <= 2 });
    expect(run.counts).toEqual({ reply_checks_queued: 2 });
    expect(reads()).toHaveLength(2);
  });

  it("looks at the oldest deliveries first", async () => {
    await setLimit(1);
    const newer = await delivered(10);
    const older = await delivered(100);
    await pass();
    expect(reads()).toHaveLength(1);
    expect(reads()[0]!.contact_id).toBe(older.contactId);
    expect(reads()[0]!.contact_id).not.toBe(newer.contactId);
    expect(REPLY_CANDIDATES_PER_PASS).toBeGreaterThan(0);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
describe("classifying what is stored", () => {
  it("a NEW reply is classified in the pass: an unsubscribe closes it and stops the contact, with no AI call", async () => {
    const d = await delivered(30);
    const asks: string[] = [];
    setReplyAi({ ask: async (r) => (asks.push(r.id), { kind: "answer", answer: { class: "INTERESTED", hand_over: [], confident: true } }) });
    const reply = storeReply(d, { text: "Please unsubscribe me. zq-stop" });
    await pass();
    expect(store.replies.find((r) => r.id === reply.id)).toMatchObject({ state: "CLOSED", class: "UNSUBSCRIBE" });
    expect(store.linkedinContacts.find((c) => c.id === d.contactId)).toMatchObject({ do_not_contact: true });
    expect(asks).toHaveLength(0);
  });

  it("also when the switch was turned off after the text was stored (a stop that is stored must still be honoured), but no read is queued", async () => {
    await autopilotOn(store, { read_replies: false });
    const d = await delivered(30);
    storeReply(d, { text: "Please unsubscribe me. zq-stop" });
    const run = await pass();
    expect(store.replies[0]).toMatchObject({ state: "CLOSED" });
    expect(reads()).toHaveLength(0);
    expect(run.counts).toEqual({});
  });

  it("a failed ask is retried at the next passes and the third failure hands the reply over, counted as a hand-over", async () => {
    const d = await delivered(30);
    setReplyAi({ ask: async () => ({ kind: "answer", answer: null }) });
    const reply = storeReply(d);
    await pass();
    expect(store.replies.find((r) => r.id === reply.id)).toMatchObject({ state: "NEW", classify_attempts: 1 });
    await pass();
    expect(store.replies.find((r) => r.id === reply.id)).toMatchObject({ state: "NEW", classify_attempts: 2 });
    const run = await pass();
    expect(store.replies.find((r) => r.id === reply.id)).toMatchObject({ state: "HANDED_OVER", class: "OTHER" });
    expect(run.counts).toMatchObject({ handed_over: 1 });
    expect(auditsOf(store, "REPLY_HANDED_OVER")).toHaveLength(1);
    // nothing more to do on the next pass
    expect((await pass()).counts).toEqual({});
  });

  it("a development-queue answer that is still pending is left alone without counting a try", async () => {
    const d = await delivered(30);
    setReplyAi({ ask: async () => ({ kind: "pending" }) });
    const reply = storeReply(d);
    await pass();
    await pass();
    expect(store.replies.find((r) => r.id === reply.id)).toMatchObject({ state: "NEW", classify_attempts: 0 });
  });

  it("classifies at most ten replies in a pass, oldest first, and stops when the tick says stop", async () => {
    const d = await delivered(30);
    setReplyAi({ ask: async () => ({ kind: "answer", answer: { class: "NOT_NOW", hand_over: [], confident: true } }) });
    for (let i = 0; i < REPLY_CLASSIFY_PER_PASS + 3; i += 1) storeReply(d, { received_at: new Date(w.now().getTime() + i * 1000).toISOString() });
    await pass();
    expect(store.replies.filter((r) => r.state === "CLASSIFIED")).toHaveLength(REPLY_CLASSIFY_PER_PASS);
    await pass();
    expect(store.replies.filter((r) => r.state === "CLASSIFIED")).toHaveLength(REPLY_CLASSIFY_PER_PASS + 3);
    let n = 0;
    const e = await delivered(30);
    for (let i = 0; i < 4; i += 1) storeReply(e);
    await pass({ more: () => (n += 1) <= 1 }); // one `more` call goes to a read, one to a reply
    expect(store.replies.filter((r) => r.state === "NEW").length).toBeGreaterThanOrEqual(2);
  });

  it("a reply of another organization is never classified here", async () => {
    const d = await delivered(30, { org: ORG_B });
    storeReply(d, { org: ORG_B });
    await pass();
    expect(store.replies[0]).toMatchObject({ state: "NEW" });
  });

  it("a failure while classifying one reply is counted, logged by kind only, and the next reply is still handled", async () => {
    const d = await delivered(30);
    setReplyAi({ ask: async () => ({ kind: "answer", answer: { class: "NOT_NOW", hand_over: [], confident: true } }) });
    const first = storeReply(d, { received_at: new Date(w.now().getTime() - 2000).toISOString() });
    const second = storeReply(d);
    const real = store.updateReply;
    let calls = 0;
    store.updateReply = (async (...a: Parameters<typeof real>) => {
      calls += 1;
      if (calls === 1) throw new Error(`boom ${SECRET_TEXT} ${CONTACT_NAME}`);
      return real(...a);
    }) as typeof real;
    const run = await pass();
    expect(run.failures).toBe(1);
    expect(store.replies.find((r) => r.id === first.id)!.state).toBe("NEW");
    expect(store.replies.find((r) => r.id === second.id)!.state).toBe("CLASSIFIED");
    expect(logged()).toContain("Autopilot: the reply step could not classify a reply (Error).");
    expect(logged().join("|")).not.toContain("zq-");
  });
});

// ---------------------------------------------------------------------------------------------------------------------
describe("housekeeping: texts and hashes are removed after the retention time (the tick runs the purge before its organization loop)", () => {
  const expired = (d: Delivered, n = 1, org = ORG) => Array.from({ length: n }, (_, i) => storeReply(d, { org, state: "CLASSIFIED", expires_at: new Date(w.now().getTime() - (i + 1) * 1000).toISOString() }));
  const purge = (): Promise<number> => purgeExpiredReplyTexts(autopilotAuditStore(store), w.now());

  it("removes the text and the hash of a reply whose time has passed, keeps its class and state, and writes one audit row with the count only", async () => {
    const d = await delivered(30);
    const [old] = expired(d);
    const fresh = storeReply(d, { state: "CLASSIFIED" });
    expect(store.replies.find((r) => r.id === old!.id)!.text_hash).not.toBeNull();
    expect(await purge()).toBe(1);
    expect(store.replies.find((r) => r.id === old!.id)).toMatchObject({ text: null, text_hash: null, state: "CLASSIFIED", class: "OTHER" });
    expect(store.replies.find((r) => r.id === fresh.id)).toMatchObject({ text: SECRET_TEXT });
    expect(store.replies.find((r) => r.id === fresh.id)!.text_hash).not.toBeNull();
    const rows = auditsOf(store, "REPLIES_PURGED");
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ actor: null, orgId: null });
    expect(rows[0]!.details).toEqual({ count: 1, actor_kind: "autopilot" });
  });

  it("writes no audit row when nothing was removed", async () => {
    const d = await delivered(30);
    storeReply(d, { state: "CLASSIFIED" });
    expect(await purge()).toBe(0);
    expect(auditsOf(store, "REPLIES_PURGED")).toHaveLength(0);
  });

  it("removes at most one batch per call, then the rest at the next call", async () => {
    const d = await delivered(30);
    expired(d, REPLY_PURGE_PER_PASS + 5);
    await purge();
    expect(store.replies.filter((r) => r.text === null)).toHaveLength(REPLY_PURGE_PER_PASS);
    await purge();
    expect(store.replies.filter((r) => r.text === null)).toHaveLength(REPLY_PURGE_PER_PASS + 5);
    expect(store.replies.filter((r) => r.text === null && r.text_hash === null)).toHaveLength(REPLY_PURGE_PER_PASS + 5);
    expect(auditsOf(store, "REPLIES_PURGED").map((a) => (a.details as { count: number }).count)).toEqual([REPLY_PURGE_PER_PASS, 5]);
  });

  it("the step no longer purges: it is the tick's job, so it never depends on one organization's switches", async () => {
    const d = await delivered(30);
    const [old] = expired(d);
    await pass();
    expect(store.replies.find((r) => r.id === old!.id)!.text).toBe(SECRET_TEXT);
    expect(auditsOf(store, "REPLIES_PURGED")).toHaveLength(0);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
describe("failures and privacy", () => {
  it("a queue failure that is not a plain refusal is counted, logged by kind only, and the pass goes on to the classification", async () => {
    const d = await delivered(30);
    await delivered(30);
    const waiting = storeReply(d, { state: "NEW" });
    store.insertTask = async () => {
      throw new Error(`database down for ${CONTACT_NAME}`);
    };
    const run = await pass();
    expect(run.failures).toBe(1);
    expect(logged()).toEqual(["Autopilot: the reply step could not queue a read (Error)."]);
    expect(store.replies.find((r) => r.id === waiting.id)!.state).toBe("HANDED_OVER"); // the classification still ran (no AI is set up: AI_UNSURE, handed over at once)
  });

  it("no audit row, log line or count holds a name, a link or a text", async () => {
    const d = await delivered(30);
    await delivered(30); // a second contact, who has not written: a read is queued for it
    setReplyAi({ ask: async () => ({ kind: "answer", answer: { class: "INTERESTED", hand_over: [], confident: true } }) });
    storeReply(d);
    await pass();
    expect(reads()).toHaveLength(1);
    const everything = `${auditText(store)}${JSON.stringify(logged())}${JSON.stringify([...store.autopilotCounters.keys()])}`;
    for (const secret of [CONTACT_NAME, "Zephyrwood", CONTACT_SLUG, SECRET_TEXT, "zq-"]) expect(everything, secret).not.toContain(secret);
  });
});
