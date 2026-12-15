/**
 * CR015-C01: campaigns, the lifecycle and the rules (CR-015 phase C; kickoff decisions 8, 9 and "Phase C design"; lib/contracts/campaign.ts; FR-CMP-1, FR-CMP-2 for the list and detail;
 * milestone-05b-outreach). WS-QA.
 *
 * Live, route level, against the development database and the phase C build (migrations 20261215070000 and 20261215090000 applied). Everything a person can do is done ONLY through the
 * real routes (GET/POST /api/campaigns, GET/PATCH /api/campaigns/[id], POST /api/campaigns/[id]/companies, DELETE /api/campaigns/[id]/companies/[companyId]); plain companies, and the
 * few drafts the cases need, are seeded through the guarded harness. What the database holds is read back with the secret key (tests/support/cr015.ts: `dbCampaigns`, `dbMembers`,
 * `campaignAuditRows`) and the funnel the list shows is compared with an INDEPENDENT count from the tables (`expectedFunnel`; the funnel with sent messages is CR015-C02's).
 *
 * What is proved:
 *  (create)   a Reviewer or Admin creates a campaign: 201, trimmed name, all three channels, an 80 character name, ACTIVE, empty funnel, one CAMPAIGN_CREATED row with the channel only;
 *             an empty, blank, 81 character or multi-line name, a wrong or missing channel and a body with a field the person does not control are plain 400s and store nothing;
 *             a name that exists in the organization (any case, padded) is 409 with the fixed sentence and the field `name`; another organization may use it; two creations with the
 *             same name at the same moment give one 201, one 409, one row;
 *  (add)      adding companies: the counts, one row each, one audit row with the count and the ids; adding again is idempotent and audits nothing; a company in another ACTIVE
 *             campaign is `skipped` (`in_other_campaign`, naming it) and never moved; SUPPRESSED, BLOCKED_EXISTING_CLIENT and DUPLICATE are `skipped` (`not_a_lead`), ON_HOLD joins;
 *             a member that is suppressed later stays a member; 0, 201, duplicate and malformed ids and extra fields are 400; an unknown company id is 404 and writes nothing;
 *  (remove)   a removal keeps the row as history (removed, no longer active) and takes the company out of the detail and the funnel; a company that is not a member is 409; re-adding makes a
 *             NEW row; moving a company is remove then add;
 *  (patch)    rename (a change of case is a change), channel change, both; a change that changes nothing writes and audits nothing; a taken name is 409; the 400 cases; renames racing for a name;
 *  (archive)  archiving is final: keeps name, channel, members and numbers, sets the time, frees the companies in the database in the same step; an archived campaign accepts no company
 *             (409), no removal (409), keeps its channel (409), can be renamed, never reopens (400), still holds its name; archiving twice (also at the same moment) audits once;
 *  (list)     active by default, `archived` and `all`, newest first, the counts are for the whole organization, `can_create` and `can_manage` per role, a wrong filter is 400;
 *  (detail)   the member rows (newest added first), the newest draft state, every role reads, unknown and malformed ids are 404;
 *  (roles)    a Researcher is 403 on every write with exactly one ROLE_DENIED row each and nothing changed (the role is checked before the body); no session is 401; every role reads;
 *  (audit)    only ids, counts and what changed: no campaign name, no company name and no domain in any audit row of the organization;
 *  (answers)  every answer, an error included, says no-store; no answer carries a user id, `created_by`, `added_by`, `removed_by` or `org_id`;
 *  (large)    501 members: three adds of 200, 200 and 101; the detail gives the 500 newest and `truncated: true`; the funnel counts all 501.
 *
 * Needs the app as a MOCK-AI production build of the phase C code (AI_PROVIDER=mock STOOL_ALLOW_DEV_PROVIDERS=1 RUN_DISPATCHER=inprocess). Skipped (never passed) until the credentials,
 * APP_BASE_URL and M5_READY=1 are set. It is a WRITE-ONLY file at the time of writing: not run (the migrations are not applied and port 3057 has no campaign routes yet).
 *
 * Test name -> requirement / test ID
 *   "CR015-C01 (create) ... (large)"   C15-C01 / C15-C02 / C15-C03   FR-CMP-1, kickoff decision 8 (rules), decision 9 (numbers on the list), NFR-SEC-1 (audit without names)
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { CAMPAIGN_ADD_MAX, CAMPAIGN_ARCHIVED_CHANNEL_MESSAGE, CAMPAIGN_ARCHIVED_MESSAGE, CAMPAIGN_ARCHIVED_REMOVE_MESSAGE, CAMPAIGN_COMPANIES_MAX, CAMPAIGN_NAME_TAKEN_MESSAGE, CAMPAIGN_NOT_A_MEMBER_MESSAGE, CampaignAddResult, CampaignDetail, CampaignList, CampaignView, type CampaignChannel } from "../../lib/contracts/campaign";
import { ApiError } from "../../lib/contracts/org";
import { CAMPAIGN_NAME_MAX } from "../../lib/contracts/outreach";
import { expectApiError } from "../support/assertions";
import { announceSkip, appBase, live } from "../support/env";
import { createHarness, type Harness, type HttpResult, type TestClient } from "../support/supabase";
import { makeM5World, seedCompany, seedHold, type AuditRow, type M5World } from "../support/m5";
import {
  CAMPAIGN_AUDIT_KEYS, NO_SUCH_UUID, addToCampaign, addToCampaignRaw, allAuditRows, anonymous, campaignAuditRows, cr015SkipReason, createCampaign, createCampaignRaw, dbCampaignById, dbCampaigns,
  dbCurrentMembers, dbMembers, dbMembersOfCompany, expectNoStore, expectedFunnel, getCampaign, getCampaignRaw, inBatches, listCampaigns, listCampaignsRaw, patchCampaign, patchCampaignRaw,
  postCampaignCompaniesRaw, removeFromCampaign, removeFromCampaignRaw, seedCompaniesBulk, seedDraftOn, setCompanyStatus, uniqueName, type SeededCompany,
} from "../support/cr015";

const skip = cr015SkipReason(true);
announceSkip("CR015-C01", skip);

const T = 300_000;
const ZERO_FUNNEL = { companies: 0, researched: 0, draft_ready: 0, approved: 0, sent: 0, replied: 0, meetings: 0, follow_ups_due: 0 };
const sorted = (a: readonly string[]): string[] => [...a].sort();
const errorOf = (res: HttpResult): ApiError["error"] => ApiError.parse(res.json).error;

describe.skipIf(!!skip)("CR015-C01: campaigns, the lifecycle and the rules", () => {
  let h: Harness;
  let w: M5World;
  let other: M5World;
  /** every campaign name and every company name and domain made in this file: none of them may ever appear in an audit row */
  const campaignNames: string[] = [];
  const companyMarks: string[] = [];

  const roles = (): [string, TestClient][] => [["admin", w.admin], ["reviewer", w.reviewer], ["researcher", w.researcher], ["two-role", w.both]];
  const userIds = (): string[] => [w.admin, w.reviewer, w.researcher, w.both].map((c) => c.user.id);
  const named = (tag: string): string => {
    const n = uniqueName(`C01 ${tag}`);
    campaignNames.push(n);
    return n;
  };
  const makeCompanies = async (n: number, o: { status?: string; tag?: string } = {}): Promise<SeededCompany[]> => {
    const rows = await seedCompaniesBulk(w, n, { tag: "C01 Co", ...o });
    for (const r of rows) companyMarks.push(r.name, r.domain);
    return rows;
  };
  const oneCompany = async (tag: string, status?: string): Promise<SeededCompany> => {
    const c = await seedCompany(w, { name: uniqueName(`C01 ${tag}`), status });
    companyMarks.push(c.name, c.domain);
    return c;
  };
  const idsOf = (a: readonly SeededCompany[]): string[] => a.map((c) => c.id);
  const newCampaign = (tag: string, channel: CampaignChannel = "email", by: TestClient = w.reviewer) => createCampaign(by, named(tag), channel);
  const auditFor = async (campaignId: string, action: string): Promise<AuditRow[]> => (await campaignAuditRows(h, w.org.id)).filter((r) => r.target_id === campaignId && r.action === action);
  const memberIds = async (campaignId: string): Promise<string[]> => sorted((await dbCurrentMembers(h, w.org.id, campaignId)).map((m) => m.company_id));
  const campaignRowsNow = async (): Promise<string> => JSON.stringify([await dbCampaigns(h, w.org.id), await dbMembers(h, w.org.id)]);
  const deniedBy = async (c: TestClient): Promise<number> => (await h.auditEvents(w.org.id, "ROLE_DENIED")).filter((r) => r.actor === c.user.id).length;

  beforeAll(async () => {
    h = createHarness(live!, { appBase });
    w = await makeM5World(h, "c15c01", { offer: false });
    other = await makeM5World(h, "c15c01b", { offer: false });
  }, 600_000);
  afterAll(async () => { await h?.cleanup(); }, 300_000);

  it("CR015-C01 setup control: a new organization has no campaign (empty list for every role, can_create by role, nothing in the tables, no campaign audit row)", async () => {
    for (const [role, c] of roles()) {
      const l = await listCampaigns(c, "all");
      expect(l.campaigns, `${role}: no campaign yet`).toEqual([]);
      expect(l.counts, role).toEqual({ active: 0, archived: 0 });
      expect(l.can_create, `${role}: can_create`).toBe(role !== "researcher");
    }
    expect(await dbCampaigns(h, w.org.id)).toEqual([]);
    expect(await dbMembers(h, w.org.id)).toEqual([]);
    expect(await campaignAuditRows(h, w.org.id)).toEqual([]);
    expect((await listCampaigns(other.admin, "all")).campaigns).toEqual([]);
  }, T);

  // ---------------------------------------------------------------------------------------------------------------------
  it("CR015-C01 (create): a Reviewer creates a campaign: 201, trimmed name, ACTIVE, empty funnel, can_manage, stored with the creator, one CAMPAIGN_CREATED row with the channel only; an Admin and a two-role person can too; all three channels; an 80 character name", async () => {
    const name = named("Create");
    const res = await createCampaignRaw(w.reviewer, { name: `  ${name}  `, channel: "both" });
    expect(res.status, `create answers 201 (${res.text.slice(0, 300)})`).toBe(201);
    expectNoStore(res, "create");
    const v = CampaignView.parse(res.json);
    expect(v).toMatchObject({ name, channel: "both", status: "ACTIVE", archived_at: null, can_manage: true, funnel: ZERO_FUNNEL });
    expect(Math.abs(Date.parse(v.created_at) - Date.now()), "created_at is the server's clock").toBeLessThan(10 * 60_000);
    for (const id of userIds()) expect(res.text, "the answer never carries a user id").not.toContain(id);

    expect(await dbCampaignById(h, w.org.id, v.id)).toMatchObject({ org_id: w.org.id, name, channel: "both", status: "ACTIVE", created_by: w.reviewer.user.id, archived_at: null });
    const rows = await auditFor(v.id, "CAMPAIGN_CREATED");
    expect(rows, "one audit row for one creation").toHaveLength(1);
    expect(rows[0]).toMatchObject({ actor: w.reviewer.user.id, action: "CAMPAIGN_CREATED", target_type: "campaign", target_id: v.id, details: { channel: "both" } });
    expect(Object.keys(rows[0].details as object), "the channel and nothing else (never the name)").toEqual(["channel"]);

    const admin = await createCampaign(w.admin, named("Create admin"), "linkedin");
    expect(admin).toMatchObject({ channel: "linkedin", status: "ACTIVE", can_manage: true });
    expect((await dbCampaignById(h, w.org.id, admin.id)).created_by).toBe(w.admin.user.id);
    const both = await createCampaign(w.both, named("Create two-role"), "email");
    expect(both).toMatchObject({ channel: "email", can_manage: true });

    const edge = (uniqueName("C01E") + "-".repeat(CAMPAIGN_NAME_MAX)).slice(0, CAMPAIGN_NAME_MAX);
    campaignNames.push(edge);
    const eighty = await createCampaign(w.reviewer, edge, "email");
    expect(eighty.name, "80 characters is allowed").toHaveLength(CAMPAIGN_NAME_MAX);
    expect((await dbCampaignById(h, w.org.id, eighty.id)).name).toBe(edge);
  }, T);

  it("CR015-C01 (create, 400): an empty, blank, 81 character, multi-line, tab or control character name names the field `name`; a wrong or missing channel and a field the person does not control are plain 400s; nothing is stored", async () => {
    const before = await campaignRowsNow();
    const createdBefore = (await h.auditEvents(w.org.id, "CAMPAIGN_CREATED")).length;
    const badNames: [string, string][] = [["empty", ""], ["blank", "   "], ["81 characters", "x".repeat(CAMPAIGN_NAME_MAX + 1)], ["line break", "two\nlines"], ["tab", "tab\there"], ["bell character", "bell\u0007"]];
    for (const [label, name] of badNames) {
      const res = await createCampaignRaw(w.reviewer, { name, channel: "email" });
      expectApiError(res, 400, "VALIDATION_FAILED");
      expectNoStore(res, label);
      expect(Object.keys(errorOf(res).fields ?? {}), `${label}: the field is named`).toEqual(["name"]);
    }
    const badBodies: [string, unknown][] = [
      ["no channel", { name: named("x") }],
      ["wrong channel", { name: named("x"), channel: "sms" }],
      ["channel in capitals", { name: named("x"), channel: "EMAIL" }],
      ["no name", { channel: "email" }],
      ["organization named", { name: named("x"), channel: "email", org_id: other.org.id }],
      ["status named", { name: named("x"), channel: "email", status: "ARCHIVED" }],
      ["creator named", { name: named("x"), channel: "email", created_by: w.admin.user.id }],
      ["a name that is not text", { name: 7, channel: "email" }],
      ["an empty object", {}],
      ["an array", []],
      ["null", null],
      ["a string", "campaign"],
    ];
    for (const [label, body] of badBodies) {
      const res = await createCampaignRaw(w.reviewer, body);
      expectApiError(res, 400, "VALIDATION_FAILED");
      expectNoStore(res, label);
    }
    expect(await campaignRowsNow(), "nothing was stored").toBe(before);
    expect((await h.auditEvents(w.org.id, "CAMPAIGN_CREATED")).length, "nothing was audited").toBe(createdBefore);
  }, T);

  it("CR015-C01 (create, 409): a name that exists (any case, padded) is 409 with the fixed sentence and the field `name`, nothing stored; another organization may use the name", async () => {
    const base = named("Dup");
    const first = await createCampaign(w.reviewer, base, "email");
    const createdBefore = (await h.auditEvents(w.org.id, "CAMPAIGN_CREATED")).length;
    const rowsBefore = (await dbCampaigns(h, w.org.id)).length;
    for (const [label, name] of [["same", base], ["lower case", base.toLowerCase()], ["upper case", base.toUpperCase()], ["padded", `  ${base.toLowerCase()} `]] as [string, string][]) {
      const res = await createCampaignRaw(w.admin, { name, channel: "both" });
      expectApiError(res, 409, "CONFLICT");
      expectNoStore(res, label);
      expect(errorOf(res), label).toMatchObject({ message: CAMPAIGN_NAME_TAKEN_MESSAGE, fields: { name: CAMPAIGN_NAME_TAKEN_MESSAGE } });
    }
    expect((await dbCampaigns(h, w.org.id)).length, "no row was added").toBe(rowsBefore);
    expect((await h.auditEvents(w.org.id, "CAMPAIGN_CREATED")).length, "no creation was audited").toBe(createdBefore);
    expect((await dbCampaigns(h, w.org.id, `&name=ilike.${encodeURIComponent(base)}`)).map((r) => r.id)).toEqual([first.id]);
    const theirs = await createCampaign(other.reviewer, base, "email");
    expect(theirs.id).not.toBe(first.id);
    expect((await dbCampaignById(h, other.org.id, theirs.id)).org_id, "the other organization's own campaign").toBe(other.org.id);
  }, T);

  it("CR015-C01 (create, race): two creations with the same name at the same moment give one 201 and one plain 409, one row, one audit row", async () => {
    const name = named("Race");
    const [a, b] = await Promise.all([createCampaignRaw(w.reviewer, { name, channel: "email" }), createCampaignRaw(w.admin, { name: name.toUpperCase(), channel: "both" })]);
    expect([a.status, b.status].sort(), `one wins, one loses (${a.text.slice(0, 120)} / ${b.text.slice(0, 120)})`).toEqual([201, 409]);
    const loser = a.status === 409 ? a : b;
    expectApiError(loser, 409, "CONFLICT");
    expect(errorOf(loser).message).toBe(CAMPAIGN_NAME_TAKEN_MESSAGE);
    const winner = CampaignView.parse((a.status === 201 ? a : b).json);
    const rows = (await dbCampaigns(h, w.org.id)).filter((r) => r.name.toLowerCase() === name.toLowerCase());
    expect(rows.map((r) => r.id)).toEqual([winner.id]);
    expect(await auditFor(winner.id, "CAMPAIGN_CREATED")).toHaveLength(1);
  }, T);

  // ---------------------------------------------------------------------------------------------------------------------
  it("CR015-C01 (add): adding companies gives the counts, one active member row each (organization and adder set), the funnel, and ONE audit row with the count and the ids", async () => {
    const c = await newCampaign("Add");
    const cos = await makeCompanies(3);
    const r = await addToCampaign(w.reviewer, c.id, idsOf(cos));
    expect(r).toMatchObject({ added: 3, already_in_campaign: 0, skipped: [] });
    expect(r.campaign).toMatchObject({ id: c.id, name: c.name, status: "ACTIVE" });
    expect(r.campaign.funnel.companies).toBe(3);
    const rows = await dbCurrentMembers(h, w.org.id, c.id);
    expect(sorted(rows.map((m) => m.company_id))).toEqual(sorted(idsOf(cos)));
    for (const m of rows) {
      expect(m, "an active member").toMatchObject({ org_id: w.org.id, campaign_id: c.id, active: true, removed_at: null, removed_by: null, added_by: w.reviewer.user.id });
      expect(Number.isNaN(Date.parse(m.added_at)), "added_at is a time").toBe(false);
    }
    const ev = await auditFor(c.id, "CAMPAIGN_COMPANY_ADDED");
    expect(ev, "one audit row for one call").toHaveLength(1);
    expect(ev[0]).toMatchObject({ actor: w.reviewer.user.id, target_type: "campaign", target_id: c.id });
    const d = ev[0].details as { count: number; company_ids: string[] };
    expect(Object.keys(d).sort(), "the count and the ids, nothing else").toEqual(["company_ids", "count"]);
    expect(d.count).toBe(3);
    expect(sorted(d.company_ids)).toEqual(sorted(idsOf(cos)));
    expect(JSON.stringify(ev), "no company name, domain or campaign name").not.toMatch(new RegExp([c.name, ...cos.flatMap((x) => [x.name, x.domain])].map((s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")));
    expect((await expectedFunnel(h, w.org.id, c.id)).companies, "the oracle agrees").toBe(3);
  }, T);

  it("CR015-C01 (add): adding again is idempotent (nothing changes, nothing audited); a mixed call adds only the new ones", async () => {
    const c = await newCampaign("Idempotent");
    const cos = await makeCompanies(3);
    await addToCampaign(w.reviewer, c.id, idsOf(cos));
    const again = await addToCampaign(w.reviewer, c.id, idsOf(cos));
    expect(again).toMatchObject({ added: 0, already_in_campaign: 3, skipped: [] });
    expect(await dbMembers(h, w.org.id, `&campaign_id=eq.${c.id}`), "still three rows").toHaveLength(3);
    expect(await auditFor(c.id, "CAMPAIGN_COMPANY_ADDED"), "the second call audited nothing").toHaveLength(1);
    const [fresh] = await makeCompanies(1);
    const mixed = await addToCampaign(w.admin, c.id, [cos[0].id, fresh.id, cos[1].id]);
    expect(mixed).toMatchObject({ added: 1, already_in_campaign: 2, skipped: [] });
    expect(await memberIds(c.id)).toEqual(sorted([...idsOf(cos), fresh.id]));
    const ev = await auditFor(c.id, "CAMPAIGN_COMPANY_ADDED");
    expect(ev).toHaveLength(2);
    expect(ev[1].details).toEqual({ count: 1, company_ids: [fresh.id] });
    expect(ev[1].actor).toBe(w.admin.user.id);
  }, T);

  it("CR015-C01 (add): a company in another ACTIVE campaign is skipped (in_other_campaign, naming that campaign, in the order given), never moved; a call that adds nothing audits nothing", async () => {
    const first = await newCampaign("First");
    const second = await newCampaign("Second");
    const [a, b, c] = await makeCompanies(3);
    await addToCampaign(w.reviewer, first.id, [a.id, b.id]);
    const r = await addToCampaign(w.reviewer, second.id, [a.id, c.id, b.id]);
    expect(r.added).toBe(1);
    expect(r.already_in_campaign).toBe(0);
    expect(r.skipped).toEqual([
      { company_id: a.id, reason: "in_other_campaign", campaign: { id: first.id, name: first.name, status: "ACTIVE" } },
      { company_id: b.id, reason: "in_other_campaign", campaign: { id: first.id, name: first.name, status: "ACTIVE" } },
    ]);
    expect(await memberIds(second.id), "only the free company joined").toEqual([c.id]);
    expect(await memberIds(first.id), "the first campaign still holds both").toEqual(sorted([a.id, b.id]));
    for (const m of await dbCurrentMembers(h, w.org.id, first.id)) expect(m).toMatchObject({ active: true, removed_at: null });
    const nothing = await addToCampaign(w.reviewer, second.id, [a.id]);
    expect(nothing).toMatchObject({ added: 0, already_in_campaign: 0 });
    expect(nothing.skipped.map((s) => s.reason)).toEqual(["in_other_campaign"]);
    expect(await auditFor(second.id, "CAMPAIGN_COMPANY_ADDED"), "only the call that added one is audited").toHaveLength(1);
    expect((await auditFor(second.id, "CAMPAIGN_COMPANY_ADDED"))[0].details).toEqual({ count: 1, company_ids: [c.id] });
  }, T);

  it("CR015-C01 (add): SUPPRESSED, BLOCKED_EXISTING_CLIENT and DUPLICATE are skipped as not_a_lead (a result, never an error), ON_HOLD and IMPORTED join; a member suppressed later stays a member", async () => {
    const c = await newCampaign("Leads");
    const suppressed = await oneCompany("Suppressed", "SUPPRESSED");
    const client = await oneCompany("Client", "BLOCKED_EXISTING_CLIENT");
    const duplicate = await oneCompany("Duplicate", "DUPLICATE");
    const hold = await oneCompany("Hold");
    await seedHold(w, hold.id);
    const imported = await oneCompany("Imported", "IMPORTED");
    const r = await addToCampaign(w.reviewer, c.id, [suppressed.id, imported.id, client.id, hold.id, duplicate.id]);
    expect(r.added).toBe(2);
    expect(r.skipped).toEqual([
      { company_id: suppressed.id, reason: "not_a_lead", campaign: null },
      { company_id: client.id, reason: "not_a_lead", campaign: null },
      { company_id: duplicate.id, reason: "not_a_lead", campaign: null },
    ]);
    expect(await memberIds(c.id)).toEqual(sorted([imported.id, hold.id]));
    const [later] = await makeCompanies(1);
    await addToCampaign(w.reviewer, c.id, [later.id]);
    await setCompanyStatus(w, later.id, "SUPPRESSED");
    const again = await addToCampaign(w.reviewer, c.id, [later.id]);
    expect(again, "already a member: not skipped").toMatchObject({ added: 0, already_in_campaign: 1, skipped: [] });
    const row = (await getCampaign(w.reviewer, c.id)).companies.find((x) => x.company_id === later.id);
    expect(row, "still listed, with its status").toMatchObject({ status: "SUPPRESSED" });
    expect(await memberIds(c.id)).toContain(later.id);
  }, T);

  it("CR015-C01 (add, 400 and 404): 0, 201 and duplicate ids, a malformed id, a body that is not the contract and extra fields are 400; an unknown company id is 404 and writes nothing (the good ids are not added either, no audit row)", async () => {
    const c = await newCampaign("Add rules");
    const [good] = await makeCompanies(1);
    const before = await campaignRowsNow();
    const addedBefore = (await h.auditEvents(w.org.id, "CAMPAIGN_COMPANY_ADDED")).length;
    const tooMany = Array.from({ length: CAMPAIGN_ADD_MAX + 1 }, () => crypto.randomUUID());
    const bad: [string, unknown][] = [
      ["no ids", { company_ids: [] }],
      ["a malformed id", { company_ids: ["c_1"] }],
      ["the same id twice", { company_ids: [good.id, good.id] }],
      ["201 ids", { company_ids: tooMany }],
      ["ids not an array", { company_ids: good.id }],
      ["no body fields", {}],
      ["the organization named", { company_ids: [good.id], org_id: other.org.id }],
      ["the campaign named in the body", { company_ids: [good.id], campaign_id: c.id }],
      ["the adder named", { company_ids: [good.id], added_by: w.admin.user.id }],
      ["an array body", [good.id]],
    ];
    for (const [label, body] of bad) {
      const res = await postCampaignCompaniesRaw(w.reviewer, c.id, body);
      expectApiError(res, 400, "VALIDATION_FAILED");
      expectNoStore(res, label);
    }
    for (const ids of [[good.id, NO_SUCH_UUID], [NO_SUCH_UUID, good.id]]) {
      const res = await addToCampaignRaw(w.reviewer, c.id, ids);
      expectApiError(res, 404, "NOT_FOUND");
      expectNoStore(res, "unknown company");
    }
    expect(await campaignRowsNow(), "nothing was written").toBe(before);
    expect((await h.auditEvents(w.org.id, "CAMPAIGN_COMPANY_ADDED")).length).toBe(addedBefore);
    expect((await h.auditEvents(w.org.id, "CROSS_ORG_ACCESS_DENIED")).length, "an unknown id is not a cross-organization attempt").toBe(0);
    for (const id of [NO_SUCH_UUID, "not-an-id"]) expectApiError(await addToCampaignRaw(w.reviewer, id, [good.id]), 404, "NOT_FOUND");
    expect(await memberIds(c.id)).toEqual([]);
  }, T);

  // ---------------------------------------------------------------------------------------------------------------------
  it("CR015-C01 (remove): the company leaves; the row stays as history (removed, no longer active, who removed it); the detail and the funnel follow; one audit row with the id and the count", async () => {
    const c = await newCampaign("Remove");
    const [a, b] = await makeCompanies(2);
    await addToCampaign(w.reviewer, c.id, [a.id, b.id]);
    const v = await removeFromCampaign(w.admin, c.id, a.id);
    expect(v.funnel.companies).toBe(1);
    const history = await dbMembers(h, w.org.id, `&campaign_id=eq.${c.id}&company_id=eq.${a.id}`);
    expect(history, "the row is kept").toHaveLength(1);
    expect(history[0]).toMatchObject({ active: false, removed_by: w.admin.user.id });
    expect(Number.isNaN(Date.parse(history[0].removed_at ?? "")), "removed_at is a time").toBe(false);
    expect((await getCampaign(w.reviewer, c.id)).companies.map((x) => x.company_id)).toEqual([b.id]);
    expect(await memberIds(c.id)).toEqual([b.id]);
    const ev = await auditFor(c.id, "CAMPAIGN_COMPANY_REMOVED");
    expect(ev).toHaveLength(1);
    expect(ev[0]).toMatchObject({ actor: w.admin.user.id, target_type: "campaign", target_id: c.id, details: { count: 1, company_ids: [a.id] } });
    expect(Object.keys(ev[0].details as object).sort()).toEqual(["company_ids", "count"]);
    expect((await expectedFunnel(h, w.org.id, c.id)).companies).toBe(1);
  }, T);

  it("CR015-C01 (remove, 409 and 404): a company that is not a member (never was, or already left) is 409 with the fixed sentence; an unknown company or campaign and a malformed id are 404; only the real removal is audited", async () => {
    const c = await newCampaign("Remove rules");
    const [a, never] = await makeCompanies(2);
    await addToCampaign(w.reviewer, c.id, [a.id]);
    await removeFromCampaign(w.reviewer, c.id, a.id);
    for (const [label, id] of [["already left", a.id], ["never a member", never.id]] as [string, string][]) {
      const res = await removeFromCampaignRaw(w.reviewer, c.id, id);
      expectApiError(res, 409, "CONFLICT");
      expectNoStore(res, label);
      expect(errorOf(res).message, label).toBe(CAMPAIGN_NOT_A_MEMBER_MESSAGE);
    }
    for (const id of [NO_SUCH_UUID, "not-an-id"]) {
      expectApiError(await removeFromCampaignRaw(w.reviewer, c.id, id), 404, "NOT_FOUND");
    }
    expectApiError(await removeFromCampaignRaw(w.reviewer, NO_SUCH_UUID, a.id), 404, "NOT_FOUND");
    expectApiError(await removeFromCampaignRaw(w.reviewer, "not-an-id", a.id), 404, "NOT_FOUND");
    expect(await auditFor(c.id, "CAMPAIGN_COMPANY_REMOVED"), "only the real removal").toHaveLength(1);
    expect((await h.auditEvents(w.org.id, "CROSS_ORG_ACCESS_DENIED")).length, "unknown ids are not cross-organization attempts").toBe(0);
  }, T);

  it("CR015-C01 (remove): a company can join the same campaign again after a removal: a NEW row, the removed one stays as history; to move a company, remove it and add it to the other campaign", async () => {
    const first = await newCampaign("Move from");
    const second = await newCampaign("Move to");
    const [a] = await makeCompanies(1);
    await addToCampaign(w.reviewer, first.id, [a.id]);
    await removeFromCampaign(w.reviewer, first.id, a.id);
    expect(await addToCampaign(w.reviewer, first.id, [a.id])).toMatchObject({ added: 1, already_in_campaign: 0, skipped: [] });
    const rows = await dbMembers(h, w.org.id, `&campaign_id=eq.${first.id}&company_id=eq.${a.id}`);
    expect(rows, "two rows: the old one and the new one").toHaveLength(2);
    expect(rows.filter((m) => m.removed_at === null && m.active), "exactly one current row").toHaveLength(1);
    expect(rows.filter((m) => m.removed_at !== null && !m.active), "one row of history").toHaveLength(1);
    expect(new Set(rows.map((m) => m.id)).size, "two different rows").toBe(2);
    expect((await getCampaign(w.reviewer, first.id)).campaign.funnel.companies).toBe(1);
    // the move
    await removeFromCampaign(w.reviewer, first.id, a.id);
    expect(await addToCampaign(w.reviewer, second.id, [a.id])).toMatchObject({ added: 1, skipped: [] });
    expect((await dbMembersOfCompany(h, w.org.id, a.id)).filter((m) => m.active).map((m) => m.campaign_id), "one active membership, in the second campaign").toEqual([second.id]);
    expect((await getCampaign(w.reviewer, first.id)).campaign.funnel.companies).toBe(0);
    expect((await getCampaign(w.reviewer, second.id)).campaign.funnel.companies).toBe(1);
  }, T);

  // ---------------------------------------------------------------------------------------------------------------------
  it("CR015-C01 (patch): rename (padded, then a change of case only) and channel changes; the audit rows say what changed and never the name; a change that changes nothing writes and audits nothing", async () => {
    const c = await newCampaign("Patch", "email");
    const renamed = named("Patch renamed");
    expect(await patchCampaign(w.reviewer, c.id, { name: `  ${renamed}  ` })).toMatchObject({ id: c.id, name: renamed, channel: "email", status: "ACTIVE" });
    expect((await dbCampaignById(h, w.org.id, c.id)).name).toBe(renamed);
    const upper = renamed.toUpperCase();
    campaignNames.push(upper);
    expect(await patchCampaign(w.reviewer, c.id, { name: upper }), "a change of case only is a change").toMatchObject({ name: upper });
    expect(await patchCampaign(w.admin, c.id, { channel: "both" })).toMatchObject({ channel: "both", name: upper });
    const last = named("Patch last");
    expect(await patchCampaign(w.reviewer, c.id, { name: last, channel: "linkedin" })).toMatchObject({ name: last, channel: "linkedin" });
    const ev = await auditFor(c.id, "CAMPAIGN_UPDATED");
    expect(ev.map((e) => e.details)).toEqual([
      { name_changed: true },
      { name_changed: true },
      { previous_channel: "email", channel: "both" },
      { name_changed: true, previous_channel: "both", channel: "linkedin" },
    ]);
    expect(ev.map((e) => e.actor)).toEqual([w.reviewer.user.id, w.reviewer.user.id, w.admin.user.id, w.reviewer.user.id]);
    for (const e of ev) expect(e).toMatchObject({ target_type: "campaign", target_id: c.id });
    // nothing to change
    const stored = await dbCampaignById(h, w.org.id, c.id);
    expect(await patchCampaign(w.reviewer, c.id, { name: last })).toMatchObject({ name: last });
    expect(await patchCampaign(w.reviewer, c.id, { channel: "linkedin" })).toMatchObject({ channel: "linkedin" });
    expect(await patchCampaign(w.reviewer, c.id, { name: ` ${last} `, channel: "linkedin" })).toMatchObject({ name: last });
    expect(await auditFor(c.id, "CAMPAIGN_UPDATED"), "no new audit row").toHaveLength(4);
    expect(await dbCampaignById(h, w.org.id, c.id), "the row is as it was").toEqual(stored);
  }, T);

  it("CR015-C01 (patch, 409 and race): a name another campaign has (any case, padded) is 409 with the fixed sentence and changes nothing; two renames to the same name at the same moment: one 200, one 409", async () => {
    const taken = await newCampaign("Taken");
    const target = await newCampaign("Target");
    const before = await dbCampaignById(h, w.org.id, target.id);
    const updatedBefore = (await auditFor(target.id, "CAMPAIGN_UPDATED")).length;
    for (const name of [taken.name, taken.name.toUpperCase(), ` ${taken.name.toLowerCase()} `]) {
      const res = await patchCampaignRaw(w.reviewer, target.id, { name });
      expectApiError(res, 409, "CONFLICT");
      expectNoStore(res, "rename to a taken name");
      expect(errorOf(res)).toMatchObject({ message: CAMPAIGN_NAME_TAKEN_MESSAGE });
    }
    expect(await dbCampaignById(h, w.org.id, target.id)).toEqual(before);
    expect(await auditFor(target.id, "CAMPAIGN_UPDATED")).toHaveLength(updatedBefore);
    const a = await newCampaign("Race A");
    const b = await newCampaign("Race B");
    const shared = named("Race shared");
    const [x, y] = await Promise.all([patchCampaignRaw(w.reviewer, a.id, { name: shared }), patchCampaignRaw(w.admin, b.id, { name: shared.toUpperCase() })]);
    expect([x.status, y.status].sort(), `one wins (${x.text.slice(0, 100)} / ${y.text.slice(0, 100)})`).toEqual([200, 409]);
    expectApiError(x.status === 409 ? x : y, 409, "CONFLICT");
    const names = [(await dbCampaignById(h, w.org.id, a.id)).name, (await dbCampaignById(h, w.org.id, b.id)).name].map((n) => n.toLowerCase());
    expect(names.filter((n) => n === shared.toLowerCase()), "exactly one campaign has the name").toHaveLength(1);
  }, T);

  it("CR015-C01 (patch, 400 and 404): nothing to change, a bad name, reopening (status ACTIVE), a wrong channel and fields the person does not control are plain 400s that change nothing; an unknown or malformed id is 404", async () => {
    const c = await newCampaign("Patch rules");
    const before = await dbCampaignById(h, w.org.id, c.id);
    const bad: [string, unknown][] = [
      ["an empty body", {}],
      ["an empty name", { name: "" }],
      ["a blank name", { name: "   " }],
      ["81 characters", { name: "x".repeat(CAMPAIGN_NAME_MAX + 1) }],
      ["a line break", { name: "two\nlines" }],
      ["status ACTIVE", { status: "ACTIVE" }],
      ["status of another word", { status: "DELETED" }],
      ["a wrong channel", { channel: "sms" }],
      ["the organization", { org_id: other.org.id }],
      ["the creator", { name: named("x"), created_by: w.admin.user.id }],
      ["the archive time", { archived_at: "2026-01-01T00:00:00Z" }],
      ["null", null],
    ];
    for (const [label, body] of bad) {
      const res = await patchCampaignRaw(w.reviewer, c.id, body);
      expectApiError(res, 400, "VALIDATION_FAILED");
      expectNoStore(res, label);
    }
    expect(await dbCampaignById(h, w.org.id, c.id)).toEqual(before);
    expect(await auditFor(c.id, "CAMPAIGN_UPDATED")).toEqual([]);
    for (const id of [NO_SUCH_UUID, "not-an-id"]) expectApiError(await patchCampaignRaw(w.reviewer, id, { name: named("x") }), 404, "NOT_FOUND");
  }, T);

  // ---------------------------------------------------------------------------------------------------------------------
  it("CR015-C01 (archive): archiving is final: it keeps the name, the channel, the members and the numbers, sets the time, frees the companies in the database in the same step, and audits the count freed; another campaign can then take the companies", async () => {
    const c = await newCampaign("Archive", "both");
    const cos = await makeCompanies(2);
    await addToCampaign(w.reviewer, c.id, idsOf(cos));
    await seedDraftOn(w, cos[0].id, { state: "APPROVED" });
    const before = (await getCampaign(w.reviewer, c.id)).campaign.funnel;
    expect(before).toEqual(await expectedFunnel(h, w.org.id, c.id));
    expect(before).toMatchObject({ companies: 2, approved: 1 });
    const v = await patchCampaign(w.admin, c.id, { status: "ARCHIVED" });
    expect(v).toMatchObject({ id: c.id, name: c.name, channel: "both", status: "ARCHIVED", can_manage: false });
    expect(Number.isNaN(Date.parse(v.archived_at ?? "")), "archived_at is a time").toBe(false);
    expect(v.funnel, "the numbers are as they were").toEqual(before);
    const stored = await dbCampaignById(h, w.org.id, c.id);
    expect(stored).toMatchObject({ status: "ARCHIVED", name: c.name, channel: "both" });
    expect(stored.archived_at).not.toBeNull();
    const members = await dbCurrentMembers(h, w.org.id, c.id);
    expect(members, "the members stay members").toHaveLength(2);
    for (const m of members) expect(m, "but no longer hold the company").toMatchObject({ active: false, removed_at: null });
    expect(sorted((await getCampaign(w.reviewer, c.id)).companies.map((x) => x.company_id))).toEqual(sorted(idsOf(cos)));
    expect((await auditFor(c.id, "CAMPAIGN_UPDATED")).map((e) => e.details)).toEqual([{ archived: true, companies_freed: 2 }]);
    expect(await expectedFunnel(h, w.org.id, c.id), "the oracle agrees after archiving").toEqual(before);
    // the companies are free
    const next = await newCampaign("After archive");
    expect(await addToCampaign(w.reviewer, next.id, idsOf(cos))).toMatchObject({ added: 2, skipped: [] });
    const holders = await dbMembers(h, w.org.id, `&company_id=in.(${idsOf(cos).join(",")})&active=eq.true`);
    expect(holders, "each company has one active membership").toHaveLength(2);
    expect(holders.every((m) => m.campaign_id === next.id), "and it is in the new campaign").toBe(true);
    expect((await getCampaign(w.reviewer, c.id)).campaign.funnel, "the archived campaign keeps its numbers").toEqual(before);
  }, T);

  it("CR015-C01 (archive, rules): an archived campaign accepts no company (409), keeps its members when a removal is tried (409), keeps its channel (409), can be renamed, never reopens (400) and still holds its name", async () => {
    const c = await newCampaign("Archived rules", "email");
    const [a, fresh] = await makeCompanies(2);
    await addToCampaign(w.reviewer, c.id, [a.id]);
    await patchCampaign(w.reviewer, c.id, { status: "ARCHIVED" });
    const stored = await dbCampaignById(h, w.org.id, c.id);
    // add
    let res = await addToCampaignRaw(w.reviewer, c.id, [fresh.id]);
    expectApiError(res, 409, "CONFLICT");
    expect(errorOf(res).message).toBe(CAMPAIGN_ARCHIVED_MESSAGE);
    expectNoStore(res, "add to archived");
    expect(await dbMembersOfCompany(h, w.org.id, fresh.id), "nothing was written").toEqual([]);
    // remove
    const memberBefore = await dbMembersOfCompany(h, w.org.id, a.id);
    res = await removeFromCampaignRaw(w.reviewer, c.id, a.id);
    expectApiError(res, 409, "CONFLICT");
    expect(errorOf(res).message).toBe(CAMPAIGN_ARCHIVED_REMOVE_MESSAGE);
    expectNoStore(res, "remove from archived");
    expect(await dbMembersOfCompany(h, w.org.id, a.id), "the member is as it was").toEqual(memberBefore);
    expect((await getCampaign(w.reviewer, c.id)).campaign.funnel.companies).toBe(1);
    // channel
    res = await patchCampaignRaw(w.reviewer, c.id, { channel: "linkedin" });
    expectApiError(res, 409, "CONFLICT");
    expect(errorOf(res).message).toBe(CAMPAIGN_ARCHIVED_CHANNEL_MESSAGE);
    expect(await patchCampaign(w.reviewer, c.id, { channel: "email" }), "the same channel is not a change").toMatchObject({ channel: "email", status: "ARCHIVED" });
    // reopening
    expectApiError(await patchCampaignRaw(w.reviewer, c.id, { status: "ACTIVE" }), 400, "VALIDATION_FAILED");
    expect((await dbCampaignById(h, w.org.id, c.id)).status).toBe("ARCHIVED");
    expect((await dbCampaignById(h, w.org.id, c.id)).archived_at, "the time is not rewritten").toBe(stored.archived_at);
    // rename
    const renamed = named("Archived renamed");
    // the answer writes the time as ISO with Z, the table read-back as +00:00: compare the instant, not the text (first live run, 2026-12-15: a test fault)
    expect(await patchCampaign(w.reviewer, c.id, { name: renamed })).toMatchObject({ name: renamed, status: "ARCHIVED", archived_at: new Date(stored.archived_at as string).toISOString() });
    expect((await auditFor(c.id, "CAMPAIGN_UPDATED")).map((e) => e.details)).toEqual([{ archived: true, companies_freed: 1 }, { name_changed: true }]);
    // the name stays taken
    expectApiError(await createCampaignRaw(w.reviewer, { name: renamed.toLowerCase(), channel: "email" }), 409, "CONFLICT");
    expectApiError(await patchCampaignRaw(w.reviewer, (await newCampaign("Wants the name")).id, { name: renamed }), 409, "CONFLICT");
  }, T);

  it("CR015-C01 (archive, twice): archiving again changes nothing and audits nothing (the time is kept); two archives at the same moment are both 200 and audited ONCE", async () => {
    const c = await newCampaign("Twice");
    const first = await patchCampaign(w.reviewer, c.id, { status: "ARCHIVED" });
    const again = await patchCampaign(w.admin, c.id, { status: "ARCHIVED" });
    expect(again.archived_at).toBe(first.archived_at);
    expect(await auditFor(c.id, "CAMPAIGN_UPDATED"), "one archive, one row").toHaveLength(1);
    const racing = await newCampaign("Racing archive");
    const cos = await makeCompanies(2);
    await addToCampaign(w.reviewer, racing.id, idsOf(cos));
    const [x, y] = await Promise.all([patchCampaignRaw(w.reviewer, racing.id, { status: "ARCHIVED" }), patchCampaignRaw(w.admin, racing.id, { status: "ARCHIVED" })]);
    expect([x.status, y.status], `both answer 200 (${x.text.slice(0, 120)} / ${y.text.slice(0, 120)})`).toEqual([200, 200]);
    const ev = await auditFor(racing.id, "CAMPAIGN_UPDATED");
    expect(ev, "audited once").toHaveLength(1);
    expect(ev[0].details).toEqual({ archived: true, companies_freed: 2 });
    expect((await dbCampaignById(h, w.org.id, racing.id)).status).toBe("ARCHIVED");
    for (const m of await dbCurrentMembers(h, w.org.id, racing.id)) expect(m.active).toBe(false);
  }, T);

  // ---------------------------------------------------------------------------------------------------------------------
  it("CR015-C01 (list): active by default, `archived` and `all`, newest first; the counts are the whole organization's whatever the filter; every role reads; can_create and can_manage by role; each funnel equals the count from the tables; a wrong filter is 400; the other organization sees none of them", async () => {
    const rows = await dbCampaigns(h, w.org.id);
    const active = rows.filter((r) => r.status === "ACTIVE");
    const archived = rows.filter((r) => r.status === "ARCHIVED");
    expect(active.length, "the earlier cases made active campaigns").toBeGreaterThan(5);
    expect(archived.length, "and archived ones").toBeGreaterThan(2);
    expect(rows.length, "fewer than one page of the list").toBeLessThanOrEqual(200);
    const createdAt = new Map(rows.map((r) => [r.id, r.created_at]));
    const newestFirst = (ids: readonly string[]): void => {
      for (let i = 1; i < ids.length; i += 1) expect(createdAt.get(ids[i - 1])! >= createdAt.get(ids[i])!, "newest first").toBe(true);
    };
    const counts = { active: active.length, archived: archived.length };
    const byDefault = await listCampaigns(w.reviewer);
    expect(sorted(byDefault.campaigns.map((c) => c.id)), "the default is the active campaigns").toEqual(sorted(active.map((r) => r.id)));
    expect(byDefault.counts).toEqual(counts);
    newestFirst(byDefault.campaigns.map((c) => c.id));
    for (const [filter, want] of [["active", active], ["archived", archived], ["all", rows]] as const) {
      const l = await listCampaigns(w.admin, filter);
      expect(sorted(l.campaigns.map((c) => c.id)), filter).toEqual(sorted(want.map((r) => r.id)));
      expect(l.counts, `${filter}: the counts are the whole organization's`).toEqual(counts);
      newestFirst(l.campaigns.map((c) => c.id));
    }
    for (const [role, c] of roles()) {
      const l = await listCampaigns(c, "all");
      expect(l.campaigns, role).toHaveLength(rows.length);
      expect(l.can_create, `${role}: can_create`).toBe(role !== "researcher");
      for (const item of l.campaigns) expect(item.can_manage, `${role}: can_manage of a ${item.status} campaign`).toBe(role !== "researcher" && item.status === "ACTIVE");
    }
    const all = await listCampaigns(w.reviewer, "all");
    await inBatches(all.campaigns, async (item) => {
      expect(item.funnel, `the funnel of ${item.id} equals the count from the tables`).toEqual(await expectedFunnel(h, w.org.id, item.id));
    });
    const res = await listCampaignsRaw(w.reviewer, "everything");
    expectApiError(res, 400, "VALIDATION_FAILED");
    expectNoStore(res, "list with a wrong filter");
    const theirs = await listCampaigns(other.admin, "all");
    expect(theirs.campaigns.map((c) => c.id).filter((id) => createdAt.has(id)), "none of this organization's campaigns").toEqual([]);
    expect(theirs.counts).toEqual({ active: (await dbCampaigns(h, other.org.id, "&status=eq.ACTIVE")).length, archived: 0 });
  }, 600_000);

  it("CR015-C01 (detail): the campaign and its members newest added first, each with name, domain, country, status, the newest draft state, outcome and sent; every role reads; unknown and malformed ids are 404; the same campaign as the list shows", async () => {
    const c = await newCampaign("Detail");
    const [x, y, z, r] = await makeCompanies(4);
    for (const id of [x.id, y.id, z.id]) await addToCampaign(w.reviewer, c.id, [id]); // one call each: three different times
    await seedDraftOn(w, y.id, { state: "DRAFT_READY" });
    await seedDraftOn(w, r.id, { state: "REJECTED", version: 1 });
    await seedDraftOn(w, r.id, { state: "DRAFT_READY", version: 2 });
    await addToCampaign(w.reviewer, c.id, [r.id]);
    for (const [role, client] of roles()) {
      const res = await getCampaignRaw(client, c.id);
      expect(res.status, `${role} reads (${res.text.slice(0, 200)})`).toBe(200);
      expectNoStore(res, role);
      const d = CampaignDetail.parse(res.json);
      expect(d.truncated).toBe(false);
      expect(d.companies.map((row) => row.company_id), `${role}: newest added first`).toEqual([r.id, z.id, y.id, x.id]);
      expect(d.campaign.can_manage, `${role}: can_manage`).toBe(role !== "researcher");
      expect(d.companies.find((row) => row.company_id === y.id), role).toMatchObject({ name: y.name, domain: y.domain, country: "GB", status: "RESEARCHED", draft_state: "DRAFT_READY", outcome: null, sent: false });
      expect(d.companies.find((row) => row.company_id === x.id), role).toMatchObject({ name: x.name, draft_state: null, outcome: null, sent: false });
      expect(d.companies.find((row) => row.company_id === r.id), `${role}: the newest of two drafts`).toMatchObject({ draft_state: "DRAFT_READY" });
      for (const id of userIds()) expect(res.text, `${role}: no user id`).not.toContain(id);
      for (const row of d.companies) expect(Number.isNaN(Date.parse(row.added_at))).toBe(false);
    }
    const listed = (await listCampaigns(w.reviewer)).campaigns.find((item) => item.id === c.id);
    expect((await getCampaign(w.reviewer, c.id)).campaign, "the list and the detail show the same campaign").toEqual(listed);
    expect((await getCampaign(w.reviewer, c.id)).campaign.funnel).toEqual(await expectedFunnel(h, w.org.id, c.id));
    for (const id of [NO_SUCH_UUID, "not-an-id", "12345"]) {
      const res = await getCampaignRaw(w.reviewer, id);
      expectApiError(res, 404, "NOT_FOUND");
      expectNoStore(res, `detail of ${id}`);
    }
  }, T);

  // ---------------------------------------------------------------------------------------------------------------------
  it("CR015-C01 (roles): a Researcher is 403 on every write with exactly one ROLE_DENIED row each and nothing changes (the role is checked before the body and before the id); a Reviewer, an Admin and a two-role person write; every role reads", async () => {
    const c = await newCampaign("Roles");
    const [m1, m2] = await makeCompanies(2);
    await addToCampaign(w.reviewer, c.id, [m1.id]);
    const before = await campaignRowsNow();
    const campaignAuditBefore = JSON.stringify(await campaignAuditRows(h, w.org.id));
    const base = await deniedBy(w.researcher);
    const attempts: [string, () => Promise<HttpResult>][] = [
      ["create", () => createCampaignRaw(w.researcher, { name: named("Denied"), channel: "email" })],
      ["create with a bad body", () => createCampaignRaw(w.researcher, {})],
      ["rename", () => patchCampaignRaw(w.researcher, c.id, { name: named("Denied rename") })],
      ["archive", () => patchCampaignRaw(w.researcher, c.id, { status: "ARCHIVED" })],
      ["channel", () => patchCampaignRaw(w.researcher, c.id, { channel: "both" })],
      ["patch of an unknown campaign", () => patchCampaignRaw(w.researcher, NO_SUCH_UUID, { name: "x" })],
      ["add", () => addToCampaignRaw(w.researcher, c.id, [m2.id])],
      ["add of an unknown campaign", () => addToCampaignRaw(w.researcher, NO_SUCH_UUID, [m2.id])],
      ["remove", () => removeFromCampaignRaw(w.researcher, c.id, m1.id)],
    ];
    for (const [i, [label, run]] of attempts.entries()) {
      const res = await run();
      expectApiError(res, 403, "FORBIDDEN");
      expectNoStore(res, label);
      expect(await deniedBy(w.researcher), `${label}: exactly one ROLE_DENIED row for this call`).toBe(base + i + 1);
    }
    expect(await campaignRowsNow(), "nothing was written").toBe(before);
    expect(JSON.stringify(await campaignAuditRows(h, w.org.id)), "no campaign audit row either").toBe(campaignAuditBefore);
    // everybody else writes
    for (const [role, client] of [["reviewer", w.reviewer], ["admin", w.admin], ["two-role", w.both]] as [string, TestClient][]) {
      const made = await createCampaign(client, named(`Written by ${role}`), "email");
      expect(await patchCampaign(client, made.id, { channel: "both" }), role).toMatchObject({ channel: "both" });
      const [co] = await makeCompanies(1);
      expect(await addToCampaign(client, made.id, [co.id]), role).toMatchObject({ added: 1 });
      expect((await removeFromCampaign(client, made.id, co.id)).funnel.companies, role).toBe(0);
    }
    // everybody reads
    for (const [role, client] of roles()) {
      expect((await listCampaignsRaw(client)).status, `${role} reads the list`).toBe(200);
      expect((await getCampaignRaw(client, c.id)).status, `${role} reads the detail`).toBe(200);
    }
    expect(await deniedBy(w.researcher), "reading and the others' writes are not denials").toBe(base + attempts.length);
  }, T);

  it("CR015-C01 (roles): no session is 401 UNAUTHENTICATED on every campaign route, nothing is written", async () => {
    const c = await newCampaign("Anonymous");
    const [a] = await makeCompanies(1);
    await addToCampaign(w.reviewer, c.id, [a.id]);
    const before = await campaignRowsNow();
    const calls: [string, string, string, unknown][] = [
      ["list", "GET", "/api/campaigns", undefined],
      ["create", "POST", "/api/campaigns", { name: named("Anonymous create"), channel: "email" }],
      ["detail", "GET", `/api/campaigns/${c.id}`, undefined],
      ["patch", "PATCH", `/api/campaigns/${c.id}`, { name: named("Anonymous rename") }],
      ["add", "POST", `/api/campaigns/${c.id}/companies`, { company_ids: [a.id] }],
      ["remove", "DELETE", `/api/campaigns/${c.id}/companies/${a.id}`, undefined],
      ["outreach of a campaign", "GET", `/api/outreach?campaign_id=${c.id}`, undefined],
    ];
    for (const [label, method, path, body] of calls) {
      const res = await anonymous(appBase!, method, path, body);
      expect(res.status, `${label}: no session is 401`).toBe(401);
      expect(res.headers.get("cache-control") ?? "", label).toMatch(/no-store/);
      expect(ApiError.parse(await res.json()).error.code, label).toBe("UNAUTHENTICATED");
    }
    expect(await campaignRowsNow(), "nothing was written").toBe(before);
  }, T);

  // ---------------------------------------------------------------------------------------------------------------------
  it("CR015-C01 (answers): every answer, an error included, says no-store; no answer carries a user id, created_by, added_by, removed_by or org_id", async () => {
    const c = await newCampaign("Answers");
    const [a, b] = await makeCompanies(2);
    const answers: [string, HttpResult][] = [];
    answers.push(["list", await listCampaignsRaw(w.reviewer, "all")]);
    answers.push(["detail", await getCampaignRaw(w.reviewer, c.id)]);
    answers.push(["add", await addToCampaignRaw(w.reviewer, c.id, [a.id, b.id])]);
    answers.push(["detail with members", await getCampaignRaw(w.researcher, c.id)]);
    answers.push(["rename", await patchCampaignRaw(w.reviewer, c.id, { name: named("Answers renamed") })]);
    answers.push(["remove", await removeFromCampaignRaw(w.reviewer, c.id, a.id)]);
    answers.push(["archive", await patchCampaignRaw(w.admin, c.id, { status: "ARCHIVED" })]);
    answers.push(["list archived", await listCampaignsRaw(w.researcher, "archived")]);
    for (const [label, res] of answers) expect(res.status, `${label} answers 200 (${res.text.slice(0, 160)})`).toBe(200);
    // errors
    answers.push(["unknown detail", await getCampaignRaw(w.reviewer, NO_SUCH_UUID)]);
    answers.push(["bad create", await createCampaignRaw(w.reviewer, { name: "" })]);
    answers.push(["name taken", await createCampaignRaw(w.reviewer, { name: (await listCampaigns(w.reviewer, "all")).campaigns[0].name, channel: "email" })]);
    answers.push(["denied", await createCampaignRaw(w.researcher, { name: named("x"), channel: "email" })]);
    answers.push(["add to archived", await addToCampaignRaw(w.reviewer, c.id, [a.id])]);
    answers.push(["remove from archived", await removeFromCampaignRaw(w.reviewer, c.id, b.id)]);
    answers.push(["not a member", await removeFromCampaignRaw(w.reviewer, (await newCampaign("Answers other")).id, b.id)]);
    answers.push(["bad filter", await listCampaignsRaw(w.reviewer, "nope")]);
    const secrets = ["created_by", "added_by", "removed_by", "org_id", w.org.id, ...userIds()];
    for (const [label, res] of answers) {
      expectNoStore(res, label);
      for (const s of secrets) expect(res.text, `${label}: never ${s}`).not.toContain(s);
    }
    // the answers that parse as the contract do
    CampaignList.parse(answers[0][1].json);
    CampaignDetail.parse(answers[1][1].json);
    CampaignAddResult.parse(answers[2][1].json);
  }, T);

  it("CR015-C01 (audit): every campaign audit row of the organization holds ids, counts and what changed only; no audit row of any kind holds a campaign name, a company name or a domain", async () => {
    const rows = await campaignAuditRows(h, w.org.id);
    const campaigns = await dbCampaigns(h, w.org.id);
    const known = new Set(campaigns.map((x) => x.id));
    const created = rows.filter((r) => r.action === "CAMPAIGN_CREATED");
    expect(created.length, "one creation row for every campaign (all were made through the route)").toBe(campaigns.length);
    expect(new Set(created.map((r) => r.target_id)), "each about its own campaign").toEqual(known);
    expect(new Set(rows.map((r) => r.action)), "all four actions were exercised").toEqual(new Set(["CAMPAIGN_CREATED", "CAMPAIGN_UPDATED", "CAMPAIGN_COMPANY_ADDED", "CAMPAIGN_COMPANY_REMOVED"]));
    const people = new Set(userIds());
    for (const r of rows) {
      expect(r.target_type, `${r.action} #${r.id}`).toBe("campaign");
      expect(known.has(r.target_id ?? ""), `${r.action} #${r.id} is about a campaign of this organization`).toBe(true);
      expect(people.has(r.actor ?? ""), `${r.action} #${r.id} names the person`).toBe(true);
      for (const key of Object.keys((r.details ?? {}) as Record<string, unknown>)) expect(CAMPAIGN_AUDIT_KEYS.has(key), `${r.action} #${r.id}: key ${key} is allowed`).toBe(true);
    }
    for (const r of rows.filter((x) => x.action === "CAMPAIGN_COMPANY_ADDED" || x.action === "CAMPAIGN_COMPANY_REMOVED")) {
      const d = r.details as { count: number; company_ids: string[] };
      expect(d.count, `#${r.id}`).toBe(d.company_ids.length);
      expect(d.company_ids.every((id) => /^[0-9a-f-]{36}$/.test(id)), `#${r.id}: ids only`).toBe(true);
    }
    const everything = JSON.stringify(await allAuditRows(h, w.org.id));
    for (const mark of [...campaignNames, ...companyMarks]) expect(everything, `no audit row holds ${mark}`).not.toContain(mark);
    expect((await campaignAuditRows(h, other.org.id)).filter((r) => r.actor !== null && people.has(r.actor)), "the other organization's log holds none of these people").toEqual([]);
  }, T);

  // ---------------------------------------------------------------------------------------------------------------------
  it("CR015-C01 (large): 501 members, added in three calls of 200, 200 and 101: the detail gives the 500 newest and truncated true, the list and the detail count all 501", async () => {
    const c = await newCampaign("Large");
    const cos = await makeCompanies(CAMPAIGN_COMPANIES_MAX + 1, { tag: "C01 Large" });
    const pieces = [cos.slice(0, 200), cos.slice(200, 400), cos.slice(400)];
    for (const piece of pieces) expect(await addToCampaign(w.reviewer, c.id, idsOf(piece)), `${piece.length} in one call`).toMatchObject({ added: piece.length, already_in_campaign: 0, skipped: [] });
    expect((await dbCurrentMembers(h, w.org.id, c.id)).length).toBe(CAMPAIGN_COMPANIES_MAX + 1);
    const ev = await auditFor(c.id, "CAMPAIGN_COMPANY_ADDED");
    expect(ev.map((e) => (e.details as { count: number }).count)).toEqual([200, 200, 101]);
    const d = await getCampaign(w.reviewer, c.id);
    expect(d.truncated, "more than 500 members").toBe(true);
    expect(d.companies, "the 500 newest").toHaveLength(CAMPAIGN_COMPANIES_MAX);
    expect(new Set(d.companies.map((x) => x.company_id)).size, "each once").toBe(CAMPAIGN_COMPANIES_MAX);
    const all = new Set(idsOf(cos));
    expect(d.companies.every((x) => all.has(x.company_id))).toBe(true);
    expect(d.companies.some((x) => pieces[2].some((p) => p.id === x.company_id)), "the last call's members are the newest and are shown").toBe(true);
    expect(d.campaign.funnel.companies, "the funnel counts all of them").toBe(CAMPAIGN_COMPANIES_MAX + 1);
    expect(d.campaign.funnel).toEqual(await expectedFunnel(h, w.org.id, c.id));
    const listed = (await listCampaigns(w.reviewer)).campaigns.find((x) => x.id === c.id);
    expect(listed?.funnel.companies).toBe(CAMPAIGN_COMPANIES_MAX + 1);
  }, 900_000);
});
