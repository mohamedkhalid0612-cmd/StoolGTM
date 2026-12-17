/**
 * The Autopilot gate (CR-018 phase F1): every reason alone blocks, a combination returns ALL reasons, a release needs none, and the band is recomputed from the ratings (a stored label is never
 * trusted). Pure tests: no database, no network, no clock.
 */
import { describe, expect, it } from "vitest";
import {
  AUTOPILOT_HOLD_REASONS,
  AUTOPILOT_MAX_REWRITES,
  LINKEDIN_REREQUEST_BLOCK_DAYS,
  PERSONA_BAND_THRESHOLDS,
  PERSONA_CRITERIA,
  PERSONA_COUNT,
  type AutopilotHoldReason,
  type PersonaBand,
  type PersonaScoreResult,
} from "@/lib/contracts";
import {
  AUTOPILOT_MONTHLY_DRAFTS,
  SCORE_WAIT_MINUTES,
  bandReaches,
  contactAllowed,
  evaluateGate,
  isStillWaitingForScore,
  recomputeBand,
  researchNeedsLook,
  shouldRewrite,
  type GateContact,
  type GateInput,
} from "./draft-gate";

const AT = new Date("2026-12-16T10:00:00.000Z");

/** A result whose five readers all give these ratings (1 to 5) to all four questions; the stored label is set by the test (it may lie). */
function resultOf(ratings: number[], storedBand: PersonaBand = "HIGH"): PersonaScoreResult {
  const personas = Array.from({ length: PERSONA_COUNT }, (_, i) => {
    const r = ratings[i % ratings.length]!;
    return {
      role: `Reader ${String.fromCharCode(65 + i)}`,
      role_from: "AI" as const,
      priority: "Priority",
      concern: "Concern",
      ratings: PERSONA_CRITERIA.map((criterion) => ({ criterion, rating: r })),
      comment: "Comment",
      score: 0,
      label: "AI_HYPOTHESIS" as const,
    };
  });
  return { overall: 99, lowest: 99, band: storedBand, personas };
}
const HIGH = resultOf([5]); // every rating 5: score 100
const MEDIUM = resultOf([4, 3, 3, 3, 3]); // scores 75, 50, 50, 50, 50: overall 55, lowest 50 -> MEDIUM
const LOW = resultOf([2]); // score 25

const good = (): GateInput => ({
  settings: { enabled: true, paused: false, minBand: "HIGH" },
  companion: { enabled: true, paused: false, killSwitch: false, devices: 1 },
  draft: { kind: "FIRST", version: 1, validation: { passed: true, failures: [] }, createdAt: "2026-12-16T09:00:00.000Z" },
  persona: { state: "READY", result: HIGH, version: 1 },
  company: { status: "RESEARCHED", country: "GB" },
  research: { endedAt: "2026-12-10T08:00:00.000Z", injectionFlagged: false },
  contact: { connection_state: "CONNECTED", last_request_at: null },
  limits: { releasedToday: 0, releaseDailyCap: 10 },
  rewritesUsed: 0,
  at: AT,
});
const with_ = (over: (i: GateInput) => void): GateInput => {
  const i = good();
  over(i);
  return i;
};

describe("the gate releases only when nothing stops it", () => {
  it("a draft that passes everything is released, with no reason, and the band is the recomputed one", () => {
    const r = evaluateGate(good());
    expect(r).toEqual({ release: true, reasons: [], band: "HIGH", overall: 100, inactive: false });
  });

  it("a follow-up is gated the same way", () => {
    expect(evaluateGate(with_((i) => (i.draft.kind = "FOLLOW_UP"))).release).toBe(true);
  });

  it("Medium is released when the organization's minimum is Medium, and held (BAND_TOO_LOW) when it is High", () => {
    expect(evaluateGate(with_((i) => { i.persona.result = MEDIUM; i.settings.minBand = "MEDIUM"; }))).toMatchObject({ release: true, band: "MEDIUM" });
    expect(evaluateGate(with_((i) => { i.persona.result = MEDIUM; }))).toMatchObject({ release: false, reasons: ["BAND_TOO_LOW"], band: "MEDIUM" });
  });
});

