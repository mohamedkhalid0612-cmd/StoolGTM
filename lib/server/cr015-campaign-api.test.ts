/**
 * CR-015 phase C, API half: campaigns (kickoff decisions 8 and 9; contract lib/contracts/campaign.ts). Offline: fake store, the routes are called directly, no network, no AI.
 * Proves the BACKEND rules: who may, the name rules, the one-active-campaign rule, not-a-lead, archiving, the funnel numbers (read from the tables, never from the audit log),
 * the campaign copied into a sent message, the outreach list limited to a campaign, the isolation between organizations, and what is audited (ids and counts, never a name).
 * The wording of the screens is WS-FE's. Nothing is ever started or sent: a spy on `fetch` proves no other system is called, and no research, draft or message is written.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  CAMPAIGN_ADD_MAX,
  CAMPAIGN_ARCHIVED_CHANNEL_MESSAGE,
  CAMPAIGN_ARCHIVED_MESSAGE,
  CAMPAIGN_ARCHIVED_REMOVE_MESSAGE,
  CAMPAIGN_NAME_MAX,
  CAMPAIGN_NAME_TAKEN_MESSAGE,
  CAMPAIGN_NOT_A_MEMBER_MESSAGE,
  CampaignAddResult,
  CampaignDetail,
  CampaignList,
  CampaignView,
  CompanyOutreach,
  DraftView,
  OutreachList,
  OutreachMessageView,
  addDays,
  type CampaignChannel,
  type CompanyStatus,
  type DraftState,
  type OutreachOutcome,
} from "@/lib/contracts";
import { GET as getCampaignList, POST as postCampaign } from "@/app/api/campaigns/route";
import { GET as getCampaignDetail, PATCH as patchCampaign } from "@/app/api/campaigns/[id]/route";
import { POST as postCompanies } from "@/app/api/campaigns/[id]/companies/route";
import { DELETE as deleteCompany } from "@/app/api/campaigns/[id]/companies/[companyId]/route";
import { GET as getOutreach } from "@/app/api/outreach/route";
import { PUT as putOutcome } from "@/app/api/outreach/[id]/outcome/route";
import { GET as getCompanyOutreach } from "@/app/api/companies/[id]/outreach/route";
import { POST as postSent } from "@/app/api/drafts/[id]/sent/route";
import { GET as getDraft } from "@/app/api/drafts/[id]/route";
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
const ADMIN_B = "22222222-0000-4000-8000-000000000001";
const UNKNOWN_ID = "99999999-0000-4000-8000-000000000009";
const NOW = "2026-12-15T09:00:00.000Z";
const TODAY = "2026-12-15";
const CAMPAIGN_NAME = "Zebra harvest 2027";
const COMPANY_NAME = "Zorblax Industries";

let store: FakeStore;

const as = (id: string | null) => setDeps(fakeDeps(store, id ? { id, email: `${id}@example.test` } : null));
const req = (method: string, body?: unknown, url = "http://x/api/x") => new Request(url, { method, body: body === undefined ? undefined : JSON.stringify(body) });
const idp = (id: string) => ({ params: Promise.resolve({ id }) });
const audits = (a: string) => store.audits.filter((x) => x.action === a);
const body = async (res: Response) => (await res.json()) as { error?: { code: string; message: string; fields?: Record<string, string> } } & Record<string, unknown>;

// ---- calls ----
const create = (b: unknown) => postCampaign(req("POST", b));
const patch = (id: string, b: unknown) => patchCampaign(req("PATCH", b), idp(id));
const add = (id: string, companyIds: unknown) => postCompanies(req("POST", { company_ids: companyIds }), idp(id));
const remove = (id: string, companyId: string) => deleteCompany(req("DELETE"), { params: Promise.resolve({ id, companyId }) });
const campaignView = async (res: Response, status = 200) => {
  expect(res.status).toBe(status);
  expect(res.headers.get("Cache-Control")).toBe("no-store");
  return CampaignView.parse(await res.json());
};
const newCampaign = async (name = CAMPAIGN_NAME, channel: CampaignChannel = "email") => campaignView(await create({ name, channel }), 201);
const added = async (id: string, companyIds: string[]) => {
  const res = await add(id, companyIds);
  expect(res.status).toBe(200);
  expect(res.headers.get("Cache-Control")).toBe("no-store");
  return CampaignAddResult.parse(await res.json());
};
const detail = async (id: string) => {
  const res = await getCampaignDetail(req("GET"), idp(id));
  expect(res.status).toBe(200);
  expect(res.headers.get("Cache-Control")).toBe("no-store");
  return CampaignDetail.parse(await res.json());
};
const funnelOf = async (id: string) => (await detail(id)).campaign.funnel;
const campaigns = async (status?: string) => {
  const res = await getCampaignList(req("GET", undefined, `http://x/api/campaigns${status ? `?status=${status}` : ""}`));
  expect(res.status).toBe(200);
  expect(res.headers.get("Cache-Control")).toBe("no-store");
  return CampaignList.parse(await res.json());
};
const outreachList = async (query = "") => {
  const res = await getOutreach(req("GET", undefined, `http://x/api/outreach${query}`));
  expect(res.status).toBe(200);
  return OutreachList.parse(await res.json());
};
const sent = (draftId: string, b: unknown = { channel: "email" }) => postSent(req("POST", b), idp(draftId));
const outcome = (id: string, o: OutreachOutcome | null) => putOutcome(req("PUT", { outcome: o }), idp(id));

// ---- seeding ----
async function seedCompany(o: { org?: string; status?: CompanyStatus; name?: string } = {}): Promise<string> {
  const id = store.id("0a0a0a0a");
  const company: NewCompany = {
    id,
    name: o.name ?? COMPANY_NAME,
    domain: `zorblax-${id.slice(-4)}.example`,
    companyNumber: null,
    country: "GB",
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
const companies = async (n: number, o: { org?: string; status?: CompanyStatus } = {}) => {
  const out: string[] = [];
  for (let i = 0; i < n; i += 1) out.push(await seedCompany(o));
  return out;
};

function seedDraft(companyId: string, state: DraftState, org = ORG, version = 1): DraftRow {
  const row: DraftRow & { org_id: string } = {
    org_id: org,
    id: store.id("0d0d0d0d"),
    company_id: companyId,
    version,
    sequence: 1,
    parent_draft_id: null,
    subject: "Your new Leeds clinic",
    segments: [
      { type: "statement", text: "Your newest clinic opened in Leeds in October.", fact_ids: [] },
      { type: "question", text: "Would it help to fill those roles faster?", fact_ids: [] },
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

/** A company already in the campaign, with an EXPORTED draft marked as sent by the Reviewer. */
async function sentIn(campaignId: string, o: { follow_up_on?: string } = {}) {
  const [companyId] = await companies(1);
  const draft = seedDraft(companyId, "EXPORTED");
  as(REVIEWER);
  await added(campaignId, [companyId]);
  const res = await sent(draft.id, { channel: "email", ...(o.follow_up_on ? { follow_up_on: o.follow_up_on } : {}) });
  expect(res.status).toBe(201);
  return { companyId, draft, msg: OutreachMessageView.parse(await res.json()) };
}

const rowOf = (messageId: string) => store.outreachMessages.find((m) => m.id === messageId)!;
const memberRows = (campaignId: string, companyId?: string) => store.campaignCompanies.filter((m) => m.campaign_id === campaignId && (companyId === undefined || m.company_id === companyId));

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
  store.addMember(ORG_B, ADMIN_B, ["admin"]);
  setDraftClock(() => new Date(NOW));
  setOutreachClock(() => new Date(NOW));
  fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(() => {
    throw new Error("campaigns must not call any other system");
  });
  logged = [];
  for (const m of ["log", "info", "warn", "error", "debug"] as const) consoleSpies.push(vi.spyOn(console, m).mockImplementation((...a: unknown[]) => void logged.push(a)));
  as(REVIEWER);
});

