/**
 * AC61: A researched company has the social links its own website lists, recorded as links only, each with `found_on`; links on other hosts are
 * ignored (CR-008 Phase 1, kickoff decision 5). Plan: T-CR8-A61.
 *
 * Live, route level, mock providers. Skipped until CR008_READY=1. The fixture company is FIXTURE (tests/support/cr008.ts): its own site lists social
 * links (and a link to a partner site, which is not a social host). The social-host and company-page rules in the helper are the test's own.
 *
 * Test name -> requirement / test ID
 *   "AC61: the links the site lists are recorded with found_on, on social hosts only"      AC61  decision 5
 *   "AC61: links on other hosts are ignored and no platform was fetched"                    AC61  decision 5, 12
 *   "AC61: the database holds the same links, each belonging to the run"                    AC61  decision 7
 *   "AC61: a site that lists no social link has none recorded"                              AC61  (needs CR008_PLAIN_DOMAIN)
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { announceSkip, appBase, live } from "../support/env";
import {
  FIXTURE, cr008SkipReason, dbSocialLinks, researchWithMentions, researchWorkspace, socialHostsInLog, socialLinkProblems, type Researched,
} from "../support/cr008";
import { hostsInLog } from "../support/m3";
import { createHarness, type Harness } from "../support/supabase";
import type { Workspace } from "../support/m2";

const skip = cr008SkipReason();
announceSkip("AC61", skip);

describe.skipIf(!!skip)("AC61: social links from the company's own site", () => {
  let h: Harness;
  let ws: Workspace;
  let r: Researched;

  beforeAll(async () => {
    h = createHarness(live!, { appBase });
    ws = await researchWorkspace(h, "ac61");
    r = await researchWithMentions(ws.admin);
  }, 300_000);
  afterAll(async () => { await h?.cleanup(); }, 120_000);

  it("AC61: the links the site lists are recorded with found_on, on social hosts only", () => {
    expect(r.run.status, `the website research finished (${r.run.message})`).toBe("RESEARCHED");
    expect(r.list.run_id, "the list belongs to the latest finished run").toBe(r.run.id);
    expect(r.list.social_links.length, "the fixture site lists social links").toBeGreaterThanOrEqual(1);
    expect(socialLinkProblems(r.list, { name: FIXTURE.name, domain: FIXTURE.domain })).toEqual([]);
    expect(new Set(r.list.social_links.map((l) => l.platform)).size, "more than one platform is listed").toBeGreaterThanOrEqual(2);
  });

  it("AC61: links on other hosts are ignored and no platform was fetched", () => {
    // The fixture site also links to a partner site and to a file; neither is a social link.
    expect(r.list.social_links.filter((l) => /partner\.example|\.pdf($|\?)/i.test(l.url)), "non-social links are not recorded").toEqual([]);
    expect(socialHostsInLog(r.run.log), "no social host was requested: links only, the platform page is never read").toEqual([]);
    const own = hostsInLog(r.run.log);
    expect(own.every((host) => host === FIXTURE.domain || host.endsWith(`.${FIXTURE.domain}`)), `the research only fetched the company's own site (saw ${own.join(", ")})`).toBe(true);
  });

  it("AC61: the database holds the same links, each belonging to the run", async () => {
    const rows = await dbSocialLinks(h, ws.org.id, r.companyId);
    expect(rows.map((x) => x.url).sort()).toEqual(r.list.social_links.map((l) => l.url).sort());
    expect(rows.every((x) => x.run_id === r.run.id)).toBe(true);
  });

  it.skipIf(!FIXTURE.plainDomain)("AC61: a site that lists no social link has none recorded", async () => {
    const plain = await researchWithMentions(ws.admin, { domain: FIXTURE.plainDomain!, name: "Plain Fixture Co" });
    expect(plain.list.social_links).toEqual([]);
  }, 120_000);
});
