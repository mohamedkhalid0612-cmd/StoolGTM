/**
 * AC63: Personal profiles and posts by people, directories, the company's own domain, duplicates and results that do not name the company are dropped
 * and counted; none is stored (CR-008 Phase 1, kickoff decision 4). Plan: T-CR8-A63.
 *
 * Live, route level, mock providers. Skipped until CR008_READY=1. The mock (WS-AI) returns, for the fixture company, personal LinkedIn profiles and
 * posts, X and Instagram posts, a directory, the company's own domain, a duplicate URL, and news about ANOTHER company with a similar name. The drop
 * rules in tests/support/cr008.ts are the test's own, written from the kickoff.
 *
 * Test name -> requirement / test ID
 *   "AC63: none of the dropped kinds is on the list or in the database"                        AC63  decision 4
 *   "AC63: the counts say how much was dropped, per reason"                                     AC63  decision 4, 6
 *   "AC63: the counts add up against what was stored and agree in log and audit"                AC63  decision 6, 7
 *   "AC63: every kept result names this company, not one with a similar name"                   AC63  decision 4
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { announceSkip, appBase, live } from "../support/env";
import {
  FIXTURE, countsProblems, cr008SkipReason, dbMentions, isDirectoryUrl, isPersonalProfileUrl, mentionAudit, mentionLogEntries, namesCompany, normalizeUrl, readCounts,
  researchWithMentions, researchWorkspace, type Researched,
} from "../support/cr008";
import { registrableDomain } from "../support/m4b";
import { createHarness, type Harness } from "../support/supabase";
import type { Workspace } from "../support/m2";
import type { MentionCounts } from "../../lib/contracts/mentions";

const skip = cr008SkipReason();
announceSkip("AC63", skip);

describe.skipIf(!!skip)("AC63: what is dropped", () => {
  let h: Harness;
  let ws: Workspace;
  let r: Researched;
  let counts: MentionCounts;
  const ctx = { name: FIXTURE.name, domain: FIXTURE.domain };

  beforeAll(async () => {
    h = createHarness(live!, { appBase });
    ws = await researchWorkspace(h, "ac63");
    r = await researchWithMentions(ws.admin);
    const audit = await mentionAudit(h, ws.org.id);
    counts = readCounts(audit[0]?.details)!;
  }, 300_000);
  afterAll(async () => { await h?.cleanup(); }, 120_000);

  it("AC63: none of the dropped kinds is on the list or in the database", async () => {
    expect(r.list.mentions.length, "there is something left after dropping").toBeGreaterThan(0);
    const rows = await dbMentions(h, ws.org.id, r.companyId);
    for (const [where, urls] of [["API", r.list.mentions.map((m) => m.source_url)], ["database", rows.map((x) => x.source_url)]] as const) {
      expect(urls.filter(isPersonalProfileUrl), `${where}: personal profiles and posts by people`).toEqual([]);
      expect(urls.filter(isDirectoryUrl), `${where}: directories and databases`).toEqual([]);
      expect(urls.filter((u) => registrableDomain(new URL(u).hostname) === registrableDomain(FIXTURE.domain)), `${where}: the company's own domain`).toEqual([]);
      const keys = urls.map(normalizeUrl);
      expect(new Set(keys).size, `${where}: duplicates`).toBe(keys.length);
    }
    expect(rows.filter((x) => x.snippet.trim() === ""), "results without a snippet").toEqual([]);
    expect(rows.filter((x) => !namesCompany(`${x.title} ${x.snippet}`, ctx.name, ctx.domain)), "results that do not name the company").toEqual([]);
  });

  it("AC63: the counts say how much was dropped, per reason", () => {
    expect(counts, "MENTIONS_SAVED carries the counts").toBeTruthy();
    expect(counts.personal_removed, "the fixtures hold personal profiles and posts").toBeGreaterThanOrEqual(1);
    expect(counts.not_about_company, "the fixtures hold results that do not name the company").toBeGreaterThanOrEqual(1);
    expect(counts.duplicates, "the fixtures hold a duplicate URL").toBeGreaterThanOrEqual(1);
  });

  it("AC63: the counts add up against what was stored and agree in log and audit", () => {
    expect(countsProblems(counts, r.list)).toEqual([]);
    const logCounts = mentionLogEntries(r.run.log).map((e) => readCounts(e.details)).find((c) => c !== null);
    expect(logCounts, "the run log step carries the same counts").toEqual(counts);
  });

  it("AC63: every kept result names this company, not one with a similar name", () => {
    for (const m of r.list.mentions) expect(namesCompany(`${m.title} ${m.snippet}`, ctx.name, ctx.domain), `${m.source_url} names the company`).toBe(true);
  });
});