afterEach(() => {
  expect(fetchSpy).not.toHaveBeenCalled(); // a campaign sends nothing and calls no other system, in any case
  vi.restoreAllMocks();
  consoleSpies.length = 0;
  setDeps(null);
  setDraftClock(null);
  setOutreachClock(null);
});

// =====================================================================================================================
describe("C15-C01: create, list and read campaigns", () => {
  it("a Reviewer creates a campaign: ACTIVE, trimmed name, empty funnel, can_manage, no user id; one audit row with the channel only", async () => {
    const res = await create({ name: `  ${CAMPAIGN_NAME}  `, channel: "both" });
    const v = await campaignView(res, 201);
    expect(v).toMatchObject({ name: CAMPAIGN_NAME, channel: "both", status: "ACTIVE", archived_at: null, can_manage: true, funnel: { companies: 0, researched: 0, draft_ready: 0, approved: 0, sent: 0, replied: 0, meetings: 0, follow_ups_due: 0 } });
    expect(JSON.stringify(v)).not.toContain(REVIEWER);
    expect(store.campaigns).toHaveLength(1);
    expect(store.campaigns[0]).toMatchObject({ org_id: ORG, created_by: REVIEWER, name: CAMPAIGN_NAME });
    const events = audits("CAMPAIGN_CREATED");
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ orgId: ORG, actor: REVIEWER, targetType: "campaign", targetId: v.id, details: { channel: "both" } });
    expect(JSON.stringify(events)).not.toContain(CAMPAIGN_NAME);
  });

  it("an Admin counts as a Reviewer; a Researcher cannot create (403 and ROLE_DENIED, nothing stored)", async () => {
    as(ADMIN);
    expect((await newCampaign("Admin campaign")).can_manage).toBe(true);
    as(RESEARCHER);
    const res = await create({ name: "Researcher campaign", channel: "email" });
    expect(res.status).toBe(403);
    expect((await body(res)).error?.code).toBe("FORBIDDEN");
    expect(audits("ROLE_DENIED")).toHaveLength(1);
    expect(store.campaigns).toHaveLength(1);
    expect(audits("CAMPAIGN_CREATED")).toHaveLength(1);
  });

  it("a person who is not signed in gets 401; a person without an organization gets 404", async () => {
    as(null);
    expect((await create({ name: "x", channel: "email" })).status).toBe(401);
    expect((await getCampaignList(req("GET"))).status).toBe(401);
    as("77777777-0000-4000-8000-000000000007");
    expect((await create({ name: "x", channel: "email" })).status).toBe(404);
  });

  it("the name is 1 to 80 characters, plain text; anything else is a plain 400 with the field and nothing is stored", async () => {
    for (const name of ["", "   ", "x".repeat(CAMPAIGN_NAME_MAX + 1), "two\nlines", "tab\there", "bell\u0007"]) {
      const res = await create({ name, channel: "email" });
      expect(res.status, JSON.stringify(name)).toBe(400);
      const b = await body(res);
      expect(b.error?.code).toBe("VALIDATION_FAILED");
      expect(Object.keys(b.error?.fields ?? {})).toEqual(["name"]);
    }
    expect(store.campaigns).toHaveLength(0);
    const edge = await campaignView(await create({ name: "x".repeat(CAMPAIGN_NAME_MAX), channel: "linkedin" }), 201);
    expect(edge.name).toHaveLength(CAMPAIGN_NAME_MAX);
  });

  it("a body that breaks the contract is a plain 400: no channel, a wrong channel, a field the person does not control", async () => {
    for (const b of [{ name: "a" }, { name: "a", channel: "sms" }, { name: "a", channel: "email", org_id: ORG_B }, { name: "a", channel: "email", status: "ARCHIVED" }, { name: "a", channel: "email", created_by: ADMIN }, { channel: "email" }]) {
      expect((await create(b)).status, JSON.stringify(b)).toBe(400);
    }
    expect((await postCampaign(new Request("http://x/api/campaigns", { method: "POST", body: "not json" }))).status).toBe(400);
    expect(store.campaigns).toHaveLength(0);
  });

  it("a name is unique per organization WITHOUT regard to case: 409 with the fixed sentence; another organization may use it; an archived campaign keeps its name", async () => {
    await newCampaign("UK Cold Chain");
    for (const name of ["UK Cold Chain", "uk cold chain", "UK COLD CHAIN", "  uk cold chain "]) {
      const res = await create({ name, channel: "email" });
      expect(res.status, name).toBe(409);
      const b = await body(res);
      expect(b.error).toMatchObject({ code: "CONFLICT", message: CAMPAIGN_NAME_TAKEN_MESSAGE, fields: { name: CAMPAIGN_NAME_TAKEN_MESSAGE } });
    }
    expect(store.campaigns).toHaveLength(1);
    expect(audits("CAMPAIGN_CREATED")).toHaveLength(1);
    as(ADMIN_B);
    await newCampaign("UK Cold Chain");
    as(REVIEWER);
    const first = store.campaigns.find((c) => c.org_id === ORG)!;
    expect((await patch(first.id, { status: "ARCHIVED" })).status).toBe(200);
    expect((await create({ name: "uk cold chain", channel: "email" })).status).toBe(409); // archiving does not free the name
  });

  it("two creations with the same name at the same moment: one wins (201), the other is a plain 409, one row", async () => {
    const [a, b] = await Promise.all([create({ name: "Same Name", channel: "email" }), create({ name: "same name", channel: "both" })]);
    expect([a.status, b.status].sort()).toEqual([201, 409]);
    expect(store.campaigns).toHaveLength(1);
  });

  it("the list: active by default, newest first; `archived` and `all` filter; the counts are for the whole organization whatever the filter; every role reads", async () => {
    const one = await newCampaign("One");
    const two = await newCampaign("Two");
    const three = await newCampaign("Three");
    await patch(two.id, { status: "ARCHIVED" });
    const active = await campaigns();
    expect(active.campaigns.map((c) => c.id)).toEqual([three.id, one.id]);
    expect(active.counts).toEqual({ active: 2, archived: 1 });
    expect(active.can_create).toBe(true);
    expect((await campaigns("archived")).campaigns.map((c) => c.id)).toEqual([two.id]);
    const all = await campaigns("all");
    expect(all.campaigns.map((c) => c.id)).toEqual([three.id, two.id, one.id]);
    expect(all.counts).toEqual({ active: 2, archived: 1 });
    for (const [user, canCreate] of [[RESEARCHER, false], [REVIEWER, true], [ADMIN, true]] as const) {
      as(user);
      const l = await campaigns("all");
      expect(l.campaigns).toHaveLength(3);
      expect(l.can_create).toBe(canCreate);
      expect(l.campaigns.find((c) => c.id === one.id)?.can_manage).toBe(canCreate);
      expect(l.campaigns.find((c) => c.id === two.id)?.can_manage).toBe(false); // archived: nothing left to manage
    }
    as(REVIEWER);
    expect((await getCampaignList(req("GET", undefined, "http://x/api/campaigns?status=everything"))).status).toBe(400);
  });

  it("the list shows the funnel of every campaign, from one batch of reads", async () => {
    const a = await newCampaign("A");
    const b = await newCampaign("B");
    const ca = await companies(3);
    const cb = await companies(2);
    await added(a.id, ca);
    await added(b.id, cb);
    const l = await campaigns();
    expect(l.campaigns.find((c) => c.id === a.id)?.funnel.companies).toBe(3);
    expect(l.campaigns.find((c) => c.id === b.id)?.funnel.companies).toBe(2);
  });

  it("the detail: the campaign and its members newest added first, with where each stands; every role reads; an unknown id is 404", async () => {
    const c = await newCampaign();
    const [x, y, z] = await companies(3);
    await added(c.id, [x]);
    await added(c.id, [y]);
    await added(c.id, [z]);
    seedDraft(y, "DRAFT_READY");
    for (const user of [RESEARCHER, REVIEWER, ADMIN]) {
      as(user);
      const d = await detail(c.id);
      expect(d.truncated).toBe(false);
      expect(d.companies.map((r) => r.company_id)).toEqual([z, y, x]);
      expect(d.companies.find((r) => r.company_id === y)).toMatchObject({ name: COMPANY_NAME, status: "RESEARCHED", draft_state: "DRAFT_READY", outcome: null, sent: false });
      expect(d.companies.find((r) => r.company_id === x)).toMatchObject({ draft_state: null, outcome: null, sent: false });
      expect(d.campaign.can_manage).toBe(user !== RESEARCHER);
      expect(JSON.stringify(d)).not.toContain(REVIEWER);
    }
    for (const id of [UNKNOWN_ID, "not-an-id", "../../etc"]) expect((await getCampaignDetail(req("GET"), idp(id))).status, id).toBe(404);
  });
});

