/**
 * AC38: A run gives a shortlist where every company has a source URL and a quote; the queries are recorded and built only from ICP industries and
 * countries (CR-006, FR-DSC-1, FR-DSC-2). Plan: T-M4b-A38.
 *
 * Live, route level, on the mock search provider (tests/acceptance/README.md, M4b section). Skipped until M4B_READY=1 (the routes and the mock arrive
 * on separate branches). One run in one organization; every test reads that run.
 *
 * Test name -> requirement / test ID
 *   "AC38: a run from a complete ICP and a selected offer gives a shortlist"             AC38  FR-DSC-1
 *   "AC38: every company has a source URL on its own domain and a quote"                  AC38  FR-DSC-2
 *   "AC38: the queries are recorded and built only from the ICP's industries and countries" AC38  decision 5
 *   "AC38: GET /api/discovery shows the same run, today's count and the stored rows"        AC38  FR-DSC-6
 *   "AC38: the run wrote counts-only audit events and created nothing else"               AC38  decision 13
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { announceSkip, appBase, live } from "../support/env";
import { DISCOVERY_RUNS_PER_DAY, auditLeaks, candidateProblems, countsProblems, dbCandidates, dbCompanyRows, dbResearchRuns, dbRuns, getDiscovery, m4bSkipReason, queryProblems, readyWorkspace, startRun } from "../support/m4b";
import { createHarness, type Harness } from "../support/supabase";
import type { Workspace } from "../support/m2";
import type { DiscoveryState } from "../../lib/contracts/discovery";
import type { IcpVersion } from "../../lib/contracts/icp";

const skip = m4bSkipReason();
announceSkip("AC38", skip);

describe.skipIf(!!skip)("AC38: a shortlist with provenance and recorded queries", () => {
  let h: Harness;
  let ws: Workspace & { icp: IcpVersion };
  let state: DiscoveryState;

  beforeAll(async () => {
    h = createHarness(live!, { appBase });
    ws = await readyWorkspace(h, "ac38");
    state = await startRun(ws.admin);
  }, 300_000);
  afterAll(async () => { await h?.cleanup(); }, 120_000);

  it("AC38: a run from a complete ICP and a selected offer gives a shortlist", () => {
    expect(state.run, "a run exists").not.toBeNull();
    expect(state.run!.status).toBe("SHORTLISTED");
    expect(state.run!.icp_version).toBe(ws.icp.version);
    expect(state.run!.message, "a finished run with companies has no failure message").toBeNull();
    expect(state.candidates.length, "the mock has good companies for dental clinics in GB").toBeGreaterThan(0);
    expect(countsProblems(state.run!.counts, state.candidates.length)).toEqual([]);
    expect(state.stale).toBe(false);
  });

  it("AC38: every company has a source URL on its own domain and a quote", async () => {
    for (const c of state.candidates) expect(candidateProblems(c), `#${c.rank} ${c.domain}`).toEqual([]);
    const rows = await dbCandidates(h, ws.org.id, state.run!.id);
    expect(rows.length, "the database holds the same shortlist").toBe(state.candidates.length);
    for (const r of rows) {
      expect(r.source_url.length, `row ${r.rank} has a source URL`).toBeGreaterThan(0);
      expect(r.quote.trim().length, `row ${r.rank} has a quote`).toBeGreaterThanOrEqual(10);
      expect(r.domain.length, `row ${r.rank} has a domain`).toBeGreaterThan(2);
    }
  });

  it("AC38: the queries are recorded and built only from the ICP's industries and countries", async () => {
    const queries = state.run!.queries;
    expect(queryProblems(queries, ws.icp.criteria)).toEqual([]);
    const stored = (await dbRuns(h, ws.org.id))[0];
    expect(stored.queries, "the stored queries equal the ones the page shows").toEqual(queries);
  });

  it("AC38: GET /api/discovery shows the same run, today's count and the stored rows", async () => {
    const again = await getDiscovery(ws.admin);
    expect(again.run!.id).toBe(state.run!.id);
    expect(again.candidates.map((c) => c.id)).toEqual(state.candidates.map((c) => c.id));
    expect(again.runs_today).toBe(1);
    expect(again.runs_per_day).toBe(DISCOVERY_RUNS_PER_DAY);
    expect(await dbRuns(h, ws.org.id)).toHaveLength(1);
  });

  it("AC38: the run wrote counts-only audit events and created nothing else", async () => {
    const started = await h.auditEvents(ws.org.id, "DISCOVERY_RUN_STARTED");
    const completed = await h.auditEvents(ws.org.id, "DISCOVERY_RUN_COMPLETED");
    expect(started, "one start event").toHaveLength(1);
    expect(completed, "one completion event").toHaveLength(1);
    for (const e of [...started, ...completed]) expect(auditLeaks(e.details, state.candidates), `audit ${e.action} carries counts and ids only`).toEqual([]);
    expect(await dbCompanyRows(h, ws.org.id), "no company is created by a search").toHaveLength(0);
    expect(await dbResearchRuns(h, ws.org.id), "no research starts by a search").toHaveLength(0);
  });
});
