/** CR-012 AI box: the fact sheet rules (decision 8, AC69). Pure: no store, no AI. */
import { describe, expect, it } from "vitest";
import { CompanyStatus, FACT_IDS, FactSheet, INSIGHT_FACTS_CITED_MAX, type Candidate, type CompanyStatus as Status } from "@/lib/contracts";
import { analyze, bodyOf } from "./icp-analysis";
import type { IcpRow } from "./icp";
import { buildFactSheet, FACT_DEFINITIONS, icpFacts, resolveNumbersUsed, shortlistFacts, type FactInputs } from "./insights-facts";

const AS_OF = "2026-12-08T10:00:00.000Z";
const zeroStatuses = (): Record<Status, number> => Object.fromEntries(CompanyStatus.options.map((s) => [s, 0])) as Record<Status, number>;
const inputs = (over: Partial<FactInputs> = {}): FactInputs => ({
  companiesByStatus: zeroStatuses(),
  companiesAdded7d: 0,
  companiesAdded30d: 0,
  researchRunning: 0,
  researchFinished30d: 0,
  researchFailed30d: 0,
  researchRetryable: 0,
  researchUsedThisMonth: 0,
  researchLimitPerMonth: 500,
  holdsOpen: 0,
  importsCompleted30d: 0,
  icpComplete: false,
  icpConfidence: null,
  offersSelected: 0,
  searchesUsed24h: 0,
  searchesLimit24h: 25,
  shortlistSizeLatest: null,
  shortlistWaiting: false,
  ...over,
});
const value = (sheet: FactSheet, id: string) => sheet.facts.find((f) => f.id === id)?.value;

describe("buildFactSheet", () => {
  it("holds every fact once, in the contract's order, with the labels, units and links written by code", () => {
    const sheet = buildFactSheet(inputs(), AS_OF);
    expect(FactSheet.safeParse(sheet).success).toBe(true);
    expect(sheet.as_of).toBe(AS_OF);
    expect(sheet.facts.map((f) => f.id)).toEqual([...FACT_IDS]);
    for (const f of sheet.facts) {
      expect(f.label).toBe(FACT_DEFINITIONS[f.id].label);
      expect(f.unit).toBe(FACT_DEFINITIONS[f.id].unit);
      expect(f.href).toBe(FACT_DEFINITIONS[f.id].href);
    }
  });

  it("uses the product's names: Needs resolution, Not researched yet, On hold, Research failed", () => {
    expect(FACT_DEFINITIONS.companies_needs_resolution.label).toBe("Needs resolution");
    expect(FACT_DEFINITIONS.companies_imported.label).toBe("Not researched yet");
    expect(FACT_DEFINITIONS.companies_on_hold).toEqual({ label: "On hold", unit: "companies", href: "/holds" });
    expect(FACT_DEFINITIONS.companies_failed).toEqual({ label: "Research failed", unit: "companies", href: "/companies?status=FAILED" });
  });

  it("every link stays inside the app", () => {
    for (const d of Object.values(FACT_DEFINITIONS)) if (d.href) expect(d.href).toMatch(/^\/(?![/\\])[^\s\\]*$/);
  });

  it("counts companies by status and adds them up for the total", () => {
    const byStatus = { ...zeroStatuses(), IMPORTED: 4, FAILED: 2, NEEDS_RESOLUTION: 1, BLOCKED_EXISTING_CLIENT: 3 };
    const sheet = buildFactSheet(inputs({ companiesByStatus: byStatus }), AS_OF);
    expect(value(sheet, "companies_imported")).toBe(4);
    expect(value(sheet, "companies_failed")).toBe(2);
    expect(value(sheet, "companies_needs_resolution")).toBe(1);
    expect(value(sheet, "companies_blocked_existing_client")).toBe(3);
    expect(value(sheet, "companies_total")).toBe(10);
  });

  it("keeps every number a whole number of at least 0, searches within their limit and confidence within 100", () => {
    const sheet = buildFactSheet(inputs({ holdsOpen: -3, researchRunning: 2.7, companiesAdded7d: Number.NaN, searchesUsed24h: 31, searchesLimit24h: 25, icpConfidence: 140 }), AS_OF);
    expect(value(sheet, "holds_open")).toBe(0);
    expect(value(sheet, "research_running")).toBe(2);
    expect(value(sheet, "companies_added_7d")).toBe(0);
    expect(value(sheet, "searches_used_24h")).toBe(25);
    expect(value(sheet, "icp_confidence")).toBe(100);
  });

  it("yes/no facts hold true or false; unknown values stay null (no ICP review, no search yet)", () => {
    const none = buildFactSheet(inputs(), AS_OF);
    expect(value(none, "icp_complete")).toBe(false);
    expect(value(none, "shortlist_waiting")).toBe(false);
    expect(value(none, "icp_confidence")).toBeNull();
    expect(value(none, "shortlist_size_latest")).toBeNull();
    const some = buildFactSheet(inputs({ icpComplete: true, icpConfidence: 72, shortlistSizeLatest: 0, shortlistWaiting: true }), AS_OF);
    expect(value(some, "icp_complete")).toBe(true);
    expect(value(some, "icp_confidence")).toBe(72);
    expect(value(some, "shortlist_size_latest")).toBe(0);
    expect(value(some, "shortlist_waiting")).toBe(true);
  });
});

