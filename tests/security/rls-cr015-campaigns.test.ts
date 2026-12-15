/**
 * LIVE tests for the campaigns of CR-015 phase C (milestone-05b-outreach C15-S01; kickoff decisions 8, 9, 14 to 17; NFR-SEC-1/2/4, ERR-CO-025). Pattern and skip rules of tests/security/rls-cr015.test.ts.
 * WS-QA. WRITE-ONLY at the time of writing: not run (the migrations are not applied and port 3057 has no campaign routes yet).
 *
 * TWO GROUPS, each skipped with a printed reason when what it needs is missing (a skip is never a pass):
 *   1. "the server reads and writes, the guards refuse" (Data API, secret key). Needs the three Supabase variables AND the migrations 20261215070000 (the tables) and 20261215090000 (the
 *      grants and the guard triggers) applied. Proves:
 *      - NO signed-in user (anon, or any role of either organization) reads, inserts, updates or deletes a row of `campaigns` or `campaign_companies` through the Data API (rows filtered out
 *        or the request denied; both tables are the same afterwards);
 *      - the campaign guard refuses, through the service-role client, a channel outside email, linkedin and both, a status that is not ACTIVE on insert, a status outside the two, ARCHIVED back
 *        to ACTIVE, a change of archived_at, a change of channel on an archived campaign, a change of id, org_id, created_at or created_by; and the table constraints refuse a name with a line
 *        break or a control character, an untrimmed, empty or 81 character name, an archived_at that does not match the status, and the unique index refuses the same name in another case;
 *      - the member guard refuses a campaign or a company of another organization (or that does not exist), a campaign that is not ACTIVE, a row that is already removed, an `active` that is not
 *        true, a removal that is undone or changed, a removal from an ARCHIVED campaign, `active` going back to true, a change of id, org_id, campaign_id, company_id, added_at, added_by,
 *        removed_by; the unique indexes refuse a second ACTIVE membership of one company (two campaigns, or twice in one);
 *      - the archive trigger sets every member's `active` to false in the same step as the status change and the members stay members (a removed member stays removed, another campaign is
 *        untouched, the freed company can join another campaign);
 *      - the outreach guard refuses a `campaign_id` of another organization (or that does not exist) on insert, a change of `campaign_id` after insert (also null to a campaign), and accepts
 *        null (also through ON DELETE SET NULL when the campaign is deleted);
 *      - two CONCURRENCY cases: two simultaneous inserts of one company into two active campaigns give exactly one membership; a member insert racing an archive never leaves an ARCHIVED
 *        campaign with an active member.
 *      Each refusal is asserted with a regex on ITS OWN message (the guard's or the constraint's), so a refusal for another reason does not pass, and each leaves the tables unchanged.
 *   2. "routes" (the running app). Needs APP_BASE_URL too. Proves: another organization's campaign id answers 404 on EVERY campaign route (detail, rename, archive, add, remove, and
 *      GET /api/outreach?campaign_id=), byte-identical to an id that does not exist; each real-id attempt is audited as CROSS_ORG_ACCESS_DENIED in the CALLER's organization only (a Researcher is
 *      403 first on writes); organization A's tables and campaign audit rows do not change; a bulk add with ONE foreign company id among good ids writes NOTHING (not even the good ids); the
 *      organization, the creator and the adder are never taken from a body; the other organization's list shows none of A's; and two route-level races (two adds of one company to two
 *      campaigns, an archive racing an add) keep the invariants.
 *
 * Rows are seeded with the secret key in test organizations only (tests/support refuses anything else); the harness deletes everything in afterAll.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { CampaignAddResult } from "../../lib/contracts/campaign";
import { expectApiError, expectCrossOrgDenied } from "../support/assertions";
import { announceSkip, appBase, live, skipReason } from "../support/env";
import { createHarness, type Harness, type HttpResult, type TestClient } from "../support/supabase";
import { seedDraft } from "../support/m5";
import {
  NO_SUCH_UUID, addToCampaign, addToCampaignRaw, campaignAuditRows, createCampaign, createCampaignRaw, getCampaignRaw, listCampaignsRaw, patchCampaignRaw,
  postCampaignCompaniesRaw, removeFromCampaignRaw, utcToday,
} from "../support/cr015";

const skipDb = skipReason(false);
const skipApp = skipReason(true);
announceSkip("rls-cr015-campaigns (Data API and guards)", skipDb);
announceSkip("rls-cr015-campaigns (routes)", skipApp);

interface World {
  h: Harness;
  orgA: string;
  orgB: string;
  adminA: TestClient;
  reviewerA: TestClient;
  researcherA: TestClient;
  adminB: TestClient;
  reviewerB: TestClient;
  researcherB: TestClient;
  /** A new company (RESEARCHED) in an organization. */
  company(org: string, tag: string): Promise<string>;
  /** A fresh EXPORTED draft for a company of an organization (the approver is the given person). */
  draft(org: string, company: string, approver: TestClient): Promise<string>;
  /** A fresh, unique campaign name (plain text, under 80 characters). */
  name(tag: string): string;
  /** A legal campaign row (ACTIVE, email) with the given overrides, inserted with the secret key; returns the id. */
  campaign(org: string, over?: Record<string, unknown>): Promise<string>;
  insertCampaign(row: Record<string, unknown>): Promise<HttpResult>;
  patchCampaign(org: string, id: string, body: Record<string, unknown>): Promise<HttpResult>;
  /** A legal member row, inserted with the secret key; returns the id. */
  member(org: string, campaign: string, company: string, over?: Record<string, unknown>): Promise<string>;
  insertMember(row: Record<string, unknown>): Promise<HttpResult>;
  patchMember(org: string, id: string, body: Record<string, unknown>): Promise<HttpResult>;
  /** Archive a campaign the way the server does (status and archived_at in one update). */
  archive(org: string, id: string): Promise<void>;
  /** Every campaign and every member row of both organizations, as one string (compared before and after a refused write). */
  snapshot(): Promise<string>;
}

const pause = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

const idOf = (r: HttpResult): string => {
  const id = Array.isArray(r.json) ? (r.json[0] as { id?: string } | undefined)?.id : undefined;
  if (!id) throw new Error(`no row returned: HTTP ${r.status} ${r.text.slice(0, 200)}`);
  return id;
};

