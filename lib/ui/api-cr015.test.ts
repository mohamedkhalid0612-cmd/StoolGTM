import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { setupServer } from "msw/node";
import { DashboardSummary } from "@/lib/contracts/dashboard";
import {
  CompanyOutreach,
  OUTREACH_ALREADY_SENT_MESSAGE,
  OUTREACH_FOLLOW_UP_AFTER_OUTCOME_MESSAGE,
  OUTREACH_FOLLOW_UP_DATE_MESSAGE,
  OUTREACH_NOT_EXPORTED_MESSAGE,
  OUTREACH_SENT_DATE_MESSAGE,
  OutreachList,
  OutreachMessageView,
  replyRate,
} from "@/lib/contracts/outreach";
import type { Role } from "@/lib/contracts/status";
import { addDays } from "@/lib/contracts/dashboard";
import { ApiClientError, setApiBaseUrl } from "./api";
import { apiCr012 } from "./api-cr012";
import { outreachApi } from "./api-cr015";
import { shellApi } from "./api-cr012-shell";
import { draftsApi } from "./api-m5";
import { mockToday } from "./mocks/outreach";
import { seedOutreach } from "./mocks/outreach-seed";
import { createHandlers } from "./mocks/handlers";
import { createMockDb } from "./mocks/state";

const db = createMockDb({ signedIn: true });
const server = setupServer(...createHandlers(db));

beforeAll(() => {
  setApiBaseUrl("http://localhost:3000");
  server.listen({ onUnhandledRequest: "error" });
});
afterEach(() => server.resetHandlers());
afterAll(() => server.close());
beforeEach(() => {
  Object.assign(db, createMockDb({ signedIn: true, roles: ["admin"] satisfies Role[] }));
  seedOutreach(db);
});

const company = (part: string) => {
  const c = db.companies.find((x) => x.domain.includes(part));
  if (!c) throw new Error(`no sample company for ${part}`);
  return c;
};
const draftOf = (part: string) => {
  const d = db.drafts.find((x) => x.company_id === company(part).id);
  if (!d) throw new Error(`no draft for ${part}`);
  return d;
};
const asReviewer = () => void (db.roles = ["reviewer"]);
const asResearcher = () => void (db.roles = ["researcher"]);

async function failure(p: Promise<unknown>): Promise<ApiClientError> {
  try {
    await p;
  } catch (e) {
    if (e instanceof ApiClientError) return e;
    throw e;
  }
  throw new Error("expected the call to fail");
}

const today = () => mockToday();

describe("the sample set shows every state without a server", () => {
  it("has sent messages that wait, replied, booked a meeting, got no reply, bounced, are due and carry a company note", async () => {
    const all = await outreachApi.listOutreach("all");
    const by = Object.fromEntries(all.items.map((m) => [m.company_name, m]));
    // Seven first messages and, since phase D, one follow-up (Pennine Haulage's, sent later). `by` keeps the last row of a name: the older first message.
    expect(all.items).toHaveLength(8);
    expect(by["Pennine Haulage"]).toMatchObject({ outcome: null, channel: "linkedin", follow_up_due: false });
    expect(by["Harbour Cold Chain"]).toMatchObject({ outcome: null, follow_up_due: true });
    expect(by["Atlas Distribution"].outcome).toBe("REPLIED");
    expect(by["Riverside Couriers"].outcome).toBe("MEETING");
    expect(by["Castle Storage"].outcome).toBe("NO_REPLY");
    expect(by["Fenland Freight"].outcome).toBe("BOUNCED");
    expect(by["Greenfield Logistics"].company_note).toBe("ON_HOLD");
    expect(all.items.filter((m) => m.company_note !== null)).toHaveLength(1);
  });

  it("an exported draft that is not marked yet can be marked, and one on hold shows the reason", async () => {
    const open = await draftsApi.getDraft(draftOf("kestrel").id);
    expect(open.state).toBe("EXPORTED");
    expect(open.outreach).toEqual({ can_mark_sent: true, blocked_reason: null, sent: null });
    const held = await draftsApi.getDraft(draftOf("orchard-haulage").id);
    expect(held.outreach?.can_mark_sent).toBe(false);
    expect(held.outreach?.blocked_reason).toContain("on hold");
    expect(held.outreach?.sent).toBeNull();
  });

  it("every draft carries `outreach`; only an exported one can be marked", async () => {
    for (const d of db.drafts) {
      const v = await draftsApi.getDraft(d.id);
      expect(v.outreach).toBeDefined();
      if (v.state !== "EXPORTED") expect(v.outreach?.can_mark_sent).toBe(false);
    }
  });

  it("a marked draft carries its message in `outreach.sent`", async () => {
    const v = await draftsApi.getDraft(draftOf("atlas-distribution").id);
    expect(v.outreach?.can_mark_sent).toBe(false);
    expect(v.outreach?.sent).toMatchObject({ company_name: "Atlas Distribution", outcome: "REPLIED", channel: "email" });
  });

  it("a Researcher can read but not mark (can_mark_sent is false for them)", async () => {
    asResearcher();
    expect((await draftsApi.getDraft(draftOf("kestrel").id)).outreach?.can_mark_sent).toBe(false);
  });
});

