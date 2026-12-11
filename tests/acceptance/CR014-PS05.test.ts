/**
 * CR014-PS05: Only a validated draft is scored; NEEDS_RESOLUTION, REJECTED and VOIDED drafts are refused (409). Plan: PS-AC5
 * (project-docs/cr014-persona-scoring.md section 8, case 5). Decision P8 (a high score never rescues an invalid draft: only DRAFT_READY, EDITED and
 * APPROVED are scored) and PRD 13.7.
 *
 * Layer 1 (always runs, offline): `canScorePersonas` allows exactly DRAFT_READY, EDITED and APPROVED and refuses every other state of the draft state
 * machine; walking the state machine without the edge "VALIDATING to DRAFT_READY" (the passed check) reaches no scoreable state, and a draft that failed
 * its check (NEEDS_RESOLUTION) can only be voided.
 * Layer 2 (live, route level): skipped until CR014_READY=1. POST persona-scores on drafts in each state: the scoreable ones are scored (the positive
 * control), the others answer 409 CONFLICT with a plain reason, write no scoring and change nothing. Drafts can only START in a production state (the
 * database guard of M5), so the other states are reached through the real routes (reject, approve, copy) or a legal move.
 *
 * Test name -> requirement
 *   "CR014-PS05 layer 1: ..."   PS-AC5  P8  (contract)
 *   "CR014-PS05 layer 2: ..."   PS-AC5  P8  (route)
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DRAFT_TRANSITIONS } from "../../lib/contracts/draft";
import { ApiError } from "../../lib/contracts/org";
import { PERSONA_SCOREABLE_STATES, canScorePersonas } from "../../lib/contracts/persona-score";
import { DraftState } from "../../lib/contracts/status";
import { announceSkip, appBase, live } from "../support/env";
import { createHarness, type Harness } from "../support/supabase";
import { CLEAN_SUBJECT, cleanSegments } from "../fixtures/drafts";
import {
  NO_SUCH_UUID, approve, copyDraft, dbDraftById, draftTexts, evidenceOf, expectPlainError, rejectDraft, seedDraft, seedScenario, textLeaks, type Scenario,
} from "../support/m5";
import { CR014, cr014SkipReason, getPersonaScores, getPersonaScoresRaw, makePersonaWorld, personaAuditRows, rowsOfDraft, scorePersonas, scorePersonasRaw, type PersonaWorld } from "./CR014-support";

const skip = cr014SkipReason(true);
announceSkip("CR014-PS05", skip);

const SCOREABLE = ["APPROVED", "DRAFT_READY", "EDITED"];

/** Every state reachable from `from` by the transition table, optionally without one edge. */
function reachable(from: string, without?: [string, string]): Set<string> {
  const seen = new Set<string>();
  const queue = [from];
  while (queue.length) {
    const s = queue.shift()!;
    for (const next of DRAFT_TRANSITIONS[s as keyof typeof DRAFT_TRANSITIONS]) {
      if (without && s === without[0] && next === without[1]) continue;
      if (!seen.has(next)) { seen.add(next); queue.push(next); }
    }
  }
  return seen;
}

