/**
 * CR014-PS01: Exactly five readers with different roles are stored for a scored draft. Plan: PS-AC1 (project-docs/cr014-persona-scoring.md section 8, case 1).
 * Decisions P1 (five likely readers, job titles only, ICP decision roles first, an AI guess marked "AI") and P3.
 *
 * Layer 1 (always runs, offline): from lib/contracts/persona-score.ts alone. The answer of the AI is refused unless it holds exactly five readers with
 * different roles (ignoring case and spaces); a stored result and a shown view hold five readers; every reader is labelled an AI hypothesis.
 * Layer 2 (live, route level): skipped until CR014_READY=1 (README: CR014-README.md). Scores a seeded draft through the real route.
 *
 * Test name -> requirement
 *   "CR014-PS01 layer 1: ..."   PS-AC1  P1  (contract)
 *   "CR014-PS01 layer 2: ..."   PS-AC1  P1  (route)
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  PERSONA_COUNT, PersonaAssessment, PersonaResultItem, PersonaRole, PersonaScoreProposal, PersonaScoreResult, PersonaScoreView, computePersonaResult,
} from "../../lib/contracts/persona-score";
import { announceSkip, appBase, live } from "../support/env";
import { createHarness, type Harness } from "../support/supabase";
import { seedScenario, type Scenario } from "../support/m5";
import { ROLES5, assessmentOf, cr014SkipReason, getPersonaScores, makePersonaWorld, personaAuditRows, proposalOfSums, rawProposal, ratingsWithSum, resultOfSums, rowsOfDraft, scorePersonas, viewOf, type PersonaWorld } from "./CR014-support";

const skip = cr014SkipReason(true);
announceSkip("CR014-PS01", skip);

const uniqueRoles = (roles: readonly string[]): boolean => new Set(roles.map((r) => r.trim().toLowerCase())).size === roles.length;

describe("CR014-PS01 layer 1: the contract allows exactly five readers with different roles", () => {
  it("CR014-PS01 layer 1: the number of readers is five, no more and no fewer", () => {
    expect(PERSONA_COUNT).toBe(5);
    const all = rawProposal([14, 14, 14, 14, 14]).personas;
    for (const n of [0, 1, 2, 3, 4, 6, 7]) {
      const personas = Array.from({ length: n }, (_, i) => all[i] ?? assessmentOf(`Extra Role ${String.fromCharCode(65 + i)}`, ratingsWithSum(14)));
      expect(PersonaScoreProposal.safeParse({ personas }).success, `${n} readers`).toBe(false);
    }
    expect(PersonaScoreProposal.safeParse({ personas: all }).success, "five readers").toBe(true);
    expect(PersonaScoreProposal.safeParse({}).success, "no readers at all").toBe(false);
  });

  it("CR014-PS01 layer 1: five readers with the SAME role are refused, whatever the case or the spaces around it", () => {
    for (const second of ["Head of Marketing", "head of marketing", "HEAD OF MARKETING", "  Head of Marketing  "]) {
      const raw = rawProposal([14, 14, 14, 14, 14]);
      raw.personas[1] = assessmentOf(second, ratingsWithSum(14));
      expect(PersonaScoreProposal.safeParse(raw).success, `"${second}" twice`).toBe(false);
    }
    const allSame = { personas: Array.from({ length: 5 }, () => assessmentOf("Managing Director", ratingsWithSum(14))) };
    expect(PersonaScoreProposal.safeParse(allSame).success).toBe(false);
  });

  it("CR014-PS01 layer 1: five different roles are accepted, in any order and with any mix of ICP and AI sources", () => {
    const sets = [ROLES5, [...ROLES5].reverse(), ["CEO", "CFO", "COO", "CTO", "CMO"], ["Head of Digital Marketing", "Procurement Lead", "Sales Director", "Founder", "Office Manager"]];
    for (const roles of sets) {
      const raw = rawProposal([14, 14, 14, 14, 14], roles);
      raw.personas.forEach((p, i) => { p.role_from = i % 2 === 0 ? "ICP" : "AI"; });
      expect(PersonaScoreProposal.safeParse(raw).success, roles.join(", ")).toBe(true);
    }
  });

  it("CR014-PS01 layer 1: a reader is a job title that says where it comes from and what the reader cares about", () => {
    const ok = assessmentOf("Head of Marketing", ratingsWithSum(14));
    expect(PersonaAssessment.safeParse(ok).success).toBe(true);
    for (const bad of [{ role_from: "USER" }, { role_from: "" }, { role_from: undefined }, { priority: "" }, { concern: "" }, { comment: "" }, { role: "" }, { role: "A" }]) {
      expect(PersonaAssessment.safeParse({ ...ok, ...bad }).success, JSON.stringify(bad)).toBe(false);
    }
    expect(PersonaRole.safeParse("Head of Marketing").success).toBe(true);
  });

  it("CR014-PS01 layer 1: the computed result holds five readers, all different, all labelled an AI hypothesis", () => {
    const result = resultOfSums([20, 16, 14, 10, 8]);
    expect(result.personas).toHaveLength(5);
    expect(uniqueRoles(result.personas.map((p) => p.role))).toBe(true);
    for (const p of result.personas) {
      expect(p.label).toBe("AI_HYPOTHESIS");
      expect(PersonaResultItem.safeParse(p).success).toBe(true);
      expect(["ICP", "AI"]).toContain(p.role_from);
    }
    expect(PersonaScoreResult.safeParse(result).success).toBe(true);
  });

  it("CR014-PS01 layer 1: a stored result or a shown view with four or six readers is refused", () => {
    const result = resultOfSums([14, 14, 14, 14, 14]);
    const sixth = { ...result.personas[0], role: "Sixth Reader" };
    expect(PersonaScoreResult.safeParse({ ...result, personas: result.personas.slice(0, 4) }).success).toBe(false);
    expect(PersonaScoreResult.safeParse({ ...result, personas: [...result.personas, sixth] }).success).toBe(false);
    expect(PersonaScoreView.safeParse(viewOf({ result })).success).toBe(true);
    expect(PersonaScoreView.safeParse(viewOf({ result: { ...result, personas: result.personas.slice(0, 4) } })).success).toBe(false);
    expect(PersonaScoreView.safeParse(viewOf({ result: { ...result, personas: [] } })).success).toBe(false);
  });

  it("CR014-PS01 layer 1: the computing function does not repair a short or doubled answer (it takes only what the parser let through)", () => {
    const four = { personas: rawProposal([14, 14, 14, 14, 14]).personas.slice(0, 4) };
    expect(PersonaScoreProposal.safeParse(four).success).toBe(false);
    // A value that skipped the parser still cannot become a stored result: the result schema checks the count again.
    const sneaked = computePersonaResult(proposalOfSums([14, 14, 14, 14, 14]));
    expect(PersonaScoreResult.safeParse({ ...sneaked, personas: sneaked.personas.slice(0, 4) }).success).toBe(false);
  });
});

const ICP_ROLES = ["Head of Marketing", "Managing Director", "Operations Manager"] as const;

describe.skipIf(!!skip)("CR014-PS01 layer 2: a scored draft stores five readers with different roles", () => {
  let h: Harness;
  let w: PersonaWorld; // an ICP with three decision roles
  let plain: PersonaWorld; // an ICP with no decision roles
  let s: Scenario;
  let p: Scenario;

  beforeAll(async () => {
    h = createHarness(live!, { appBase });
    w = await makePersonaWorld(h, "cr014ps01a", { decisionRoles: ICP_ROLES });
    plain = await makePersonaWorld(h, "cr014ps01b");
    s = await seedScenario(w, { draft: {} });
    p = await seedScenario(plain, { draft: {} });
  }, 400_000);
  afterAll(async () => { await h?.cleanup(); }, 120_000);

  it("CR014-PS01 layer 2: scoring a ready draft stores exactly five readers with different roles, each a plain job title", async () => {
    const { view } = await scorePersonas(w.reviewer, s.draftId!);
    expect(view.state).toBe("READY");
    expect(view.result, "a READY score has a result").not.toBeNull();
    const readers = view.result!.personas;
    expect(readers).toHaveLength(5);
    expect(uniqueRoles(readers.map((r) => r.role)), `roles: ${readers.map((r) => r.role).join(" | ")}`).toBe(true);
    for (const r of readers) expect(PersonaRole.safeParse(r.role).success, `"${r.role}" is a job title`).toBe(true);
  });

  it("CR014-PS01 layer 2: the ICP's decision roles come first (marked ICP) and the AI fills the other places (marked AI)", async () => {
    const readers = (await getPersonaScores(w.reviewer, s.draftId!)).result!.personas;
    const fromIcp = readers.filter((r) => r.role_from === "ICP").map((r) => r.role.toLowerCase()).sort();
    expect(fromIcp, "every decision role of the ICP is a reader, marked ICP").toEqual([...ICP_ROLES].map((r) => r.toLowerCase()).sort());
    expect(readers.filter((r) => r.role_from === "AI"), "the other two places are AI guesses, marked AI").toHaveLength(2);
    expect(readers.every((r) => r.label === "AI_HYPOTHESIS")).toBe(true);
  });

  it("CR014-PS01 layer 2: an ICP with no decision roles still gives five readers, every one marked AI", async () => {
    const { view } = await scorePersonas(plain.reviewer, p.draftId!);
    expect(view.result!.personas).toHaveLength(5);
    expect(view.result!.personas.every((r) => r.role_from === "AI")).toBe(true);
    expect(uniqueRoles(view.result!.personas.map((r) => r.role))).toBe(true);
  });

  it("CR014-PS01 layer 2: reading shows the same five readers to every role, and a read never starts a scoring", async () => {
    const before = await getPersonaScores(w.reviewer, s.draftId!);
    const auditBefore = rowsOfDraft(await personaAuditRows(h, w.org.id), s.draftId!, "PERSONA_SCORE_REQUESTED").length;
    for (const who of [w.admin, w.researcher, w.both, w.reviewer]) {
      const v = await getPersonaScores(who, s.draftId!);
      expect(v.result, "the stored result, unchanged").toEqual(before.result);
      expect(v.scorings_used).toBe(before.scorings_used);
    }
    expect(rowsOfDraft(await personaAuditRows(h, w.org.id), s.draftId!, "PERSONA_SCORE_REQUESTED").length, "no read wrote a request").toBe(auditBefore);
  });
});
