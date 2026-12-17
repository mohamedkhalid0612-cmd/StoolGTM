/**
 * The Autopilot gate for an ANSWER to a reply (CR-018 phase F4, kind REPLY): every reason alone blocks, a combination returns ALL reasons in the contract's order, a release needs none, and an answer
 * never needs a reader score or a band (it has none). Pure tests: no database, no network, no clock. The first-message gate stays proved in draft-gate.test.ts.
 */
import { describe, expect, it } from "vitest";
import { AUTOPILOT_HOLD_REASONS, AUTOPILOT_REPLY_TURN_LIMIT, type AutopilotHoldReason, type CompanyStatus, type ConnectionState } from "@/lib/contracts";
import { answerContactAllowed, evaluateGate, type GateInput } from "./draft-gate";
import { APPROVED_OR_LATER } from "./draft-states";

const AT = new Date("2026-12-16T10:00:00.000Z");

const good = (): GateInput => ({
  settings: { enabled: true, paused: false, minBand: "HIGH" },
  companion: { enabled: true, paused: false, killSwitch: false, devices: 1 },
  draft: { kind: "REPLY", version: 1, validation: { passed: true, failures: [] }, createdAt: "2026-12-16T09:00:00.000Z" },
  persona: { state: "NOT_SCORED", result: null, version: 1 },
  company: { status: "RESEARCHED", country: "GB" },
  research: { endedAt: "2026-12-10T08:00:00.000Z", injectionFlagged: false },
  contact: { connection_state: "CONNECTED", last_request_at: null, do_not_contact: false },
  limits: { releasedToday: 0, releaseDailyCap: 10 },
  rewritesUsed: 0,
  reply: { state: "CLASSIFIED", class: "INTERESTED", handOver: [], answerOn: true, bookingLinkSaved: true, turnsUsed: 0, threadClosed: false },
  at: AT,
});
const with_ = (over: (i: GateInput) => void): GateInput => {
  const i = good();
  over(i);
  return i;
};
const reasonsOf = (i: GateInput): AutopilotHoldReason[] => evaluateGate(i).reasons;
const replyOf = (i: GateInput) => i.reply as NonNullable<GateInput["reply"]>;

describe("an answer is released only when nothing stops it", () => {
  it("an answer that passes everything is released with no reason, and it has no band and no score", () => {
    expect(evaluateGate(good())).toEqual({ release: true, reasons: [], band: null, overall: null, inactive: false });
  });

  it("a QUESTION reply and an answer that was already linked to its reply (ANSWERED) are answerable too", () => {
    expect(evaluateGate(with_((i) => { replyOf(i).class = "QUESTION"; })).release).toBe(true);
    expect(evaluateGate(with_((i) => { replyOf(i).state = "ANSWERED"; })).release).toBe(true);
  });

  it("an Autopilot that is off or paused evaluates nothing (inactive), exactly like for a first message", () => {
    expect(evaluateGate(with_((i) => { i.settings.enabled = false; }))).toEqual({ release: false, reasons: [], band: null, overall: null, inactive: true });
    expect(evaluateGate(with_((i) => { i.settings.paused = true; })).inactive).toBe(true);
  });
});

describe("an answer never needs a reader score, a band or the research (nothing of those is read)", () => {
  it("every reader state and a low result still release; a stored high band proves nothing either way", () => {
    for (const state of ["NOT_SCORED", "PENDING", "FAILED"] as const) expect(evaluateGate(with_((i) => { i.persona = { state, result: null, version: 1 }; })).release, state).toBe(true);
  });

  it("the minimum band, rewrites and research have no say: no SCORE_NOT_READY, BAND_TOO_LOW, REWRITES_USED or RESEARCH_NEEDS_LOOK for an answer", () => {
    const r = evaluateGate(
      with_((i) => {
        i.settings.minBand = "HIGH";
        i.rewritesUsed = 99;
        i.research = { endedAt: "2026-12-16T09:30:00.000Z", injectionFlagged: true };
      }),
    );
    expect(r.release).toBe(true);
    expect(r.reasons).toEqual([]);
    const all = reasonsOf(with_((i) => {
      i.draft.validation = null;
      i.company = null;
      i.contact = null;
      i.limits.releasedToday = 10;
      i.companion = null;
      i.reply = null;
    }));
    for (const never of ["SCORE_NOT_READY", "BAND_TOO_LOW", "REWRITES_USED", "RESEARCH_NEEDS_LOOK"] as const) expect(all).not.toContain(never);
  });
});

