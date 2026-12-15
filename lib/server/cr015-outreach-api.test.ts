/**
 * CR-015 outreach workspace, phase A, API half: C15-A01 to C15-A04 and C15-A06 of milestone-05b-outreach/milestone.md, plus the isolation (C15-S01, API side).
 * Offline: fake store, the routes are called directly, no network, no AI. A draft is seeded in the state a case needs; the full path (approve, copy, mark as sent)
 * is also run through the real routes once. Nothing is ever sent: a spy on `fetch` proves no other system is called.
 * The wording of the screens is WS-FE's; this file proves the BACKEND rules (who may, which draft, which company, which dates, what is audited, what is counted).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  CompanyOutreach,
  CopyDraftResponse,
  DashboardSummary,
  DraftView,
  OUTREACH_ALREADY_SENT_MESSAGE,
  OUTREACH_FOLLOW_UP_AFTER_OUTCOME_MESSAGE,
  OUTREACH_FOLLOW_UP_DATE_MESSAGE,
  OUTREACH_LIST_MAX,
  OUTREACH_NOT_EXPORTED_MESSAGE,
  OUTREACH_OUTCOMES,
  OUTREACH_SENT_DATE_MESSAGE,
  OutreachList,
  OutreachMessageView,
  addDays,
  replyRate,
  type CompanyStatus,
  type DraftState,
  type OutreachOutcome,
} from "@/lib/contracts";
import { GET as getOutreach } from "@/app/api/outreach/route";
import { PUT as putOutcome } from "@/app/api/outreach/[id]/outcome/route";
import { PUT as putFollowUp } from "@/app/api/outreach/[id]/follow-up/route";
import { GET as getCompanyOutreach } from "@/app/api/companies/[id]/outreach/route";
import { POST as postSent } from "@/app/api/drafts/[id]/sent/route";
import { POST as postApprove } from "@/app/api/drafts/[id]/approve/route";
import { POST as postCopy } from "@/app/api/drafts/[id]/copy/route";
import { GET as getDraft } from "@/app/api/drafts/[id]/route";
import { GET as getSummary } from "@/app/api/dashboard/summary/route";
import type { DraftRow } from "@/lib/domain/draft-facts";
import { setDeps } from "./deps";
import { setDraftClock } from "./draft-service";
import { fakeDeps, FakeStore } from "./fake-store";
import { setOutreachClock } from "./outreach-service";
import type { NewCompany } from "./store";

const ORG = "aaaaaaaa-0000-4000-8000-000000000001";
const ORG_B = "bbbbbbbb-0000-4000-8000-000000000002";
const ADMIN = "11111111-0000-4000-8000-000000000001";
const RESEARCHER = "11111111-0000-4000-8000-000000000002";
const REVIEWER = "11111111-0000-4000-8000-000000000003";
const REVIEWER_2 = "11111111-0000-4000-8000-000000000004";
const ADMIN_B = "22222222-0000-4000-8000-000000000001";
const UNKNOWN_ID = "99999999-0000-4000-8000-000000000009";
const NOW = "2026-12-15T09:00:00.000Z";
const TODAY = "2026-12-15";
const SUBJECT = "Your new Leeds clinic";
const SENTENCES = ["Your newest clinic opened in Leeds in October.", "Would it help to fill those roles faster?"];

let store: FakeStore;

const as = (id: string | null) => setDeps(fakeDeps(store, id ? { id, email: `${id}@example.test` } : null));
const req = (method: string, body?: unknown, url = "http://x/api/x") => new Request(url, { method, body: body === undefined ? undefined : JSON.stringify(body) });
const idp = (id: string) => ({ params: Promise.resolve({ id }) });
const audits = (a: string) => store.audits.filter((x) => x.action === a);
const body = async (res: Response) => (await res.json()) as { error?: { code: string; message: string; fields?: Record<string, string> } } & Record<string, unknown>;

const sent = (draftId: string, b: unknown = { channel: "email" }) => postSent(req("POST", b), idp(draftId));
const outcome = (id: string, o: OutreachOutcome | null) => putOutcome(req("PUT", { outcome: o }), idp(id));
const followUp = (id: string, d: string | null) => putFollowUp(req("PUT", { follow_up_on: d }), idp(id));
const list = async (filter?: string) => {
  const res = await getOutreach(req("GET", undefined, `http://x/api/outreach${filter ? `?filter=${filter}` : ""}`));
  expect(res.status).toBe(200);
  return OutreachList.parse(await res.json());
};
const summary = async () => {
  const res = await getSummary();
  expect(res.status).toBe(200);
  return DashboardSummary.parse(await res.json());
};
const message = async (res: Response, status = 201) => {
  expect(res.status).toBe(status);
  return OutreachMessageView.parse(await res.json());
};

// ---- seeding ----
async function seedCompany(o: { org?: string; status?: CompanyStatus; name?: string; country?: string } = {}): Promise<string> {
  const id = store.id("0a0a0a0a");
  const company: NewCompany = {
    id,
    name: o.name ?? "Marigold Dental",
    domain: `marigold-${id.slice(-4)}.example`,
    companyNumber: null,
    country: o.country ?? "GB",
    employees: null,
    sourceOfRecord: "test",
    collectedOn: "2026-11-01",
    status: o.status ?? "RESEARCHED",
    holdReason: o.status === "ON_HOLD" ? "MANUAL" : null,
    possibleDuplicateOf: null,
    notes: null,
    contact: null,
    placedBy: ADMIN,
  };
  await store.insertCompanies(o.org ?? ORG, [company]);
  return id;
}

function seedDraft(companyId: string, state: DraftState, org = ORG): DraftRow {
  const row: DraftRow & { org_id: string } = {
    org_id: org,
    id: store.id("0d0d0d0d"),
    company_id: companyId,
    version: 1,
    sequence: 1,
    parent_draft_id: null,
    subject: SUBJECT,
    segments: [
      { type: "statement", text: SENTENCES[0], fact_ids: [] },
      { type: "question", text: SENTENCES[1], fact_ids: [] },
    ],
    validator_result: { passed: true, failures: [] },
    evidence: [],
    state,
    requested_by: RESEARCHER,
    approved_by: ["APPROVED", "EXPORTED"].includes(state) ? REVIEWER : null,
    approved_at: ["APPROVED", "EXPORTED"].includes(state) ? "2026-12-14T10:00:00.000Z" : null,
    consent_confirmed_by: null,
    consent_confirmed_at: null,
    rejection_reason: state === "REJECTED" ? "Not a good fit" : null,
    rejected_by: null,
    rejected_at: null,
    revoked_at: null,
    exported_at: state === "EXPORTED" ? "2026-12-14T11:00:00.000Z" : null,
    created_at: store.draftClock(),
  };
  store.drafts.push(row);
  return row;
}

/** A company and its EXPORTED draft (what a person copied out of the product). */
async function exported(o: { status?: CompanyStatus; org?: string; name?: string } = {}): Promise<{ companyId: string; draft: DraftRow }> {
  const companyId = await seedCompany(o);
  return { companyId, draft: seedDraft(companyId, "EXPORTED", o.org) };
}

