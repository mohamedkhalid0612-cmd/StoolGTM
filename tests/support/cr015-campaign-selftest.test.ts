/**
 * Offline self-test of the CR-015 phase C oracle in tests/support/cr015.ts (`funnelFromRows`, WS-QA). No database, no network, always runs.
 * The live suites (CR015-C02) compare the product's campaign numbers with this oracle, so the oracle itself must be right first: these cases pin each definition of the contract
 * (lib/contracts/campaign.ts, "Funnel") with plain rows, and replay the whole journey of CR015-C02 step by step, so the literal numbers that file expects are checked here before a
 * live run (a second hand-written count of the same story).
 */
import { describe, expect, it } from "vitest";
import { funnelFromRows, type ExpectedFunnel, type FunnelCompanyRow, type FunnelDraftRow, type FunnelMessageRow } from "./cr015";

const TODAY = "2026-12-15";
const EARLIER = "2026-12-10";
const TOMORROW = "2026-12-16";
const ZERO: ExpectedFunnel = { companies: 0, researched: 0, draft_ready: 0, approved: 0, sent: 0, replied: 0, meetings: 0, follow_ups_due: 0 };
const funnel = (a: Partial<ExpectedFunnel>): ExpectedFunnel => ({ ...ZERO, ...a });
const rows = (o: { members?: string[]; companies?: FunnelCompanyRow[]; drafts?: FunnelDraftRow[]; messages?: FunnelMessageRow[] }): ExpectedFunnel =>
  funnelFromRows({ memberIds: o.members ?? [], companies: o.companies ?? [], drafts: o.drafts ?? [], messages: o.messages ?? [], today: TODAY });
const msg = (company_id: string, outcome: string | null = null, follow_up_on: string | null = null): FunnelMessageRow => ({ company_id, outcome, follow_up_on });
const draft = (company_id: string, state: string): FunnelDraftRow => ({ company_id, state });
const co = (id: string, status = "RESEARCHED"): FunnelCompanyRow => ({ id, status });

