/**
 * CR015-list: the Outreach list, its three filters and the company's messages (CR-015 phase A; kickoff decisions 2 and 7 (the Due filter); milestone-05b-outreach C15-A02 (everyone reads)).
 * GET /api/outreach?filter=all|no_outcome|due lists the organization's sent messages, newest sent date first (the newest record first within a day); the counts are for the
 * whole organization whatever the filter; an unknown filter is a plain 400. GET /api/companies/[id]/outreach lists one company's messages, newest first, and is empty for a
 * company that was never contacted. The expected lists are written here from what the case built and cross-checked against the table, not computed by the product's code.
 *
 * Live, route level (mock-AI production build, M5_READY=1, the CR-015 migrations applied).
 *
 * Test name -> requirement / test ID
 *   "CR015-list: ..."   C15-A01..A04 (reads), kickoff decisions 2 and 7
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { announceSkip, appBase, live } from "../support/env";
import { expectApiError } from "../support/assertions";
import { createHarness, type Harness } from "../support/supabase";
import { makeM5World, seedCompany, type M5World } from "../support/m5";
import {
  addDaysIso, companyOutreach, companyOutreachRaw, cr015SkipReason, dbOutreach, inBatches, listOutreach, listOutreachRaw, markSent, seedExported, seedExportedOn, setOutcome, utcToday,
} from "../support/cr015";

const skip = cr015SkipReason(true);
announceSkip("CR015-list", skip);

describe.skipIf(!!skip)("CR015-list: the Outreach list, its filters and the company's messages", () => {
  let h: Harness;
  let w: M5World;
  let today: string;
  const id: Record<string, string> = {};
  const companyOf: Record<string, string> = {};

  beforeAll(async () => {
    h = createHarness(live!, { appBase });
    w = await makeM5World(h, "c15list", { offer: false });
    today = utcToday();
    const names = ["Alpha", "Beta", "Gamma", "Delta", "Epsilon"];
    const seeded = await inBatches(names, (n) => seedExported(w, { name: `${n} Freight` }));
    names.forEach((n, i) => { companyOf[n] = seeded[i].companyId; });
    const second = await seedExportedOn(w, companyOf.Alpha, 2);
    // Alpha: sent 10 days ago, no date, no outcome
    id.M1 = (await markSent(w.reviewer, seeded[0].draftId!, { channel: "email", sent_on: addDaysIso(today, -10) })).id;
    // Beta: sent 2 days ago, follow-up today (due), no outcome
    id.M2 = (await markSent(w.reviewer, seeded[1].draftId!, { channel: "linkedin", sent_on: addDaysIso(today, -2), follow_up_on: today })).id;
    // Gamma: sent 5 days ago, follow-up in 10 days (not due yet), no outcome
    id.M3 = (await markSent(w.reviewer, seeded[2].draftId!, { channel: "email", sent_on: addDaysIso(today, -5), follow_up_on: addDaysIso(today, 10) })).id;
    // Delta: sent 7 days ago, REPLIED
    id.M4 = (await markSent(w.reviewer, seeded[3].draftId!, { channel: "email", sent_on: addDaysIso(today, -7) })).id;
    await setOutcome(w.reviewer, id.M4, "REPLIED");
    // Epsilon: the same day as Beta, created later, follow-up today but with the outcome NO_REPLY (an outcome ends "due")
    id.M5 = (await markSent(w.reviewer, seeded[4].draftId!, { channel: "email", sent_on: addDaysIso(today, -2), follow_up_on: today })).id;
    await setOutcome(w.reviewer, id.M5, "NO_REPLY");
    // Alpha again: a second message, sent yesterday, no date, no outcome
    id.M6 = (await markSent(w.reviewer, second, { channel: "linkedin", sent_on: addDaysIso(today, -1) })).id;
  }, 600_000);
  afterAll(async () => { await h?.cleanup(); }, 240_000);

  const ids = (l: { items: { id: string }[] }) => l.items.map((i) => i.id);
  const COUNTS = { all: 6, no_outcome: 4, due: 1 };

  it("CR015-list: all: every message, newest sent date first, the newest record first within a day; the counts are for the whole organization", async () => {
    const l = await listOutreach(w.reviewer);
    expect(ids(l)).toEqual([id.M6, id.M5, id.M2, id.M3, id.M4, id.M1]);
    expect(l.counts).toEqual(COUNTS);
    expect(ids(await listOutreach(w.reviewer, "all")), "filter=all is the default").toEqual(ids(l));
    // cross-check against the table
    const rows = [...(await dbOutreach(h, w.org.id))].sort((a, b) => b.sent_on.localeCompare(a.sent_on) || b.created_at.localeCompare(a.created_at));
    expect(ids(l)).toEqual(rows.map((r) => r.id));
    // what a row shows
    const m2 = l.items.find((i) => i.id === id.M2)!;
    expect(m2).toMatchObject({ company_id: companyOf.Beta, company_name: "Beta Freight", country: "GB", channel: "linkedin", sent_on: addDaysIso(today, -2), outcome: null, follow_up_on: today, follow_up_due: true, company_note: null, can_update: true, sent_by_you: true });
    expect(l.items.filter((i) => i.follow_up_due).map((i) => i.id), "only Beta is due").toEqual([id.M2]);
    expect(l.items.find((i) => i.id === id.M3)).toMatchObject({ follow_up_on: addDaysIso(today, 10), follow_up_due: false });
    expect(l.items.find((i) => i.id === id.M5), "an outcome ends 'due'").toMatchObject({ outcome: "NO_REPLY", follow_up_on: today, follow_up_due: false });
  }, 120_000);

  it("CR015-list: no_outcome: only the messages still waiting for an outcome; the counts do not change with the filter", async () => {
    const l = await listOutreach(w.reviewer, "no_outcome");
    expect(ids(l)).toEqual([id.M6, id.M2, id.M3, id.M1]);
    expect(l.counts).toEqual(COUNTS);
    expect(l.items.every((i) => i.outcome === null)).toBe(true);
  }, 120_000);

  it("CR015-list: due: only a follow-up date that has arrived on a message with no outcome", async () => {
    const l = await listOutreach(w.reviewer, "due");
    expect(ids(l)).toEqual([id.M2]);
    expect(l.counts).toEqual(COUNTS);
    // a message with an outcome leaves the list; clearing the outcome brings it back (its date was kept: NO_REPLY keeps it)
    await setOutcome(w.reviewer, id.M5, null);
    expect(ids(await listOutreach(w.reviewer, "due")), "M5 is waiting again and its date has arrived").toEqual([id.M5, id.M2]);
    expect((await listOutreach(w.reviewer, "due")).counts).toEqual({ all: 6, no_outcome: 5, due: 2 });
    await setOutcome(w.reviewer, id.M5, "NO_REPLY");
    expect(ids(await listOutreach(w.reviewer, "due"))).toEqual([id.M2]);
    // an outcome set on the due message takes it off the list
    await setOutcome(w.reviewer, id.M2, "NO_REPLY");
    const after = await listOutreach(w.reviewer, "due");
    expect(after.items).toEqual([]);
    expect(after.counts).toEqual({ all: 6, no_outcome: 3, due: 0 });
    await setOutcome(w.reviewer, id.M2, null); // back to the state the other cases expect
    expect((await listOutreach(w.reviewer)).counts).toEqual(COUNTS);
  }, 300_000);

  it("CR015-list: an unknown filter is a plain 400 and the list is unchanged", async () => {
    for (const f of ["replied", "ALL", "due,all", "'; drop table outreach_messages;--"]) {
      const res = await listOutreachRaw(w.reviewer, encodeURIComponent(f));
      expectApiError(res, 400, "VALIDATION_FAILED");
    }
    expect((await listOutreach(w.reviewer)).counts).toEqual(COUNTS);
  }, 120_000);

  it("CR015-list: every role reads the same list", async () => {
    const expected = ids(await listOutreach(w.reviewer));
    for (const c of [w.admin, w.researcher, w.both]) {
      const l = await listOutreach(c);
      expect(ids(l), c.user.roles.join("+")).toEqual(expected);
      expect(l.items.every((i) => i.can_update === (c !== w.researcher))).toBe(true);
      expect(l.items.every((i) => i.sent_by_you === false), "nobody else is 'you'").toBe(true);
    }
  }, 120_000);

  it("CR015-list: the company's messages are newest first and belong to that company only; a company never contacted has none", async () => {
    const alpha = await companyOutreach(w.researcher, companyOf.Alpha);
    expect(alpha.company_id).toBe(companyOf.Alpha);
    expect(alpha.messages.map((m) => m.id), "Alpha: sent yesterday, then 10 days ago").toEqual([id.M6, id.M1]);
    expect(alpha.messages.every((m) => m.company_id === companyOf.Alpha && m.company_name === "Alpha Freight")).toBe(true);
    expect((await companyOutreach(w.reviewer, companyOf.Beta)).messages.map((m) => m.id)).toEqual([id.M2]);
    const never = await seedCompany(w, { name: "Never contacted" });
    const none = await companyOutreach(w.admin, never.id);
    // phase C adds `campaign` (null for a company in no ACTIVE campaign); a phase A or B build leaves it out: both are right for this case (CR015-C02 checks the field itself)
    expect(none).toMatchObject({ company_id: never.id, messages: [] });
    expect(none.campaign ?? null, "a company that was never contacted is in no campaign").toBeNull();
    expectApiError(await companyOutreachRaw(w.reviewer, "00000000-0000-4000-8000-000000000000"), 404, "NOT_FOUND");
  }, 120_000);
});
