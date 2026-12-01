/**
 * AC64: A search failure, or no provider set up, does not fail the research: the run finishes with its website findings and a warning, and the mentions
 * answer says `searched: false` with a plain message; no snippet or title reaches a log or the audit (CR-008 Phase 1, kickoff decisions 1, 2, 6). Plan: T-CR8-A64.
 *
 * Live, route level, mock providers. Skipped until CR008_READY=1. The failing search uses FIXTURE.failName (a name the mock search turns into a provider
 * failure; override CR008_FAIL_NAME). The no-provider case needs a SECOND app instance started without DISCOVERY_PROVIDER (CR008_NOPROVIDER_BASE) and is
 * skipped without it. Nothing here calls a real search provider.
 *
 * Test name -> requirement / test ID
 *   "AC64: a failing search leaves the run finished with its findings and a warning"          AC64  decision 6
 *   "AC64: the mentions answer says searched false with a plain message and no rows"          AC64  decision 6
 *   "AC64: no title, snippet or full result URL in the run log or the audit"                   AC64  decision 1
 *   "AC64: with no provider set up the step is skipped with a plain message"                  AC64  decision 2 (needs CR008_NOPROVIDER_BASE)
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { announceSkip, appBase, live } from "../support/env";
import {
  FIXTURE, NO_PROVIDER_MESSAGE, SEARCH_FAILED_WARNING, cr008SkipReason, dbMentions, mentionAudit, mentionLeaks, mentionRowCounts, researchWithMentions, researchWorkspace, runWarningText, type Researched,
} from "../support/cr008";
import { dbFindings } from "../support/m3";
import { createHarness, type Harness } from "../support/supabase";
import type { Workspace } from "../support/m2";

const skip = cr008SkipReason();
announceSkip("AC64", skip);

describe.skipIf(!!skip)("AC64: failure does not fail the research", () => {
  let h: Harness;
  let ws: Workspace;
  let wsFail: Workspace;
  let ok: Researched;
  let failed: Researched;

  beforeAll(async () => {
    h = createHarness(live!, { appBase });
    ws = await researchWorkspace(h, "ac64");
    ok = await researchWithMentions(ws.admin);
    wsFail = await researchWorkspace(h, "ac64f"); // the same domain cannot be added twice in one organization
    failed = await researchWithMentions(wsFail.admin, { name: FIXTURE.failName });
  }, 400_000);
  afterAll(async () => { await h?.cleanup(); }, 120_000);

  it("AC64: a failing search leaves the run finished with its findings and a warning", async () => {
    expect(failed.run.status, `the run is not FAILED (${failed.run.message})`).toBe("RESEARCHED");
    expect((await dbFindings(h, wsFail.org.id, failed.companyId)).length, "the website findings are kept").toBeGreaterThan(0);
    expect(runWarningText(failed.run), "a warning says the public search did not finish").toContain(SEARCH_FAILED_WARNING);
    expect(failed.run.log.some((e) => /mention/i.test(e.event)), "the run log has a line for the step").toBe(true);
  });

  it("AC64: the mentions answer says searched false with a plain message and no rows", async () => {
    expect(failed.list.searched).toBe(false);
    expect(failed.list.mentions).toEqual([]);
    expect(failed.list.message, "a plain-English line").toBeTruthy();
    expect(failed.list.message!.length).toBeLessThanOrEqual(300);
    expect(failed.list.message).not.toMatch(/\b(error|exception|stack|429|5\d\d|timeout|undefined|null)\b/i);
    expect((await dbMentions(h, wsFail.org.id, failed.companyId)).length).toBe(0);
  });

  it("AC64: no title, snippet or full result URL in the run log or the audit", async () => {
    expect(ok.list.mentions.length, "the successful run has mentions to look for").toBeGreaterThan(0);
    const events = (await Promise.all([ws.org.id, wsFail.org.id].flatMap((o) => [mentionAudit(h, o), h.auditEvents(o, "RUN_FINISHED"), h.auditEvents(o, "RESEARCH_STARTED")]))).flat();
    for (const [label, hay] of [["ok log", ok.run.log], ["failed log", failed.run.log], ["failed message", failed.run.message], ["audit", events.map((e) => e.details)]] as const) {
      expect(mentionLeaks(hay, ok.list.mentions), label).toEqual([]);
    }
  });

  it.skipIf(!FIXTURE.noProviderBase)("AC64: with no provider set up the step is skipped with a plain message", async () => {
    const h2 = createHarness(live!, { appBase: FIXTURE.noProviderBase });
    try {
      const w = await researchWorkspace(h2, "ac64np");
      const r = await researchWithMentions(w.admin);
      expect(r.run.status, `the research still finishes (${r.run.message})`).toBe("RESEARCHED");
      expect(r.list.searched).toBe(false);
      expect(r.list.message).toContain(NO_PROVIDER_MESSAGE);
      expect(r.list.mentions).toEqual([]);
      expect(await mentionRowCounts(h2, w.org.id, r.companyId), "no mention row; social links from the site may exist").toMatchObject({ mentions: 0 });
    } finally {
      await h2.cleanup();
    }
  }, 300_000);
});
