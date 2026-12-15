import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { setupServer } from "msw/node";
import { DraftView } from "@/lib/contracts/draft";
import {
  FOLLOW_UP_ALREADY_SENT_MESSAGE,
  FOLLOW_UP_BLOCKED_MESSAGE,
  FOLLOW_UP_NOT_NEEDED_MESSAGE,
  FOLLOW_UP_NOTE,
  FOLLOW_UP_OUTCOME_MESSAGE,
  FOLLOW_UP_ROLE_MESSAGE,
} from "@/lib/contracts/followup";
import { OutreachList, type OutreachMessageView } from "@/lib/contracts/outreach";
import type { Role } from "@/lib/contracts/status";
import { ApiClientError, setApiBaseUrl } from "./api";
import { apiCr012 } from "./api-cr012";
import { campaignApi } from "./api-campaign";
import { outreachApi } from "./api-cr015";
import { followUpApi } from "./api-followup";
import { draftsApi } from "./api-m5";
import { requestFollowUpAndWait } from "./drafts-generate";
import { createHandlers } from "./mocks/handlers";
import { seedOutreach } from "./mocks/outreach-seed";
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

const SPRING = "00000000-0000-4000-a000-000000000001";
const UNKNOWN = "00000000-0000-4000-8000-0000000000ff";

const asReviewer = () => void (db.roles = ["reviewer"]);
const asResearcher = () => void (db.roles = ["researcher"]);
const asAdmin = () => void (db.roles = ["admin"]);

async function failure(p: Promise<unknown>): Promise<ApiClientError> {
  try {
    await p;
  } catch (e) {
    if (e instanceof ApiClientError) return e;
    throw e;
  }
  throw new Error("expected the call to fail");
}

const list = async () => OutreachList.parse(await outreachApi.listOutreach("all"));
/** The sent FIRST message of a sample company (a company can also have a sent follow-up row). */
async function firstOf(name: string): Promise<OutreachMessageView> {
  const found = (await list()).items.find((m) => m.company_name === name && m.sequence !== 2);
  if (!found) throw new Error(`no sent first message for ${name}`);
  return found;
}
const company = (part: string) => {
  const c = db.companies.find((x) => x.domain.includes(part));
  if (!c) throw new Error(`no sample company for ${part}`);
  return c;
};
const editBody = (view: DraftView) => ({ subject: view.subject, segments: view.segments.map((s) => ({ type: s.type, text: s.text, fact_ids: s.fact_ids })) });
const todayIso = () => new Date().toISOString().slice(0, 10);

describe("the sample set carries a follow-up case for every state", () => {
  it("fills sequence on every message and follow_up_draft on every first message", async () => {
    const all = (await list()).items;
    expect(all).toHaveLength(8);
    for (const m of all) expect(m.sequence === 1 || m.sequence === 2).toBe(true);
    for (const m of all.filter((x) => x.sequence === 1)) expect(m.follow_up_draft).toBeDefined();
    for (const m of all.filter((x) => x.sequence === 2)) expect(m.follow_up_draft).toBeUndefined();
  });

  it("an eligible message: no outcome yet, the button is on", async () => {
    const m = await firstOf("Harbour Cold Chain");
    expect(m.follow_up_draft).toEqual({ draft: null, can_request: true, reason: null });
  });

  it("a No reply message with a follow-up draft waiting in Approvals", async () => {
    const m = await firstOf("Castle Storage");
    expect(m.outcome).toBe("NO_REPLY");
    expect(m.follow_up_draft?.draft).toMatchObject({ state: "DRAFT_READY", version: 1 });
    const queue = await draftsApi.getQueue();
    const row = queue.items.find((i) => i.sequence === 2);
    expect(row?.company_name).toBe("Castle Storage");
    expect(queue.items.filter((i) => i.sequence !== 2).every((i) => i.company_name !== "Castle Storage" || i.id !== row?.id)).toBe(true);
  });

  it("a Replied message gives the outcome as the reason, a held company gives the hold, a sent follow-up gives the already-sent sentence", async () => {
    expect((await firstOf("Atlas Distribution")).follow_up_draft).toEqual({ draft: null, can_request: false, reason: FOLLOW_UP_OUTCOME_MESSAGE });
    expect((await firstOf("Greenfield Logistics")).follow_up_draft).toEqual({ draft: null, can_request: false, reason: FOLLOW_UP_BLOCKED_MESSAGE });
    const pennine = await firstOf("Pennine Haulage");
    expect(pennine.follow_up_draft).toMatchObject({ can_request: false, reason: FOLLOW_UP_ALREADY_SENT_MESSAGE, draft: { state: "EXPORTED" } });
  });

  it("a sent follow-up is its own row with sequence 2, and the company page lists both messages", async () => {
    const sent = (await list()).items.filter((m) => m.company_name === "Pennine Haulage");
    expect(sent.map((m) => m.sequence).sort()).toEqual([1, 2]);
    const own = await outreachApi.companyOutreach(company("pennine").id);
    expect(own.messages.map((m) => m.sequence).sort()).toEqual([1, 2]);
  });

  it("a Reviewer-only viewer gets the role sentence as the reason on a message that would otherwise be eligible", async () => {
    asReviewer();
    const m = await firstOf("Harbour Cold Chain");
    expect(m.follow_up_draft).toEqual({ draft: null, can_request: false, reason: FOLLOW_UP_ROLE_MESSAGE });
  });

  it("counts the company with a follow-up once: Home keeps 7 contacted, 2 replied, 1 meeting", async () => {
    const n = (await apiCr012.getDashboardSummary()).outreach!;
    expect(n).toMatchObject({ contacted: 7, replied: 2, meetings: 1, follow_ups_due: 1 });
    const spring = (await campaignApi.get(SPRING)).campaign.funnel;
    expect(spring).toMatchObject({ sent: 4, replied: 2, meetings: 1, follow_ups_due: 1 });
  });
});