// each case: a name, how to break ONE thing, and the one reason that says so
const cases: [string, (i: GateInput) => void, AutopilotHoldReason][] = [
  ["the answer rules did not pass", (i) => { i.draft.validation = { passed: false, failures: [{ rule: "A1", segment: null, message: "x" }] }; }, "CHECKS_NOT_PASSED"],
  ["the check result cannot be read", (i) => { i.draft.validation = null; }, "CHECKS_NOT_PASSED"],
  ["the reply is HANDED_OVER", (i) => { replyOf(i).state = "HANDED_OVER"; }, "CHECKS_NOT_PASSED"],
  ["the reply is CLOSED", (i) => { replyOf(i).state = "CLOSED"; }, "CHECKS_NOT_PASSED"],
  ["the reply is not classified yet (NEW)", (i) => { replyOf(i).state = "NEW"; }, "CHECKS_NOT_PASSED"],
  ["the reply could not be read", (i) => { replyOf(i).state = null; }, "CHECKS_NOT_PASSED"],
  ["the reply class is NOT_NOW", (i) => { replyOf(i).class = "NOT_NOW"; }, "CHECKS_NOT_PASSED"],
  ["the reply class is OTHER", (i) => { replyOf(i).class = "OTHER"; }, "CHECKS_NOT_PASSED"],
  ["the reply class is MEETING_CONFIRMED (never answered)", (i) => { replyOf(i).class = "MEETING_CONFIRMED"; }, "CHECKS_NOT_PASSED"],
  ["the reply has no class", (i) => { replyOf(i).class = null; }, "CHECKS_NOT_PASSED"],
  ["the reply has a hand-over reason", (i) => { replyOf(i).handOver = ["PRICE_OR_CONTRACT"]; }, "CHECKS_NOT_PASSED"],
  ["answering is switched off", (i) => { replyOf(i).answerOn = false; }, "NO_BOOKING_LINK"],
  ["no booking link is saved", (i) => { replyOf(i).bookingLinkSaved = false; }, "NO_BOOKING_LINK"],
  ["the conversation already has the most answers", (i) => { replyOf(i).turnsUsed = AUTOPILOT_REPLY_TURN_LIMIT; }, "REPLY_TURN_LIMIT"],
  ["the conversation has more than the most answers", (i) => { replyOf(i).turnsUsed = AUTOPILOT_REPLY_TURN_LIMIT + 3; }, "REPLY_TURN_LIMIT"],
  ["the company is on hold", (i) => { i.company = { status: "ON_HOLD", country: "GB" }; }, "COMPANY_NOT_ALLOWED"],
  ["the company is suppressed", (i) => { i.company = { status: "SUPPRESSED", country: "GB" }; }, "COMPANY_NOT_ALLOWED"],
  ["the company is an existing client", (i) => { i.company = { status: "BLOCKED_EXISTING_CLIENT", country: "GB" }; }, "COMPANY_NOT_ALLOWED"],
  ["the company is a duplicate", (i) => { i.company = { status: "DUPLICATE", country: "GB" }; }, "COMPANY_NOT_ALLOWED"],
  ["the company has no country", (i) => { i.company = { status: "RESEARCHED", country: "  " }; }, "COMPANY_NOT_ALLOWED"],
  ["the company cannot be read", (i) => { i.company = null; }, "COMPANY_NOT_ALLOWED"],
  ["the company is in Germany (a person's consent is needed)", (i) => { i.company = { status: "RESEARCHED", country: "de" }; }, "CONSENT_NEEDED"],
  ["there is no contact", (i) => { i.contact = null; }, "NO_CONTACT"],
  ["the contact asked to be left alone", (i) => { i.contact = { connection_state: "CONNECTED", last_request_at: null, do_not_contact: true }; }, "CONTACT_NOT_ALLOWED"],
  ["the conversation is closed", (i) => { replyOf(i).threadClosed = true; }, "CONTACT_NOT_ALLOWED"],
  ["the contact is not connected (a person who replied is connected; anything else is not read right)", (i) => { i.contact = { connection_state: "NOT_CONNECTED", last_request_at: null }; }, "CONTACT_NOT_ALLOWED"],
  ["the contact's request is still pending", (i) => { i.contact = { connection_state: "REQUEST_PENDING", last_request_at: null }; }, "CONTACT_NOT_ALLOWED"],
  ["the contact declined", (i) => { i.contact = { connection_state: "NOT_ACCEPTED", last_request_at: null }; }, "CONTACT_NOT_ALLOWED"],
  ["the contact's state is unknown", (i) => { i.contact = { connection_state: "UNKNOWN", last_request_at: null }; }, "CONTACT_NOT_ALLOWED"],
  ["the day's releases are used up", (i) => { i.limits.releasedToday = i.limits.releaseDailyCap; }, "LIMIT_REACHED"],
  ["the companion is switched off", (i) => { i.companion = { enabled: false, paused: false, killSwitch: false, devices: 1 }; }, "COMPANION_NOT_READY"],
  ["the companion is paused", (i) => { i.companion = { enabled: true, paused: true, killSwitch: false, devices: 1 }; }, "COMPANION_NOT_READY"],
  ["the companion's kill switch is on", (i) => { i.companion = { enabled: true, paused: false, killSwitch: true, devices: 1 }; }, "COMPANION_NOT_READY"],
  ["no computer is paired", (i) => { i.companion = { enabled: true, paused: false, killSwitch: false, devices: 0 }; }, "COMPANION_NOT_READY"],
  ["the companion cannot be read", (i) => { i.companion = null; }, "COMPANION_NOT_READY"],
];