describe("Mark as sent", () => {
  it("records the channel and the day; the answer is the message, not the text", async () => {
    const draft = draftOf("kestrel");
    const sent = await outreachApi.markSent(draft.id, { channel: "email", sent_on: addDays(today(), -2) });
    expect(OutreachMessageView.safeParse(sent).success).toBe(true);
    expect(sent).toMatchObject({ draft_id: draft.id, company_name: "Kestrel Freight", channel: "email", sent_on: addDays(today(), -2), outcome: null, outcome_at: null, can_update: true, sent_by_you: true, company_note: null });
    // Nothing of the draft's text is in the answer.
    expect(JSON.stringify(sent)).not.toContain(draft.subject);
    // The draft now carries it, and cannot be marked again.
    const view = await draftsApi.getDraft(draft.id);
    expect(view.outreach).toMatchObject({ can_mark_sent: false, blocked_reason: null });
    expect(view.outreach?.sent?.id).toBe(sent.id);
  });

  it("defaults the day to today", async () => {
    const sent = await outreachApi.markSent(draftOf("kestrel").id, { channel: "linkedin" });
    expect(sent.sent_on).toBe(today());
    expect(sent.channel).toBe("linkedin");
  });

  it("marking twice is a 409 with the contract's sentence", async () => {
    const draft = draftOf("kestrel");
    await outreachApi.markSent(draft.id, { channel: "email" });
    const second = await failure(outreachApi.markSent(draft.id, { channel: "linkedin" }));
    expect(second.status).toBe(409);
    expect(second.message).toBe(OUTREACH_ALREADY_SENT_MESSAGE);
    expect((await outreachApi.listOutreach("all")).items.filter((m) => m.company_name === "Kestrel Freight")).toHaveLength(1);
  });

  it("a draft that has not left the product cannot be marked", async () => {
    const approved = await failure(outreachApi.markSent(draftOf("brightfield").id, { channel: "email" }));
    expect(approved.status).toBe(409);
    expect(approved.message).toBe(OUTREACH_NOT_EXPORTED_MESSAGE);
  });

  it("a hold stops a new mark, in the server's words", async () => {
    const e = await failure(outreachApi.markSent(draftOf("orchard-haulage").id, { channel: "email" }));
    expect(e.status).toBe(409);
    expect(e.message).toContain("on hold");
  });

  it("a Reviewer and an Admin may mark; a Researcher gets 403", async () => {
    asResearcher();
    const denied = await failure(outreachApi.markSent(draftOf("kestrel").id, { channel: "email" }));
    expect(denied.status).toBe(403);
    expect(denied.message).toContain("reviewer or admin");
    asReviewer();
    expect((await outreachApi.markSent(draftOf("kestrel").id, { channel: "email" })).can_update).toBe(true);
  });

  it("a day in the future, or more than a year back, is a 400 on `sent_on` with the contract's sentence", async () => {
    const future = await failure(outreachApi.markSent(draftOf("kestrel").id, { channel: "email", sent_on: addDays(today(), 1) }));
    expect(future.status).toBe(400);
    expect(future.fields.sent_on).toBe(OUTREACH_SENT_DATE_MESSAGE);
    const old = await failure(outreachApi.markSent(draftOf("kestrel").id, { channel: "email", sent_on: addDays(today(), -366) }));
    expect(old.fields.sent_on).toBe(OUTREACH_SENT_DATE_MESSAGE);
  });

  it("an unknown draft is a 404", async () => {
    expect((await failure(outreachApi.markSent("00000000-0000-4000-8000-0000000000ff", { channel: "email" }))).status).toBe(404);
  });

  it("the follow-up date is optional and kept when it is set (phase B uses it)", async () => {
    const sent = await outreachApi.markSent(draftOf("kestrel").id, { channel: "email", follow_up_on: addDays(today(), 5) });
    expect(sent.follow_up_on).toBe(addDays(today(), 5));
    expect(sent.follow_up_due).toBe(false);
  });

  it("the home numbers move by one contacted company", async () => {
    const before = (await apiCr012.getDashboardSummary()).outreach!;
    await outreachApi.markSent(draftOf("kestrel").id, { channel: "email" });
    const after = (await apiCr012.getDashboardSummary()).outreach!;
    expect(after.contacted).toBe(before.contacted + 1);
  });
});

