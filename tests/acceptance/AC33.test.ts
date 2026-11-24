/**
 * AC33: Cancellation (US15). PRD v2.2 §13.10.   Plan: T-M3-A05.   Requirements: FR-CAP-4, FR-LOG-2.
 * Given X7, cancel the S15 run: it stops before the next fetch; what was read is kept as PARTIAL; CANCELLED; no draft.
 * Log event: RUN_CANCELLED.
 *
 * Live, route level. The app must run with AI_PROVIDER=mock. With the instant mock clock a run is short, so the suite is
 * race-aware: it cancels as soon as it can and retries on fresh companies. The mid-run case is SKIPPED (never passed) if no
 * attempt managed to cancel after at least one page was read; the coordinator can also run it against a slowed mock.
 *
 * Test name -> requirement / test ID
 *   "AC33: a cancelled run ends CANCELLED, the company is CANCELLED, no draft"     AC33  FR-CAP-4  T-M3-A05
 *   "AC33: partial is true exactly when pages were read, and the pages are kept"    AC33  FR-CAP-4
 *   "AC33 mid-run: cancelling after a page was read keeps it as PARTIAL"            AC33  FR-CAP-4  T-M3-A05
 *   "AC33: RUN_CANCELLED is audited"                                                AC33  FR-LOG-1
 *   "AC33: cancelling a finished run is refused with 409"                           FR-CAP-4
 *   "AC33: a reviewer cannot cancel (403)"                                          FR-ORG-2
 *   "AC33: nothing is fetched after the cancel was acknowledged"                    FR-CAP-4
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { announceSkip, appBase, live, skipReason } from "../support/env";
import { addUser, getCompany, makeWorkspace, type Workspace } from "../support/m2";
import { expectApiError } from "../support/assertions";
import {
  M3_DOMAINS,
  addCompanyWithDomain,
  cancelRun,
  dbCompanyStatus,
  dbDrafts,
  dbFindings,
  describeRun,
  fetchEntries,
  getRun,
  isTerminal,
  pollUntilEnded,
  saveIcp,
  startAndGetRunId,
} from "../support/m3";
import { createHarness, type Harness, type TestClient } from "../support/supabase";
import type { RunDetail } from "../../lib/contracts/run";

const skip = skipReason(true);
announceSkip("AC33", skip);

const ATTEMPTS = 6;
let seq = 0;

describe.skipIf(!!skip)("AC33: cancelling a run", () => {
  let h: Harness;
  let ws: Workspace;
  let reviewer: TestClient;

  beforeAll(async () => {
    h = createHarness(live!, { appBase });
    ws = await makeWorkspace(h, "ac33");
    reviewer = await addUser(h, ws.org, ["reviewer"]);
    await saveIcp(ws.admin);
  }, 180_000);
  afterAll(async () => { await h?.cleanup(); }, 120_000);

  /** Start research on a fresh readable company and cancel straight away. Returns the final run when the cancel won the race. */
  async function startAndCancel(wait: (runId: string) => Promise<void> = async () => {}): Promise<{ run: RunDetail; companyId: string; cancelStatus: number } | null> {
    for (let i = 0; i < ATTEMPTS; i++) {
      // Same fixture site, a distinct company each time: a sub-domain is a different normalized domain (no DUPLICATE gate) on the same site.
      const n = ++seq;
      const companyId = await addCompanyWithDomain(ws.admin, `c${n}.${M3_DOMAINS.readable}`, `Lumen Wholesale ${n} ${i}`);
      const runId = await startAndGetRunId(ws.admin, companyId);
      await wait(runId);
      const res = await cancelRun(ws.admin, runId);
      if (res.status === 409) continue; // the run had already ended: try another company
      expect([200, 202], `cancel answers 200 or 202 (HTTP ${res.status}: ${res.text.slice(0, 160)})`).toContain(res.status);
      const run = await pollUntilEnded(ws.admin, runId);
      if (run.status === "CANCELLED") return { run, companyId, cancelStatus: res.status };
    }
    return null;
  }

  it("AC33: a cancelled run ends CANCELLED, the company is CANCELLED, no draft", async () => {
    const won = await startAndCancel();
    expect(won, `the cancel won the race in none of ${ATTEMPTS} attempts (the run always finished first)`).not.toBeNull();
    const { run, companyId } = won!;
    expect(run.status, describeRun(run)).toBe("CANCELLED");
    expect(run.ended_at).not.toBeNull();
    expect((await getCompany(ws.admin, companyId)).status).toBe("CANCELLED");
    expect(await dbCompanyStatus(h, ws.org.id, companyId)).toBe("CANCELLED");
    expect(await dbDrafts(h, ws.org.id, companyId)).toEqual([]);
  }, 180_000);

  it("AC33: partial is true exactly when pages were read, and the pages are kept", async () => {
    const won = await startAndCancel();
    expect(won).not.toBeNull();
    const { run, companyId } = won!;
    expect(run.partial, describeRun(run)).toBe(run.pages_fetched > 0);
    // Kept, not rolled back: the stored run still shows what was read, and no finding was discarded or invented (extraction is M4).
    expect((await getRun(ws.admin, run.id)).pages_fetched).toBe(run.pages_fetched);
    expect((await dbFindings(h, ws.org.id, companyId)).every((f) => f.run_id === run.id)).toBe(true);
  }, 180_000);

  it("AC33 mid-run: cancelling after a page was read keeps it as PARTIAL", async (ctx) => {
    let won: Awaited<ReturnType<typeof startAndCancel>> = null;
    for (let i = 0; i < ATTEMPTS && !(won && won.run.pages_fetched > 0); i++) {
      // Poll quickly and cancel as soon as the run is RESEARCHING with at least one page read.
      won = await startAndCancel(async (runId) => {
        for (let k = 0; k < 200; k++) {
          const r = await getRun(ws.admin, runId);
          if (isTerminal(r.status) || (r.status === "RESEARCHING" && r.pages_fetched >= 1)) return;
          await new Promise((res) => setTimeout(res, 25));
        }
      });
    }
    if (!won || won.run.pages_fetched === 0) ctx.skip(); // never caught mid-run with the instant clock: not reported as passed
    const run = won!.run;
    expect(run.status).toBe("CANCELLED");
    expect(run.partial, "pages were read, so the result is PARTIAL").toBe(true);
    expect(run.pages_fetched).toBeGreaterThanOrEqual(1);
    expect(run.pages_fetched).toBeLessThan(10);
    expect(await dbDrafts(h, ws.org.id, won!.companyId)).toEqual([]);
  }, 240_000);

  it("AC33: RUN_CANCELLED is audited", async () => {
    const won = await startAndCancel();
    expect(won).not.toBeNull();
    expect((await h.auditEvents(ws.org.id, "RUN_CANCELLED")).length).toBeGreaterThanOrEqual(1);
  }, 180_000);

  it("AC33: nothing is fetched after the cancel was acknowledged", async () => {
    const won = await startAndCancel();
    expect(won).not.toBeNull();
    const first = won!.run;
    await new Promise((r) => setTimeout(r, 3000));
    const later = await getRun(ws.admin, first.id);
    expect(later.status).toBe("CANCELLED");
    expect(later.pages_fetched, "the page counter does not move after the run ended").toBe(first.pages_fetched);
    expect(fetchEntries(later.log).length).toBe(fetchEntries(first.log).length);
  }, 180_000);

  it("AC33: cancelling a finished run is refused with 409", async () => {
    const companyId = await addCompanyWithDomain(ws.admin, M3_DOMAINS.forbidden, `Done Ltd ${h.runId}`);
    const run = await pollUntilEnded(ws.admin, await startAndGetRunId(ws.admin, companyId));
    expect(run.status).toBe("RESTRICTED");
    expectApiError(await cancelRun(ws.admin, run.id), 409, "CONFLICT");
    expect((await getRun(ws.admin, run.id)).status, "a finished run is not changed by a late cancel").toBe("RESTRICTED");
  }, 120_000);

  it("AC33: a reviewer cannot cancel (403)", async () => {
    const companyId = await addCompanyWithDomain(ws.admin, M3_DOMAINS.robotsDisallow, `Role Ltd ${h.runId}`);
    const runId = await startAndGetRunId(ws.admin, companyId);
    expectApiError(await cancelRun(reviewer, runId), 403, "FORBIDDEN");
    await pollUntilEnded(ws.admin, runId);
  }, 120_000);
});
