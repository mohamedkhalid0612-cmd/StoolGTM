/**
 * The campaign client against the practice-mode server (lib/ui/mocks/campaigns.ts), which follows the contract rules exactly (lib/contracts/campaign.ts, decisions
 * in project-docs/cr015-kickoff.md): one active campaign per company, archiving is final and frees the companies, a name is unique ignoring case, Reviewer and
 * Admin write, everyone reads, and adding companies never starts research or writes a message. Owner: WS-FE.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { setupServer } from "msw/node";
import {
  CAMPAIGN_ADD_MAX,
  CAMPAIGN_ARCHIVED_CHANNEL_MESSAGE,
  CAMPAIGN_ARCHIVED_MESSAGE,
  CAMPAIGN_ARCHIVED_REMOVE_MESSAGE,
  CAMPAIGN_NAME_TAKEN_MESSAGE,
  CAMPAIGN_NOT_A_MEMBER_MESSAGE,
  CampaignAddResult,
  CampaignDetail,
  CampaignList,
  CampaignView,
} from "@/lib/contracts/campaign";
import { OutreachList } from "@/lib/contracts/outreach";
import type { Role } from "@/lib/contracts/status";
import { ApiClientError, setApiBaseUrl } from "./api";
import { campaignApi } from "./api-campaign";
import { outreachApi } from "./api-cr015";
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

const SPRING = "00000000-0000-4000-a000-000000000001";
const COLD = "00000000-0000-4000-a000-000000000002";
const AUTUMN = "00000000-0000-4000-a000-000000000003";
const UNKNOWN = "00000000-0000-4000-a000-0000000000ff";

const company = (part: string) => {
  const c = db.companies.find((x) => x.domain.includes(part));
  if (!c) throw new Error(`no sample company for ${part}`);
  return c;
};
const idOf = (part: string) => company(part).id;
const nameOf = (id: string) => db.companies.find((c) => c.id === id)?.name;
const draftOf = (part: string) => {
  const d = db.drafts.find((x) => x.company_id === idOf(part));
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

describe("the sample set (?mock-seed=outreach)", () => {
  it("has two active campaigns and one archived, newest first, with the whole organization's counts", async () => {
    const list = CampaignList.parse(await campaignApi.list("active"));
    expect(list.campaigns.map((c) => c.name)).toEqual(["Cold storage outreach", "Spring logistics push"]);
    expect(list.counts).toEqual({ active: 2, archived: 1 });
    expect(list.can_create).toBe(true);
    const archived = await campaignApi.list("archived");
    expect(archived.campaigns.map((c) => c.name)).toEqual(["Autumn pilot"]);
    expect(archived.counts).toEqual({ active: 2, archived: 1 });
    const all = await campaignApi.list("all");
    expect(all.campaigns.map((c) => c.name)).toEqual(["Cold storage outreach", "Spring logistics push", "Autumn pilot"]);
  });

  it("is the same when the seed runs twice (React strict mode runs the mock setup twice in development)", async () => {
    seedOutreach(db);
    expect((await campaignApi.list("all")).campaigns).toHaveLength(3);
    expect((await campaignApi.get(SPRING)).companies).toHaveLength(7);
    expect(db.companies.filter((c) => c.domain.includes("kestrel"))).toHaveLength(1);
  });

  it("defaults to the active campaigns", async () => {
    expect((await campaignApi.list()).campaigns.map((c) => c.status)).toEqual(["ACTIVE", "ACTIVE"]);
  });

  it("spreads the companies over the funnel stages, counted from the business rows", async () => {
    const spring = (await campaignApi.get(SPRING)).campaign;
    expect(spring.funnel).toEqual({ companies: 7, researched: 7, draft_ready: 7, approved: 6, sent: 4, replied: 2, meetings: 1, follow_ups_due: 1 });
    const cold = (await campaignApi.get(COLD)).campaign;
    expect(cold.funnel).toMatchObject({ companies: 3, sent: 2, replied: 0, meetings: 0 });
    const autumn = (await campaignApi.get(AUTUMN)).campaign;
    expect(autumn).toMatchObject({ status: "ARCHIVED", channel: "linkedin", can_manage: false });
    expect(autumn.archived_at).not.toBeNull();
    expect(autumn.funnel).toMatchObject({ companies: 3, sent: 1 });
  });

  it("answers every call in the contract's shape", async () => {
    CampaignDetail.parse(await campaignApi.get(SPRING));
    CampaignView.parse(await campaignApi.update(SPRING, { name: "Spring logistics push" }));
    CampaignAddResult.parse(await campaignApi.addCompanies(SPRING, [idOf("falke")]));
  });

  it("lists the member companies newest added first with where each stands", async () => {
    const detail = await campaignApi.get(SPRING);
    expect(detail.truncated).toBe(false);
    expect(detail.companies).toHaveLength(7);
    const added = detail.companies.map((c) => c.added_at);
    expect([...added].sort().reverse()).toEqual(added);
    const by = Object.fromEntries(detail.companies.map((c) => [c.name, c]));
    expect(by["Riverside Couriers"]).toMatchObject({ sent: true, outcome: "MEETING", draft_state: "EXPORTED" });
    expect(by["Atlas Distribution"]).toMatchObject({ sent: true, outcome: "REPLIED" });
    expect(by["Kestrel Freight"]).toMatchObject({ sent: false, outcome: null, draft_state: "EXPORTED" });
    expect(by["Northwind Logistics"]).toMatchObject({ sent: false, outcome: null, draft_state: "DRAFT_READY" });
  });
});

describe("who may do what", () => {
  it("lets a Reviewer create and manage, and a Researcher only read", async () => {
    asReviewer();
    expect((await campaignApi.list()).can_create).toBe(true);
    expect((await campaignApi.get(SPRING)).campaign.can_manage).toBe(true);
    asResearcher();
    const list = await campaignApi.list();
    expect(list.can_create).toBe(false);
    expect(list.campaigns).toHaveLength(2);
    const detail = await campaignApi.get(SPRING);
    expect(detail.campaign.can_manage).toBe(false);
    expect(detail.companies).toHaveLength(7);
  });

  it("refuses every write from a Researcher with 403 and changes nothing", async () => {
    asResearcher();
    expect((await failure(campaignApi.create({ name: "New one", channel: "email" }))).status).toBe(403);
    expect((await failure(campaignApi.update(SPRING, { name: "Renamed" }))).status).toBe(403);
    expect((await failure(campaignApi.update(SPRING, { status: "ARCHIVED" }))).status).toBe(403);
    expect((await failure(campaignApi.addCompanies(SPRING, [idOf("falke")]))).status).toBe(403);
    expect((await failure(campaignApi.removeCompany(SPRING, idOf("kestrel")))).status).toBe(403);
    asReviewer();
    const spring = (await campaignApi.get(SPRING)).campaign;
    expect(spring.name).toBe("Spring logistics push");
    expect(spring.status).toBe("ACTIVE");
    expect(spring.funnel.companies).toBe(7);
    expect((await campaignApi.list("all")).campaigns).toHaveLength(3);
  });

  it("answers 401 when the session has ended", async () => {
    db.signedIn = false;
    expect((await failure(campaignApi.list())).status).toBe(401);
  });
});

describe("creating a campaign", () => {
  it("makes an ACTIVE campaign with an empty funnel that shows first in the list", async () => {
    const made = await campaignApi.create({ name: "  Summer LinkedIn test  ", channel: "linkedin" });
    expect(made).toMatchObject({ name: "Summer LinkedIn test", channel: "linkedin", status: "ACTIVE", archived_at: null, can_manage: true });
    expect(made.funnel).toEqual({ companies: 0, researched: 0, draft_ready: 0, approved: 0, sent: 0, replied: 0, meetings: 0, follow_ups_due: 0 });
    const list = await campaignApi.list();
    expect(list.campaigns[0].id).toBe(made.id);
    expect(list.counts.active).toBe(3);
  });

  it("refuses a name that is already used, whatever its case, with the contract's sentence under the name", async () => {
    const same = await failure(campaignApi.create({ name: "spring LOGISTICS push", channel: "email" }));
    expect(same.status).toBe(409);
    expect(same.message).toBe(CAMPAIGN_NAME_TAKEN_MESSAGE);
    expect(same.fields.name).toBe(CAMPAIGN_NAME_TAKEN_MESSAGE);
    expect((await campaignApi.list("all")).campaigns).toHaveLength(3);
  });

  it("counts an archived campaign's name as used", async () => {
    expect((await failure(campaignApi.create({ name: "autumn pilot", channel: "email" }))).status).toBe(409);
  });

  it("refuses a blank name and an over-long one with 400", async () => {
    expect((await failure(campaignApi.create({ name: "   ", channel: "email" }))).status).toBe(400);
    expect((await failure(campaignApi.create({ name: "x".repeat(81), channel: "email" }))).status).toBe(400);
  });
});

describe("renaming and the channel", () => {
  it("renames a campaign, ignoring its own name's case", async () => {
    expect((await campaignApi.update(SPRING, { name: "SPRING logistics push" })).name).toBe("SPRING logistics push");
    expect((await campaignApi.update(SPRING, { name: "Spring push" })).name).toBe("Spring push");
  });

  it("refuses a rename to another campaign's name", async () => {
    const e = await failure(campaignApi.update(SPRING, { name: "cold storage OUTREACH" }));
    expect(e.status).toBe(409);
    expect(e.message).toBe(CAMPAIGN_NAME_TAKEN_MESSAGE);
  });

  it("changes the channel of an active campaign and keeps the channel of an archived one", async () => {
    expect((await campaignApi.update(COLD, { channel: "both" })).channel).toBe("both");
    const e = await failure(campaignApi.update(AUTUMN, { channel: "email" }));
    expect(e.status).toBe(409);
    expect(e.message).toBe(CAMPAIGN_ARCHIVED_CHANNEL_MESSAGE);
    expect((await campaignApi.get(AUTUMN)).campaign.channel).toBe("linkedin");
  });

  it("still lets an archived campaign be renamed", async () => {
    const renamed = await campaignApi.update(AUTUMN, { name: "Autumn pilot (closed)" });
    expect(renamed).toMatchObject({ name: "Autumn pilot (closed)", status: "ARCHIVED" });
  });

  it("answers 404 for a campaign that does not exist", async () => {
    expect((await failure(campaignApi.get(UNKNOWN))).status).toBe(404);
    expect((await failure(campaignApi.update(UNKNOWN, { name: "x" }))).status).toBe(404);
  });
});

describe("adding companies", () => {
  it("adds free companies and starts nothing: no research, no draft, no message", async () => {
    const before = { drafts: db.drafts.length, outreach: db.outreach?.length, statuses: db.companies.map((c) => c.status) };
    const result = await campaignApi.addCompanies(COLD, [idOf("falke"), idOf("oakmere")]);
    expect(result).toMatchObject({ added: 2, already_in_campaign: 0, skipped: [] });
    expect(result.campaign.funnel.companies).toBe(5);
    expect(db.drafts).toHaveLength(before.drafts);
    expect(db.outreach).toHaveLength(before.outreach ?? 0);
    expect(db.companies.map((c) => c.status)).toEqual(before.statuses);
  });

  it("reports a company that is already in this campaign and changes nothing for it", async () => {
    const result = await campaignApi.addCompanies(SPRING, [idOf("kestrel"), idOf("falke")]);
    expect(result).toMatchObject({ added: 1, already_in_campaign: 1, skipped: [] });
    expect(result.campaign.funnel.companies).toBe(8);
  });

  it("keeps one active campaign per company: a second one is reported with the other campaign's name", async () => {
    const result = await campaignApi.addCompanies(COLD, [idOf("northwind"), idOf("falke")]);
    expect(result.added).toBe(1);
    expect(result.skipped).toEqual([{ company_id: idOf("northwind"), reason: "in_other_campaign", campaign: { id: SPRING, name: "Spring logistics push", status: "ACTIVE" } }]);
    const spring = await campaignApi.get(SPRING);
    expect(spring.companies.some((c) => c.company_id === idOf("northwind"))).toBe(true);
    const cold = await campaignApi.get(COLD);
    expect(cold.companies.some((c) => c.company_id === idOf("northwind"))).toBe(false);
  });

  it("leaves out a suppressed company as not a lead", async () => {
    const result = await campaignApi.addCompanies(COLD, [idOf("redwood")]);
    expect(result).toMatchObject({ added: 0, already_in_campaign: 0 });
    expect(result.skipped).toEqual([{ company_id: idOf("redwood"), reason: "not_a_lead", campaign: null }]);
  });

  it("leaves out an existing client and a duplicate as not a lead, and lets a company on hold join", async () => {
    const client = company("falke");
    client.status = "BLOCKED_EXISTING_CLIENT";
    const dup = company("oakmere");
    dup.status = "DUPLICATE";
    const held = company("orchard-haulage");
    expect(held.status).toBe("ON_HOLD");
    const result = await campaignApi.addCompanies(COLD, [client.id, dup.id, held.id]);
    expect(result.added).toBe(1);
    expect(result.skipped.map((s) => [s.company_id, s.reason])).toEqual([
      [client.id, "not_a_lead"],
      [dup.id, "not_a_lead"],
    ]);
  });

  it("names each left-out company by the screen's own list, with the contract's sentences", async () => {
    const result = await campaignApi.addCompanies(COLD, [idOf("northwind"), idOf("redwood")]);
    const words = result.skipped.map((s) => nameOf(s.company_id));
    expect(words).toEqual(["Northwind Logistics", "Redwood Tools"]);
  });

  it("answers 404 and writes nothing when one id is not a company of the organization", async () => {
    const e = await failure(campaignApi.addCompanies(COLD, [idOf("falke"), "co_does_not_exist"]));
    expect(e.status).toBe(404);
    expect((await campaignApi.get(COLD)).campaign.funnel.companies).toBe(3);
  });

  it("refuses an empty call, a repeated id and more than the limit with 400", async () => {
    expect((await failure(campaignApi.addCompanies(COLD, []))).status).toBe(400);
    expect((await failure(campaignApi.addCompanies(COLD, [idOf("falke"), idOf("falke")]))).status).toBe(400);
    const tooMany = Array.from({ length: CAMPAIGN_ADD_MAX + 1 }, (_, i) => `co_${i}`);
    expect((await failure(campaignApi.addCompanies(COLD, tooMany))).status).toBe(400);
  });

  it("refuses to add to an archived campaign with the archived sentence", async () => {
    const e = await failure(campaignApi.addCompanies(AUTUMN, [idOf("falke")]));
    expect(e.status).toBe(409);
    expect(e.message).toBe(CAMPAIGN_ARCHIVED_MESSAGE);
  });
});

describe("removing a company", () => {
  it("takes a company out, updates the numbers and frees it for another campaign", async () => {
    const view = await campaignApi.removeCompany(SPRING, idOf("northwind"));
    expect(view.funnel.companies).toBe(6);
    expect((await campaignApi.get(SPRING)).companies.some((c) => c.company_id === idOf("northwind"))).toBe(false);
    const result = await campaignApi.addCompanies(COLD, [idOf("northwind")]);
    expect(result).toMatchObject({ added: 1, skipped: [] });
  });

  it("refuses a company that is not in the campaign with the contract's sentence", async () => {
    const e = await failure(campaignApi.removeCompany(SPRING, idOf("falke")));
    expect(e.status).toBe(409);
    expect(e.message).toBe(CAMPAIGN_NOT_A_MEMBER_MESSAGE);
  });

  it("answers 404 for a company or a campaign that does not exist", async () => {
    expect((await failure(campaignApi.removeCompany(SPRING, "co_does_not_exist"))).status).toBe(404);
    expect((await failure(campaignApi.removeCompany(UNKNOWN, idOf("kestrel")))).status).toBe(404);
  });

  it("refuses to remove from an archived campaign with the archived-remove sentence", async () => {
    const e = await failure(campaignApi.removeCompany(AUTUMN, idOf("fenland")));
    expect(e.status).toBe(409);
    expect(e.message).toBe(CAMPAIGN_ARCHIVED_REMOVE_MESSAGE);
    expect((await campaignApi.get(AUTUMN)).campaign.funnel.companies).toBe(3);
  });
});

describe("archiving is final", () => {
  it("keeps the name, the companies and the numbers, and takes no new company", async () => {
    const before = (await campaignApi.get(COLD)).campaign.funnel;
    const archived = await campaignApi.update(COLD, { status: "ARCHIVED" });
    expect(archived).toMatchObject({ status: "ARCHIVED", name: "Cold storage outreach", can_manage: false });
    expect(archived.archived_at).not.toBeNull();
    expect(archived.funnel).toEqual(before);
    const detail = await campaignApi.get(COLD);
    expect(detail.companies).toHaveLength(3);
    expect((await failure(campaignApi.addCompanies(COLD, [idOf("falke")]))).message).toBe(CAMPAIGN_ARCHIVED_MESSAGE);
    expect((await campaignApi.list()).counts).toEqual({ active: 1, archived: 2 });
  });

  it("frees its companies for another campaign at once", async () => {
    const before = await campaignApi.addCompanies(COLD, [idOf("atlas")]);
    expect(before.skipped[0]).toMatchObject({ reason: "in_other_campaign", campaign: { name: "Spring logistics push" } });
    await campaignApi.update(SPRING, { status: "ARCHIVED" });
    const after = await campaignApi.addCompanies(COLD, [idOf("atlas")]);
    expect(after).toMatchObject({ added: 1, skipped: [] });
  });

  it("frees the companies of a campaign that was already archived in the sample set", async () => {
    const made = await campaignApi.create({ name: "Second pilot", channel: "email" });
    const result = await campaignApi.addCompanies(made.id, [idOf("fenland"), idOf("lumen")]);
    expect(result).toMatchObject({ added: 2, skipped: [] });
    expect((await campaignApi.get(AUTUMN)).companies).toHaveLength(3);
  });

  it("does not reopen: a second archive changes nothing and the status never goes back", async () => {
    await campaignApi.update(COLD, { status: "ARCHIVED" });
    const again = await campaignApi.update(COLD, { status: "ARCHIVED" });
    expect(again.status).toBe("ARCHIVED");
    expect(CampaignView.safeParse(again).success).toBe(true);
    // The contract has no way to reopen: the update input only accepts ARCHIVED.
    expect((await failure(campaignApi.update(COLD, { status: "ACTIVE" } as never))).status).toBe(400);
  });
});

describe("Mark as sent copies the campaign into the message", () => {
  it("names the campaign the company is in on the new message and on the company's Outreach", async () => {
    const message = await outreachApi.markSent(draftOf("kestrel").id, { channel: "email", sent_on: mockToday() });
    expect(message.campaign).toEqual({ id: SPRING, name: "Spring logistics push", status: "ACTIVE" });
    const funnel = (await campaignApi.get(SPRING)).campaign.funnel;
    expect(funnel.sent).toBe(5);
    const own = await outreachApi.companyOutreach(idOf("kestrel"));
    expect(own.campaign).toEqual({ id: SPRING, name: "Spring logistics push", status: "ACTIVE" });
    expect(own.messages[0].campaign?.name).toBe("Spring logistics push");
  });

  it("leaves the campaign off a message marked while the company is in none, and a later campaign does not rewrite it", async () => {
    await campaignApi.removeCompany(SPRING, idOf("kestrel"));
    const message = await outreachApi.markSent(draftOf("kestrel").id, { channel: "email", sent_on: mockToday() });
    expect(message.campaign ?? null).toBeNull();
    await campaignApi.addCompanies(COLD, [idOf("kestrel")]);
    const own = await outreachApi.companyOutreach(idOf("kestrel"));
    expect(own.campaign?.name).toBe("Cold storage outreach");
    expect(own.messages[0].campaign ?? null).toBeNull();
  });

  it("keeps naming the campaign after the company was removed from it, and the company's own line goes quiet", async () => {
    await outreachApi.markSent(draftOf("kestrel").id, { channel: "email", sent_on: mockToday() });
    await campaignApi.removeCompany(SPRING, idOf("kestrel"));
    const own = await outreachApi.companyOutreach(idOf("kestrel"));
    expect(own.campaign ?? null).toBeNull();
    expect(own.messages[0].campaign?.name).toBe("Spring logistics push");
  });

  it("keeps the name of an archived campaign on its old messages, with the archived status", async () => {
    const own = await outreachApi.companyOutreach(idOf("fenland"));
    expect(own.campaign ?? null).toBeNull();
    expect(own.messages[0].campaign).toEqual({ id: AUTUMN, name: "Autumn pilot", status: "ARCHIVED" });
  });
});

describe("the Outreach list limited to one campaign", () => {
  it("lists only the messages marked as sent in that campaign, each naming it", async () => {
    const list = OutreachList.parse(await outreachApi.listOutreach("all", SPRING));
    // Pennine Haulage has two messages here: the first message and the follow-up that was sent later (phase D).
    expect(list.items.map((m) => m.company_name).sort()).toEqual(["Atlas Distribution", "Harbour Cold Chain", "Pennine Haulage", "Pennine Haulage", "Riverside Couriers"]);
    expect(list.items.every((m) => m.campaign?.id === SPRING)).toBe(true);
  });

  it("keeps the counts on the filters for the whole organization", async () => {
    const whole = await outreachApi.listOutreach("all");
    const inCampaign = await outreachApi.listOutreach("all", COLD);
    expect(inCampaign.items).toHaveLength(2);
    expect(inCampaign.counts).toEqual(whole.counts);
  });

  it("combines with the filter: only the waiting or due messages of that campaign", async () => {
    const waiting = await outreachApi.listOutreach("no_outcome", SPRING);
    expect(waiting.items.map((m) => m.company_name).sort()).toEqual(["Harbour Cold Chain", "Pennine Haulage"]);
    const due = await outreachApi.listOutreach("due", SPRING);
    expect(due.items.map((m) => m.company_name)).toEqual(["Harbour Cold Chain"]);
  });

  it("also lists the messages of an archived campaign", async () => {
    const list = await outreachApi.listOutreach("all", AUTUMN);
    expect(list.items.map((m) => m.company_name)).toEqual(["Fenland Freight"]);
    expect(list.items[0].campaign?.status).toBe("ARCHIVED");
  });

  it("answers 404 for a campaign that does not exist and 400 for a value that is not an id", async () => {
    expect((await failure(outreachApi.listOutreach("all", UNKNOWN))).status).toBe(404);
    expect((await failure(outreachApi.listOutreach("all", "not-an-id"))).status).toBe(400);
  });
});