describe("every reason alone blocks an answer, and nothing else is reported with it", () => {
  for (const [name, breakIt, reason] of cases) {
    it(`${name}: ${reason}`, () => {
      const r = evaluateGate(with_(breakIt));
      expect(r.release).toBe(false);
      expect(r.inactive).toBe(false);
      expect(r.reasons).toEqual([reason]);
      expect(r.band).toBeNull();
      expect(r.overall).toBeNull();
    });
  }

  it("covers every reason the answer gate can give: the contract's list minus the five that only a first message or a follow-up can have", () => {
    const covered = new Set(cases.map(([, , r]) => r));
    const firstMessageOnly: AutopilotHoldReason[] = ["SCORE_NOT_READY", "BAND_TOO_LOW", "REWRITES_USED", "RESEARCH_NEEDS_LOOK"];
    expect([...covered].sort()).toEqual(AUTOPILOT_HOLD_REASONS.filter((r) => !firstMessageOnly.includes(r)).sort());
  });

  it("the two reasons new in phase F4 exist in the contract", () => {
    expect(AUTOPILOT_HOLD_REASONS).toEqual(expect.arrayContaining(["NO_BOOKING_LINK", "REPLY_TURN_LIMIT"]));
  });
});

describe("the turn limit: the 4th answer is allowed, the 5th is held", () => {
  it("three approved answers before this one: released; four: held with REPLY_TURN_LIMIT", () => {
    expect(AUTOPILOT_REPLY_TURN_LIMIT).toBe(4);
    expect(evaluateGate(with_((i) => { replyOf(i).turnsUsed = 3; })).release).toBe(true);
    expect(reasonsOf(with_((i) => { replyOf(i).turnsUsed = 4; }))).toEqual(["REPLY_TURN_LIMIT"]);
  });
});

