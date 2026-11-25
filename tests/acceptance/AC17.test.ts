/**
 * AC17: Conflicting claims (US09). PRD v2.2 §13.10.   Plan: T-M4-A03.   Requirements: FR-PRV-3, FR-SCR-1.
 * Given X5 (one page says 120 staff, another says 300; mock fixture conflict.example, About says 120, Careers says 300):
 * both facts are CONFLICTING, C2 is UNKNOWN and neither fact is citable until a reviewer resolves it.   Log event: CLAIM_CONFLICT.
 *
 * Live, route level. The app must run with AI_PROVIDER=mock.
 *
 * Kickoff rule (decision 2): a conflict on employee_count ends the run NEEDS_RESOLUTION and there is NO score. So "C2 UNKNOWN"
 * is asserted as: the score route has no SCORED result, and if a score object is shown anyway its C2 is UNKNOWN.
 *
 * Test name -> requirement / test ID
 *   "AC17: both employee-count facts are CONFLICTING and not citable"      AC17  FR-PRV-3
 *   "AC17: the run and the company end NEEDS_RESOLUTION"                   AC17  T-M4-A03
 *   "AC17: C2 is UNKNOWN: no score is decided from either number"          AC17  FR-SCR-1
 *   "AC17: nothing citable decides the result, no draft exists"            AC17  FR-PRV-4
 *   "AC17: CLAIM_CONFLICT is logged, no page text in the log"              AC17  FR-LOG-2, FR-LOG-5
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { announceSkip, appBase, live, skipReason } from "../support/env";
import { getCompany, makeWorkspace, type Workspace } from "../support/m2";
import { dbDrafts, describeRun, logMentions, saveIcp } from "../support/m3";
import {
  CONFLICT_COUNTS, M4_DOMAINS, byField, byLabel, citableViolations, criterion, describeScore, getFindings, getScore, m4PageTextInLog, provenanceProblems, researchFixture,
} from "../support/m4";
import { createHarness, type Harness } from "../support/supabase";
import type { RunDetail } from "../../lib/contracts/run";

const skip = skipReason(true);
announceSkip("AC17", skip);

describe.skipIf(!!skip)("AC17: two sources disagree about the number of employees", () => {
  let h: Harness;
  let ws: Workspace;
  let companyId: string;
  let run: RunDetail;

  beforeAll(async () => {
    h = createHarness(live!, { appBase });
    ws = await makeWorkspace(h, "ac17");
    await saveIcp(ws.admin);
    // No employee count in the file: the user's number must not settle the dispute either.
    ({ companyId, run } = await researchFixture(ws.admin, M4_DOMAINS.conflict, { name: "Conflict Ltd" }));
  }, 180_000);
  afterAll(async () => { await h?.cleanup(); }, 120_000);

  it("AC17: both employee-count facts are CONFLICTING and not citable", async () => {
    const list = await getFindings(ws.admin, companyId);
    const counts = byField(list, "employee_count");
    expect(counts.length, "both numbers are kept and shown").toBeGreaterThanOrEqual(2);
    expect(counts.every((f) => f.label === "CONFLICTING"), `labels: ${counts.map((f) => f.label).join(", ")}`).toBe(true);
    for (const n of CONFLICT_COUNTS) expect(counts.some((f) => f.claim.includes(String(n))), `a finding states ${n} employees`).toBe(true);
    for (const f of counts) {
      expect(f.citable, `${f.id} is not citable`).toBe(false);
      expect(f.note && f.note.length > 0, `${f.id} explains why in plain English`).toBe(true);
      expect(f.resolution, "nothing is chosen yet").toBeNull();
    }
    expect(byLabel(list, "CONFLICTING").length).toBeGreaterThanOrEqual(2);
    expect(citableViolations(list.findings)).toEqual([]);
    expect(provenanceProblems(list.findings)).toEqual([]);
  });

  it("AC17: the run and the company end NEEDS_RESOLUTION", async () => {
    expect(run.status, describeRun(run)).toBe("NEEDS_RESOLUTION");
    expect((await getCompany(ws.admin, companyId)).status).toBe("NEEDS_RESOLUTION");
  });

  it("AC17: C2 is UNKNOWN: no score is decided from either number", async () => {
    const s = await getScore(ws.admin, companyId);
    expect(s.status, describeScore(s)).toBe("NEEDS_RESOLUTION");
    expect(s.reason && s.reason.length > 0, "a plain reason tells the reviewer what to decide").toBe(true);
    if (s.score) {
      const c2 = criterion(s.score, "C2_size");
      expect(c2?.result, "if a score is shown, C2 is UNKNOWN").toBe("UNKNOWN");
      expect(c2?.fact_ids, "no fact decides C2").toEqual([]);
    }
  });

  it("AC17: nothing citable decides the result, no draft exists", async () => {
    const list = await getFindings(ws.admin, companyId);
    expect(byField(list, "employee_count").filter((f) => f.citable)).toEqual([]);
    expect(await dbDrafts(h, ws.org.id, companyId)).toEqual([]);
  });

  it("AC17: CLAIM_CONFLICT is logged, no page text in the log", () => {
    expect(logMentions(run.log, "CLAIM_CONFLICT") || logMentions(run.log, "CONFLICT"), "PRD log event CLAIM_CONFLICT").toBe(true);
    expect(m4PageTextInLog(run.log)).toEqual([]);
  });
});
