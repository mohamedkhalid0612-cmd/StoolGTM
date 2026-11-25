// M4 Green Gate audit (2026-11-25): a reviewer's choice never turns a fact without a source into a verified fact (FR-PRV-2).
import { describe, expect, it } from "vitest";
import { effectiveLabel, toFindingView, type StoredFinding } from "./evidence";

const base: StoredFinding = { id: "f1", claim: "Name in your file: Acme", field: "company_name", label: "CONFLICTING", resolution: "CHOSEN" };
const today = new Date("2026-11-25T00:00:00Z");

describe("effectiveLabel for a chosen conflict", () => {
  it("a chosen fact with a source and a quote becomes VERIFIED_SOURCE", () => {
    const f: StoredFinding = { ...base, claim: "Acme Ltd", source_url: "https://acme.example/", snippet: "Acme Ltd, founded 2009", retrieved_at: "2026-11-25T10:00:00.000Z" };
    expect(effectiveLabel(f)).toBe("VERIFIED_SOURCE");
  });
  it("a chosen fact with no source (the name from your file) is USER_SUPPLIED, never verified", () => {
    expect(effectiveLabel(base)).toBe("USER_SUPPLIED");
    expect(toFindingView(base, { today, freshnessMonths: 12 }).label).toBe("USER_SUPPLIED");
  });
  it("an unresolved or other label is unchanged", () => {
    expect(effectiveLabel({ ...base, resolution: null })).toBe("CONFLICTING");
    expect(effectiveLabel({ ...base, label: "AI_HYPOTHESIS", resolution: null })).toBe("AI_HYPOTHESIS");
  });
});