describe("CR-015 phase C oracle: each definition of the contract", () => {
  it("an empty campaign is all zeros", () => {
    expect(rows({})).toEqual(ZERO);
  });

  it("companies are the current members, each counted once", () => {
    expect(rows({ members: ["a", "b", "b"] }).companies).toBe(2);
  });

  it("researched: status RESEARCHED, or a draft in ANY state, or a sent message of the campaign; an imported company with nothing is not", () => {
    expect(rows({ members: ["a", "b", "c", "d"], companies: [co("a"), co("b", "IMPORTED"), co("c", "IMPORTED"), co("d", "IMPORTED")], drafts: [draft("b", "REJECTED")], messages: [msg("c")] }).researched).toBe(3);
    expect(rows({ members: ["x"], companies: [co("x", "IMPORTED")] }).researched).toBe(0);
    for (const state of ["GENERATING", "NEEDS_RESOLUTION", "REJECTED", "REVOKED", "DRAFT_READY", "EXPORTED"]) {
      expect(rows({ members: ["x"], companies: [co("x", "IMPORTED")], drafts: [draft("x", state)] }).researched, state).toBe(1);
    }
  });

  it("draft ready: DRAFT_READY, EDITED, APPROVED, EXPORTED or a sent message; REJECTED, REVOKED and NEEDS_RESOLUTION are not", () => {
    for (const state of ["DRAFT_READY", "EDITED", "APPROVED", "EXPORTED"]) expect(rows({ members: ["x"], drafts: [draft("x", state)] }).draft_ready, state).toBe(1);
    for (const state of ["REJECTED", "REVOKED", "NEEDS_RESOLUTION", "GENERATING", "VOIDED"]) expect(rows({ members: ["x"], drafts: [draft("x", state)] }).draft_ready, state).toBe(0);
    expect(rows({ members: ["x"], messages: [msg("x")] }).draft_ready, "a sent message counts as ready").toBe(1);
  });

  it("approved: APPROVED, EXPORTED or a sent message; DRAFT_READY and EDITED are not", () => {
    for (const state of ["APPROVED", "EXPORTED"]) expect(rows({ members: ["x"], drafts: [draft("x", state)] }).approved, state).toBe(1);
    for (const state of ["DRAFT_READY", "EDITED", "REJECTED"]) expect(rows({ members: ["x"], drafts: [draft("x", state)] }).approved, state).toBe(0);
    expect(rows({ members: ["x"], messages: [msg("x")] }).approved).toBe(1);
  });

  it("a company with several drafts counts once in each step", () => {
    expect(rows({ members: ["x"], drafts: [draft("x", "EDITED"), draft("x", "DRAFT_READY"), draft("x", "APPROVED")] })).toMatchObject({ researched: 1, draft_ready: 1, approved: 1 });
  });

  it("a draft of a company that is not a member counts for nobody", () => {
    expect(rows({ members: ["a"], companies: [co("a", "IMPORTED"), co("o")], drafts: [draft("o", "EXPORTED")] })).toEqual(funnel({ companies: 1 }));
  });

  it("sent, replied (REPLIED or MEETING), meetings and follow-ups due count the campaign's messages, member or not", () => {
    const messages = [msg("a", "REPLIED"), msg("b", "MEETING"), msg("c", "NO_REPLY", TODAY), msg("d", "BOUNCED"), msg("e", null, TODAY), msg("f", null, EARLIER), msg("g", null, TOMORROW), msg("h")];
    expect(rows({ members: [], messages })).toEqual(funnel({ sent: 8, replied: 2, meetings: 1, follow_ups_due: 2 }));
  });

  it("a company with two messages counts once in sent, replied and meetings; follow-ups due count messages", () => {
    expect(rows({ members: ["a"], messages: [msg("a", "REPLIED"), msg("a", "MEETING"), msg("a", null, TODAY), msg("a", null, EARLIER)] })).toMatchObject({ sent: 1, replied: 1, meetings: 1, follow_ups_due: 2 });
  });

  it("a follow-up is due on its day and after it, only while there is no outcome", () => {
    expect(rows({ messages: [msg("a", null, TODAY)] }).follow_ups_due).toBe(1);
    expect(rows({ messages: [msg("a", null, EARLIER)] }).follow_ups_due).toBe(1);
    expect(rows({ messages: [msg("a", null, TOMORROW)] }).follow_ups_due).toBe(0);
    expect(rows({ messages: [msg("a", "NO_REPLY", TODAY)] }).follow_ups_due).toBe(0);
    expect(rows({ messages: [msg("a", null, null)] }).follow_ups_due).toBe(0);
  });

  it("a removed company is not a member: the member steps drop, the message numbers stay", () => {
    const messages = [msg("a", "MEETING")];
    const before = rows({ members: ["a", "b"], companies: [co("a"), co("b")], drafts: [draft("a", "EXPORTED")], messages });
    const after = rows({ members: ["b"], companies: [co("a"), co("b")], drafts: [draft("a", "EXPORTED")], messages });
    expect(before).toEqual(funnel({ companies: 2, researched: 2, draft_ready: 1, approved: 1, sent: 1, replied: 1, meetings: 1 }));
    expect(after).toEqual(funnel({ companies: 1, researched: 1, sent: 1, replied: 1, meetings: 1 }));
  });
});