/** An exported draft marked as sent by the Reviewer; leaves the session as the Reviewer. */
async function marked(o: { channel?: "email" | "linkedin"; sent_on?: string; follow_up_on?: string | null; name?: string } = {}) {
  const e = await exported({ name: o.name });
  as(REVIEWER);
  const msg = await message(await sent(e.draft.id, { channel: o.channel ?? "email", ...(o.sent_on ? { sent_on: o.sent_on } : {}), ...(o.follow_up_on !== undefined ? { follow_up_on: o.follow_up_on } : {}) }));
  return { ...e, msg };
}

const rowOf = (id: string) => store.outreachMessages.find((m) => m.id === id)!;
const statusOf = (companyId: string) => store.companies.find((c) => c.id === companyId)!;

let fetchSpy: ReturnType<typeof vi.spyOn>;
let logged: unknown[][] = [];
const consoleSpies: ReturnType<typeof vi.spyOn>[] = [];

beforeEach(() => {
  store = new FakeStore();
  store.addOrg(ORG, "Org A");
  store.addOrg(ORG_B, "Org B");
  store.addMember(ORG, ADMIN, ["admin"]);
  store.addMember(ORG, RESEARCHER, ["researcher"]);
  store.addMember(ORG, REVIEWER, ["reviewer"]);
  store.addMember(ORG, REVIEWER_2, ["reviewer"]);
  store.addMember(ORG_B, ADMIN_B, ["admin"]);
  setDraftClock(() => new Date(NOW));
  setOutreachClock(() => new Date(NOW));
  fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(() => {
    throw new Error("the outreach workspace must not call any other system");
  });
  logged = [];
  for (const m of ["log", "info", "warn", "error", "debug"] as const) consoleSpies.push(vi.spyOn(console, m).mockImplementation((...a: unknown[]) => void logged.push(a)));
  as(REVIEWER);
});

afterEach(() => {
  expect(fetchSpy).not.toHaveBeenCalled(); // nothing is sent and no other system is called, in any case
  vi.restoreAllMocks();
  consoleSpies.length = 0;
  setDeps(null);
  setDraftClock(null);
  setOutreachClock(null);
});