describe("the outcome", () => {
  const find = async (name: string) => (await outreachApi.listOutreach("all")).items.find((m) => m.company_name === name && m.sequence !== 2)!;

  it("is set and answered with the message", async () => {
    const m = await find("Pennine Haulage");
    const saved = await outreachApi.setOutcome(m.id, "MEETING");
    expect(saved.outcome).toBe("MEETING");
    expect(saved.outcome_at).not.toBeNull();
    expect((await find("Pennine Haulage")).outcome).toBe("MEETING");
  });

  it("goes back to None yet with null", async () => {
    const m = await find("Atlas Distribution");
    const saved = await outreachApi.setOutcome(m.id, null);
    expect(saved.outcome).toBeNull();
    expect(saved.outcome_at).toBeNull();
  });

  it("a reply, a meeting or a bounce clears the follow-up date; no reply keeps it (decision 5)", async () => {
    const due = await find("Harbour Cold Chain");
    expect(due.follow_up_on).not.toBeNull();
    expect((await outreachApi.setOutcome(due.id, "NO_REPLY")).follow_up_on).not.toBeNull();
    expect((await outreachApi.setOutcome(due.id, "BOUNCED")).follow_up_on).toBeNull();
  });

  it("is still allowed while the company is on hold (a reply can arrive during a hold)", async () => {
    const held = await find("Greenfield Logistics");
    expect(held.company_note).toBe("ON_HOLD");
    expect((await outreachApi.setOutcome(held.id, "REPLIED")).outcome).toBe("REPLIED");
  });

  it("a Researcher gets 403, a Reviewer may", async () => {
    const m = await find("Pennine Haulage");
    asResearcher();
    const denied = await failure(outreachApi.setOutcome(m.id, "REPLIED"));
    expect(denied.status).toBe(403);
    asReviewer();
    expect((await outreachApi.setOutcome(m.id, "REPLIED")).outcome).toBe("REPLIED");
  });

  it("an unknown message is a 404", async () => {
    expect((await failure(outreachApi.setOutcome("nope", "REPLIED"))).status).toBe(404);
  });

  it("the answer is checked against the contract: a changed shape is an INVALID_RESPONSE, not a crash", async () => {
    const { http, HttpResponse } = await import("msw");
    server.use(http.put("*/api/outreach/:id/outcome", () => HttpResponse.json({ id: "x", outcome: "REPLIED" })));
    const e = await failure(outreachApi.setOutcome("x", "REPLIED"));
    expect(e.code).toBe("INVALID_RESPONSE");
  });
});

describe("the follow-up date (phase B screens; the route ships with phase A)", () => {
  const find = async (name: string) => (await outreachApi.listOutreach("all")).items.find((m) => m.company_name === name && m.sequence !== 2)!;

  it("is set and cleared", async () => {
    const m = await find("Pennine Haulage");
    expect((await outreachApi.setFollowUp(m.id, addDays(today(), 3))).follow_up_on).toBe(addDays(today(), 3));
    expect((await outreachApi.setFollowUp(m.id, null)).follow_up_on).toBeNull();
  });

  it("a date in the past or more than a year ahead is refused", async () => {
    const m = await find("Pennine Haulage");
    expect((await failure(outreachApi.setFollowUp(m.id, addDays(today(), -1)))).fields.follow_up_on).toBe(OUTREACH_FOLLOW_UP_DATE_MESSAGE);
    expect((await failure(outreachApi.setFollowUp(m.id, addDays(today(), 366)))).status).toBe(400);
  });

  it("is refused after a reply, a meeting or a bounce", async () => {
    const m = await find("Atlas Distribution");
    const e = await failure(outreachApi.setFollowUp(m.id, addDays(today(), 3)));
    expect(e.status).toBe(409);
    expect(e.message).toBe(OUTREACH_FOLLOW_UP_AFTER_OUTCOME_MESSAGE);
  });
});

