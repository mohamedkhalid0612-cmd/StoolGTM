/**
 * AC12: Bad site, robots.txt disallows (US07). PRD v2.2 §13.10.   Plan: T-M3-A02.   Requirements: FR-RES-2, FR-LOG-2.
 * Given robots.txt that disallows everything (S09 quietpine.example in the PRD; norobots.example in the mock fixture set):
 * 0 pages fetched; RESTRICTED.   Log event: ROBOTS_DISALLOWED.
 *
 * Live, route level. The app must run with AI_PROVIDER=mock.
 *
 * Test name -> requirement / test ID
 *   "AC12: research ends RESTRICTED with 0 pages fetched"                  AC12  T-M3-A02
 *   "AC12: the run log records the robots decision and no page request"    AC12  FR-LOG-2  FR-RES-2
 *   "AC12: no draft exists and no retry was queued"                        AC12  T-M3-A02
 *   "AC12: robots.txt is read before any page, and only for the company's own domain"   FR-RES-2
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { announceSkip, appBase, live, skipReason } from "../support/env";
import { getCompany, makeWorkspace, type Workspace } from "../support/m2";
import { M3_DOMAINS, addCompanyWithDomain, dbDrafts, dbRuns, describeRun, fetchEntries, hostsInLog, logMentions, pageTextInLog, researchToEnd, saveIcp } from "../support/m3";
import { createHarness, type Harness } from "../support/supabase";
import type { RunDetail } from "../../lib/contracts/run";

const skip = skipReason(true);
announceSkip("AC12", skip);

describe.skipIf(!!skip)("AC12: robots.txt disallows everything", () => {
  let h: Harness;
  let ws: Workspace;
  let companyId: string;
  let run: RunDetail;

  beforeAll(async () => {
    h = createHarness(live!, { appBase });
    ws = await makeWorkspace(h, "ac12");
    await saveIcp(ws.admin);
    companyId = await addCompanyWithDomain(ws.admin, M3_DOMAINS.robotsDisallow, "Quietpine Traders Ltd");
    run = await researchToEnd(ws.admin, companyId);
  }, 180_000);
  afterAll(async () => { await h?.cleanup(); }, 120_000);

  it("AC12: research ends RESTRICTED with 0 pages fetched", async () => {
    expect(run.status, describeRun(run)).toBe("RESTRICTED");
    expect(run.pages_fetched).toBe(0);
    expect((await getCompany(ws.admin, companyId)).status).toBe("RESTRICTED");
    expect(run.message.length).toBeGreaterThan(0);
  });

  it("AC12: the run log records the robots decision and no page request", () => {
    expect(run.log.some((e) => e.robots_decision === "disallowed"), "robots decision 'disallowed' is logged").toBe(true);
    expect(fetchEntries(run.log), "no page was requested").toEqual([]);
    expect(logMentions(run.log, "ROBOTS_DISALLOWED"), "PRD log event ROBOTS_DISALLOWED").toBe(true);
    expect(pageTextInLog(run.log)).toEqual([]);
  });

  it("AC12: no draft exists and no retry was queued", async () => {
    expect(await dbDrafts(h, ws.org.id, companyId)).toEqual([]);
    const runs = await dbRuns(h, ws.org.id, companyId);
    expect(runs).toHaveLength(1);
    expect(runs[0].attempts).toBe(1);
  });

  it("AC12: robots.txt is read before any page, and only for the company's own domain", () => {
    expect(run.log[0]?.robots_decision ?? run.log.find((e) => e.robots_decision !== null)?.robots_decision).toBeTruthy();
    for (const host of hostsInLog(run.log)) expect(host.endsWith(M3_DOMAINS.robotsDisallow), `${host} is the company's own domain`).toBe(true);
  });
});
