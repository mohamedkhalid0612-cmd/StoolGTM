/**
 * CR-018 phase F3, API half: the bell's two reply kinds, `reply_needs_you` and `meeting_booked` (contract lib/contracts/notifications.ts; design project-docs/cr018-kickoff.md). Offline: the fake
 * store, the real routes called directly, no database, no network, no LinkedIn. The reply is made by the real service (`processReplyRead` with a complaint, which a rule hands over at once) and
 * the meeting by the real outcome functions (the system reading a confirmation, a person on the outcome route).
 *
 * Proved here: the items carry the company, the fixed reason codes and the ids and nothing else (no reply text, no contact name, no profile link) for every role; a reply leaves the bell when a
 * person closes it; a reply with a reason is in it the moment it is read (review fix 3: it is handed over at classification, whatever Autopilot's state), a classified reply with none is not; a meeting by the system has actor null, by a person it is "you" or "teammate", and it leaves the bell when the outcome changes;
 * read marks work; another organization's key is a 404 with the same body as an unknown key, writes nothing and is audited.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NotificationList, NotificationReadResult, type NotificationItem } from "@/lib/contracts";
import { GET as listRoute } from "@/app/api/notifications/route";
import { POST as readRoute } from "@/app/api/notifications/read/route";
import { PUT as putOutcome } from "@/app/api/outreach/[id]/outcome/route";
import { mockClassify } from "@/lib/ai/reply-classify-mock";
import type { ContactRow } from "@/lib/domain/linkedin";
import {
  ADMIN,
  CONTACT_NAME,
  CONTACT_SLUG,
  CONTACT_URL,
  HOUR,
  ORG,
  ORG_B,
  RESEARCHER,
  REVIEWER,
  UNKNOWN_ID,
  as,
  auditText,
  auditsOf,
  idp,
  newWorld,
  request,
  resetWorld,
  seedContact,
  seedDraft,
  seedTask,
  type World,
} from "../../tests/support/cr016";
import { installDoubles, removeDoubles, seedResearched } from "../../tests/support/cr018";
import { autopilotContext } from "./actor";
import type { FakeStore } from "./fake-store";
import { recordOutcomeAsSystem } from "./outreach-service";
import { setReplyAi } from "./reply-classify-seam";
import { processReplyRead } from "./reply-service";

const TEXT_COMPLAINT = "This is spam and I will report you to the regulator. zq-bell-complaint-1";
const TEXT_PRICE = "Interesting. What does it cost, and is there a contract? zq-bell-price-2";
const TEXT_PLAIN = "Sounds good, tell me more about how it works. zq-bell-plain-3";
const NOT_FOUND = { error: { code: "NOT_FOUND", message: "Not found" } };

let w: World;
let store: FakeStore;
let spies: ReturnType<typeof vi.spyOn>[] = [];

const ctx = autopilotContext({ id: ORG, name: "Org A" });
const bell = async () => {
  const res = await listRoute(new Request("http://x/api/notifications"));
  expect(res.status).toBe(200);
  return NotificationList.parse(await res.json());
};
const read = (body: unknown) => readRoute(request("POST", body, "http://x/api/notifications/read"));
type Needs = Extract<NotificationItem, { kind: "reply_needs_you" }>;
type Booked = Extract<NotificationItem, { kind: "meeting_booked" }>;
const needsOf = (items: NotificationItem[]): Needs[] => items.filter((i): i is Needs => i.kind === "reply_needs_you");
const bookedOf = (items: NotificationItem[]): Booked[] => items.filter((i): i is Booked => i.kind === "meeting_booked");
const written = () => JSON.stringify([store.notificationCursors, store.notificationReads]);

interface Scene {
  companyId: string;
  companyName: string;
  contact: ContactRow;
  outreachId: string;
  readTask: ReturnType<typeof seedTask>;
}

/** A company with a delivered first message (outreach record, completed message task, a claimed conversation read) and a connected contact. */
async function scene(org = ORG): Promise<Scene> {
  const company = await seedResearched(store, { org });
  const contact = seedContact(store, org, company.id, { name: CONTACT_NAME, slug: CONTACT_SLUG });
  const draft = seedDraft(store, org, company.id, { state: "EXPORTED" });
  const inserted = await store.insertOutreach(org, { id: store.id("0e0e0e0e"), draft_id: draft.id, company_id: company.id, channel: "linkedin", sent_on: "2026-12-14", sent_by: REVIEWER, follow_up_on: "2026-12-19", source: "companion" });
  if (!inserted.ok) throw new Error("the outreach record was not stored");
  const delivered = seedTask(store, org, { kind: "MESSAGE", state: "COMPLETED", company_id: company.id, contact_id: contact.id, draft, finished_at: "2026-12-14T10:00:00.000Z" });
  delivered.outreach_id = inserted.row.id;
  const readTask = seedTask(store, org, { kind: "CHECK_REPLY", state: "CLAIMED", company_id: company.id, contact_id: contact.id, claimed_at: w.now().toISOString(), lease_expires_at: new Date(w.now().getTime() + HOUR).toISOString() });
  return { companyId: company.id, companyName: company.name, contact, outreachId: inserted.row.id, readTask };
}
const readReply = (s: Scene, text: string): Promise<void> => processReplyRead(ctx, store, { task: s.readTask, contact: s.contact, messages: [{ text }], at: w.now() });