describe("follow-up dates: Mark as sent, editing, and the Due numbers (phase B)", () => {
  const find = async (name: string) => (await outreachApi.listOutreach("all")).items.find((m) => m.company_name === name && m.sequence !== 2)!;
  const dueKeys = async () => (await shellApi.listNotifications()).notifications.filter((n) => n.kind === "follow_up_due").map((n) => ("company" in n ? n.company.name : ""));

  it("the sample set has a No reply message that keeps its date, so a Reviewer can change it", async () => {
    const m = await find("Castle Storage");
    expect(m.outcome).toBe("NO_REPLY");
    expect(m.follow_up_on).toBe(addDays(today(), 10));
    expect(m.follow_up_due).toBe(false);
    const moved = await outreachApi.setFollowUp(m.id, addDays(today(), 14));
    expect(moved.follow_up_on).toBe(addDays(today(), 14));
    expect(moved.outcome).toBe("NO_REPLY");
  });

  it("Mark as sent keeps a reminder date counted from today (a quick pick), not from the day it was sent", async () => {
    const sent = await outreachApi.markSent(draftOf("kestrel").id, { channel: "email", sent_on: addDays(today(), -4), follow_up_on: addDays(today(), 3) });
    expect(sent.follow_up_on).toBe(addDays(today(), 3));
    expect(sent.follow_up_due).toBe(false);
    expect(sent.outcome).toBeNull();
  });

  it("Mark as sent without a reminder stores no date", async () => {
    const sent = await outreachApi.markSent(draftOf("kestrel").id, { channel: "linkedin" });
    expect(sent.follow_up_on).toBeNull();
    expect(sent.follow_up_due).toBe(false);
  });

  it("Mark as sent refuses a date outside today to a year ahead, with the fixed sentence on the field, and marks nothing", async () => {
    const draft = draftOf("kestrel");
    for (const date of [addDays(today(), -1), addDays(today(), 366)]) {
      const e = await failure(outreachApi.markSent(draft.id, { channel: "email", follow_up_on: date }));
      expect(e.status).toBe(400);
      expect(e.fields.follow_up_on).toBe(OUTREACH_FOLLOW_UP_DATE_MESSAGE);
    }
    expect((await draftsApi.getDraft(draft.id)).outreach?.sent).toBeNull();
    // The last day of the range is fine.
    expect((await outreachApi.markSent(draft.id, { channel: "email", follow_up_on: addDays(today(), 365) })).follow_up_on).toBe(addDays(today(), 365));
  });

  it("a date of today makes the message due at once: the Due count and the list follow, and the bell lists it", async () => {
    const m = await find("Pennine Haulage");
    expect((await outreachApi.listOutreach("due")).counts.due).toBe(1);
    const saved = await outreachApi.setFollowUp(m.id, today());
    expect(saved.follow_up_due).toBe(true);
    const due = await outreachApi.listOutreach("due");
    expect(due.counts.due).toBe(2);
    expect(due.items.map((i) => i.company_name).sort()).toEqual(["Harbour Cold Chain", "Pennine Haulage"]);
    expect((await apiCr012.getDashboardSummary()).outreach?.follow_ups_due).toBe(2);
    expect((await dueKeys()).sort()).toEqual(["Harbour Cold Chain", "Pennine Haulage"]);
  });

  it("clearing the date, or moving it to a later day, takes a due message out of Due, out of the Home number and out of the bell", async () => {
    const m = await find("Harbour Cold Chain");
    expect(m.follow_up_due).toBe(true);
    expect(await dueKeys()).toEqual(["Harbour Cold Chain"]);
    const cleared = await outreachApi.setFollowUp(m.id, null);
    expect(cleared).toMatchObject({ follow_up_on: null, follow_up_due: false });
    expect((await outreachApi.listOutreach("due")).counts.due).toBe(0);
    expect((await apiCr012.getDashboardSummary()).outreach?.follow_ups_due).toBe(0);
    expect(await dueKeys()).toEqual([]);

    const again = await outreachApi.setFollowUp(m.id, today());
    expect(again.follow_up_due).toBe(true);
    expect(await dueKeys()).toEqual(["Harbour Cold Chain"]);
    const later = await outreachApi.setFollowUp(m.id, addDays(today(), 5));
    expect(later).toMatchObject({ follow_up_on: addDays(today(), 5), follow_up_due: false });
    expect(await dueKeys()).toEqual([]);
  });

  it("an outcome takes the message out of the bell, and a No reply keeps a date that has arrived out of it too", async () => {
    const m = await find("Harbour Cold Chain");
    expect(await dueKeys()).toEqual(["Harbour Cold Chain"]);
    const noReply = await outreachApi.setOutcome(m.id, "NO_REPLY");
    expect(noReply.follow_up_on).not.toBeNull(); // No reply keeps the date ...
    expect(noReply.follow_up_due).toBe(false); // ... but it is no longer due
    expect(await dueKeys()).toEqual([]);
    // The date can still be changed while No reply stands.
    expect((await outreachApi.setFollowUp(m.id, addDays(today(), 6))).follow_up_on).toBe(addDays(today(), 6));
    // Back to None yet: the date is in the future now, so the bell has nothing to say about it.
    await outreachApi.setOutcome(m.id, null);
    expect(await dueKeys()).toEqual([]);
  });

  it("a reply, a meeting or a bounce clears the date and refuses a new one, with the server's sentence", async () => {
    const m = await find("Pennine Haulage");
    for (const outcome of ["REPLIED", "MEETING", "BOUNCED"] as const) {
      await outreachApi.setOutcome(m.id, outcome);
      const e = await failure(outreachApi.setFollowUp(m.id, addDays(today(), 3)));
      expect(e.status).toBe(409);
      expect(e.message).toBe(OUTREACH_FOLLOW_UP_AFTER_OUTCOME_MESSAGE);
      // Clearing is always allowed, and says nothing was wrong.
      expect((await outreachApi.setFollowUp(m.id, null)).follow_up_on).toBeNull();
    }
  });

  it("only a Reviewer or Admin may change a date: a Researcher gets 403 and reads the date", async () => {
    const m = await find("Pennine Haulage");
    asResearcher();
    expect((await failure(outreachApi.setFollowUp(m.id, addDays(today(), 3)))).status).toBe(403);
    expect((await failure(outreachApi.setFollowUp(m.id, null))).status).toBe(403);
    const read = (await outreachApi.listOutreach("all")).items.find((i) => i.id === m.id)!;
    expect(read.follow_up_on).toBe(m.follow_up_on);
    expect(read.can_update).toBe(false);
    // The bell is for every role.
    expect(await dueKeys()).toEqual(["Harbour Cold Chain"]);
  });
});