// =====================================================================================================================
describe("C15-A01: a Reviewer marks an EXPORTED draft as sent", () => {
  it("records the message: channel, today as the sent date, who (as 'you'), no outcome, no text", async () => {
    const e = await exported();
    as(REVIEWER);
    const res = await sent(e.draft.id, { channel: "email" });
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    const msg = await message(res);
    expect(msg).toMatchObject({ draft_id: e.draft.id, company_id: e.companyId, company_name: "Marigold Dental", country: "GB", channel: "email", sent_on: TODAY, sent_by_you: true, outcome: null, outcome_at: null, follow_up_on: null, follow_up_due: false, company_note: null, can_update: true });
    expect(store.outreachMessages).toHaveLength(1);
    expect(store.outreachMessages[0]).toMatchObject({ org_id: ORG, sent_by: REVIEWER, campaign_id: null });
    const json = JSON.stringify(msg);
    expect(json).not.toContain(REVIEWER); // the user id never leaves the server
    for (const t of [SUBJECT, ...SENTENCES]) expect(json).not.toContain(t); // nor does the message text
  });

  it("works for LinkedIn, an earlier sent date and a follow-up date; the other Reviewer sees it as not theirs", async () => {
    const m = await marked({ channel: "linkedin", sent_on: "2026-12-10", follow_up_on: addDays(TODAY, 5) });
    expect(m.msg).toMatchObject({ channel: "linkedin", sent_on: "2026-12-10", follow_up_on: "2026-12-20", follow_up_due: false });
    as(REVIEWER_2);
    expect((await list()).items[0]).toMatchObject({ id: m.msg.id, sent_by_you: false, can_update: true });
  });

  it("an Admin counts as a Reviewer", async () => {
    const e = await exported();
    as(ADMIN);
    expect((await message(await sent(e.draft.id))).sent_by_you).toBe(true);
  });

  it("the whole path through the real routes: DRAFT_READY, approve, copy, mark as sent; the approval view follows each step", async () => {
    const companyId = await seedCompany();
    const draft = seedDraft(companyId, "DRAFT_READY");
    const openView = async () => {
      const res = await getDraft(req("GET"), idp(draft.id));
      expect(res.status).toBe(200);
      return DraftView.parse(await res.json());
    };
    as(REVIEWER);
    expect((await openView()).outreach).toEqual({ can_mark_sent: false, blocked_reason: null, sent: null });
    expect((await sent(draft.id)).status).toBe(409); // waiting for a decision
    expect((await postApprove(req("POST"), idp(draft.id))).status).toBe(200);
    expect((await openView()).outreach).toEqual({ can_mark_sent: false, blocked_reason: null, sent: null });
    expect((await sent(draft.id)).status).toBe(409); // approved, not copied or exported yet
    const copied = CopyDraftResponse.parse(await (await postCopy(req("POST", { format: "email" }), idp(draft.id))).json());
    expect(copied.draft.state).toBe("EXPORTED");
    expect(copied.draft.outreach).toEqual({ can_mark_sent: true, blocked_reason: null, sent: null }); // the copy that exported it already shows the button
    const msg = await message(await sent(draft.id, { channel: "email", follow_up_on: addDays(TODAY, 3) }));
    const after = (await openView()).outreach;
    expect(after).toMatchObject({ can_mark_sent: false, blocked_reason: null });
    // phase D: the Mark-as-sent answer also says which sequence the message is and where its follow-up stands; the approval view's copy of the message does not carry those two
    const { sequence: sentSequence, follow_up_draft: sentFollowUp, ...plain } = msg as typeof msg & { sequence?: number; follow_up_draft?: unknown };
    expect(sentSequence).toBe(1);
    expect(sentFollowUp).toMatchObject({ draft: null, can_request: false }); // a Reviewer-only user may not ask for a follow-up
    expect(after?.sent).toEqual(plain);
    expect(audits("DRAFT_COPIED")).toHaveLength(1);
    expect(audits("OUTREACH_MARKED_SENT")).toHaveLength(1);
  });

  it("refuses a draft that is not EXPORTED (409, plain reason), and stores and audits nothing", async () => {
    const states: DraftState[] = ["DRAFT_READY", "APPROVED", "EDITED", "REJECTED", "REVOKED", "VOIDED", "NEEDS_RESOLUTION", "GENERATING", "VALIDATING", "REGENERATING"];
    for (const state of states) {
      const companyId = await seedCompany();
      const draft = seedDraft(companyId, state);
      const res = await sent(draft.id);
      expect(res.status, state).toBe(409);
      const b = await body(res);
      expect(b.error).toMatchObject({ code: "CONFLICT", message: OUTREACH_NOT_EXPORTED_MESSAGE });
    }
    expect(store.outreachMessages).toHaveLength(0);
    expect(audits("OUTREACH_MARKED_SENT")).toHaveLength(0);
  });

  it("marking twice is refused with 409; the first message stays the only one, whoever tries", async () => {
    const m = await marked({ channel: "email" });
    for (const user of [REVIEWER, REVIEWER_2, ADMIN]) {
      as(user);
      const res = await sent(m.draft.id, { channel: "linkedin" });
      expect(res.status).toBe(409);
      expect((await body(res)).error).toMatchObject({ code: "CONFLICT", message: OUTREACH_ALREADY_SENT_MESSAGE });
    }
    expect(store.outreachMessages).toHaveLength(1);
    expect(store.outreachMessages[0]).toMatchObject({ id: m.msg.id, channel: "email" });
    expect(audits("OUTREACH_MARKED_SENT")).toHaveLength(1);
  });

  it("two clicks at the same moment: one wins (201), the other is a plain 409, one row (the database keeps one message per draft)", async () => {
    const e = await exported();
    as(REVIEWER);
    const results = await Promise.all([sent(e.draft.id), sent(e.draft.id)]);
    expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
    expect(store.outreachMessages).toHaveLength(1);
    expect(audits("OUTREACH_MARKED_SENT")).toHaveLength(1);
  });

  it("the audit row holds ids, the channel and dates only: no subject, no sentence, no quote", async () => {
    const m = await marked({ channel: "linkedin", sent_on: "2026-12-12", follow_up_on: "2026-12-18" });
    await outcome(m.msg.id, "NO_REPLY");
    await followUp(m.msg.id, "2026-12-22");
    await outcome(m.msg.id, "REPLIED");
    const rows = store.audits.filter((a) => a.action.startsWith("OUTREACH_"));
    expect(rows.map((a) => a.action)).toEqual(["OUTREACH_MARKED_SENT", "OUTREACH_OUTCOME_SET", "OUTREACH_FOLLOW_UP_SET", "OUTREACH_OUTCOME_SET"]);
    const marked1 = audits("OUTREACH_MARKED_SENT")[0]!;
    expect(marked1).toMatchObject({ orgId: ORG, actor: REVIEWER, targetType: "outreach_message", targetId: m.msg.id });
    expect(marked1.details).toEqual({ draft_id: m.draft.id, company_id: m.companyId, channel: "linkedin", sent_on: "2026-12-12", follow_up_on: "2026-12-18" });
    const json = JSON.stringify(rows);
    for (const t of [SUBJECT, ...SENTENCES, "Leeds", "clinic", "Marigold"]) expect(json).not.toContain(t);
    const allowed = new Set(["draft_id", "company_id", "channel", "sent_on", "follow_up_on", "previous_outcome", "outcome", "follow_up_cleared", "previous_follow_up_on"]);
    for (const a of rows) for (const k of Object.keys(a.details ?? {})) expect(allowed.has(k), `${a.action}.${k}`).toBe(true);
    expect(JSON.stringify(logged)).not.toMatch(/Leeds|clinic|Would it help/); // no log line carries a text either
  });
});

// =====================================================================================================================
describe("C15-A01: the dates are checked by the server", () => {
  const refused = async (b: unknown, field: string, message: string) => {
    const e = await exported();
    as(REVIEWER);
    const res = await sent(e.draft.id, b);
    expect(res.status).toBe(400);
    const out = await body(res);
    expect(out.error?.code).toBe("VALIDATION_FAILED");
    expect(out.error?.fields?.[field]).toBe(message);
    expect(store.outreachMessages).toHaveLength(0);
    expect(audits("OUTREACH_MARKED_SENT")).toHaveLength(0);
  };

  it("the sent date: not in the future, and not more than 365 days back", async () => {
    await refused({ channel: "email", sent_on: addDays(TODAY, 1) }, "sent_on", OUTREACH_SENT_DATE_MESSAGE);
    await refused({ channel: "email", sent_on: addDays(TODAY, -366) }, "sent_on", OUTREACH_SENT_DATE_MESSAGE);
  });

  it("the sent date may be today, yesterday or exactly 365 days back", async () => {
    for (const sent_on of [TODAY, addDays(TODAY, -1), addDays(TODAY, -365)]) {
      const e = await exported();
      as(REVIEWER);
      expect((await message(await sent(e.draft.id, { channel: "email", sent_on }))).sent_on).toBe(sent_on);
    }
  });

  it("the follow-up date: from today to 365 days ahead", async () => {
    await refused({ channel: "email", follow_up_on: addDays(TODAY, -1) }, "follow_up_on", OUTREACH_FOLLOW_UP_DATE_MESSAGE);
    await refused({ channel: "email", follow_up_on: addDays(TODAY, 366) }, "follow_up_on", OUTREACH_FOLLOW_UP_DATE_MESSAGE);
    await refused({ channel: "email", sent_on: addDays(TODAY, -10), follow_up_on: addDays(TODAY, -5) }, "follow_up_on", OUTREACH_FOLLOW_UP_DATE_MESSAGE); // still in the past
    for (const follow_up_on of [TODAY, addDays(TODAY, 3), addDays(TODAY, 5), addDays(TODAY, 7), addDays(TODAY, 365), null]) {
      const e = await exported();
      as(REVIEWER);
      expect((await message(await sent(e.draft.id, { channel: "email", follow_up_on }))).follow_up_on).toBe(follow_up_on);
    }
  });

  it("a body that breaks the contract is a plain 400: no channel, a wrong channel, a bad date, a field about a person", async () => {
    for (const b of [{}, { channel: "sms" }, { channel: "email", sent_on: "15 Dec" }, { channel: "email", follow_up_on: "next week" }, { channel: "email", contact_name: "Jane Doe" }, { channel: "email", sent_by: ADMIN }]) {
      const e = await exported();
      as(REVIEWER);
      const res = await sent(e.draft.id, b);
      expect(res.status, JSON.stringify(b)).toBe(400);
      expect((await body(res)).error?.code).toBe("VALIDATION_FAILED");
    }
    expect(store.outreachMessages).toHaveLength(0);
  });

  it("the sent date follows the server clock", async () => {
    setOutreachClock(() => new Date("2027-01-02T23:30:00.000Z"));
    const e = await exported();
    as(REVIEWER);
    expect((await message(await sent(e.draft.id))).sent_on).toBe("2027-01-02");
  });
});

