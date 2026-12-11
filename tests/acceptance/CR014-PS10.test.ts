/**
 * CR014-PS10: The fourth scoring of one version is refused (429). Plan: PS-AC10 (project-docs/cr014-persona-scoring.md section 8, case 10).
 * Decision P5: up to 3 scorings per version (1 automatic and 2 asked for by a person), so nobody can click until the score looks good and AI use is capped.
 *
 * Layer 1 (always runs, offline): the limit is 3 in the contract, in the view's `scorings_max` (a literal) and as the shared error code RATE_LIMITED.
 * Layer 2 (live, route level): skipped until CR014_READY=1. On a seeded draft (nothing scored yet) three POSTs are scored and the fourth, fifth and sixth
 * answer 429 RATE_LIMITED for every role; the count, the last result and the audit show exactly three scorings; another version and another draft are not
 * affected; two POSTs at the same moment with one place left start exactly one; a draft that WAS written by the system (its first scoring is the automatic
 * one) allows exactly two more.
 * ASSUMPTION for the coordinator to confirm: the refusal is 429 with the shared error code RATE_LIMITED and a plain reason, a refusal writes no
 * PERSONA_SCORE_REQUESTED row, and a second POST while one is pending is 409 CONFLICT (design section 5), so the racing case accepts 409 or 429 for the loser.
 *
 * Test name -> requirement
 *   "CR014-PS10 layer 1: ..."   PS-AC10  P5  (contract)
 *   "CR014-PS10 layer 2: ..."   PS-AC10  P5  (route)
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ApiError } from "../../lib/contracts/org";
import { PERSONA_SCORE_MAX_PER_VERSION, PersonaScoreView } from "../../lib/contracts/persona-score";
import { announceSkip, appBase, live } from "../support/env";
import { createHarness, type Harness } from "../support/supabase";
import { CLEAN_SUBJECT, editedSegments } from "../fixtures/drafts";
import { draftTexts, editDraft, expectPlainError, generateDraft, seedScenario, textLeaks, type Scenario } from "../support/m5";
import { cr014SkipReason, getPersonaScores, makePersonaWorld, personaAuditRows, rowsOfDraft, scorePersonas, scorePersonasRaw, viewOf, waitFor, type PersonaWorld } from "./CR014-support";

const skip = cr014SkipReason(true);
announceSkip("CR014-PS10", skip);

const started = (status: number): boolean => status === 201 || status === 202;

describe("CR014-PS10 layer 1: three scorings of one version, no more", () => {
  it("CR014-PS10 layer 1: the limit is 3: one automatic scoring and two asked for by a person", () => {
    expect(PERSONA_SCORE_MAX_PER_VERSION).toBe(3);
    expect(PERSONA_SCORE_MAX_PER_VERSION - 1, "scorings a person may ask for").toBe(2);
  });

  it("CR014-PS10 layer 1: a view names the limit as exactly 3 (any other number is refused), and the count is a whole number from 0", () => {
    expect(PersonaScoreView.safeParse(viewOf({ scorings_max: 3 })).success).toBe(true);
    for (const bad of [0, 1, 2, 4, 5, 10, 100, "3", null, undefined]) expect(PersonaScoreView.safeParse(viewOf({ scorings_max: bad })).success, `max ${String(bad)}`).toBe(false);
    for (const used of [0, 1, 2, 3]) expect(PersonaScoreView.safeParse(viewOf({ scorings_used: used, can_score: used < 3 })).success, `used ${used}`).toBe(true);
    for (const bad of [-1, 1.5, "1", null, undefined]) expect(PersonaScoreView.safeParse(viewOf({ scorings_used: bad })).success, `used ${String(bad)}`).toBe(false);
  });

  it("CR014-PS10 layer 1: a view with the limit reached says no more scoring (can_score false) and still carries its last result", () => {
    expect(PersonaScoreView.safeParse(viewOf({ scorings_used: 3, can_score: false })).success).toBe(true);
  });

  it("CR014-PS10 layer 1: the refusal has a shared error code, RATE_LIMITED, with a plain message", () => {
    expect(ApiError.safeParse({ error: { code: "RATE_LIMITED", message: "This version has been scored 3 times. Edit the draft to score it again." } }).success).toBe(true);
    expect(ApiError.safeParse({ error: { code: "TOO_MANY_SCORES", message: "x" } }).success).toBe(false);
  });
});

describe.skipIf(!!skip)("CR014-PS10 layer 2: the fourth scoring of one version is refused", () => {
  let h: Harness;
  let w: PersonaWorld;
  let s: Scenario;
  let other: Scenario;
  const requested = async (id: string): Promise<number> => rowsOfDraft(await personaAuditRows(h, w.org.id), id, "PERSONA_SCORE_REQUESTED").length;

  beforeAll(async () => {
    h = createHarness(live!, { appBase });
    w = await makePersonaWorld(h, "cr014ps10");
    s = await seedScenario(w, { draft: { requestedBy: null } });
    other = await seedScenario(w, { draft: {} });
  }, 300_000);
  afterAll(async () => { await h?.cleanup(); }, 120_000);

  it("CR014-PS10 layer 2: a seeded draft starts with no scoring used, three allowed and scoring possible", async () => {
    const v = await getPersonaScores(w.reviewer, s.draftId!);
    expect([v.scorings_used, v.scorings_max, v.can_score, v.state]).toEqual([0, 3, true, "NOT_SCORED"]);
  });

  it("CR014-PS10 layer 2: the first three POSTs are scored, and the count follows: 1, 2, 3", async () => {
    for (const [i, who] of [w.reviewer, w.researcher, w.admin].entries()) {
      const { view } = await scorePersonas(who, s.draftId!);
      expect(view.state, `scoring ${i + 1}`).toBe("READY");
      expect(view.scorings_used, `scoring ${i + 1}`).toBe(i + 1);
    }
    expect(await requested(s.draftId!), "three requests audited").toBe(3);
  });

  it("CR014-PS10 layer 2: the fourth POST is refused with 429 RATE_LIMITED and a plain reason that carries no draft text", async () => {
    const res = await scorePersonasRaw(w.reviewer, s.draftId!);
    expectPlainError(res, 429, "RATE_LIMITED");
    expect(textLeaks(res.text, draftTexts(s.subject!, s.segments!)), "no draft text in the refusal").toEqual([]);
  });

  it("CR014-PS10 layer 2: the refusal changed nothing: still three scorings, the last result kept, no fourth request audited, scoring no longer offered", async () => {
    const v = await getPersonaScores(w.reviewer, s.draftId!);
    expect([v.state, v.scorings_used, v.can_score]).toEqual(["READY", 3, false]);
    expect(v.result, "the last good result stays").not.toBeNull();
    expect(await requested(s.draftId!)).toBe(3);
  });

  it("CR014-PS10 layer 2: the fifth and sixth POSTs, by every role, are refused the same way (no role can go past the limit)", async () => {
    for (const who of [w.admin, w.researcher, w.both, w.reviewer, w.reviewer]) expectPlainError(await scorePersonasRaw(who, s.draftId!), 429, "RATE_LIMITED");
    expect((await getPersonaScores(w.reviewer, s.draftId!)).scorings_used).toBe(3);
    expect(await requested(s.draftId!)).toBe(3);
  });

  it("CR014-PS10 layer 2: the limit is per version: an edit makes version 2, which can be scored again (the old version stays at 3)", async () => {
    const v2 = await editDraft(w.reviewer, s.draftId!, { subject: CLEAN_SUBJECT, segments: editedSegments({ leeds: s.ids.leeds!, careers: s.ids.careers! }, w.sender) });
    const scores = await waitFor(() => getPersonaScores(w.reviewer, v2.id), (v) => v.state !== "PENDING", "version 2 is not pending", 90_000, 2_000);
    expect(scores.scorings_used, "version 2 has a count of its own").toBeLessThan(3);
    expect(scores.can_score).toBe(true);
    const next = await scorePersonasRaw(w.reviewer, v2.id);
    expect(started(next.status), `HTTP ${next.status}: ${next.text.slice(0, 200)}`).toBe(true);
    expect((await getPersonaScores(w.reviewer, s.draftId!)).scorings_used, "version 1 is untouched").toBe(3);
  });

  it("CR014-PS10 layer 2: the limit is per draft: another draft of the organization can still be scored", async () => {
    const { view } = await scorePersonas(w.reviewer, other.draftId!);
    expect(view.scorings_used).toBe(1);
    expect(view.state).toBe("READY");
  });

  it("CR014-PS10 layer 2: two POSTs at the same moment with one place left start exactly one scoring; the other is refused (409 or 429)", async () => {
    const racing = await seedScenario(w, { draft: {} });
    await scorePersonas(w.reviewer, racing.draftId!);
    await scorePersonas(w.researcher, racing.draftId!);
    expect((await getPersonaScores(w.reviewer, racing.draftId!)).scorings_used).toBe(2);
    const [a, b] = await Promise.all([scorePersonasRaw(w.reviewer, racing.draftId!), scorePersonasRaw(w.admin, racing.draftId!)]);
    const outcomes = [a.status, b.status];
    expect(outcomes.filter(started), `HTTP ${a.status} ${a.text.slice(0, 100)} / ${b.status} ${b.text.slice(0, 100)}`).toHaveLength(1);
    expect(outcomes.filter((x) => x === 409 || x === 429), "the other one is refused").toHaveLength(1);
    await waitFor(() => getPersonaScores(w.reviewer, racing.draftId!), (v) => v.state !== "PENDING", "the scoring ends", 90_000, 2_000);
    expect((await getPersonaScores(w.reviewer, racing.draftId!)).scorings_used, "exactly three scorings").toBe(3);
    expect(await requested(racing.draftId!), "exactly three requests audited").toBe(3);
  });

  it("CR014-PS10 layer 2: a draft the system wrote counts its automatic scoring: two more are allowed, the third is refused", async () => {
    const fresh = await seedScenario(w, {});
    const draft = await generateDraft(w.researcher, fresh.companyId);
    expect(draft.state).toBe("DRAFT_READY");
    const first = await waitFor(() => getPersonaScores(w.reviewer, draft.id), (v) => v.scorings_used >= 1 && v.state !== "PENDING", "the automatic scoring ends", 120_000, 2_000);
    expect(first.scorings_used, "the automatic scoring counts as the first").toBe(1);
    expect(first.state).toBe("READY");
    for (let n = 2; n <= 3; n++) expect((await scorePersonas(w.reviewer, draft.id)).view.scorings_used, `scoring ${n}`).toBe(n);
    expectPlainError(await scorePersonasRaw(w.reviewer, draft.id), 429, "RATE_LIMITED");
  }, 360_000);
});
