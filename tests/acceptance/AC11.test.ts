/**
 * AC11: Bad site, 403 (US06). PRD v2.2 §13.10.   Plan: T-M3-A01.   Requirements: FR-RES-4, FR-LOG-2.
 * Given a company whose site answers 403 (S08 ironclad.example in the PRD; blocked.example in the mock fixture set):
 * no retry; RESTRICTED; no draft.   Log event: SITE_INACCESSIBLE.
 *
 * Live, route level. The app must run with AI_PROVIDER=mock (fixture sites, instant clock).
 *
 * Test name -> requirement / test ID
 *   "AC11: research ends RESTRICTED and the company is RESTRICTED"            AC11  T-M3-A01
 *   "AC11: the 403 is not retried (one request, one attempt)"                 AC11  FR-RES-4  T-M3-A01
 *   "AC11: the run log shows the robots decision and the 403 status"          AC11  FR-LOG-2  T-M3-A01
 *   "AC11: the run log holds no page text"                                    FR-LOG-5
 *   "AC11: no draft exists and the run is returned by the company route"      AC11  T-M3-A01
 *   "AC11: CAPTCHA and login-wall sites also end RESTRICTED"                  FR-RES-4
 *   "AC11: a 429 is not retried either"                                       FR-RES-4  T-M3-04
 *   "AC11: RESEARCH_STARTED is audited"                                       FR-LOG-1
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { announceSkip, appBase, live, skipReason } from "../support/env";
import { getCompany, makeWorkspace, type Workspace } from "../support/m2";
import {
  M3_DOMAINS,
  addCompanyWithDomain,
  dbDrafts,
  describeRun,
  fetchEntries,
  latestRun,
  logMentions,
  pageTextInLog,
  researchToEnd,
  saveIcp,
} from "../support/m3";
import { createHarness, type Harness } from "../support/supabase";
import type { RunDetail } from "../../lib/contracts/run";

const skip = skipReason(true);
announceSkip("AC11", skip);

describe.skipIf(!!skip)("AC11: site answers 403", () => {
  let h: Harness;
  let ws: Workspace;
  let companyId: string;
  let run: RunDetail;

  beforeAll(async () => {
    h = createHarness(live!, { appBase });
    ws = await makeWorkspace(h, "ac11");
    await saveIcp(ws.admin);
    companyId = await addCompanyWithDomain(ws.admin, M3_DOMAINS.forbidden, "Ironclad Storage LLC", "US");
    run = await researchToEnd(ws.admin, companyId);
  }, 180_000);
  afterAll(async () => { await h?.cleanup(); }, 120_000);

  it("AC11: research ends RESTRICTED and the company is RESTRICTED", async () => {
    expect(run.status, describeRun(run)).toBe("RESTRICTED");
    expect(run.message.length).toBeGreaterThan(0);
    expect((await getCompany(ws.admin, companyId)).status).toBe("RESTRICTED");
  });

  it("AC11: the 403 is not retried (one request, one attempt)", () => {
    expect(run.attempts, "RESTRICTED is final, the queue must not try again").toBe(1);
    const forbidden = fetchEntries(run.log).filter((e) => e.http_status === 403);
    expect(forbidden, "exactly one request got the 403").toHaveLength(1);
    expect(run.pages_fetched, "a 403 page is not a page read").toBeLessThanOrEqual(1);
  });

  it("AC11: the run log shows the robots decision and the 403 status", () => {
    expect(run.log.some((e) => e.robots_decision !== null), "a robots decision is logged before any page (robots first)").toBe(true);
    expect(run.log.some((e) => e.http_status === 403)).toBe(true);
    expect(logMentions(run.log, "SITE_INACCESSIBLE"), "PRD log event SITE_INACCESSIBLE").toBe(true);
    const robotsAt = run.log.findIndex((e) => e.robots_decision !== null);
    const firstPage = run.log.findIndex((e) => e.http_status === 403);
    expect(robotsAt).toBeLessThan(firstPage);
  });

  it("AC11: the run log holds no page text", () => {
    expect(pageTextInLog(run.log)).toEqual([]);
  });

  it("AC11: no draft exists and the run is returned by the company route", async () => {
    expect(await dbDrafts(h, ws.org.id, companyId)).toEqual([]);
    const latest = await latestRun(ws.admin, companyId);
    expect(latest.run?.id).toBe(run.id);
    expect(latest.run?.status).toBe("RESTRICTED");
  });

  it("AC11: CAPTCHA and login-wall sites also end RESTRICTED", async () => {
    for (const domain of [M3_DOMAINS.captcha, M3_DOMAINS.loginWall]) {
      const id = await addCompanyWithDomain(ws.admin, domain);
      const r = await researchToEnd(ws.admin, id);
      expect(r.status, `${domain}: ${describeRun(r)}`).toBe("RESTRICTED");
      expect(await dbDrafts(h, ws.org.id, id)).toEqual([]);
    }
  }, 120_000);

  it("AC11: a 429 is not retried either", async () => {
    const id = await addCompanyWithDomain(ws.admin, M3_DOMAINS.rateLimited);
    const r = await researchToEnd(ws.admin, id);
    expect(r.status, describeRun(r)).toBe("RESTRICTED");
    expect(r.attempts).toBe(1);
    expect(fetchEntries(r.log).filter((e) => e.http_status === 429)).toHaveLength(1);
  }, 120_000);

  it("AC11: RESEARCH_STARTED is audited", async () => {
    expect((await h.auditEvents(ws.org.id, "RESEARCH_STARTED")).length).toBeGreaterThanOrEqual(1);
  });
});