// =====================================================================================================================
describe("C15-A02: roles", () => {
  it("a Researcher cannot mark as sent, set an outcome or change a follow-up date: 403 and ROLE_DENIED, nothing changes", async () => {
    const m = await marked({ follow_up_on: addDays(TODAY, 3) });
    const other = await exported();
    as(RESEARCHER);
    for (const res of [await sent(other.draft.id), await outcome(m.msg.id, "REPLIED"), await followUp(m.msg.id, addDays(TODAY, 4))]) {
      expect(res.status).toBe(403);
      expect((await body(res)).error?.code).toBe("FORBIDDEN");
    }
    expect(audits("ROLE_DENIED")).toHaveLength(3);
    expect(store.outreachMessages).toHaveLength(1);
    expect(rowOf(m.msg.id)).toMatchObject({ outcome: null, follow_up_on: addDays(TODAY, 3) });
    expect(audits("OUTREACH_OUTCOME_SET")).toHaveLength(0);
    expect(audits("OUTREACH_FOLLOW_UP_SET")).toHaveLength(0);
  });

  it("a person who is not signed in gets 401; a person without an organization gets 404", async () => {
    const e = await exported();
    as(null);
    expect((await sent(e.draft.id)).status).toBe(401);
    expect((await getOutreach(req("GET", undefined, "http://x/api/outreach"))).status).toBe(401);
    as("77777777-0000-4000-8000-000000000007");
    expect((await sent(e.draft.id)).status).toBe(404);
  });

  it("every role in the organization can read the list and the company's messages; only the Reviewer and the Admin are told they may update", async () => {
    const m = await marked();
    for (const [user, canUpdate] of [[RESEARCHER, false], [REVIEWER, true], [REVIEWER_2, true], [ADMIN, true]] as const) {
      as(user);
      const l = await list();
      expect(l.items.map((i) => i.id)).toEqual([m.msg.id]);
      expect(l.items[0]).toMatchObject({ can_update: canUpdate, sent_by_you: user === REVIEWER });
      const c = CompanyOutreach.parse(await (await getCompanyOutreach(req("GET"), idp(m.companyId))).json());
      expect(c).toMatchObject({ company_id: m.companyId });
      expect(c.messages.map((i) => i.id)).toEqual([m.msg.id]);
    }
  });

  it("the approval view tells a Researcher that the draft cannot be marked, without calling it blocked", async () => {
    const e = await exported();
    as(RESEARCHER);
    const v = DraftView.parse(await (await getDraft(req("GET"), idp(e.draft.id))).json());
    expect(v.outreach).toEqual({ can_mark_sent: false, blocked_reason: null, sent: null });
    as(REVIEWER);
    expect(DraftView.parse(await (await getDraft(req("GET"), idp(e.draft.id))).json()).outreach).toEqual({ can_mark_sent: true, blocked_reason: null, sent: null });
  });
});

// =====================================================================================================================
describe("C15-A03: a held, suppressed or client company cannot be marked as sent", () => {
  it.each([
    ["ON_HOLD", /on hold/],
    ["SUPPRESSED", /suppression list/],
    ["BLOCKED_EXISTING_CLIENT", /existing client/],
    ["DUPLICATE", /on hold or blocked/],
  ] as const)("%s: 409 with a plain reason, nothing stored or audited", async (status, words) => {
    const e = await exported({ status });
    as(REVIEWER);
    const res = await sent(e.draft.id);
    expect(res.status).toBe(409);
    const b = await body(res);
    expect(b.error?.code).toBe("CONFLICT");
    expect(b.error?.message).toMatch(words);
    expect(b.error?.message).toMatch(/cannot be marked as sent/);
    expect(store.outreachMessages).toHaveLength(0);
    expect(audits("OUTREACH_MARKED_SENT")).toHaveLength(0);
  });

  it("the approval view says why, in a sentence, and Mark as sent is off", async () => {
    const e = await exported({ status: "ON_HOLD" });
    as(REVIEWER);
    const v = DraftView.parse(await (await getDraft(req("GET"), idp(e.draft.id))).json());
    expect(v.outreach?.can_mark_sent).toBe(false);
    expect(v.outreach?.blocked_reason).toMatch(/on hold/);
    expect(v.outreach?.sent).toBeNull();
  });

  it("a company that is being researched again can still be marked (the message was already copied out by a person)", async () => {
    const e = await exported({ status: "RESEARCHING" });
    as(REVIEWER);
    expect((await sent(e.draft.id)).status).toBe(201);
  });

  it("a hold or suppression placed AFTER the message was sent is shown beside it, and the outcome can still be set", async () => {
    const m = await marked();
    for (const status of ["ON_HOLD", "SUPPRESSED", "BLOCKED_EXISTING_CLIENT"] as const) {
      statusOf(m.companyId).status = status;
      as(REVIEWER);
      expect((await list()).items[0]?.company_note).toBe(status);
      const next: OutreachOutcome = status === "ON_HOLD" ? "REPLIED" : status === "SUPPRESSED" ? "NO_REPLY" : "MEETING";
      const v = await message(await outcome(m.msg.id, next), 200);
      expect(v).toMatchObject({ outcome: next, company_note: status });
    }
    statusOf(m.companyId).status = "RESEARCHED";
    expect((await list()).items[0]?.company_note).toBeNull();
    const c = CompanyOutreach.parse(await (await getCompanyOutreach(req("GET"), idp(m.companyId))).json());
    expect(c.messages[0]?.company_note).toBeNull();
  });

  it("the standing is read from the company record, not from the audit log", async () => {
    const m = await marked();
    store.audits.length = 0;
    statusOf(m.companyId).status = "SUPPRESSED";
    expect((await list()).items[0]?.company_note).toBe("SUPPRESSED");
  });
});

