/**
 * AC65: Mentions never change a score or a citable label; they are public search results, not verified (CR-008 Phase 1, kickoff decisions 1, 10). Plan: T-CR8-A65.
 *
 * Live, route level, mock providers. Skipped until CR008_READY=1. The same website is researched twice in two organizations: once with the mentions
 * (the fixture company) and once with the search failing (FIXTURE.failName). The score and the findings must not differ: the only difference between
 * the runs is whether mentions exist. What the page labels them is WS-FE's job (MENTIONS_NOTICE, unit-tested there); here the API side is proved.
 *
 * Test name -> requirement / test ID
 *   "AC65: the score is the same with and without mentions"                                  AC65  decision 10
 *   "AC65: the findings and their labels are the same with and without mentions"             AC65  decision 10
 *   "AC65: no mention text became a finding, and nothing from a social host is a source"     AC65  decision 10
 *   "AC65: a mention carries no label that makes it citable"                                  AC65  decision 10
 *   "AC65: the notice the page shows says they are not verified and never used for the score"  AC65  decision 9
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { announceSkip, appBase, live } from "../support/env";
import { FIXTURE, cr008SkipReason, isSocialUrl, researchWithMentions, researchWorkspace, type Researched } from "../support/cr008";
import { citableViolations, getFindings, getScore, notCitableLabelsCitable } from "../support/m4";
import { createHarness, type Harness } from "../support/supabase";
import type { Workspace } from "../support/m2";
import type { FindingList, ScoreResult } from "../../lib/contracts/evidence";
import { MENTIONS_NOTICE } from "../../lib/contracts/mentions";

const skip = cr008SkipReason();
announceSkip("AC65", skip);

const shape = (s: ScoreResult) => ({
  status: s.status, usable_facts: s.usable_facts,
  criteria: s.score?.criteria.map((c) => [c.id, c.result, c.basis]) ?? [], summary: s.score?.summary ?? null,
});
const findingShape = (l: FindingList) => l.findings.map((f) => [f.field, f.label, f.citable, f.resolution]).sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));

describe.skipIf(!!skip)("AC65: mentions are context only", () => {
  let h: Harness;
  let withM: Researched;
  let without: Researched;
  let a: Workspace;
  let b: Workspace;
  let scoreA: ScoreResult;
  let scoreB: ScoreResult;
  let findA: FindingList;
  let findB: FindingList;

  beforeAll(async () => {
    h = createHarness(live!, { appBase });
    a = await researchWorkspace(h, "ac65a");
    b = await researchWorkspace(h, "ac65b");
    withM = await researchWithMentions(a.admin);
    without = await researchWithMentions(b.admin, { name: FIXTURE.failName });
    [scoreA, scoreB] = [await getScore(a.admin, withM.companyId), await getScore(b.admin, without.companyId)];
    [findA, findB] = [await getFindings(a.admin, withM.companyId), await getFindings(b.admin, without.companyId)];
  }, 400_000);
  afterAll(async () => { await h?.cleanup(); }, 120_000);

  it("AC65: the score is the same with and without mentions", () => {
    expect(withM.list.mentions.length, "one run has mentions").toBeGreaterThan(0);
    expect(without.list.mentions.length, "the other has none").toBe(0);
    expect(shape(scoreA)).toEqual(shape(scoreB));
  });

  it("AC65: the findings and their labels are the same with and without mentions", () => {
    expect(findingShape(findA)).toEqual(findingShape(findB));
    expect(citableViolations(findA.findings)).toEqual([]);
    expect(notCitableLabelsCitable(findA.findings)).toEqual([]);
  });

  it("AC65: no mention text became a finding, and nothing from a social host is a source", () => {
    for (const m of withM.list.mentions) {
      const piece = m.snippet.slice(0, 40);
      for (const f of findA.findings) {
        expect(`${f.claim} ${f.snippet ?? ""}`.includes(piece), `finding ${f.id} does not carry the snippet of ${m.source_url}`).toBe(false);
        expect(f.source_url === m.source_url, `finding ${f.id} does not cite the mention URL ${m.source_url}`).toBe(false);
      }
    }
    expect(findA.findings.filter((f) => f.source_url && isSocialUrl(f.source_url)), "no finding is sourced from a social host").toEqual([]);
  });

  it("AC65: a mention carries no label that makes it citable", () => {
    for (const m of withM.list.mentions) {
      const keys = Object.keys(m);
      expect(keys.filter((k) => /^(label|citable|provenance|verified|score|fact_id)/i.test(k)), `${m.source_url}: only plain context fields`).toEqual([]);
    }
  });

  it("AC65: the notice the page shows says they are not verified and never used for the score", () => {
    expect(MENTIONS_NOTICE).toMatch(/not verified/i);
    expect(MENTIONS_NOTICE).toMatch(/never used for the score/i);
  });
});
