/**
 * CR015-C02: the campaign's numbers and its link to the outreach list (CR-015 phase C; kickoff decisions 8, 9 and "Phase C design"; lib/contracts/campaign.ts and outreach.ts; FR-CMP-2,
 * FR-CMP-3, FR-OUT-1). WS-QA.
 *
 * Live, route level, against the development database and the phase C build (migrations 20261215070000 and 20261215090000 applied). One campaign goes through a whole story. Companies join,
 * get drafts, are approved and copied, marked as sent, answer, come due and leave; after EVERY moment the campaign's funnel (campaign detail for two roles, the list) is compared with
 * an INDEPENDENT count from the tables with the secret key (tests/support/cr015.ts, `expectedFunnel`: members from `campaign_companies`, status and drafts of those companies, messages by
 * `outreach_messages.campaign_id`; it never imports lib/domain) AND with the literal numbers written out below (a control on the oracle: tests/support/cr015-campaign-selftest.test.ts
 * replays this very story offline, so a wrong literal or a wrong oracle fails there first). Drafts are moved ONLY through the real routes where the route exists (approve, copy) and are
 * otherwise seeded through the guarded helpers (a first draft, an EXPORTED draft); messages are marked sent and given an outcome ONLY through the real routes.
 *
 * The story (members A to D are RESEARCHED, E is only IMPORTED, X is outside the campaign until the end):
 *   S0 empty campaign | S1 A..E added | S2 A has a draft ready, E a REJECTED draft | S3 A approved | S4 A copied (EXPORTED) | S5 B has an EXPORTED draft | S6 A marked as sent |
 *   S7 B marked as sent, follow-up today | S8 A REPLIED | S9 B MEETING | S10 D EXPORTED and marked as sent, follow-up today | S11 D NO_REPLY, then taken back | S12 B REMOVED (sent, with
 *   a meeting) | S13 X (sent earlier, outside any campaign) joins | S13c D has a second message with a follow-up today | S13d B moves to the second campaign and is sent again there |
 *   S14 the campaign is ARCHIVED.
 *
 * What is proved:
 *  (funnel)    every moment above: the numbers equal the oracle and the literals; every role sees the same; a removed company that was sent leaves `sent`, `replied`, `meetings` and
 *              `follow_ups_due` as they were while `companies` and the member steps drop; a company with two messages counts once in `sent`; an archived campaign keeps its numbers;
 *  (copy)      Mark as sent copies the company's ACTIVE campaign into `outreach_messages.campaign_id` (read back from the table); null for a company in none, one that left before, one whose
 *              campaign was archived before; the other campaign's id for a company that moved; a campaign named in the request body is never taken; a later removal, move or archive never
 *              rewrites a message already sent;
 *  (views)     `OutreachMessageView.campaign` (also in the outcome answer and in the draft's approval view) names the campaign the message was sent in, also after it was archived;
 *              `CompanyOutreach.campaign` names only the ACTIVE campaign the company is in now (null for none, null once its campaign is archived, present as null);
 *  (filter)    GET /api/outreach?campaign_id= limits the list to that campaign's messages, keeps `counts` whole-organization, combines with `filter`, every role may use it, a non-uuid is
 *              400, an unknown id is 404 (not audited), another organization's id is 404 with the SAME body, audited CROSS_ORG_ACCESS_DENIED in the caller's log only;
 *  (FR-CMP-3)  adding, removing, archiving and adding again start no research run, write no draft, mark nothing sent and change no company, draft, finding, score, run log or usage counter:
 *              a fingerprint of those tables is identical before and after, and no audit row other than CAMPAIGN_* appears.
 *
 * The test's "today" is the UTC day taken at the start; a run that crosses UTC midnight can show a follow-up date that has just become "earlier than today" (the same limit as CR015-B01).
 * Needs the app as a MOCK-AI production build of the phase C code (AI_PROVIDER=mock STOOL_ALLOW_DEV_PROVIDERS=1 RUN_DISPATCHER=inprocess). Skipped (never passed) until the credentials,
 * APP_BASE_URL and M5_READY=1 are set. WRITE-ONLY at the time of writing: not run (the migrations are not applied and port 3057 has no campaign routes yet).
 *
 * Test name -> requirement / test ID
 *   "CR015-C02 (funnel) S0 ... S14"   C15-C04   FR-CMP-2, kickoff decision 9 (numbers from the business tables)
 *   "CR015-C02 (copy) ... (views)"    C15-C05   kickoff decision 8 (the campaign copied at Mark as sent)
 *   "CR015-C02 (filter) ..."          C15-C05 / C15-S01   NFR-SEC-2 (the other organization's id)
 *   "CR015-C02 (FR-CMP-3) ..."        C15-C06   FR-CMP-3 (adding starts nothing)
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { CampaignView } from "../../lib/contracts/campaign";
import type { OutreachMessageView } from "../../lib/contracts/outreach";
import { expectApiError } from "../support/assertions";
import { announceSkip, appBase, live } from "../support/env";
import { createHarness, type Harness, type TestClient } from "../support/supabase";
import { approve, copyDraft, makeM5World, type M5World } from "../support/m5";
import {
  NO_SUCH_UUID, addToCampaign, allAuditRows, companyOutreach, companyOutreachRaw, cr015SkipReason, createCampaign, dbOutreach, dbOutreachById, expectNoStore, expectedFunnel, getCampaign,
  getDraftView, inBatches, listCampaigns, listOutreach, listOutreachInCampaign, listOutreachInCampaignRaw, markSent, markSentRaw, patchCampaign, removeFromCampaign, seedCompaniesBulk, seedDraftOn, seedExported,
  setOutcome, uniqueName, utcToday, worldFingerprint, type ExpectedFunnel, type SeededCompany,
} from "../support/cr015";

const skip = cr015SkipReason(true);
announceSkip("CR015-C02", skip);

const T = 300_000;
type Key = "A" | "B" | "C" | "D" | "E" | "X";
const sorted = (a: readonly string[]): string[] => [...a].sort();
const ref = (c: Pick<CampaignView, "id" | "name">, status: "ACTIVE" | "ARCHIVED" = "ACTIVE") => ({ id: c.id, name: c.name, status });

describe.skipIf(!!skip)("CR015-C02: the campaign's numbers and its link to the outreach list", () => {
  let h: Harness;
  let w: M5World;
  let other: M5World;
  let today: string;
  let camp: CampaignView;
  let camp2: CampaignView;
  const co = {} as Record<Key, SeededCompany>;
  const draft: Partial<Record<Key, string>> = {};
  const msg: Partial<Record<Key | "B2" | "D2" | "X", OutreachMessageView>> = {};

  const roles = (): [string, TestClient][] => [["admin", w.admin], ["reviewer", w.reviewer], ["researcher", w.researcher]];
  const id = (k: Key): string => co[k].id;
  const draftOf = (k: Key): string => draft[k] as string;
  const messageOf = (k: Key | "B2" | "D2"): OutreachMessageView => msg[k] as OutreachMessageView;
  const crossOrgRows = async (orgId: string) => h.auditEvents(orgId, "CROSS_ORG_ACCESS_DENIED");

  /** The funnel after a moment: the oracle from the tables, the literal numbers, the detail (two roles) and the list. */
  const funnelIs = async (label: string, literal: Partial<ExpectedFunnel>, campaignId = camp.id): Promise<void> => {
    const want: ExpectedFunnel = { companies: 0, researched: 0, draft_ready: 0, approved: 0, sent: 0, replied: 0, meetings: 0, follow_ups_due: 0, ...literal };
    expect(await expectedFunnel(h, w.org.id, campaignId, today), `${label}: the independent count from the tables`).toEqual(want);
    for (const [role, c] of [["reviewer", w.reviewer], ["researcher", w.researcher]] as [string, TestClient][]) {
      expect((await getCampaign(c, campaignId)).campaign.funnel, `${label}: the detail shows it (${role})`).toEqual(want);
    }
    expect((await listCampaigns(w.admin, "all")).campaigns.find((x) => x.id === campaignId)?.funnel, `${label}: the list shows it`).toEqual(want);
  };
  const rowOf = async (k: Key, campaignId = camp.id) => (await getCampaign(w.reviewer, campaignId)).companies.find((r) => r.company_id === id(k));

  beforeAll(async () => {
    h = createHarness(live!, { appBase });
    w = await makeM5World(h, "c15c02", { offer: false });
    other = await makeM5World(h, "c15c02b", { offer: false });
    today = utcToday();
  }, 600_000);
  afterAll(async () => { await h?.cleanup(); }, 300_000);

  // ---------------------------------------------------------------------------------------------------------------------
  it("CR015-C02 (funnel) S0: an empty campaign has all-zero numbers (oracle, detail, list); the companies are seeded and nothing is sent yet", async () => {
    const four = await seedCompaniesBulk(w, 4, { tag: "C02 Member" });
    const [imported] = await seedCompaniesBulk(w, 1, { tag: "C02 Imported", status: "IMPORTED" });
    const [outsider] = await seedCompaniesBulk(w, 1, { tag: "C02 Outsider" });
    [co.A, co.B, co.C, co.D] = four;
    co.E = imported;
    co.X = outsider;
    camp = await createCampaign(w.reviewer, uniqueName("C02 Funnel"), "both");
    camp2 = await createCampaign(w.reviewer, uniqueName("C02 Second"), "email");
    await funnelIs("S0", {});
    expect(await dbOutreach(h, w.org.id), "no message yet").toEqual([]);
  }, T);

  it("CR015-C02 (funnel) S1: A to E are added: 5 companies, 4 researched (E is only imported)", async () => {
    const r = await addToCampaign(w.reviewer, camp.id, [id("A"), id("B"), id("C"), id("D"), id("E")]);
    expect(r).toMatchObject({ added: 5, already_in_campaign: 0, skipped: [] });
    await funnelIs("S1", { companies: 5, researched: 4 });
    expect(await rowOf("E")).toMatchObject({ status: "IMPORTED", draft_state: null, sent: false, outcome: null });
  }, T);

  it("CR015-C02 (funnel) S2: A has a draft ready, E (imported) has a REJECTED draft: researched 5 (a draft in any state counts), draft ready 1 (a rejected draft does not)", async () => {
    draft.A = await seedDraftOn(w, id("A"), { state: "DRAFT_READY" });
    draft.E = await seedDraftOn(w, id("E"), { state: "REJECTED" });
    await funnelIs("S2", { companies: 5, researched: 5, draft_ready: 1 });
    expect(await rowOf("A")).toMatchObject({ draft_state: "DRAFT_READY" });
    expect(await rowOf("E")).toMatchObject({ draft_state: "REJECTED" });
  }, T);

  it("CR015-C02 (funnel) S3 and S4: A is approved through the route (approved 1), then copied through the route (EXPORTED): the numbers stay", async () => {
    expect((await approve(w.reviewer, draftOf("A"))).state).toBe("APPROVED");
    await funnelIs("S3 approved", { companies: 5, researched: 5, draft_ready: 1, approved: 1 });
    expect(await rowOf("A")).toMatchObject({ draft_state: "APPROVED" });
    expect((await copyDraft(w.reviewer, draftOf("A"), "email")).draft.state).toBe("EXPORTED");
    await funnelIs("S4 exported", { companies: 5, researched: 5, draft_ready: 1, approved: 1 });
    expect(await rowOf("A")).toMatchObject({ draft_state: "EXPORTED" });
  }, T);

  it("CR015-C02 (funnel) S5: B has an EXPORTED draft: draft ready 2, approved 2", async () => {
    draft.B = await seedDraftOn(w, id("B"), { state: "EXPORTED" });
    await funnelIs("S5", { companies: 5, researched: 5, draft_ready: 2, approved: 2 });
  }, T);

  it("CR015-C02 (funnel) S6 and S7: A and B are marked as sent from inside the campaign: each message carries the campaign (table and answer); sent 1, then 2; B's follow-up date (today) is due", async () => {
    msg.A = await markSent(w.reviewer, draftOf("A"), { channel: "email" });
    expect(msg.A.campaign, "the answer names the campaign").toEqual(ref(camp));
    expect((await dbOutreachById(h, w.org.id, msg.A.id)).campaign_id, "the table holds it").toBe(camp.id);
    await funnelIs("S6 A sent", { companies: 5, researched: 5, draft_ready: 2, approved: 2, sent: 1 });
    expect(await rowOf("A")).toMatchObject({ sent: true, outcome: null });
    msg.B = await markSent(w.reviewer, draftOf("B"), { channel: "linkedin", follow_up_on: today });
    expect(msg.B.campaign).toEqual(ref(camp));
    expect((await dbOutreachById(h, w.org.id, msg.B.id)).campaign_id).toBe(camp.id);
    await funnelIs("S7 B sent, follow-up today", { companies: 5, researched: 5, draft_ready: 2, approved: 2, sent: 2, follow_ups_due: 1 });
  }, T);

  it("CR015-C02 (funnel) S8 and S9: A REPLIED (replied 1), B MEETING (replied 2, meetings 1, B's follow-up is no longer due); the outcome answers still name the campaign", async () => {
    msg.A = await setOutcome(w.reviewer, messageOf("A").id, "REPLIED");
    expect(msg.A.campaign).toEqual(ref(camp));
    await funnelIs("S8 A replied", { companies: 5, researched: 5, draft_ready: 2, approved: 2, sent: 2, replied: 1, follow_ups_due: 1 });
    expect(await rowOf("A")).toMatchObject({ sent: true, outcome: "REPLIED" });
    msg.B = await setOutcome(w.reviewer, messageOf("B").id, "MEETING");
    expect(msg.B.campaign).toEqual(ref(camp));
    await funnelIs("S9 B meeting", { companies: 5, researched: 5, draft_ready: 2, approved: 2, sent: 2, replied: 2, meetings: 1 });
    expect(await rowOf("B")).toMatchObject({ sent: true, outcome: "MEETING" });
  }, T);

  it("CR015-C02 (funnel) S10 and S11: D is marked as sent with a follow-up today (sent 3, due 1); an outcome of NO_REPLY ends 'due' (0) and taking it back brings it back (1)", async () => {
    draft.D = await seedDraftOn(w, id("D"), { state: "EXPORTED" });
    msg.D = await markSent(w.reviewer, draftOf("D"), { channel: "email", follow_up_on: today });
    expect(msg.D.campaign).toEqual(ref(camp));
    await funnelIs("S10 D sent, follow-up today", { companies: 5, researched: 5, draft_ready: 3, approved: 3, sent: 3, replied: 2, meetings: 1, follow_ups_due: 1 });
    await setOutcome(w.reviewer, messageOf("D").id, "NO_REPLY");
    await funnelIs("S11a NO_REPLY", { companies: 5, researched: 5, draft_ready: 3, approved: 3, sent: 3, replied: 2, meetings: 1, follow_ups_due: 0 });
    await setOutcome(w.reviewer, messageOf("D").id, null);
    await funnelIs("S11b taken back", { companies: 5, researched: 5, draft_ready: 3, approved: 3, sent: 3, replied: 2, meetings: 1, follow_ups_due: 1 });
  }, T);

  it("CR015-C02 (funnel) S12: B (sent, with a meeting) is REMOVED: sent, replied, meetings and follow-ups due stay as they were, companies and the member steps drop; the message keeps its campaign and stays in the campaign's outreach list", async () => {
    const v = await removeFromCampaign(w.reviewer, camp.id, id("B"));
    expect(v.funnel.companies).toBe(4);
    await funnelIs("S12 B removed", { companies: 4, researched: 4, draft_ready: 2, approved: 2, sent: 3, replied: 2, meetings: 1, follow_ups_due: 1 });
    const row = await dbOutreachById(h, w.org.id, messageOf("B").id);
    expect(row.campaign_id, "what was sent is not rewritten").toBe(camp.id);
    expect(row.outcome).toBe("MEETING");
    const inCampaign = await listOutreachInCampaign(w.reviewer, camp.id);
    expect(sorted(inCampaign.items.map((i) => i.id)), "B's message is still the campaign's").toEqual(sorted([messageOf("A").id, messageOf("B").id, messageOf("D").id]));
    expect((await getCampaign(w.reviewer, camp.id)).companies.some((r) => r.company_id === id("B")), "B is no longer a member").toBe(false);
  }, T);

  it("CR015-C02 (funnel) S13: X was marked sent while in NO campaign (campaign null, table null) and then joins: it counts as a member (researched, draft ready, approved) but its message is not the campaign's (sent stays 3)", async () => {
    draft.X = await seedDraftOn(w, id("X"), { state: "EXPORTED" });
    msg.X = await markSent(w.reviewer, draftOf("X"), { channel: "email" });
    expect(msg.X.campaign, "a company in no campaign is marked with none").toBeNull();
    expect((await dbOutreachById(h, w.org.id, msg.X.id)).campaign_id).toBeNull();
    await funnelIs("S13 before X joins", { companies: 4, researched: 4, draft_ready: 2, approved: 2, sent: 3, replied: 2, meetings: 1, follow_ups_due: 1 });
    expect(await addToCampaign(w.reviewer, camp.id, [id("X")])).toMatchObject({ added: 1, skipped: [] });
    await funnelIs("S13 X joined", { companies: 5, researched: 5, draft_ready: 3, approved: 3, sent: 3, replied: 2, meetings: 1, follow_ups_due: 1 });
    expect((await dbOutreachById(h, w.org.id, msg.X.id)).campaign_id, "joining does not rewrite the old message").toBeNull();
  }, T);

  it("CR015-C02 (funnel) S13c: D gets a second message with a follow-up today: still ONE company in sent (the funnel counts companies), but TWO follow-ups due (it counts messages)", async () => {
    const secondDraft = await seedDraftOn(w, id("D"), { state: "EXPORTED", version: 2 });
    msg.D2 = await markSent(w.reviewer, secondDraft, { channel: "linkedin", follow_up_on: today });
    expect(msg.D2.campaign).toEqual(ref(camp));
    expect((await dbOutreach(h, w.org.id, `&campaign_id=eq.${camp.id}&company_id=eq.${id("D")}`)).length, "two rows of D carry the campaign").toBe(2);
    await funnelIs("S13c D twice", { companies: 5, researched: 5, draft_ready: 3, approved: 3, sent: 3, replied: 2, meetings: 1, follow_ups_due: 2 });
  }, T);

  it("CR015-C02 (funnel, views) S13d: B joins the second campaign and is marked sent again there: the first campaign is unchanged, the second counts its own message only; the company page names the ACTIVE campaign now and each message its own", async () => {
    expect(await addToCampaign(w.reviewer, camp2.id, [id("B")]), "B is free after its removal").toMatchObject({ added: 1, skipped: [] });
    const second = await seedDraftOn(w, id("B"), { state: "EXPORTED", version: 2 });
    msg.B2 = await markSent(w.reviewer, second, { channel: "email" });
    expect(msg.B2.campaign, "the message names the campaign the company is in now").toEqual(ref(camp2));
    expect((await dbOutreachById(h, w.org.id, msg.B2.id)).campaign_id).toBe(camp2.id);
    expect((await dbOutreachById(h, w.org.id, messageOf("B").id)).campaign_id, "the first message keeps the first campaign").toBe(camp.id);
    await funnelIs("S13d first campaign unchanged", { companies: 5, researched: 5, draft_ready: 3, approved: 3, sent: 3, replied: 2, meetings: 1, follow_ups_due: 2 });
    await funnelIs("S13d second campaign", { companies: 1, researched: 1, draft_ready: 1, approved: 1, sent: 1 }, camp2.id);
    const page = await companyOutreach(w.reviewer, id("B"));
    expect(page.campaign, "the company page names the ACTIVE campaign the company is in now").toEqual(ref(camp2));
    expect(page.messages.find((m) => m.id === messageOf("B").id)?.campaign, "the old message names the first").toEqual(ref(camp));
    expect(page.messages.find((m) => m.id === messageOf("B2").id)?.campaign, "the new message names the second").toEqual(ref(camp2));
    const a = await companyOutreach(w.researcher, id("A"));
    expect(a.campaign, "A is in the first campaign (a member, every role reads the page)").toEqual(ref(camp));
    expect((await companyOutreach(w.reviewer, id("C"))).campaign, "C is a member with no message").toEqual(ref(camp));
    const [loose] = await seedCompaniesBulk(w, 1, { tag: "C02 Loose" });
    const res = await companyOutreachRaw(w.reviewer, loose.id);
    expect(res.status).toBe(200);
    expect((res.json as Record<string, unknown>).campaign, "a company in no campaign: the field is there and null").toBeNull();
  }, T);

  it("CR015-C02 (funnel) S14: the campaign is ARCHIVED: the numbers stay; the messages keep their campaign (named as ARCHIVED); the company page of a member no longer names it; the members and their rows are kept", async () => {
    const before = await dbOutreach(h, w.org.id);
    const v = await patchCampaign(w.reviewer, camp.id, { status: "ARCHIVED" });
    expect(v.status).toBe("ARCHIVED");
    await funnelIs("S14 archived", { companies: 5, researched: 5, draft_ready: 3, approved: 3, sent: 3, replied: 2, meetings: 1, follow_ups_due: 2 });
    expect(await dbOutreach(h, w.org.id), "no sent message was rewritten").toEqual(before);
    for (const k of ["A", "B", "D"] as const) expect((await dbOutreachById(h, w.org.id, messageOf(k).id)).campaign_id).toBe(camp.id);
    const list = await listOutreachInCampaign(w.reviewer, camp.id);
    for (const item of list.items) expect(item.campaign, "the message names the archived campaign").toEqual(ref(camp, "ARCHIVED"));
    expect(sorted(list.items.map((i) => i.id)), "still A, B, D (D with two messages: three companies, four messages)").toEqual(sorted([messageOf("A").id, messageOf("B").id, messageOf("D").id, messageOf("D2").id]));
    const view = await getDraftView(w.reviewer, draftOf("A"));
    expect(view.outreach?.sent?.campaign, "the approval view of the draft shows it").toEqual(ref(camp, "ARCHIVED"));
    expect((await companyOutreach(w.reviewer, id("A"))).campaign, "the company is free: no ACTIVE campaign").toBeNull();
    expect((await companyOutreach(w.reviewer, id("B"))).campaign, "B is still in the second campaign").toEqual(ref(camp2));
    const rows = await getCampaign(w.reviewer, camp.id);
    expect(sorted(rows.companies.map((r) => r.company_id)), "the archived campaign keeps its members").toEqual(sorted([id("A"), id("C"), id("D"), id("E"), id("X")]));
    expect(rows.companies.find((r) => r.company_id === id("A"))).toMatchObject({ sent: true, outcome: "REPLIED" });
    expect(rows.campaign.can_manage).toBe(false);
  }, T);

  // ---------------------------------------------------------------------------------------------------------------------
  it("CR015-C02 (copy): Mark as sent copies the ACTIVE campaign: none for a company in none, for one that left before, for one whose campaign was archived before; the other campaign for one that moved; the request cannot choose it", async () => {
    const scenarios = await inBatches(["moved", "left", "archived", "chosen"], (tag) => seedExported(w, { name: uniqueName(`C02 Copy ${tag}`) }));
    const [moved, left, archived, chosen] = scenarios;
    const first = await createCampaign(w.reviewer, uniqueName("C02 Copy first"), "email");
    const second = await createCampaign(w.reviewer, uniqueName("C02 Copy second"), "email");
    const third = await createCampaign(w.reviewer, uniqueName("C02 Copy third"), "email");
    await addToCampaign(w.reviewer, first.id, [moved.companyId, left.companyId]);
    await removeFromCampaign(w.reviewer, first.id, moved.companyId);
    await addToCampaign(w.reviewer, second.id, [moved.companyId]);
    await removeFromCampaign(w.reviewer, first.id, left.companyId);
    await addToCampaign(w.reviewer, third.id, [archived.companyId]);
    await patchCampaign(w.reviewer, third.id, { status: "ARCHIVED" });
    const sentMoved = await markSent(w.reviewer, moved.draftId!, { channel: "email" });
    const sentLeft = await markSent(w.reviewer, left.draftId!, { channel: "email" });
    const sentArchived = await markSent(w.reviewer, archived.draftId!, { channel: "email" });
    expect(sentMoved.campaign, "moved: the campaign it is in now").toEqual(ref(second));
    expect(sentLeft.campaign, "left before: none").toBeNull();
    expect(sentArchived.campaign, "its campaign was archived before: none").toBeNull();
    expect((await dbOutreachById(h, w.org.id, sentMoved.id)).campaign_id).toBe(second.id);
    expect((await dbOutreachById(h, w.org.id, sentLeft.id)).campaign_id).toBeNull();
    expect((await dbOutreachById(h, w.org.id, sentArchived.id)).campaign_id).toBeNull();
    // a campaign named in the body is never taken: the request is refused or the field is ignored, and the company's own state decides
    const res = await markSentRaw(w.reviewer, chosen.draftId!, { channel: "email", campaign_id: first.id });
    expect([201, 400], `a campaign in the body is refused (400) or ignored (201): HTTP ${res.status} ${res.text.slice(0, 160)}`).toContain(res.status);
    if (res.status === 201) {
      const made = (await dbOutreach(h, w.org.id, `&company_id=eq.${chosen.companyId}`))[0];
      expect(made.campaign_id, "the body did not choose the campaign").toBeNull();
    } else {
      expect(await dbOutreach(h, w.org.id, `&company_id=eq.${chosen.companyId}`), "nothing was written").toEqual([]);
    }
    // later moves never rewrite: the first company moves again, the message stays
    await removeFromCampaign(w.reviewer, second.id, moved.companyId);
    await addToCampaign(w.reviewer, first.id, [moved.companyId]);
    expect((await dbOutreachById(h, w.org.id, sentMoved.id)).campaign_id, "the message keeps the campaign it was sent in").toBe(second.id);
  }, 600_000);

  // ---------------------------------------------------------------------------------------------------------------------
  it("CR015-C02 (filter): GET /api/outreach?campaign_id= lists only that campaign's messages, keeps the counts for the whole organization, combines with the filter, and every role may use it", async () => {
    const all = await listOutreachInCampaign(w.reviewer, camp.id);
    const everything = await dbOutreach(h, w.org.id);
    const mine = everything.filter((m) => m.campaign_id === camp.id);
    expect(sorted(all.items.map((i) => i.id)), "exactly the messages whose campaign_id is the campaign").toEqual(sorted(mine.map((m) => m.id)));
    expect(all.items.some((i) => i.id === messageOf("X").id), "X's message (sent outside any campaign) is not there").toBe(false);
    expect(all.items.some((i) => i.id === messageOf("B2").id), "the second campaign's message is not there").toBe(false);
    const unfiltered = await listOutreach(w.reviewer);
    expect(all.counts, "the counts are the whole organization's, not the campaign's").toEqual(unfiltered.counts);
    expect(all.counts.all).toBe(everything.length);
    expect(everything.length, "more messages exist than the campaign's").toBeGreaterThan(mine.length);
    for (const [role, c] of roles()) {
      const l = await listOutreachInCampaign(c, camp.id);
      expect(sorted(l.items.map((i) => i.id)), role).toEqual(sorted(mine.map((m) => m.id)));
    }
    const due = await listOutreachInCampaign(w.reviewer, camp.id, "due");
    expect(sorted(due.items.map((i) => i.id)), "due: D's two messages (today, no outcome)").toEqual(sorted([messageOf("D").id, messageOf("D2").id]));
    const noOutcome = await listOutreachInCampaign(w.reviewer, camp.id, "no_outcome");
    expect(sorted(noOutcome.items.map((i) => i.id)), "no outcome: D's two messages").toEqual(sorted([messageOf("D").id, messageOf("D2").id]));
    const second = await listOutreachInCampaign(w.reviewer, camp2.id);
    expect(second.items.map((i) => i.id), "the second campaign").toEqual([messageOf("B2").id]);
    expect(second.items[0].campaign).toEqual(ref(camp2));
    const empty = await createCampaign(w.reviewer, uniqueName("C02 Empty"), "email");
    const none = await listOutreachInCampaign(w.reviewer, empty.id);
    expect(none.items, "a campaign with no message").toEqual([]);
    expect(none.counts, "the counts are still the whole organization's").toEqual(all.counts);
  }, T);

  it("CR015-C02 (filter, 400 and 404): a value that is not an id is 400; an unknown id is 404 and not audited; another organization's campaign id is 404 with the SAME body, audited CROSS_ORG_ACCESS_DENIED in the caller's log only", async () => {
    const theirs = await createCampaign(other.reviewer, uniqueName("C02 Theirs"), "email");
    const crossBefore = (await crossOrgRows(w.org.id)).length;
    const bad = await listOutreachInCampaignRaw(w.reviewer, "not-an-id");
    expectApiError(bad, 400, "VALIDATION_FAILED");
    expectNoStore(bad, "bad campaign id");
    const unknown = await listOutreachInCampaignRaw(w.reviewer, NO_SUCH_UUID);
    expectApiError(unknown, 404, "NOT_FOUND");
    expectNoStore(unknown, "unknown campaign id");
    expect((await crossOrgRows(w.org.id)).length, "an unknown id is not audited").toBe(crossBefore);
    const foreign = await listOutreachInCampaignRaw(w.reviewer, theirs.id);
    expect(foreign.status).toBe(404);
    expect(foreign.text, "the same body as for an unknown id (existence is not revealed)").toBe(unknown.text);
    expectNoStore(foreign, "other organization's campaign id");
    const rows = (await crossOrgRows(w.org.id)).slice(crossBefore);
    expect(rows, "exactly one audit row for the attempt").toHaveLength(1);
    expect(rows[0]).toMatchObject({ actor: w.reviewer.user.id, target_type: "campaign", target_id: theirs.id });
    expect((await crossOrgRows(other.org.id)).filter((r) => r.actor === w.reviewer.user.id || r.target_id === theirs.id), "nothing in the other organization's log").toEqual([]);
    // the same with a filter, and for another role
    const withFilter = await w.admin.app("GET", `/api/outreach?campaign_id=${theirs.id}&filter=due`);
    expect(withFilter.status).toBe(404);
    expect(withFilter.text).toBe(unknown.text);
    const asResearcher = await w.researcher.app("GET", `/api/outreach?campaign_id=${theirs.id}`);
    expect(asResearcher.status, "a Researcher reads, so a foreign id is 404 for the Researcher too").toBe(404);
    expect((await crossOrgRows(w.org.id)).length, "each attempt is audited once").toBe(crossBefore + 3);
    // the other organization sees its own campaign's (empty) list, and none of ours
    expect((await listOutreachInCampaign(other.admin, theirs.id)).items).toEqual([]);
    const ours = await other.admin.app("GET", `/api/outreach?campaign_id=${camp.id}`);
    expect(ours.status).toBe(404);
    expect(ours.text).toBe(unknown.text);
  }, T);

  // ---------------------------------------------------------------------------------------------------------------------
  it("CR015-C02 (FR-CMP-3): adding, removing, archiving and adding again start no research run, write no draft, mark nothing sent and change no company, draft, finding, score, run log or usage counter; only CAMPAIGN_* audit rows appear", async () => {
    const plain = await seedCompaniesBulk(w, 4, { tag: "C02 Quiet" });
    const [imported] = await seedCompaniesBulk(w, 1, { tag: "C02 Quiet imported", status: "IMPORTED" });
    const [ready] = await seedCompaniesBulk(w, 1, { tag: "C02 Quiet ready" });
    const [approved] = await seedCompaniesBulk(w, 1, { tag: "C02 Quiet approved" });
    await seedDraftOn(w, ready.id, { state: "DRAFT_READY" });
    await seedDraftOn(w, approved.id, { state: "APPROVED" });
    const members = [...plain, imported, ready, approved];
    const q1 = await createCampaign(w.reviewer, uniqueName("C02 Quiet one"), "email");
    const q2 = await createCampaign(w.reviewer, uniqueName("C02 Quiet two"), "both");
    const startedBefore = await worldFingerprint(h, w.org.id);
    const nonCampaign = async (): Promise<number[]> => (await allAuditRows(h, w.org.id)).filter((r) => !r.action.startsWith("CAMPAIGN_")).map((r) => r.id);
    const auditBefore = await nonCampaign();
    expect(startedBefore.research_runs.rows, "the world has no research run to begin with").toBe(0);
    expect(startedBefore.drafts.rows, "and holds the drafts of the earlier cases").toBeGreaterThan(0);
    const same = async (label: string): Promise<void> => {
      expect(await worldFingerprint(h, w.org.id), `${label}: companies, drafts, findings, scores, runs, run log, usage counters and messages are as they were`).toEqual(startedBefore);
      expect(await nonCampaign(), `${label}: no audit row other than CAMPAIGN_*`).toEqual(auditBefore);
    };
    expect(await addToCampaign(w.reviewer, q1.id, members.map((m) => m.id))).toMatchObject({ added: 7, skipped: [] });
    await same("after adding seven companies (one imported, two with drafts)");
    await removeFromCampaign(w.reviewer, q1.id, plain[0].id);
    await same("after a removal");
    expect(await addToCampaign(w.reviewer, q2.id, [plain[0].id, plain[1].id])).toMatchObject({ added: 1, skipped: [{ company_id: plain[1].id, reason: "in_other_campaign" }] });
    await same("after a move and a refusal");
    await patchCampaign(w.reviewer, q1.id, { status: "ARCHIVED" });
    await same("after archiving");
    expect(await addToCampaign(w.admin, q2.id, [plain[2].id, imported.id])).toMatchObject({ added: 2 });
    await same("after adding again");
    const detail = await getCampaign(w.reviewer, q2.id);
    expect(detail.companies.find((r) => r.company_id === imported.id), "the imported company is still only imported").toMatchObject({ status: "IMPORTED", draft_state: null });
    expect(await dbOutreach(h, w.org.id, `&company_id=in.(${members.map((m) => m.id).join(",")})`), "nothing was marked sent").toEqual([]);
  }, T);

  it("CR015-C02 (isolation): the other organization's campaigns and messages are not in this organization's numbers, and this one's campaign activity left the other organization's tables untouched", async () => {
    const theirs = await listCampaigns(other.admin, "all");
    expect(theirs.campaigns.every((c) => ![camp.id, camp2.id].includes(c.id))).toBe(true);
    for (const c of theirs.campaigns) expect(c.funnel, "the other organization's campaign holds nothing of ours").toEqual({ companies: 0, researched: 0, draft_ready: 0, approved: 0, sent: 0, replied: 0, meetings: 0, follow_ups_due: 0 });
    expect(await dbOutreach(h, other.org.id), "no message in the other organization").toEqual([]);
    const ours = (await listCampaigns(w.admin, "all")).campaigns.map((c) => c.id);
    for (const c of theirs.campaigns) expect(ours.includes(c.id), "never listed here").toBe(false);
  }, T);
});

