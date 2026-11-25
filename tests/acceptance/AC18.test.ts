/**
 * AC18: Conflicting claims, reviewer resolves (US09). PRD v2.2 §13.10.   Plan: T-M4-A04.   Requirements: FR-PRV-3, FR-SCR-5, FR-RES.
 * PRD case: S12 "Pinecrest Logistics Ltd" vs the site's "Pinecrest Freight Group": NEEDS_RESOLUTION; no score or draft until a reviewer
 * picks.   Log event: NAME_CONFLICT.
 * The M4 mock set has no name-conflict fixture (kickoff decision 5 lists the employee-count conflict conflict.example for AC17 and AC18),
 * so this suite uses the employee conflict: the mechanism (no score, no draft, reviewer picks, re-score, company leaves NEEDS_RESOLUTION)
 * is the same. NAME_CONFLICT is NOT asserted.
 *
 * Live, route level. The app must run with AI_PROVIDER=mock.
 *
 * After the pick the company is scored again with the same code. The conflict fixture has few facts, so the second score may be SCORED or
 * (fewer than 2 usable verified facts) NO_EVIDENCE; both leave NEEDS_RESOLUTION. If SCORED, C2 is MET (120 and 300 are both in 20 to 500)
 * and cites the chosen fact.
 *
 * Test name -> requirement / test ID
 *   "AC18: before a pick: NEEDS_RESOLUTION, no score, no draft"             AC18  T-M4-A04
 *   "AC18: a reviewer picks a fact: chosen kept, other rejected, re-scored"   AC18  FR-PRV-3
 *   "AC18: the company leaves NEEDS_RESOLUTION and the score is saved"        AC18  FR-SCR-5
 *   "AC18: an admin may pick too (the other number)"                          AC18  FR-ORG roles
 *   "AC18: resolving again answers 409 (nothing to resolve)"                  AC18
 *   "AC18: CONFLICT_RESOLVED is audited for each pick"                        AC18  FR-LOG-1
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { announceSkip, appBase, live, skipReason } from "../support/env";
import { addUser, getCompany, makeWorkspace, type Workspace } from "../support/m2";
import { dbDrafts, describeRun, saveIcp } from "../support/m3";
import { M4_DOMAINS, byField, citableViolations, criterion, describeScore, factIdsOf, getFindings, getScore, postResolutionRaw, researchFixture, resolveConflict } from "../support/m4";
import { expectApiError } from "../support/assertions";
import { createHarness, type Harness, type TestClient } from "../support/supabase";

const skip = skipReason(true);
announceSkip("AC18", skip);

describe.skipIf(!!skip)("AC18: a reviewer resolves a conflict", () => {
  let h: Harness;
  let ws: Workspace;
  let reviewer: TestClient;
  let c1: string; // resolved by the reviewer: 120 is right
  let c2: string; // resolved by the admin: 300 is right (sub-domain so the duplicate gate does not trigger)
  let chosen1 = "";
  let other1 = "";
  let chosen2 = "";

  const pick = async (companyId: string, count: number) => {
    const counts = byField(await getFindings(ws.admin, companyId), "employee_count");
    const right = counts.find((f) => f.claim.includes(String(count)));
    const wrong = counts.find((f) => !f.claim.includes(String(count)));
    expect(right && wrong, `both numbers exist for ${companyId}`).toBeTruthy();
    return { right: right!.id, wrong: wrong!.id };
  };

  beforeAll(async () => {
    h = createHarness(live!, { appBase });
    ws = await makeWorkspace(h, "ac18");
    reviewer = await addUser(h, ws.org, ["reviewer"]);
    await saveIcp(ws.admin);
    const r1 = await researchFixture(ws.admin, M4_DOMAINS.conflict, { name: "Pinecrest Logistics Ltd" });
    c1 = r1.companyId;
    expect(r1.run.status, describeRun(r1.run)).toBe("NEEDS_RESOLUTION");
    const r2 = await researchFixture(ws.admin, `c2.${M4_DOMAINS.conflict}`, { name: "Pinecrest Freight Group" });
    c2 = r2.companyId;
    expect(r2.run.status, describeRun(r2.run)).toBe("NEEDS_RESOLUTION");
    const p1 = await pick(c1, 120);
    chosen1 = p1.right;
    other1 = p1.wrong;
    chosen2 = (await pick(c2, 300)).right;
  }, 300_000);
  afterAll(async () => { await h?.cleanup(); }, 120_000);

  it("AC18: before a pick: NEEDS_RESOLUTION, no score, no draft", async () => {
    expect((await getCompany(ws.admin, c1)).status).toBe("NEEDS_RESOLUTION");
    const s = await getScore(ws.admin, c1);
    expect(s.status, describeScore(s)).toBe("NEEDS_RESOLUTION");
    expect(s.score, "no score until a reviewer picks").toBeNull();
    expect(await dbDrafts(h, ws.org.id, c1)).toEqual([]);
  });

  it("AC18: a reviewer picks a fact: chosen kept, other rejected, re-scored", async () => {
    const s = await resolveConflict(reviewer, c1, chosen1, "The About page is the current one");
    expect(s.status, describeScore(s)).not.toBe("NEEDS_RESOLUTION");
    const list = await getFindings(ws.admin, c1);
    const chosen = list.findings.find((f) => f.id === chosen1)!;
    const other = list.findings.find((f) => f.id === other1)!;
    expect(chosen.resolution).toBe("CHOSEN");
    expect(chosen.citable, "the chosen fact is citable now").toBe(true);
    expect(chosen.label, "a chosen fact is no longer CONFLICTING").not.toBe("CONFLICTING");
    expect(other.resolution).toBe("REJECTED");
    expect(other.citable, "the rejected fact is never citable").toBe(false);
    expect(citableViolations(list.findings)).toEqual([]);
    if (s.status === "SCORED") {
      const c2c = criterion(s.score!, "C2_size");
      expect(c2c?.result, "120 is inside 20 to 500").toBe("MET");
      expect(c2c?.fact_ids).toContain(chosen1);
      expect(factIdsOf(s.score!), "the rejected fact is never cited").not.toContain(other1);
    } else {
      expect(s.status).toBe("NO_EVIDENCE");
      expect(s.score).toBeNull();
    }
  });

  it("AC18: the company leaves NEEDS_RESOLUTION and the score is saved", async () => {
    const company = await getCompany(ws.admin, c1);
    expect(company.status).not.toBe("NEEDS_RESOLUTION");
    expect(["RESEARCHED", "NO_EVIDENCE"]).toContain(company.status);
    const s = await getScore(ws.admin, c1);
    expect(s.status, "the score route shows the new result, not the conflict").not.toBe("NEEDS_RESOLUTION");
    expect(s.created_at, "the saved result has a time").not.toBeNull();
    expect(company.status, "company status follows the score status").toBe(s.status === "SCORED" ? "RESEARCHED" : "NO_EVIDENCE");
  });

  it("AC18: an admin may pick too (the other number)", async () => {
    const s = await resolveConflict(ws.admin, c2, chosen2);
    expect(s.status, describeScore(s)).not.toBe("NEEDS_RESOLUTION");
    const list = await getFindings(ws.admin, c2);
    expect(list.findings.find((f) => f.id === chosen2)?.resolution).toBe("CHOSEN");
    expect((await getCompany(ws.admin, c2)).status).not.toBe("NEEDS_RESOLUTION");
  });

  it("AC18: resolving again answers 409 (nothing to resolve)", async () => {
    const res = await postResolutionRaw(reviewer, c1, { finding_id: chosen1 });
    expectApiError(res, 409, "CONFLICT");
  });

  it("AC18: CONFLICT_RESOLVED is audited for each pick", async () => {
    const events = await h.auditEvents(ws.org.id, "CONFLICT_RESOLVED");
    expect(events.length, "one event per resolution").toBeGreaterThanOrEqual(2);
    expect(events.some((e) => e.actor === reviewer.user.id), "the reviewer is the actor of the first pick").toBe(true);
    expect(events.some((e) => e.actor === ws.admin.user.id), "the admin is the actor of the second pick").toBe(true);
  });
});
