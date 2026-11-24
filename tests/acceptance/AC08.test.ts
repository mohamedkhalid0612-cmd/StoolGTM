/**
 * AC08: Duplicate research run (US04). PRD v2.2 §13.10.   Plan: T-M2-A06, T-M3-06.   Requirements: FR-DUP-5.
 * Given S01 with an active run, a second start request returns the active run; one run only.
 * Log event: RUN_ALREADY_ACTIVE.
 *
 * Activated in M3 (the route is POST /api/companies/[id]/research). Live, route level; the app runs with AI_PROVIDER=mock.
 * The mock run is fast, so two starts are sent at the same time. If the first run happens to end before the second request
 * arrives, that attempt is not a duplicate case and is repeated on a fresh company (up to 5 times); if all 5 lose the race
 * the test fails with that explanation (it is never reported as passed).
 *
 * Test name -> requirement / test ID
 *   "AC08: a second research start returns the active run with 200"      AC08  FR-DUP-5  T-M2-A06
 *   "AC08: exactly one run exists for the company"                       AC08  FR-DUP-5  T-M3-06
 *   "AC08: RUN_ALREADY_ACTIVE is audited"                                AC08  T-M2-A06
 *   "AC08: a research start after the run ended creates a new run (202)" FR-DUP-5
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { syntheticLeads } from "../fixtures";
import { toCsv } from "../support/csv";
import { announceSkip, appBase, live, skipReason } from "../support/env";
import { addUser, importAndLoad, makeWorkspace, rowAt, type Workspace } from "../support/m2";
import { M3_DOMAINS, addCompanyWithDomain, dbRuns, pollUntilEnded, saveIcp, startResearch } from "../support/m3";
import { createHarness, type Harness, type HttpResult } from "../support/supabase";

const skip = skipReason(true);
announceSkip("AC08", skip);

const idOf = (r: HttpResult): string => (r.json as { id: string }).id;

describe.skipIf(!!skip)("AC08: a second start returns the active run", () => {
  let h: Harness;
  let ws: Workspace;
  let companyId: string; // S01 northwind.example, imported through the real import route
  let first: HttpResult;
  let second: HttpResult;

  beforeAll(async () => {
    h = createHarness(live!, { appBase });
    ws = await makeWorkspace(h, "ac08");
    await saveIcp(ws.admin);
    const s01 = syntheticLeads().find((r) => r.record_id === "S01")!;
    const { detail } = await importAndLoad(ws.admin, toCsv([s01]));
    companyId = rowAt(detail, 1).company_id!;

    for (let attempt = 0; attempt < 5; attempt++) {
      const target = attempt === 0 ? companyId : await addCompanyWithDomain(ws.admin, `d${attempt}.${M3_DOMAINS.readable}`, `Duplicate Start ${attempt}`);
      const [a, b] = await Promise.all([startResearch(ws.admin, target), startResearch(ws.admin, target)]);
      if ([a.status, b.status].sort().join() === "200,202") {
        companyId = target;
        [first, second] = a.status === 202 ? [a, b] : [b, a];
        return;
      }
      await pollUntilEnded(ws.admin, idOf(a.status === 202 ? a : b));
    }
    throw new Error("every attempt finished the first run before the second start arrived (cannot observe an active run); try a slower mock");
  }, 240_000);
  afterAll(async () => { await h?.cleanup(); }, 120_000);

  it("AC08: a second research start returns the active run with 200", () => {
    expect(first.status).toBe(202);
    expect(second.status).toBe(200);
    expect(idOf(second), "the same run is returned, not a new one").toBe(idOf(first));
    expect(["QUEUED", "RESEARCHING", "RESEARCHED", "RESTRICTED", "UNREACHABLE"]).toContain((second.json as { status: string }).status);
  });

  it("AC08: exactly one run exists for the company", async () => {
    const runs = await dbRuns(h, ws.org.id, companyId);
    expect(runs).toHaveLength(1);
    expect(runs[0].id).toBe(idOf(first));
    await pollUntilEnded(ws.admin, idOf(first));
    expect(await dbRuns(h, ws.org.id, companyId), "still one run after it ended").toHaveLength(1);
  });

  it("AC08: RUN_ALREADY_ACTIVE is audited", async () => {
    const events = await h.auditEvents(ws.org.id, "RUN_ALREADY_ACTIVE");
    expect(events.length).toBeGreaterThanOrEqual(1);
    expect(events.some((e) => e.target_id === companyId || e.target_id === idOf(first) || JSON.stringify(e.details).includes(idOf(first)))).toBe(true);
  });

  it("AC08: a research start after the run ended creates a new run (202)", async () => {
    await pollUntilEnded(ws.admin, idOf(first));
    const again = await startResearch(await addUser(h, ws.org, ["researcher"]), companyId);
    expect(again.status, again.text.slice(0, 200)).toBe(202);
    expect(idOf(again)).not.toBe(idOf(first));
    await pollUntilEnded(ws.admin, idOf(again));
    expect(await dbRuns(h, ws.org.id, companyId)).toHaveLength(2);
  }, 120_000);
});
