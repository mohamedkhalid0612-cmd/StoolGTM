/**
 * M4 evidence routes and rules (WS-QA): T-M4-01, T-M4-02, FR-PRV-2, FR-RES-6, FR-SCR-3, FR-ORG-2, NFR-SEC-2, FR-LOG-1, FR-LOG-5.
 *
 * Live, route level. The app must run with AI_PROVIDER=mock. Written against lib/contracts/evidence.ts and the kickoff rules only.
 *
 * Test name -> requirement / test ID
 *   "M4: a quote that is not on the page becomes AI_HYPOTHESIS and is not citable"   T-M4-01  FR-PRV-2
 *   "M4: a hypothesis never decides a criterion or counts as a usable fact"          T-M4-02  FR-SCR-3
 *   "M4: findings in the database never hold a snippet over 300 characters"          FR-RES-6
 *   "M4: every role may read findings and score"                                     FR-ORG-2
 *   "M4: resolution: a researcher is refused 403 and nothing changes"                FR-ORG-2
 *   "M4: resolution: an empty finding_id is a 400 validation error"                  contract
 *   "M4: resolution: a finding that is not part of the conflict answers 409"         contract
 *   "M4: resolution: a company with nothing to resolve answers 409"                  contract
 *   "M4: another organization's company is 404 on all three routes, same as a missing id"  NFR-SEC-2
 *   "M4: the failed attempts wrote no CONFLICT_RESOLVED audit and the denial is audited" FR-LOG-1
 *   "M4: no page text appears in any run log"                                        FR-LOG-5
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { expectApiError, expectCrossOrgDenied } from "../support/assertions";
import { announceSkip, appBase, live, skipReason } from "../support/env";
import { NO_SUCH_ID, addUser, getCompany, makeWorkspace, type Workspace } from "../support/m2";
import { saveIcp } from "../support/m3";
import {
  M4_DOMAINS, NORTHWIND_FILE_EMPLOYEES, byField, byLabel, dbFindingRows, describeScore, factIdsOf, getFindings, getFindingsRaw, getScore, getScoreRaw, m4PageTextInLog,
  notCitableLabelsCitable, postResolutionRaw, provenanceProblems, researchFixture,
} from "../support/m4";
import { createHarness, type Harness, type TestClient } from "../support/supabase";
import type { RunDetail } from "../../lib/contracts/run";

const skip = skipReason(true);
announceSkip("M4-evidence", skip);

describe.skipIf(!!skip)("M4: evidence rules and routes", () => {
  let h: Harness;
  let ws: Workspace;
  let wsB: Workspace;
  let researcher: TestClient;
  let reviewer: TestClient;
  let conflictId: string;
  let northwindId: string;
  let wrongId: string;
  let conflictRun: RunDetail;
  const runs: RunDetail[] = [];
  let conflictFindingIds: string[] = [];
  let northwindFindingIds: string[] = [];

  beforeAll(async () => {
    h = createHarness(live!, { appBase });
    ws = await makeWorkspace(h, "m4a");
    wsB = await makeWorkspace(h, "m4b");
    researcher = await addUser(h, ws.org, ["researcher"]);
    reviewer = await addUser(h, ws.org, ["reviewer"]);
    await saveIcp(ws.admin);
    const conflict = await researchFixture(ws.admin, M4_DOMAINS.conflict, { name: "Conflict Ltd" });
    const northwind = await researchFixture(ws.admin, M4_DOMAINS.northwind, { name: "Northwind Logistics Ltd", employees: NORTHWIND_FILE_EMPLOYEES });
    const wrong = await researchFixture(ws.admin, M4_DOMAINS.wrongSnippet, { name: "Wrong Quote Ltd" });
    conflictId = conflict.companyId;
    northwindId = northwind.companyId;
    wrongId = wrong.companyId;
    conflictRun = conflict.run;
    runs.push(conflict.run, northwind.run, wrong.run);
    conflictFindingIds = (await getFindings(ws.admin, conflictId)).findings.map((f) => f.id);
    northwindFindingIds = (await getFindings(ws.admin, northwindId)).findings.map((f) => f.id);
  }, 420_000);
  afterAll(async () => { await h?.cleanup(); }, 120_000);

  it("M4: a quote that is not on the page becomes AI_HYPOTHESIS and is not citable", async () => {
    const list = await getFindings(ws.admin, wrongId);
    const hyp = byLabel(list, "AI_HYPOTHESIS");
    expect(hyp.length, `the false-quote claim is kept as a hypothesis (domain ${M4_DOMAINS.wrongSnippet}; override with M4_WRONG_SNIPPET_DOMAIN)`).toBeGreaterThanOrEqual(1);
    for (const f of hyp) {
      expect(f.citable, `${f.id} is not citable`).toBe(false);
      expect(f.note && f.note.length > 0, "a plain note says it is an AI guess").toBe(true);
    }
    expect(byLabel(list, "VERIFIED_SOURCE").filter((f) => hyp.some((x) => x.claim === f.claim)), "the same claim is not also verified").toEqual([]);
    expect(notCitableLabelsCitable(list.findings)).toEqual([]);
    expect(provenanceProblems(list.findings)).toEqual([]);
  });

  it("M4: a hypothesis never decides a criterion or counts as a usable fact", async () => {
    const list = await getFindings(ws.admin, wrongId);
    const s = await getScore(ws.admin, wrongId);
    const hypIds = new Set(byLabel(list, "AI_HYPOTHESIS").map((f) => f.id));
    expect(hypIds.size).toBeGreaterThanOrEqual(1);
    const usable = list.findings.filter((f) => f.citable && f.label !== "USER_SUPPLIED").length;
    expect(s.usable_facts, `usable facts do not include hypotheses (${describeScore(s)})`).toBeLessThanOrEqual(usable);
    if (s.score) {
      expect(factIdsOf(s.score).filter((id) => hypIds.has(id)), "no criterion cites a hypothesis").toEqual([]);
      for (const c of s.score.criteria) {
        if (c.result !== "UNKNOWN") expect(c.fact_ids.length, `${c.id} decided by facts`).toBeGreaterThanOrEqual(1);
      }
    }
  });

  it("M4: findings in the database never hold a snippet over 300 characters", async () => {
    for (const cid of [conflictId, northwindId, wrongId]) {
      for (const row of await dbFindingRows(h, ws.org.id, cid)) {
        const snippet = row.snippet;
        if (typeof snippet === "string") expect(snippet.length, `finding ${String(row.id)}`).toBeLessThanOrEqual(300);
      }
    }
  });

  it("M4: every role may read findings and score", async () => {
    for (const c of [ws.admin, researcher, reviewer]) {
      expect((await getFindingsRaw(c, northwindId)).status).toBe(200);
      expect((await getScoreRaw(c, northwindId)).status).toBe(200);
    }
  });

  it("M4: resolution: a researcher is refused 403 and nothing changes", async () => {
    const res = await postResolutionRaw(researcher, conflictId, { finding_id: byField(await getFindings(ws.admin, conflictId), "employee_count")[0].id });
    expectApiError(res, 403, "FORBIDDEN");
    expect((await getCompany(ws.admin, conflictId)).status).toBe("NEEDS_RESOLUTION");
    expect((await getScore(ws.admin, conflictId)).status).toBe("NEEDS_RESOLUTION");
    expect((await getFindings(ws.admin, conflictId)).findings.filter((f) => f.resolution !== null)).toEqual([]);
  });

  it("M4: resolution: an empty finding_id is a 400 validation error", async () => {
    expectApiError(await postResolutionRaw(reviewer, conflictId, { finding_id: "" }), 400, "VALIDATION_FAILED");
    expectApiError(await postResolutionRaw(reviewer, conflictId, {}), 400, "VALIDATION_FAILED");
    expect((await getCompany(ws.admin, conflictId)).status).toBe("NEEDS_RESOLUTION");
  });

  it("M4: resolution: a finding that is not part of the conflict answers 409", async () => {
    const foreign = northwindFindingIds.find((id) => !conflictFindingIds.includes(id));
    expect(foreign, "northwind has findings of its own").toBeTruthy();
    expectApiError(await postResolutionRaw(reviewer, conflictId, { finding_id: foreign }), 409, "CONFLICT");
    expect((await getCompany(ws.admin, conflictId)).status, "the conflict is still open").toBe("NEEDS_RESOLUTION");
    expect((await getFindings(ws.admin, conflictId)).findings.filter((f) => f.resolution !== null)).toEqual([]);
  });

  it("M4: resolution: a company with nothing to resolve answers 409", async () => {
    expect((await getScore(ws.admin, northwindId)).status).toBe("SCORED");
    expectApiError(await postResolutionRaw(reviewer, northwindId, { finding_id: northwindFindingIds[0] }), 409, "CONFLICT");
    expect((await getScore(ws.admin, northwindId)).status, "the score is untouched").toBe("SCORED");
  });

  it("M4: another organization's company is 404 on all three routes, same as a missing id", async () => {
    const missing = {
      findings: await getFindingsRaw(wsB.admin, NO_SUCH_ID),
      score: await getScoreRaw(wsB.admin, NO_SUCH_ID),
      resolution: await postResolutionRaw(wsB.admin, NO_SUCH_ID, { finding_id: conflictFindingIds[0] }),
    };
    expect(missing.findings.status).toBe(404);
    expectCrossOrgDenied(await getFindingsRaw(wsB.admin, northwindId), missing.findings);
    expectCrossOrgDenied(await getScoreRaw(wsB.admin, northwindId), missing.score);
    expectCrossOrgDenied(await postResolutionRaw(wsB.admin, conflictId, { finding_id: conflictFindingIds[0] }), missing.resolution);
    expect((await getCompany(ws.admin, conflictId)).status, "the other organization changed nothing").toBe("NEEDS_RESOLUTION");
  });

  it("M4: the failed attempts wrote no CONFLICT_RESOLVED audit and the denial is audited", async () => {
    expect(await h.auditEvents(ws.org.id, "CONFLICT_RESOLVED")).toEqual([]);
    expect((await h.auditEvents(ws.org.id, "ROLE_DENIED")).length, "the researcher's refusal is audited").toBeGreaterThanOrEqual(1);
    expect((await h.auditEvents(ws.org.id, "FINDINGS_SAVED")).length, "findings saved is audited").toBeGreaterThanOrEqual(1);
  });

  it("M4: no page text appears in any run log", () => {
    for (const r of runs) expect(m4PageTextInLog(r.log), `run ${r.id}`).toEqual([]);
    expect(conflictRun.status, "the conflict fixture ended NEEDS_RESOLUTION").toBe("NEEDS_RESOLUTION");
  });
});