// =====================================================================================================================
describe("C15-C02: adding and removing companies", () => {
  it("adds companies: counts, funnel, one audit row with the count and the ids (no names)", async () => {
    const c = await newCampaign();
    const ids = await companies(3);
    const r = await added(c.id, ids);
    expect(r).toMatchObject({ added: 3, already_in_campaign: 0, skipped: [] });
    expect(r.campaign.funnel.companies).toBe(3);
    expect(memberRows(c.id)).toHaveLength(3);
    expect(memberRows(c.id).every((m) => m.org_id === ORG && m.active && m.removed_at === null && m.added_by === REVIEWER)).toBe(true);
    const events = audits("CAMPAIGN_COMPANY_ADDED");
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ orgId: ORG, actor: REVIEWER, targetType: "campaign", targetId: c.id });
    expect(events[0].details).toEqual({ count: 3, company_ids: ids });
    expect(JSON.stringify(events)).not.toContain(COMPANY_NAME);
    expect(JSON.stringify(events)).not.toContain(CAMPAIGN_NAME);
  });

  it("is idempotent: adding companies that are already in the campaign changes nothing and audits nothing; a mixed call adds only the new ones", async () => {
    const c = await newCampaign();
    const ids = await companies(3);
    await added(c.id, ids);
    const again = await added(c.id, ids);
    expect(again).toMatchObject({ added: 0, already_in_campaign: 3, skipped: [] });
    expect(memberRows(c.id)).toHaveLength(3);
    expect(audits("CAMPAIGN_COMPANY_ADDED")).toHaveLength(1);
    const [fresh] = await companies(1);
    const mixed = await added(c.id, [ids[0], fresh, ids[1]]);
    expect(mixed).toMatchObject({ added: 1, already_in_campaign: 2, skipped: [] });
    expect(memberRows(c.id)).toHaveLength(4);
    expect(audits("CAMPAIGN_COMPANY_ADDED")).toHaveLength(2);
    expect(audits("CAMPAIGN_COMPANY_ADDED")[1].details).toEqual({ count: 1, company_ids: [fresh] });
  });

  it("a company is in at most ONE active campaign: a second campaign reports it as skipped (in_other_campaign, naming the first), and never moves it", async () => {
    const first = await newCampaign("First");
    const second = await newCampaign("Second");
    const [a, b] = await companies(2);
    await added(first.id, [a, b]);
    const r = await added(second.id, [a]);
    expect(r).toMatchObject({ added: 0, already_in_campaign: 0, skipped: [{ company_id: a, reason: "in_other_campaign", campaign: { id: first.id, name: "First", status: "ACTIVE" } }] });
    expect(r.campaign.funnel.companies).toBe(0);
    expect(memberRows(second.id)).toHaveLength(0);
    expect(memberRows(first.id, a)).toHaveLength(1);
    expect(memberRows(first.id, a)[0]).toMatchObject({ active: true, removed_at: null });
    expect(audits("CAMPAIGN_COMPANY_ADDED")).toHaveLength(1); // the second call added nothing
    // a mixed call: the new one joins, the taken one is reported
    const [c] = await companies(1);
    const mixed = await added(second.id, [a, c, b]);
    expect(mixed.added).toBe(1);
    expect(mixed.skipped.map((s) => [s.company_id, s.reason, s.campaign?.id])).toEqual([[a, "in_other_campaign", first.id], [b, "in_other_campaign", first.id]]);
  });

  it("to move a company: remove it from the first campaign, then add it to the second", async () => {
    const first = await newCampaign("First");
    const second = await newCampaign("Second");
    const [a] = await companies(1);
    await added(first.id, [a]);
    const left = await campaignView(await remove(first.id, a));
    expect(left.funnel.companies).toBe(0);
    expect(await added(second.id, [a])).toMatchObject({ added: 1, skipped: [] });
    expect(memberRows(first.id, a)[0]).toMatchObject({ active: false, removed_by: REVIEWER });
    expect(memberRows(second.id, a)[0]).toMatchObject({ active: true, removed_at: null });
  });

  it("two people add the same company to two campaigns at the same moment: one wins, the other is told it is taken (the database keeps one active membership)", async () => {
    const first = await newCampaign("First");
    const second = await newCampaign("Second");
    const [a] = await companies(1);
    const [x, y] = await Promise.all([added(first.id, [a]), added(second.id, [a])]);
    expect([x.added, y.added].sort()).toEqual([0, 1]);
    const loser = x.added === 0 ? x : y;
    const winner = x.added === 0 ? second : first; // x answers for `first`, y for `second`
    expect(loser.skipped).toEqual([{ company_id: a, reason: "in_other_campaign", campaign: { id: winner.id, name: winner.name, status: "ACTIVE" } }]);
    expect(store.campaignCompanies.filter((m) => m.company_id === a && m.active)).toHaveLength(1);
  });

  it("a company that is not a lead (SUPPRESSED, BLOCKED_EXISTING_CLIENT, DUPLICATE) is skipped as not_a_lead, never an error; ON_HOLD can join", async () => {
    const c = await newCampaign();
    const suppressed = await seedCompany({ status: "SUPPRESSED" });
    const client = await seedCompany({ status: "BLOCKED_EXISTING_CLIENT" });
    const duplicate = await seedCompany({ status: "DUPLICATE" });
    const hold = await seedCompany({ status: "ON_HOLD" });
    const ok = await seedCompany({ status: "IMPORTED" });
    const r = await added(c.id, [suppressed, ok, client, hold, duplicate]);
    expect(r.added).toBe(2);
    expect(r.skipped).toEqual([
      { company_id: suppressed, reason: "not_a_lead", campaign: null },
      { company_id: client, reason: "not_a_lead", campaign: null },
      { company_id: duplicate, reason: "not_a_lead", campaign: null },
    ]);
    expect(memberRows(c.id).map((m) => m.company_id).sort()).toEqual([ok, hold].sort());
  });

  it("a member that is suppressed later stays a member (it is shown with its status); adding it again says it is already in, not skipped", async () => {
    const c = await newCampaign();
    const [a] = await companies(1);
    await added(c.id, [a]);
    store.companies.find((x) => x.id === a)!.status = "SUPPRESSED";
    const again = await added(c.id, [a]);
    expect(again).toMatchObject({ added: 0, already_in_campaign: 1, skipped: [] });
    expect((await detail(c.id)).companies[0]).toMatchObject({ company_id: a, status: "SUPPRESSED" });
  });

  it("adding starts nothing: no research, no draft, no message, no change to the company, and nothing is sent", async () => {
    const c = await newCampaign();
    const ids = await companies(3);
    const before = JSON.stringify([store.companies, store.drafts, store.outreachMessages]);
    await added(c.id, ids);
    expect(JSON.stringify([store.companies, store.drafts, store.outreachMessages])).toBe(before);
    expect(store.audits.map((a) => a.action).filter((a) => a !== "CAMPAIGN_CREATED" && a !== "CAMPAIGN_COMPANY_ADDED")).toEqual([]);
  });

  it("any company id that is unknown makes the whole call 404 and writes nothing: the good ids are not added either, and it is not audited as a cross-organization attempt", async () => {
    const c = await newCampaign();
    const [good] = await companies(1);
    for (const ids of [[good, UNKNOWN_ID], [UNKNOWN_ID, good]]) {
      const res = await add(c.id, ids);
      expect(res.status).toBe(404);
      expect((await body(res)).error?.code).toBe("NOT_FOUND");
    }
    expect(memberRows(c.id)).toHaveLength(0);
    expect(audits("CAMPAIGN_COMPANY_ADDED")).toHaveLength(0);
    expect(audits("CROSS_ORG_ACCESS_DENIED")).toHaveLength(0);
  });

  it("a company of ANOTHER organization makes the call 404 with the same body as an unknown id, is audited in the caller's organization, and nothing is written", async () => {
    const c = await newCampaign();
    const [good] = await companies(1);
    const [foreign] = await companies(1, { org: ORG_B });
    const res = await add(c.id, [good, foreign]);
    expect(res.status).toBe(404);
    expect(await body(res)).toEqual(await body(await add(c.id, [good, UNKNOWN_ID])));
    expect(memberRows(c.id)).toHaveLength(0);
    const cross = audits("CROSS_ORG_ACCESS_DENIED");
    expect(cross).toHaveLength(1);
    expect(cross[0]).toMatchObject({ orgId: ORG, actor: REVIEWER, targetType: "company", targetId: foreign });
    expect(audits("CAMPAIGN_COMPANY_ADDED")).toHaveLength(0);
  });

  it("an archived campaign accepts no company: 409 with the fixed sentence, nothing written", async () => {
    const c = await newCampaign();
    await patch(c.id, { status: "ARCHIVED" });
    const [a] = await companies(1);
    const res = await add(c.id, [a]);
    expect(res.status).toBe(409);
    expect((await body(res)).error).toMatchObject({ code: "CONFLICT", message: CAMPAIGN_ARCHIVED_MESSAGE });
    expect(memberRows(c.id)).toHaveLength(0);
    expect(audits("CAMPAIGN_COMPANY_ADDED")).toHaveLength(0);
  });

  it("takes 1 to 200 company ids, each a uuid, each once; anything else is a plain 400", async () => {
    const c = await newCampaign();
    const many = Array.from({ length: CAMPAIGN_ADD_MAX + 1 }, (_, i) => `0f0f0f0f-0000-4000-8000-${String(i).padStart(12, "0")}`);
    for (const ids of [[], ["c_1"], [UNKNOWN_ID, UNKNOWN_ID], many]) expect((await add(c.id, ids)).status, JSON.stringify(ids).slice(0, 40)).toBe(400);
    expect((await postCompanies(req("POST", { company_ids: [UNKNOWN_ID], campaign_id: c.id }), idp(c.id))).status).toBe(400);
    expect((await postCompanies(req("POST", {}), idp(c.id))).status).toBe(400);
    expect(memberRows(c.id)).toHaveLength(0);
  });

  it("takes exactly 200 companies in one call", async () => {
    const c = await newCampaign();
    const ids = await companies(CAMPAIGN_ADD_MAX);
    const r = await added(c.id, ids);
    expect(r.added).toBe(CAMPAIGN_ADD_MAX);
    expect(r.campaign.funnel.companies).toBe(CAMPAIGN_ADD_MAX);
    expect(audits("CAMPAIGN_COMPANY_ADDED")[0].details).toMatchObject({ count: CAMPAIGN_ADD_MAX });
  });

  it("a Researcher can neither add nor remove (403 and ROLE_DENIED); an unknown campaign is 404", async () => {
    const c = await newCampaign();
    const [a] = await companies(1);
    await added(c.id, [a]);
    as(RESEARCHER);
    expect((await add(c.id, [a])).status).toBe(403);
    expect((await remove(c.id, a)).status).toBe(403);
    expect(audits("ROLE_DENIED")).toHaveLength(2);
    expect(memberRows(c.id)).toHaveLength(1);
    as(REVIEWER);
    expect((await add(UNKNOWN_ID, [a])).status).toBe(404);
    expect((await add("not-an-id", [a])).status).toBe(404);
  });

  it("removing: the company leaves, the row stays as history (removed, no longer active), the funnel follows, the audit row has the id and the count", async () => {
    const c = await newCampaign();
    const [a, b] = await companies(2);
    await added(c.id, [a, b]);
    const v = await campaignView(await remove(c.id, a));
    expect(v.funnel.companies).toBe(1);
    expect(memberRows(c.id, a)).toHaveLength(1);
    expect(memberRows(c.id, a)[0]).toMatchObject({ removed_at: NOW, removed_by: REVIEWER, active: false });
    expect((await detail(c.id)).companies.map((r) => r.company_id)).toEqual([b]);
    const events = audits("CAMPAIGN_COMPANY_REMOVED");
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ orgId: ORG, actor: REVIEWER, targetType: "campaign", targetId: c.id, details: { count: 1, company_ids: [a] } });
  });

  it("a company can join the same campaign again after a removal: a NEW row, the removed one stays as history", async () => {
    const c = await newCampaign();
    const [a] = await companies(1);
    await added(c.id, [a]);
    await remove(c.id, a);
    expect(await added(c.id, [a])).toMatchObject({ added: 1, already_in_campaign: 0 });
    expect(memberRows(c.id, a)).toHaveLength(2);
    expect(memberRows(c.id, a).filter((m) => m.removed_at === null && m.active)).toHaveLength(1);
    expect((await detail(c.id)).campaign.funnel.companies).toBe(1);
  });

  it("removing a company that is not a member is a plain 409; an unknown or another organization's company or campaign is 404 (the other organization's is audited)", async () => {
    const c = await newCampaign();
    const [a] = await companies(1);
    const [foreign] = await companies(1, { org: ORG_B });
    const res = await remove(c.id, a);
    expect(res.status).toBe(409);
    expect((await body(res)).error).toMatchObject({ code: "CONFLICT", message: CAMPAIGN_NOT_A_MEMBER_MESSAGE });
    await added(c.id, [a]);
    await remove(c.id, a);
    expect((await remove(c.id, a)).status).toBe(409); // already left
    for (const id of [UNKNOWN_ID, "not-an-id"]) expect((await remove(c.id, id)).status, id).toBe(404);
    expect((await remove(UNKNOWN_ID, a)).status).toBe(404);
    expect(audits("CROSS_ORG_ACCESS_DENIED")).toHaveLength(0);
    expect((await remove(c.id, foreign)).status).toBe(404);
    expect(audits("CROSS_ORG_ACCESS_DENIED")).toHaveLength(1);
    expect(audits("CAMPAIGN_COMPANY_REMOVED")).toHaveLength(1); // only the real removal
  });

  it("an archived campaign keeps its members: removing from it is a plain 409 and changes nothing", async () => {
    const c = await newCampaign();
    const [a] = await companies(1);
    await added(c.id, [a]);
    await patch(c.id, { status: "ARCHIVED" });
    const res = await remove(c.id, a);
    expect(res.status).toBe(409);
    expect((await body(res)).error).toMatchObject({ code: "CONFLICT", message: CAMPAIGN_ARCHIVED_REMOVE_MESSAGE });
    expect(memberRows(c.id, a)[0]).toMatchObject({ removed_at: null, active: false });
    expect((await detail(c.id)).campaign.funnel.companies).toBe(1);
  });
});

