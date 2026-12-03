import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { setupServer } from "msw/node";
import { api, setApiBaseUrl } from "./api";
import { generateIcpAndWait } from "./icp-generate";
import { badgeFor, groupByQuote, hasEarlier, icpSourceCounts, buildSectionSave, checkDocument, initialEditor, sectionItems, sectionsFor, splitLines, toBusinessInfo, EMPTY_BUSINESS_INFO } from "./icp-sections";
import { createHandlers } from "./mocks/handlers";
import { createMockDb } from "./mocks/state";

const db = createMockDb({ signedIn: true });
const server = setupServer(...createHandlers(db));
beforeAll(() => {
  setApiBaseUrl("http://localhost:3000");
  server.listen({ onUnhandledRequest: "error" });
});
afterEach(() => server.resetHandlers());
afterAll(() => server.close());
beforeEach(() => {
  db.roles = ["admin"];
  db.icpVersions = [];
});

describe("sections and badges (verified-only)", () => {
  it("shows a rich website ICP with quotes, and offering apart from customer industries", async () => {
    const { icp } = await generateIcpAndWait({ website_url: "brightpath.example" });
    expect(badgeFor(sectionItems(icp, "industries"))).toBe("VERIFIED");
    expect(sectionItems(icp, "industries").map((i) => i.text)).toEqual(["Logistics", "Retail", "Freight firms"]);
    expect(sectionItems(icp, "offering").map((i) => i.text)).not.toContain("Logistics");
    for (const s of ["industries", "countries", "offering", "pain_points"] as const) {
      for (const i of sectionItems(icp, s)) if (i.label === "VERIFIED_ON_SITE") expect(i.snippet && i.source_url).toBeTruthy();
    }
    expect(badgeFor(sectionItems(icp, "objections"))).toBe("NOT_KNOWN");
    expect(icp.analysis?.confidence.level).not.toBe("LOW");
  });

  it("hides what the website did not state: no exclusions, no roles, no empty optional sections; keeps the key sections and company size (owner request 2026-11-30)", async () => {
    const { icp } = await generateIcpAndWait({ website_url: "brightpath.example" });
    const shown = sectionsFor(icp);
    expect(shown).not.toContain("exclusions");
    expect(shown).not.toContain("decision_roles");
    for (const key of ["offering", "industries", "countries", "employees"] as const) expect(shown).toContain(key);
    // every other shown section has a value; an empty one is not shown
    for (const s of shown) if (!["offering", "industries", "countries", "employees"].includes(s)) expect(sectionItems(icp, s).length, s).toBeGreaterThan(0);
    expect(shown).not.toContain("objections"); // the rich fixture has no objections: not shown
  });

  it("a thin site is an incomplete draft with questions, and research stays on the older complete version", async () => {
    const r = await generateIcpAndWait({ website_url: "thin.example" });
    expect(r.icp.complete).toBe(false);
    const state = await api.getIcp();
    expect(state.current).toBeNull();
    expect(state.draft?.version).toBe(r.icp.version);
    const crit = state.draft?.analysis?.missing.filter((m) => m.critical).map((m) => m.section);
    expect(crit).toEqual(expect.arrayContaining(["industries", "countries"]));
    expect(state.draft?.analysis?.confidence.level).toBe("LOW");
  });

  it("answering the missing questions saves From you values and completes the draft", async () => {
    const { icp } = await generateIcpAndWait({ website_url: "thin.example" });
    const a = buildSectionSave(icp, "industries", { ...initialEditor(icp, "industries"), text: "Food manufacturing\nPackaging" });
    expect(a.ok).toBe(true);
    if (!a.ok) return;
    const v2 = await api.saveIcp(a.input);
    expect(sectionItems(v2, "industries").every((i) => i.label === "FROM_YOU" && !i.snippet)).toBe(true);
    expect(v2.complete).toBe(false);
    const b = buildSectionSave(v2, "countries", { ...initialEditor(v2, "countries"), text: "gb, ie" });
    if (!b.ok) throw new Error(b.error);
    const v3 = await api.saveIcp(b.input);
    expect(v3.criteria.countries).toEqual(["GB", "IE"]);
    expect(v3.complete).toBe(true);
    expect((await api.getIcp()).current?.version).toBe(v3.version);
  });

  it("editing one item keeps the other quotes and marks the edited item From you", async () => {
    const { icp } = await generateIcpAndWait({});
    const r = buildSectionSave(icp, "offering", { ...initialEditor(icp, "offering"), text: "Website design and build\nBrand strategy" });
    if (!r.ok) throw new Error(r.error);
    const saved = await api.saveIcp(r.input);
    const items = sectionItems(saved, "offering");
    expect(items[0]).toMatchObject({ label: "VERIFIED_ON_SITE" });
    expect(items[1]).toMatchObject({ text: "Brand strategy", label: "FROM_YOU" });
    expect(items[1]?.snippet).toBeUndefined();
    expect(sectionItems(saved, "industries").every((i) => i.label === "VERIFIED_ON_SITE")).toBe(true);
    expect(saved.analysis?.qualification.some((q) => q.kind === "must_have")).toBe(true);
  });

  it("regenerating one section keeps the other sections, including From you edits", async () => {
    const first = await generateIcpAndWait({});
    const edit = buildSectionSave(first.icp, "pain_points", { ...initialEditor(first.icp, "pain_points"), text: "Slow quotes" });
    if (!edit.ok) throw new Error(edit.error);
    const v2 = await api.saveIcp(edit.input);
    const r = await generateIcpAndWait({ sections: ["offering"], base_version: v2.version });
    expect(r.icp.version).toBe(v2.version + 1);
    expect(sectionItems(r.icp, "pain_points")).toEqual(sectionItems(v2, "pain_points"));
    expect((await api.getIcp()).versions).toHaveLength(3);
  });

  it("business information becomes From you items; nothing is required", async () => {
    const r = await generateIcpAndWait({ business_info: { offering: "Bookkeeping for tradespeople", best_customers: "Plumbers\nElectricians", customer_problems: "Late invoices", documents: [] } });
    expect(sectionItems(r.icp, "offering").some((i) => i.text === "Bookkeeping for tradespeople" && i.label === "FROM_YOU")).toBe(true);
    expect(sectionItems(r.icp, "industries").some((i) => i.text === "Plumbers" && i.label === "FROM_YOU")).toBe(true);
    expect(toBusinessInfo(EMPTY_BUSINESS_INFO)).toBeUndefined();
  });

  it("a consumer business has no company roles section, but still has the size (it is required before offers)", async () => {
    const { icp } = await generateIcpAndWait({ website_url: "b2c.example" });
    expect(sectionsFor(icp)).toContain("employees");
    expect(sectionsFor(icp)).not.toContain("decision_roles");
  });

  it("the old POST body still works", async () => {
    const v = await api.saveIcp({ industries: ["Logistics"], countries: ["GB"], signals: [], exclusions: [], freshness_months: 12 });
    expect(v.version).toBe(1);
  });
});