describe("the Outreach list", () => {
  it("is newest sent date first, and the counts are the whole organization's whatever the filter", async () => {
    const all = await outreachApi.listOutreach("all");
    expect(all.items.map((m) => m.sent_on)).toEqual([...all.items.map((m) => m.sent_on)].sort().reverse());
    expect(all.counts).toEqual({ all: 8, no_outcome: 3, due: 1 }); // eight messages: the follow-up of Pennine Haulage counts as a message (it has an outcome)
    expect((await outreachApi.listOutreach("no_outcome")).counts).toEqual(all.counts);
    expect((await outreachApi.listOutreach("due")).counts).toEqual(all.counts);
  });

  it("Waiting for outcome lists only messages with no outcome; Due only those whose date has arrived", async () => {
    const waiting = await outreachApi.listOutreach("no_outcome");
    expect(waiting.items.map((m) => m.company_name).sort()).toEqual(["Greenfield Logistics", "Harbour Cold Chain", "Pennine Haulage"]);
    const due = await outreachApi.listOutreach("due");
    expect(due.items.map((m) => m.company_name)).toEqual(["Harbour Cold Chain"]);
    expect(due.items.every((m) => m.follow_up_due && m.outcome === null)).toBe(true);
  });

  it("an outcome takes a message out of both lists, and an empty list is an empty list, not an error", async () => {
    const due = (await outreachApi.listOutreach("due")).items[0];
    await outreachApi.setOutcome(due.id, "NO_REPLY");
    expect((await outreachApi.listOutreach("due")).items).toEqual([]);
    expect((await outreachApi.listOutreach("due")).counts.due).toBe(0);
  });

  it("every role may read it", async () => {
    asResearcher();
    const list = await outreachApi.listOutreach();
    expect(list.items).toHaveLength(8);
    expect(list.items.every((m) => m.can_update === false)).toBe(true);
    asReviewer();
    expect((await outreachApi.listOutreach()).items.every((m) => m.can_update)).toBe(true);
  });

  it("the answer never carries a message text, a subject or a person", async () => {
    const text = JSON.stringify(await outreachApi.listOutreach());
    for (const d of db.drafts) expect(text).not.toContain(d.subject);
    expect(text).not.toMatch(/@|linkedin\.com\/in\//);
  });

  it("is parsed with the contract's schema", async () => {
    expect(OutreachList.safeParse(await outreachApi.listOutreach()).success).toBe(true);
  });

  it("a signed-out request is a 401", async () => {
    db.signedIn = false;
    expect((await failure(outreachApi.listOutreach())).status).toBe(401);
  });
});

describe("a company's sent messages", () => {
  it("are listed newest first with the same labels", async () => {
    const out = await outreachApi.companyOutreach(company("harbour-coldchain").id);
    expect(CompanyOutreach.safeParse(out).success).toBe(true);
    expect(out.messages).toHaveLength(1);
    expect(out.messages[0]).toMatchObject({ company_name: "Harbour Cold Chain", follow_up_due: true });
  });

  it("a company with nothing sent has an empty list, an unknown company is a 404", async () => {
    expect((await outreachApi.companyOutreach(company("northwind").id)).messages).toEqual([]);
    expect((await failure(outreachApi.companyOutreach("nope"))).status).toBe(404);
  });
});

describe("Home carries the numbers, counted from the rows", () => {
  it("the summary has `outreach` and the reply rate follows the contract's one rule", async () => {
    const summary = await apiCr012.getDashboardSummary();
    expect(DashboardSummary.safeParse(summary).success).toBe(true);
    // 7 sent messages to 7 companies: Atlas replied, Riverside booked a meeting; Harbour is due.
    // The sample set also has one do-not-contact company (phase C shows it being refused by a campaign); it is not a lead.
    const leads = db.companies.filter((c) => c.status !== "SUPPRESSED" && c.status !== "BLOCKED_EXISTING_CLIENT" && c.status !== "DUPLICATE").length;
    expect(leads).toBe(db.companies.length - 1);
    expect(summary.outreach).toEqual({ leads_total: leads, contacted: 7, replied: 2, meetings: 1, follow_ups_due: 1 });
    expect(replyRate(summary.outreach!)).toBe(28.6);
  });

  it("a new outcome moves the numbers at once", async () => {
    const waiting = (await outreachApi.listOutreach("no_outcome")).items.find((m) => m.company_name === "Pennine Haulage")!;
    await outreachApi.setOutcome(waiting.id, "MEETING");
    const n = (await apiCr012.getDashboardSummary()).outreach!;
    expect(n).toMatchObject({ contacted: 7, replied: 3, meetings: 2 });
  });

  it("a company counts once however many messages it has, and a meeting counts as a reply", async () => {
    // Two messages to one company are not possible through the product (one per draft, one draft per exported version), so the count is by company.
    const rows = db.outreach!;
    rows.push({ ...rows[0], id: "dup", draft_id: "00000000-0000-4000-8000-0000000000aa" });
    const n = (await apiCr012.getDashboardSummary()).outreach!;
    expect(n.contacted).toBe(7);
  });

  it("the reply rate is null (shown as n/a) before anything was sent", async () => {
    Object.assign(db, createMockDb({ signedIn: true }));
    const n = (await apiCr012.getDashboardSummary()).outreach!;
    expect(n).toEqual({ leads_total: 0, contacted: 0, replied: 0, meetings: 0, follow_ups_due: 0 });
    expect(replyRate(n)).toBeNull();
  });

  it("stored mock state written before CR-015 (no `outreach` field) still works", async () => {
    const old = createMockDb({ signedIn: true });
    delete (old as { outreach?: unknown }).outreach;
    Object.assign(db, old);
    delete (db as { outreach?: unknown }).outreach;
    expect((await outreachApi.listOutreach()).counts).toEqual({ all: 0, no_outcome: 0, due: 0 });
  });
});