describe("POST /api/drafts/follow-up", () => {
  it("writes a clean follow-up: sequence 2, version 1, the first message it follows, and the same checks as a first message", async () => {
    const m = await firstOf("Harbour Cold Chain");
    const written = DraftView.parse(await requestFollowUpAndWait(m.id));
    expect(written).toMatchObject({ sequence: 2, version: 1, state: "DRAFT_READY", company_name: "Harbour Cold Chain" });
    expect(written.follow_up_to).toEqual({ outreach_id: m.id, first_draft_id: m.draft_id, sent_on: m.sent_on, channel: "email", outcome: null });
    expect(written.validation).toEqual({ passed: true, failures: [] });
    expect(written.warnings).toEqual(["SELF_APPROVAL"]); // the same warning a first message gets when the person who wrote it may approve it
    expect(written.can).toMatchObject({ approve: true, edit: true, reject: true });
  });

  it("writes text that is short, honest and cites only facts the first message cited", async () => {
    const m = await firstOf("Harbour Cold Chain");
    const first = await draftsApi.getDraft(m.draft_id);
    const written = await requestFollowUpAndWait(m.id);
    const allowed = new Set(first.segments.flatMap((s) => s.fact_ids));
    const cited = written.segments.flatMap((s) => s.fact_ids);
    expect(cited.length).toBeGreaterThan(0);
    for (const id of cited) expect(allowed.has(id)).toBe(true);
    expect(written.segments.length).toBeLessThanOrEqual(5);
    const text = `${written.subject} ${written.segments.map((s) => s.text).join(" ")}`;
    expect(text).not.toMatch(/as we discussed|our call|you replied|you mentioned/i);
    expect(text).not.toMatch(/[\u2013\u2014]/);
  });

  it("does not touch the first message: its draft, its version and its queue state stay as they were", async () => {
    const m = await firstOf("Harbour Cold Chain");
    const before = await draftsApi.getDraft(m.draft_id);
    await requestFollowUpAndWait(m.id);
    const after = await draftsApi.getDraft(m.draft_id);
    expect(after.version).toBe(before.version);
    expect(after.state).toBe(before.state);
    expect(after.sequence ?? 1).toBe(1);
  });

  it("shows up in the queue as a follow-up, in the company's drafts after the first-message chain, and on the Outreach list", async () => {
    const m = await firstOf("Harbour Cold Chain");
    const written = await requestFollowUpAndWait(m.id);
    expect((await draftsApi.getQueue()).items.find((i) => i.id === written.id)?.sequence).toBe(2);
    const drafts = (await draftsApi.getCompanyDrafts(company("harbour").id)).drafts;
    expect(drafts.map((d) => d.sequence)).toEqual([1, 2]);
    expect((await firstOf("Harbour Cold Chain")).follow_up_draft?.draft).toEqual({ id: written.id, state: "DRAFT_READY", version: 1 });
  });

  it("works for a researcher and for an admin, and a Reviewer-only person gets 403 with the contract's sentence and nothing is written", async () => {
    const m = await firstOf("Harbour Cold Chain");
    asReviewer();
    const e = await failure(followUpApi.request(m.id));
    expect(e.status).toBe(403);
    expect(e.message).toBe(FOLLOW_UP_ROLE_MESSAGE);
    expect(db.drafts.filter((d) => d.sequence === 2)).toHaveLength(2); // the two sample follow-ups only
    asResearcher();
    expect((await requestFollowUpAndWait(m.id)).sequence).toBe(2);
    asAdmin();
    expect((await requestFollowUpAndWait(m.id)).version).toBe(2);
  });

  it("refuses each ineligible case in the server's words: a reply, a hold, an already sent follow-up", async () => {
    const atlas = await failure(followUpApi.request((await firstOf("Atlas Distribution")).id));
    expect([atlas.status, atlas.message]).toEqual([409, FOLLOW_UP_OUTCOME_MESSAGE]);
    const greenfield = await failure(followUpApi.request((await firstOf("Greenfield Logistics")).id));
    expect([greenfield.status, greenfield.message]).toEqual([409, FOLLOW_UP_BLOCKED_MESSAGE]);
    const pennine = await failure(followUpApi.request((await firstOf("Pennine Haulage")).id));
    expect([pennine.status, pennine.message]).toEqual([409, FOLLOW_UP_ALREADY_SENT_MESSAGE]);
  });

  it("refuses a meeting and a bounce with the outcome sentence", async () => {
    for (const name of ["Riverside Couriers", "Fenland Freight"]) {
      const e = await failure(followUpApi.request((await firstOf(name)).id));
      expect([e.status, e.message]).toEqual([409, FOLLOW_UP_OUTCOME_MESSAGE]);
    }
  });

  it("answers 404 for an unknown id and for the id of a follow-up message (a follow-up has no follow-up)", async () => {
    expect((await failure(followUpApi.request(UNKNOWN))).status).toBe(404);
    const sentFollowUp = (await list()).items.find((m) => m.sequence === 2)!;
    expect((await failure(followUpApi.request(sentFollowUp.id))).status).toBe(404);
  });

  it("answers 400 for a body that is not a message id", async () => {
    const e = await failure(followUpApi.request("not-an-id"));
    expect(e.status).toBe(400);
  });

  it("goes through the waiting task like a first draft when the AI step is slow (202), and resumes by polling", async () => {
    const m = await firstOf("Harbour Cold Chain");
    company("harbour").domain = "harbour-queue.example";
    const pending = await followUpApi.request(m.id);
    expect("task_id" in pending).toBe(true);
    const waited: unknown[] = [];
    const done = await requestFollowUpAndWait(m.id, (w) => waited.push(w), { intervalMs: 0, sleep: async () => undefined });
    expect(done).toMatchObject({ sequence: 2, version: 1 });
    expect(waited.length).toBeGreaterThan(0);
    // The poll created exactly one follow-up for the task it answered (the first request left its own task open).
    expect(db.drafts.filter((d) => d.company_id === company("harbour").id && d.sequence === 2)).toHaveLength(1);
  });

  it("Write again: a new version while the newest is waiting, rejected or needs a person; the old waiting one is Replaced", async () => {
    const m = await firstOf("Harbour Cold Chain");
    const v1 = await requestFollowUpAndWait(m.id);
    const v2 = await requestFollowUpAndWait(m.id);
    expect(v2).toMatchObject({ version: 2, sequence: 2, state: "DRAFT_READY" });
    expect((await draftsApi.getDraft(v1.id)).state).toBe("EDITED");
    await draftsApi.reject(v2.id, { reason: "Too pushy for a first nudge." });
    const v3 = await requestFollowUpAndWait(m.id);
    expect(v3.version).toBe(3);
    // The chains count on their own: the first message is still version 1.
    expect((await draftsApi.getDraft(m.draft_id)).version).toBe(1);
  });

  it("refuses a second request while the follow-up is approved or copied, without writing", async () => {
    const m = await firstOf("Harbour Cold Chain");
    const v1 = await requestFollowUpAndWait(m.id);
    await draftsApi.approve(v1.id);
    expect((await failure(followUpApi.request(m.id))).status).toBe(409);
    await draftsApi.copy(v1.id, "email");
    const e = await failure(followUpApi.request(m.id));
    expect(e.message).toBe(FOLLOW_UP_ALREADY_SENT_MESSAGE);
    expect(db.drafts.filter((d) => d.company_id === company("harbour").id && d.sequence === 2)).toHaveLength(1);
  });

  it("a follow-up that fails the V7 check comes back as needing a person, with the failing line, and the button offers Write it again", async () => {
    const m = await firstOf("Harbour Cold Chain");
    company("harbour").domain = "harbour-familiar.example";
    const written = await requestFollowUpAndWait(m.id);
    expect(written.state).toBe("NEEDS_RESOLUTION");
    expect(written.validation?.passed).toBe(false);
    expect(written.validation?.failures[0]).toMatchObject({ rule: "V7", segment: 0 });
    expect(written.can).toMatchObject({ approve: false, edit: false, copy: false, export: false });
    const row = await firstOf("Harbour Cold Chain");
    expect(row.follow_up_draft).toMatchObject({ can_request: true, draft: { state: "NEEDS_RESOLUTION" } });
  });
});