async function world(prefix: string): Promise<World> {
  const h = createHarness(live!, { appBase });
  const orgA = (await h.createTestOrg(`${prefix}a`)).id;
  const orgB = (await h.createTestOrg(`${prefix}b`)).id;
  const mk = async (org: string, roles: ("admin" | "researcher" | "reviewer")[]) => h.clientFor(await h.createTestUser(org, roles));
  const adminA = await mk(orgA, ["admin"]);
  const reviewerA = await mk(orgA, ["reviewer"]);
  const researcherA = await mk(orgA, ["researcher"]);
  const adminB = await mk(orgB, ["admin"]);
  const reviewerB = await mk(orgB, ["reviewer"]);
  const researcherB = await mk(orgB, ["researcher"]);
  let counter = 0;
  const company: World["company"] = async (org, tag) => {
    counter += 1;
    const slug = tag.toLowerCase().replace(/[^a-z0-9]/g, "");
    const r = await h.service("POST", "/companies", { org_id: org, name: `c15 ${tag} ${counter}`, domain_normalized: `${slug}${counter}-${h.runId}.example`, country: "GB", source_of_record: "test", collected_on: "2026-11-01", status: "RESEARCHED" }, "return=representation");
    return idOf(r);
  };
  const versions = new Map<string, number>();
  const draft: World["draft"] = async (org, companyId, approver) => {
    const version = (versions.get(companyId) ?? 0) + 1;
    versions.set(companyId, version);
    return seedDraft(
      { h, org: { id: org, name: "" } },
      {
        companyId,
        subject: "A note about your new site",
        segments: [{ type: "statement", text: "You opened a new site in Leeds.", fact_ids: ["f1"] }, { type: "question", text: "Are you hiring?", fact_ids: [] }],
        evidence: [],
        state: "EXPORTED",
        version,
        approvedBy: approver.user.id,
      },
    );
  };
  const name: World["name"] = (tag) => `c15 ${tag} ${h.runId} ${++counter}`;
  const insertCampaign: World["insertCampaign"] = (row) => h.service("POST", "/campaigns", row, "return=representation");
  const patchCampaign: World["patchCampaign"] = (org, id, body) => h.service("PATCH", `/campaigns?org_id=eq.${org}&id=eq.${id}`, body, "return=representation");
  const campaign: World["campaign"] = async (org, over = {}) => idOf(await insertCampaign({ org_id: org, name: name("camp"), channel: "email", ...over }));
  const insertMember: World["insertMember"] = (row) => h.service("POST", "/campaign_companies", row, "return=representation");
  const patchMember: World["patchMember"] = (org, id, body) => h.service("PATCH", `/campaign_companies?org_id=eq.${org}&id=eq.${id}`, body, "return=representation");
  const member: World["member"] = async (org, campaignId, companyId, over = {}) => idOf(await insertMember({ org_id: org, campaign_id: campaignId, company_id: companyId, ...over }));
  const archive: World["archive"] = async (org, id) => {
    const r = await patchCampaign(org, id, { status: "ARCHIVED", archived_at: new Date().toISOString() });
    if (r.status >= 300) throw new Error(`archive: HTTP ${r.status} ${r.text.slice(0, 200)}`);
  };
  const snapshot: World["snapshot"] = async () =>
    JSON.stringify([
      await h.readAdmin("campaigns", `select=*&org_id=in.(${orgA},${orgB})&order=id`),
      await h.readAdmin("campaign_companies", `select=*&org_id=in.(${orgA},${orgB})&order=id`),
    ]);
  return { h, orgA, orgB, adminA, reviewerA, researcherA, adminB, reviewerB, researcherB, company, draft, name, campaign, insertCampaign, patchCampaign, member, insertMember, patchMember, archive, snapshot };
}