describe("every reason alone blocks, and nothing else is reported with it", () => {
  const cases: [AutopilotHoldReason, (i: GateInput) => void][] = [
    ["CHECKS_NOT_PASSED", (i) => (i.draft.validation = { passed: false, failures: [{ rule: "V3", segment: 0, message: "x" }] })],
    ["SCORE_NOT_READY", (i) => (i.persona = { state: "PENDING", result: null, version: 1 })],
    ["BAND_TOO_LOW", (i) => (i.persona.result = LOW)],
    ["COMPANY_NOT_ALLOWED", (i) => (i.company = { status: "SUPPRESSED", country: "GB" })],
    ["CONSENT_NEEDED", (i) => (i.company = { status: "RESEARCHED", country: "DE" })],
    ["NO_CONTACT", (i) => (i.contact = null)],
    ["CONTACT_NOT_ALLOWED", (i) => (i.contact = { connection_state: "NOT_ACCEPTED", last_request_at: null })],
    ["LIMIT_REACHED", (i) => (i.limits.releasedToday = i.limits.releaseDailyCap)],
    ["COMPANION_NOT_READY", (i) => (i.companion = { enabled: true, paused: true, killSwitch: false, devices: 1 })],
    ["RESEARCH_NEEDS_LOOK", (i) => (i.research = { endedAt: "2026-12-10T08:00:00.000Z", injectionFlagged: true })],
  ];
  it.each(cases)("%s", (reason, change) => {
    const r = evaluateGate(with_(change));
    expect(r.release).toBe(false);
    expect(r.reasons).toEqual([reason]);
  });

  it("REWRITES_USED never stands alone: it is reported together with BAND_TOO_LOW (a good draft needs no rewrite), and only then", () => {
    expect(evaluateGate(with_((i) => (i.rewritesUsed = AUTOPILOT_MAX_REWRITES)))).toMatchObject({ release: true, reasons: [] });
    expect(evaluateGate(with_((i) => { i.persona.result = LOW; i.rewritesUsed = AUTOPILOT_MAX_REWRITES - 1; })).reasons).toEqual(["BAND_TOO_LOW"]);
    expect(evaluateGate(with_((i) => { i.persona.result = LOW; i.rewritesUsed = AUTOPILOT_MAX_REWRITES; })).reasons).toEqual(["BAND_TOO_LOW", "REWRITES_USED"]);
  });

  it("covers every reason of the contract", () => {
    // NO_BOOKING_LINK and REPLY_TURN_LIMIT belong to the answer gate (CR-018 phase F4): each is proved alone in draft-gate-reply.test.ts
    const covered = new Set<string>([...cases.map(([r]) => r), "REWRITES_USED", "NO_BOOKING_LINK", "REPLY_TURN_LIMIT"]);
    expect([...covered].sort()).toEqual([...AUTOPILOT_HOLD_REASONS].sort());
  });
});

describe("a combination returns ALL the reasons, once each, in the contract's order", () => {
  it("everything wrong at once", () => {
    const r = evaluateGate(
      with_((i) => {
        i.draft.validation = { passed: false, failures: [] };
        i.persona = { state: "READY", result: LOW, version: 1 };
        i.rewritesUsed = 5;
        i.company = { status: "ON_HOLD", country: "DE" };
        i.contact = null;
        i.limits.releasedToday = i.limits.releaseDailyCap;
        i.companion = null;
        i.research = null;
      }),
    );
    expect(r.release).toBe(false);
    expect(r.reasons).toEqual(["CHECKS_NOT_PASSED", "BAND_TOO_LOW", "COMPANY_NOT_ALLOWED", "CONSENT_NEEDED", "NO_CONTACT", "LIMIT_REACHED", "COMPANION_NOT_READY", "REWRITES_USED", "RESEARCH_NEEDS_LOOK"]);
    expect(new Set(r.reasons).size).toBe(r.reasons.length);
    const order = AUTOPILOT_HOLD_REASONS.filter((x) => r.reasons.includes(x));
    expect(r.reasons).toEqual(order);
  });

  it("two reasons: a blocked company and a missing contact", () => {
    expect(evaluateGate(with_((i) => { i.company = { status: "BLOCKED_EXISTING_CLIENT", country: "GB" }; i.contact = null; })).reasons).toEqual(["COMPANY_NOT_ALLOWED", "NO_CONTACT"]);
  });
});

describe("the company", () => {
  it.each(["SUPPRESSED", "BLOCKED_EXISTING_CLIENT", "DUPLICATE", "ON_HOLD"] as const)("%s is not allowed", (status) => {
    expect(evaluateGate(with_((i) => (i.company = { status, country: "GB" }))).reasons).toEqual(["COMPANY_NOT_ALLOWED"]);
  });
  it("a company that could not be read, or has no country, is not allowed (the system acts only on what it knows)", () => {
    expect(evaluateGate(with_((i) => (i.company = null))).reasons).toEqual(["COMPANY_NOT_ALLOWED"]);
    expect(evaluateGate(with_((i) => (i.company = { status: "RESEARCHED", country: "  " }))).reasons).toEqual(["COMPANY_NOT_ALLOWED"]);
  });
  it("Germany is never released, in any letter case, and a person's consent cannot be supplied to the gate (there is no input for it)", () => {
    for (const country of ["DE", "de", " De "]) expect(evaluateGate(with_((i) => (i.company = { status: "RESEARCHED", country }))).reasons).toEqual(["CONSENT_NEEDED"]);
    expect(Object.keys(good())).not.toContain("consent");
  });
});