describe("resolveNumbersUsed: the server, not the model, fills in the numbers", () => {
  const sheet = buildFactSheet(inputs({ holdsOpen: 3, companiesByStatus: { ...zeroStatuses(), FAILED: 2 } }), AS_OF);

  it("copies the cited facts from the sheet, in the order cited, each once", () => {
    const used = resolveNumbersUsed(sheet, ["holds_open", "companies_failed", "holds_open"]);
    expect(used.map((f) => [f.id, f.value, f.label])).toEqual([
      ["holds_open", 3, "Open holds"],
      ["companies_failed", 2, "Research failed"],
    ]);
  });

  it("refuses an id that is not on the sheet, and more than the allowed number of facts", () => {
    expect(() => resolveNumbersUsed(sheet, ["company_names"])).toThrow();
    expect(() => resolveNumbersUsed(sheet, FACT_IDS.slice(0, INSIGHT_FACTS_CITED_MAX + 1))).toThrow();
    expect(resolveNumbersUsed(sheet, FACT_IDS.slice(0, INSIGHT_FACTS_CITED_MAX))).toHaveLength(INSIGHT_FACTS_CITED_MAX);
    expect(resolveNumbersUsed(sheet, [])).toEqual([]);
  });
});

describe("icpFacts", () => {
  const criteria = { industries: ["Dental clinics"], countries: ["GB"], signals: [], exclusions: [], freshness_months: 12 };
  const row = (version: number, over: Partial<IcpRow> = {}): IcpRow => ({ id: `icp-${version}`, version, criteria, source: "manual", evidence: [], created_by: null, created_at: AS_OF, ...over });

  it("no ICP, or only a draft: not complete, no confidence", () => {
    expect(icpFacts([])).toEqual({ version: null, complete: false, confidence: null });
    expect(icpFacts([row(1, { complete: false })])).toEqual({ version: null, complete: false, confidence: null });
  });

  it("the latest complete version counts, even when a newer draft exists; confidence as the ICP page recomputes it", () => {
    const analysis = analyze(bodyOf({ criteria, evidence: [] }));
    const stale = (analysis.confidence.score + 1) % 101; // a score saved under an earlier rule
    const facts = icpFacts([row(1, { analysis: { ...analysis, confidence: { ...analysis.confidence, score: stale } } }), row(2, { complete: false })]);
    expect(facts.version).toBe(1);
    expect(facts.complete).toBe(true);
    expect(facts.confidence).toBe(analysis.confidence.score);
  });

  it("a complete version without a review has no confidence", () => {
    expect(icpFacts([row(1)])).toEqual({ version: 1, complete: true, confidence: null });
  });
});

describe("shortlistFacts", () => {
  const current = { icp_version: 2, offer_id: "offer-1" };
  const cand = (id: string, over: Partial<Candidate> = {}): Candidate =>
    ({ id, run_id: "run-1", rank: 1, name: "n", domain: `${id}.example`, country: "GB", source_url: `https://${id}.example/`, quote: "q", fit: [], fit_score: 1, matched_count: 1, checked_count: 1, removed: false, gate_result: null, company_id: null, research_started: false, ...over }) as Candidate;
  const run = (status: "SEARCHING" | "SHORTLISTED" | "CONFIRMED" | "FAILED", icp_version = 2, offer_id = "offer-1") => ({ status, icp_version, offer_id });

  it("no search yet: size unknown, nothing waiting", () => {
    expect(shortlistFacts(null, [], current)).toEqual({ size: null, waiting: false });
  });

  it("a shortlist of the current ICP and offer with kept companies is waiting; removed companies are not counted", () => {
    expect(shortlistFacts(run("SHORTLISTED"), [cand("a"), cand("b"), cand("c", { removed: true })], current)).toEqual({ size: 2, waiting: true });
  });

  it("not waiting when out of date, already confirmed, failed, or every company was removed", () => {
    expect(shortlistFacts(run("SHORTLISTED", 1), [cand("a")], current).waiting).toBe(false);
    expect(shortlistFacts(run("SHORTLISTED", 2, "offer-2"), [cand("a")], current).waiting).toBe(false);
    expect(shortlistFacts(run("SHORTLISTED"), [cand("a")], null).waiting).toBe(false);
    expect(shortlistFacts(run("CONFIRMED"), [cand("a", { gate_result: "ACCEPTED" })], current)).toEqual({ size: 1, waiting: false });
    expect(shortlistFacts(run("FAILED"), [], current)).toEqual({ size: 0, waiting: false });
    expect(shortlistFacts(run("SHORTLISTED"), [cand("a", { removed: true })], current)).toEqual({ size: 0, waiting: false });
  });
});
