/**
 * AC14: Bad site, domain does not resolve (US07). PRD v2.2 §13.10.   Plan: T-M3-A04.   Requirements: FR-RES, NFR-REL-2, FR-LOG-2.
 * Given S03 ghostworks.invalid: UNREACHABLE; no draft.   Log event: DOMAIN_UNRESOLVED.
 *
 * Live, route level. The app must run with AI_PROVIDER=mock. In the mock fixture set an unknown host answers every page with an
 * empty 404, which the reader treats as "no page could be read". Temporary problems are retried up to 3 attempts (NFR-REL-2),
 * so the final status must still be UNREACHABLE, not FAILED, and the attempts never exceed 3.
 *
 * Test name -> requirement / test ID
 *   "AC14: research ends UNREACHABLE and the company is UNREACHABLE"          AC14  T-M3-A04
 *   "AC14: 0 pages were read and attempts never exceed 3"                     AC14  NFR-REL-2
 *   "AC14: the run log explains the problem without page text"                AC14  FR-LOG-2
 *   "AC14: no draft exists"                                                   AC14  T-M3-A04
 *   "AC14: a finished UNREACHABLE run can be started again as a new run"      FR-DUP-5 (only ACTIVE runs block a start)
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { announceSkip, appBase, live, skipReason } from "../support/env";
import { getCompany, makeWorkspace, type Workspace } from "../support/m2";
import { M3_DOMAINS, addCompanyWithDomain, dbDrafts, dbRuns, describeRun, logMentions, pageTextInLog, researchToEnd, saveIcp } from "../support/m3";
import { createHarness, type Harness } from "../support/supabase";
import type { RunDetail } from "../../lib/contracts/run";

const skip = skipReason(true);
announceSkip("AC14", skip);

describe.skipIf(!!skip)("AC14: domain does not resolve", () => {
  let h: Harness;
  let ws: Workspace;
  let companyId: string;
  let run: RunDetail;

  beforeAll(async () => {
    h = createHarness(live!, { appBase });
    ws = await makeWorkspace(h, "ac14");
    await saveIcp(ws.admin);
    companyId = await addCompanyWithDomain(ws.admin, M3_DOMAINS.unresolvable, "Ghostworks Ltd");
    run = await researchToEnd(ws.admin, companyId);
  }, 180_000);
  afterAll(async () => { await h?.cleanup(); }, 120_000);

  it("AC14: research ends UNREACHABLE and the company is UNREACHABLE", async () => {
    expect(run.status, describeRun(run)).toBe("UNREACHABLE");
    expect((await getCompany(ws.admin, companyId)).status).toBe("UNREACHABLE");
    expect(run.message.length).toBeGreaterThan(0);
  });

  it("AC14: 0 pages were read and attempts never exceed 3", async () => {
    expect(run.pages_fetched).toBe(0);
    expect(run.attempts).toBeGreaterThanOrEqual(1);
    expect(run.attempts).toBeLessThanOrEqual(3);
    expect(await dbRuns(h, ws.org.id, companyId), "retries reuse the same run, no second run").toHaveLength(1);
  });

  it("AC14: the run log explains the problem without page text", () => {
    expect(run.log.length).toBeGreaterThan(0);
    expect(logMentions(run.log, "DOMAIN_UNRESOLVED") || logMentions(run.log, "SITE_INACCESSIBLE"), "PRD log event DOMAIN_UNRESOLVED (or SITE_INACCESSIBLE)").toBe(true);
    expect(pageTextInLog(run.log)).toEqual([]);
  });

  it("AC14: no draft exists", async () => {
    expect(await dbDrafts(h, ws.org.id, companyId)).toEqual([]);
  });

  it("AC14: a finished UNREACHABLE run can be started again as a new run", async () => {
    const second = await researchToEnd(ws.admin, companyId);
    expect(second.id).not.toBe(run.id);
    expect(second.status).toBe("UNREACHABLE");
    expect(await dbRuns(h, ws.org.id, companyId)).toHaveLength(2);
  }, 120_000);
});