describe("editing a follow-up (check V7)", () => {
  async function written() {
    const m = await firstOf("Harbour Cold Chain");
    return requestFollowUpAndWait(m.id);
  }

  it("refuses a sentence that claims a call, with a V7 line under that sentence, and saves nothing", async () => {
    const v1 = await written();
    const body = editBody(v1);
    body.segments[1] = { ...body.segments[1], text: "As we discussed on our call, I am sending the review over." };
    const e = await failure(draftsApi.edit(v1.id, body));
    expect(e.status).toBe(400);
    expect(e.code).toBe("VALIDATION_FAILED");
    expect(e.fields["segments.1"]).toMatch(/^V7: /);
    expect(e.fields["segments.1"]).not.toMatch(/as we discussed/i);
    expect((await draftsApi.getDraft(v1.id)).state).toBe("DRAFT_READY");
    expect((await draftsApi.getCompanyDrafts(company("harbour").id)).drafts.filter((d) => d.sequence === 2)).toHaveLength(1);
  });

  it("also refuses a claim in the subject", async () => {
    const v1 = await written();
    const e = await failure(draftsApi.edit(v1.id, { ...editBody(v1), subject: "Thanks for your reply" }));
    expect(e.fields.subject).toMatch(/^V7: /);
  });

  it("saves a clean edit as the next version of the follow-up chain and keeps what it follows", async () => {
    const v1 = await written();
    const body = editBody(v1);
    body.segments[2] = { ...body.segments[2], text: "Would a one-page summary of the review be useful?" };
    const v2 = await draftsApi.edit(v1.id, body);
    expect(v2).toMatchObject({ version: 2, sequence: 2, state: "DRAFT_READY" });
    expect(v2.follow_up_to?.first_draft_id).toBe(v1.follow_up_to?.first_draft_id);
  });

  it("does not apply V7 to a first message", async () => {
    const m = await firstOf("Castle Storage");
    const first = await draftsApi.getDraft(m.draft_id);
    // The first message is exported, so an edit is refused for its state; this checks the refusal is not a V7 line.
    const body = editBody(first);
    body.segments[0] = { ...body.segments[0], text: "As we discussed on our call, here is the review." };
    const e = await failure(draftsApi.edit(first.id, body));
    expect(Object.values(e.fields).join(" ")).not.toMatch(/V7/);
  });
});

