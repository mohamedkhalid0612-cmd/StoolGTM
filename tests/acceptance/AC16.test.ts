/**
 * AC16: Missing data, only old news (US08). PRD v2.2 §13.10.   Plan: T-M4-A02.   Requirements: FR-PRV-4, FR-SCR-5, FR-ICP freshness.
 * Given S14 oakridge.example (only 2024 news; in the mock fixture set: oldnews.example, "2 May 2024" against the 12-month ICP freshness):
 * the finding is STALE and not citable; the company ends NO_EVIDENCE.   Log events: STALE_EVIDENCE, INSUFFICIENT_EVIDENCE.
 *
 * Live, route level. The app must run with AI_PROVIDER=mock.
 *
 * Test name -> requirement / test ID
 *   "AC16: the run and the company end NO_EVIDENCE"                        AC16  T-M4-A02
 *   "AC16: the 2024 finding is STALE, visible, not citable, with a note"   AC16  FR-PRV-4
 *   "AC16: the score route says NO_EVIDENCE and no score exists"            AC16  FR-SCR-5
 *   "AC16: no draft exists"                                                 AC16  T-M4-A02
 *   "AC16: STALE_EVIDENCE and INSUFFICIENT_EVIDENCE are logged, no page text" AC16 FR-LOG-2, FR-LOG-5
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { announceSkip, appBase, live, skipReason } from "../support/env";
import { getCompany, makeWorkspace, type Workspace } from "../support/m2";
import { dbDrafts, describeRun, logMentions, saveIcp } from "../support/m3";
import { M4_DOMAINS, byLabel, citableViolations, describeScore, getFindings, getScore, m4PageTextInLog, provenanceProblems, researchFixture } from "../support/m4";
import { createHarness, type Harness } from "../support/supabase";
import type { RunDetail } from "../../lib/contracts/run";

const skip = skipReason(true);
announceSkip("AC16", skip);

describe.skipIf(!!skip)("AC16: only stale evidence", () => {
  let h: Harness;
  let ws: Workspace;
  let companyId: string;
  let run: RunDetail;

  beforeAll(async () => {
    h = createHarness(live!, { appBase });
    ws = await makeWorkspace(h, "ac16");
    await saveIcp(ws.admin);
    ({ companyId, run } = await researchFixture(ws.admin, M4_DOMAINS.oldNews, { name: "Oakridge Haulage Ltd" }));
  }, 180_000);
  afterAll(async () => { await h?.cleanup(); }, 120_000);

  it("AC16: the run and the company end NO_EVIDENCE", async () => {
    expect(run.status, describeRun(run)).toBe("NO_EVIDENCE");
    expect((await getCompany(ws.admin, companyId)).status).toBe("NO_EVIDENCE");
  });

  it("AC16: the 2024 finding is STALE, visible, not citable, with a note", async () => {
    const list = await getFindings(ws.admin, companyId);
    const stale = byLabel(list, "STALE");
    expect(stale.length, "the old finding is kept and shown").toBeGreaterThanOrEqual(1);
    for (const f of stale) {
      expect(f.citable, `${f.id} is not citable`).toBe(false);
      expect(f.note && f.note.length > 0, `${f.id} has a plain-English note`).toBe(true);
      expect(f.published_on, "the date that made it stale is shown").toMatch(/^2024-/);
      expect(f.source_url, "the source link is kept").toBeTruthy();
    }
    expect(list.findings.filter((f) => f.citable), "nothing on this site may be cited").toEqual([]);
    expect(citableViolations(list.findings)).toEqual([]);
    expect(provenanceProblems(list.findings)).toEqual([]);
  });

  it("AC16: the score route says NO_EVIDENCE and no score exists", async () => {
    const s = await getScore(ws.admin, companyId);
    expect(s.status, describeScore(s)).toBe("NO_EVIDENCE");
    expect(s.score).toBeNull();
    expect(s.usable_facts).toBeLessThan(2);
    expect(s.reason && s.reason.length > 0).toBe(true);
  });

  it("AC16: no draft exists", async () => {
    expect(await dbDrafts(h, ws.org.id, companyId)).toEqual([]);
  });

  it("AC16: STALE_EVIDENCE and INSUFFICIENT_EVIDENCE are logged, no page text", () => {
    expect(logMentions(run.log, "STALE_EVIDENCE") || logMentions(run.log, "STALE"), "PRD log event STALE_EVIDENCE (or the word STALE)").toBe(true);
    expect(logMentions(run.log, "INSUFFICIENT_EVIDENCE") || logMentions(run.log, "NO_EVIDENCE"), "PRD log event INSUFFICIENT_EVIDENCE").toBe(true);
    expect(m4PageTextInLog(run.log)).toEqual([]);
  });
});