// =====================================================================================================================
// 1. Data API, the guard triggers, the archive trigger, concurrency
// =====================================================================================================================
describe.skipIf(!!skipDb)("CR-015 campaigns and campaign_companies: users read and write nothing, the guards refuse (live, Data API)", () => {
  let w: World;
  let tables = false;
  let outreachTable = false;
  const today = utcToday();

  /**
   * The guard (or a table constraint) answers with a check violation (23514, HTTP 400); a unique index with 23505 (HTTP 409). `says` names the rule that fired, so a refusal for another
   * reason does not pass.
   */
  const refused = (r: HttpResult, label: string, says: RegExp, sqlstate: "23514" | "23505" = "23514") => {
    expect(r.status, `${label} must be refused (HTTP ${r.status}: ${r.text.slice(0, 200)}). Are the CR-015 phase C migrations applied?`).toBeGreaterThanOrEqual(400);
    expect(r.status, label).toBeLessThan(500);
    if (r.json && typeof r.json === "object") expect((r.json as { code?: string }).code, `${label}: ${r.text.slice(0, 160)}`).toBe(sqlstate);
    expect(r.text, `${label}: the refusal names its rule`).toMatch(says);
  };
  const allowed = (r: HttpResult, label: string) => expect(r.status, `${label}: HTTP ${r.status} ${r.text.slice(0, 200)}`).toBeLessThan(300);
  /** One refused write: the same tables before and after. */
  const refusedCampaign = async (row: Record<string, unknown>, label: string, says: RegExp, sqlstate?: "23514" | "23505") => {
    const before = await w.snapshot();
    refused(await w.insertCampaign({ org_id: w.orgA, name: w.name("refused"), channel: "email", ...row }), label, says, sqlstate);
    expect(await w.snapshot(), `${label}: the tables are unchanged`).toBe(before);
  };
  const refusedCampaignPatch = async (id: string, body: Record<string, unknown>, label: string, says: RegExp, sqlstate?: "23514" | "23505") => {
    const before = await w.snapshot();
    refused(await w.patchCampaign(w.orgA, id, body), label, says, sqlstate);
    expect(await w.snapshot(), `${label}: the tables are unchanged`).toBe(before);
  };
  const refusedMember = async (row: Record<string, unknown>, label: string, says: RegExp, sqlstate?: "23514" | "23505") => {
    const before = await w.snapshot();
    refused(await w.insertMember(row), label, says, sqlstate);
    expect(await w.snapshot(), `${label}: the tables are unchanged`).toBe(before);
  };
  const refusedMemberPatch = async (id: string, body: Record<string, unknown>, label: string, says: RegExp, sqlstate?: "23514" | "23505") => {
    const before = await w.snapshot();
    refused(await w.patchMember(w.orgA, id, body), label, says, sqlstate);
    expect(await w.snapshot(), `${label}: the tables are unchanged`).toBe(before);
  };
  const rowsOf = <T,>(table: string, query: string): Promise<T[]> => w.h.readAdmin<T>(table, query);
  const memberRow = async (id: string) => (await rowsOf<{ id: string; active: boolean; removed_at: string | null; removed_by: string | null; campaign_id: string; company_id: string; added_by: string | null }>("campaign_companies", `select=*&id=eq.${id}`))[0];

  beforeAll(async () => {
    w = await world("c15cdb");
    tables = (await w.h.service("GET", "/campaigns?select=id&limit=1")).status === 200 && (await w.h.service("GET", "/campaign_companies?select=id&limit=1")).status === 200;
    outreachTable = (await w.h.service("GET", "/outreach_messages?select=id&limit=1")).status === 200;
    if (!tables) console.warn("[rls-cr015-campaigns] campaigns or campaign_companies not found: the Data API tests SKIP (apply supabase/migrations/20261215070000 and 20261215090000)");
  }, 300_000);
  afterAll(async () => { await w?.h.cleanup(); }, 180_000);

  // ---- no user read ------------------------------------------------------------------------------------------------
  /** A Data API read gives either a permission error (no grant) or an empty list (RLS, no policy): never a row, never an id. */
  const nothingRead = (r: HttpResult, label: string, secrets: string[]) => {
    const rows = Array.isArray(r.json) ? (r.json as unknown[]) : [];
    expect(r.status === 200 ? rows.length : r.status, `${label}: HTTP ${r.status} ${r.text.slice(0, 160)}`).toBe(r.status === 200 ? 0 : r.status);
    if (r.status !== 200) expect(r.status, label).toBeGreaterThanOrEqual(400);
    for (const s of secrets) expect(r.text, `${label} leaked ${s}`).not.toContain(s);
  };

  it("no member of ANY role reads a campaign or a membership through the Data API: not their own organization's rows, not by id, not the user-id columns; anon reads none either", async (ctx) => {
    if (!tables) return ctx.skip();
    const nameA = w.name("readable a");
    const nameB = w.name("readable b");
    const campA = await w.campaign(w.orgA, { name: nameA, created_by: w.reviewerA.user.id });
    const campB = await w.campaign(w.orgB, { name: nameB, created_by: w.reviewerB.user.id });
    const coA = await w.company(w.orgA, "readable a");
    const coB = await w.company(w.orgB, "readable b");
    const memA = await w.member(w.orgA, campA, coA, { added_by: w.reviewerA.user.id });
    const memB = await w.member(w.orgB, campB, coB, { added_by: w.reviewerB.user.id });
    const secrets = [campA, campB, memA, memB, nameA, nameB, w.reviewerA.user.id, w.reviewerB.user.id, coA, coB];
    const anon = w.h.clientFor(w.adminA.user, { accessToken: null });
    for (const c of [w.adminA, w.reviewerA, w.researcherA, w.adminB, w.reviewerB, w.researcherB, anon]) {
      const who = c === anon ? "anon" : `${c.user.roles.join("+")} of ${c.user.orgId === w.orgA ? "A" : "B"}`;
      nothingRead(await c.rest("GET", "/campaigns?select=id,org_id,name,channel,status"), `${who}: campaigns list`, secrets);
      nothingRead(await c.rest("GET", "/campaigns?select=*"), `${who}: campaigns select *`, secrets);
      nothingRead(await c.rest("GET", `/campaigns?select=id,name&id=eq.${campA}`), `${who}: a campaign by id`, secrets);
      nothingRead(await c.rest("GET", "/campaigns?select=created_by"), `${who}: the creator column`, secrets);
      nothingRead(await c.rest("GET", "/campaign_companies?select=id,org_id,campaign_id,company_id"), `${who}: members list`, secrets);
      nothingRead(await c.rest("GET", "/campaign_companies?select=*"), `${who}: members select *`, secrets);
      nothingRead(await c.rest("GET", `/campaign_companies?select=id&id=eq.${memA}`), `${who}: a member by id`, secrets);
      nothingRead(await c.rest("GET", "/campaign_companies?select=added_by,removed_by"), `${who}: the user-id columns`, secrets);
      nothingRead(await c.rest("GET", `/campaign_companies?select=id&company_id=eq.${coA}`), `${who}: members of a company`, secrets);
    }
  }, 300_000);

  // ---- no user write -----------------------------------------------------------------------------------------------
  it("no user session (admin, reviewer, researcher, of either organization) and no anonymous request can insert, update or delete a campaign or a membership; the tables are the same afterwards", async (ctx) => {
    if (!tables) return ctx.skip();
    const campA = await w.campaign(w.orgA);
    const coA = await w.company(w.orgA, "nowrite");
    const memA = await w.member(w.orgA, campA, coA);
    const before = await w.snapshot();
    const anon = w.h.clientFor(w.adminA.user, { accessToken: null });
    for (const c of [w.adminA, w.reviewerA, w.researcherA, w.adminB, w.reviewerB, anon]) {
      const who = c === anon ? "anon" : c.user.roles.join("+");
      const insC = await c.rest("POST", "/campaigns", { org_id: w.orgA, name: w.name("user insert"), channel: "email" }, "return=representation");
      expect(insC.status, `campaign insert by ${who}`).toBeGreaterThanOrEqual(400);
      const insM = await c.rest("POST", "/campaign_companies", { org_id: w.orgA, campaign_id: campA, company_id: await w.company(w.orgA, "nowrite2") }, "return=representation");
      expect(insM.status, `member insert by ${who}`).toBeGreaterThanOrEqual(400);
      for (const body of [{ name: w.name("user rename") }, { status: "ARCHIVED", archived_at: new Date().toISOString() }, { channel: "both" }]) {
        const upd = await c.rest("PATCH", `/campaigns?id=eq.${campA}`, body, "return=representation");
        expect(upd.text, `campaign update ${JSON.stringify(Object.keys(body))} by ${who} must return no row`).not.toContain(campA);
      }
      const updM = await c.rest("PATCH", `/campaign_companies?id=eq.${memA}`, { removed_at: new Date().toISOString(), active: false }, "return=representation");
      expect(updM.text, `member update by ${who} must return no row`).not.toContain(memA);
      const delM = await c.rest("DELETE", `/campaign_companies?id=eq.${memA}`, undefined, "return=representation");
      expect(delM.text, `member delete by ${who} must return no row`).not.toContain(memA);
      const delC = await c.rest("DELETE", `/campaigns?id=eq.${campA}`, undefined, "return=representation");
      expect(delC.text, `campaign delete by ${who} must return no row`).not.toContain(campA);
    }
    expect(await w.snapshot(), "nothing was inserted, changed or deleted").toBe(before);
  }, 300_000);

  // ---- the campaign guard ---------------------------------------------------------------------------------------------
  it("the campaign guard accepts the legal rows and changes (control): all three channels, an 80 character name, a rename, a channel change while ACTIVE, created_by going to null, archiving, a rename and the same channel while ARCHIVED", async (ctx) => {
    if (!tables) return ctx.skip();
    for (const channel of ["email", "linkedin", "both"]) allowed(await w.insertCampaign({ org_id: w.orgA, name: w.name(`legal ${channel}`), channel }), `channel ${channel}`);
    allowed(await w.insertCampaign({ org_id: w.orgA, name: `c15 ${"x".repeat(80)}`.slice(0, 80), channel: "email" }), "an 80 character name");
    const sameNameOtherOrg = w.name("same name");
    allowed(await w.insertCampaign({ org_id: w.orgA, name: sameNameOtherOrg, channel: "email" }), "the first with the name");
    allowed(await w.insertCampaign({ org_id: w.orgB, name: sameNameOtherOrg, channel: "email" }), "the same name in another organization");
    const id = await w.campaign(w.orgA, { created_by: w.reviewerA.user.id });
    allowed(await w.patchCampaign(w.orgA, id, { name: w.name("renamed") }), "a rename");
    allowed(await w.patchCampaign(w.orgA, id, { channel: "both" }), "a channel change while ACTIVE");
    allowed(await w.patchCampaign(w.orgA, id, { created_by: null }), "created_by going to null (the foreign key does that when the account is deleted)");
    await w.archive(w.orgA, id);
    allowed(await w.patchCampaign(w.orgA, id, { name: w.name("renamed archived") }), "a rename while ARCHIVED");
    allowed(await w.patchCampaign(w.orgA, id, { channel: "both" }), "the same channel while ARCHIVED (not a change)");
    expect((await rowsOf<{ status: string; archived_at: string | null }>("campaigns", `select=status,archived_at&id=eq.${id}`))[0]).toMatchObject({ status: "ARCHIVED" });
  }, 300_000);

  it("a campaign INSERT is refused for a channel outside email, linkedin, both; a status that is not ACTIVE; a name that breaks the name rules; an archived_at that does not match the status; a name that exists in the organization in any case", async (ctx) => {
    if (!tables) return ctx.skip();
    for (const channel of ["sms", "EMAIL", "", "phone", null]) await refusedCampaign({ channel }, `channel ${JSON.stringify(channel)}`, /a campaign channel is email, linkedin or both/);
    await refusedCampaign({ status: "ARCHIVED", archived_at: new Date().toISOString() }, "a campaign that starts ARCHIVED", /a new campaign is ACTIVE/);
    await refusedCampaign({ status: "PAUSED" }, "a status outside the two", /a campaign is ACTIVE or ARCHIVED/);
    await refusedCampaign({ status: null }, "no status", /a campaign is ACTIVE or ARCHIVED/);
    for (const [label, name] of [["a line break", "two\nlines"], ["a tab", "tab\tx"], ["a bell character", "bell\u0007x"], ["a leading space", " padded"], ["a trailing space", "padded "], ["an empty name", ""], ["81 characters", "x".repeat(81)]] as [string, string][]) {
      await refusedCampaign({ name }, `a name with ${label}`, /campaigns_name_chk/);
    }
    await refusedCampaign({ archived_at: new Date().toISOString() }, "ACTIVE with an archive time", /campaigns_archived_chk/);
    const base = w.name("unique");
    allowed(await w.insertCampaign({ org_id: w.orgA, name: base, channel: "email" }), "the first campaign with the name");
    for (const name of [base, base.toUpperCase(), base.toLowerCase()]) await refusedCampaign({ name }, `the name again as "${name.slice(0, 24)}..."`, /campaigns_org_name_key/, "23505");
  }, 300_000);

  it("a campaign UPDATE is refused for a change of id, org_id, created_at or created_by (other than to null), a status or channel outside the lists, a name that breaks the rules or exists, and a status/archived_at pair that does not match", async (ctx) => {
    if (!tables) return ctx.skip();
    const id = await w.campaign(w.orgA, { created_by: w.reviewerA.user.id });
    const taken = w.name("taken");
    await w.campaign(w.orgA, { name: taken });
    await refusedCampaignPatch(id, { id: NO_SUCH_UUID }, "id changed", /campaign field id cannot be changed/);
    await refusedCampaignPatch(id, { org_id: w.orgB }, "org_id changed", /campaign field org_id cannot be changed/);
    await refusedCampaignPatch(id, { created_at: "2020-01-01T00:00:00Z" }, "created_at changed", /campaign field created_at cannot be changed/);
    await refusedCampaignPatch(id, { created_by: w.adminA.user.id }, "created_by changed to another person", /campaign field created_by cannot be changed/);
    await refusedCampaignPatch(id, { channel: "sms" }, "a channel outside the list", /a campaign channel is email, linkedin or both/);
    await refusedCampaignPatch(id, { status: "PAUSED" }, "a status outside the list", /a campaign is ACTIVE or ARCHIVED/);
    await refusedCampaignPatch(id, { status: "ARCHIVED" }, "ARCHIVED without an archive time", /campaigns_archived_chk/);
    await refusedCampaignPatch(id, { archived_at: new Date().toISOString() }, "an archive time on an ACTIVE campaign", /campaigns_archived_chk/);
    await refusedCampaignPatch(id, { name: taken.toUpperCase() }, "a rename to a name that exists (case ignored)", /campaigns_org_name_key/, "23505");
    await refusedCampaignPatch(id, { name: "two\nlines" }, "a rename with a line break", /campaigns_name_chk/);
    await refusedCampaignPatch(id, { name: "x".repeat(81) }, "a rename to 81 characters", /campaigns_name_chk/);
    allowed(await w.patchCampaign(w.orgA, id, { name: w.name("still renamable") }), "control: a legal rename");
  }, 300_000);

  it("an ARCHIVED campaign is final: it cannot be reopened (status or archive time), its archive time cannot change or clear, its channel cannot change; a rename still works", async (ctx) => {
    if (!tables) return ctx.skip();
    const id = await w.campaign(w.orgA, { channel: "email" });
    await w.archive(w.orgA, id);
    await refusedCampaignPatch(id, { status: "ACTIVE", archived_at: null }, "reopened (status and time)", /an archived campaign cannot be reopened/);
    await refusedCampaignPatch(id, { status: "ACTIVE" }, "reopened (status only)", /an archived campaign cannot be reopened/);
    await refusedCampaignPatch(id, { archived_at: "2020-01-01T00:00:00Z" }, "the archive time changed", /campaign field archived_at cannot be changed/);
    await refusedCampaignPatch(id, { archived_at: null }, "the archive time cleared", /campaign field archived_at cannot be changed/);
    await refusedCampaignPatch(id, { channel: "linkedin" }, "the channel changed", /an archived campaign keeps its channel/);
    allowed(await w.patchCampaign(w.orgA, id, { name: w.name("archived but renamed") }), "control: a rename of an archived campaign");
    expect((await rowsOf<{ status: string; channel: string }>("campaigns", `select=status,channel&id=eq.${id}`))[0]).toEqual({ status: "ARCHIVED", channel: "email" });
  }, 300_000);

  // ---- the member guard -------------------------------------------------------------------------------------------------
  it("a membership INSERT is refused for a campaign that does not exist or belongs to another organization, a company of another organization or that does not exist, a campaign that is not ACTIVE, a row that is already removed, an `active` that is not true; a legal row is accepted", async (ctx) => {
    if (!tables) return ctx.skip();
    const campA = await w.campaign(w.orgA);
    const campB = await w.campaign(w.orgB);
    const archived = await w.campaign(w.orgA);
    await w.archive(w.orgA, archived);
    const coA = await w.company(w.orgA, "joiner");
    const coB = await w.company(w.orgB, "joiner other");
    const base = { org_id: w.orgA, campaign_id: campA, company_id: coA };
    await refusedMember({ ...base, campaign_id: NO_SUCH_UUID }, "a campaign that does not exist", /a campaign member must belong to an existing campaign/);
    await refusedMember({ ...base, campaign_id: campB }, "a campaign of another organization", /a campaign member must belong to a campaign of its own organization/);
    await refusedMember({ org_id: w.orgB, campaign_id: campA, company_id: coB }, "a row of the other organization for this campaign", /a campaign member must belong to a campaign of its own organization/);
    await refusedMember({ ...base, company_id: coB }, "a company of another organization", /a campaign member must be a company of its own organization/);
    await refusedMember({ ...base, company_id: NO_SUCH_UUID }, "a company that does not exist", /a campaign member must be a company of its own organization/);
    await refusedMember({ ...base, campaign_id: archived }, "an ARCHIVED campaign", /a company can only join an active campaign/);
    await refusedMember({ ...base, removed_at: new Date().toISOString(), active: false }, "a row that is already removed", /a new campaign member has not been removed/);
    await refusedMember({ ...base, removed_by: w.reviewerA.user.id }, "a row with a remover and no removal", /a new campaign member has not been removed/);
    await refusedMember({ ...base, active: false }, "a row whose active is false", /a new member of an active campaign is active/);
    allowed(await w.insertMember({ ...base, added_by: w.reviewerA.user.id }), "control: a legal member");
  }, 300_000);

  it("a company cannot hold two ACTIVE memberships: a second campaign and the same campaign again are refused by the unique indexes; after a removal the company can join again (a new row)", async (ctx) => {
    if (!tables) return ctx.skip();
    const first = await w.campaign(w.orgA);
    const second = await w.campaign(w.orgA);
    const co = await w.company(w.orgA, "single");
    const memId = await w.member(w.orgA, first, co);
    await refusedMember({ org_id: w.orgA, campaign_id: second, company_id: co }, "a second ACTIVE campaign", /campaign_companies_active_company_key/, "23505");
    await refusedMember({ org_id: w.orgA, campaign_id: first, company_id: co }, "the same campaign twice", /campaign_companies_(active_company|member)_key/, "23505");
    allowed(await w.patchMember(w.orgA, memId, { removed_at: new Date().toISOString(), removed_by: w.reviewerA.user.id, active: false }), "control: the company leaves");
    allowed(await w.insertMember({ org_id: w.orgA, campaign_id: first, company_id: co }), "the same company joins the same campaign again: a new row");
    expect(await rowsOf("campaign_companies", `select=id&org_id=eq.${w.orgA}&campaign_id=eq.${first}&company_id=eq.${co}`), "two rows of one company in one campaign: history and the current one").toHaveLength(2);
    expect(await rowsOf("campaign_companies", `select=id&org_id=eq.${w.orgA}&company_id=eq.${co}&active=eq.true`), "exactly one active row").toHaveLength(1);
  }, 300_000);

  it("a membership UPDATE is refused for a change of id, org_id, campaign_id, company_id, added_at or added_by (other than to null), and for a removal that does not set active to false or a remover without a removal; the legal removal works", async (ctx) => {
    if (!tables) return ctx.skip();
    const campA = await w.campaign(w.orgA);
    const campA2 = await w.campaign(w.orgA);
    const co = await w.company(w.orgA, "frozen");
    const other = await w.company(w.orgA, "frozen other");
    const id = await w.member(w.orgA, campA, co, { added_by: w.reviewerA.user.id });
    await refusedMemberPatch(id, { id: NO_SUCH_UUID }, "id changed", /campaign member field id cannot be changed/);
    await refusedMemberPatch(id, { org_id: w.orgB }, "org_id changed", /campaign member field org_id cannot be changed/);
    await refusedMemberPatch(id, { campaign_id: campA2 }, "campaign_id changed", /campaign member field campaign_id cannot be changed/);
    await refusedMemberPatch(id, { company_id: other }, "company_id changed", /campaign member field company_id cannot be changed/);
    await refusedMemberPatch(id, { added_at: "2020-01-01T00:00:00Z" }, "added_at changed", /campaign member field added_at cannot be changed/);
    await refusedMemberPatch(id, { added_by: w.adminA.user.id }, "added_by changed to another person", /campaign member field added_by cannot be changed/);
    await refusedMemberPatch(id, { removed_at: new Date().toISOString() }, "a removal that leaves active true", /campaign_companies_removed_active_chk/);
    await refusedMemberPatch(id, { removed_by: w.reviewerA.user.id }, "a remover without a removal", /campaign_companies_removed_by_chk/);
    allowed(await w.patchMember(w.orgA, id, { added_by: null }), "control: added_by going to null");
    allowed(await w.patchMember(w.orgA, id, { removed_at: new Date().toISOString(), removed_by: w.reviewerA.user.id, active: false }), "control: the removal");
  }, 300_000);

  it("a removal is final: it cannot be undone or changed, its remover cannot change, `active` never goes back to true; a member of an ARCHIVED campaign cannot be removed and cannot become active again, and stays a member", async (ctx) => {
    if (!tables) return ctx.skip();
    const camp = await w.campaign(w.orgA);
    const co = await w.company(w.orgA, "left");
    const id = await w.member(w.orgA, camp, co);
    allowed(await w.patchMember(w.orgA, id, { removed_at: "2026-12-01T10:00:00Z", removed_by: w.reviewerA.user.id, active: false }), "the removal");
    await refusedMemberPatch(id, { removed_at: null }, "the removal undone", /a removal cannot be changed or undone/);
    await refusedMemberPatch(id, { removed_at: null, removed_by: null, active: true }, "the removal undone with active back to true", /a removal cannot be changed or undone/);
    await refusedMemberPatch(id, { removed_at: "2026-12-02T10:00:00Z" }, "the removal time changed", /a removal cannot be changed or undone/);
    await refusedMemberPatch(id, { removed_by: w.adminA.user.id }, "the remover changed", /campaign member field removed_by cannot be changed/);
    await refusedMemberPatch(id, { active: true }, "active back to true after a removal", /a campaign member that left, or whose campaign was archived, is never active again/);
    // an archived campaign keeps its members
    const arch = await w.campaign(w.orgA);
    const co2 = await w.company(w.orgA, "kept");
    const kept = await w.member(w.orgA, arch, co2);
    await w.archive(w.orgA, arch);
    await refusedMemberPatch(kept, { removed_at: new Date().toISOString(), removed_by: w.reviewerA.user.id }, "a removal from an ARCHIVED campaign", /a member of an archived campaign cannot be removed/);
    await refusedMemberPatch(kept, { active: true }, "active back to true after the archive", /a campaign member that left, or whose campaign was archived, is never active again/);
    expect(await memberRow(kept), "still a member of the archived campaign, no longer holding the company").toMatchObject({ removed_at: null, active: false, campaign_id: arch });
  }, 300_000);

  // ---- the archive trigger ----------------------------------------------------------------------------------------------
  it("archiving a campaign sets every member's `active` to false in the same step; the members stay members, a removed member stays removed, another campaign is untouched, and a freed company can join another campaign", async (ctx) => {
    if (!tables) return ctx.skip();
    const k = await w.campaign(w.orgA);
    const z = await w.campaign(w.orgA);
    const [c1, c2, c3, cz] = [await w.company(w.orgA, "arch1"), await w.company(w.orgA, "arch2"), await w.company(w.orgA, "arch3"), await w.company(w.orgA, "archz")];
    const m1 = await w.member(w.orgA, k, c1);
    const m2 = await w.member(w.orgA, k, c2);
    const m3 = await w.member(w.orgA, k, c3);
    const mz = await w.member(w.orgA, z, cz);
    allowed(await w.patchMember(w.orgA, m3, { removed_at: "2026-12-01T10:00:00Z", removed_by: w.reviewerA.user.id, active: false }), "m3 leaves");
    const removedBefore = (await memberRow(m3)).removed_at;
    const r = await w.patchCampaign(w.orgA, k, { status: "ARCHIVED", archived_at: new Date().toISOString() });
    allowed(r, "archiving");
    // the update's own answer is read AFTER the whole statement, so the trigger has run
    for (const m of [m1, m2]) expect(await memberRow(m), `member ${m}: still a member, no longer active`).toMatchObject({ active: false, removed_at: null, removed_by: null, campaign_id: k });
    expect(await memberRow(m3), "a removed member stays removed").toMatchObject({ active: false, removed_at: removedBefore });
    expect(await memberRow(mz), "another campaign's member is untouched").toMatchObject({ active: true, removed_at: null, campaign_id: z });
    expect(await rowsOf("campaign_companies", `select=id&org_id=eq.${w.orgA}&campaign_id=eq.${k}&active=eq.true`), "no active member in an archived campaign").toEqual([]);
    expect(await rowsOf("campaign_companies", `select=id&org_id=eq.${w.orgA}&campaign_id=eq.${k}&removed_at=is.null`), "both members are still members").toHaveLength(2);
    allowed(await w.insertMember({ org_id: w.orgA, campaign_id: z, company_id: c1 }), "the freed company joins another active campaign");
    // archiving again (a rename of the archived campaign) frees nothing and breaks nothing
    allowed(await w.patchCampaign(w.orgA, k, { name: w.name("archived again") }), "a rename after archiving");
    expect(await memberRow(mz)).toMatchObject({ active: true });
  }, 300_000);

  // ---- the outreach guard (phase C rule) ----------------------------------------------------------------------------------
  it("the outreach guard accepts a campaign of the row's own organization and null; it refuses a campaign of another organization or that does not exist on insert, and any change of campaign_id after insert (also null to a campaign); a campaign delete sets it to null", async (ctx) => {
    if (!tables || !outreachTable) return ctx.skip();
    const campA = await w.campaign(w.orgA);
    const campA2 = await w.campaign(w.orgA);
    const campB = await w.campaign(w.orgB);
    const co = await w.company(w.orgA, "sent");
    const row = async (over: Record<string, unknown> = {}) => ({ org_id: w.orgA, company_id: co, draft_id: await w.draft(w.orgA, co, w.reviewerA), channel: "email", sent_on: today, sent_by: w.reviewerA.user.id, ...over });
    const insert = (r: Record<string, unknown>) => w.h.service("POST", "/outreach_messages", r, "return=representation");
    const patch = (id: string, body: Record<string, unknown>) => w.h.service("PATCH", `/outreach_messages?org_id=eq.${w.orgA}&id=eq.${id}`, body, "return=representation");
    const snap = async () => JSON.stringify(await w.h.readAdmin("outreach_messages", `select=*&org_id=in.(${w.orgA},${w.orgB})&order=id`));
    const refusedOutreach = async (r: HttpResult, label: string, says: RegExp, before: string) => {
      refused(r, label, says);
      expect(await snap(), `${label}: the table is unchanged`).toBe(before);
    };
    // legal
    const own = idOf(await insert(await row({ campaign_id: campA })));
    const none = idOf(await insert(await row()));
    expect((await w.h.readAdmin<{ campaign_id: string | null }>("outreach_messages", `select=campaign_id&id=eq.${own}`))[0].campaign_id).toBe(campA);
    // insert: another organization's campaign, a campaign that does not exist
    let before = await snap();
    await refusedOutreach(await insert(await row({ campaign_id: campB })), "a campaign of another organization", /an outreach message must belong to a campaign of its own organization/, before);
    await refusedOutreach(await insert(await row({ campaign_id: NO_SUCH_UUID })), "a campaign that does not exist", /an outreach message must belong to a campaign of its own organization/, before);
    // update: X to Y, null to X
    before = await snap();
    await refusedOutreach(await patch(own, { campaign_id: campA2 }), "campaign_id changed to another campaign", /outreach message field campaign_id cannot be changed/, before);
    await refusedOutreach(await patch(own, { campaign_id: campB }), "campaign_id changed to another organization's campaign", /outreach message field campaign_id cannot be changed/, before);
    await refusedOutreach(await patch(none, { campaign_id: campA }), "campaign_id set on a message that had none", /outreach message field campaign_id cannot be changed/, before);
    // null is allowed (this is also what ON DELETE SET NULL does), and then a campaign cannot be put back
    allowed(await patch(own, { campaign_id: null }), "campaign_id going to null");
    before = await snap();
    await refusedOutreach(await patch(own, { campaign_id: campA }), "campaign_id put back after null", /outreach message field campaign_id cannot be changed/, before);
    // the foreign key: deleting a campaign nulls the column, keeps the message and deletes the memberships
    const doomed = await w.campaign(w.orgA);
    const coMember = await w.company(w.orgA, "doomed member");
    await w.member(w.orgA, doomed, coMember);
    const sent = idOf(await insert(await row({ campaign_id: doomed })));
    const del = await w.h.service("DELETE", `/campaigns?org_id=eq.${w.orgA}&id=eq.${doomed}`);
    expect(del.status, `deleting a campaign: HTTP ${del.status} ${del.text.slice(0, 160)}`).toBeLessThan(300);
    expect((await w.h.readAdmin<{ campaign_id: string | null }>("outreach_messages", `select=campaign_id&id=eq.${sent}`))[0], "the message stays, its campaign is gone").toEqual({ campaign_id: null });
    expect(await rowsOf("campaign_companies", `select=id&campaign_id=eq.${doomed}`), "the memberships went with the campaign").toEqual([]);
  }, 400_000);

  // ---- concurrency -------------------------------------------------------------------------------------------------------
  it("CONCURRENCY: two simultaneous inserts of one company into two active campaigns give exactly one membership (one 201, one unique violation)", async (ctx) => {
    if (!tables) return ctx.skip();
    const first = await w.campaign(w.orgA);
    const second = await w.campaign(w.orgA);
    for (let round = 1; round <= 3; round += 1) {
      const co = await w.company(w.orgA, `race${round}`);
      const [a, b] = await Promise.all([
        w.insertMember({ org_id: w.orgA, campaign_id: first, company_id: co }),
        w.insertMember({ org_id: w.orgA, campaign_id: second, company_id: co }),
      ]);
      expect([a.status, b.status].sort(), `round ${round}: one wins, one loses (${a.text.slice(0, 120)} / ${b.text.slice(0, 120)})`).toEqual([201, 409]);
      const loser = a.status === 409 ? a : b;
      expect((loser.json as { code?: string }).code, `round ${round}: the loser hit the unique index`).toBe("23505");
      expect(loser.text).toMatch(/campaign_companies_active_company_key/);
      expect(await rowsOf("campaign_companies", `select=id&org_id=eq.${w.orgA}&company_id=eq.${co}&active=eq.true`), `round ${round}: exactly one active membership`).toHaveLength(1);
      expect(await rowsOf("campaign_companies", `select=id&org_id=eq.${w.orgA}&company_id=eq.${co}`), `round ${round}: and only one row`).toHaveLength(1);
    }
  }, 300_000);

  it("CONCURRENCY: a member insert racing an archive of the campaign never leaves an ARCHIVED campaign with an active member (the insert is refused or the archive frees the new member)", async (ctx) => {
    if (!tables) return ctx.skip();
    const outcomes: string[] = [];
    // One side starts later, so that both orders of the two transactions are tried: a NEGATIVE number delays the insert by that many ms (the archive is first), a positive one delays the archive.
    // The first live runs (no delay; the archive 0 to 150 ms later; the insert up to 150 ms later) saw the insert win in every round: a PATCH through the harness first makes one extra request (the check that the organization is a test organization), so the archive reaches the database one round trip after the insert. The spread is wide for that reason.
    const archiveDelays = [-1500, -1000, -700, -450, -250, 0, 250, 500];
    for (let round = 1; round <= archiveDelays.length; round += 1) {
      const delay = archiveDelays[round - 1];
      const k = await w.campaign(w.orgA);
      const co = await w.company(w.orgA, `archrace${round}`);
      const [ins, arch] = await Promise.all([
        pause(Math.max(0, -delay)).then(() => w.insertMember({ org_id: w.orgA, campaign_id: k, company_id: co })),
        pause(Math.max(0, delay)).then(() => w.patchCampaign(w.orgA, k, { status: "ARCHIVED", archived_at: new Date().toISOString() })),
      ]);
      expect(arch.status, `round ${round}: the archive succeeds (${arch.text.slice(0, 160)})`).toBeLessThan(300);
      expect([201, 400], `round ${round}: the insert is accepted or refused by the guard, never a server error (${ins.text.slice(0, 160)})`).toContain(ins.status);
      if (ins.status === 400) expect(ins.text, `round ${round}: refused because the campaign is no longer active`).toMatch(/a company can only join an active campaign/);
      outcomes.push(ins.status === 201 ? `member then archived (delay ${delay} ms)` : `archived first (delay ${delay} ms)`);
      expect((await rowsOf<{ status: string }>("campaigns", `select=status&id=eq.${k}`))[0].status).toBe("ARCHIVED");
      expect(await rowsOf("campaign_companies", `select=id&org_id=eq.${w.orgA}&campaign_id=eq.${k}&active=eq.true`), `round ${round}: no active member in an archived campaign`).toEqual([]);
      expect((await rowsOf("campaign_companies", `select=id&org_id=eq.${w.orgA}&campaign_id=eq.${k}`)).length, `round ${round}: the member exists exactly when the insert was accepted`).toBe(ins.status === 201 ? 1 : 0);
      // the company is free either way
      const later = await w.campaign(w.orgA);
      allowed(await w.insertMember({ org_id: w.orgA, campaign_id: later, company_id: co }), `round ${round}: the company joins another campaign`);
    }
    console.warn(`[rls-cr015-campaigns] archive racing insert, outcomes: ${outcomes.join(", ")}`);
  }, 400_000);
});

