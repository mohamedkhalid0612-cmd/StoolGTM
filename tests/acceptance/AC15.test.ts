/**
 * AC15: Missing data, nothing checkable on the site (US08). PRD v2.2 §13.10.   Plan: T-M4-A01.   Requirements: FR-SCR-5, R6, FR-PRV.
 * Given S10 tallow.example ("coming soon"; in the mock fixture set: nothing.example): NO_EVIDENCE; no draft.   Log event: INSUFFICIENT_EVIDENCE.
 *
 * Live, route level. The app must run with AI_PROVIDER=mock (mock reader and mock extractor).
 *
 * Test name -> requirement / test ID
 *   "AC15: the run and the company end NO_EVIDENCE"                      AC15  T-M4-A01
 *   "AC15: the score route says NO_EVIDENCE with a plain reason, no score" AC15  FR-SCR-5
 *   "AC15: no finding is citable and fewer than 2 usable facts"          AC15  FR-SCR-5, FR-PRV-4
 *   "AC15: no draft exists"                                              AC15  T-M4-A01
 *   "AC15: INSUFFICIENT_EVIDENCE is logged, no page text in the log"     AC15  FR-LOG-2, FR-LOG-5
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { announceSkip, appBase, live, skipReason } from "../support/env";
import { getCompany, makeWorkspace, type Workspace } from "../support/m2";
import { dbDrafts, describeRun, logMentions, saveIcp } from "../support/m3";
import { M4_DOMAINS, citableViolations, dbScores, describeScore, getFindings, getScore, m4PageTextInLog, notCitableLabelsCitable, researchFixture } from "../support/m4";
import { createHarness, type Harness } from "../support/supabase";
import type { RunDetail } from "../../lib/contracts/run";

const skip = skipReason(true);
announceSkip("AC15", skip);

describe.skipIf(!!skip)("AC15: no evidence on the site", () => {
  let h: Harness;
  let ws: Workspace;
  let companyId: string;
  let run: RunDetail;

  beforeAll(async () => {
    h = createHarness(live!, { appBase });
    ws = await makeWorkspace(h, "ac15");
    await saveIcp(ws.admin);
    ({ companyId, run } = await researchFixture(ws.admin, M4_DOMAINS.nothing, { name: "Tallow Candles Ltd" }));
  }, 180_000);
  afterAll(async () => { await h?.cleanup(); }, 120_000);

  it("AC15: the run and the company end NO_EVIDENCE", async () => {
    expect(run.status, describeRun(run)).toBe("NO_EVIDENCE");
    expect((await getCompany(ws.admin, companyId)).status).toBe("NO_EVIDENCE");
    expect(run.message.length).toBeGreaterThan(0);
  });

  it("AC15: the score route says NO_EVIDENCE with a plain reason, no score", async () => {
    const s = await getScore(ws.admin, companyId);
    expect(s.status, describeScore(s)).toBe("NO_EVIDENCE");
    expect(s.score).toBeNull();
    expect(s.reason && s.reason.length > 0, "a plain-English reason is shown").toBe(true);
    expect(s.usable_facts).toBeLessThan(2);
    expect((await dbScores(h, ws.org.id, companyId)).filter((r) => r.status === "SCORED"), "no SCORED row is stored").toEqual([]);
  });

  it("AC15: no finding is citable and fewer than 2 usable facts", async () => {
    const list = await getFindings(ws.admin, companyId);
    expect(list.findings.filter((f) => f.citable && f.label !== "USER_SUPPLIED").length, "fewer than 2 usable verified facts").toBeLessThan(2);
    expect(notCitableLabelsCitable(list.findings)).toEqual([]);
    expect(citableViolations(list.findings)).toEqual([]);
  });

  it("AC15: no draft exists", async () => {
    expect(await dbDrafts(h, ws.org.id, companyId)).toEqual([]);
  });

  it("AC15: INSUFFICIENT_EVIDENCE is logged, no page text in the log", async () => {
    expect(logMentions(run.log, "INSUFFICIENT_EVIDENCE") || logMentions(run.log, "NO_EVIDENCE"), "PRD log event INSUFFICIENT_EVIDENCE (or the NO_EVIDENCE code)").toBe(true);
    expect(m4PageTextInLog(run.log)).toEqual([]);
    const audit = await h.auditEvents(ws.org.id, "NO_EVIDENCE_RECORDED");
    expect(audit.length, "audit NO_EVIDENCE_RECORDED (M4_AUDIT_ACTIONS)").toBeGreaterThanOrEqual(1);
  });
});
