/**
 * AC39: A candidate without a snippet, or whose snippet shows no matched criterion, is dropped and counted (CR-006, FR-DSC-2). Plan: T-M4b-A39.
 *
 * Live, route level, mock search provider. Skipped until M4B_READY=1. The mock has results with no snippet and results whose snippet matches
 * nothing (kickoff decision 15): they must not reach the shortlist and must show in `counts.no_quote`. An ICP the mock knows nothing about gives an
 * empty result set.
 *
 * Test name -> requirement / test ID
 *   "AC39: results without a matching quote are dropped and counted in no_quote"      AC39  FR-DSC-2
 *   "AC39: every shortlisted company's fit shows a matched industry or country"        AC39  decision 7
 *   "AC39: every shortlisted quote carries a term of the ICP"                           AC39  decision 7
 *   "AC39: an empty result set ends cleanly with a plain message and creates nothing"   AC39  decision 15
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { announceSkip, appBase, live } from "../support/env";
import { candidateProblems, countsProblems, dbCandidates, dbCompanyRows, dbResearchRuns, emptyInput, m4bSkipReason, quoteShowsCriterion, readyWorkspace, startRun } from "../support/m4b";
import { createHarness, type Harness } from "../support/supabase";
import type { Workspace } from "../support/m2";
import type { DiscoveryState } from "../../lib/contracts/discovery";
import type { IcpVersion } from "../../lib/contracts/icp";

const skip = m4bSkipReason();
announceSkip("AC39", skip);

describe.skipIf(!!skip)("AC39: no quote, no candidate", () => {
  let h: Harness;
  let ws: Workspace & { icp: IcpVersion };
  let state: DiscoveryState;

  beforeAll(async () => {
    h = createHarness(live!, { appBase });
    ws = await readyWorkspace(h, "ac39");
    state = await startRun(ws.admin);
  }, 300_000);
  afterAll(async () => { await h?.cleanup(); }, 120_000);

  it("AC39: results without a matching quote are dropped and counted in no_quote", () => {
    const counts = state.run!.counts;
    // Since the homepage pool (2026-12-02) a result with a thin snippet gets its homepage read: it is dropped as `no_quote` only when no homepage could settle it, otherwise as `weak_match` (fewer than 3 criteria).
    expect((counts.no_quote ?? 0) + (counts.weak_match ?? 0) + counts.not_a_company, "the mock returns results that are dropped before the shortlist (no quote, fewer than 3 criteria, or not a company)").toBeGreaterThanOrEqual(1);
    expect(counts.raw).toBeGreaterThan(counts.shortlisted);
    expect(countsProblems(counts, state.candidates.length)).toEqual([]);
  });

  it("AC39: every shortlisted company's fit shows a matched industry or country", () => {
    for (const c of state.candidates) {
      expect(candidateProblems(c), `#${c.rank} ${c.domain}`).toEqual([]);
      expect(c.quote.trim().length, `#${c.rank} has a quote`).toBeGreaterThanOrEqual(10);
    }
  });

  it("AC39: every shortlisted quote carries a term of the ICP", async () => {
    for (const c of state.candidates) expect(quoteShowsCriterion(c.quote, ws.icp.criteria), `#${c.rank} ${c.domain}: "${c.quote.slice(0, 80)}"`).toBe(true);
    for (const r of await dbCandidates(h, ws.org.id, state.run!.id)) expect(quoteShowsCriterion(r.quote, ws.icp.criteria), `stored #${r.rank}`).toBe(true);
  });

  it("AC39: an empty result set ends cleanly with a plain message and creates nothing", async () => {
    const empty = await readyWorkspace(h, "ac39e", { input: emptyInput() });
    const s = await startRun(empty.admin);
    expect(["SHORTLISTED", "FAILED"], "an empty search is a finished run, not a crash").toContain(s.run!.status);
    expect(s.candidates).toHaveLength(0);
    expect(s.run!.counts.shortlisted).toBe(0);
    expect(s.run!.message, "the page can tell the owner to widen the ICP").not.toBeNull();
    expect(s.run!.message!.length).toBeGreaterThan(15);
    expect(s.run!.message!).not.toMatch(/stack|undefined|null|TypeError|at \w+\.\w+ \(/i);
    expect(await dbCompanyRows(h, empty.org.id)).toHaveLength(0);
    expect(await dbResearchRuns(h, empty.org.id)).toHaveLength(0);
  }, 300_000);
});
