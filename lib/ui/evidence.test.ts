import { describe, expect, it } from "vitest";
import type { FindingView } from "@/lib/contracts/evidence";
import type { RunDetail, RunLogEntryView } from "@/lib/contracts/run";
import { canResolve, criterionName, findingAnchor, formatDate, isAwaitingAi, noScoreFallbackReason, notCitableNote, openConflicts, orderFindings, summarySpoken, summaryText } from "./evidence";

const f = (over: Partial<FindingView>): FindingView => ({ id: "f_1", claim: "A claim", label: "VERIFIED_SOURCE", citable: true, resolution: null, note: null, ...over });
const log = (id: number, event: string): RunLogEntryView => ({ id, at: "2026-11-25T10:00:00.000Z", event, url: null, http_status: null, robots_decision: null, details: {} });
const run = (status: RunDetail["status"], events: string[]): Pick<RunDetail, "status" | "log"> => ({ status, log: events.map((e, i) => log(i + 1, e)) });

describe("score wording", () => {
  it("shows the summary as counts and reads it out without symbols", () => {
    expect(summaryText({ met: 3, not_met: 0, unknown: 1 })).toBe("3 met · 0 not met · 1 unknown");
    expect(summarySpoken({ met: 3, not_met: 0, unknown: 1 })).toBe("3 met, 0 not met, 1 unknown");
  });
  it("names the criteria in plain words and never shows a raw id", () => {
    expect(criterionName("C2_size")).toBe("Company size");
    expect(criterionName("C5_funding_round")).toBe("Funding round");
    expect(criterionName("")).toBe("Criterion");
  });
  it("has a plain reason for every state without a score", () => {
    expect(noScoreFallbackReason("NO_EVIDENCE")).toMatch(/Fewer than 2 verified facts/);
    expect(noScoreFallbackReason("NEEDS_RESOLUTION")).toMatch(/reviewer or admin/);
    expect(noScoreFallbackReason("NOT_RESEARCHED")).toMatch(/not been run/);
  });
});

describe("findings", () => {
  it("lists citable facts first and keeps the others visible", () => {
    const out = orderFindings([f({ id: "a", citable: false, label: "STALE" }), f({ id: "b" }), f({ id: "c", citable: false, label: "AI_HYPOTHESIS" }), f({ id: "d" })]);
    expect(out.map((x) => x.id)).toEqual(["b", "d", "a", "c"]);
  });
  it("explains in words why a fact is not citable; the server note wins", () => {
    expect(notCitableNote(f({}))).toBeNull();
    expect(notCitableNote(f({ citable: false, label: "STALE", note: "Older than your 6-month limit" }))).toBe("Older than your 6-month limit");
    expect(notCitableNote(f({ citable: false, label: "AI_HYPOTHESIS" }))).toMatch(/AI guess/);
    expect(notCitableNote(f({ citable: false, label: "STALE" }))).toMatch(/freshness limit/);
    expect(notCitableNote(f({ citable: false, label: "CONFLICTING" }))).toMatch(/reviewer/);
    expect(notCitableNote(f({ citable: false, label: "CONFLICTING", resolution: "REJECTED" }))).toMatch(/rejected/);
  });
  it("finds open conflicts by field and ignores settled ones and lone facts", () => {
    const open = [f({ id: "a", field: "employee_count", label: "CONFLICTING", citable: false }), f({ id: "b", field: "employee_count", label: "CONFLICTING", citable: false })];
    expect(openConflicts(open)).toHaveLength(1);
    expect(openConflicts(open)[0].findings.map((x) => x.id)).toEqual(["a", "b"]);
    expect(openConflicts([open[0]])).toEqual([]);
    expect(openConflicts(open.map((x, i) => ({ ...x, resolution: i ? ("REJECTED" as const) : ("CHOSEN" as const) })))).toEqual([]);
    expect(openConflicts([f({ id: "x", field: "industry" })])).toEqual([]);
  });
  it("makes safe in-page anchors", () => {
    expect(findingAnchor("f 1/<x>")).toBe("finding-f_1__x_");
  });
  it("formats dates the same way for a date and a timestamp", () => {
    expect(formatDate("2026-10-14")).toBe("14 Oct 2026");
    expect(formatDate("2026-10-14T23:30:00.000Z")).toBe("14 Oct 2026");
    expect(formatDate("garbage")).toBe("garbage");
  });
});

describe("who may resolve", () => {
  it("allows admin and reviewer only", () => {
    expect(canResolve(["admin"])).toBe(true);
    expect(canResolve(["reviewer"])).toBe(true);
    expect(canResolve(["researcher"])).toBe(false);
    expect(canResolve([])).toBe(false);
    expect(canResolve(undefined)).toBe(false);
  });
});

describe("waiting for Claude Code (development)", () => {
  it("is true only while RESEARCHING with awaiting_ai in the log", () => {
    expect(isAwaitingAi(run("RESEARCHING", ["Run started", "awaiting_ai"]))).toBe(true);
    expect(isAwaitingAi(run("RESEARCHING", ["Run started", "Page read"]))).toBe(false);
    expect(isAwaitingAi(run("RESEARCHED", ["awaiting_ai"]))).toBe(false);
    expect(isAwaitingAi(run("QUEUED", ["awaiting_ai"]))).toBe(false);
    expect(isAwaitingAi(null)).toBe(false);
  });
  it("stops once the log shows the AI step finished", () => {
    expect(isAwaitingAi(run("RESEARCHING", ["awaiting_ai", "AI step finished"]))).toBe(false);
  });
});