// =====================================================================================================================
describe("C15-C03: rename, change the channel, archive", () => {
  it("renames (a change of case only is a change) and changes the channel; the audit rows say what changed, never the name", async () => {
    const c = await newCampaign("Original", "email");
    const renamed = await campaignView(await patch(c.id, { name: "  New Name  " }));
    expect(renamed.name).toBe("New Name");
    expect(await campaignView(await patch(c.id, { name: "NEW NAME" }))).toMatchObject({ name: "NEW NAME" });
    expect(await campaignView(await patch(c.id, { channel: "both" }))).toMatchObject({ channel: "both", name: "NEW NAME" });
    expect(await campaignView(await patch(c.id, { name: "Third", channel: "linkedin" }))).toMatchObject({ name: "Third", channel: "linkedin" });
    const events = audits("CAMPAIGN_UPDATED");
    expect(events.map((e) => e.details)).toEqual([{ name_changed: true }, { name_changed: true }, { previous_channel: "email", channel: "both" }, { name_changed: true, previous_channel: "both", channel: "linkedin" }]);
    for (const e of events) expect(e).toMatchObject({ orgId: ORG, actor: REVIEWER, targetType: "campaign", targetId: c.id });
    expect(JSON.stringify(events)).not.toMatch(/Original|New Name|NEW NAME|Third/);
  });

  it("a change that changes nothing writes and audits nothing", async () => {
    const c = await newCampaign("Same", "email");
    await campaignView(await patch(c.id, { name: "Same" }));
    await campaignView(await patch(c.id, { channel: "email" }));
    await campaignView(await patch(c.id, { name: " Same ", channel: "email" }));
    expect(audits("CAMPAIGN_UPDATED")).toHaveLength(0);
  });

  it("a name another campaign has is a plain 409 (case ignored) and nothing changes", async () => {
    await newCampaign("Taken");
    const other = await newCampaign("Other");
    for (const name of ["Taken", "TAKEN", " taken "]) {
      const res = await patch(other.id, { name });
      expect(res.status, name).toBe(409);
      expect((await body(res)).error).toMatchObject({ code: "CONFLICT", message: CAMPAIGN_NAME_TAKEN_MESSAGE });
    }
    expect(store.campaigns.find((x) => x.id === other.id)?.name).toBe("Other");
    expect(audits("CAMPAIGN_UPDATED")).toHaveLength(0);
  });

  it("two renames to the same name at the same moment: one wins, the other is a plain 409", async () => {
    const a = await newCampaign("A");
    const b = await newCampaign("B");
    const [x, y] = await Promise.all([patch(a.id, { name: "Shared" }), patch(b.id, { name: "shared" })]);
    expect([x.status, y.status].sort()).toEqual([200, 409]);
  });

  it("a body that breaks the contract is a plain 400: nothing to change, an empty name, a name that is too long, reopening, a field the person does not control", async () => {
    const c = await newCampaign();
    for (const b of [{}, { name: "" }, { name: "x".repeat(CAMPAIGN_NAME_MAX + 1) }, { name: "two\nlines" }, { status: "ACTIVE" }, { channel: "sms" }, { org_id: ORG_B }, { name: "ok", created_by: ADMIN }]) {
      expect((await patch(c.id, b)).status, JSON.stringify(b)).toBe(400);
    }
    expect(audits("CAMPAIGN_UPDATED")).toHaveLength(0);
  });

  it("archiving is final: it keeps the name, the channel, the members and the numbers, sets the time, and frees the companies", async () => {
    const c = await newCampaign("To archive", "both");
    const ids = await companies(2);
    await added(c.id, ids);
    seedDraft(ids[0], "APPROVED");
    const before = await funnelOf(c.id);
    const v = await campaignView(await patch(c.id, { status: "ARCHIVED" }));
    expect(v).toMatchObject({ name: "To archive", channel: "both", status: "ARCHIVED", archived_at: NOW, can_manage: false });
    expect(v.funnel).toEqual(before);
    expect(memberRows(c.id).every((m) => m.removed_at === null && m.active === false)).toBe(true); // still members, no longer holding the company
    expect((await detail(c.id)).companies).toHaveLength(2);
    expect(audits("CAMPAIGN_UPDATED")[0].details).toEqual({ archived: true, companies_freed: 2 });
    // the companies are free: another active campaign takes them
    const next = await newCampaign("Next");
    expect(await added(next.id, ids)).toMatchObject({ added: 2, skipped: [] });
  });

  it("archiving again changes nothing and audits nothing; an archived campaign can be renamed, keeps its channel (409 on a change), and never reopens", async () => {
    const c = await newCampaign("Old name", "email");
    await patch(c.id, { status: "ARCHIVED" });
    expect(audits("CAMPAIGN_UPDATED")).toHaveLength(1);
    expect(await campaignView(await patch(c.id, { status: "ARCHIVED" }))).toMatchObject({ status: "ARCHIVED", archived_at: NOW });
    expect(audits("CAMPAIGN_UPDATED")).toHaveLength(1);
    expect(await campaignView(await patch(c.id, { name: "New name" }))).toMatchObject({ name: "New name", status: "ARCHIVED", archived_at: NOW });
    expect(audits("CAMPAIGN_UPDATED").at(-1)?.details).toEqual({ name_changed: true });
    const res = await patch(c.id, { channel: "linkedin" });
    expect(res.status).toBe(409);
    expect((await body(res)).error).toMatchObject({ code: "CONFLICT", message: CAMPAIGN_ARCHIVED_CHANNEL_MESSAGE });
    expect(await campaignView(await patch(c.id, { channel: "email" }))).toMatchObject({ channel: "email" }); // the same channel is not a change
    expect((await patch(c.id, { status: "ACTIVE" })).status).toBe(400);
    expect(store.campaigns[0]).toMatchObject({ status: "ARCHIVED", channel: "email" });
  });

  it("archiving at the same moment as another person: one archives, the other sees it archived; nothing is archived twice", async () => {
    const c = await newCampaign();
    const [x, y] = await Promise.all([patch(c.id, { status: "ARCHIVED" }), patch(c.id, { status: "ARCHIVED" })]);
    expect([x.status, y.status]).toEqual([200, 200]);
    expect(audits("CAMPAIGN_UPDATED").length).toBeLessThanOrEqual(2);
    expect(store.campaigns[0].status).toBe("ARCHIVED");
  });

  it("a Researcher cannot change a campaign (403 and ROLE_DENIED); an unknown id is 404", async () => {
    const c = await newCampaign();
    as(RESEARCHER);
    expect((await patch(c.id, { name: "Hijack" })).status).toBe(403);
    expect(audits("ROLE_DENIED")).toHaveLength(1);
    expect(store.campaigns[0].name).toBe(CAMPAIGN_NAME);
    as(REVIEWER);
    for (const id of [UNKNOWN_ID, "not-an-id"]) expect((await patch(id, { name: "x" })).status, id).toBe(404);
  });
});

