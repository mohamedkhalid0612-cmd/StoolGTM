/**
 * AC44: The daily cap stops the 4th run in 24 hours with a clear message and no search call; `runs_today` is shown; with no selected offer or no
 * complete ICP the run is refused (409) (CR-006, FR-DSC-6, decision 10). Plan: T-M4b-A44.
 *
 * Live, route level, mock search provider. Skipped until M4B_READY=1. "No search call" cannot be seen over HTTP; it is shown by what a refused attempt
 * leaves behind: no run row, no DISCOVERY_RUN_STARTED event, and an unchanged `runs_today`.
 *
 * Test name -> requirement / test ID
 *   "AC44: runs_today counts 0, 1, 2, 3 and the 4th run in 24 hours is refused (429)"       AC44  FR-DSC-6
 *   "AC44: the allowance is per organization"                                                AC44  decision 9
 *   "AC44: no selected offer: 409 Choose an offer first, nothing written"                    AC44  decision 10
 *   "AC44: no ICP at all: 409, nothing written"                                              AC44  decision 10
 *   "AC44: a new ICP version without a new selection is refused (409)"                       AC44  decision 10
 *   "AC44: a new ICP version makes the shortlist stale and the confirm is refused (409)"     AC44  decision 10
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { expectApiError } from "../support/assertions";
import { announceSkip, appBase, live } from "../support/env";
import { makeWorkspace } from "../support/m2";
import { saveIcp } from "../support/m4d";
import { DISCOVERY_RUNS_PER_DAY, confirmRaw, dbCompanyRows, dbResearchRuns, dbRuns, dentalInput, getDiscovery, m4bSkipReason, readyWorkspace, startRun, startRunRaw } from "../support/m4b";
import { createHarness, type Harness } from "../support/supabase";

const skip = m4bSkipReason();
announceSkip("AC44", skip);

const CHOOSE_FIRST = /choose an offer first/i;

describe.skipIf(!!skip)("AC44: the cap and the gate", () => {
  let h: Harness;

  beforeAll(() => { h = createHarness(live!, { appBase }); });
  afterAll(async () => { await h?.cleanup(); }, 120_000);

  it("AC44: runs_today counts 0, 1, 2, 3 and the 4th run in 24 hours is refused (429)", async () => {
    const ws = await readyWorkspace(h, "ac44c");
    expect(await getDiscovery(ws.admin).then((s) => ({ today: s.runs_today, per: s.runs_per_day, run: s.run }))).toEqual({ today: 0, per: DISCOVERY_RUNS_PER_DAY, run: null });
    for (let i = 1; i <= DISCOVERY_RUNS_PER_DAY; i++) expect((await startRun(ws.admin)).runs_today, `after run ${i}`).toBe(i);
    const res = await startRunRaw(ws.admin);
    expectApiError(res, 429, "RATE_LIMITED");
    const message = (res.json as { error: { message: string } }).error.message;
    expect(message.length, "a clear message").toBeGreaterThan(15);
    expect(message).toMatch(/(limit|today|24 hours|allowance|tomorrow|too many)/i);
    expect(message).not.toMatch(/stack|undefined|TypeError/i);

    expect(await dbRuns(h, ws.org.id), "no fourth run row").toHaveLength(DISCOVERY_RUNS_PER_DAY);
    expect(await h.auditEvents(ws.org.id, "DISCOVERY_RUN_STARTED"), "no fourth start event, so no search was asked for").toHaveLength(DISCOVERY_RUNS_PER_DAY);
    const state = await getDiscovery(ws.admin);
    expect(state.runs_today).toBe(DISCOVERY_RUNS_PER_DAY);
    expect(state.run!.status, "the third shortlist is untouched").toBe("SHORTLISTED");
    expect(state.candidates.length).toBeGreaterThan(0);
    expect(await dbCompanyRows(h, ws.org.id)).toHaveLength(0);
    expect(await dbResearchRuns(h, ws.org.id)).toHaveLength(0);
  }, 600_000);

  it("AC44: the allowance is per organization", async () => {
    const other = await readyWorkspace(h, "ac44o");
    expect((await startRun(other.admin)).runs_today, "the allowance is per organization").toBe(1);
  }, 300_000);

  it("AC44: no selected offer: 409 Choose an offer first, nothing written", async () => {
    const ws = await readyWorkspace(h, "ac44n", { select: false });
    const res = await startRunRaw(ws.admin);
    expectApiError(res, 409, "CONFLICT");
    expect((res.json as { error: { message: string } }).error.message).toMatch(CHOOSE_FIRST);
    expect(await dbRuns(h, ws.org.id)).toHaveLength(0);
    expect(await h.auditEvents(ws.org.id, "DISCOVERY_RUN_STARTED")).toHaveLength(0);
    const s = await getDiscovery(ws.admin);
    expect(s.runs_today, "a refused attempt does not use the allowance").toBe(0);
    expect(s.run).toBeNull();
  }, 300_000);

  it("AC44: no ICP at all: 409, nothing written", async () => {
    const ws = await makeWorkspace(h, "ac44i");
    expectApiError(await startRunRaw(ws.admin), 409, "CONFLICT");
    expect(await dbRuns(h, ws.org.id)).toHaveLength(0);
    expect(await h.auditEvents(ws.org.id, "DISCOVERY_RUN_STARTED")).toHaveLength(0);
    expect((await getDiscovery(ws.admin)).runs_today).toBe(0);
  });

  it("AC44: a new ICP version without a new selection is refused (409)", async () => {
    const ws = await readyWorkspace(h, "ac44v");
    await saveIcp(ws.admin, dentalInput({ signals: ["new premises"] }), ws.icp);
    const res = await startRunRaw(ws.admin);
    expectApiError(res, 409, "CONFLICT");
    expect((res.json as { error: { message: string } }).error.message).toMatch(CHOOSE_FIRST);
    expect(await dbRuns(h, ws.org.id)).toHaveLength(0);
  }, 300_000);

  it("AC44: a new ICP version makes the shortlist stale and the confirm is refused (409)", async () => {
    const ws = await readyWorkspace(h, "ac44s");
    const state = await startRun(ws.admin);
    expect(state.stale).toBe(false);
    await saveIcp(ws.admin, dentalInput({ signals: ["new premises"] }), ws.icp);
    const after = await getDiscovery(ws.admin);
    expect(after.stale, "the page says the shortlist is old").toBe(true);
    const res = await confirmRaw(ws.admin, state.run!.id);
    expectApiError(res, 409, "CONFLICT");
    expect((res.json as { error: { message: string } }).error.message).toMatch(/out of date/i);
    expect(await dbCompanyRows(h, ws.org.id), "a stale confirm creates nothing").toHaveLength(0);
    expect(await dbResearchRuns(h, ws.org.id)).toHaveLength(0);
    expect((await getDiscovery(ws.admin)).run!.status).toBe("SHORTLISTED");
  }, 300_000);
});