// =====================================================================================================================
// 2. The routes (needs the running app with the campaign routes)
// =====================================================================================================================
describe.skipIf(!!skipApp)("CR-015 campaign routes: another organization's ids are 404, audited, and change nothing; the races keep their invariants (live, needs the app with the campaign routes)", () => {
  let w: World;
  let routes = false;
  let campA = "";
  let campAName = "";
  let campB = "";
  let gbA = "";
  let gbA2 = "";
  let gbA3 = "";
  let gbB = "";
  const unknownCampaign = NO_SUCH_UUID;

  const crossAudits = (org: string) => w.h.auditEvents(org, "CROSS_ORG_ACCESS_DENIED");
  const campaignAudits = async (org: string) => JSON.stringify(await campaignAuditRows(w.h, org));
  const tablesOf = async (org: string) =>
    JSON.stringify([await w.h.readAdmin("campaigns", `select=*&org_id=eq.${org}&order=id`), await w.h.readAdmin("campaign_companies", `select=*&org_id=eq.${org}&order=id`)]);
  const activeRows = (companyId: string) => w.h.readAdmin<{ campaign_id: string }>("campaign_companies", `select=campaign_id&company_id=eq.${companyId}&active=eq.true`);

  beforeAll(async () => {
    w = await world("c15crt");
    routes = (await w.adminA.app("GET", "/api/campaigns")).status === 200;
    if (!routes) {
      console.warn("[rls-cr015-campaigns] GET /api/campaigns is not 200 for an admin: the app does not have the campaign routes or the migrations are not applied; route tests SKIP");
      return;
    }
    gbA = await w.company(w.orgA, "route one");
    gbA2 = await w.company(w.orgA, "route two");
    gbA3 = await w.company(w.orgA, "route three");
    gbB = await w.company(w.orgB, "route other org");
    const a = await createCampaign(w.reviewerA, w.name("route a"), "email");
    campA = a.id;
    campAName = a.name;
    campB = (await createCampaign(w.reviewerB, w.name("route b"), "email")).id;
    await addToCampaign(w.reviewerA, campA, [gbA]);
    await addToCampaign(w.reviewerB, campB, [gbB]);
  }, 300_000);
  afterAll(async () => { await w?.h.cleanup(); }, 180_000);

  it("every campaign route answers 404 for another organization's campaign, byte-identical to an id that does not exist; each real-id attempt is audited as CROSS_ORG_ACCESS_DENIED in the caller's organization only; organization A's tables and campaign audit rows do not change (C15-S01)", async (ctx) => {
    if (!routes) return ctx.skip();
    const tablesA = await tablesOf(w.orgA);
    const auditsA = await campaignAudits(w.orgA);
    const tablesB = await tablesOf(w.orgB);
    type Call = { label: string; method: string; path: (id: string) => string; body?: unknown; writes: boolean };
    const calls: Call[] = [
      { label: "GET /api/campaigns/[id]", method: "GET", path: (id) => `/api/campaigns/${id}`, writes: false },
      { label: "PATCH /api/campaigns/[id] (rename)", method: "PATCH", path: (id) => `/api/campaigns/${id}`, body: { name: "Hijacked" }, writes: true },
      { label: "PATCH /api/campaigns/[id] (archive)", method: "PATCH", path: (id) => `/api/campaigns/${id}`, body: { status: "ARCHIVED" }, writes: true },
      { label: "POST /api/campaigns/[id]/companies", method: "POST", path: (id) => `/api/campaigns/${id}/companies`, body: { company_ids: [gbB] }, writes: true },
      { label: "DELETE /api/campaigns/[id]/companies/[companyId]", method: "DELETE", path: (id) => `/api/campaigns/${id}/companies/${gbA}`, writes: true },
      { label: "GET /api/outreach?campaign_id=", method: "GET", path: (id) => `/api/outreach?campaign_id=${id}`, writes: false },
    ];
    for (const c of [w.adminB, w.reviewerB, w.researcherB]) {
      const mayWrite = c.user.roles.includes("admin") || c.user.roles.includes("reviewer");
      for (const call of calls) {
        const who = `${c.user.roles.join("+")} of B: ${call.label}`;
        if (call.writes && !mayWrite) {
          // the role is checked first: a Researcher is 403 for both ids (the role rule, CR015-C01), not the isolation rule
          expectApiError(await c.app(call.method, call.path(campA), call.body), 403, "FORBIDDEN");
          continue;
        }
        const crossBefore = (await crossAudits(w.orgB)).length;
        const real = await c.app(call.method, call.path(campA), call.body);
        expectCrossOrgDenied(real, await c.app(call.method, call.path(unknownCampaign), call.body));
        const crossAfter = await crossAudits(w.orgB);
        expect(crossAfter.length, `${who}: one CROSS_ORG_ACCESS_DENIED row for the real id, none for the unknown id`).toBe(crossBefore + 1);
        expect(crossAfter[crossAfter.length - 1], who).toMatchObject({ actor: c.user.id, target_type: "campaign", target_id: campA });
        expect((await crossAudits(w.orgA)).filter((r) => r.target_id === campA), `${who}: nothing in organization A's log`).toEqual([]);
      }
    }
    expect(await tablesOf(w.orgA), "organization A's campaigns and memberships did not change").toBe(tablesA);
    expect(await campaignAudits(w.orgA), "no CAMPAIGN_* audit row was added to A").toBe(auditsA);
    expect(await tablesOf(w.orgB), "B's own campaign tables did not change either (the foreign company id was not added anywhere)").toBe(tablesB);
    // organization A still sees its campaign as it was
    const detail = await getCampaignRaw(w.adminA, campA);
    expect(detail.status).toBe(200);
    expect(detail.json).toMatchObject({ campaign: { id: campA, name: campAName, status: "ACTIVE" } });
  }, 600_000);

  it("a bulk add with ONE foreign company id among good ids is 404 with the same body as an unknown id, audited per foreign company (target_type company) in the caller's log, and writes NOTHING: not even the good ids", async (ctx) => {
    if (!routes) return ctx.skip();
    const tablesBefore = await tablesOf(w.orgA);
    const addedBefore = (await w.h.auditEvents(w.orgA, "CAMPAIGN_COMPANY_ADDED")).length;
    const variants: [string, string[], string[]][] = [
      ["foreign last", [gbA2, gbA3, gbB], [gbA2, gbA3, NO_SUCH_UUID]],
      ["foreign first", [gbB, gbA2], [NO_SUCH_UUID, gbA2]],
      ["foreign in the middle", [gbA2, gbB, gbA3], [gbA2, NO_SUCH_UUID, gbA3]],
    ];
    for (const c of [w.reviewerA, w.adminA]) {
      for (const [label, ids, baselineIds] of variants) {
        const crossBefore = (await crossAudits(w.orgA)).length;
        const real = await addToCampaignRaw(c, campA, ids);
        expectCrossOrgDenied(real, await addToCampaignRaw(c, campA, baselineIds));
        const rows = (await crossAudits(w.orgA)).slice(crossBefore);
        expect(rows, `${label}: one audit row for the foreign company, none for the unknown id`).toHaveLength(1);
        expect(rows[0], label).toMatchObject({ actor: c.user.id, target_type: "company", target_id: gbB });
        expect((await crossAudits(w.orgB)).filter((r) => r.target_id === gbB), `${label}: nothing in the owner's log`).toEqual([]);
      }
    }
    expect(await tablesOf(w.orgA), "nothing was written to organization A's campaign tables").toBe(tablesBefore);
    expect((await w.h.auditEvents(w.orgA, "CAMPAIGN_COMPANY_ADDED")).length, "and no CAMPAIGN_COMPANY_ADDED row").toBe(addedBefore);
    for (const id of [gbA2, gbA3]) expect(await w.h.readAdmin("campaign_companies", `select=id&company_id=eq.${id}`), `the good id ${id} was not added`).toEqual([]);
    // the same for a removal of a foreign company from an own campaign
    const crossBefore = (await crossAudits(w.orgA)).length;
    const real = await removeFromCampaignRaw(w.reviewerA, campA, gbB);
    expectCrossOrgDenied(real, await removeFromCampaignRaw(w.reviewerA, campA, NO_SUCH_UUID));
    const rows = (await crossAudits(w.orgA)).slice(crossBefore);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ actor: w.reviewerA.user.id, target_type: "company", target_id: gbB });
    expect(await tablesOf(w.orgA)).toBe(tablesBefore);
  }, 400_000);

  it("the organization, the creator and the adder come from the session, never from the body: a body that names them is a plain 400 and nothing is stored", async (ctx) => {
    if (!routes) return ctx.skip();
    const before = await tablesOf(w.orgA);
    const beforeB = await tablesOf(w.orgB);
    for (const extra of [{ org_id: w.orgB }, { created_by: w.adminB.user.id }, { status: "ARCHIVED" }, { id: NO_SUCH_UUID }]) {
      expectApiError(await createCampaignRaw(w.reviewerA, { name: w.name("body"), channel: "email", ...extra }), 400, "VALIDATION_FAILED");
    }
    for (const extra of [{ org_id: w.orgB }, { added_by: w.adminB.user.id }, { campaign_id: campB }]) {
      expectApiError(await postCampaignCompaniesRaw(w.reviewerA, campA, { company_ids: [gbA2], ...extra }), 400, "VALIDATION_FAILED");
    }
    for (const extra of [{ org_id: w.orgB }, { created_by: w.adminB.user.id }, { archived_at: "2026-01-01T00:00:00Z" }]) {
      expectApiError(await patchCampaignRaw(w.reviewerA, campA, { name: w.name("body rename"), ...extra }), 400, "VALIDATION_FAILED");
    }
    expect(await tablesOf(w.orgA), "organization A is unchanged").toBe(before);
    expect(await tablesOf(w.orgB), "organization B is unchanged").toBe(beforeB);
  }, 300_000);

  it("the other organization's list and counts show none of organization A's campaigns, and A's show none of B's", async (ctx) => {
    if (!routes) return ctx.skip();
    for (const c of [w.adminB, w.reviewerB, w.researcherB]) {
      const res = await listCampaignsRaw(c, "all");
      expect(res.status).toBe(200);
      const body = res.json as { campaigns: { id: string }[]; counts: { active: number; archived: number } };
      expect(body.campaigns.map((x) => x.id), "only B's own campaign").toEqual([campB]);
      expect(body.counts).toEqual({ active: 1, archived: 0 });
      for (const secret of [campA, campAName, gbA, w.reviewerA.user.id, w.adminA.user.id]) expect(res.text, "the list of B leaks nothing of A").not.toContain(secret);
    }
    const a = await listCampaignsRaw(w.adminA, "all");
    expect((a.json as { campaigns: { id: string }[] }).campaigns.map((x) => x.id)).not.toContain(campB);
    expect(a.text).not.toContain(gbB);
  }, 120_000);

  it("ROUTE RACE: two people add the same company to two different active campaigns at the same moment: exactly one adds it, the other is told it is taken and by which campaign, the database holds one active membership", async (ctx) => {
    if (!routes) return ctx.skip();
    const first = await createCampaign(w.reviewerA, w.name("race first"), "email");
    const second = await createCampaign(w.adminA, w.name("race second"), "both");
    for (let round = 1; round <= 3; round += 1) {
      const co = await w.company(w.orgA, `routerace${round}`);
      const [x, y] = await Promise.all([addToCampaignRaw(w.reviewerA, first.id, [co]), addToCampaignRaw(w.adminA, second.id, [co])]);
      expect([x.status, y.status], `round ${round}: both calls answer 200 (${x.text.slice(0, 120)} / ${y.text.slice(0, 120)})`).toEqual([200, 200]);
      const rx = CampaignAddResult.parse(x.json);
      const ry = CampaignAddResult.parse(y.json);
      expect(rx.added + ry.added, `round ${round}: exactly one of them added it`).toBe(1);
      const winner = rx.added === 1 ? first : second;
      const loser = rx.added === 1 ? ry : rx;
      expect(loser.skipped, `round ${round}: the loser is told it is taken, and by whom`).toEqual([{ company_id: co, reason: "in_other_campaign", campaign: { id: winner.id, name: winner.name, status: "ACTIVE" } }]);
      expect((await activeRows(co)).map((r) => r.campaign_id), `round ${round}: one active membership, in the winner`).toEqual([winner.id]);
    }
  }, 400_000);

  it("ROUTE RACE: an archive racing an add never leaves an ARCHIVED campaign with an active member; the add is 200 or the plain 409 (never a server error) and the archive is 200", async (ctx) => {
    if (!routes) return ctx.skip();
    const outcomes: string[] = [];
    // The add route reads before it writes, so the archive (a short path) won every round of the first live run (no delay: the add answered 409 five times). The archive now starts 0 to 900 ms later.
    const archiveDelays = [0, 200, 400, 600, 900];
    for (let round = 1; round <= archiveDelays.length; round += 1) {
      const k = await createCampaign(w.reviewerA, w.name(`race archive ${round}`), "email");
      const co = await w.company(w.orgA, `routearch${round}`);
      const [add, arch] = await Promise.all([addToCampaignRaw(w.reviewerA, k.id, [co]), pause(archiveDelays[round - 1]).then(() => patchCampaignRaw(w.adminA, k.id, { status: "ARCHIVED" }))]);
      expect(arch.status, `round ${round}: the archive answers 200 (${arch.text.slice(0, 160)})`).toBe(200);
      expect([200, 409], `round ${round}: the add answers 200 or 409, never 5xx (${add.text.slice(0, 160)})`).toContain(add.status);
      outcomes.push(`${add.status} (delay ${archiveDelays[round - 1]} ms)`);
      const status = (await w.h.readAdmin<{ status: string }>("campaigns", `select=status&id=eq.${k.id}`))[0].status;
      expect(status).toBe("ARCHIVED");
      expect(await w.h.readAdmin("campaign_companies", `select=id&campaign_id=eq.${k.id}&active=eq.true`), `round ${round}: no active member in an archived campaign`).toEqual([]);
      const members = await w.h.readAdmin("campaign_companies", `select=id&campaign_id=eq.${k.id}`);
      expect(members.length, `round ${round}: the member exists exactly when the add was accepted`).toBe(add.status === 200 && CampaignAddResult.parse(add.json).added === 1 ? 1 : 0);
      // the company is free either way
      const later = await createCampaign(w.reviewerA, w.name(`race later ${round}`), "email");
      expect((await addToCampaign(w.reviewerA, later.id, [co])).added, `round ${round}: the company joins another campaign`).toBe(1);
    }
    console.warn(`[rls-cr015-campaigns] archive racing add, add answers: ${outcomes.join(", ")}`);
  }, 400_000);
});