describe("summary counts and shared quotes (pages polish 2026-12-03)", () => {
  it("counts every shown item by where it came from, and empty shown sections as not known", async () => {
    const { icp } = await generateIcpAndWait({ website_url: "brightpath.example" });
    const c = icpSourceCounts(icp);
    const shown = sectionsFor(icp);
    const items = shown.flatMap((s) => sectionItems(icp, s));
    expect(c.verified + c.fromYou + c.earlier).toBe(items.length);
    expect(c.verified).toBe(items.filter((i) => i.label === "VERIFIED_ON_SITE").length);
    expect(c.notKnown).toBe(shown.filter((s) => sectionItems(icp, s).length === 0).length);
  });

  it("shows a quote once for the values that share it, keeps order, and never groups values without a quote", () => {
    const q = { snippet: "We work in India, UAE and Malaysia.", source_url: "https://x.example/about" };
    const groups = groupByQuote([
      { text: "India", label: "VERIFIED_ON_SITE", ...q },
      { text: "50 to 100", label: "FROM_YOU" },
      { text: "UAE", label: "VERIFIED_ON_SITE", ...q },
      { text: "Other", label: "FROM_YOU" },
    ]);
    expect(groups.map((g) => g.items.map((i) => i.text))).toEqual([["India", "UAE"], ["50 to 100"], ["Other"]]);
    expect(groups[0].snippet).toBe(q.snippet);
  });
});

