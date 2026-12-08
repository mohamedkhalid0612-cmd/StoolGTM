import { describe, expect, it } from "vitest";
import { CompanyStatus, HoldReason, ImportRowResult } from "@/lib/contracts/status";
import { BAR_SWATCH, FUNNEL_SWATCH, HOLD_SWATCH, IMPORT_SWATCH, STATUS_SWATCH, type Swatch } from "./chart-palette";

const PATTERNS = ["solid", "hatch", "dots"];

function colourOf(s: Swatch): string {
  if (s.className.split(" ").includes("hatch")) return "chart-1";
  if (s.className.split(" ").includes("hatch-soft")) return "chart-3";
  return /--sw:var\(--p-([a-z0-9-]+)\)/.exec(s.className)?.[1] ?? "?";
}

function checkMap(name: string, map: Readonly<Record<string, Swatch>>) {
  for (const [key, s] of Object.entries(map)) {
    expect(PATTERNS, `${name}.${key} pattern`).toContain(s.pattern);
    expect(s.className, `${name}.${key} uses no raw colour`).not.toMatch(/#[0-9a-f]{3,8}\b|rgb\(|hsl\(/i);
    expect(s.words.length, `${name}.${key} words`).toBeGreaterThan(3);
    if (s.className.includes("pat-")) expect(s.className, `${name}.${key} names its pattern class`).toContain(`pat-${s.pattern}`);
  }
}

describe("chart palette (CR-012 decision 11)", () => {
  it("has a swatch for every company status (Companies choice S1)", () => {
    expect(Object.keys(STATUS_SWATCH).sort()).toEqual([...CompanyStatus.options].sort());
    checkMap("STATUS_SWATCH", STATUS_SWATCH);
  });

  it("never gives two statuses the same colour and pattern", () => {
    const seen = new Set(Object.values(STATUS_SWATCH).map((s) => `${colourOf(s)}/${s.pattern}`));
    expect(seen.size).toBe(CompanyStatus.options.length);
  });

  it("draws the 15 statuses as listed in Companies choice S1", () => {
    expect(STATUS_SWATCH.IMPORTED.words).toBe("dotted teal");
    expect(STATUS_SWATCH.RESEARCHED.words).toBe("solid dark teal");
    expect(STATUS_SWATCH.NEEDS_RESOLUTION.words).toBe("solid jade");
    expect(STATUS_SWATCH.ON_HOLD.words).toBe("hatched jade");
    expect(STATUS_SWATCH.FAILED.words).toBe("dotted dark teal");
    expect(STATUS_SWATCH.CAP_REACHED.words).toBe("hatched pale grey");
  });

  it("covers every import result, with the status look where the names match (Import choice P1)", () => {
    expect(Object.keys(IMPORT_SWATCH).sort()).toEqual([...ImportRowResult.options].sort());
    checkMap("IMPORT_SWATCH", IMPORT_SWATCH);
    expect(IMPORT_SWATCH.ACCEPTED.words).toBe("hatched dark teal");
    expect(IMPORT_SWATCH.REJECTED_INVALID.words).toBe("solid red");
    expect(IMPORT_SWATCH.SUPPRESSED).toBe(STATUS_SWATCH.SUPPRESSED);
    expect(IMPORT_SWATCH.DUPLICATE).toBe(STATUS_SWATCH.DUPLICATE);
    expect(IMPORT_SWATCH.ON_HOLD.words).toBe(STATUS_SWATCH.ON_HOLD.words);
  });

  it("covers every hold reason, each with its own pattern or colour", () => {
    expect(Object.keys(HOLD_SWATCH).sort()).toEqual([...HoldReason.options].sort());
    checkMap("HOLD_SWATCH", HOLD_SWATCH);
    expect(new Set(Object.values(HOLD_SWATCH).map((s) => `${colourOf(s)}/${s.pattern}`)).size).toBe(3);
  });

  it("has funnel and progress fills", () => {
    checkMap("FUNNEL_SWATCH", FUNNEL_SWATCH);
    checkMap("BAR_SWATCH", BAR_SWATCH);
  });
});
