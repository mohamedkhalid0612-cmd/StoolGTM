/**
 * CR014-PS04: The band needs both the overall and the lowest score (boundaries 75/60 and 55/40). Plan: PS-AC4 (project-docs/cr014-persona-scoring.md
 * section 8, case 4). Decision P4: High needs overall at least 75 AND lowest at least 60; Medium needs overall at least 55 AND lowest at least 40; otherwise
 * Low. One very unhappy reader stops a good average from being High.
 *
 * Layer 1 (always runs, offline): the owner-approved numbers are pinned as literals; `personaBandOf` is compared with an independent oracle for every one of
 * the 10,201 pairs of overall and lowest; ten answers on the boundaries are run from ratings to band; the band never improves when a reader gets unhappier.
 * Layer 2 (live, route level): skipped until CR014_READY=1. The band a real scoring shows is the one its numbers give. The four cases that need a chosen
 * answer (High, Medium, Low and "good average, one unhappy reader") need a CONTROLLABLE AI (README, "Controllable AI") and are skipped without it.
 *
 * Test name -> requirement
 *   "CR014-PS04 layer 1: ..."   PS-AC4  P4  (contract)
 *   "CR014-PS04 layer 2: ..."   PS-AC4  P4  (route)
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PERSONA_BAND_THRESHOLDS, personaBandOf } from "../../lib/contracts/persona-score";
import { announceSkip, appBase, live } from "../support/env";
import { createHarness, type Harness } from "../support/supabase";
import { seedScenario, type Scenario } from "../support/m5";
import { AI_PROFILES, BAND_NUMBERS, CR014, SUM_TO_SCORE, cr014SkipReason, makePersonaWorld, oracleBandOf, prng, resultOfSums, resultProblems, scorePersonas, type PersonaWorld } from "./CR014-support";

const skip = cr014SkipReason(true);
announceSkip("CR014-PS04", skip);

const RANK = { LOW: 0, MEDIUM: 1, HIGH: 2 } as const;

/** Answers on and next to the boundaries: the sums of the five readers' ratings, and the numbers worked out by hand (see the scores in SUM_TO_SCORE). */
const BOUNDARY_ANSWERS: { name: string; sums: number[]; overall: number; lowest: number; band: "HIGH" | "MEDIUM" | "LOW" }[] = [
  { name: "everyone at 75 sits exactly on the High overall minimum", sums: [16, 16, 16, 16, 16], overall: 75, lowest: 75, band: "HIGH" },
  { name: "overall 74 (one reader at 69) is one point short of High", sums: [16, 16, 16, 16, 15], overall: 74, lowest: 69, band: "MEDIUM" },
  { name: "four readers at 100 and one at 63: High (lowest 63 is above 60)", sums: [20, 20, 20, 20, 14], overall: 93, lowest: 63, band: "HIGH" },
  { name: "four readers at 100 and one at 56: a great average, but the lowest is under 60, so Medium", sums: [20, 20, 20, 20, 13], overall: 91, lowest: 56, band: "MEDIUM" },
  { name: "four readers at 100 and one at 44: still Medium (the lowest is 40 or more)", sums: [20, 20, 20, 20, 11], overall: 89, lowest: 44, band: "MEDIUM" },
  { name: "four readers at 100 and one at 38: the lowest is under 40, so Low", sums: [20, 20, 20, 20, 10], overall: 88, lowest: 38, band: "LOW" },
  { name: "overall 55 with the lowest at 50 sits exactly on the Medium overall minimum", sums: [13, 13, 13, 13, 12], overall: 55, lowest: 50, band: "MEDIUM" },
  { name: "overall 54 is one point short of Medium", sums: [13, 13, 13, 13, 11], overall: 54, lowest: 44, band: "LOW" },
  { name: "overall exactly 75 but the lowest reader at 25: Low", sums: [20, 20, 20, 12, 8], overall: 75, lowest: 25, band: "LOW" },
  { name: "overall exactly 75 with the lowest at 50: Medium", sums: [20, 20, 16, 12, 12], overall: 75, lowest: 50, band: "MEDIUM" },
  { name: "everyone at 100", sums: [20, 20, 20, 20, 20], overall: 100, lowest: 100, band: "HIGH" },
  { name: "everyone at 0", sums: [4, 4, 4, 4, 4], overall: 0, lowest: 0, band: "LOW" },
];

