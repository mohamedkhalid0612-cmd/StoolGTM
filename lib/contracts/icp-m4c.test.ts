// CR-007 (M4c) contract rules: verified-only labels, complete versus draft ICPs, capped lists.
import { describe, expect, it } from "vitest";
import { BusinessInfo, GenerateIcpInput, IcpAnalysis, IcpDraftInput, IcpInput, IcpItem, IcpProfile, IcpVersion, SaveIcpInput, isIcpComplete } from "./index";

const base = { industries: ["Logistics"], countries: ["gb"], signals: [], exclusions: [] };

describe("complete and draft criteria", () => {
  it("a complete ICP needs a customer industry and a country", () => {
    expect(IcpInput.safeParse({ ...base, industries: [] }).success).toBe(false);
    expect(IcpInput.safeParse({ ...base, countries: [] }).success).toBe(false);
    expect(IcpInput.parse(base).countries).toEqual(["GB"]);
  });
  it("a draft may miss them but keeps every other rule", () => {
    expect(IcpDraftInput.safeParse({ ...base, industries: [], countries: [] }).success).toBe(true);
    expect(IcpDraftInput.safeParse({ ...base, employees_min: 10 }).success).toBe(false); // both or neither
    expect(IcpDraftInput.safeParse({ ...base, employees_min: 50, employees_max: 10 }).success).toBe(false);
  });
  it("a version without the flag is complete", () => {
    expect(isIcpComplete({})).toBe(true);
    expect(isIcpComplete({ complete: false })).toBe(false);
  });
  it("an IcpVersion accepts a draft with a profile and an analysis", () => {
    const v = IcpVersion.parse({
      id: "i1",
      version: 2,
      criteria: { ...base, industries: [] },
      source: "website",
      evidence: [],
      complete: false,
      profile: IcpProfile.parse({}),
      created_by: null,
      created_at: "2026-11-26T10:00:00.000Z",
    });
    expect(isIcpComplete(v)).toBe(false);
    expect(v.profile?.pain_points).toEqual([]);
  });
});

describe("verified-only items", () => {
  it("a verified item must carry its quote and its page", () => {
    expect(IcpItem.safeParse({ text: "Slow invoicing", label: "VERIFIED_ON_SITE" }).success).toBe(false);
    expect(IcpItem.safeParse({ text: "Slow invoicing", label: "VERIFIED_ON_SITE", snippet: "Invoices take weeks.", source_url: "https://x.example/" }).success).toBe(true);
  });
  it("a from-you item needs no quote", () => {
    expect(IcpItem.safeParse({ text: "Slow invoicing", label: "FROM_YOU" }).success).toBe(true);
  });
  it("there is no AI-hypothesis label", () => {
    expect(IcpItem.safeParse({ text: "x", label: "AI_HYPOTHESIS" }).success).toBe(false);
    expect(IcpItem.safeParse({ text: "x", label: "inferred" }).success).toBe(false);
  });
  it("section lists are capped", () => {
    const many = Array.from({ length: 7 }, (_, i) => ({ text: `p${i}`, label: "FROM_YOU" as const }));
    expect(IcpProfile.safeParse({ pain_points: many }).success).toBe(false);
    expect(IcpProfile.safeParse({ pain_points: many.slice(0, 6) }).success).toBe(true);
  });
});

describe("analysis, business info and requests", () => {
  it("confidence carries the inputs it was computed from", () => {
    const ok = IcpAnalysis.safeParse({ confidence: { level: "LOW", score: 20, explanation: "Few sections are backed.", inputs: { sections_total: 13, sections_verified: 2, sections_from_you: 0, sections_missing: 11, items_verified: 4, items_from_you: 0 } } });
    expect(ok.success).toBe(true);
    expect(IcpAnalysis.safeParse({ confidence: { level: "MAYBE", score: 20, explanation: "x", inputs: {} } }).success).toBe(false);
  });
  it("every business info field is optional and documents are capped", () => {
    expect(BusinessInfo.parse({}).documents).toEqual([]);
    const six = Array.from({ length: 6 }, (_, i) => ({ name: `d${i}.txt`, text: "t" }));
    expect(BusinessInfo.safeParse({ documents: six }).success).toBe(false);
  });
  it("regenerating a section names real sections only", () => {
    expect(GenerateIcpInput.safeParse({ sections: ["pain_points"], base_version: 3 }).success).toBe(true);
    expect(GenerateIcpInput.safeParse({ sections: ["tam"] }).success).toBe(false);
  });
  it("a save request carries criteria and an optional profile", () => {
    expect(SaveIcpInput.safeParse({ criteria: base, profile: { pain_points: [{ text: "x", label: "FROM_YOU" }] }, base_version: 1 }).success).toBe(true);
  });
});

import { missingBeforeProgress, NICHE_FIRST, SIZE_FIRST } from "./icp";
describe("what must be filled in before offers and company search (owner requests 2026-11-30 and 2026-12-01)", () => {
  it("niche first, then the company size (both ends); ready when both are set", () => {
    expect(missingBeforeProgress({})).toBe(NICHE_FIRST);
    expect(missingBeforeProgress({ niche: "B2B software companies" })).toBe(SIZE_FIRST);
    expect(missingBeforeProgress({ niche: "B2B software companies", employee_size_mode: "role_selection" })).toBeNull();
    expect(missingBeforeProgress({ niche: "B2B software companies", employees_min: 10 })).toBe(SIZE_FIRST);
    expect(missingBeforeProgress({ niche: "B2B software companies", employees_min: 10, employees_max: 200 })).toBeNull();
  });
});
