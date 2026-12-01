/**
 * AC62: Mentions are collected through the search port only; company social pages and news that name the company are kept, each with source URL, title
 * and a snippet of at most 300 characters (CR-008 Phase 1, kickoff decisions 2, 3, 4). Plan: T-CR8-A62.
 *
 * Live, route level, mock providers. Skipped until CR008_READY=1.
 *
 * Test name -> requirement / test ID
 *   "AC62: company social pages and news that name the company are kept"                     AC62  decision 4
 *   "AC62: every mention has source URL, title and a snippet of at most 300 characters"       AC62  decision 4
 *   "AC62: the mentions came through the search port: no page of a result was fetched"        AC62  decision 2, 12
 *   "AC62: the database holds the same mentions, each belonging to the run"                   AC62  decision 7
 *   "AC62: the run log has a mentions step with counts, and the counts match what is stored"  AC62  decision 6
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { announceSkip, appBase, live } from "../support/env";
import {
  FIXTURE, countsProblems, cr008SkipReason, dbMentions, listProblems, mentionAudit, mentionLogEntries, readCounts, researchWithMentions, researchWorkspace, socialHostsInLog, type Researched,
} from "../support/cr008";
import { hostsInLog } from "../support/m3";
import { MENTION_SNIPPET_MAX, SOCIAL_PLATFORMS } from "../../lib/contracts/mentions";
import { createHarness, type Harness } from "../support/supabase";
import type { Workspace } from "../support/m2";

const skip = cr008SkipReason();
announceSkip("AC62", skip);

describe.skipIf(!!skip)("AC62: mentions through the search port", () => {
  let h: Harness;
  let ws: Workspace;
  let r: Researched;
  const ctx = { name: FIXTURE.name, domain: FIXTURE.domain };

  beforeAll(async () => {
    h = createHarness(live!, { appBase });
    ws = await researchWorkspace(h, "ac62");
    r = await researchWithMentions(ws.admin);
  }, 300_000);
  afterAll(async () => { await h?.cleanup(); }, 120_000);

  it("AC62: company social pages and news that name the company are kept", () => {
    expect(r.run.status).toBe("RESEARCHED");
    expect(r.list.searched, "the mock provider is set up, so the step ran").toBe(true);
    expect(r.list.message, "nothing to explain when the step worked").toBeNull();
    expect(r.list.mentions.some((m) => SOCIAL_PLATFORMS.includes(m.platform)), "a company social page is kept").toBe(true);
    expect(r.list.mentions.some((m) => m.platform === "NEWS" || m.platform === "WEB"), "a news, press or blog page is kept").toBe(true);
    expect(listProblems(r.list, ctx)).toEqual([]);
  });

  it("AC62: every mention has source URL, title and a snippet of at most 300 characters", () => {
    expect(r.list.mentions.length).toBeGreaterThanOrEqual(2);
    for (const m of r.list.mentions) {
      expect(new URL(m.source_url).protocol, `source of ${m.platform} mention`).toMatch(/^https?:$/);
      expect(m.title.trim().length, `title of ${m.source_url}`).toBeGreaterThan(0);
      expect(m.snippet.trim().length, `snippet of ${m.source_url}`).toBeGreaterThan(0);
      expect(m.snippet.length).toBeLessThanOrEqual(MENTION_SNIPPET_MAX);
      expect(m.company_id).toBe(r.companyId);
      expect(m.run_id).toBe(r.run.id);
    }
  });

  it("AC62: the mentions came through the search port: no page of a result was fetched", () => {
    expect(socialHostsInLog(r.run.log), "no social host was requested").toEqual([]);
    const fetched = hostsInLog(r.run.log);
    for (const m of r.list.mentions) {
      const host = new URL(m.source_url).hostname;
      expect(fetched, `${host} (a mention source) was not fetched by the research`).not.toContain(host);
    }
  });

  it("AC62: the database holds the same mentions, each belonging to the run", async () => {
    const rows = await dbMentions(h, ws.org.id, r.companyId);
    expect(rows.map((x) => x.source_url).sort()).toEqual(r.list.mentions.map((m) => m.source_url).sort());
    expect(rows.every((x) => x.run_id === r.run.id && x.snippet.length <= MENTION_SNIPPET_MAX)).toBe(true);
  });

  it("AC62: the run log has a mentions step with counts, and the counts match what is stored", async () => {
    const steps = mentionLogEntries(r.run.log);
    expect(steps.length, "a step `mentions` is in the run log").toBeGreaterThanOrEqual(1);
    const counts = steps.map((s) => readCounts(s.details)).find((c) => c !== null);
    expect(counts, `the step carries counts (${JSON.stringify(steps.map((s) => s.details))})`).toBeTruthy();
    expect(countsProblems(counts!, r.list)).toEqual([]);
    const audit = await mentionAudit(h, ws.org.id);
    expect(audit.length, "one MENTIONS_SAVED event for the run").toBe(1);
    const fromAudit = readCounts(audit[0].details);
    expect(fromAudit, "the audit carries the same counts").toEqual(counts);
  });
});
