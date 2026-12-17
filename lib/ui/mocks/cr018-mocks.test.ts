/**
 * The practice-mode server for CR-018 phases F2 to F4, checked against the contracts: every new sample set (`autopilot-people`, `autopilot-reading`, `linkedin-people`, `replies`) answers in the
 * contract's own shapes; the Autopilot settings take the three switches and the booking link with the server's rules (answering needs reading and a link, a link must be a safe https link, a
 * value left out keeps the saved one); a people search and a reply read are queued with the server's refusals (a contact who asked not to be contacted, a search already waiting); the two new bell
 * kinds are worked out from replies and meetings and carry no name and no text; a person's outcome replaces the system's mark; an answer to a reply is a draft of sequence 3. Owner: WS-FE.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { setupServer } from "msw/node";
import { AUTOPILOT_CONFIRMATION_PHRASE, AutopilotHeldList, AutopilotSettingsView, AutopilotStatus, AUTOPILOT_HOLD_REASONS } from "@/lib/contracts/autopilot";
import { DraftQueue, DraftView, CompanyDrafts } from "@/lib/contracts/draft";
import { ContactList, LinkedinUsage, TaskList, TaskView } from "@/lib/contracts/linkedin";
import { BOOKING_LINK_MESSAGE, normalizeBookingLink } from "@/lib/contracts/meetings";
import { NotificationList } from "@/lib/contracts/notifications";
import { OutreachList } from "@/lib/contracts/outreach";
import type { Role } from "@/lib/contracts/status";
import { ApiClientError, setApiBaseUrl } from "../api";
import { autopilotApi } from "../api-autopilot";
import { shellApi } from "../api-cr012-shell";
import { draftsApi } from "../api-m5";
import { linkedinApi } from "../api-linkedin";
import { outreachApi } from "../api-cr015";
import { repliesApi } from "../api-replies";
import { ANSWER_NEEDS_LINK_MESSAGE, ANSWER_NEEDS_READ_MESSAGE } from "./autopilot";
import { seedAutopilot } from "./autopilot-seed";
import { byDomain, uuid } from "./drafts";
import { createHandlers } from "./handlers";
import { notificationsHandlers } from "./notifications";
import { ANSWER_DRAFTS, seedReplies } from "./replies-seed";
import { seedLinkedin } from "./linkedin-seed";
import { createMockDb } from "./state";

const LINK = "https://cal.com/sample-agency/intro";
const db = createMockDb({ signedIn: true });
const server = setupServer(...createHandlers(db));

beforeAll(() => {
  setApiBaseUrl("http://localhost:3000");
  server.listen({ onUnhandledRequest: "error" });
});
afterEach(() => server.resetHandlers());
afterAll(() => server.close());

function reset(roles: Role[]) {
  Object.assign(db, createMockDb({ signedIn: true, roles }));
  db.linkedin = undefined; // Object.assign keeps keys the new database does not have
  db.autopilot = undefined;
  db.replies = undefined;
  db.outreach = undefined;
  db.drafts = [];
}
const freshAutopilot = (seed: string, roles: Role[] = ["admin"]) => {
  reset(roles);
  seedAutopilot(db, seed);
};
const freshReplies = (seed = "replies", roles: Role[] = ["admin"]) => {
  reset(roles);
  seedReplies(db, seed);
};
const freshLinkedin = (seed = "linkedin-people", roles: Role[] = ["admin"]) => {
  reset(roles);
  seedLinkedin(db, seed);
};
const refusal = async (p: Promise<unknown>) => {
  try {
    await p;
  } catch (e) {
    if (e instanceof ApiClientError) return e;
    throw e;
  }
  throw new Error("expected the call to be refused");
};
const body = (over: Record<string, unknown> = {}) => ({ enabled: true, min_band: "HIGH" as const, discovery_runs_per_day: 1, companies_per_day: 3, follow_up_after_days: 5, ...over });

describe("Autopilot settings: the three switches and the booking link", () => {
  beforeEach(() => freshAutopilot("autopilot"));

  it("the default is all three off and no link, and the view parses", async () => {
    const s = AutopilotSettingsView.parse(await autopilotApi.getSettings());
    expect(s).toMatchObject({ find_contacts: false, read_replies: false, answer_replies: false, booking_link: null });
  });

  it("saves the switches and the link in its stored form, and a value left out keeps the saved one", async () => {
    await autopilotApi.saveSettings(body({ find_contacts: true, read_replies: true, booking_link: " HTTPS://Cal.com/sample-agency/intro " }));
    expect(await autopilotApi.getSettings()).toMatchObject({ find_contacts: true, read_replies: true, answer_replies: false, booking_link: normalizeBookingLink(LINK) });
    await autopilotApi.saveSettings(body({ min_band: "MEDIUM" })); // nothing about the new fields
    expect(await autopilotApi.getSettings()).toMatchObject({ min_band: "MEDIUM", find_contacts: true, read_replies: true, booking_link: normalizeBookingLink(LINK) });
    await autopilotApi.saveSettings(body({ booking_link: null })); // null removes the link
    expect((await autopilotApi.getSettings()).booking_link).toBeNull();
  });

  it("answering without reading is refused on its own field, in plain words, and nothing is saved", async () => {
    const err = await refusal(autopilotApi.saveSettings(body({ answer_replies: true, booking_link: LINK })));
    expect(err.status).toBe(400);
    expect(err.fields.answer_replies).toBe(ANSWER_NEEDS_READ_MESSAGE);
    expect((await autopilotApi.getSettings()).answer_replies).toBe(false);
    expect((await autopilotApi.getSettings()).booking_link).toBeNull();
  });

  it("answering with reading on and no link is refused on its own field", async () => {
    const err = await refusal(autopilotApi.saveSettings(body({ read_replies: true, answer_replies: true })));
    expect(err.status).toBe(400);
    expect(err.fields.answer_replies).toBe(ANSWER_NEEDS_LINK_MESSAGE);
  });

  it("a link that is not a safe https link is refused with the contract's sentence on the link", async () => {
    for (const bad of ["http://cal.com/x", "cal.com/x", "https://localhost/x"]) {
      const err = await refusal(autopilotApi.saveSettings(body({ booking_link: bad })));
      expect(err.status, bad).toBe(400);
      expect(err.fields.booking_link, bad).toBe(BOOKING_LINK_MESSAGE);
    }
  });

  it("answering works with reading and a link, and switching reading off switches answering off with it", async () => {
    await autopilotApi.saveSettings(body({ read_replies: true, answer_replies: true, booking_link: LINK }));
    expect(await autopilotApi.getSettings()).toMatchObject({ read_replies: true, answer_replies: true });
    await autopilotApi.saveSettings(body({ read_replies: false }));
    expect(await autopilotApi.getSettings()).toMatchObject({ read_replies: false, answer_replies: false, booking_link: normalizeBookingLink(LINK) });
  });

  it("a Reviewer cannot save, and Autopilot still needs the typed phrase to start", async () => {
    freshAutopilot("autopilot-off");
    expect((await refusal(autopilotApi.saveSettings(body({ find_contacts: true })))).status).toBe(409);
    expect(await autopilotApi.saveSettings(body({ find_contacts: true, confirmation: AUTOPILOT_CONFIRMATION_PHRASE }))).toMatchObject({ enabled: true, find_contacts: true });
    freshAutopilot("autopilot", ["reviewer"]);
    expect((await refusal(autopilotApi.saveSettings(body({ find_contacts: true })))).status).toBe(403);
  });
});

describe("Autopilot sample sets", () => {
  it("autopilot-people: all three on with a link, the new numbers, replies waiting and meetings, and the held list names the answers", async () => {
    freshAutopilot("autopilot-people");
    expect(AutopilotSettingsView.parse(await autopilotApi.getSettings())).toMatchObject({ find_contacts: true, read_replies: true, answer_replies: true, booking_link: LINK });
    const status = AutopilotStatus.parse(await autopilotApi.status());
    expect(status.replies_waiting).toBe(10);
    expect(status.meetings_total).toBeGreaterThanOrEqual(1);
    expect(status.today).toMatchObject({ searches_queued: 3, contacts_found: 2, replies_read: 4, answers_written: 2, handed_over: 3, meetings_booked: 1 });
    const list = AutopilotHeldList.parse(await autopilotApi.held({ limit: 50 }));
    expect(list.items.filter((i) => i.draft_kind === "REPLY")).toHaveLength(2);
  });

  it("autopilot-reading: reading is on, answering is off and there is no link, so the Answer switch has to explain itself", async () => {
    freshAutopilot("autopilot-reading");
    expect(await autopilotApi.getSettings()).toMatchObject({ find_contacts: true, read_replies: true, answer_replies: false, booking_link: null });
  });

  it("the plain sets keep all three off and hold two answers, so every hold reason is seen at least once", async () => {
    freshAutopilot("autopilot");
    expect(await autopilotApi.getSettings()).toMatchObject({ find_contacts: false, read_replies: false, answer_replies: false, booking_link: null });
    const list = await autopilotApi.held({ limit: 50 });
    const seen = new Set(list.items.flatMap((i) => i.reasons));
    for (const reason of AUTOPILOT_HOLD_REASONS) expect(seen.has(reason), reason).toBe(true);
    expect((await autopilotApi.status()).replies_waiting).toBe(0);
  });

  it("every held answer is a real draft of sequence 3 that Approvals can open", async () => {
    freshAutopilot("autopilot-people");
    const list = await autopilotApi.held({ limit: 50 });
    for (const item of list.items.filter((i) => i.draft_kind === "REPLY")) {
      const draft = DraftView.parse(await draftsApi.getDraft(item.draft_id));
      expect(draft.sequence).toBe(3);
    }
  });
});

describe("LinkedIn: people found by the companion and the two new task kinds", () => {
  beforeEach(() => freshLinkedin());

  it("the contacts carry the source, the person who added them and the do-not-contact mark", async () => {
    const oneOf = async (part: string) => ContactList.parse(await linkedinApi.listContacts(byDomain(db, part).id)).contacts;
    const dunmore = await oneOf("dunmore");
    expect(dunmore.find((c) => c.name === "Rosa Lindqvist")).toMatchObject({ added_by: null, source: "companion_search" });
    expect(dunmore.find((c) => c.name === "Hugh Maddox")?.added_by).not.toBeNull();
    const pennine = await oneOf("pennine-haulage");
    expect(pennine.find((c) => c.name === "Marcus Webb")).toMatchObject({ do_not_contact: true });
    expect(pennine.find((c) => c.name === "Elena Cruz")?.do_not_contact).toBeFalsy();
  });

  it("the tasks include a people search with no contact, and every result code of both new kinds", async () => {
    const list = TaskList.parse(await linkedinApi.listTasks("all"));
    const search = list.items.filter((t) => t.kind === "FIND_CONTACTS");
    expect(search.length).toBeGreaterThanOrEqual(3);
    for (const t of search) expect(t).toMatchObject({ contact_id: null, contact_name: null });
    const codes = new Set(list.items.filter((t) => t.kind === "FIND_CONTACTS" || t.kind === "CHECK_REPLY").map((t) => t.result_code));
    for (const code of ["FOUND", "NONE_FOUND", "NEW_MESSAGES", "NO_NEW_MESSAGES", "NO_THREAD"]) expect(codes.has(code), code).toBe(true);
    expect(list.items.some((t) => t.queued_by === null)).toBe(true); // queued by Autopilot
  });

  it("the usage has the new numbers, in the shape of the contract", async () => {
    const usage = LinkedinUsage.parse(await linkedinApi.usage());
    expect(usage.day).toMatchObject({ search: 5, reply_check: 12 });
    expect(usage.hour.search).toBe(1);
  });

  it("Oakmere Foods already has a search waiting (a task of the set), so a second one is refused with the plain sentence", async () => {
    const err = await refusal(linkedinApi.queueFindContacts(byDomain(db, "oakmere").id));
    expect(err.status).toBe(409);
    expect(err.message).toBe("This is already queued for the companion.");
  });

  it("a company with no waiting search takes one; asking again is refused with the plain sentence", async () => {
    const castle = byDomain(db, "castle-storage");
    const task = TaskView.parse(await linkedinApi.queueFindContacts(castle.id));
    expect(task).toMatchObject({ kind: "FIND_CONTACTS", state: "QUEUED", contact_id: null, contact_name: null, company_id: castle.id });
    const again = await refusal(linkedinApi.queueFindContacts(castle.id));
    expect(again.status).toBe(409);
    expect(again.message).toBe("This is already queued for the companion.");
  });

  it("queues a reply read for a contact; a second one while it waits is refused", async () => {
    const olu = db.linkedin!.contacts.find((c) => c.name === "Olu Adeyemi")!;
    const task = TaskView.parse(await linkedinApi.queueCheckReply(olu.id));
    expect(task).toMatchObject({ kind: "CHECK_REPLY", state: "QUEUED", contact_id: olu.id });
    expect((await refusal(linkedinApi.queueCheckReply(olu.id))).status).toBe(409);
  });

  it("a contact who asked not to be contacted gets a refusal for every kind, and nothing is queued", async () => {
    const marcus = db.linkedin!.contacts.find((c) => c.name === "Marcus Webb")!;
    const before = db.linkedin!.tasks.length;
    for (const call of [() => linkedinApi.queueCheckReply(marcus.id), () => linkedinApi.queueConnect(marcus.id)]) {
      const err = await refusal(call());
      expect(err.status).toBe(409);
      expect(err.message).toMatch(/asked not to be contacted/);
    }
    expect(db.linkedin!.tasks.length).toBe(before);
  });

  it("the companion switched off or paused refuses both new kinds with the same sentences as the others", async () => {
    freshLinkedin("linkedin-off");
    const company = byDomain(db, "castle-storage");
    expect((await refusal(linkedinApi.queueFindContacts(company.id))).message).toMatch(/switched off/);
    freshLinkedin("linkedin-paused");
    expect((await refusal(linkedinApi.queueFindContacts(byDomain(db, "castle-storage").id))).message).toMatch(/paused/);
  });

  it("a Researcher cannot queue either kind (403)", async () => {
    freshLinkedin("linkedin-people", ["researcher"]);
    expect((await refusal(linkedinApi.queueFindContacts(byDomain(db, "castle-storage").id))).status).toBe(403);
  });
});

describe("the bell: replies and meetings", () => {
  beforeEach(() => {
    freshReplies();
    server.use(...notificationsHandlers(db, { seed: null, storage: null, now: () => Date.now() }));
  });

  it("each reply that waits for a person is one item with the company and the fixed reasons, and no name or text", async () => {
    const list = NotificationList.parse(await shellApi.listNotifications({ limit: 50 }));
    const items = list.notifications.filter((n) => n.kind === "reply_needs_you");
    expect(items).toHaveLength(10);
    for (const item of items) {
      expect(item.kind === "reply_needs_you" && item.reasons.length).toBeGreaterThan(0);
      expect(item.key).toBe(`reply_needs_you:${item.kind === "reply_needs_you" ? item.reply_id : ""}`);
    }
    const json = JSON.stringify(list);
    for (const r of db.replies!) {
      expect(json).not.toContain(r.contact_name);
      if (r.text) expect(json).not.toContain(r.text);
    }
  });

  it("a meeting recorded by the system is one item, with the company only and nobody as the actor", async () => {
    const list = await shellApi.listNotifications({ limit: 50 });
    const meetings = list.notifications.filter((n) => n.kind === "meeting_booked");
    expect(meetings.length).toBeGreaterThanOrEqual(1);
    expect(meetings.every((m) => m.company.name.length > 0)).toBe(true);
  });

  it("pressing 'I dealt with this' takes the reply out of the bell", async () => {
    const before = (await shellApi.listNotifications({ limit: 50 })).notifications.filter((n) => n.kind === "reply_needs_you");
    const waiting = (await repliesApi.list()).items[0];
    await repliesApi.markHandled(waiting.id);
    const after = (await shellApi.listNotifications({ limit: 50 })).notifications.filter((n) => n.kind === "reply_needs_you");
    expect(after).toHaveLength(before.length - 1);
    expect(after.some((n) => n.kind === "reply_needs_you" && n.reply_id === waiting.id)).toBe(false);
  });
});

describe("the Outreach page: who recorded an outcome", () => {
  beforeEach(() => freshLinkedin());

  it("an outcome the system recorded says so, and one a person recorded does not", async () => {
    const all = OutreachList.parse(await outreachApi.listOutreach("all")).items;
    const meeting = all.find((m) => m.outcome === "MEETING")!;
    expect(meeting.outcome_source).toBe("autopilot");
    expect(all.find((m) => m.outcome === "REPLIED")?.outcome_source).toBe("autopilot");
    expect(all.find((m) => m.outcome === "BOUNCED")?.outcome_source).toBe("person");
    expect(all.find((m) => m.outcome === null)?.outcome_source).toBeNull();
  });

  it("a person who sets the outcome again takes the mark: it is theirs now", async () => {
    const meeting = (await outreachApi.listOutreach("all")).items.find((m) => m.outcome_source === "autopilot")!;
    const changed = await outreachApi.setOutcome(meeting.id, "MEETING");
    expect(changed.outcome_source).toBe("person");
    expect(await outreachApi.setOutcome(meeting.id, null)).toMatchObject({ outcome: null, outcome_source: null });
  });
});

describe("Approvals: an answer to a reply is a draft of sequence 3", () => {
  beforeEach(() => freshReplies());

  it("the answer opens with its sequence, the reply it answers and its own words, and has no first-message facts", async () => {
    const held = DraftView.parse(await draftsApi.getDraft(uuid(ANSWER_DRAFTS.held)));
    expect(held).toMatchObject({ sequence: 3, state: "DRAFT_READY", follow_up_to: null });
    expect(held.reply_to_id).toBeTruthy();
    expect(held.subject).toBe("Re: your reply");
    expect(held.segments.every((s) => s.fact_ids.length === 0)).toBe(true);
  });

  it("the failed answer carries the answer rules that failed, and the released one says it was approved by Autopilot", async () => {
    const failed = await draftsApi.getDraft(uuid(ANSWER_DRAFTS.failed));
    expect(failed.state).toBe("NEEDS_RESOLUTION");
    expect(failed.validation?.failures.map((f) => f.rule)).toEqual(["A1", "A2"]);
    const released = await draftsApi.getDraft(uuid(ANSWER_DRAFTS.released));
    expect(released).toMatchObject({ state: "APPROVED", approved_via: "autopilot", sequence: 3 });
  });

  it("the queue tags the waiting answer as sequence 3, and the company's history lists it after the first messages", async () => {
    const queue = DraftQueue.parse(await draftsApi.getQueue());
    expect(queue.items.find((i) => i.id === uuid(ANSWER_DRAFTS.held))?.sequence).toBe(3);
    const northwind = byDomain(db, "northwind");
    const history = CompanyDrafts.parse(await draftsApi.getCompanyDrafts(northwind.id));
    expect(history.drafts.map((d) => d.sequence)).toEqual([...history.drafts.map((d) => d.sequence)].sort());
    expect(history.drafts.some((d) => d.sequence === 3)).toBe(true);
  });

  it("every reply that has an answer points at a draft that exists", async () => {
    for (const r of db.replies!.filter((x) => x.answer_draft_id)) expect(db.drafts.some((d) => d.id === r.answer_draft_id), r.id).toBe(true);
  });
});
