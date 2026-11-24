/**
 * NFR-PERF-1: a 1,000-row import summary arrives in under 30 seconds. PRD v2.2 §11 / M2 exit criteria.
 * Also proves the upper limit itself works: exactly 1,000 rows (FR-IMP-6) are accepted.
 * Plan: M2 exit criteria (timing).   The measured time covers the whole POST /api/imports round trip including the summary.
 *
 * Test name -> requirement / test ID
 *   "NFR-PERF-1: a 1,000-row import returns its summary in under 30 s"      NFR-PERF-1  FR-IMP-6
 *   "NFR-PERF-1: all 1,000 rows are listed with a result"                    NFR-PERF-1
 *   "NFR-PERF-1 offline: the generated 1,000-row file is valid and within the limits"   (always runs)
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { IMPORT_MAX_BYTES, IMPORT_MAX_ROWS } from "../../lib/contracts/import";
import { byteLength, countDataRows, csv1000 } from "../support/csv";
import { announceSkip, appBase, live, skipReason } from "../support/env";
import { getImportDetail, importCsv, makeWorkspace, parseSummary, type Workspace } from "../support/m2";
import { createHarness, type Harness } from "../support/supabase";
import type { ImportSummary } from "../../lib/contracts/company";

const NFR_PERF_1_LIMIT_MS = 30_000;
const skip = skipReason(true);
announceSkip("NFR-PERF-1", skip);

describe("NFR-PERF-1 offline: the timing fixture", () => {
  it("NFR-PERF-1 offline: the generated 1,000-row file is valid and within the limits", () => {
    const csv = csv1000();
    expect(countDataRows(csv)).toBe(IMPORT_MAX_ROWS);
    expect(byteLength(csv)).toBeLessThan(IMPORT_MAX_BYTES);
  });
});

describe.skipIf(!!skip)("NFR-PERF-1: 1,000-row import timing", () => {
  let h: Harness;
  let ws: Workspace;
  let summary: ImportSummary;
  let elapsedMs = 0;

  beforeAll(async () => {
    h = createHarness(live!, { appBase });
    ws = await makeWorkspace(h, "perf");
    const csv = csv1000();
    const started = performance.now();
    const res = await importCsv(ws.admin, csv, { fileName: "perf-1000.csv" });
    elapsedMs = performance.now() - started;
    summary = parseSummary(res);
    console.warn(`[NFR-PERF-1] 1,000-row import summary took ${Math.round(elapsedMs)} ms (limit ${NFR_PERF_1_LIMIT_MS} ms)`);
  }, 180_000);
  afterAll(async () => { await h?.cleanup(); }, 180_000);

  it("NFR-PERF-1: a 1,000-row import returns its summary in under 30 s", () => {
    expect(summary.status).toBe("completed");
    expect(summary.counts).toMatchObject({ total: 1000, accepted: 1000 });
    expect(elapsedMs).toBeLessThan(NFR_PERF_1_LIMIT_MS);
  });

  it("NFR-PERF-1: all 1,000 rows are listed with a result", async () => {
    const detail = await getImportDetail(ws.admin, summary.id);
    expect(detail.rows).toHaveLength(1000);
    expect(new Set(detail.rows.map((r) => r.row_number)).size).toBe(1000);
    expect(detail.rows.every((r) => r.result === "ACCEPTED")).toBe(true);
  }, 120_000);
});