describe("editing rules and files", () => {
  it("rejects a bad country code and half a size range", async () => {
    const { icp } = await generateIcpAndWait({});
    expect(buildSectionSave(icp, "countries", { ...initialEditor(icp, "countries"), text: "GB, United Kingdom" }).ok).toBe(false);
    expect(buildSectionSave(icp, "employees", { ...initialEditor(icp, "employees"), min: "10", max: "" }).ok).toBe(false);
    expect(buildSectionSave(icp, "employees", { ...initialEditor(icp, "employees"), min: "10", max: "5" }).ok).toBe(false);
    expect(buildSectionSave(icp, "employees", { ...initialEditor(icp, "employees"), min: "", max: "" })).toEqual({ ok: false, error: "Choose both the minimum and the maximum." });
  });

  it("splits lines, drops bullets and duplicates", () => {
    expect(splitLines("- a\n* A\n\n• b")).toEqual(["a", "b"]);
  });

  it("accepts .txt, .md and .pdf files, up to 5 of 2 MB; text files up to 20,000 characters", () => {
    expect(checkDocument("notes.md", "hello", []).ok).toBe(true);
    expect(checkDocument("deck.pdf", "hello", []).ok).toBe(true);
    expect(checkDocument("deck.docx", "hello", []).ok).toBe(false);
    expect(checkDocument("big.pdf", "hello", [], { bytes: 3 * 1024 * 1024 }).ok).toBe(false);
    const long = checkDocument("long.pdf", "x".repeat(30000), [], { pagesCut: true });
    expect(long.ok && long.doc.text.length).toBe(20000);
    expect(long.ok && long.notice).toMatch(/first 20,000 characters.*first pages/);
    expect(checkDocument("big.txt", "x".repeat(20001), []).ok).toBe(false);
    expect(checkDocument("empty.txt", "  ", []).ok).toBe(false);
    expect(checkDocument("a.txt", "x", [{ name: "a.txt" }]).ok).toBe(false);
    const five = Array.from({ length: 5 }, (_, i) => ({ name: `f${i}.txt` }));
    expect(checkDocument("six.txt", "x", five).ok).toBe(false);
  });
});

describe("values saved by an earlier method as AI guesses (M4c audit D2)", () => {
  it("are shown as 'earlier version', never as From you, and are not counted as the user's", () => {
    const v = {
      id: "i1",
      version: 1,
      criteria: { industries: ["Logistics", "Retail"], countries: ["GB"], signals: [], exclusions: [], freshness_months: 12 },
      source: "website" as const,
      evidence: [
        { field: "industries" as const, basis: "stated" as const, value: "Logistics", snippet: "We serve logistics.", source_url: "https://x.example/" },
        { field: "industries" as const, basis: "inferred" as const, value: "Retail", note: "AI guess" },
      ],
      created_by: null,
      created_at: "2026-11-26T10:00:00.000Z",
    };
    const items = sectionItems(v, "industries");
    expect(items.map((i) => i.label)).toEqual(["VERIFIED_ON_SITE", "EARLIER_VERSION"]);
    expect(hasEarlier(items)).toBe(true);
    expect(badgeFor(items)).toBe("VERIFIED"); // the earlier value does not make it 'From you'
    expect(badgeFor(items.filter((i) => i.label === "EARLIER_VERSION"))).toBe("EARLIER");
    expect(sectionItems(v, "countries").map((i) => i.label)).toEqual(["FROM_YOU"]); // no evidence at all: the user's own
  });
});
