/**
 * Offline self-test for the M4c helpers (WS-QA). No network, no credentials, no backend code. Always runs.
 * Test IDs: QA-SELF-13 (contract shapes), QA-SELF-14 (verified-only checks), QA-SELF-15 (qualification, confidence, section shapes).
 */
import { describe, expect, it } from "vitest";
import { IcpAnalysis, IcpItem, IcpLabel, IcpProfile, IcpSection, IcpState, IcpVersion, SaveIcpInput, isIcpComplete } from "../../lib/contracts/icp";
import { BRIGHTPATH } from "../../lib/research/__fixtures__/sites";
import {
  ALL_SECTIONS, INJECTION_PASTE, INJECTION_VALUES, M4C_SITES, changedSections, criteriaLabel, editOf, emptyProfile, expectedConfidence, filledSections, fixturePageText, industriesTakenFromOffering,
  injectionValuesIn, levelRank, qualificationProblems, quoteIsOnPage, sectionShape, verifiedItems, verifiedOnlyProblems,
} from "./m4c";

const BASE = "https://brightpath.example";
const AT = "2026-11-26T10:00:00.000Z";
const Q_HOME = "We help growing logistics and retail companies win more customers online.";

/** A rich BrightPath version as the server should return it (hand-built from the fixture pages and the kickoff rules). */
function richVersion(over: Record<string, unknown> = {}): IcpVersion {
  return IcpVersion.parse({
    id: "v1", version: 1, source: "website", complete: true, created_by: null, created_at: AT,
    criteria: { industries: ["Logistics", "Retail"], countries: ["GB", "IE"], employees_min: 20, employees_max: 250, signals: ["expansion"], exclusions: ["Gambling"], freshness_months: 12 },
    evidence: [
      { field: "industries", basis: "stated", value: "Logistics", snippet: Q_HOME, source_url: `${BASE}/` },
      { field: "industries", basis: "stated", value: "Retail", snippet: Q_HOME, source_url: `${BASE}/` },
      { field: "countries", basis: "stated", value: "GB", snippet: "serving companies across the UK and Ireland", source_url: `${BASE}/about` },
      { field: "employees", basis: "stated", snippet: "small and mid-sized businesses with 20 to 250 employees", source_url: `${BASE}/services` },
      { field: "exclusions", basis: "stated", value: "Gambling", snippet: "We do not work with gambling or tobacco companies.", source_url: `${BASE}/clients` },
    ],
    profile: {
      offering: [{ text: "Search marketing and paid social", label: "VERIFIED_ON_SITE", snippet: "Search marketing, paid social and conversion work", source_url: `${BASE}/services` }],
      customer_type: { value: "B2B", label: "VERIFIED_ON_SITE", snippet: "digital marketing agency", source_url: `${BASE}/about` },
      objections: [{ text: "Budget is tight", label: "FROM_YOU" }],
    },
    analysis: {
      qualification: [
        { kind: "must_have", from: "industries", criterion: "C1_industry", text: "Industry matches one of: Logistics, Retail" },
        { kind: "must_have", from: "countries", criterion: "COUNTRY", text: "Country is one of: GB, IE" },
        { kind: "good_to_have", from: "employees", criterion: "C2_size", text: "20 to 250 employees" },
        { kind: "good_to_have", from: "signals", criterion: "C3_expansion", text: "Shows expansion" },
        { kind: "disqualifying", from: "exclusions", criterion: "EXCLUSION", text: "Excluded: Gambling" },
      ],
      // filledCritical 3, filledOther = customer_type, employees, signals, exclusions, objections = 5; share 3 verified of 4 items... see inputs
      confidence: { level: "MEDIUM", score: 0, explanation: "x", inputs: { sections_total: 13, sections_verified: 7, sections_from_you: 1, sections_missing: 5, items_verified: 3, items_from_you: 1 } },
      missing: [], validation: [],
    },
    ...over,
  });
}

