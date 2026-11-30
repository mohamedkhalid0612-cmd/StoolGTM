/**
 * AC41: The shortlist is ranked by the code-computed fit, capped at 25, with the match reason (quote, link, fit chips) per company; ties keep the
 * provider's order (CR-006, FR-DSC-4). Plan: T-M4b-A41.
 *
 * Live, route level, mock search provider. Skipped until M4B_READY=1. Two runs of the same ICP in one organization (the daily allowance is 3) must give
 * the same order: the mock returns its results in a fixed order, so equal scores never reorder (no sort by name). The 25 cap with more than 25 good
 * results is proved by WS-AI's unit tests; here the cap is asserted on whatever the fixtures give.
 *
 * Test name -> requirement / test ID
 *   "AC41: ranks run 1..n, ordered by fit score then matched count"                  AC41  FR-DSC-4
 *   "AC41: the fit of each company is counted per criterion by code"                  AC41  decision 8
 *   "AC41: every company shows its reason: a quote, a link and fit items"             AC41  FR-DSC-4
 *   "AC41: the shortlist never exceeds 25 companies"                                  AC41  D-17
 *   "AC41: a second run of the same ICP gives the same order (ties keep provider order)" AC41  decision 8
 *   "AC41: the stored rank equals the shown rank"                                     AC41
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { announceSkip, appBase, live } from "../support/env";
import { SHORTLIST_SIZE, candidateProblems, dbCandidates, getDiscovery, m4bSkipReason, rankProblems, readyWorkspace, startRun } from "../support/m4b";
import { createHarness, type Harness } from "../support/supabase";
import type { Workspace } from "../support/m2";
import type { DiscoveryState } from "../../lib/contracts/discovery";
import type { IcpVersion } from "../../lib/contracts/icp";

const skip = m4bSkipReason();
announceSkip("AC41", skip);

describe.skipIf(!!skip)("AC41: ranked, capped, explained", () => {
  let h: Harness;
  let ws: Workspace & { icp: IcpVersion };
  let state: DiscoveryState;

  beforeAll(async () => {
    h = createHarness(live!, { appBase });
    ws = await readyWorkspace(h, "ac41");
    state = await startRun(ws.admin);
  }, 300_000);
  afterAll(async () => { await h?.cleanup(); }, 120_000);

  it("AC41: ranks run 1..n, ordered by fit score then matched count", () => {
    expect(state.candidates.length).toBeGreaterThan(1);
    expect(rankProblems(state.candidates)).toEqual([]);
    const ranks = state.candidates.map((c) => c.rank);
    expect(ranks, "the state lists candidates best first").toEqual([...ranks].sort((a, b) => a - b));
  });

  it("AC41: the fit of each company is counted per criterion by code", () => {
    for (const c of state.candidates) expect(candidateProblems(c), `#${c.rank} ${c.domain}`).toEqual([]);
    for (const c of state.candidates) {
      expect(c.fit.some((f) => f.criterion === "industry"), `#${c.rank} lists the industry check`).toBe(true);
      expect(c.fit.some((f) => f.criterion === "country"), `#${c.rank} lists the country check`).toBe(true);
    }
  });

  it("AC41: every company shows its reason: a quote, a link and fit items", () => {
    for (const c of state.candidates) {
      expect(c.quote.trim().length, `#${c.rank} quote`).toBeGreaterThanOrEqual(10);
      expect(() => new URL(c.source_url), `#${c.rank} link`).not.toThrow();
      expect(c.fit.length, `#${c.rank} fit chips`).toBeGreaterThanOrEqual(1);
      expect(c.name.trim().length, `#${c.rank} name`).toBeGreaterThan(0);
    }
  });

  it("AC41: the shortlist never exceeds 25 companies", () => {
    expect(state.candidates.length).toBeLessThanOrEqual(SHORTLIST_SIZE);
    expect(state.run!.counts.shortlisted).toBeLessThanOrEqual(SHORTLIST_SIZE);
  });

  it("AC41: a second run of the same ICP gives the same order (ties keep provider order)", async () => {
    const second = await startRun(ws.admin);
    expect(second.run!.id).not.toBe(state.run!.id);
    expect(second.runs_today).toBe(2);
    expect(second.candidates.map((c) => c.domain), "same companies in the same order").toEqual(state.candidates.map((c) => c.domain));
    expect(second.candidates.map((c) => c.fit_score)).toEqual(state.candidates.map((c) => c.fit_score));
    expect(second.run!.queries).toEqual(state.run!.queries);
    const now = await getDiscovery(ws.admin);
    expect(now.run!.id, "GET shows the newest run").toBe(second.run!.id);
  }, 300_000);

  it("AC41: the stored rank equals the shown rank", async () => {
    const rows = await dbCandidates(h, ws.org.id, state.run!.id);
    expect(rows.map((r) => `${r.rank}:${r.domain}`)).toEqual(state.candidates.map((c) => `${c.rank}:${c.domain}`));
  });
});
