/**
 * CR014-PS08: The honesty label is on every result. Plan: PS-AC8 (project-docs/cr014-persona-scoring.md section 8, case 8). Decision P7 (beside every result:
 * "An AI estimate made from this company's public facts and your ICP. It is not a prediction of replies, and it does not replace your decision.") and P10.
 *
 * Layer 1 (always runs, offline): the label is pinned to the approved words (read from the design document as well as from the contract), the view
 * schema refuses any other label or a missing one in every state, the label of a reader is always "AI hypothesis" and cannot be set by the AI, and the
 * wording makes no promise (no prediction, no guarantee, no percentage).
 * Layer 2 (live, route level): skipped until CR014_READY=1. The label is in the raw answer of every route and every state: never scored, a result, a refused
 * draft, a failed scoring (CONTROLLABLE AI, CR014_DOMAIN_INVALID), and the finished task. A static presence check of the persona panel starts by itself
 * when the panel's file arrives (WS-FE).
 *
 * Test name -> requirement
 *   "CR014-PS08 layer 1: ..."   PS-AC8  P7, P10  (contract)
 *   "CR014-PS08 layer 2: ..."   PS-AC8  P7, P10  (route)
 *   "CR014-PS08 screen: ..."    PS-AC8  P7       (static presence check of the panel)
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PERSONA_SCORE_LABEL, PersonaResultItem, PersonaScoreProposal, PersonaScoreView, PersonaTaskStatus, computePersonaResult } from "../../lib/contracts/persona-score";
import { announceSkip, appBase, live } from "../support/env";
import { createHarness, type Harness } from "../support/supabase";
import { rejectDraft, seedScenario, type Scenario } from "../support/m5";
import {
  CR014, RESULTS, cr014SkipReason, getPersonaScoresRaw, makePersonaWorld, personaScreenFiles, rawProposal, readRepo, scorePersonas, scorePersonasRaw, viewOf, type PersonaWorld,
} from "./CR014-support";

const skip = cr014SkipReason(true);
announceSkip("CR014-PS08", skip);

const STATES: { state: string; over: Record<string, unknown> }[] = [
  { state: "NOT_SCORED", over: { state: "NOT_SCORED", result: null, scored_at: null, scorings_used: 0 } },
  { state: "PENDING", over: { state: "PENDING", result: null, scored_at: null, can_score: false } },
  { state: "READY", over: { state: "READY" } },
  { state: "FAILED", over: { state: "FAILED", result: null, scored_at: null, failure: "The answer did not pass our checks." } },
];

describe("CR014-PS08 layer 1: the label is fixed and on every view", () => {
  it("CR014-PS08 layer 1: the label is the owner-approved sentence (it is in the design document word for word)", () => {
    expect(PERSONA_SCORE_LABEL).toBe("An AI estimate made from this company's public facts and your ICP. It is not a prediction of replies, and it does not replace your decision.");
    const doc = readRepo("project-docs/cr014-persona-scoring.md");
    expect(doc.length, "the design document is in this checkout").toBeGreaterThan(0);
    expect(doc.includes(PERSONA_SCORE_LABEL), "the design document (decision P7) carries the same sentence").toBe(true);
  });

  it("CR014-PS08 layer 1: the wording makes no promise: it says estimate, names its basis, denies prediction and keeps the decision with the person", () => {
    expect(PERSONA_SCORE_LABEL).toMatch(/\bestimate\b/i);
    expect(PERSONA_SCORE_LABEL).toMatch(/public facts/);
    expect(PERSONA_SCORE_LABEL).toMatch(/ICP/);
    expect(PERSONA_SCORE_LABEL).toMatch(/not a prediction of replies/);
    expect(PERSONA_SCORE_LABEL).toMatch(/does not replace your decision/);
    expect(PERSONA_SCORE_LABEL.replace("not a prediction of replies", ""), "no other promise").not.toMatch(/predict|guarantee|will (reply|respond)|likely to (reply|respond)|\d\s?%|reply rate|conversion/i);
    expect(PERSONA_SCORE_LABEL.length).toBeLessThan(200);
  });

  for (const { state, over } of STATES) {
    it(`CR014-PS08 layer 1: a ${state} view needs the label: the fixed one is accepted, any other, an empty one and a missing one are refused`, () => {
      expect(PersonaScoreView.safeParse(viewOf(over)).success, "the fixed label").toBe(true);
      for (const bad of ["", " ", "A guaranteed 90% reply rate", PERSONA_SCORE_LABEL.slice(0, 60), `${PERSONA_SCORE_LABEL} `, PERSONA_SCORE_LABEL.toUpperCase(), "An AI estimate.", null, 42]) {
        expect(PersonaScoreView.safeParse(viewOf({ ...over, label: bad })).success, `${state} with label ${JSON.stringify(bad)}`).toBe(false);
      }
      expect(PersonaScoreView.safeParse(viewOf({ ...over, label: undefined })).success, `${state} with no label`).toBe(false);
    });
  }

  it("CR014-PS08 layer 1: the answer of the task route carries the same label inside `done`", () => {
    expect(PersonaTaskStatus.safeParse({ status: "done", scores: viewOf() }).success).toBe(true);
    expect(PersonaTaskStatus.safeParse({ status: "done", scores: viewOf({ label: "Reply probability: high" }) }).success).toBe(false);
  });

  it("CR014-PS08 layer 1: every reader is an AI hypothesis, and the AI cannot call a reader anything else", () => {
    for (const p of RESULTS.HIGH.personas) expect(p.label).toBe("AI_HYPOTHESIS");
    expect(PersonaResultItem.safeParse({ ...RESULTS.HIGH.personas[0], label: "MEASURED" }).success).toBe(false);
    expect(PersonaResultItem.safeParse({ ...RESULTS.HIGH.personas[0], label: "VERIFIED_SOURCE" }).success).toBe(false);
    const raw = rawProposal([14, 14, 14, 14, 14]);
    raw.personas.forEach((p) => Object.assign(p, { label: "VERIFIED_SOURCE" }));
    expect(computePersonaResult(PersonaScoreProposal.parse(raw)).personas.every((p) => p.label === "AI_HYPOTHESIS")).toBe(true);
  });

  it("CR014-PS08 layer 1: a result with one reader missing its label is refused inside a view", () => {
    const { label: _label, ...unlabelled } = RESULTS.HIGH.personas[0];
    void _label;
    const broken = { ...RESULTS.HIGH, personas: [unlabelled, ...RESULTS.HIGH.personas.slice(1)] };
    expect(PersonaScoreView.safeParse(viewOf({ result: broken })).success).toBe(false);
  });
});

describe.skipIf(!!skip)("CR014-PS08 layer 2: the label is in the raw answer of every route and every state", () => {
  let h: Harness;
  let w: PersonaWorld;
  let fresh: Scenario;
  let scored: Scenario;
  let rejected: Scenario;
  let failed: Scenario | null = null;
  const labelOf = (json: unknown): unknown => (json as { label?: unknown } | null)?.label;

  beforeAll(async () => {
    h = createHarness(live!, { appBase });
    w = await makePersonaWorld(h, "cr014ps08");
    fresh = await seedScenario(w, { draft: {} });
    scored = await seedScenario(w, { draft: {} });
    rejected = await seedScenario(w, { draft: {} });
    await rejectDraft(w.reviewer, rejected.draftId!);
    if (CR014.domain.invalid) failed = await seedScenario(w, { draft: {}, domain: CR014.domain.invalid });
  }, 400_000);
  afterAll(async () => { await h?.cleanup(); }, 120_000);

  it("CR014-PS08 layer 2: a draft never scored already shows the label (state NOT_SCORED), for every role", async () => {
    for (const who of [w.admin, w.reviewer, w.researcher, w.both]) {
      const res = await getPersonaScoresRaw(who, fresh.draftId!);
      expect(res.status).toBe(200);
      expect(labelOf(res.json)).toBe(PERSONA_SCORE_LABEL);
      expect((res.json as { state: string }).state).toBe("NOT_SCORED");
    }
  });

  it("CR014-PS08 layer 2: the answer that starts a scoring, and every read after it, carries the label", async () => {
    const post = await scorePersonasRaw(w.reviewer, scored.draftId!);
    expect([201, 202], `HTTP ${post.status}: ${post.text.slice(0, 200)}`).toContain(post.status);
    if (post.status === 201) expect(labelOf(post.json), "the view the POST answers with").toBe(PERSONA_SCORE_LABEL);
    else expect(post.json, "on the file queue the POST answers a pending task: the label is on the reads below").toMatchObject({ status: "waiting_for_ai" });
    for (const who of [w.admin, w.reviewer, w.researcher, w.both]) expect(labelOf((await getPersonaScoresRaw(who, scored.draftId!)).json)).toBe(PERSONA_SCORE_LABEL);
  });

  it("CR014-PS08 layer 2: a refused draft (REJECTED) still answers with the label", async () => {
    const res = await getPersonaScoresRaw(w.reviewer, rejected.draftId!);
    expect(res.status).toBe(200);
    expect(labelOf(res.json)).toBe(PERSONA_SCORE_LABEL);
  });

  it.skipIf(!CR014.domain.invalid)("CR014-PS08 layer 2: NEEDS CONTROLLABLE AI (CR014_DOMAIN_INVALID): a failed scoring shows the label too, with its plain reason", async () => {
    const { view } = await scorePersonas(w.reviewer, failed!.draftId!);
    expect(view.state).toBe("FAILED");
    expect(view.failure, "a plain reason").toBeTruthy();
    expect(labelOf((await getPersonaScoresRaw(w.reviewer, failed!.draftId!)).json)).toBe(PERSONA_SCORE_LABEL);
  });
});

const screens = personaScreenFiles();
describe.skipIf(screens.length === 0)("CR014-PS08 screen: the persona panel shows the label beside the result (static presence check)", () => {
  it("CR014-PS08 screen: the panel code shows the label of the view (or the contract's text) and no second wording of its own", () => {
    const all = screens.map((f) => f.text).join("\n");
    expect(/\.label\b|PERSONA_SCORE_LABEL/.test(all), "the panel shows the fixed label").toBe(true);
    expect(all, "no private promise about replies").not.toMatch(/reply rate|chance of (a )?repl|will (reply|respond)|guaranteed/i);
  });
});
if (screens.length === 0) {
  describe("CR014-PS08 screen: the persona panel shows the label beside the result (static presence check)", () => {
    it.skip("PENDING: the persona panel is not in this checkout yet (WS-FE); this case starts checking by itself when a file under components/approvals names the persona API", () => { /* skipped */ });
  });
}