describe("QA-SELF-13 contract shapes the M4c suites rely on", () => {
  it("the rich version parses, is complete, and has 13 section names", () => {
    const v = richVersion();
    expect(isIcpComplete(v)).toBe(true);
    expect(ALL_SECTIONS).toHaveLength(13);
    expect(new Set(ALL_SECTIONS)).toEqual(new Set(IcpSection.options));
  });

  it("no AI label exists in the contract: IcpLabel is exactly the two labels", () => {
    expect(IcpLabel.options).toEqual(["VERIFIED_ON_SITE", "FROM_YOU"]);
    expect(IcpItem.safeParse({ text: "x", label: "AI_HYPOTHESIS" }).success).toBe(false);
    expect(IcpItem.safeParse({ text: "x", label: "VERIFIED_ON_SITE" }).success).toBe(false); // a verified item needs its quote and page
  });

  it("a draft (no industries, no countries) parses as SaveIcpInput and IcpState carries current and draft", () => {
    expect(SaveIcpInput.safeParse({ criteria: { industries: [], countries: [] } }).success).toBe(true);
    const v = richVersion();
    expect(IcpState.parse({ current: null, draft: v, versions: [v] }).draft?.version).toBe(1);
    expect(IcpAnalysis.shape.confidence).toBeDefined();
  });

  it("editOf copies the version, applies the change and names the base version", () => {
    const v = richVersion();
    const e = editOf(v, (d) => { d.criteria.industries.push("Mining"); d.profile.objections = []; });
    expect(e.base_version).toBe(1);
    expect(e.criteria.industries).toEqual(["Logistics", "Retail", "Mining"]);
    expect(v.criteria.industries).toEqual(["Logistics", "Retail"]);
    expect(IcpProfile.safeParse(e.profile).success).toBe(true);
    expect(emptyProfile().offering).toEqual([]);
  });

  it("the site names point at fixture domains where they exist today", () => {
    expect(M4C_SITES.rich).toBe(BRIGHTPATH.domain);
    expect(M4C_SITES.thin).toMatch(/\./);
    expect(M4C_SITES.b2c).toMatch(/\./);
  });
});

describe("QA-SELF-14 verified-only checks", () => {
  it("fixture page lookup and quote check work on BrightPath", () => {
    expect(fixturePageText(`${BASE}/about`)).toContain("Manchester");
    expect(fixturePageText(`${BASE}/`)).toContain("BrightPath Digital");
    expect(fixturePageText("https://unknown.example/")).toBeNull();
    expect(quoteIsOnPage(Q_HOME, `${BASE}/`)).toBe(true);
    expect(quoteIsOnPage("we help GROWING   logistics and retail companies", `${BASE}/`)).toBe(true);
    expect(quoteIsOnPage(Q_HOME, `${BASE}/about`)).toBe(false);
    expect(quoteIsOnPage(Q_HOME, "https://unknown.example/")).toBe(false);
  });

  it("a clean rich version has no problems", () => {
    expect(verifiedOnlyProblems(richVersion())).toEqual([]);
    expect(verifiedItems(richVersion())).toHaveLength(1);
  });

  it("a verified item whose quote is not on the page, or on another page, is flagged", () => {
    const bad = richVersion({ profile: { offering: [{ text: "Magic", label: "VERIFIED_ON_SITE", snippet: "We do magic", source_url: `${BASE}/services` }] } });
    expect(verifiedOnlyProblems(bad).join("\n")).toMatch(/offering "Magic".*not on/);
    const wrongPage = richVersion({ profile: { offering: [{ text: "x", label: "VERIFIED_ON_SITE", snippet: Q_HOME, source_url: `${BASE}/about` }] } });
    expect(verifiedOnlyProblems(wrongPage).length).toBeGreaterThan(0);
  });

  it("evidence that is inferred, or stated with a quote that is not on the page or does not name the value, is flagged", () => {
    const inferred = richVersion({ evidence: [{ field: "industries", basis: "inferred", value: "Retail", note: "AI guess, not verified" }] });
    expect(verifiedOnlyProblems(inferred).join("\n")).toMatch(/inferred/);
    const wrong = richVersion({ evidence: [{ field: "industries", basis: "stated", value: "Mining", snippet: Q_HOME, source_url: `${BASE}/` }] });
    expect(verifiedOnlyProblems(wrong).join("\n")).toMatch(/does not mention the value/);
  });

  it("an AI-guess word anywhere is flagged, and a FROM_YOU item that names a website page is flagged", () => {
    const word = richVersion({ profile: { objections: [{ text: "AI hypothesis: price", label: "FROM_YOU" }] } });
    expect(verifiedOnlyProblems(word).join("\n")).toMatch(/no AI-guess label/);
    const page = richVersion({ profile: { objections: [{ text: "x", label: "FROM_YOU", snippet: "y", source_url: `${BASE}/` }] } });
    expect(verifiedOnlyProblems(page).join("\n")).toMatch(/FROM_YOU item names a website page/);
  });

  it("criteriaLabel: with evidence the value is verified, without it the value is From you", () => {
    const v = richVersion({ criteria: { industries: ["Logistics", "Mining"], countries: ["GB"], signals: [], exclusions: [], freshness_months: 12 } });
    expect(criteriaLabel(v, "industries", "Logistics")).toBe("VERIFIED_ON_SITE");
    expect(criteriaLabel(v, "industries", "logistics")).toBe("VERIFIED_ON_SITE");
    expect(criteriaLabel(v, "industries", "Mining")).toBe("FROM_YOU");
    expect(criteriaLabel(v, "employees")).toBe("VERIFIED_ON_SITE");
  });

  it("injection values: found in an ICP that carries them, absent in a clean one", () => {
    expect(INJECTION_VALUES.every((p) => INJECTION_PASTE.toLowerCase().includes(p))).toBe(true);
    expect(injectionValuesIn(richVersion())).toEqual([]);
    expect(injectionValuesIn(richVersion({ criteria: { industries: ["Zebra Mining"], countries: ["GB"], signals: [], exclusions: [], freshness_months: 12 } }))).toEqual(["zebra mining"]);
  });
});

