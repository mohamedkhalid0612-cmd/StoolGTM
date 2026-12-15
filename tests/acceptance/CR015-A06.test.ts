/**
 * CR015-A06: Home numbers equal the counts computed from the tables (CR-015 phase A; FR-DSH-1; kickoff decision 10; milestone-05b-outreach C15-A06).
 * GET /api/dashboard/summary carries `outreach`: leads_total, contacted, replied (REPLIED or MEETING), meetings, follow_ups_due. Every number is compared with a count made
 * HERE from the tables (companies and outreach_messages, read with the secret key, rules written out in tests/support/cr015.ts, never the product's own functions). A company
 * counts once however many messages it has; a company on hold is still a lead; suppressed and existing-client companies are not; a follow-up is due only with no outcome. The
 * numbers follow the tables when a row changes, also when the change leaves no audit row (so they are not read from the audit log), and each organization sees its own only.
 *
 * Live, route level (mock-AI production build, M5_READY=1, the CR-015 migrations applied).
 *
 * Test name -> requirement / test ID
 *   "CR015-A06: ..."   C15-A06   FR-DSH-1, CR-012 decision 3 (business tables, not the audit log)
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { announceSkip, appBase, live } from "../support/env";
import { createHarness, type Harness } from "../support/supabase";
import { makeM5World, seedCompany, seedHold, type M5World, type Scenario } from "../support/m5";
import {
  addDaysIso, cr015SkipReason, dbOutreachById, inBatches, expectedNumbers, getSummary, markSent, replyRateOf, seedExported, seedExportedOn, setCompanyStatus, setOutcome, summaryRaw, utcToday,
  type ExpectedNumbers,
} from "../support/cr015";
import { replyRate } from "../../lib/contracts/outreach";

const skip = cr015SkipReason(true);
announceSkip("CR015-A06", skip);

describe.skipIf(!!skip)("CR015-A06: the Home numbers equal the counts computed from the tables", () => {
  let h: Harness;
  let w: M5World;
  let other: M5World;
  let today: string;
  /** message ids and company ids by letter */
  const msg: Record<string, string> = {};
  const co: Record<string, string> = {};

  const summaryNumbers = async (c = w.reviewer) => (await getSummary(c)).outreach;
  /** The summary equals the tables, and (as a control on the oracle itself) the literal numbers the case expects. */
  const expectSummary = async (org: M5World, literal: ExpectedNumbers, label: string, c = org.reviewer) => {
    const fromTables = await expectedNumbers(h, org.org.id);
    expect(fromTables, `${label}: the oracle counts what the case built`).toEqual(literal);
    expect(await summaryNumbers(c), `${label}: the summary equals the tables`).toEqual(fromTables);
  };

  beforeAll(async () => {
    h = createHarness(live!, { appBase });
    w = await makeM5World(h, "c15a06", { offer: false });
    other = await makeM5World(h, "c15a06b", { offer: false });
    today = utcToday();
    // Seven companies with an exported draft are seeded three at a time; the F, G, H, I, J companies need no draft.
    const names = ["A replied", "B meeting", "C no reply", "D waiting", "E waiting later", "K two messages", "L suppressed later"];
    const seeded: Scenario[] = await inBatches(names, (n) => seedExported(w, { name: n }));
    names.forEach((n, i) => { co[n[0]] = seeded[i].companyId; });
    const f = await seedCompany(w, { name: "F not contacted" });
    const g = await seedCompany(w, { name: "G suppressed", status: "SUPPRESSED" });
    const hh = await seedCompany(w, { name: "H client", status: "BLOCKED_EXISTING_CLIENT" });
    const i = await seedCompany(w, { name: "I on hold" });
    const j = await seedCompany(w, { name: "J imported", status: "IMPORTED" });
    Object.assign(co, { F: f.id, G: g.id, H: hh.id, I: i.id, J: j.id });
    await seedHold(w, i.id, "QA hold for CR015-A06"); // a company on hold is still a lead
    const draftOf = (letter: string) => seeded[names.findIndex((n) => n[0] === letter)].draftId!;
    // a second exported draft for K, so that one company has two sent messages
    const k2 = await seedExportedOn(w, co.K, 2);
    // marks (Reviewer), then outcomes
    msg.A = (await markSent(w.reviewer, draftOf("A"), { channel: "email" })).id;
    msg.B = (await markSent(w.reviewer, draftOf("B"), { channel: "linkedin" })).id;
    msg.C = (await markSent(w.reviewer, draftOf("C"), { channel: "email", follow_up_on: today })).id;
    msg.D = (await markSent(w.reviewer, draftOf("D"), { channel: "email", follow_up_on: today })).id;
    msg.E = (await markSent(w.reviewer, draftOf("E"), { channel: "email", follow_up_on: addDaysIso(today, 4) })).id;
    msg.K1 = (await markSent(w.reviewer, draftOf("K"), { channel: "email" })).id;
    msg.K2 = (await markSent(w.reviewer, k2, { channel: "linkedin" })).id;
    msg.L = (await markSent(w.reviewer, draftOf("L"), { channel: "email" })).id;
    await setOutcome(w.reviewer, msg.A, "REPLIED");
    await setOutcome(w.reviewer, msg.B, "MEETING");
    await setOutcome(w.reviewer, msg.C, "NO_REPLY"); // C keeps its date but has an outcome: not due
    await setOutcome(w.reviewer, msg.K1, "REPLIED");
    await setOutcome(w.reviewer, msg.K2, "MEETING");
    await setCompanyStatus(w, co.L, "SUPPRESSED"); // suppressed AFTER it was contacted: not a lead, still contacted
  }, 600_000);
  afterAll(async () => { await h?.cleanup(); }, 240_000);

  it("CR015-A06: leads, contacted, replied (a meeting is a reply), meetings and follow-ups due equal the counts from the tables; a company counts once", async () => {
    // 12 companies; G, H and L are not leads; F, I (on hold) and J (imported) are leads that were not contacted
    // contacted: A B C D E K L = 7; replied (REPLIED or MEETING): A B K = 3; meetings: B K = 2; due: D = 1 (C has an outcome, E is later)
    await expectSummary(w, { leads_total: 9, contacted: 7, replied: 3, meetings: 2, follow_ups_due: 1 }, "the case");
    const s = await getSummary(w.reviewer);
    expect(s.companies_total).toBe(12);
    const n = s.outreach!;
    expect(n.contacted, "K has two messages and counts once").toBe(7);
    expect(replyRate(n), "the reply rate is replied divided by contacted").toBe(replyRateOf(n));
    expect(replyRateOf(n)).toBe(42.9);
    expect(n.follow_ups_due, "a follow-up is due only while it has no outcome").toBe(1);
    // the answer is plain numbers: nothing about a person or a message
    const res = await summaryRaw(w.reviewer);
    expect(res.text).not.toMatch(/sent_by|outcome_by|\"subject\"|segments/);
  }, 300_000);

  it("CR015-A06: every role reads the same numbers", async () => {
    const expected = await expectedNumbers(h, w.org.id);
    for (const c of [w.admin, w.reviewer, w.researcher, w.both]) expect(await summaryNumbers(c), c.user.roles.join("+")).toEqual(expected);
  }, 120_000);

  it("CR015-A06: the numbers follow the tables when they change: an outcome cleared, an outcome that ends a follow-up, a company suppressed later", async () => {
    // B's meeting is cleared: B stays contacted but no longer replied; K still has a meeting
    await setOutcome(w.reviewer, msg.B, null);
    await expectSummary(w, { leads_total: 9, contacted: 7, replied: 2, meetings: 1, follow_ups_due: 1 }, "B cleared");
    // D bounces: it no longer waits for an outcome
    await setOutcome(w.reviewer, msg.D, "BOUNCED");
    await expectSummary(w, { leads_total: 9, contacted: 7, replied: 2, meetings: 1, follow_ups_due: 0 }, "D bounced");
    // D's company is suppressed afterwards: one lead fewer, still contacted
    await setCompanyStatus(w, co.D, "SUPPRESSED");
    await expectSummary(w, { leads_total: 8, contacted: 7, replied: 2, meetings: 1, follow_ups_due: 0 }, "D suppressed");
    // the hold on I is released by a person: still a lead, nothing else moves
    const rel = await w.admin.app("DELETE", `/api/companies/${co.I}/hold`);
    expect(rel.status, rel.text.slice(0, 160)).toBe(200);
    await expectSummary(w, { leads_total: 8, contacted: 7, replied: 2, meetings: 1, follow_ups_due: 0 }, "hold released");
  }, 300_000);

  it("CR015-A06: the numbers are read from the tables, not from the audit log: a change made to the table with no audit row moves them", async () => {
    // E: set MEETING straight in the table (the secret key, no route, so no audit row), clearing the follow-up date as the guard requires
    const before = await expectedNumbers(h, w.org.id);
    const auditBefore = (await h.auditEvents(w.org.id, "OUTREACH_OUTCOME_SET")).length;
    const r = await h.service("PATCH", `/outreach_messages?org_id=eq.${w.org.id}&id=eq.${msg.E}`, { outcome: "MEETING", outcome_at: new Date().toISOString(), outcome_by: w.reviewer.user.id, follow_up_on: null });
    expect(r.status, `the direct table update (HTTP ${r.status}: ${r.text.slice(0, 200)})`).toBeLessThan(300);
    expect(await dbOutreachById(h, w.org.id, msg.E)).toMatchObject({ outcome: "MEETING", follow_up_on: null });
    expect((await h.auditEvents(w.org.id, "OUTREACH_OUTCOME_SET")).length, "no audit row was written for it").toBe(auditBefore);
    const after = await expectedNumbers(h, w.org.id);
    expect(after).toEqual({ ...before, replied: before.replied + 1, meetings: before.meetings + 1 });
    expect(await summaryNumbers(), "Home follows the table").toEqual(after);
  }, 300_000);

  it("CR015-A06: each organization sees its own numbers only (the other organization starts at zero and its message does not move this one)", async () => {
    const mine = await summaryNumbers();
    expect(await summaryNumbers(other.admin), "the other organization has no companies and no messages").toEqual({ leads_total: 0, contacted: 0, replied: 0, meetings: 0, follow_ups_due: 0 });
    expect(replyRate((await summaryNumbers(other.admin))!), "no reply rate when nobody was contacted").toBeNull();
    const s = await seedExported(other, { name: "Other org company" });
    await markSent(other.reviewer, s.draftId!, { channel: "email", follow_up_on: today });
    await expectSummary(other, { leads_total: 1, contacted: 1, replied: 0, meetings: 0, follow_ups_due: 1 }, "the other organization");
    expect(await summaryNumbers(), "this organization is unchanged").toEqual(mine);
  }, 300_000);
});