// =====================================================================================================================
describe("C15-A04: outcomes", () => {
  it("sets and changes the outcome, and every change is audited with the previous value", async () => {
    const m = await marked();
    const id = m.msg.id;
    const v1 = await message(await outcome(id, "REPLIED"), 200);
    expect(v1).toMatchObject({ outcome: "REPLIED" });
    expect(v1.outcome_at).toBe(NOW);
    expect(rowOf(id)).toMatchObject({ outcome: "REPLIED", outcome_by: REVIEWER, outcome_at: NOW });
    expect((await message(await outcome(id, "NO_REPLY"), 200)).outcome).toBe("NO_REPLY");
    expect((await message(await outcome(id, null), 200))).toMatchObject({ outcome: null, outcome_at: null });
    expect(rowOf(id)).toMatchObject({ outcome: null, outcome_at: null, outcome_by: null });
    expect((await message(await outcome(id, "MEETING"), 200)).outcome).toBe("MEETING");
    const changes = audits("OUTREACH_OUTCOME_SET").map((a) => [a.details?.previous_outcome, a.details?.outcome]);
    expect(changes).toEqual([[null, "REPLIED"], ["REPLIED", "NO_REPLY"], ["NO_REPLY", null], [null, "MEETING"]]);
    for (const a of audits("OUTREACH_OUTCOME_SET")) expect(a).toMatchObject({ orgId: ORG, actor: REVIEWER, targetType: "outreach_message", targetId: id, details: { draft_id: m.draft.id, company_id: m.companyId } });
  });

  it("every outcome of the list is accepted; anything else is a plain 400 and changes nothing", async () => {
    for (const o of OUTREACH_OUTCOMES) {
      const m = await marked();
      expect((await message(await outcome(m.msg.id, o), 200)).outcome).toBe(o);
    }
    const m = await marked();
    for (const b of [{ outcome: "SENT" }, { outcome: "replied" }, {}, { outcome: "REPLIED", note: "x" }]) {
      const res = await putOutcome(req("PUT", b), idp(m.msg.id));
      expect(res.status, JSON.stringify(b)).toBe(400);
    }
    expect(rowOf(m.msg.id).outcome).toBeNull();
  });

  it("setting the outcome it already has changes nothing and writes no audit row", async () => {
    const m = await marked();
    await outcome(m.msg.id, "NO_REPLY");
    const before = audits("OUTREACH_OUTCOME_SET").length;
    expect((await message(await outcome(m.msg.id, "NO_REPLY"), 200)).outcome).toBe("NO_REPLY");
    expect(audits("OUTREACH_OUTCOME_SET")).toHaveLength(before);
    await outcome(m.msg.id, null);
    const again = audits("OUTREACH_OUTCOME_SET").length;
    await outcome(m.msg.id, null);
    expect(audits("OUTREACH_OUTCOME_SET")).toHaveLength(again);
  });

  it.each(["REPLIED", "MEETING", "BOUNCED"] as const)("%s clears the follow-up date; the audit row says so", async (o) => {
    const m = await marked({ follow_up_on: addDays(TODAY, 5) });
    const v = await message(await outcome(m.msg.id, o), 200);
    expect(v).toMatchObject({ outcome: o, follow_up_on: null, follow_up_due: false });
    expect(rowOf(m.msg.id).follow_up_on).toBeNull();
    expect(audits("OUTREACH_OUTCOME_SET")[0]?.details).toEqual({ draft_id: m.draft.id, company_id: m.companyId, previous_outcome: null, outcome: o, follow_up_cleared: true });
  });

  it("NO_REPLY keeps the follow-up date (a person may still follow up); clearing the outcome later does not bring a cleared date back", async () => {
    const m = await marked({ follow_up_on: addDays(TODAY, 5) });
    expect((await message(await outcome(m.msg.id, "NO_REPLY"), 200)).follow_up_on).toBe("2026-12-20");
    expect(audits("OUTREACH_OUTCOME_SET")[0]?.details).not.toHaveProperty("follow_up_cleared");
    await outcome(m.msg.id, "REPLIED");
    expect(rowOf(m.msg.id).follow_up_on).toBeNull();
    expect((await message(await outcome(m.msg.id, null), 200)).follow_up_on).toBeNull();
  });

  it("a reply does not suppress the company or change its record", async () => {
    const m = await marked();
    await outcome(m.msg.id, "REPLIED");
    expect(statusOf(m.companyId).status).toBe("RESEARCHED");
    expect(store.holds).toHaveLength(0);
    expect(store.lists).toHaveLength(0);
  });

  it("an outcome that changed between the read and the write is a plain 409, and nothing is overwritten unseen", async () => {
    const m = await marked();
    const real = store.getOutreach;
    let first = true;
    store.getOutreach = async (org, id) => {
      const row = await real(org, id); // the caller reads "none yet" ...
      if (first) {
        first = false;
        await store.updateOutreach(org, id, { outcome: "BOUNCED", outcome_at: NOW, outcome_by: REVIEWER_2 }, null); // ... and somebody else sets BOUNCED right then
      }
      return row;
    };
    const res = await outcome(m.msg.id, "MEETING");
    expect(res.status).toBe(409);
    expect((await body(res)).error?.code).toBe("CONFLICT");
    expect(rowOf(m.msg.id).outcome).toBe("BOUNCED");
    expect(audits("OUTREACH_OUTCOME_SET")).toHaveLength(0);
  });
});