describe("after the first message gets a reply, a meeting or a bounce", () => {
  it("turns Approve, Edit, Copy and Export off with the not-needed warning, keeps Reject, and refuses a request in the server's words", async () => {
    const m = await firstOf("Harbour Cold Chain");
    const v1 = await requestFollowUpAndWait(m.id);
    await outreachApi.setOutcome(m.id, "REPLIED");
    const view = await draftsApi.getDraft(v1.id);
    expect(view.warnings).toContain("FOLLOW_UP_NOT_NEEDED");
    expect(view.can).toMatchObject({ approve: false, edit: false, copy: false, export: false, reject: true });
    expect(view.follow_up_to?.outcome).toBe("REPLIED");
    expect((await failure(draftsApi.approve(v1.id))).message).toBe(FOLLOW_UP_NOT_NEEDED_MESSAGE);
    expect((await failure(draftsApi.edit(v1.id, editBody(v1)))).message).toBe(FOLLOW_UP_NOT_NEEDED_MESSAGE);
    expect((await failure(followUpApi.request(m.id))).message).toBe(FOLLOW_UP_OUTCOME_MESSAGE);
    // Reject still works, and the warning goes quiet once it is rejected.
    const rejected = await draftsApi.reject(v1.id, { reason: "They already replied." });
    expect(rejected.state).toBe("REJECTED");
  });

  it("an approved follow-up cannot be copied once a bounce is recorded", async () => {
    const m = await firstOf("Harbour Cold Chain");
    const v1 = await requestFollowUpAndWait(m.id);
    await draftsApi.approve(v1.id);
    await outreachApi.setOutcome(m.id, "BOUNCED");
    expect((await failure(draftsApi.copy(v1.id, "email"))).message).toBe(FOLLOW_UP_NOT_NEEDED_MESSAGE);
  });

  it("a first message never carries the not-needed warning", async () => {
    const m = await firstOf("Atlas Distribution");
    expect((await draftsApi.getDraft(m.draft_id)).warnings).not.toContain("FOLLOW_UP_NOT_NEEDED");
  });
});