describe("CR014-PS04 layer 1: the band needs BOTH numbers", () => {
  it("CR014-PS04 layer 1: the owner-approved numbers are 75 and 60 for High, 55 and 40 for Medium (a change must be a decision, so this test must fail)", () => {
    expect(PERSONA_BAND_THRESHOLDS).toEqual({ HIGH: { overall: 75, lowest: 60 }, MEDIUM: { overall: 55, lowest: 40 } });
    expect(BAND_NUMBERS).toEqual({ highOverall: 75, highLowest: 60, mediumOverall: 55, mediumLowest: 40 });
  });

  it("CR014-PS04 layer 1: on and next to every boundary the band is the one the rules say", () => {
    const cases: [number, number, string][] = [
      [75, 60, "HIGH"], [74, 60, "MEDIUM"], [75, 59, "MEDIUM"], [100, 59, "MEDIUM"], [100, 60, "HIGH"], [76, 61, "HIGH"],
      [55, 40, "MEDIUM"], [54, 40, "LOW"], [55, 39, "LOW"], [100, 39, "LOW"], [74, 74, "MEDIUM"], [54, 54, "LOW"], [0, 0, "LOW"], [100, 100, "HIGH"],
    ];
    for (const [overall, lowest, band] of cases) expect(personaBandOf(overall, lowest), `overall ${overall}, lowest ${lowest}`).toBe(band);
  });

  it("CR014-PS04 layer 1: for every overall and lowest score from 0 to 100 (10,201 pairs) the band equals the oracle's", () => {
    let pairs = 0;
    const wrong: string[] = [];
    for (let overall = 0; overall <= 100; overall++) for (let lowest = 0; lowest <= 100; lowest++) {
      pairs++;
      if (personaBandOf(overall, lowest) !== oracleBandOf(overall, lowest)) wrong.push(`${overall}/${lowest}`);
    }
    expect(pairs).toBe(10201);
    expect(wrong.slice(0, 10)).toEqual([]);
  });

  it("CR014-PS04 layer 1: a good average never rescues a very unhappy reader, and a good lowest score never rescues a poor average", () => {
    for (let overall = 75; overall <= 100; overall++) for (let lowest = 0; lowest < 60; lowest++) expect(personaBandOf(overall, lowest), `${overall}/${lowest}`).not.toBe("HIGH");
    for (let overall = 55; overall <= 100; overall++) for (let lowest = 0; lowest < 40; lowest++) expect(personaBandOf(overall, lowest), `${overall}/${lowest}`).toBe("LOW");
    for (let lowest = 60; lowest <= 100; lowest++) for (let overall = 0; overall < 75; overall++) expect(personaBandOf(overall, lowest), `${overall}/${lowest}`).not.toBe("HIGH");
    for (let lowest = 40; lowest <= 100; lowest++) for (let overall = 0; overall < 55; overall++) expect(personaBandOf(overall, lowest), `${overall}/${lowest}`).toBe("LOW");
  });

  it("CR014-PS04 layer 1: twelve answers on the boundaries go from five readers' ratings to the expected overall, lowest and band", () => {
    for (const c of BOUNDARY_ANSWERS) {
      const result = resultOfSums(c.sums);
      expect([result.overall, result.lowest, result.band], c.name).toEqual([c.overall, c.lowest, c.band]);
      expect(result.personas.map((p) => p.score), c.name).toEqual(c.sums.map((s) => SUM_TO_SCORE[s - 4]));
      expect(resultProblems(result), c.name).toEqual([]);
    }
  });

  it("CR014-PS04 layer 1: which reader is the unhappy one makes no difference: all orders of the same five answers give one result", () => {
    const base = resultOfSums([20, 20, 20, 20, 11]);
    for (const order of [[11, 20, 20, 20, 20], [20, 11, 20, 20, 20], [20, 20, 11, 20, 20], [20, 20, 20, 11, 20]]) {
      const r = resultOfSums(order);
      expect([r.overall, r.lowest, r.band]).toEqual([base.overall, base.lowest, base.band]);
    }
  });

  it("CR014-PS04 layer 1: a happier reader never makes the band worse (300 random answers, one reader one step happier)", () => {
    const rand = prng(404);
    for (let n = 0; n < 300; n++) {
      const sums = Array.from({ length: 5 }, () => 4 + Math.floor(rand() * 17));
      const i = Math.floor(rand() * 5);
      if (sums[i] === 20) continue;
      const better = [...sums];
      better[i] += 1;
      expect(RANK[resultOfSums(better).band], `${sums.join(",")} -> ${better.join(",")}`).toBeGreaterThanOrEqual(RANK[resultOfSums(sums).band]);
    }
  });
});

describe.skipIf(!!skip)("CR014-PS04 layer 2: the band a real scoring shows is the band its numbers give", () => {
  let h: Harness;
  let w: PersonaWorld;
  let s: Scenario;
  const chosen: Record<string, Scenario> = {};

  beforeAll(async () => {
    h = createHarness(live!, { appBase });
    w = await makePersonaWorld(h, "cr014ps04");
    s = await seedScenario(w, { draft: {} });
    for (const key of ["high", "medium", "low", "mixed"] as const) {
      const domain = CR014.domain[key];
      if (domain) chosen[key] = await seedScenario(w, { draft: {}, domain });
    }
  }, 400_000);
  afterAll(async () => { await h?.cleanup(); }, 120_000);

  it("CR014-PS04 layer 2: the lowest score is the lowest reader's score and the band is the oracle's band for the shown overall and lowest scores", async () => {
    const { view } = await scorePersonas(w.reviewer, s.draftId!);
    const r = view.result!;
    expect(r.lowest).toBe(Math.min(...r.personas.map((p) => p.score)));
    expect(r.band).toBe(oracleBandOf(r.overall, r.lowest));
    expect(resultProblems(r)).toEqual([]);
  });

  for (const key of ["high", "medium", "low", "mixed"] as const) {
    it.skipIf(!CR014.domain[key])(`CR014-PS04 layer 2: NEEDS CONTROLLABLE AI (CR014_DOMAIN_${key.toUpperCase()}): the chosen answer gives exactly overall ${AI_PROFILES[key].overall}, lowest ${AI_PROFILES[key].lowest} and band ${AI_PROFILES[key].band}`, async () => {
      const { view } = await scorePersonas(w.reviewer, chosen[key].draftId!);
      expect(view.state).toBe("READY");
      const profile = AI_PROFILES[key];
      expect([view.result!.overall, view.result!.lowest, view.result!.band]).toEqual([profile.overall, profile.lowest, profile.band]);
      expect(view.result!.personas.map((p) => p.score).sort((a, b) => a - b)).toEqual(profile.sums.map((x) => SUM_TO_SCORE[x - 4]).sort((a, b) => a - b));
      if (key === "mixed") expect(view.result!.overall, "the average alone would say High").toBeGreaterThanOrEqual(75);
    });
  }
});
