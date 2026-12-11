/**
 * CR014-PS07: A Low band shows the warning; any other band does not. Plan: PS-AC7 (project-docs/cr014-persona-scoring.md section 8, case 7).
 * Decision P4 (a Low band shows a plain warning and never blocks Approve).
 *
 * Layer 1 (always runs, offline): the view schema accepts the fixed warning exactly when the band of the result is LOW and refuses every other pairing, in
 * every state that can carry a result (READY, and a pending or failed re-score that keeps the old result); the warning text is the fixed plain sentence and
 * does not say that anything is blocked; 200 random results are paired with the right warning by the band the code computed.
 * Layer 2 (live, route level): skipped until CR014_READY=1. A real result has the warning exactly when its band is Low. The cases that need a chosen
 * band need a CONTROLLABLE AI (CR014_DOMAIN_LOW, CR014_DOMAIN_MEDIUM, CR014_DOMAIN_HIGH, CR014_DOMAIN_MIXED). A static check of the persona panel
 * starts by itself when the panel's file arrives (WS-FE); it is a presence check of the code, not a click test.
 *
 * Test name -> requirement
 *   "CR014-PS07 layer 1: ..."   PS-AC7  P4  (contract)
 *   "CR014-PS07 layer 2: ..."   PS-AC7  P4  (route)
 *   "CR014-PS07 screen: ..."    PS-AC7  P4  (static presence check of the panel)
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PERSONA_LOW_WARNING, PersonaScoreView, PersonaTaskStatus, computePersonaResult, PersonaScoreProposal } from "../../lib/contracts/persona-score";
import { announceSkip, appBase, live } from "../support/env";
import { createHarness, type Harness } from "../support/supabase";
import { getDraft, getQueue, seedScenario, type Scenario } from "../support/m5";
import {
  CR014, RESULTS, SOME_UUID, cr014SkipReason, expectFixedTexts, getPersonaScoresRaw, makePersonaWorld, personaScreenFiles, prng, rawProposal, scorePersonas, viewOf, type PersonaWorld,
} from "./CR014-support";

const skip = cr014SkipReason(true);
announceSkip("CR014-PS07", skip);

describe("CR014-PS07 layer 1: the warning is there exactly when the band is Low", () => {
  it("CR014-PS07 layer 1: every pairing of band and warning: only (Low, the fixed warning) and (High or Medium, none) are valid", () => {
    for (const band of ["HIGH", "MEDIUM", "LOW"] as const) {
      const result = RESULTS[band];
      expect(result.band).toBe(band);
      const good = band === "LOW" ? PERSONA_LOW_WARNING : null;
      expect(PersonaScoreView.safeParse(viewOf({ result, warning: good })).success, `${band} with the right warning`).toBe(true);
      expect(PersonaScoreView.safeParse(viewOf({ result, warning: band === "LOW" ? null : PERSONA_LOW_WARNING })).success, `${band} with the wrong one`).toBe(false);
    }
  });

  it("CR014-PS07 layer 1: the warning must be the fixed sentence, word for word (a shortened, reworded or empty one is refused)", () => {
    const low = RESULTS.LOW;
    for (const bad of ["", " ", "Low confidence", "Low confidence: at least one likely reader may not respond well.", `${PERSONA_LOW_WARNING} `, PERSONA_LOW_WARNING.toUpperCase(), "Warning: this draft is bad. Do not send it."]) {
      expect(PersonaScoreView.safeParse(viewOf({ result: low, warning: bad })).success, JSON.stringify(bad)).toBe(false);
    }
    expect(PersonaScoreView.safeParse(viewOf({ result: low, warning: undefined })).success, "a missing warning field").toBe(false);
  });

  it("CR014-PS07 layer 1: a pending or failed re-score that keeps an old Low result still shows the warning, and one with no result never does", () => {
    for (const state of ["PENDING", "FAILED"] as const) {
      const extra = state === "FAILED" ? { failure: "The answer did not pass our checks." } : {};
      expect(PersonaScoreView.safeParse(viewOf({ state, result: RESULTS.LOW, warning: PERSONA_LOW_WARNING, can_score: false, ...extra })).success, `${state} with an old Low result`).toBe(true);
      expect(PersonaScoreView.safeParse(viewOf({ state, result: RESULTS.LOW, warning: null, ...extra })).success, `${state} with an old Low result and no warning`).toBe(false);
      expect(PersonaScoreView.safeParse(viewOf({ state, result: RESULTS.HIGH, warning: null, ...extra })).success, `${state} with an old High result`).toBe(true);
      expect(PersonaScoreView.safeParse(viewOf({ state, result: null, scored_at: null, warning: null, ...extra })).success, `${state} with no result`).toBe(true);
      expect(PersonaScoreView.safeParse(viewOf({ state, result: null, scored_at: null, warning: PERSONA_LOW_WARNING, ...extra })).success, `${state} with no result but a warning`).toBe(false);
    }
    expect(PersonaScoreView.safeParse(viewOf({ state: "NOT_SCORED", result: null, scored_at: null, warning: PERSONA_LOW_WARNING, scorings_used: 0 })).success).toBe(false);
  });

  it("CR014-PS07 layer 1: the same rule holds inside the answer of the task route (done)", () => {
    const done = (result: unknown, warning: unknown) => PersonaTaskStatus.safeParse({ status: "done", scores: viewOf({ result, warning }) }).success;
    expect(done(RESULTS.LOW, PERSONA_LOW_WARNING)).toBe(true);
    expect(done(RESULTS.LOW, null)).toBe(false);
    expect(done(RESULTS.MEDIUM, PERSONA_LOW_WARNING)).toBe(false);
    expect(done(RESULTS.HIGH, null)).toBe(true);
  });

  it("CR014-PS07 layer 1: the warning is plain words that ask the reader to read the comments and decide: it says nothing is blocked", () => {
    expect(PERSONA_LOW_WARNING).toMatch(/^Low confidence/);
    expect(PERSONA_LOW_WARNING).toMatch(/read the comments/i);
    expect(PERSONA_LOW_WARNING).toMatch(/\bdecide\b/i);
    expect(PERSONA_LOW_WARNING, "it must not read like a rule").not.toMatch(/blocked|cannot approve|can't approve|may not approve|do not approve|do not send|must not|not allowed|forbidden/i);
    expect(PERSONA_LOW_WARNING.length).toBeLessThan(200);
  });

  it("CR014-PS07 layer 1: 200 random results each go with the warning the BAND (computed by code) calls for", () => {
    const rand = prng(707);
    const seen = { HIGH: 0, MEDIUM: 0, LOW: 0 };
    for (let n = 0; n < 200; n++) {
      // half the sample is uniform (mostly Low: the lowest of five readers is usually unhappy), half leans happy (11 to 20), so every band is met
      const sums = Array.from({ length: 5 }, () => (n % 2 === 0 ? 4 + Math.floor(rand() * 17) : 11 + Math.floor(rand() * 10)));
      const result = computePersonaResult(PersonaScoreProposal.parse(rawProposal(sums)));
      seen[result.band]++;
      const warning = result.band === "LOW" ? PERSONA_LOW_WARNING : null;
      expect(PersonaScoreView.safeParse(viewOf({ result, warning })).success, sums.join(",")).toBe(true);
      expect(PersonaScoreView.safeParse(viewOf({ result, warning: warning === null ? PERSONA_LOW_WARNING : null })).success, `${sums.join(",")} with the other warning`).toBe(false);
    }
    expect(seen.LOW, "the sample holds Low results").toBeGreaterThan(10);
    expect(seen.MEDIUM, "and Medium ones").toBeGreaterThan(5);
    expect(seen.HIGH, "and High ones").toBeGreaterThan(5);
  });

  it("CR014-PS07 layer 1: the warning does not depend on the draft id, the version or the number of scorings", () => {
    for (const over of [{ draft_version: 5 }, { scorings_used: 3, can_score: false }, { draft_id: SOME_UUID }]) {
      expect(PersonaScoreView.safeParse(viewOf({ result: RESULTS.LOW, warning: PERSONA_LOW_WARNING, ...over })).success).toBe(true);
    }
  });
});

describe.skipIf(!!skip)("CR014-PS07 layer 2: a real result shows the warning exactly when its band is Low", () => {
  let h: Harness;
  let w: PersonaWorld;
  let s: Scenario;
  const chosen: Record<string, Scenario> = {};

  beforeAll(async () => {
    h = createHarness(live!, { appBase });
    w = await makePersonaWorld(h, "cr014ps07");
    s = await seedScenario(w, { draft: {} });
    for (const key of ["high", "medium", "low", "mixed"] as const) {
      const domain = CR014.domain[key];
      if (domain) chosen[key] = await seedScenario(w, { draft: {}, domain });
    }
  }, 400_000);
  afterAll(async () => { await h?.cleanup(); }, 120_000);

  it("CR014-PS07 layer 2: whatever band the scoring gives, the warning is the fixed sentence if it is Low and null if it is not", async () => {
    const { view } = await scorePersonas(w.reviewer, s.draftId!);
    expectFixedTexts(view);
    const raw = (await getPersonaScoresRaw(w.admin, s.draftId!)).json as { warning: unknown; result: { band: string } };
    expect(raw.warning, "the raw answer, not only the parsed one").toBe(raw.result.band === "LOW" ? PERSONA_LOW_WARNING : null);
  });

  for (const key of ["low", "medium", "high", "mixed"] as const) {
    const lowKey = key === "low";
    it.skipIf(!CR014.domain[key])(`CR014-PS07 layer 2: NEEDS CONTROLLABLE AI (CR014_DOMAIN_${key.toUpperCase()}): ${lowKey ? "a Low result shows the warning on the score route, the queue and the approval view's score" : "a result that is not Low shows no warning"}`, async () => {
      const id = chosen[key].draftId!;
      const { view } = await scorePersonas(w.reviewer, id);
      expect(view.result!.band).toBe(lowKey ? "LOW" : key === "mixed" ? "MEDIUM" : key.toUpperCase());
      expect(view.warning).toBe(lowKey ? PERSONA_LOW_WARNING : null);
      for (const who of [w.admin, w.researcher, w.reviewer, w.both]) expect((await getPersonaScoresRaw(who, id)).json).toMatchObject({ warning: lowKey ? PERSONA_LOW_WARNING : null });
      expect((await getDraft(w.reviewer, id)).persona?.band, "the approval view's summary").toBe(view.result!.band);
      expect((await getQueue(w.reviewer)).items.find((i) => i.id === id)?.persona?.band, "the queue chip").toBe(view.result!.band);
      expect((await getDraft(w.reviewer, id)).can.approve, "a Low band never switches Approve off").toBe(true);
    });
  }
});

const screens = personaScreenFiles();
describe.skipIf(screens.length === 0)("CR014-PS07 screen: the persona panel shows the server's warning (static presence check)", () => {
  it("CR014-PS07 screen: the panel code reads the warning from the view (or uses the contract's text) and does not turn Approve off for it", () => {
    const all = screens.map((f) => f.text).join("\n");
    expect(/\.warning\b|PERSONA_LOW_WARNING/.test(all), "the panel shows the warning of the view").toBe(true);
    for (const f of screens) {
      const bad = f.text.split(/\r?\n/).filter((l) => /disabled/i.test(l) && /persona|band|warning/i.test(l));
      expect(bad, f.path).toEqual([]);
    }
  });
});
if (screens.length === 0) {
  describe("CR014-PS07 screen: the persona panel shows the server's warning (static presence check)", () => {
    it.skip("PENDING: the persona panel is not in this checkout yet (WS-FE); this case starts checking by itself when a file under components/approvals names the persona API", () => { /* skipped */ });
  });
}
