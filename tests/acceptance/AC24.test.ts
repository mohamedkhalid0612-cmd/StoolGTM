/**
 * AC24: Scoring with evidence (US12). PRD v2.2 §13.10.   Plan: T-M4-A05.   Requirements: FR-SCR-1, FR-SCR-2, FR-PRV-2.
 * Given S01 after research (northwind.example, 120 employees in the user's file): C1, C3, C4 MET with fact IDs; C2 MET "from your file"
 * and verified; summary "4 met, 0 not met, 0 unknown".   Log event: SCORE_COMPUTED.
 *
 * Live, route level. The app must run with AI_PROVIDER=mock (mock reader and mock extractor: 4 verified facts for northwind.example).
 *
 * C2: the kickoff rule says a verified employee_count fact that agrees with the user's number gives basis VERIFIED_SOURCE with the explanation
 * saying it matches the file; with no verified count the basis is USER_SUPPLIED and the wording "from your file". Both are accepted; the
 * suite requires the user's number (120) in the explanation and the file wording in one of the two forms.
 *
 * Test name -> requirement / test ID
 *   "AC24: the run ends RESEARCHED and the score route says SCORED"          AC24  T-M4-A05
 *   "AC24: C1, C3 and C4 are MET with fact IDs of citable verified facts"     AC24  FR-SCR-2
 *   "AC24: C2 is MET and says it uses the user's file number"                 AC24  FR-SCR-1
 *   "AC24: summary is 4 met, 0 not met, 0 unknown"                            AC24
 *   "AC24: findings carry URL, retrieval time and a snippet of at most 300"   FR-PRV-2, FR-RES-6
 *   "AC24: SCORE_COMPUTED is logged or audited, no page text in the log"      FR-LOG-2, FR-LOG-5
 *   "AC24: the saved score keeps the ICP version"                             FR-ICP-3
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { announceSkip, appBase, live, skipReason } from "../support/env";
import { getCompany, makeWorkspace, type Workspace } from "../support/m2";
import { describeRun, logMentions, saveIcp } from "../support/m3";
import {
  NORTHWIND_FILE_EMPLOYEES, M4_DOMAINS, citableViolations, criterion, dbScores, describeScore, factIdsOf, getFindings, getScore, m4PageTextInLog, provenanceProblems, researchFixture,
} from "../support/m4";
import { createHarness, type Harness } from "../support/supabase";
import type { RunDetail } from "../../lib/contracts/run";

const skip = skipReason(true);
announceSkip("AC24", skip);

describe.skipIf(!!skip)("AC24: a well-evidenced company is scored 4 met", () => {
  let h: Harness;
  let ws: Workspace;
  let companyId: string;
  let run: RunDetail;

  beforeAll(async () => {
    h = createHarness(live!, { appBase });
    ws = await makeWorkspace(h, "ac24");
    await saveIcp(ws.admin);
    ({ companyId, run } = await researchFixture(ws.admin, M4_DOMAINS.northwind, { name: "Northwind Logistics Ltd", employees: NORTHWIND_FILE_EMPLOYEES }));
  }, 180_000);
  afterAll(async () => { await h?.cleanup(); }, 120_000);

  it("AC24: the run ends RESEARCHED and the score route says SCORED", async () => {
    expect(run.status, describeRun(run)).toBe("RESEARCHED");
    expect((await getCompany(ws.admin, companyId)).status).toBe("RESEARCHED");
    const s = await getScore(ws.admin, companyId);
    expect(s.status, describeScore(s)).toBe("SCORED");
    expect(s.score).not.toBeNull();
    expect(s.reason, "a score has no 'no score' reason").toBeNull();
    expect(s.usable_facts).toBeGreaterThanOrEqual(2);
  });

  it("AC24: C1, C3 and C4 are MET with fact IDs of citable verified facts", async () => {
    const s = await getScore(ws.admin, companyId);
    const list = await getFindings(ws.admin, companyId);
    for (const id of ["C1_industry", "C3_expansion", "C4_hiring"]) {
      const c = criterion(s.score!, id);
      expect(c?.result, `${id} (${c?.explanation})`).toBe("MET");
      expect(c!.fact_ids.length, `${id} lists fact IDs`).toBeGreaterThanOrEqual(1);
      expect(c!.explanation.length, `${id} has a one-sentence explanation`).toBeGreaterThan(0);
      for (const fid of c!.fact_ids) {
        const f = list.findings.find((x) => x.id === fid);
        expect(f, `${id} cites ${fid}, which exists in the findings list`).toBeTruthy();
        expect(f!.citable, `${fid} is citable`).toBe(true);
        expect(f!.label, `${fid} is a verified fact`).toBe("VERIFIED_SOURCE");
      }
    }
    expect(citableViolations(list.findings)).toEqual([]);
  });

  it("AC24: C2 is MET and says it uses the user's file number", async () => {
    const s = await getScore(ws.admin, companyId);
    const c2 = criterion(s.score!, "C2_size");
    expect(c2?.result, c2?.explanation).toBe("MET");
    expect(c2!.explanation, "the user's employee count is in the sentence").toContain(String(NORTHWIND_FILE_EMPLOYEES));
    expect(["USER_SUPPLIED", "VERIFIED_SOURCE"], "basis").toContain(c2!.basis);
    if (c2!.basis === "USER_SUPPLIED") {
      expect(c2!.explanation, "user-supplied basis reads 'from your file'").toMatch(/from your file/i);
    } else {
      expect(c2!.fact_ids.length, "verified basis cites the verified fact").toBeGreaterThanOrEqual(1);
      expect(c2!.explanation, "verified basis says it matches the file").toMatch(/file/i);
    }
  });

  it("AC24: summary is 4 met, 0 not met, 0 unknown", async () => {
    const s = await getScore(ws.admin, companyId);
    expect(s.score!.summary).toEqual({ met: 4, not_met: 0, unknown: 0 });
    expect(s.score!.criteria.map((c) => c.id).sort()).toEqual(["C1_industry", "C2_size", "C3_expansion", "C4_hiring"]);
  });

  it("AC24: findings carry URL, retrieval time and a snippet of at most 300 characters", async () => {
    const list = await getFindings(ws.admin, companyId);
    expect(list.run_id, "findings of the latest finished run").toBe(run.id);
    expect(provenanceProblems(list.findings)).toEqual([]);
    const verified = list.findings.filter((f) => f.label === "VERIFIED_SOURCE");
    expect(verified.length).toBeGreaterThanOrEqual(4);
    for (const f of verified) expect(new URL(f.source_url!).hostname, "own domain only").toMatch(/(^|\.)northwind\.example$/);
    expect(list.injection_flagged).toBe(false);
  });

  it("AC24: SCORE_COMPUTED is logged or audited, no page text in the log", async () => {
    const audited = (await h.auditEvents(ws.org.id, "SCORE_SAVED")).length > 0;
    expect(logMentions(run.log, "SCORE_COMPUTED") || audited, "PRD log event SCORE_COMPUTED (run log) or audit SCORE_SAVED").toBe(true);
    expect(m4PageTextInLog(run.log)).toEqual([]);
  });

  it("AC24: the saved score keeps the ICP version", async () => {
    const s = await getScore(ws.admin, companyId);
    expect(s.score!.icp_version).toBe(1);
    expect(s.score!.company_id).toBe(companyId);
    expect(factIdsOf(s.score!).length).toBeGreaterThanOrEqual(3);
    expect((await dbScores(h, ws.org.id, companyId)).length, "one saved score row").toBeGreaterThanOrEqual(1);
  });
});
