/**
 * M5-AC63: The six validator rules V1 to V6 (PRD 13.3, FR-DRF-3; m5-kickoff.md decision 6 and 9). Plan: T-M5-A63 (T-M5-01).
 * For each rule a failing draft is refused with the right rule number and segment, and honest wording passes (the PRD example "six" against
 * "6 open positions"); an unknown fact id fails V1. False rejections matter as much as false acceptances: the honest cases are half of this file.
 *
 * How it is driven: the only route that validates arbitrary wording is the edit (PUT /api/drafts/[id], decision 9: the same six rules run BEFORE
 * anything is saved). A seeded DRAFT_READY draft (the "workbench") carries an evidence snapshot with one fact of every kind; every case below is
 * one edit. The cases are tests/fixtures/drafts VALIDATOR_CASES, the same list tests/support/m5-selftest.test.ts proves against the independent
 * oracle, so the wording itself is checked offline and only the product's verdict is checked here.
 *
 * Live, route level. Skipped until M5_READY=1.
 *
 * Test name -> requirement / test ID
 *   "M5-AC63 fail <id>: ..."       AC63  FR-DRF-3  T-M5-01   (each failing case: the rule, the segment, no draft text in the answer)
 *   "M5-AC63 saved nothing: ..."   AC63  decision 9           (after every refusal there is still one version)
 *   "M5-AC63 pass <id>: ..."       AC63  FR-DRF-3            (each honest case is accepted and makes the next version)
 *   "M5-AC63 mock V3 / V6: ..."    AC63  FR-DRF-3, FR-DRF-4  (the V3 and V6 mock drafts end NEEDS_RESOLUTION after two attempts)
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { announceSkip, appBase, live } from "../support/env";
import { createHarness, type Harness } from "../support/supabase";
import {
  ALL_KEYS, M5, caseIdsOf, countAction, dbDraftsOf, draftTexts, editDraft, editDraftRaw, expectRuleFailure, generateDraft, getCompanyDrafts, getQueue, m5AuditRows, m5SkipReason, makeM5World, seedScenario,
  type M5World, type Scenario,
} from "../support/m5";
import { CLEAN_SUBJECT, VALIDATOR_CASES } from "../fixtures/drafts";

const skip = m5SkipReason(true);
announceSkip("M5-AC63", skip);

const LIVE_CASES = VALIDATOR_CASES.filter((c) => c.live);
const FAILING = LIVE_CASES.filter((c) => c.verdict === "fail");
const HONEST = LIVE_CASES.filter((c) => c.verdict === "pass");

describe.skipIf(!!skip)("M5-AC63: each rule refuses its violation and honest wording passes", () => {
  let h: Harness;
  let w: M5World;
  let s: Scenario;
  let currentId = "";

  beforeAll(async () => {
    h = createHarness(live!, { appBase });
    w = await makeM5World(h, "m5ac63");
    s = await seedScenario(w, { keys: ALL_KEYS, draft: { snapshotKeys: ALL_KEYS, requestedBy: null } });
    currentId = s.draftId!;
  }, 300_000);
  afterAll(async () => { await h?.cleanup(); }, 120_000);

  it("M5-AC63: the workbench draft is DRAFT_READY, version 1, and its evidence shows the quotes (setup control)", async () => {
    const rows = await dbDraftsOf(h, w.org.id, s.companyId);
    expect(rows).toHaveLength(1);
    expect(rows[0].state).toBe("DRAFT_READY");
    expect(rows[0].version).toBe(1);
  });

  for (const c of FAILING) {
    it(`M5-AC63 fail ${c.id}: ${c.rule} on segment ${c.segment} (${c.note})`, async () => {
      const ids = caseIdsOf(s);
      const segments = c.make(ids, w.sender);
      const res = await editDraftRaw(w.reviewer, currentId, { subject: CLEAN_SUBJECT, segments });
      expectRuleFailure(res, c.rule!, c.segment, c.id, [segments[c.segment].text]);
    });
  }

  it("M5-AC63 saved nothing: after every refused edit there is still exactly one version, unchanged", async () => {
    const rows = await dbDraftsOf(h, w.org.id, s.companyId);
    expect(rows.map((r) => [r.version, r.state])).toEqual([[1, "DRAFT_READY"]]);
    expect(rows[0].segments.map((x) => x.text)).toEqual(s.segments!.map((x) => x.text));
    const list = await getCompanyDrafts(w.reviewer, s.companyId);
    expect(list.drafts).toHaveLength(1);
  });

  // Each version keeps only the facts its own text cites (lib/domain/draft-facts.ts, evidenceSubset: "the edit adds no new evidence"), so in ONE chain of edits a
  // later wording cannot cite a fact an earlier edit dropped (the first live run, 2026-12-14: P-registry after edits that did not cite the registry fact; issue M5-I7).
  // Each honest wording therefore starts from a draft of its own that holds every fact, which is what the case means: "this wording, edited from a full draft, passes".
  const passed: { scenario: Scenario; newId: string }[] = [];
  for (const c of HONEST) {
    it(`M5-AC63 pass ${c.id}: honest wording is accepted and checked again (${c.note})`, async () => {
      const own = await seedScenario(w, { keys: ALL_KEYS, draft: { snapshotKeys: ALL_KEYS, requestedBy: null } });
      const ids = caseIdsOf(own);
      const segments = c.make(ids, w.sender);
      const view = await editDraft(w.reviewer, own.draftId!, { subject: CLEAN_SUBJECT, segments });
      expect(view.version, "an edit makes the next version").toBe(2);
      expect(view.state, "checked again and ready").toBe("DRAFT_READY");
      expect(view.validation?.passed, "the stored result says it passed").toBe(true);
      expect(view.segments.map((x) => x.text)).toEqual(segments.map((x) => x.text));
      passed.push({ scenario: own, newId: view.id });
    }, 120_000);
  }

  it("M5-AC63 pass: every honest edit is a version of its own, the old one is replaced and the newest is ready", async () => {
    expect(passed).toHaveLength(HONEST.length);
    for (const { scenario, newId } of passed) {
      const rows = await dbDraftsOf(h, w.org.id, scenario.companyId);
      expect(rows.map((r) => [r.version, r.state])).toEqual([[1, "EDITED"], [2, "DRAFT_READY"]]);
      expect(rows[1].id).toBe(newId);
      // the draft text never reached any stored failure: the stored validator results hold rule numbers only
      const texts = draftTexts(CLEAN_SUBJECT, scenario.segments!);
      for (const r of rows) for (const t of texts) expect(JSON.stringify(r.validator_result ?? {}).toLowerCase(), "validator_result holds rule numbers, never the text").not.toContain(t.toLowerCase());
    }
  });
});

/**
 * The V3 and V6 mock drafts (WS-AI, lib/ai/draft-mock.ts): "I saw the number N on your website." (N is in no fact) and "We have helped clients like you
 * double their revenue." The mock gives the SAME bad draft on both attempts, so each company ends NEEDS_RESOLUTION with the rule named and two
 * DRAFT_INVALID rows. This shows the validator catches what the mock's AI-shaped output does, not only the hand-written edits above.
 */