describe("the reader score: the band is recomputed, never read from the label", () => {
  it("a result stored as HIGH whose ratings say LOW is LOW (the label lies)", () => {
    const lying = resultOf([2], "HIGH");
    expect(lying.band).toBe("HIGH");
    expect(recomputeBand(lying)).toEqual({ band: "LOW", overall: 25, lowest: 25 });
    expect(evaluateGate(with_((i) => (i.persona.result = lying)))).toMatchObject({ release: false, reasons: ["BAND_TOO_LOW"], band: "LOW", overall: 25 });
  });

  it("a result stored as LOW whose ratings say HIGH is HIGH and is released", () => {
    expect(evaluateGate(with_((i) => (i.persona.result = resultOf([5], "LOW"))))).toMatchObject({ release: true, band: "HIGH" });
  });

  it("one very unhappy reader stops High even when the average is good (the lowest number counts)", () => {
    const r = resultOf([5, 5, 5, 5, 1]); // scores 100 x4 and 0: overall 80, lowest 0
    expect(recomputeBand(r)).toEqual({ band: "LOW", overall: 80, lowest: 0 });
    expect(evaluateGate(with_((i) => (i.persona.result = r))).reasons).toEqual(["BAND_TOO_LOW"]);
  });

  it("the thresholds are the contract's", () => {
    const { HIGH: h, MEDIUM: m } = PERSONA_BAND_THRESHOLDS;
    expect(h.overall).toBe(75);
    expect(m.overall).toBe(55);
    // 4 4 4 4 4 -> every reader 75: exactly the High threshold for both numbers
    expect(recomputeBand(resultOf([4]))).toEqual({ band: "HIGH", overall: 75, lowest: 75 });
    // 3 3 3 3 3 -> 50: below Medium
    expect(recomputeBand(resultOf([3]))?.band).toBe("LOW");
  });

  it.each([
    ["never asked", { state: "NOT_SCORED" as const, result: null }],
    ["pending", { state: "PENDING" as const, result: null }],
    ["failed", { state: "FAILED" as const, result: null }],
    ["ready without a result", { state: "READY" as const, result: null }],
  ])("%s is SCORE_NOT_READY", (_name, p) => {
    expect(evaluateGate(with_((i) => (i.persona = { ...p, version: 1 }))).reasons).toEqual(["SCORE_NOT_READY"]);
  });

  it("a result of ANOTHER version does not count (it was written for older text)", () => {
    expect(evaluateGate(with_((i) => { i.draft.version = 2; i.persona = { state: "READY", result: HIGH, version: 1 }; })).reasons).toEqual(["SCORE_NOT_READY"]);
  });

  it("a result with the wrong number of readers or an unreadable rating cannot be recomputed, so it is not ready", () => {
    const short = { ...HIGH, personas: HIGH.personas.slice(0, 3) };
    expect(recomputeBand(short)).toBeNull();
    expect(evaluateGate(with_((i) => (i.persona.result = short))).reasons).toEqual(["SCORE_NOT_READY"]);
    const broken = { ...HIGH, personas: HIGH.personas.map((p) => ({ ...p, ratings: [] })) };
    expect(recomputeBand(broken)).toBeNull();
    expect(recomputeBand(null)).toBeNull();
  });

  it("bandReaches orders LOW < MEDIUM < HIGH", () => {
    expect(bandReaches("HIGH", "HIGH")).toBe(true);
    expect(bandReaches("MEDIUM", "HIGH")).toBe(false);
    expect(bandReaches("MEDIUM", "MEDIUM")).toBe(true);
    expect(bandReaches("LOW", "MEDIUM")).toBe(false);
    expect(bandReaches("HIGH", "MEDIUM")).toBe(true);
  });
});