// =====================================================================================================================
describe("C15-A04: follow-up dates", () => {
  it("sets, changes and clears the follow-up date; each change is audited with the previous date", async () => {
    const m = await marked();
    expect((await message(await followUp(m.msg.id, addDays(TODAY, 3)), 200)).follow_up_on).toBe("2026-12-18");
    expect((await message(await followUp(m.msg.id, addDays(TODAY, 7)), 200)).follow_up_on).toBe("2026-12-22");
    expect((await message(await followUp(m.msg.id, null), 200)).follow_up_on).toBeNull();
    expect(audits("OUTREACH_FOLLOW_UP_SET").map((a) => [a.details?.previous_follow_up_on, a.details?.follow_up_on])).toEqual([
      [null, "2026-12-18"],
      ["2026-12-18", "2026-12-22"],
      ["2026-12-22", null],
    ]);
    expect(audits("OUTREACH_FOLLOW_UP_SET")[0]).toMatchObject({ actor: REVIEWER, targetType: "outreach_message", targetId: m.msg.id, details: { draft_id: m.draft.id, company_id: m.companyId } });
    await followUp(m.msg.id, null); // the same value again writes nothing
    expect(audits("OUTREACH_FOLLOW_UP_SET")).toHaveLength(3);
  });

  it("is refused with 409 while the outcome is REPLIED, MEETING or BOUNCED; it works again once the outcome is cleared", async () => {
    for (const o of ["REPLIED", "MEETING", "BOUNCED"] as const) {
      const m = await marked();
      await outcome(m.msg.id, o);
      const res = await followUp(m.msg.id, addDays(TODAY, 3));
      expect(res.status, o).toBe(409);
      expect((await body(res)).error).toMatchObject({ code: "CONFLICT", message: OUTREACH_FOLLOW_UP_AFTER_OUTCOME_MESSAGE });
      expect(rowOf(m.msg.id).follow_up_on).toBeNull();
      await outcome(m.msg.id, null);
      expect((await message(await followUp(m.msg.id, addDays(TODAY, 3)), 200)).follow_up_on).toBe("2026-12-18");
    }
    expect(audits("OUTREACH_FOLLOW_UP_SET")).toHaveLength(3);
  });

  it("is allowed while the outcome is NO_REPLY", async () => {
    const m = await marked();
    await outcome(m.msg.id, "NO_REPLY");
    expect((await message(await followUp(m.msg.id, addDays(TODAY, 4)), 200)).follow_up_on).toBe("2026-12-19");
  });

  it("must be from today to 365 days ahead; anything else is a plain 400 and changes nothing", async () => {
    const m = await marked({ follow_up_on: addDays(TODAY, 3) });
    for (const d of [addDays(TODAY, -1), addDays(TODAY, 366)]) {
      const res = await followUp(m.msg.id, d);
      expect(res.status, d).toBe(400);
      expect((await body(res)).error?.fields?.follow_up_on).toBe(OUTREACH_FOLLOW_UP_DATE_MESSAGE);
    }
    expect((await followUp(m.msg.id, "soon")).status).toBe(400);
    expect((await putFollowUp(req("PUT", {}), idp(m.msg.id))).status).toBe(400);
    expect(rowOf(m.msg.id).follow_up_on).toBe("2026-12-18");
    expect((await message(await followUp(m.msg.id, TODAY), 200)).follow_up_on).toBe(TODAY);
    expect((await message(await followUp(m.msg.id, addDays(TODAY, 365)), 200)).follow_up_on).toBe("2027-12-15");
  });

  it("a date that has arrived and has no outcome is due: in the view, the Due filter and the counts; an outcome ends it", async () => {
    const a = await marked({ follow_up_on: addDays(TODAY, 3), name: "Alpha" });
    const b = await marked({ follow_up_on: addDays(TODAY, 10), name: "Beta" });
    const c = await marked({ name: "Gamma" });
    expect((await list("due")).items).toEqual([]);
    expect((await list()).counts).toEqual({ all: 3, no_outcome: 3, due: 0 });
    setOutreachClock(() => new Date("2026-12-18T07:00:00.000Z"));
    const due = await list("due");
    expect(due.items.map((i) => i.id)).toEqual([a.msg.id]);
    expect(due.items[0]).toMatchObject({ follow_up_due: true, follow_up_on: "2026-12-18" });
    expect(due.counts).toEqual({ all: 3, no_outcome: 3, due: 1 });
    setOutreachClock(() => new Date("2026-12-26T07:00:00.000Z"));
    expect((await list("due")).items.map((i) => i.id).sort()).toEqual([a.msg.id, b.msg.id].sort());
    as(REVIEWER);
    await outcome(a.msg.id, "NO_REPLY"); // NO_REPLY is an outcome too: it is no longer waiting for one
    expect((await list("due")).items.map((i) => i.id)).toEqual([b.msg.id]);
    expect((await list()).items.find((i) => i.id === c.msg.id)?.follow_up_due).toBe(false);
  });
});

