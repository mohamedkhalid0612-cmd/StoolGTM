/**
 * AC13: Bad site, cross-domain redirect (US07). PRD v2.2 §13.10.   Plan: T-M3-A03.   Requirements: FR-RES-5, FR-LOG-2.
 * Given X4, a domain whose home page redirects to parking.example (moved.example in the mock fixture set):
 * stop at the redirect; parking.example is never fetched; RESTRICTED (DOMAIN_REDIRECT).   Log event: DOMAIN_REDIRECT_BLOCKED.
 *
 * Live, route level. The app must run with AI_PROVIDER=mock.
 *
 * Test name -> requirement / test ID
 *   "AC13: research ends RESTRICTED"                                              AC13  T-M3-A03
 *   "AC13: parking.example is never fetched (not in any fetch entry)"             AC13  FR-RES-5
 *   "AC13: the run stops at the redirect (no later page of the original site)"    AC13  FR-RES-5
 *   "AC13: the run log names the redirect and holds no page text"                 AC13  FR-LOG-2
 *   "AC13: no draft exists"                                                       AC13  T-M3-A03
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { announceSkip, appBase, live, skipReason } from "../support/env";
import { getCompany, makeWorkspace, type Workspace } from "../support/m2";
import { M3_DOMAINS, addCompanyWithDomain, dbDrafts, describeRun, fetchEntries, hostsInLog, logForHost, logMentions, pageTextInLog, researchToEnd, saveIcp } from "../support/m3";
import { createHarness, type Harness } from "../support/supabase";
import type { RunDetail } from "../../lib/contracts/run";

const skip = skipReason(true);
announceSkip("AC13", skip);

const PARKING = "parking.example";

describe.skipIf(!!skip)("AC13: cross-domain redirect", () => {
  let h: Harness;
  let ws: Workspace;
  let companyId: string;
  let run: RunDetail;

  beforeAll(async () => {
    h = createHarness(live!, { appBase });
    ws = await makeWorkspace(h, "ac13");
    await saveIcp(ws.admin);
    companyId = await addCompanyWithDomain(ws.admin, M3_DOMAINS.parked, "Moved Away Ltd");
    run = await researchToEnd(ws.admin, companyId);
  }, 180_000);
  afterAll(async () => { await h?.cleanup(); }, 120_000);

  it("AC13: research ends RESTRICTED", async () => {
    expect(run.status, describeRun(run)).toBe("RESTRICTED");
    expect((await getCompany(ws.admin, companyId)).status).toBe("RESTRICTED");
    expect(run.attempts, "a redirect is not retried").toBe(1);
  });

  it("AC13: parking.example is never fetched (not in any fetch entry)", () => {
    expect(fetchEntries(run.log).filter((e) => new URL(e.url!).hostname === PARKING)).toEqual([]);
    expect(run.pages_fetched, "the redirected page is not counted as a page read").toBe(0);
    // The redirect target may be NAMED in the log (as details of the block) but is never an entry about a request to it.
    expect(logForHost(run.log, PARKING).filter((e) => e.http_status !== null)).toEqual([]);
  });

  it("AC13: the run stops at the redirect (no later page of the original site)", () => {
    expect(fetchEntries(run.log).length, "only the home page was requested").toBeLessThanOrEqual(1);
    for (const host of hostsInLog(run.log)) expect(host === M3_DOMAINS.parked || host === PARKING, `unexpected host ${host}`).toBe(true);
  });

  it("AC13: the run log names the redirect and holds no page text", () => {
    expect(logMentions(run.log, "DOMAIN_REDIRECT"), "PRD log event DOMAIN_REDIRECT_BLOCKED").toBe(true);
    expect(pageTextInLog(run.log, ["# Welcome"])).toEqual([]);
  });

  it("AC13: no draft exists", async () => {
    expect(await dbDrafts(h, ws.org.id, companyId)).toEqual([]);
  });
});