// =====================================================================================================================
describe("C15-C04: the funnel is counted from the business tables", () => {
  /** Nine members in the states of the contract's definitions; three of them are marked as sent from inside the campaign. */
  async function scenario() {
    const c = await newCampaign("Q1");
    const [m1, m2, m3, m4, m8, m9] = await companies(6);
    const [m5, m6, m7] = await companies(3);
    store.companies.find((x) => x.id === m9)!.status = "IMPORTED";
    seedDraft(m2, "DRAFT_READY");
    seedDraft(m3, "EDITED");
    seedDraft(m4, "APPROVED");
    seedDraft(m8, "REJECTED");
    const d5 = seedDraft(m5, "EXPORTED");
    const d6 = seedDraft(m6, "EXPORTED");
    const d7 = seedDraft(m7, "EXPORTED");
    store.companies.find((x) => x.id === m1)!.status = "RESEARCHED";
    await added(c.id, [m1, m2, m3, m4, m5, m6, m7, m8, m9]);
    const msg5 = OutreachMessageView.parse(await (await sent(d5.id, { channel: "email", follow_up_on: addDays(TODAY, 4) })).json());
    const msg6 = OutreachMessageView.parse(await (await sent(d6.id, { channel: "linkedin", follow_up_on: addDays(TODAY, 4) })).json());
    const msg7 = OutreachMessageView.parse(await (await sent(d7.id, { channel: "email", follow_up_on: TODAY })).json());
    await outcome(msg5.id, "REPLIED");
    await outcome(msg6.id, "MEETING");
    return { c, m: { m1, m2, m3, m4, m5, m6, m7, m8, m9 }, msg5, msg6, msg7 };
  }

  it("companies, researched, draft ready, approved, sent, replied, meetings and follow-ups due, each as the contract defines it", async () => {
    const s = await scenario();
    expect(await funnelOf(s.c.id)).toEqual({
      companies: 9, // m1 to m9
      researched: 8, // status RESEARCHED (m1), a draft in any state (m2 to m4, m8), a sent message (m5 to m7); m9 is only imported
      draft_ready: 6, // DRAFT_READY, EDITED, APPROVED, or a sent message: m2, m3, m4, m5, m6, m7 (m8 is REJECTED)
      approved: 4, // APPROVED or a sent message: m4, m5, m6, m7
      sent: 3, // m5, m6, m7
      replied: 2, // REPLIED and MEETING: m5, m6
      meetings: 1, // MEETING: m6
      follow_ups_due: 1, // m7: the date has arrived (today) and there is no outcome
    });
    const d = await detail(s.c.id);
    const row = (id: string) => d.companies.find((r) => r.company_id === id);
    expect(row(s.m.m5)).toMatchObject({ draft_state: "EXPORTED", sent: true, outcome: "REPLIED" });
    expect(row(s.m.m6)).toMatchObject({ sent: true, outcome: "MEETING" });
    expect(row(s.m.m7)).toMatchObject({ sent: true, outcome: null });
    expect(row(s.m.m8)).toMatchObject({ draft_state: "REJECTED", sent: false, outcome: null });
    expect(row(s.m.m9)).toMatchObject({ status: "IMPORTED", draft_state: null, sent: false });
  });

  it("is read from the tables, never from the audit log (the log can be empty and the numbers stay)", async () => {
    const s = await scenario();
    const before = await funnelOf(s.c.id);
    store.audits.length = 0;
    expect(await funnelOf(s.c.id)).toEqual(before);
    expect((await campaigns()).campaigns[0].funnel).toEqual(before);
  });

  it("follows the tables: an outcome clears a follow-up that was due, a later date is not due, a new draft state moves the company on", async () => {
    const s = await scenario();
    expect((await funnelOf(s.c.id)).follow_ups_due).toBe(1);
    await outcome(s.msg7.id, "NO_REPLY");
    expect((await funnelOf(s.c.id)).follow_ups_due).toBe(0);
    await outcome(s.msg7.id, null);
    expect((await funnelOf(s.c.id)).follow_ups_due).toBe(1);
    const next = rowOf(s.msg5.id);
    expect(next.campaign_id).toBe(s.c.id);
    store.drafts.find((d) => d.company_id === s.m.m2)!.state = "APPROVED";
    expect((await funnelOf(s.c.id)).approved).toBe(5);
  });

  it("removing a company AFTER it was sent never rewrites what was sent: sent, replied, meetings and follow-ups due stay, the member steps drop", async () => {
    const s = await scenario();
    await remove(s.c.id, s.m.m6);
    expect(await funnelOf(s.c.id)).toEqual({ companies: 8, researched: 7, draft_ready: 5, approved: 3, sent: 3, replied: 2, meetings: 1, follow_ups_due: 1 });
    expect(rowOf(s.msg6.id).campaign_id).toBe(s.c.id);
    expect((await outreachList(`?campaign_id=${s.c.id}`)).items.map((i) => i.id)).toContain(s.msg6.id);
    // the company joins another campaign: that one starts at zero for sent, and the first one keeps the history
    const other = await newCampaign("Other");
    await added(other.id, [s.m.m6]);
    expect(await funnelOf(other.id)).toMatchObject({ companies: 1, researched: 1, draft_ready: 1, approved: 1, sent: 0, replied: 0, meetings: 0, follow_ups_due: 0 });
    expect((await funnelOf(s.c.id)).meetings).toBe(1);
  });

  it("archiving keeps every number as it was", async () => {
    const s = await scenario();
    const before = await funnelOf(s.c.id);
    await patch(s.c.id, { status: "ARCHIVED" });
    expect(await funnelOf(s.c.id)).toEqual(before);
    expect((await campaigns("archived")).campaigns[0].funnel).toEqual(before);
  });

  it("a campaign counts its own messages only: another campaign's and a message sent outside any campaign are not in it", async () => {
    const a = await newCampaign("A");
    const b = await newCampaign("B");
    const inA = await sentIn(a.id);
    const inB = await sentIn(b.id);
    const [loose] = await companies(1);
    const looseDraft = seedDraft(loose, "EXPORTED");
    as(REVIEWER);
    expect((await sent(looseDraft.id)).status).toBe(201);
    expect(rowOf(inA.msg.id).campaign_id).toBe(a.id);
    expect(rowOf(inB.msg.id).campaign_id).toBe(b.id);
    expect(store.outreachMessages.find((m) => m.company_id === loose)?.campaign_id).toBeNull();
    expect((await funnelOf(a.id)).sent).toBe(1);
    expect((await funnelOf(b.id)).sent).toBe(1);
    // a company that is added to a campaign AFTER it was sent is a member, but its message is not the campaign's
    await added(a.id, [loose]);
    expect(await funnelOf(a.id)).toMatchObject({ companies: 2, sent: 1 });
  });

  it("a company with several drafts shows its newest draft; a draft of a company that is not a member counts for nobody", async () => {
    const c = await newCampaign();
    const [a, outsider] = await companies(2);
    seedDraft(a, "EDITED", ORG, 1);
    seedDraft(a, "DRAFT_READY", ORG, 2);
    seedDraft(outsider, "APPROVED");
    await added(c.id, [a]);
    expect((await detail(c.id)).companies[0].draft_state).toBe("DRAFT_READY");
    expect(await funnelOf(c.id)).toMatchObject({ companies: 1, researched: 1, draft_ready: 1, approved: 0 });
  });

  it("the funnel of a large campaign is complete: more members than one page of the database returns", async () => {
    const c = await newCampaign();
    const ids = await companies(CAMPAIGN_ADD_MAX);
    await added(c.id, ids);
    for (const id of ids.slice(0, 150)) seedDraft(id, "APPROVED");
    const f = await funnelOf(c.id);
    expect(f).toMatchObject({ companies: CAMPAIGN_ADD_MAX, researched: CAMPAIGN_ADD_MAX, approved: 150 });
  });
});

