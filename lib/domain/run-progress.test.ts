import { describe, expect, it } from "vitest";
import { pagesReadSoFar, type RunLogRow, type RunRow } from "./run";

const run = (over: Partial<RunRow>): RunRow =>
  ({ id: "r", company_id: "c", status: "RESEARCHING", message: "", pages_fetched: 0, attempts: 1, cancel_requested: false, partial: false, started_at: null, ended_at: null, created_at: "2026-11-24T10:00:00Z", ...over }) as RunRow;
const entry = (event: string, outcome: string, id: number): RunLogRow =>
  ({ id, at: "2026-11-24T10:00:00Z", event, url: null, http_status: null, robots_decision: null, details: { outcome } }) as RunLogRow;

describe("live page counter (M3 progress)", () => {
  const log = [entry("robots", "ok", 1), entry("fetch", "ok", 2), entry("fetch", "skipped", 3), entry("fetch", "ok", 4), entry("fetch", "stopped", 5)];

  it("an active run counts successful fetch entries only (skipped and stopped pages are not pages read)", () => {
    expect(pagesReadSoFar(run({ status: "RESEARCHING" }), log)).toBe(2);
    expect(pagesReadSoFar(run({ status: "QUEUED" }), [])).toBe(0);
  });
  it("a finished run always shows the stored number, never the log", () => {
    expect(pagesReadSoFar(run({ status: "RESTRICTED", pages_fetched: 0 }), log)).toBe(0);
    expect(pagesReadSoFar(run({ status: "CANCELLED", pages_fetched: 3 }), [])).toBe(3);
  });
  it("never exceeds 10", () => {
    const many = Array.from({ length: 14 }, (_, i) => entry("fetch", "ok", i + 1));
    expect(pagesReadSoFar(run({ status: "RESEARCHING" }), many)).toBe(10);
  });
});