describe("a combination returns ALL the reasons, once each, in the contract's order", () => {
  it("everything wrong at once", () => {
    const r = evaluateGate(
      with_((i) => {
        i.draft.validation = { passed: false, failures: [] };
        i.reply = { state: "CLASSIFIED", class: "QUESTION", handOver: ["UNCLEAR"], answerOn: false, bookingLinkSaved: false, turnsUsed: 9, threadClosed: true };
        i.company = { status: "ON_HOLD", country: "DE" };
        i.contact = null;
        i.limits.releasedToday = 99;
        i.companion = null;
      }),
    );
    expect(r.release).toBe(false);
    expect(r.reasons).toEqual(AUTOPILOT_HOLD_REASONS.filter((x) => ["CHECKS_NOT_PASSED", "NO_BOOKING_LINK", "REPLY_TURN_LIMIT", "COMPANY_NOT_ALLOWED", "CONSENT_NEEDED", "NO_CONTACT", "LIMIT_REACHED", "COMPANION_NOT_READY"].includes(x)));
    expect(new Set(r.reasons).size).toBe(r.reasons.length);
  });

  it("an answer with no reply record at all is held for the checks, the missing link and the unknown conversation, and never released", () => {
    const r = evaluateGate(with_((i) => { i.reply = null; }));
    expect(r.release).toBe(false);
    expect(r.reasons).toEqual(AUTOPILOT_HOLD_REASONS.filter((x) => ["CHECKS_NOT_PASSED", "NO_BOOKING_LINK", "CONTACT_NOT_ALLOWED"].includes(x))); // an unreadable reply also means the conversation is not known to be open
    expect(evaluateGate(with_((i) => { delete i.reply; })).release).toBe(false);
  });

  it("an input the gate cannot read is a refusal, not an exception", () => {
    const r = evaluateGate({ ...good(), at: "not a date" as unknown as Date, limits: null as unknown as GateInput["limits"] });
    expect(r.release).toBe(false);
  });
});

describe("a first message and a follow-up are not changed by the new field", () => {
  it("a first message with a `reply` object in its input ignores it", () => {
    const first = with_((i) => { i.draft.kind = "FIRST"; });
    expect(reasonsOf(first)).toContain("SCORE_NOT_READY");
    expect(reasonsOf(first)).not.toContain("NO_BOOKING_LINK");
    expect(reasonsOf(first)).not.toContain("REPLY_TURN_LIMIT");
  });
});

describe("the small helpers", () => {
  it("answerContactAllowed: connected and not asked to be left alone, nothing else", () => {
    const states: ConnectionState[] = ["NOT_CONNECTED", "REQUEST_QUEUED", "REQUEST_PENDING", "CONNECTED", "NOT_ACCEPTED", "UNKNOWN"];
    for (const s of states) expect(answerContactAllowed({ connection_state: s, last_request_at: null }), s).toBe(s === "CONNECTED");
    expect(answerContactAllowed({ connection_state: "CONNECTED", last_request_at: null, do_not_contact: true })).toBe(false);
    expect(answerContactAllowed({ connection_state: "CONNECTED", last_request_at: null, do_not_contact: false })).toBe(true);
  });

  it("the states that count as an answer already given (the turn limit counts these): approved and delivered, never anything before", () => {
    expect([...APPROVED_OR_LATER].sort()).toEqual(["APPROVED", "EXPORTED"]);
  });

  it("company statuses: every status the gate treats as blocked holds, every other status with a country passes", () => {
    const statuses: CompanyStatus[] = ["RESEARCHED", "ON_HOLD", "SUPPRESSED", "BLOCKED_EXISTING_CLIENT", "DUPLICATE"];
    for (const status of statuses) {
      const r = reasonsOf(with_((i) => { i.company = { status, country: "GB" }; }));
      expect(r.includes("COMPANY_NOT_ALLOWED"), status).toBe(status !== "RESEARCHED");
    }
  });
});