// =====================================================================================================================
describe("C15-C05: a sent message names its campaign", () => {
  it("Mark as sent copies the company's ACTIVE campaign into the message; the view names it", async () => {
    const c = await newCampaign("Copy me");
    const m = await sentIn(c.id);
    expect(rowOf(m.msg.id).campaign_id).toBe(c.id);
    expect(m.msg.campaign).toEqual({ id: c.id, name: "Copy me", status: "ACTIVE" });
    expect(OutreachMessageView.parse(m.msg).campaign?.name).toBe("Copy me");
  });

  it("a company that is in no campaign is marked as sent with no campaign (null)", async () => {
    const [a] = await companies(1);
    const draft = seedDraft(a, "EXPORTED");
    const res = await sent(draft.id);
    expect(res.status).toBe(201);
    const msg = OutreachMessageView.parse(await res.json());
    expect(msg.campaign).toBeNull();
    expect(rowOf(msg.id).campaign_id).toBeNull();
  });

  it("a company that left the campaign before it was sent is marked with no campaign; one that is in another campaign gets that one", async () => {
    const first = await newCampaign("First");
    const second = await newCampaign("Second");
    const [a, b] = await companies(2);
    await added(first.id, [a, b]);
    await remove(first.id, a);
    await added(second.id, [a]);
    const da = seedDraft(a, "EXPORTED");
    const db = seedDraft(b, "EXPORTED");
    const ma = OutreachMessageView.parse(await (await sent(da.id)).json());
    const mb = OutreachMessageView.parse(await (await sent(db.id)).json());
    expect(ma.campaign?.id).toBe(second.id);
    expect(mb.campaign?.id).toBe(first.id);
  });

  it("the message keeps the campaign it was sent in: after the company left, after another campaign took the company, and after the campaign was archived", async () => {
    const first = await newCampaign("First");
    const m = await sentIn(first.id);
    await remove(first.id, m.companyId);
    const second = await newCampaign("Second");
    await added(second.id, [m.companyId]);
    await patch(first.id, { status: "ARCHIVED" });
    const item = (await outreachList()).items.find((i) => i.id === m.msg.id)!;
    expect(item.campaign).toEqual({ id: first.id, name: "First", status: "ARCHIVED" });
    expect(rowOf(m.msg.id).campaign_id).toBe(first.id);
    // the company page: its messages keep their campaign, and the page names the campaign the company is in NOW
    const res = await getCompanyOutreach(req("GET"), idp(m.companyId));
    const page = CompanyOutreach.parse(await res.json());
    expect(page.campaign).toEqual({ id: second.id, name: "Second", status: "ACTIVE" });
    expect(page.messages[0].campaign?.id).toBe(first.id);
  });

  it("the company page names no campaign for a company in none (null), and none for a company whose campaign was archived", async () => {
    const c = await newCampaign();
    const [a, b] = await companies(2);
    await added(c.id, [a]);
    const page = async (id: string) => CompanyOutreach.parse(await (await getCompanyOutreach(req("GET"), idp(id))).json());
    expect((await page(b)).campaign).toBeNull();
    expect((await page(a)).campaign).toEqual({ id: c.id, name: CAMPAIGN_NAME, status: "ACTIVE" });
    await patch(c.id, { status: "ARCHIVED" });
    expect((await page(a)).campaign).toBeNull();
  });

  it("the outcome and follow-up answers carry the campaign too; the approval view of the draft shows it", async () => {
    const c = await newCampaign("Shown");
    const m = await sentIn(c.id);
    const o = OutreachMessageView.parse(await (await outcome(m.msg.id, "NO_REPLY")).json());
    expect(o.campaign).toEqual({ id: c.id, name: "Shown", status: "ACTIVE" });
    const view = DraftView.parse(await (await getDraft(req("GET"), idp(m.draft.id))).json());
    expect(view.outreach?.sent?.campaign).toEqual({ id: c.id, name: "Shown", status: "ACTIVE" });
  });

  it("GET /api/outreach?campaign_id= limits the list to that campaign; the counts stay for the whole organization; combines with the filters", async () => {
    const a = await newCampaign("A");
    const b = await newCampaign("B");
    const inA1 = await sentIn(a.id);
    const inA2 = await sentIn(a.id, { follow_up_on: TODAY });
    await sentIn(b.id);
    const [loose] = await companies(1);
    as(REVIEWER);
    await sent(seedDraft(loose, "EXPORTED").id);
    const all = await outreachList();
    expect(all.items).toHaveLength(4);
    const onlyA = await outreachList(`?campaign_id=${a.id}`);
    expect(onlyA.items.map((i) => i.id).sort()).toEqual([inA1.msg.id, inA2.msg.id].sort());
    expect(onlyA.counts).toEqual(all.counts); // whole-organization counts
    expect(onlyA.counts.all).toBe(4);
    expect((await outreachList(`?campaign_id=${a.id}&filter=due`)).items.map((i) => i.id)).toEqual([inA2.msg.id]);
    expect((await outreachList(`?campaign_id=${b.id}`)).items).toHaveLength(1);
    const none = await newCampaign("Empty");
    expect((await outreachList(`?campaign_id=${none.id}`)).items).toEqual([]);
  });

  it("an unknown campaign id is 404 (not audited); another organization's is 404 with the same body and audited; a value that is not an id is a plain 400", async () => {
    const mine = await newCampaign("Mine");
    as(ADMIN_B);
    const theirs = await newCampaign("Theirs");
    as(REVIEWER);
    const unknown = await getOutreach(req("GET", undefined, `http://x/api/outreach?campaign_id=${UNKNOWN_ID}`));
    expect(unknown.status).toBe(404);
    expect(audits("CROSS_ORG_ACCESS_DENIED")).toHaveLength(0);
    const foreign = await getOutreach(req("GET", undefined, `http://x/api/outreach?campaign_id=${theirs.id}`));
    expect(foreign.status).toBe(404);
    expect(await body(foreign)).toEqual(await body(unknown));
    expect(audits("CROSS_ORG_ACCESS_DENIED")).toHaveLength(1);
    expect(audits("CROSS_ORG_ACCESS_DENIED")[0]).toMatchObject({ orgId: ORG, actor: REVIEWER, targetType: "campaign", targetId: theirs.id });
    expect((await getOutreach(req("GET", undefined, "http://x/api/outreach?campaign_id=not-an-id"))).status).toBe(400);
    expect((await getOutreach(req("GET", undefined, `http://x/api/outreach?campaign_id=${mine.id}`))).status).toBe(200);
  });

  it("if the campaigns cannot be read, the Outreach list and the company page still answer and leave `campaign` out; Mark as sent fails instead of guessing", async () => {
    const c = await newCampaign();
    const m = await sentIn(c.id);
    const [fresh] = await companies(1);
    const draft = seedDraft(fresh, "EXPORTED");
    await added(c.id, [fresh]);
    const unreadable = vi.spyOn(store, "getCampaigns").mockRejectedValue(new Error("the table is not there yet"));
    const list = await getOutreach(req("GET", undefined, "http://x/api/outreach"));
    expect(list.status).toBe(200);
    const item = OutreachList.parse(await list.json()).items.find((i) => i.id === m.msg.id)!;
    expect(item.campaign).toBeUndefined();
    expect(JSON.parse(JSON.stringify(item))).not.toHaveProperty("campaign");
    const page = await getCompanyOutreach(req("GET"), idp(m.companyId));
    expect(page.status).toBe(200);
    expect(CompanyOutreach.parse(await page.json()).messages).toHaveLength(1);
    unreadable.mockRestore();
    vi.spyOn(store, "getActiveCampaignIds").mockRejectedValue(new Error("the table is not there yet"));
    const res = await sent(draft.id);
    expect(res.status).toBe(500);
    expect(store.outreachMessages.find((x) => x.company_id === fresh)).toBeUndefined(); // nothing was saved without its campaign
  });
});