describe("CR014-PS05 layer 1: only a draft that passed the checks is scoreable", () => {
  it("CR014-PS05 layer 1: DRAFT_READY, EDITED and APPROVED are scoreable and every other state is not (all 12 states of the draft machine)", () => {
    expect([...PERSONA_SCOREABLE_STATES].sort()).toEqual(SCOREABLE);
    expect(DraftState.options).toHaveLength(12);
    for (const state of DraftState.options) expect(canScorePersonas(state), state).toBe(SCOREABLE.includes(state));
  });

  it("CR014-PS05 layer 1: the four states the owner named are refused: NEEDS_RESOLUTION, REJECTED, VOIDED and EXPORTED, and so are the unfinished and the withdrawn ones", () => {
    for (const state of ["NEEDS_RESOLUTION", "REJECTED", "VOIDED", "EXPORTED"] as const) expect(canScorePersonas(state), state).toBe(false);
    for (const state of ["GENERATING", "VALIDATING", "REGENERATING", "REVOKED", "SENT"] as const) expect(canScorePersonas(state), state).toBe(false);
  });

  it("CR014-PS05 layer 1: with the passed check removed from the state machine no scoreable state can be reached from the start of a draft", () => {
    const withoutCheck = reachable("GENERATING", ["VALIDATING", "DRAFT_READY"]);
    for (const state of SCOREABLE) expect(withoutCheck.has(state), `${state} reached without a passed check`).toBe(false);
    const withCheck = reachable("GENERATING");
    for (const state of SCOREABLE) expect(withCheck.has(state), `${state} is reachable at all`).toBe(true);
  });

  it("CR014-PS05 layer 1: a draft that failed its checks (NEEDS_RESOLUTION) can only be voided: no scoreable state is reachable from it", () => {
    expect([...DRAFT_TRANSITIONS.NEEDS_RESOLUTION]).toEqual(["VOIDED"]);
    for (const state of SCOREABLE) expect(reachable("NEEDS_RESOLUTION").has(state), state).toBe(false);
  });

  it("CR014-PS05 layer 1: the finished states have no way back to a scoreable state", () => {
    for (const end of ["REJECTED", "VOIDED", "EXPORTED"] as const) {
      expect([...DRAFT_TRANSITIONS[end]], `${end} has no next state`).toEqual([]);
      for (const state of SCOREABLE) expect(reachable(end).has(state)).toBe(false);
    }
  });

  it("CR014-PS05 layer 1: a refusal is the shared plain CONFLICT error (the schema of every other refusal has it)", () => {
    const parsed = ApiError.safeParse({ error: { code: "CONFLICT", message: "This draft was not scored: only a draft that passed the checks is scored." } });
    expect(parsed.success).toBe(true);
  });
});

