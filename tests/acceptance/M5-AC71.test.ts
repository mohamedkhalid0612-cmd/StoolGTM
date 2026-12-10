/**
 * M5-AC71: The approval view keeps the evidence the draft was checked against (m5-kickoff.md decision 7; FR-APR-3). Plan: T-M5-A71.
 * Each draft stores a snapshot of the facts it cites (claim, quote, source, time). If the company is researched again afterwards and its findings
 * are replaced, the approval view still shows the original quotes, with the RESEARCH_UPDATED warning, so the reviewer approves what was really
 * checked. The warning is a notice, not a block.
 *
 * Live, route level. Skipped until M5_READY=1. The "research again" step is seeded with the secret key: the findings of the company are replaced and a
 * newer finished research run is added (the pipeline is not under test here, the draft view is).
 *
 * Test name -> requirement / test ID
 *   "M5-AC71: before the company is researched again ..."   AC71  (control: no warning)
 *   "M5-AC71: after research ..."                            AC71  decision 7  T-M5-A71
 *   "M5-AC71: the warning is a notice ..."                   AC71  (approve still works, on the original evidence)
 *   "M5-AC71: a draft of a company that was not ..."         AC71  (the warning is per company)
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { announceSkip, appBase, live } from "../support/env";
import { createHarness, type Harness } from "../support/supabase";
import {
  approve, dbDraftById, getDraft, m5SkipReason, makeM5World, seedFinding, seedRun, seedScenario, type M5World, type Scenario,
} from "../support/m5";
import type { DraftView } from "../../lib/contracts/draft";
import type { FixtureFact } from "../fixtures/drafts";

const skip = m5SkipReason(true);
announceSkip("M5-AC71", skip);

const NEW_CLAIM = "Plans to close the Leeds warehouse by March";
const NEW_QUOTE = "We are closing our Leeds warehouse in March and moving all stock to Rotterdam.";
const NEW_FACT: FixtureFact = { claim: NEW_CLAIM, label: "VERIFIED_SOURCE", snippet: NEW_QUOTE, signal_type: "expansion", source_url: "https://northwind.example/news/closure", retrieved_at: new Date().toISOString() };

const evidenceText = (v: DraftView): string => JSON.stringify(v.segments.flatMap((s) => s.evidence));
const wait = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

describe.skipIf(!!skip)("M5-AC71: the evidence snapshot", () => {
  let h: Harness;
  let w: M5World;
  let changed: Scenario; // researched again after the draft was written
  let approvable: Scenario; // the same, approved afterwards
  let untouched: Scenario; // never researched again

  /** "Researched again": the old findings are replaced by a new one and a newer finished run exists. */
  async function researchAgain(s: Scenario): Promise<void> {
    const patch = await w.h.service("PATCH", `/findings?org_id=eq.${w.org.id}&company_id=eq.${s.companyId}`, { claim: "Replaced claim (research was run again)", snippet: "Replaced quote that says something else entirely." });
    if (patch.status >= 300) {
      const del = await w.h.service("DELETE", `/findings?org_id=eq.${w.org.id}&company_id=eq.${s.companyId}`);
      if (del.status >= 300) throw new Error(`could not replace the findings: PATCH ${patch.status}, DELETE ${del.status} ${del.text.slice(0, 160)}`);
    }
    await seedFinding(w, s.companyId, NEW_FACT);
    await seedRun(w, s.companyId);
  }

  beforeAll(async () => {
    h = createHarness(live!, { appBase });
    w = await makeM5World(h, "m5ac71");
    changed = await seedScenario(w, { draft: {} });
    approvable = await seedScenario(w, { draft: {} });
    untouched = await seedScenario(w, { draft: {} });
  }, 300_000);
  afterAll(async () => { await h?.cleanup(); }, 120_000);

  it("M5-AC71: before the company is researched again, the view shows the evidence and no RESEARCH_UPDATED warning", async () => {
    const view = await getDraft(w.reviewer, changed.draftId!);
    expect(view.warnings).not.toContain("RESEARCH_UPDATED");
    const ev = evidenceText(view);
    expect(ev).toContain(changed.facts.leeds.snippet!);
    expect(ev).toContain(changed.facts.careers.snippet!);
  });

  it("M5-AC71: after the company is researched again, the view still shows the quotes the draft was checked against, with the RESEARCH_UPDATED warning", async () => {
    await wait(1500); // the new run must be newer than the draft
    await researchAgain(changed);
    await researchAgain(approvable);
    const view = await getDraft(w.reviewer, changed.draftId!);
    expect(view.warnings, "the reviewer is told the research moved on").toContain("RESEARCH_UPDATED");
    const ev = evidenceText(view);
    expect(ev, "the original leeds quote").toContain(changed.facts.leeds.snippet!);
    expect(ev, "the original careers quote").toContain(changed.facts.careers.snippet!);
    expect(ev, "the original claim").toContain(changed.facts.leeds.claim);
    expect(ev, "the new quote is not shown beside the old sentences").not.toContain(NEW_QUOTE);
    expect(ev).not.toContain(NEW_CLAIM);
    expect(ev).not.toContain("Replaced quote");
    const ids = view.segments.flatMap((s) => s.evidence.map((e) => e.fact_id));
    expect(ids, "the ids of the snapshot, not of the new findings").toEqual(expect.arrayContaining([changed.ids.leeds!, changed.ids.careers!]));
  });

  it("M5-AC71: the snapshot is stored with the draft: the stored evidence is unchanged by the new research", async () => {
    const row = await dbDraftById(h, w.org.id, changed.draftId!);
    const stored = JSON.stringify(row.evidence ?? []);
    expect(stored).toContain(changed.facts.leeds.snippet!);
    expect(stored).not.toContain(NEW_QUOTE);
  });

  it("M5-AC71: the warning is a notice, not a block: the draft is still DRAFT_READY and can be approved, on the original evidence", async () => {
    const before = await getDraft(w.reviewer, approvable.draftId!);
    expect(before.state).toBe("DRAFT_READY");
    expect(before.warnings).toContain("RESEARCH_UPDATED");
    expect(before.can.approve).toBe(true);
    const after = await approve(w.reviewer, approvable.draftId!);
    expect(after.state).toBe("APPROVED");
    expect(evidenceText(after)).toContain(approvable.facts.leeds.snippet!);
    expect(evidenceText(after)).not.toContain(NEW_QUOTE);
  });

  it("M5-AC71: a draft of a company that was not researched again has no such warning (the warning is per company)", async () => {
    const view = await getDraft(w.reviewer, untouched.draftId!);
    expect(view.warnings).not.toContain("RESEARCH_UPDATED");
  });
});