// =====================================================================================================================
describe("C15-S01 (API side): another organization's ids are 404, audited, and nothing changes", () => {
  it("reading, renaming, adding to and removing from another organization's campaign is 404 with CROSS_ORG_ACCESS_DENIED in the caller's organization; the campaign does not change", async () => {
    const mine = await newCampaign("Mine");
    const [a] = await companies(1);
    await added(mine.id, [a]);
    store.audits.length = 0;
    as(ADMIN_B);
    const [own] = await companies(1, { org: ORG_B });
    const results = [
      await getCampaignDetail(req("GET"), idp(mine.id)),
      await patch(mine.id, { name: "Hijacked", status: "ARCHIVED" }),
      await add(mine.id, [own]),
      await remove(mine.id, a),
      await remove(mine.id, own),
    ];
    for (const res of results) {
      expect(res.status).toBe(404);
      expect((await body(res)).error?.code).toBe("NOT_FOUND");
    }
    const cross = audits("CROSS_ORG_ACCESS_DENIED");
    expect(cross.map((x) => [x.targetType, x.targetId])).toEqual([["campaign", mine.id], ["campaign", mine.id], ["campaign", mine.id], ["campaign", mine.id], ["campaign", mine.id]]);
    for (const x of cross) expect(x).toMatchObject({ orgId: ORG_B, actor: ADMIN_B });
    expect(store.campaigns.find((c) => c.id === mine.id)).toMatchObject({ name: "Mine", status: "ACTIVE" });
    expect(memberRows(mine.id)).toHaveLength(1);
    expect(memberRows(mine.id)[0]).toMatchObject({ company_id: a, active: true, removed_at: null });
    for (const a2 of ["CAMPAIGN_UPDATED", "CAMPAIGN_COMPANY_ADDED", "CAMPAIGN_COMPANY_REMOVED"]) expect(audits(a2)).toHaveLength(0);
  });

  it("the other organization's list shows none of these campaigns and counts none; its detail of an unknown id is 404 and not audited", async () => {
    await newCampaign();
    as(ADMIN_B);
    const l = await campaigns("all");
    expect(l.campaigns).toEqual([]);
    expect(l.counts).toEqual({ active: 0, archived: 0 });
    for (const id of [UNKNOWN_ID, "not-an-id", "../../etc"]) {
      expect((await getCampaignDetail(req("GET"), idp(id))).status, id).toBe(404);
      expect((await patch(id, { name: "x" })).status, id).toBe(404);
      expect((await add(id, [UNKNOWN_ID])).status, id).toBe(404);
    }
    expect(audits("CROSS_ORG_ACCESS_DENIED")).toHaveLength(0);
  });

  it("a 404 never says which organization owns the id (the same answer for another organization's campaign and for a missing one)", async () => {
    const mine = await newCampaign();
    as(ADMIN_B);
    expect(await body(await getCampaignDetail(req("GET"), idp(mine.id)))).toEqual(await body(await getCampaignDetail(req("GET"), idp(UNKNOWN_ID))));
    expect(await body(await patch(mine.id, { name: "x" }))).toEqual(await body(await patch(UNKNOWN_ID, { name: "x" })));
  });

  it("the organization, the creator and the adder are never taken from the request: a body or a path that names them is refused or ignored", async () => {
    const c = await newCampaign();
    expect((await create({ name: "x", channel: "email", org_id: ORG_B })).status).toBe(400);
    expect((await postCompanies(req("POST", { company_ids: [UNKNOWN_ID], org_id: ORG_B, added_by: ADMIN }), idp(c.id))).status).toBe(400);
    expect(store.campaigns.every((x) => x.org_id === ORG)).toBe(true);
  });

  it("the same name and the same company in two organizations are separate: one organization's campaign never holds another organization's company", async () => {
    const mine = await newCampaign("Shared name");
    as(ADMIN_B);
    const theirs = await newCampaign("Shared name");
    const [own] = await companies(1, { org: ORG_B });
    expect(await added(theirs.id, [own])).toMatchObject({ added: 1 });
    expect(store.campaignCompanies.every((m) => store.campaigns.find((c) => c.id === m.campaign_id)?.org_id === m.org_id)).toBe(true);
    as(REVIEWER);
    expect((await detail(mine.id)).companies).toEqual([]);
  });
});

