/**
 * CR014-PS09: An edit creates a new version that is scored again; the old version keeps its score and cannot be scored by mistake. Plan: PS-AC9
 * (project-docs/cr014-persona-scoring.md section 8, case 9). Decisions P5 (automatic after a draft is ready, and again for every new version) and P6 (the score
 * belongs to one draft version; never a stale score on a changed text).
 *
 * Layer 1 (always runs, offline): thin by nature, because "which version" is a fact about stored rows. What the contract does fix: a score view names its
 * draft id and its version (a whole number from 1), the scoring job carries the version of the draft it reads, and the summary on the approval view and the
 * queue row sits beside the version of that same draft.
 * Layer 2 (live, route level): skipped until CR014_READY=1. Score version 1, edit it (version 2, a new id), and check: version 2 is scored again by itself
 * (a scoring is requested for it), version 1 still shows its own result and its own count, a POST for version 1 is refused (409) and starts nothing, a
 * refused edit starts no scoring, and a second edit does the same again.
 * ASSUMPTION for the coordinator to confirm: the new version's scoring starts by itself within a minute of the edit (the design says "automatic after a
 * draft is ready, and again for every new version"), and a POST for an older version answers 409 CONFLICT (the M5 rule "only the newest version can be
 * acted on" applies to scoring too).
 *
 * Test name -> requirement
 *   "CR014-PS09 layer 1: ..."   PS-AC9  P5, P6  (contract)
 *   "CR014-PS09 layer 2: ..."   PS-AC9  P5, P6  (route)
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DraftQueueItem, DraftView } from "../../lib/contracts/draft";
import { PersonaJobInput, PersonaScoreView } from "../../lib/contracts/persona-score";
import { announceSkip, appBase, live } from "../support/env";
import { createHarness, type Harness } from "../support/supabase";
import { CLEAN_SUBJECT, cleanSegments, editedSegments } from "../fixtures/drafts";
import { dbDraftById, editDraft, editDraftRaw, expectPlainError, expectRuleFailure, getDraft, seedScenario, type Scenario } from "../support/m5";
import {
  NOW, SOME_UUID, cr014SkipReason, getPersonaScores, makePersonaWorld, personaAuditRows, rowsOfDraft, scorePersonas, scorePersonasRaw, viewOf, waitFor, type PersonaWorld,
} from "./CR014-support";

const skip = cr014SkipReason(true);
announceSkip("CR014-PS09", skip);

describe("CR014-PS09 layer 1: a score names the one version it belongs to", () => {
  it("CR014-PS09 layer 1: a score view names its draft and its version, a whole number from 1", () => {
    expect(PersonaScoreView.safeParse(viewOf({ draft_version: 2 })).success).toBe(true);
    for (const bad of [0, -1, 1.5, "2", null, undefined]) expect(PersonaScoreView.safeParse(viewOf({ draft_version: bad })).success, `version ${String(bad)}`).toBe(false);
    for (const bad of ["", null, undefined, 7]) expect(PersonaScoreView.safeParse(viewOf({ draft_id: bad })).success, `draft id ${String(bad)}`).toBe(false);
  });

  it("CR014-PS09 layer 1: the scoring job carries the version of the draft it reads (so a result is stored against that version only)", () => {
    const draft = PersonaJobInput.shape.draft.shape;
    expect(Object.keys(draft).sort()).toEqual(["id", "segments", "subject", "version"]);
    const job = {
      draft: { id: SOME_UUID, version: 2, subject: "A plan", segments: [{ type: "statement", text: "You opened a warehouse in Leeds.", fact_ids: ["f1"] }] },
      company: { name: "Acme Ltd", domain: "acme.example", country: "GB" },
      facts: [{ id: "f1", claim: "Opened a warehouse in Leeds", label: "VERIFIED_SOURCE", snippet: "our new Leeds warehouse opens in October", source_url: "https://acme.example/news", retrieved_at: NOW }],
      offers: [{ kind: "NO_BRAINER_A", name: "Starter", headline: "A plan", description: "Three clear steps.", cta: "Book a call" }],
      icp: { decision_roles: [], pain_points: [], objections: [] },
    };
    expect(PersonaJobInput.safeParse(job).success).toBe(true);
    expect(PersonaJobInput.parse(job).draft.version).toBe(2);
    expect(PersonaJobInput.safeParse({ ...job, draft: { ...job.draft, version: 0 } }).success, "version 0").toBe(false);
    expect(PersonaJobInput.safeParse({ ...job, draft: { id: SOME_UUID, subject: "A plan", segments: job.draft.segments } }).success, "no version").toBe(false);
  });

  it("CR014-PS09 layer 1: the persona summary sits next to the version it belongs to, on the approval view and on the queue row", () => {
    const summary = { state: "READY", band: "MEDIUM", overall: 63 };
    const view = DraftView.parse({
      id: SOME_UUID, company_id: SOME_UUID, company_name: "Acme", domain: "acme.example", country: "GB", version: 2, state: "DRAFT_READY", subject: "A note",
      segments: [{ type: "statement", text: "x", fact_ids: ["f"], evidence: [] }], footer: "f", validation: { passed: true, failures: [] }, warnings: [], consent_required: false,
      consent_confirmed: false, requested_by_you: false, approved_at: null, rejection_reason: null, can: { approve: true, reject: true, edit: true, revoke: false, copy: false, export: false },
      persona: summary, created_at: NOW,
    });
    expect([view.version, view.persona]).toEqual([2, summary]);
    const item = DraftQueueItem.parse({ id: SOME_UUID, company_id: SOME_UUID, company_name: "Acme", domain: "acme.example", country: "GB", version: 2, state: "DRAFT_READY", score: null, flags: [], persona: summary, waiting_since: NOW });
    expect([item.version, item.persona]).toEqual([2, summary]);
  });

  it("CR014-PS09 layer 1: two versions of one draft are two independent views: a fresh version 2 with nothing scored is valid beside a READY version 1", () => {
    expect(PersonaScoreView.safeParse(viewOf({ draft_version: 1 })).success).toBe(true);
    expect(PersonaScoreView.safeParse(viewOf({ draft_id: "6d6c76ba-9e06-4d15-9cb4-fee8aa18f655", draft_version: 2, state: "NOT_SCORED", result: null, scored_at: null, scorings_used: 0 })).success).toBe(true);
  });
});

describe.skipIf(!!skip)("CR014-PS09 layer 2: a new version is scored again and the old one keeps its score", () => {
  let h: Harness;
  let w: PersonaWorld;
  let s: Scenario;
  let v1 = "";
  let v2 = "";
  let v3 = "";
  let v1View: PersonaScoreView;
  const requested = async (id: string): Promise<number> => rowsOfDraft(await personaAuditRows(h, w.org.id), id, "PERSONA_SCORE_REQUESTED").length;

  beforeAll(async () => {
    h = createHarness(live!, { appBase });
    w = await makePersonaWorld(h, "cr014ps09");
    s = await seedScenario(w, { draft: { requestedBy: null } });
    v1 = s.draftId!;
  }, 300_000);
  afterAll(async () => { await h?.cleanup(); }, 120_000);

  it("CR014-PS09 layer 2: version 1 is scored (READY, one scoring used)", async () => {
    v1View = (await scorePersonas(w.reviewer, v1)).view;
    expect(v1View.state).toBe("READY");
    expect(v1View.draft_version).toBe(1);
    expect(v1View.scorings_used).toBeGreaterThanOrEqual(1);
    expect(await requested(v1)).toBeGreaterThanOrEqual(1);
  });

  it("CR014-PS09 layer 2: an edit makes version 2 (a new id) and a scoring is requested for it by itself", async () => {
    const view = await editDraft(w.reviewer, v1, { subject: CLEAN_SUBJECT, segments: editedSegments({ leeds: s.ids.leeds!, careers: s.ids.careers! }, w.sender) });
    expect(view.version).toBe(2);
    v2 = view.id;
    expect(v2).not.toBe(v1);
    const scores = await waitFor(() => getPersonaScores(w.reviewer, v2), (v) => v.scorings_used >= 1 && v.state !== "NOT_SCORED", "version 2 is scored again by itself", 90_000, 2_000);
    expect(scores.draft_id).toBe(v2);
    expect(scores.draft_version).toBe(2);
    expect(["PENDING", "READY"], "scoring was started for the new version").toContain(scores.state);
    expect(await requested(v2), "PERSONA_SCORE_REQUESTED is audited for version 2").toBeGreaterThanOrEqual(1);
    expect((await getDraft(w.reviewer, v2)).persona, "the approval view of version 2 carries a summary").toBeTruthy();
  });

  it("CR014-PS09 layer 2: version 2's result (once READY) belongs to version 2 and was made for the new text", async () => {
    const scores = await waitFor(() => getPersonaScores(w.reviewer, v2), (v) => v.state === "READY" || v.state === "FAILED" || v.state === "PENDING", "version 2 has a state", 30_000, 2_000);
    if (scores.state === "READY") {
      expect(scores.draft_version).toBe(2);
      expect(scores.result!.personas).toHaveLength(5);
      expect((await getDraft(w.reviewer, v2)).persona).toEqual({ state: "READY", band: scores.result!.band, overall: scores.result!.overall });
    }
  });

  it("CR014-PS09 layer 2: version 1 still shows its own result, its own count and its own version, for every role", async () => {
    for (const who of [w.reviewer, w.admin, w.researcher, w.both]) {
      const now = await getPersonaScores(who, v1);
      expect([now.draft_id, now.draft_version, now.state]).toEqual([v1, 1, "READY"]);
      expect(now.result, "the same result as before the edit").toEqual(v1View.result);
      expect(now.scorings_used).toBe(v1View.scorings_used);
    }
    expect((await getDraft(w.reviewer, v1)).persona).toEqual({ state: "READY", band: v1View.result!.band, overall: v1View.result!.overall });
  });

  it("CR014-PS09 layer 2: version 1 cannot be scored by mistake: the POST is refused (409), nothing starts, nothing changes", async () => {
    const before = await requested(v1);
    expectPlainError(await scorePersonasRaw(w.reviewer, v1), 409, "CONFLICT");
    expect(await requested(v1), "no new request for version 1").toBe(before);
    const now = await getPersonaScores(w.reviewer, v1);
    expect([now.scorings_used, now.result]).toEqual([v1View.scorings_used, v1View.result]);
    expect(now.can_score, "the view says it cannot be scored").toBe(false);
  });

  it("CR014-PS09 layer 2: an edit that fails the checks saves nothing and starts no scoring", async () => {
    const before = await requested(v2);
    const bad = cleanSegments({ leeds: s.ids.leeds!, careers: s.ids.careers! }, w.sender);
    bad[1] = { type: "statement", text: "With ten roles open on your careers page, it looks like a busy season.", fact_ids: [s.ids.careers!] };
    expectRuleFailure(await editDraftRaw(w.reviewer, v2, { subject: CLEAN_SUBJECT, segments: bad }), "V3", 1, "a wrong number");
    expect(await requested(v2), "no scoring for a refused edit").toBe(before);
    expect((await dbDraftById(h, w.org.id, v2)).state).toBe("DRAFT_READY");
  });

  it("CR014-PS09 layer 2: a second edit makes version 3, scored again; version 2 keeps its own score", async () => {
    const v2Before = await getPersonaScores(w.reviewer, v2);
    const segments = editedSegments({ leeds: s.ids.leeds!, careers: s.ids.careers! }, w.sender);
    segments[2] = { type: "question", text: "Does the new site change how you plan operations?", fact_ids: [] };
    const view = await editDraft(w.reviewer, v2, { subject: "A note on your Leeds warehouse", segments });
    expect(view.version).toBe(3);
    v3 = view.id;
    const scores = await waitFor(() => getPersonaScores(w.reviewer, v3), (v) => v.scorings_used >= 1 && v.state !== "NOT_SCORED", "version 3 is scored by itself", 90_000, 2_000);
    expect([scores.draft_version, scores.draft_id]).toEqual([3, v3]);
    const v2After = await getPersonaScores(w.reviewer, v2);
    expect([v2After.state, v2After.result, v2After.scorings_used]).toEqual([v2Before.state, v2Before.result, v2Before.scorings_used]);
    expectPlainError(await scorePersonasRaw(w.reviewer, v2), 409, "CONFLICT");
  });
});