beforeEach(() => {
  w = newWorld();
  store = w.store;
  installDoubles();
  setReplyAi({ ask: async (r) => ({ kind: "answer", answer: mockClassify(r.text) }) });
  spies = [vi.spyOn(console, "warn").mockImplementation(() => undefined), vi.spyOn(console, "error").mockImplementation(() => undefined), vi.spyOn(console, "log").mockImplementation(() => undefined)];
});
afterEach(() => {
  for (const s of spies) s.mockRestore();
  setReplyAi(null);
  removeDoubles();
  resetWorld();
});

describe("reply_needs_you", () => {
  it("a handed-over reply is one item with the company, the reply id and the fixed codes (the complaint among them), actor null, for every role, and no reply text, name or link anywhere", async () => {
    const s = await scene();
    await readReply(s, TEXT_COMPLAINT);
    const reply = store.replies.find((r) => r.org_id === ORG)!;
    expect(reply.state).toBe("HANDED_OVER");
    for (const who of [ADMIN, REVIEWER, RESEARCHER]) {
      as(store, who);
      const body = await bell();
      const items = needsOf(body.notifications);
      expect(items, who).toHaveLength(1);
      expect(items[0]).toMatchObject({ key: `reply_needs_you:${reply.id}`, kind: "reply_needs_you", actor: null, company: { id: s.companyId, name: s.companyName }, reply_id: reply.id, read: false });
      expect(items[0]!.reasons).toContain("COMPLAINT"); // the bell lists the codes in the contract's order
      expect(Object.keys(items[0]!).sort()).toEqual(["actor", "at", "company", "key", "kind", "read", "reasons", "reply_id"]);
      expect(items[0]!.at).toBe(reply.updated_at);
      const text = JSON.stringify(body);
      for (const secret of ["zq-bell", "regulator", CONTACT_NAME, "Zephyrwood", CONTACT_SLUG, CONTACT_URL]) expect(text, `${who}: ${secret}`).not.toContain(secret);
    }
    const everything = `${auditText(store)}${JSON.stringify(spies.map((x) => x.mock.calls))}`;
    for (const secret of ["zq-bell", "regulator", CONTACT_NAME, CONTACT_SLUG, CONTACT_URL]) expect(everything, secret).not.toContain(secret);
  });

  it("a reply with a reason is in the bell the moment it is read (handed over at classification); a classified reply with none is not; it leaves when a person closes it", async () => {
    const s = await scene();
    await readReply(s, TEXT_PLAIN);
    const plain = store.replies.find((r) => r.org_id === ORG && r.text?.includes("zq-bell-plain"))!;
    expect(plain.state).toBe("CLASSIFIED"); // no reason: waits for the answer step, not in the bell
    expect(needsOf((await bell()).notifications)).toEqual([]);

    await readReply(s, TEXT_PRICE);
    const price = store.replies.find((r) => r.org_id === ORG && r.text?.includes("zq-bell-price"))!;
    expect(price.state).toBe("HANDED_OVER"); // a reason: a person sees it now, with no tick and no Autopilot setting at all
    const shown = needsOf((await bell()).notifications);
    expect(shown.map((i) => i.reply_id)).toEqual([price.id]);
    expect(shown[0]!.reasons).toEqual(["PRICE_OR_CONTRACT"]); // the code's reasons stay on the row
    expect(shown[0]!.at).toBe(price.updated_at);

    const at = w.now().toISOString();
    expect(await store.updateReply(ORG, price.id, "HANDED_OVER", { state: "CLOSED" }, at)).not.toBeNull();
    expect(needsOf((await bell()).notifications)).toEqual([]);
    // the classified one shows when a person (or the answer step) hands it over
    expect(await store.updateReply(ORG, plain.id, "CLASSIFIED", { state: "HANDED_OVER" }, at)).not.toBeNull();
    expect(needsOf((await bell()).notifications).map((i) => i.reply_id)).toEqual([plain.id]);
  });

  it("a handed-over reply with no reason code still shows, with UNCLEAR", async () => {
    const s = await scene();
    await readReply(s, TEXT_PLAIN);
    const reply = store.replies.find((r) => r.org_id === ORG)!;
    expect(reply.state).toBe("CLASSIFIED");
    await store.updateReply(ORG, reply.id, "CLASSIFIED", { state: "HANDED_OVER", hand_over: [] }, w.now().toISOString());
    expect(needsOf((await bell()).notifications)[0]!.reasons).toEqual(["UNCLEAR"]);
  });

  it("read marks work: unread until marked, and the unread count drops", async () => {
    const s = await scene();
    await readReply(s, TEXT_COMPLAINT);
    const key = `reply_needs_you:${store.replies.find((r) => r.org_id === ORG)!.id}`;
    const before = await bell();
    expect(before.unread_count).toBeGreaterThanOrEqual(1);
    const res = await read({ keys: [key] });
    expect(res.status).toBe(200);
    expect(NotificationReadResult.parse(await res.json()).unread_count).toBe(before.unread_count - 1);
    expect(needsOf((await bell()).notifications)[0]!.read).toBe(true);
  });

  it("another organization's reply key is 404 with the body of an unknown key, writes nothing and is audited with the key only; the other organization's reply is never listed", async () => {
    const own = await scene();
    await readReply(own, TEXT_COMPLAINT);
    const other = await scene(ORG_B);
    await processReplyRead(autopilotContext({ id: ORG_B, name: "Org B" }), store, { task: other.readTask, contact: other.contact, messages: [{ text: TEXT_COMPLAINT }], at: w.now() });
    const foreign = store.replies.find((r) => r.org_id === ORG_B)!;
    expect(needsOf((await bell()).notifications)).toHaveLength(1);
    const before = written();
    const key = `reply_needs_you:${foreign.id}`;
    const a = await read({ keys: [key] });
    const b = await read({ keys: [`reply_needs_you:${UNKNOWN_ID}`] });
    expect(a.status).toBe(404);
    expect(await a.json()).toEqual(NOT_FOUND);
    expect(await b.json()).toEqual(NOT_FOUND);
    expect(written()).toBe(before);
    const denied = auditsOf(store, "CROSS_ORG_ACCESS_DENIED");
    expect(denied).toEqual([{ orgId: ORG, actor: ADMIN, action: "CROSS_ORG_ACCESS_DENIED", targetType: "notification", targetId: key }]);
  });
});