// =====================================================================================================================
describe("the Outreach list", () => {
  it("lists the organization's messages, newest sent date first, and filters them; the counts are for the whole organization whatever the filter", async () => {
    const a = await marked({ sent_on: "2026-12-10", name: "Alpha" });
    const b = await marked({ sent_on: "2026-12-14", name: "Beta" });
    const c = await marked({ sent_on: "2026-12-12", follow_up_on: TODAY, name: "Gamma" });
    expect((await list()).items.map((i) => i.id)).toEqual([b.msg.id, c.msg.id, a.msg.id]);
    expect((await list("all")).items).toHaveLength(3);
    await outcome(b.msg.id, "REPLIED");
    const open = await list("no_outcome");
    expect(open.items.map((i) => i.id)).toEqual([c.msg.id, a.msg.id]);
    expect(open.counts).toEqual({ all: 3, no_outcome: 2, due: 1 });
    const due = await list("due");
    expect(due.items.map((i) => i.id)).toEqual([c.msg.id]);
    expect(due.counts).toEqual({ all: 3, no_outcome: 2, due: 1 });
    expect((await list()).items.map((i) => i.company_name)).toEqual(["Beta", "Gamma", "Alpha"]);
  });

  it("an unknown filter is a plain 400", async () => {
    const res = await getOutreach(req("GET", undefined, "http://x/api/outreach?filter=replied"));
    expect(res.status).toBe(400);
    expect((await body(res)).error?.code).toBe("VALIDATION_FAILED");
  });

  it("is never longer than OUTREACH_LIST_MAX, and the counts still count every message", async () => {
    const companyId = await seedCompany();
    for (let i = 0; i < OUTREACH_LIST_MAX + 3; i += 1) {
      store.outreachMessages.push({
        org_id: ORG,
        id: store.id("0e0e0e0e"),
        draft_id: store.id("0d0d0d0d"),
        company_id: companyId,
        channel: "email",
        sent_on: addDays("2026-01-01", i % 300),
        sent_by: REVIEWER,
        outcome: null,
        outcome_at: null,
        outcome_by: null,
        follow_up_on: null,
        campaign_id: null,
        created_at: store.outreachClock(),
      });
    }
    const l = await list();
    expect(l.items).toHaveLength(OUTREACH_LIST_MAX);
    expect(l.counts.all).toBe(OUTREACH_LIST_MAX + 3);
    expect(l.items[0]!.sent_on >= l.items[l.items.length - 1]!.sent_on).toBe(true);
  });

  it("the company's messages are newest first and belong to that company only", async () => {
    const a = await marked({ sent_on: "2026-12-10", name: "Alpha" });
    await marked({ sent_on: "2026-12-14", name: "Beta" });
    const c = CompanyOutreach.parse(await (await getCompanyOutreach(req("GET"), idp(a.companyId))).json());
    expect(c.messages.map((m) => m.id)).toEqual([a.msg.id]);
    const none = await seedCompany();
    expect(CompanyOutreach.parse(await (await getCompanyOutreach(req("GET"), idp(none))).json()).messages).toEqual([]);
  });
});

// =====================================================================================================================
describe("C15-A06: Home numbers equal the counts computed from the tables", () => {
  /** What the tables say, counted here by hand (not with the code under test). */
  const expectedFromTablesAt = (day: string, org = ORG) => {
    const msgs = store.outreachMessages.filter((m) => m.org_id === org);
    const companies = store.companies.filter((c) => c.org_id === org);
    const companyIds = (pick: (m: (typeof msgs)[number]) => boolean) => new Set(msgs.filter(pick).map((m) => m.company_id)).size;
    return {
      leads_total: companies.filter((c) => !["SUPPRESSED", "BLOCKED_EXISTING_CLIENT", "DUPLICATE"].includes(c.status)).length,
      contacted: companyIds(() => true),
      replied: companyIds((m) => m.outcome === "REPLIED" || m.outcome === "MEETING"),
      meetings: companyIds((m) => m.outcome === "MEETING"),
      follow_ups_due: msgs.filter((m) => m.outcome === null && m.follow_up_on !== null && m.follow_up_on <= day).length,
    };
  };
  const expectedFromTables = (org: string) => expectedFromTablesAt(TODAY, org);

  async function scenario() {
    const a = await marked({ name: "A replied" });
    const b = await marked({ name: "B meeting" });
    const c = await marked({ name: "C no reply", follow_up_on: TODAY });
    const d = await marked({ name: "D waiting", follow_up_on: TODAY });
    await marked({ name: "E waiting later", follow_up_on: addDays(TODAY, 4) });
    as(REVIEWER);
    await outcome(a.msg.id, "REPLIED");
    await outcome(b.msg.id, "MEETING");
    await outcome(c.msg.id, "NO_REPLY");
    await seedCompany({ name: "F not contacted" });
    await seedCompany({ name: "G suppressed", status: "SUPPRESSED" });
    await seedCompany({ name: "H client", status: "BLOCKED_EXISTING_CLIENT" });
    await seedCompany({ name: "I duplicate", status: "DUPLICATE" });
    await seedCompany({ name: "J on hold", status: "ON_HOLD" });
    await seedCompany({ name: "K imported", status: "IMPORTED" });
    return { a, b, c, d };
  }

  it("leads, contacted, replied (a meeting is a reply), meetings and follow-ups due, and the reply rate is replied divided by contacted", async () => {
    await scenario();
    as(RESEARCHER); // every role reads the numbers
    const s = await summary();
    expect(s.outreach).toEqual(expectedFromTables(ORG));
    expect(s.outreach).toEqual({ leads_total: 8, contacted: 5, replied: 2, meetings: 1, follow_ups_due: 1 }); // 11 companies, 3 of them suppressed, client or duplicate; C has an outcome, so only D is due
    expect(replyRate(s.outreach!)).toBe(40);
    expect(s.companies_total).toBe(11);
  });

  it("a company counts once, however many messages it has", async () => {
    const m = await marked();
    const second = seedDraft(m.companyId, "EXPORTED");
    second.version = 2;
    as(REVIEWER);
    const m2 = await message(await sent(second.id, { channel: "linkedin" }));
    await outcome(m.msg.id, "REPLIED");
    await outcome(m2.id, "MEETING");
    const s = await summary();
    expect(s.outreach).toMatchObject({ contacted: 1, replied: 1, meetings: 1 });
    expect(s.outreach).toEqual(expectedFromTables(ORG));
  });

  it("follows the tables when they change: a new outcome, a cleared outcome, a company suppressed later, the day moving on", async () => {
    const { b, d } = await scenario();
    await outcome(b.msg.id, null);
    expect((await summary()).outreach).toEqual(expectedFromTables(ORG));
    expect((await summary()).outreach).toMatchObject({ replied: 1, meetings: 0, follow_ups_due: 1 });
    await outcome(d.msg.id, "BOUNCED"); // D no longer waits for an outcome
    statusOf(d.companyId).status = "SUPPRESSED"; // and it is suppressed later: one lead fewer, still contacted
    const after = await summary();
    expect(after.outreach).toEqual(expectedFromTables(ORG));
    expect(after.outreach).toMatchObject({ leads_total: 7, contacted: 5, follow_ups_due: 0 });
    setOutreachClock(() => new Date("2026-12-20T09:00:00.000Z")); // E's date (the 19th) has arrived
    const later = await summary();
    expect(later.outreach).toEqual(expectedFromTablesAt("2026-12-20"));
    expect(later.outreach).toMatchObject({ contacted: 5, follow_ups_due: 1 });
  });

  it("is read from the business tables, never from the audit log", async () => {
    await scenario();
    const before = (await summary()).outreach;
    store.audits.length = 0; // erase the log: the numbers do not move
    expect((await summary()).outreach).toEqual(before);
    for (let i = 0; i < 5; i += 1) store.audits.push({ orgId: ORG, actor: REVIEWER, action: "OUTREACH_MARKED_SENT", targetType: "outreach_message", targetId: store.id("0e0e0e0e"), details: {} });
    store.audits.push({ orgId: ORG, actor: REVIEWER, action: "OUTREACH_OUTCOME_SET", details: { outcome: "MEETING" } }); // made-up rows change nothing
    expect((await summary()).outreach).toEqual(before);
  });

  it("an empty organization has every number at 0 and no reply rate", async () => {
    as(ADMIN_B);
    const s = await summary();
    expect(s.outreach).toEqual({ leads_total: 0, contacted: 0, replied: 0, meetings: 0, follow_ups_due: 0 });
    expect(replyRate(s.outreach!)).toBeNull();
  });

  it("counts the caller's organization only", async () => {
    await scenario();
    const eb = await exported({ org: ORG_B });
    as(ADMIN_B);
    expect((await message(await sent(eb.draft.id))).company_id).toBe(eb.companyId);
    const b = await summary();
    expect(b.outreach).toEqual({ leads_total: 1, contacted: 1, replied: 0, meetings: 0, follow_ups_due: 0 });
    as(REVIEWER);
    expect((await summary()).outreach).toEqual({ leads_total: 8, contacted: 5, replied: 2, meetings: 1, follow_ups_due: 1 });
  });

  it("if the outreach numbers cannot be read, Home still answers and simply leaves them out", async () => {
    await scenario();
    store.outreachCounters = async () => {
      throw new Error("the table is not there yet");
    };
    const res = await getSummary();
    expect(res.status).toBe(200);
    const s = DashboardSummary.parse(await res.json());
    expect(s.outreach).toBeUndefined();
    expect(s.companies_total).toBe(11);
  });

  it("if the message of a draft cannot be read, the approval view still opens and leaves `outreach` out", async () => {
    const e = await exported();
    store.getOutreachByDraft = async () => {
      throw new Error("the table is not there yet");
    };
    as(REVIEWER);
    const res = await getDraft(req("GET"), idp(e.draft.id));
    expect(res.status).toBe(200);
    const v = DraftView.parse(await res.json());
    expect(v.outreach).toBeUndefined();
    expect(v.state).toBe("EXPORTED");
  });
});