describe("the contact", () => {
  const c = (connection_state: GateContact["connection_state"], last_request_at: string | null = null): GateContact => ({ connection_state, last_request_at });
  it.each([
    ["CONNECTED", true],
    ["REQUEST_QUEUED", true],
    ["REQUEST_PENDING", true],
    ["NOT_CONNECTED", true],
    ["NOT_ACCEPTED", false],
    ["UNKNOWN", false],
  ] as const)("%s is allowed: %s", (state, allowed) => {
    expect(contactAllowed(c(state), AT)).toBe(allowed);
  });

  it("not connected, with a request made less than the re-request block ago, is not allowed; at the block it is", () => {
    const day = 86_400_000;
    const sent = (days: number) => new Date(AT.getTime() - days * day).toISOString();
    expect(contactAllowed(c("NOT_CONNECTED", sent(LINKEDIN_REREQUEST_BLOCK_DAYS - 1)), AT)).toBe(false);
    expect(contactAllowed(c("NOT_CONNECTED", sent(LINKEDIN_REREQUEST_BLOCK_DAYS)), AT)).toBe(true);
    expect(evaluateGate(with_((i) => (i.contact = c("NOT_CONNECTED", sent(5))))).reasons).toEqual(["CONTACT_NOT_ALLOWED"]);
  });
});

describe("the numbers and the companion", () => {
  it("the month's 200 drafts are a rule for WRITING a draft, not for releasing one: the gate has no input for the month, and a draft that exists is never held because the month is full", () => {
    expect(AUTOPILOT_MONTHLY_DRAFTS).toBe(200);
    const input = good();
    expect(Object.keys(input.limits).sort()).toEqual(["releaseDailyCap", "releasedToday"]);
    expect(evaluateGate(input).release).toBe(true);
  });

  it("today's releases are used up at the companion's daily limit", () => {
    expect(evaluateGate(with_((i) => (i.limits.releasedToday = i.limits.releaseDailyCap - 1))).release).toBe(true);
    expect(evaluateGate(with_((i) => (i.limits.releasedToday = i.limits.releaseDailyCap))).reasons).toEqual(["LIMIT_REACHED"]);
  });

  it.each([
    ["off", { enabled: false, paused: false, killSwitch: false, devices: 1 }],
    ["paused", { enabled: true, paused: true, killSwitch: false, devices: 1 }],
    ["stopped (kill switch)", { enabled: true, paused: false, killSwitch: true, devices: 1 }],
    ["no paired computer", { enabled: true, paused: false, killSwitch: false, devices: 0 }],
  ])("a companion that is %s blocks", (_name, companion) => {
    expect(evaluateGate(with_((i) => (i.companion = companion))).reasons).toEqual(["COMPANION_NOT_READY"]);
  });

  it("a companion state that could not be read blocks", () => {
    expect(evaluateGate(with_((i) => (i.companion = null))).reasons).toEqual(["COMPANION_NOT_READY"]);
  });
});

describe("the research needs a person's look when it was flagged or redone after the draft", () => {
  const created = "2026-12-16T09:00:00.000Z";
  it("flagged research, research that ended after the draft was written, and research that could not be read all need a look; older research does not", () => {
    expect(researchNeedsLook({ endedAt: "2026-12-10T00:00:00.000Z", injectionFlagged: false }, created)).toBe(false);
    expect(researchNeedsLook({ endedAt: null, injectionFlagged: false }, created)).toBe(false);
    expect(researchNeedsLook({ endedAt: "2026-12-10T00:00:00.000Z", injectionFlagged: true }, created)).toBe(true);
    expect(researchNeedsLook({ endedAt: "2026-12-16T09:00:00.001Z", injectionFlagged: false }, created)).toBe(true);
    expect(researchNeedsLook({ endedAt: created, injectionFlagged: false }, created)).toBe(false); // the same moment is not "after"
    expect(researchNeedsLook({ endedAt: "not a time", injectionFlagged: false }, created)).toBe(true);
    expect(researchNeedsLook(null, created)).toBe(true);
  });

  it("the gate reports RESEARCH_NEEDS_LOOK for each of them and for nothing else", () => {
    for (const research of [{ endedAt: "2026-12-16T09:30:00.000Z", injectionFlagged: false }, { endedAt: null, injectionFlagged: true }, null]) {
      const r = evaluateGate(with_((i) => (i.research = research)));
      expect(r.release).toBe(false);
      expect(r.reasons).toEqual(["RESEARCH_NEEDS_LOOK"]);
    }
  });
});