describe("meeting_booked", () => {
  const meetingOf = (s: Scene) => store.outreachMessages.find((o) => o.id === s.outreachId)!;

  it("a meeting recorded by the system is one item with the company and the record id, actor null; the bell holds no text, name or link", async () => {
    const s = await scene();
    await recordOutcomeAsSystem(ctx, store, s.outreachId, "MEETING", w.now());
    expect(meetingOf(s)).toMatchObject({ outcome: "MEETING", outcome_by: null, outcome_source: "autopilot" });
    for (const who of [ADMIN, REVIEWER, RESEARCHER]) {
      as(store, who);
      const body = await bell();
      const items = bookedOf(body.notifications);
      expect(items, who).toHaveLength(1);
      expect(items[0]).toMatchObject({ key: `meeting_booked:${s.outreachId}`, actor: null, company: { id: s.companyId, name: s.companyName }, outreach_id: s.outreachId, read: false });
      expect(Object.keys(items[0]!).sort()).toEqual(["actor", "at", "company", "key", "kind", "outreach_id", "read"]);
      expect(items[0]!.at).toBe(meetingOf(s).outcome_at);
      for (const secret of [CONTACT_NAME, CONTACT_SLUG, CONTACT_URL]) expect(JSON.stringify(body), secret).not.toContain(secret);
    }
  });

  it("a meeting recorded by a person shows as 'you' for them and 'teammate' for the others, and leaves the bell when the outcome changes", async () => {
    const s = await scene();
    as(store, REVIEWER);
    const res = await putOutcome(request("PUT", { outcome: "MEETING" }), idp(s.outreachId));
    expect(res.status).toBe(200);
    expect(meetingOf(s)).toMatchObject({ outcome: "MEETING", outcome_by: REVIEWER, outcome_source: "person" });
    expect(bookedOf((await bell()).notifications).map((i) => i.actor)).toEqual(["you"]);
    as(store, ADMIN);
    expect(bookedOf((await bell()).notifications).map((i) => i.actor)).toEqual(["teammate"]);

    as(store, REVIEWER);
    const changed = await putOutcome(request("PUT", { outcome: "REPLIED" }), idp(s.outreachId));
    expect(changed.status).toBe(200);
    expect(bookedOf((await bell()).notifications)).toEqual([]);
  });

  it("another organization's meeting key is 404 with the body of an unknown key and is audited", async () => {
    await scene();
    const other = await scene(ORG_B);
    await recordOutcomeAsSystem(autopilotContext({ id: ORG_B, name: "Org B" }), store, other.outreachId, "MEETING", w.now());
    expect(bookedOf((await bell()).notifications)).toEqual([]);
    const res = await read({ keys: [`meeting_booked:${other.outreachId}`] });
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual(NOT_FOUND);
    expect(auditsOf(store, "CROSS_ORG_ACCESS_DENIED").map((a) => a.targetId)).toEqual([`meeting_booked:${other.outreachId}`]);
  });
});