describe("CR-015 phase C oracle: the journey of CR015-C02, step by step (the literal numbers that file expects)", () => {
  it("S1 to S14: adding, a draft ready, approved, exported, sent, outcomes, a follow-up due, a removal after sending, a company that was sent before it joined, a second message, a move", () => {
    const companies: FunnelCompanyRow[] = [co("A"), co("B"), co("C"), co("D"), co("E", "IMPORTED"), co("X")];
    let members = ["A", "B", "C", "D", "E"];
    const drafts: FunnelDraftRow[] = [];
    const messages: FunnelMessageRow[] = [];
    const now = (): ExpectedFunnel => funnelFromRows({ memberIds: members, companies, drafts, messages, today: TODAY });
    const setState = (id: string, state: string) => { const d = drafts.find((x) => x.company_id === id); if (!d) throw new Error(`no draft for ${id}`); d.state = state; };
    const setOutcome = (id: string, outcome: string | null, clearsDate = false) => { const m = messages.find((x) => x.company_id === id)!; m.outcome = outcome; if (clearsDate) m.follow_up_on = null; };

    expect(now(), "S1 after adding five companies (one imported)").toEqual(funnel({ companies: 5, researched: 4 }));
    drafts.push(draft("A", "DRAFT_READY"), draft("E", "REJECTED"));
    expect(now(), "S2 a draft reaches DRAFT_READY (and an imported company gets a rejected one)").toEqual(funnel({ companies: 5, researched: 5, draft_ready: 1 }));
    setState("A", "APPROVED");
    expect(now(), "S3 approved").toEqual(funnel({ companies: 5, researched: 5, draft_ready: 1, approved: 1 }));
    setState("A", "EXPORTED");
    expect(now(), "S4 exported").toEqual(funnel({ companies: 5, researched: 5, draft_ready: 1, approved: 1 }));
    drafts.push(draft("B", "EXPORTED"));
    expect(now(), "S5 a second exported draft").toEqual(funnel({ companies: 5, researched: 5, draft_ready: 2, approved: 2 }));
    messages.push(msg("A"));
    expect(now(), "S6 A marked as sent").toEqual(funnel({ companies: 5, researched: 5, draft_ready: 2, approved: 2, sent: 1 }));
    messages.push(msg("B", null, TODAY));
    expect(now(), "S7 B marked as sent with a follow-up due today").toEqual(funnel({ companies: 5, researched: 5, draft_ready: 2, approved: 2, sent: 2, follow_ups_due: 1 }));
    setOutcome("A", "REPLIED");
    expect(now(), "S8 A replied").toEqual(funnel({ companies: 5, researched: 5, draft_ready: 2, approved: 2, sent: 2, replied: 1, follow_ups_due: 1 }));
    setOutcome("B", "MEETING", true);
    expect(now(), "S9 B booked a meeting (the outcome clears its follow-up)").toEqual(funnel({ companies: 5, researched: 5, draft_ready: 2, approved: 2, sent: 2, replied: 2, meetings: 1 }));
    drafts.push(draft("D", "EXPORTED"));
    messages.push(msg("D", null, TODAY));
    expect(now(), "S10 D marked as sent with a follow-up due today").toEqual(funnel({ companies: 5, researched: 5, draft_ready: 3, approved: 3, sent: 3, replied: 2, meetings: 1, follow_ups_due: 1 }));
    setOutcome("D", "NO_REPLY");
    expect(now().follow_ups_due, "S11a an outcome ends 'due' (the date is kept)").toBe(0);
    setOutcome("D", null);
    expect(now(), "S11b the outcome taken back: due again").toEqual(funnel({ companies: 5, researched: 5, draft_ready: 3, approved: 3, sent: 3, replied: 2, meetings: 1, follow_ups_due: 1 }));
    members = members.filter((m) => m !== "B");
    expect(now(), "S12 B (sent, meeting) leaves: the member steps drop, sent, replied, meetings and due stay").toEqual(funnel({ companies: 4, researched: 4, draft_ready: 2, approved: 2, sent: 3, replied: 2, meetings: 1, follow_ups_due: 1 }));
    drafts.push(draft("X", "EXPORTED")); // X was marked sent before it joined: its message has no campaign, so it is not in `messages` of this campaign
    members = [...members, "X"];
    expect(now(), "S13 X joins after it was sent (outside any campaign): a member, its message is not the campaign's").toEqual(funnel({ companies: 5, researched: 5, draft_ready: 3, approved: 3, sent: 3, replied: 2, meetings: 1, follow_ups_due: 1 }));
    messages.push(msg("D", null, TODAY)); // S13c: D has a second message of this campaign with a follow-up today
    expect(now(), "S13c D twice: still one company in sent, two follow-ups due (it counts messages)").toEqual(funnel({ companies: 5, researched: 5, draft_ready: 3, approved: 3, sent: 3, replied: 2, meetings: 1, follow_ups_due: 2 }));
    // S13d: B moves to another campaign and is sent again there: that message carries the OTHER campaign's id, so it is not in `messages` of this one: nothing changes here
    expect(now(), "S13d B's new message belongs to the other campaign: unchanged").toEqual(funnel({ companies: 5, researched: 5, draft_ready: 3, approved: 3, sent: 3, replied: 2, meetings: 1, follow_ups_due: 2 }));
    // S14 archiving keeps the members and the messages: the same rows, the same numbers
    expect(now(), "S14 archived: unchanged").toEqual(funnel({ companies: 5, researched: 5, draft_ready: 3, approved: 3, sent: 3, replied: 2, meetings: 1, follow_ups_due: 2 }));
  });
});