describe("a stored score that does not parse is not a score", () => {
  const damaged: [string, (r: PersonaScoreResult) => unknown][] = [
    ["a rating out of range", (r) => ({ ...r, personas: r.personas.map((p, n) => (n === 0 ? { ...p, ratings: p.ratings.map((x, k) => (k === 0 ? { ...x, rating: 9 } : x)) } : p)) })],
    ["a rating that is not a whole number", (r) => ({ ...r, personas: r.personas.map((p, n) => (n === 0 ? { ...p, ratings: p.ratings.map((x, k) => (k === 0 ? { ...x, rating: 4.5 } : x)) } : p)) })],
    ["a criterion rated twice", (r) => ({ ...r, personas: r.personas.map((p, n) => (n === 0 ? { ...p, ratings: p.ratings.map((x) => ({ ...x, criterion: p.ratings[0]!.criterion })) } : p)) })],
    ["four readers instead of five", (r) => ({ ...r, personas: r.personas.slice(0, 4) })],
    ["a reader with no ratings", (r) => ({ ...r, personas: r.personas.map((p, n) => (n === 0 ? { ...p, ratings: [] } : p)) })],
    ["a band that is not a band", (r) => ({ ...r, band: "EXCELLENT" })],
    ["a number as text", (r) => ({ ...r, overall: "100" })],
    ["a missing list of readers", (r) => ({ ...r, personas: undefined })],
    ["nothing at all", () => ({})],
    ["a string", () => "HIGH"],
  ];
  it.each(damaged)("%s: no band is recomputed and the gate says SCORE_NOT_READY (never BAND_TOO_LOW, never a release)", (_name, damage) => {
    expect(recomputeBand(damage(HIGH) as PersonaScoreResult)).toBeNull();
    const r = evaluateGate(with_((i) => (i.persona.result = damage(HIGH) as PersonaScoreResult)));
    expect(r).toMatchObject({ release: false, reasons: ["SCORE_NOT_READY"], band: null, overall: null });
  });

  it("a well-formed result still recomputes", () => {
    expect(recomputeBand(HIGH)).toEqual({ band: "HIGH", overall: 100, lowest: 100 });
  });
});

describe("Autopilot off or paused releases nothing and holds nothing", () => {
  it.each([
    ["off", { enabled: false, paused: false, minBand: "HIGH" as const }],
    ["paused", { enabled: true, paused: true, minBand: "HIGH" as const }],
  ])("%s", (_name, settings) => {
    expect(evaluateGate(with_((i) => (i.settings = settings)))).toEqual({ release: false, reasons: [], band: null, overall: null, inactive: true });
  });
});

describe("the gate never throws", () => {
  it("garbage in is a refusal, not an exception", () => {
    const garbage = { ...good(), draft: null, persona: undefined } as unknown as GateInput;
    let r: ReturnType<typeof evaluateGate> | undefined;
    expect(() => (r = evaluateGate(garbage))).not.toThrow();
    expect(r?.release).toBe(false);
    expect(() => evaluateGate(undefined as unknown as GateInput)).not.toThrow();
    expect(evaluateGate(undefined as unknown as GateInput).release).toBe(false);
  });
});

describe("waiting for the score and rewriting", () => {
  const created = (minutesAgo: number) => new Date(AT.getTime() - minutesAgo * 60_000).toISOString();
  it("a draft whose only problem is the missing score is left waiting for SCORE_WAIT_MINUTES, then shown as held", () => {
    expect(isStillWaitingForScore(["SCORE_NOT_READY"], created(SCORE_WAIT_MINUTES - 1), AT)).toBe(true);
    expect(isStillWaitingForScore(["SCORE_NOT_READY"], created(SCORE_WAIT_MINUTES), AT)).toBe(false);
    expect(isStillWaitingForScore(["SCORE_NOT_READY", "NO_CONTACT"], created(1), AT)).toBe(false); // another reason: held at once
    expect(isStillWaitingForScore([], created(1), AT)).toBe(false);
  });

  it("a rewrite is the answer only when the band is the one and only problem", () => {
    expect(shouldRewrite(["BAND_TOO_LOW"])).toBe(true);
    expect(shouldRewrite(["BAND_TOO_LOW", "REWRITES_USED"])).toBe(false);
    expect(shouldRewrite(["BAND_TOO_LOW", "NO_CONTACT"])).toBe(false);
    expect(shouldRewrite([])).toBe(false);
  });
});

describe("the source stays pure", () => {
  it("no console, no network, no database, no clock, and it names no approve or send action", async () => {
    const { readFileSync } = await import("node:fs");
    const src = readFileSync("lib/domain/draft-gate.ts", "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/[^\n]*/g, "");
    expect(src).not.toMatch(/console\.|fetch\(|new Date\(\)|Date\.now\(|from "@\/lib\/server|from "\.\.\/server|supabase/);
    expect(src).not.toMatch(/"APPROVED"|\bapprove\w*\s*\(|"SENT"/);
  });
});