// =====================================================================================================================
describe("the store half keeps the rules of the guard", () => {
  it("a new member only joins an ACTIVE campaign; a removal from an archived campaign and a second active membership are refused", async () => {
    const c = await newCampaign("Rules");
    const [a, b] = await companies(2);
    await added(c.id, [a]);
    await patch(c.id, { status: "ARCHIVED" });
    expect(await store.addCampaignCompanies(ORG, c.id, [b], REVIEWER)).toEqual({ ok: false, reason: "archived" });
    expect(await store.removeCampaignCompany(ORG, c.id, a, REVIEWER, NOW)).toBe("archived");
    const live = await newCampaign("Live");
    await added(live.id, [a]);
    const other = await newCampaign("Other live");
    expect(await store.addCampaignCompanies(ORG, other.id, [a], REVIEWER)).toEqual({ ok: true, added: [], already: [], elsewhere: [a] });
    expect(await store.addCampaignCompanies(ORG, live.id, [a], REVIEWER)).toEqual({ ok: true, added: [], already: [a], elsewhere: [] });
    expect(await store.getActiveCampaignIds(ORG, [a, b])).toEqual(new Map([[a, live.id]]));
  });

  it("every read is limited to the organization it is asked for", async () => {
    const c = await newCampaign();
    const [a] = await companies(1);
    await added(c.id, [a]);
    expect(await store.getCampaign(ORG_B, c.id)).toBeNull();
    expect(await store.getCampaigns(ORG_B, [c.id])).toEqual([]);
    expect(await store.listCampaigns(ORG_B, "all", 10)).toEqual([]);
    expect(await store.listCampaignMembers(ORG_B, [c.id])).toEqual([]);
    expect(await store.getCampaignMemberIds(ORG_B, c.id, [a])).toEqual(new Set());
    expect(await store.getActiveCampaignIds(ORG_B, [a])).toEqual(new Map());
    expect(await store.getCampaignCompanyInfos(ORG_B, [a])).toEqual([]);
    expect(await store.updateCampaign(ORG_B, c.id, { name: "x" })).toEqual({ ok: false, reason: "changed" });
    expect(await store.removeCampaignCompany(ORG_B, c.id, a, ADMIN_B, NOW)).toBe("not_member");
  });
});

// =====================================================================================================================
describe("nothing is sent, and no name is logged or audited", () => {
  it("a whole life of a campaign writes audit rows with ids, counts and what changed only: no campaign name, no company name", async () => {
    const c = await newCampaign(CAMPAIGN_NAME, "linkedin");
    const [a, b] = await companies(2);
    await added(c.id, [a, b]);
    await patch(c.id, { name: "Renamed Zebra", channel: "both" });
    await remove(c.id, b);
    const m = await sentIn(c.id);
    await outcome(m.msg.id, "REPLIED");
    await patch(c.id, { status: "ARCHIVED" });
    await campaigns("all");
    await detail(c.id);
    const text = JSON.stringify(store.audits);
    for (const secret of [CAMPAIGN_NAME, "Renamed Zebra", COMPANY_NAME, "Zebra", "Zorblax"]) expect(text, secret).not.toContain(secret);
    expect(JSON.stringify(logged)).not.toMatch(/Zebra|Zorblax|Leeds|clinic/);
    const kinds = new Set(store.audits.map((x) => x.action));
    for (const k of ["CAMPAIGN_CREATED", "CAMPAIGN_UPDATED", "CAMPAIGN_COMPANY_ADDED", "CAMPAIGN_COMPANY_REMOVED"]) expect(kinds.has(k), k).toBe(true);
  });

  it("every answer, an error included, says no-store", async () => {
    const c = await newCampaign();
    const [a] = await companies(1);
    const responses = [
      await getCampaignList(req("GET")),
      await getCampaignDetail(req("GET"), idp(c.id)),
      await getCampaignDetail(req("GET"), idp(UNKNOWN_ID)),
      await postCompanies(req("POST", { company_ids: [a] }), idp(c.id)),
      await patch(c.id, { name: "Renamed" }),
      await remove(c.id, a),
      await remove(c.id, a),
      await create({ name: "x" }),
    ];
    for (const res of responses) expect(res.headers.get("Cache-Control")).toBe("no-store");
  });
});