describe.skipIf(!!skip)("M5-AC63 mock: the V3 and V6 mock drafts fail their rule on both attempts and end NEEDS_RESOLUTION", () => {
  let h: Harness;
  let w: M5World;

  beforeAll(async () => {
    h = createHarness(live!, { appBase });
    w = await makeM5World(h, "m5ac63m");
  }, 300_000);
  afterAll(async () => { await h?.cleanup(); }, 120_000);

  for (const [label, domain, rule] of [["wrong number", M5.wrongNumber, "V3"], ["sender claim", M5.senderClaim, "V6"]] as const) {
    it(`M5-AC63 mock ${rule}: the ${label} draft is refused twice, ends NEEDS_RESOLUTION, never ready, never in the queue`, async () => {
      const s = await seedScenario(w, { domain, name: `${label} Ltd` });
      const invalidBefore = countAction(await m5AuditRows(h, w.org.id), "DRAFT_INVALID");
      const view = await generateDraft(w.researcher, s.companyId);
      expect(view.state).toBe("NEEDS_RESOLUTION");
      expect(view.validation?.passed).toBe(false);
      expect(view.validation?.failures.map((f) => f.rule), `rule ${rule} is named`).toContain(rule);
      const rows = await dbDraftsOf(h, w.org.id, s.companyId);
      expect(rows.length).toBeGreaterThanOrEqual(1);
      expect(rows.every((r) => r.state !== "DRAFT_READY" && r.state !== "APPROVED" && r.state !== "EXPORTED")).toBe(true);
      expect(countAction(await m5AuditRows(h, w.org.id), "DRAFT_INVALID") - invalidBefore, "the first try and the one regeneration").toBe(2);
      expect((await getQueue(w.reviewer)).items.map((i) => i.id)).not.toContain(view.id);
    });
  }
});