describe.skipIf(!!skip)("CR014-PS05 layer 2: scoring a draft in each state", () => {
  let h: Harness;
  let w: PersonaWorld;
  const drafts: Record<string, Scenario> = {};
  const REFUSED = ["NEEDS_RESOLUTION", "REJECTED", "VOIDED", "EXPORTED", "GENERATING", "VALIDATING", "REGENERATING"] as const;

  beforeAll(async () => {
    h = createHarness(live!, { appBase });
    w = await makePersonaWorld(h, "cr014ps05");
    // positive controls
    drafts.DRAFT_READY = await seedScenario(w, { draft: {} });
    drafts.EDITED = await seedScenario(w, { draft: { state: "EDITED" } });
    drafts.APPROVED = await seedScenario(w, { draft: {} });
    expect((await approve(w.reviewer, drafts.APPROVED.draftId!)).state).toBe("APPROVED");
    // a draft that failed its checks twice: only a production state may be seeded, and the checker said no
    const failed = await seedScenario(w, {});
    const failedId = await seedDraft(w, {
      companyId: failed.companyId, subject: CLEAN_SUBJECT, segments: cleanSegments({ leeds: failed.ids.leeds!, careers: failed.ids.careers! }, w.sender),
      evidence: [evidenceOf(failed.ids.leeds!, failed.facts.leeds), evidenceOf(failed.ids.careers!, failed.facts.careers)], state: "NEEDS_RESOLUTION",
      validator: { passed: false, failures: [{ rule: "V3", segment: 1, message: "A number does not match the quote." }] },
    });
    drafts.NEEDS_RESOLUTION = { ...failed, draftId: failedId, subject: CLEAN_SUBJECT, segments: cleanSegments({ leeds: failed.ids.leeds!, careers: failed.ids.careers! }, w.sender) };
    // states reached by the real routes
    drafts.REJECTED = await seedScenario(w, { draft: {} });
    await rejectDraft(w.reviewer, drafts.REJECTED.draftId!);
    drafts.EXPORTED = await seedScenario(w, { draft: {} });
    await approve(w.reviewer, drafts.EXPORTED.draftId!);
    expect((await copyDraft(w.reviewer, drafts.EXPORTED.draftId!, "email")).draft.state).toBe("EXPORTED");
    // VOIDED by a legal move (a suppression does the same: M5-AC66)
    drafts.VOIDED = await seedScenario(w, { draft: {} });
    const voided = await w.h.service("PATCH", `/drafts?org_id=eq.${w.org.id}&id=eq.${drafts.VOIDED.draftId}`, { state: "VOIDED" });
    expect(voided.status, `setup: void a draft (HTTP ${voided.status}: ${voided.text.slice(0, 160)})`).toBeLessThan(300);
    // production states that are not finished
    for (const state of ["GENERATING", "VALIDATING", "REGENERATING"] as const) drafts[state] = await seedScenario(w, { draft: { state } });
  }, 600_000);
  afterAll(async () => { await h?.cleanup(); }, 120_000);

  for (const state of REFUSED) {
    it(`CR014-PS05 layer 2: a ${state} draft is refused (409 CONFLICT, a plain reason), nothing is scored, written or changed`, async () => {
      const s = drafts[state];
      const id = s.draftId!;
      const before = await dbDraftById(h, w.org.id, id);
      expect(before.state, "setup: the draft is in the state under test").toBe(state);
      const res = await scorePersonasRaw(w.reviewer, id);
      expectPlainError(res, 409, "CONFLICT");
      expect(textLeaks(res.text, draftTexts(s.subject ?? "", s.segments ?? [])), "the refusal carries no draft text").toEqual([]);
      const view = await getPersonaScores(w.reviewer, id);
      expect(view.state).toBe("NOT_SCORED");
      expect(view.result).toBeNull();
      expect(view.scorings_used, "a refused request is not a scoring").toBe(0);
      expect(view.can_score, "the view says scoring is not possible").toBe(false);
      expect(rowsOfDraft(await personaAuditRows(h, w.org.id), id, "PERSONA_SCORE_REQUESTED"), "no scoring was requested").toEqual([]);
      const after = await dbDraftById(h, w.org.id, id);
      expect([after.state, after.version, after.subject, after.segments]).toEqual([before.state, before.version, before.subject, before.segments]);
    });
  }

  for (const state of SCOREABLE) {
    it(`CR014-PS05 layer 2: a ${state} draft is scored (the positive control): the answer is a READY view for that version`, async () => {
      const id = drafts[state].draftId!;
      const before = await getPersonaScores(w.reviewer, id);
      expect(before.can_score, "the view says scoring is possible").toBe(true);
      const { view } = await scorePersonas(w.reviewer, id);
      expect(view.state).toBe("READY");
      expect(view.draft_id).toBe(id);
      expect(rowsOfDraft(await personaAuditRows(h, w.org.id), id, "PERSONA_SCORE_REQUESTED").length).toBeGreaterThanOrEqual(1);
      expect((await dbDraftById(h, w.org.id, id)).state, "scoring left the state alone").toBe(state);
    });
  }

  it.skipIf(!CR014.domain.high)("CR014-PS05 layer 2: NEEDS CONTROLLABLE AI (CR014_DOMAIN_HIGH): a draft that failed its checks is refused even when the AI would give it the best possible score", async () => {
    const hi = await seedScenario(w, { domain: CR014.domain.high! });
    const id = await seedDraft(w, {
      companyId: hi.companyId, subject: CLEAN_SUBJECT, segments: cleanSegments({ leeds: hi.ids.leeds!, careers: hi.ids.careers! }, w.sender),
      evidence: [evidenceOf(hi.ids.leeds!, hi.facts.leeds), evidenceOf(hi.ids.careers!, hi.facts.careers)],
      state: "NEEDS_RESOLUTION", validator: { passed: false, failures: [{ rule: "V6", segment: 3, message: "A claim about the sender's own results." }] },
    });
    expectPlainError(await scorePersonasRaw(w.reviewer, id), 409, "CONFLICT");
    expect((await getPersonaScores(w.reviewer, id)).scorings_used).toBe(0);
  });

  it("CR014-PS05 layer 2: a draft id that exists nowhere is a 404 on both routes, not a refusal about its state", async () => {
    // The project's not-found answer is the one short "Not found" everywhere on purpose (a missing id and another organization's id look identical), so the
    // 15-character reason that expectPlainError asks of every other refusal does not apply here: check the shape and the code, and that nothing leaks.
    const notFoundOnly = (res: { status: number; text: string; json: unknown }) => {
      expect(res.status, `HTTP ${res.status}: ${res.text.slice(0, 200)}`).toBe(404);
      const parsed = ApiError.safeParse(res.json);
      expect(parsed.success, `body must be an ApiError: ${res.text.slice(0, 200)}`).toBe(true);
      if (parsed.success) expect(parsed.data.error.code).toBe("NOT_FOUND");
      expect(res.text, "no stack trace or internals").not.toMatch(/\bat\s+\S+\s+\(|node_modules|ZodError|PGRST|violates|syntax error/);
    };
    notFoundOnly(await scorePersonasRaw(w.reviewer, NO_SUCH_UUID));
    notFoundOnly(await getPersonaScoresRaw(w.reviewer, NO_SUCH_UUID));
  });
});