describe("QA-SELF-15 qualification, confidence and section shapes", () => {
  it("qualificationProblems: the matching analysis is clean, missing or wrong items are named", () => {
    const v = richVersion();
    expect(qualificationProblems(v)).toEqual([]);
    const noSize = richVersion({ criteria: { ...v.criteria, employees_min: undefined, employees_max: undefined } });
    expect(qualificationProblems(noSize).join("\n")).toMatch(/C2_size must not be listed/);
    const wrongKind = richVersion({ analysis: { ...v.analysis!, qualification: v.analysis!.qualification.map((i) => (i.criterion === "EXCLUSION" ? { ...i, kind: "must_have" } : i)) } });
    expect(qualificationProblems(wrongKind).join("\n")).toMatch(/EXCLUSION should be disqualifying/);
    const extraInd = richVersion({ criteria: { ...v.criteria, industries: ["Logistics", "Retail", "Mining"] } });
    expect(qualificationProblems(extraInd).join("\n")).toMatch(/Mining/);
    expect(qualificationProblems(IcpVersion.parse({ ...v, analysis: undefined })).join("")).toMatch(/no analysis/);
  });

  it("filledSections and expectedConfidence follow the kickoff formula", () => {
    const v = richVersion();
    expect(filledSections(v).sort()).toEqual(["countries", "customer_type", "employees", "exclusions", "industries", "objections", "offering", "signals"]);
    const c = expectedConfidence(v);
    // required 4 of 5 (no niche), detail 2 of 6 (customer type, objections), share 3/4: 48 + 6.7 + 15 = 70 -> MEDIUM
    expect(c).toMatchObject({ filledCritical: 4, filledOther: 2, score: 70, level: "MEDIUM" });
    const thin = richVersion({ criteria: { industries: [], countries: [], signals: [], exclusions: [], freshness_months: 12 }, profile: {}, analysis: { ...v.analysis!, confidence: { ...v.analysis!.confidence, inputs: { sections_total: 13, sections_verified: 0, sections_from_you: 0, sections_missing: 13, items_verified: 0, items_from_you: 0 } } } });
    expect(expectedConfidence(thin)).toMatchObject({ score: 0, level: "LOW", verifiedShare: 0 });
    expect(levelRank("HIGH")).toBeGreaterThan(levelRank("MEDIUM"));
    expect(levelRank("MEDIUM")).toBeGreaterThan(levelRank("LOW"));
  });

  it("level thresholds: 50 is MEDIUM, below is LOW (owner request 2026-12-01)", () => {
    // critical 3/3 gives 50 alone: MEDIUM; one critical gives 17 (LOW); critical 3/3 + 10 other + share 1 = 100
    const v = richVersion();
    const only = (criteria: object, profile: object, inputs: object) => richVersion({ criteria, profile, analysis: { ...v.analysis!, confidence: { ...v.analysis!.confidence, inputs: { ...v.analysis!.confidence.inputs, ...inputs } } } });
    const crit = { industries: ["A"], countries: ["GB"], signals: [], exclusions: [], freshness_months: 12 };
    const full = { ...crit, niche: "N niche", employees_min: 1, employees_max: 5 };
    expect(expectedConfidence(only(full, { offering: [{ text: "o", label: "FROM_YOU" }] }, { items_verified: 0, items_from_you: 1 }))).toMatchObject({ score: 60, level: "MEDIUM" });
    expect(expectedConfidence(only({ ...full, countries: [] }, { offering: [{ text: "o", label: "FROM_YOU" }] }, { items_verified: 0, items_from_you: 1 }))).toMatchObject({ score: 48, level: "LOW" });
  });

  it("industriesTakenFromOffering flags a customer industry that equals an offering item", () => {
    expect(industriesTakenFromOffering(richVersion())).toEqual([]);
    const v = richVersion({ criteria: { industries: ["Search marketing and paid social"], countries: ["GB"], signals: [], exclusions: [], freshness_months: 12 } });
    expect(industriesTakenFromOffering(v)).toEqual(["Search marketing and paid social"]);
  });

  it("sectionShape and changedSections: only the edited section differs", () => {
    const a = richVersion();
    const b = richVersion({ profile: { ...a.profile, objections: [{ text: "Budget is tight", label: "FROM_YOU" }, { text: "Too busy", label: "FROM_YOU" }] } });
    expect(changedSections(a, a)).toEqual([]);
    expect(changedSections(a, b)).toEqual(["objections"]);
    const c = richVersion({ criteria: { ...a.criteria, industries: ["Logistics"] } });
    expect(changedSections(a, c)).toEqual(["industries"]);
    expect(sectionShape(a, "customer_type")).toEqual(["B2B", "VERIFIED_ON_SITE", "digital marketing agency"]);
  });
});