describe("approve one by one, copy, mark as sent", () => {
  it("marks a follow-up as sent like any exported draft: its own row, the first message's reminder cleared, the company counted once", async () => {
    const first = await firstOf("Harbour Cold Chain");
    expect(first.follow_up_due).toBe(true);
    const before = (await apiCr012.getDashboardSummary()).outreach!;
    const v1 = await requestFollowUpAndWait(first.id);
    expect(v1.outreach?.can_mark_sent).toBe(false); // not exported yet
    await draftsApi.approve(v1.id);
    await draftsApi.copy(v1.id, "email");
    const exported = await draftsApi.getDraft(v1.id);
    expect(exported.state).toBe("EXPORTED");
    expect(exported.outreach?.can_mark_sent).toBe(true);

    const sent = await outreachApi.markSent(v1.id, { channel: "email", sent_on: todayIso() });
    expect(sent).toMatchObject({ draft_id: v1.id, sequence: 2, channel: "email" });
    expect(sent.follow_up_draft).toBeUndefined();

    const after = await list();
    expect(after.items).toHaveLength(9);
    const parent = after.items.find((m) => m.id === first.id)!;
    expect(parent.follow_up_on).toBeNull();
    expect(parent.follow_up_due).toBe(false);
    expect(parent.follow_up_draft).toMatchObject({ can_request: false, reason: FOLLOW_UP_ALREADY_SENT_MESSAGE });

    const n = (await apiCr012.getDashboardSummary()).outreach!;
    expect(n.contacted).toBe(before.contacted);
    expect(n.follow_ups_due).toBe(before.follow_ups_due - 1);
    expect(n.replied).toBe(before.replied);
    const spring = (await campaignApi.get(SPRING)).campaign.funnel;
    expect(spring.sent).toBe(4);
    expect(spring.follow_ups_due).toBe(0);
  });

  it("a reply on the follow-up makes the company replied once", async () => {
    const first = await firstOf("Harbour Cold Chain");
    const v1 = await requestFollowUpAndWait(first.id);
    await draftsApi.approve(v1.id);
    await draftsApi.copy(v1.id, "linkedin");
    const sent = await outreachApi.markSent(v1.id, { channel: "linkedin" });
    const before = (await apiCr012.getDashboardSummary()).outreach!;
    await outreachApi.setOutcome(sent.id, "REPLIED");
    const after = (await apiCr012.getDashboardSummary()).outreach!;
    expect(after.replied).toBe(before.replied + 1);
    expect(after.contacted).toBe(before.contacted);
    expect((await campaignApi.get(SPRING)).campaign.funnel.replied).toBe(3);
  });

  it("the funnel's draft counts follow the first message only: a waiting follow-up does not change draft ready or approved", async () => {
    const before = (await campaignApi.get(SPRING)).campaign.funnel;
    const first = await firstOf("Harbour Cold Chain");
    await requestFollowUpAndWait(first.id);
    const after = (await campaignApi.get(SPRING)).campaign.funnel;
    expect(after.draft_ready).toBe(before.draft_ready);
    expect(after.approved).toBe(before.approved);
    expect(after.companies).toBe(before.companies);
  });

  it("every follow-up text and sentence the mock shows is free of em and en dashes", async () => {
    const first = await firstOf("Harbour Cold Chain");
    const v1 = await requestFollowUpAndWait(first.id);
    const everything = [FOLLOW_UP_NOTE, v1.subject, ...v1.segments.map((s) => s.text)].join(" ");
    expect(everything).not.toMatch(/[\u2013\u2014]/);
  });
});
