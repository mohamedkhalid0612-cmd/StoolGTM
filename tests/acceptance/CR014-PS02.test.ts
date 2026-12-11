/**
 * CR014-PS02: Every reader has one rating per criterion, whole numbers from 1 to 5. Plan: PS-AC2 (project-docs/cr014-persona-scoring.md section 8, case 2).
 * Decision P2 (a fixed rubric of four questions: Relevance, Clarity, Trust, Action).
 *
 * Layer 1 (always runs, offline): the contract refuses any rating that is not a whole number from 1 to 5 and any reader that does not rate each of the four
 * criteria exactly once; the 0 to 100 mapping is checked against a hand-written table for every one of the 625 possible rating sets.
 * Layer 2 (live, route level): skipped until CR014_READY=1. The readers of a real scoring each hold four ratings, one per criterion.
 *
 * Test name -> requirement
 *   "CR014-PS02 layer 1: ..."   PS-AC2  P2  (contract)
 *   "CR014-PS02 layer 2: ..."   PS-AC2  P2  (route)
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  PERSONA_CRITERIA, PERSONA_CRITERION_TEXT, PERSONA_RATING_MAX, PERSONA_RATING_MIN, PersonaAssessment, PersonaCriterion, PersonaRating, PersonaScoreView, personaScoreOf,
} from "../../lib/contracts/persona-score";
import { announceSkip, appBase, live } from "../support/env";
import { createHarness, type Harness } from "../support/supabase";
import { seedScenario, type Scenario } from "../support/m5";
import { SUM_TO_SCORE, assessmentOf, cr014SkipReason, getPersonaScores, makePersonaWorld, prng, ratingsOf, resultOfSums, scorePersonas, sumOf, viewOf, type PersonaWorld } from "./CR014-support";

const skip = cr014SkipReason(true);
announceSkip("CR014-PS02", skip);

const withRatings = (ratings: unknown): boolean => PersonaAssessment.safeParse(assessmentOf("Head of Marketing", ratings)).success;
const permutations = <T>(xs: readonly T[]): T[][] => (xs.length <= 1 ? [[...xs]] : xs.flatMap((x, i) => permutations([...xs.slice(0, i), ...xs.slice(i + 1)]).map((rest) => [x, ...rest])));

describe("CR014-PS02 layer 1: one whole-number rating from 1 to 5 for each of the four criteria", () => {
  it("CR014-PS02 layer 1: the rubric has four fixed criteria, each with a plain question, and the scale is 1 to 5", () => {
    expect([...PERSONA_CRITERIA]).toEqual(["RELEVANCE", "CLARITY", "TRUST", "ACTION"]);
    expect([PERSONA_RATING_MIN, PERSONA_RATING_MAX]).toEqual([1, 5]);
    for (const c of PERSONA_CRITERIA) expect(PERSONA_CRITERION_TEXT[c].endsWith("?"), `${c} asks a question`).toBe(true);
    expect(PersonaCriterion.safeParse("TONE").success, "no fifth criterion").toBe(false);
  });

  it("CR014-PS02 layer 1: every whole number from 1 to 5 is a valid rating for every criterion", () => {
    for (const criterion of PERSONA_CRITERIA) for (let rating = 1; rating <= 5; rating++) expect(PersonaRating.safeParse({ criterion, rating }).success, `${criterion} ${rating}`).toBe(true);
  });

  it("CR014-PS02 layer 1: a rating that is not a whole number from 1 to 5 is refused", () => {
    for (const rating of [0, 6, -1, 10, 3.5, 4.0000001, Number.NaN, Number.POSITIVE_INFINITY, "4", "five", null, undefined, true, [], {}]) {
      expect(PersonaRating.safeParse({ criterion: "TRUST", rating }).success, `rating ${String(rating)}`).toBe(false);
      expect(withRatings(ratingsOf([4, 4, 4, 4]).map((r, i) => (i === 2 ? { ...r, rating } : r))), `a reader with rating ${String(rating)}`).toBe(false);
    }
  });

  it("CR014-PS02 layer 1: each criterion is rated exactly once: a missing, doubled, unknown or extra rating is refused", () => {
    const four = ratingsOf([4, 4, 4, 4]);
    expect(withRatings(four)).toBe(true);
    expect(withRatings(four.slice(0, 3)), "one criterion missing").toBe(false);
    expect(withRatings([]), "no ratings").toBe(false);
    expect(withRatings([four[0], four[0], four[2], four[3]]), "RELEVANCE twice, CLARITY missing").toBe(false);
    expect(withRatings([...four, { criterion: "RELEVANCE", rating: 3 }]), "a fifth rating").toBe(false);
    expect(withRatings([...four.slice(0, 3), { criterion: "TONE", rating: 4 }]), "an unknown criterion").toBe(false);
    expect(withRatings([...four.slice(0, 3), { criterion: "action", rating: 4 }]), "a criterion in lower case").toBe(false);
    expect(withRatings(undefined)).toBe(false);
  });

  it("CR014-PS02 layer 1: the four ratings may come in any order (all 24 orders are accepted)", () => {
    const four = ratingsOf([5, 4, 3, 2]);
    const orders = permutations(four);
    expect(orders).toHaveLength(24);
    for (const o of orders) expect(withRatings(o)).toBe(true);
  });

  it("CR014-PS02 layer 1: a reader's score is 0 to 100 and matches the hand-written table for every one of the 625 possible rating sets", () => {
    let seen = 0;
    for (let a = 1; a <= 5; a++) for (let b = 1; b <= 5; b++) for (let c = 1; c <= 5; c++) for (let d = 1; d <= 5; d++) {
      const ratings = ratingsOf([a, b, c, d]);
      const score = personaScoreOf(ratings);
      expect(score, `${a} ${b} ${c} ${d}`).toBe(SUM_TO_SCORE[sumOf(ratings) - 4]);
      expect(Number.isInteger(score) && score >= 0 && score <= 100).toBe(true);
      seen++;
    }
    expect(seen).toBe(625);
    expect(personaScoreOf(ratingsOf([1, 1, 1, 1]))).toBe(0);
    expect(personaScoreOf(ratingsOf([5, 5, 5, 5]))).toBe(100);
  });

  it("CR014-PS02 layer 1: a better rating never lowers a reader's score (one step up in any criterion)", () => {
    for (let a = 1; a <= 4; a++) for (let b = 1; b <= 5; b++) for (let c = 1; c <= 5; c++) for (let d = 1; d <= 5; d++) {
      const base = [a, b, c, d];
      for (let i = 0; i < 4; i++) {
        if (base[i] === 5) continue;
        const up = [...base];
        up[i] += 1;
        expect(personaScoreOf(ratingsOf(up))).toBeGreaterThan(personaScoreOf(ratingsOf(base)));
      }
    }
  });

  it("CR014-PS02 layer 1: every reader of a computed result keeps four whole-number ratings, one per criterion (300 random answers)", () => {
    const rand = prng(1202);
    for (let n = 0; n < 300; n++) {
      const sums = Array.from({ length: 5 }, () => 4 + Math.floor(rand() * 17));
      for (const reader of resultOfSums(sums).personas) {
        expect(reader.ratings).toHaveLength(4);
        expect(new Set(reader.ratings.map((r) => r.criterion)).size).toBe(4);
        for (const r of reader.ratings) expect(Number.isInteger(r.rating) && r.rating >= 1 && r.rating <= 5).toBe(true);
      }
    }
  });

  it("CR014-PS02 layer 1: a shown result whose reader has a rating of 7 is refused", () => {
    const result = resultOfSums([14, 14, 14, 14, 14]);
    const broken = { ...result, personas: result.personas.map((p, i) => (i === 0 ? { ...p, ratings: p.ratings.map((r, j) => (j === 0 ? { ...r, rating: 7 } : r)) } : p)) };
    expect(PersonaScoreView.safeParse(viewOf({ result })).success).toBe(true);
    expect(PersonaScoreView.safeParse(viewOf({ result: broken })).success).toBe(false);
  });
});

describe.skipIf(!!skip)("CR014-PS02 layer 2: the readers of a real scoring hold one whole-number rating per criterion", () => {
  let h: Harness;
  let w: PersonaWorld;
  let s: Scenario;

  beforeAll(async () => {
    h = createHarness(live!, { appBase });
    w = await makePersonaWorld(h, "cr014ps02");
    s = await seedScenario(w, { draft: {} });
  }, 300_000);
  afterAll(async () => { await h?.cleanup(); }, 120_000);

  it("CR014-PS02 layer 2: each of the five readers has four ratings, one for each criterion, whole numbers from 1 to 5", async () => {
    const { view } = await scorePersonas(w.reviewer, s.draftId!);
    expect(view.state).toBe("READY");
    for (const reader of view.result!.personas) {
      expect(reader.ratings.map((r) => r.criterion).sort(), reader.role).toEqual([...PERSONA_CRITERIA].sort());
      for (const r of reader.ratings) expect(Number.isInteger(r.rating) && r.rating >= 1 && r.rating <= 5, `${reader.role} ${r.criterion} ${r.rating}`).toBe(true);
    }
  });

  it("CR014-PS02 layer 2: the stored ratings are the same every time they are read, by every role", async () => {
    const first = (await getPersonaScores(w.reviewer, s.draftId!)).result!.personas.map((p) => p.ratings);
    for (const who of [w.admin, w.researcher, w.both]) expect((await getPersonaScores(who, s.draftId!)).result!.personas.map((p) => p.ratings)).toEqual(first);
  });
});
