/**
 * NFR-PERF-3: the approval view loads in under 2 seconds (M5 exit criterion, `milestone.md`). Plan: T-M5-PERF-3.
 *
 * What is measured: the data the two approval screens need before they can show something.
 *   - the queue screen (`/approvals`): `GET /api/drafts/queue`;
 *   - the approval view of one draft (`/approvals/[id]`): `GET /api/drafts/[id]` (the draft with each sentence beside its source).
 * The reader scores (`GET /api/drafts/[id]/persona-scores`) are read AFTER the draft is on the screen: the reader-scores panel mounts once the draft has
 * loaded (components/approvals/ApprovalView.tsx, PersonaSection), so they do not hold the view back. They are timed and logged, not limited.
 * The first version of this test added all three requests one after the other (3.75 s median on 2026-12-14). That is not how the page loads, so the limit
 * is applied to each screen's own request; the sequential sum stays in the log as the worst case.
 *
 * This is the data half of "load": from the test process to the app on localhost and on to the development database, so it includes the real database
 * round trips. The browser's own render time is not included; it is read in the browser pane and recorded in the validation report.
 *
 * Live, route level. Skipped until M5_READY=1 (same gate as the other M5 suites). The queue holds 12 drafts, more than a reviewer normally has waiting.
 *
 * Test name -> requirement / test ID
 *   "NFR-PERF-3 live: the queue screen's data loads in under 2 seconds (median of 5 loads)"          NFR-PERF-3
 *   "NFR-PERF-3 live: the approval view's data loads in under 2 seconds (median of 5 loads)"          NFR-PERF-3
 *   "NFR-PERF-3 live: no single queue or draft request takes 2 seconds or more"                       NFR-PERF-3
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { announceSkip, appBase, live } from "../support/env";
import { createHarness, type Harness } from "../support/supabase";
import { m5SkipReason, makeM5World, seedScenario, type M5World, type Scenario } from "../support/m5";

const skip = m5SkipReason(true);
announceSkip("NFR-PERF-3", skip);

const LIMIT_MS = 2_000;
const LOADS = 5;
const DRAFTS = 12;

const median = (xs: number[]): number => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)];

describe.skipIf(!!skip)("NFR-PERF-3 live: approval view load", () => {
  let h: Harness;
  let w: M5World;
  const scenarios: Scenario[] = [];
  const loads: { queue: number; draft: number; persona: number }[] = [];
  const timed = async (f: () => Promise<unknown>): Promise<number> => {
    const t = performance.now();
    await f();
    return performance.now() - t;
  };

  beforeAll(async () => {
    h = createHarness(live!, { appBase });
    w = await makeM5World(h, "perf3");
    for (let i = 0; i < DRAFTS; i++) scenarios.push(await seedScenario(w, { draft: {}, name: `Perf Draft ${i + 1} Ltd` }));
    // One warm-up load so the first request does not pay for a cold route or a cold connection.
    await w.reviewer.app("GET", "/api/drafts/queue");
    await w.reviewer.app("GET", `/api/drafts/${scenarios[0].draftId}`);
    for (let i = 0; i < LOADS; i++) {
      const id = scenarios[i % scenarios.length].draftId!;
      const queue = await timed(() => w.reviewer.app("GET", "/api/drafts/queue"));
      const draft = await timed(() => w.reviewer.app("GET", `/api/drafts/${id}`));
      const persona = await timed(() => w.reviewer.app("GET", `/api/drafts/${id}/persona-scores`));
      loads.push({ queue, draft, persona });
    }
    const ms = (n: number) => n.toFixed(0);
    console.log(
      `[NFR-PERF-3] ${DRAFTS} drafts in the queue; ${LOADS} loads (ms): ` +
        loads.map((l) => `queue ${ms(l.queue)} | draft ${ms(l.draft)} | reader scores ${ms(l.persona)} (sequential sum ${ms(l.queue + l.draft + l.persona)})`).join(" ;; ") +
        ` || medians: queue ${ms(median(loads.map((l) => l.queue)))}, draft ${ms(median(loads.map((l) => l.draft)))}, reader scores ${ms(median(loads.map((l) => l.persona)))}`,
    );
    // Vitest does not print the console of a passing run here, so the numbers can also be written to a folder (M5_EVIDENCE_DIR) for the validation report.
    const dir = process.env.M5_EVIDENCE_DIR;
    if (dir) {
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, "nfr-perf-3.json"), JSON.stringify({ measured_at: new Date().toISOString(), drafts_in_queue: DRAFTS, loads_ms: loads, limit_ms: LIMIT_MS }, null, 2));
    }
  }, 300_000);

  afterAll(async () => { await h?.cleanup(); }, 120_000);

  it("NFR-PERF-3 live: the queue screen's data loads in under 2 seconds (median of 5 loads)", () => {
    expect(median(loads.map((l) => l.queue))).toBeLessThan(LIMIT_MS);
  });

  it("NFR-PERF-3 live: the approval view's data loads in under 2 seconds (median of 5 loads)", () => {
    expect(median(loads.map((l) => l.draft))).toBeLessThan(LIMIT_MS);
  });

  it("NFR-PERF-3 live: no single queue or draft request takes 2 seconds or more", () => {
    for (const l of loads) {
      expect(l.queue).toBeLessThan(LIMIT_MS);
      expect(l.draft).toBeLessThan(LIMIT_MS);
    }
  });
});
