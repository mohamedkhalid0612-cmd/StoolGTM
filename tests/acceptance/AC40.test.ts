/**
 * AC40: Directory, marketplace, social, news, job sites and the client's own domain never reach the shortlist; subdomains of blocked domains
 * too (CR-006, FR-DSC-3). Plan: T-M4b-A40.
 *
 * Live, route level, mock search provider. Skipped until M4B_READY=1. The organization's own website is set to FIXTURE.ownDomain (the domain the
 * mock returns among its results; override with M4B_OWN_DOMAIN). The blocked-domain list in tests/support/m4b.ts is the test's own, written from the
 * kickoff, so a gap in the product's list shows here.
 *
 * Test name -> requirement / test ID
 *   "AC40: no blocked site and no own domain on the shortlist (API and database)"    AC40  FR-DSC-3
 *   "AC40: the filters removed something and the counts say how much"                 AC40  decision 6
 *   "AC40: a company that merely contains a blocked name is not removed"               AC40  decision 6
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { announceSkip, appBase, live } from "../support/env";
import { FIXTURE, dbCandidates, domainProblems, fixtureHints, isBlockedHost, m4bSkipReason, readyWorkspace, registrableDomain, startRun } from "../support/m4b";
import { createHarness, type Harness } from "../support/supabase";
import type { Workspace } from "../support/m2";
import type { DiscoveryState } from "../../lib/contracts/discovery";
import type { IcpVersion } from "../../lib/contracts/icp";

const skip = m4bSkipReason();
announceSkip("AC40", skip);

describe.skipIf(!!skip)("AC40: companies only", () => {
  let h: Harness;
  let ws: Workspace & { icp: IcpVersion };
  let state: DiscoveryState;
  let ownDomain: string;

  beforeAll(async () => {
    h = createHarness(live!, { appBase });
    ownDomain = (await fixtureHints()).ownDomain ?? FIXTURE.ownDomain;
    ws = await readyWorkspace(h, "ac40", { ownDomain });
    state = await startRun(ws.admin);
  }, 300_000);
  afterAll(async () => { await h?.cleanup(); }, 120_000);

  it("AC40: no blocked site and no own domain on the shortlist (API and database)", async () => {
    expect(state.candidates.length, "there are companies left after filtering").toBeGreaterThan(0);
    const problems = state.candidates.flatMap((c) => domainProblems(c.domain, ownDomain));
    expect(problems).toEqual([]);
    const rows = await dbCandidates(h, ws.org.id, state.run!.id);
    expect(rows.flatMap((r) => domainProblems(r.domain, ownDomain))).toEqual([]);
    for (const c of state.candidates) {
      const host = new URL(c.source_url).hostname;
      expect(isBlockedHost(host), `source of #${c.rank} (${host}) is not a blocked site`).toBe(false);
      expect(registrableDomain(host), `source of #${c.rank} is not the client's own site`).not.toBe(registrableDomain(ownDomain));
    }
  });

  it("AC40: the filters removed something and the counts say how much", () => {
    const counts = state.run!.counts;
    expect(counts.not_a_company, "directories, social and news results in the fixtures are counted").toBeGreaterThanOrEqual(1);
    expect(counts.own_domain, `the client's own domain (${ownDomain}) is in the fixtures and is counted`).toBeGreaterThanOrEqual(1);
    expect(counts.duplicates_in_run, "duplicates inside the run are merged and counted").toBeGreaterThanOrEqual(1);
  });

  it("AC40: a company that merely contains a blocked name is not removed", () => {
    // Self-check of the oracle used above: a company whose name resembles a blocked one is still a company.
    expect(isBlockedHost("dental-yelp.com")).toBe(false);
    expect(isBlockedHost("linkedin.com.example")).toBe(false);
    expect(new Set(state.candidates.map((c) => c.domain)).size, "one row per company domain").toBe(state.candidates.length);
  });
});