// =====================================================================================================================
describe("C15-S01 (API side): another organization's ids are 404, audited like a draft", () => {
  it("marking another organization's draft as sent is 404 with CROSS_ORG_ACCESS_DENIED, and nothing is stored", async () => {
    const e = await exported();
    as(ADMIN_B);
    const res = await sent(e.draft.id);
    expect(res.status).toBe(404);
    expect((await body(res)).error?.code).toBe("NOT_FOUND");
    expect(audits("CROSS_ORG_ACCESS_DENIED")).toHaveLength(1);
    expect(audits("CROSS_ORG_ACCESS_DENIED")[0]).toMatchObject({ orgId: ORG_B, actor: ADMIN_B, targetType: "draft", targetId: e.draft.id });
    expect(store.outreachMessages).toHaveLength(0);
  });

  it("an outcome, a follow-up date and the company page of another organization are 404 and audited; the message does not change", async () => {
    const m = await marked({ follow_up_on: addDays(TODAY, 3) });
    as(ADMIN_B);
    for (const res of [await outcome(m.msg.id, "REPLIED"), await followUp(m.msg.id, addDays(TODAY, 5))]) {
      expect(res.status).toBe(404);
      expect((await body(res)).error?.code).toBe("NOT_FOUND");
    }
    const company = await getCompanyOutreach(req("GET"), idp(m.companyId));
    expect(company.status).toBe(404);
    const cross = audits("CROSS_ORG_ACCESS_DENIED");
    expect(cross.map((a) => [a.targetType, a.targetId])).toEqual([["outreach_message", m.msg.id], ["outreach_message", m.msg.id], ["company", m.companyId]]);
    for (const a of cross) expect(a).toMatchObject({ orgId: ORG_B, actor: ADMIN_B });
    expect(rowOf(m.msg.id)).toMatchObject({ outcome: null, follow_up_on: addDays(TODAY, 3) });
    expect(audits("OUTREACH_OUTCOME_SET")).toHaveLength(0);
  });

  it("the other organization's list shows none of these messages and counts none", async () => {
    await marked();
    as(ADMIN_B);
    const l = await list();
    expect(l.items).toEqual([]);
    expect(l.counts).toEqual({ all: 0, no_outcome: 0, due: 0 });
  });

  it("an id that does not exist, or is not an id at all, is 404 and is not audited as a cross-organization attempt", async () => {
    as(REVIEWER);
    for (const id of [UNKNOWN_ID, "not-an-id", "../../etc"]) {
      expect((await sent(id)).status).toBe(404);
      expect((await outcome(id, "REPLIED")).status).toBe(404);
      expect((await followUp(id, null)).status).toBe(404);
      expect((await getCompanyOutreach(req("GET"), idp(id))).status).toBe(404);
    }
    expect(audits("CROSS_ORG_ACCESS_DENIED")).toHaveLength(0);
  });

  it("a 404 never says which organization owns the id (same answer for another organization's id and for a missing one)", async () => {
    const m = await marked();
    as(ADMIN_B);
    const other = await body(await outcome(m.msg.id, "REPLIED"));
    const missing = await body(await outcome(UNKNOWN_ID, "REPLIED"));
    expect(other).toEqual(missing);
  });
});

// =====================================================================================================================
describe("nothing is sent", () => {
  it("the whole workspace calls no other system and logs no text (the fetch spy and the log spy are checked in every test)", async () => {
    const m = await marked({ channel: "linkedin", follow_up_on: addDays(TODAY, 3) });
    await outcome(m.msg.id, "NO_REPLY");
    await followUp(m.msg.id, addDays(TODAY, 6));
    await list("due");
    await summary();
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(JSON.stringify(logged)).not.toMatch(/Leeds|clinic|Would it help/);
  });
});
