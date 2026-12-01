import { describe, expect, it } from "vitest";
import { IcpDraftInput, IcpItem, IcpProfile, type IcpEvidence } from "@/lib/contracts";
import {
  addUserItems,
  analyze,
  buildQualification,
  businessInfoItems,
  computeConfidence,
  emptyCriteria,
  emptyProfile,
  isComplete,
  mergeSections,
  missingFor,
  relabelOnSave,
  sectionCount,
  unverifiedEarlier,
  splitLines,
  validationFor,
  type IcpBody,
} from "./icp-analysis";
import { toIcpState, type IcpRow } from "./icp";

const ev = (field: IcpEvidence["field"], value: string): IcpEvidence => ({ field, basis: "stated", value, snippet: `quote for ${value} on the page`, source_url: "https://x.example/about" });
const vItem = (text: string) => ({ text, label: "VERIFIED_ON_SITE" as const, snippet: `quote for ${text}`, source_url: "https://x.example/about" });
const you = (text: string) => ({ text, label: "FROM_YOU" as const });

const rich = (): IcpBody => ({
  criteria: { industries: ["Logistics", "Retail"], countries: ["GB", "IE"], employees_min: 20, employees_max: 250, signals: ["expansion"], exclusions: ["Gambling"], freshness_months: 12, niche: "Logistics firms" },
  profile: {
    offering: [vItem("Digital marketing")],
    customer_type: { value: "B2B", label: "VERIFIED_ON_SITE", snippet: "We sell to businesses", source_url: "https://x.example/" },
    pain_points: [vItem("Few online leads"), you("Slow site")],
    desired_outcomes: [vItem("More customers")],
    buying_triggers: [],
    decision_roles: [vItem("Marketing manager")],
    objections: [],
    purchasing: [],
  },
  evidence: [ev("industries", "Logistics"), ev("industries", "Retail"), ev("countries", "GB"), ev("countries", "IE"), ev("employees", "20 to 250"), ev("signals", "expansion"), ev("exclusions", "Gambling")],
});

describe("buildQualification (decision 6)", () => {
  it("builds must-have, good-to-have and disqualifying items, one per field", () => {
    const q = buildQualification(rich().criteria);
    expect(q.filter((x) => x.kind === "must_have").map((x) => x.criterion)).toEqual(["C1_industry", "COUNTRY"]);
    expect(q.filter((x) => x.kind === "good_to_have").map((x) => x.criterion)).toEqual(["C2_size", "C3_expansion"]);
    expect(q.filter((x) => x.kind === "disqualifying").map((x) => x.criterion)).toEqual(["EXCLUSION"]);
    expect(q[0]?.text).toContain("Logistics, Retail");
  });
  it("leaves out what is not present and changes when a section is edited (AC50)", () => {
    const c = { ...emptyCriteria(), industries: ["Retail"] };
    expect(buildQualification(c).map((x) => x.criterion)).toEqual(["C1_industry"]);
    const edited = buildQualification({ ...c, countries: ["DE"], signals: ["hiring"], exclusions: ["A", "B"] });
    expect(edited.map((x) => x.criterion)).toEqual(["C1_industry", "COUNTRY", "C4_hiring", "EXCLUSION", "EXCLUSION"]);
  });
});

describe("computeConfidence (decision 7, exact formula)", () => {
  it("an empty ICP is LOW with score 0", () => {
    const c = computeConfidence({ criteria: emptyCriteria(), profile: emptyProfile(), evidence: [] });
    expect(c.score).toBe(0);
    expect(c.level).toBe("LOW");
    expect(c.inputs).toEqual({ sections_total: 13, sections_verified: 0, sections_from_you: 0, sections_missing: 13, items_verified: 0, items_from_you: 0 });
  });
  it("matches the formula for a rich ICP, with its inputs and its breakdown (owner request 2026-12-01)", () => {
    const c = computeConfidence(rich());
    // required 5 of 5 (offering, industries, countries, niche, size); detail 3 of 6 (customer type, problems, results wanted)
    // items: 12 verified, 2 from you (one problem, the niche) = 14
    expect(c.inputs.items_verified).toBe(12);
    expect(c.inputs.items_from_you).toBe(2);
    expect(c.score).toBe(Math.round(60 + 20 * (3 / 6) + 20 * (12 / 14)));
    expect(c.level).toBe("HIGH");
    expect(c.breakdown?.missing_required).toEqual([]);
    expect(c.breakdown?.parts.map((p) => [p.key, p.filled, p.of, p.max])).toEqual([["required", 5, 5, 60], ["details", 3, 6, 20], ["backing", 12, 14, 20]]);
    expect(c.breakdown?.parts.reduce((n, p) => n + p.points, 0)).toBeCloseTo(c.score, 0);
    expect(c.inputs.sections_verified + c.inputs.sections_from_you + c.inputs.sections_missing).toBe(13);
    expect(c.explanation).toContain(String(c.score));
  });
  it("levels: HIGH needs 80 with everything required filled, MEDIUM from 50, otherwise LOW", () => {
    const only = (criteria: Partial<IcpBody["criteria"]>, evidence: IcpEvidence[] = []): IcpBody => ({ criteria: { ...emptyCriteria(), ...criteria }, profile: emptyProfile(), evidence });
    // two required fields filled, all From you: 60 x 2/5 = 24 -> LOW; verified, 24 + 20 = 44 -> still LOW
    expect(computeConfidence(only({ industries: ["A"], countries: ["GB"] })).level).toBe("LOW");
    expect(computeConfidence(only({ industries: ["A"], countries: ["GB"] }, [ev("industries", "A"), ev("countries", "GB")])).score).toBe(44);
    // industries, countries, niche, size = 4 of 5 required (48), items 2 verified of 4 (10) -> 58 -> MEDIUM
    const med = computeConfidence(only({ industries: ["A"], countries: ["GB"], niche: "Niche A", employees_min: 10, employees_max: 100 }, [ev("industries", "A"), ev("countries", "GB")]));
    expect(med.score).toBe(58);
    expect(med.level).toBe("MEDIUM");
    expect(med.breakdown?.missing_required).toEqual(["What you sell"]);
    expect(med.explanation).toContain("Still to fill in: What you sell");
  });
  it("a thin site is LOW and a rich one is higher (AC51)", () => {
    expect(computeConfidence({ criteria: emptyCriteria(), profile: emptyProfile(), evidence: [] }).level).toBe("LOW");
    expect(computeConfidence(rich()).score).toBeGreaterThan(computeConfidence({ criteria: { ...emptyCriteria(), industries: ["A"] }, profile: emptyProfile(), evidence: [] }).score);
  });
  it("a criteria value without a quote counts as From you, never as verified", () => {
    const b = rich();
    b.evidence = b.evidence.filter((e) => e.value !== "Retail");
    expect(computeConfidence(b).inputs.items_verified).toBe(11);
    const noQuote = rich();
    noQuote.evidence = noQuote.evidence.map((e) => ({ ...e, snippet: undefined }));
    expect(computeConfidence(noQuote).inputs.items_verified).toBe(5); // only profile items with quotes remain: offering, customer_type, pain 1, outcomes, roles
  });
});

describe("missingFor and validationFor (decision 5, 8)", () => {
  it("asks a question for each absent section; critical for industries, countries, offering", () => {
    const m = missingFor({ criteria: emptyCriteria(), profile: emptyProfile(), evidence: [] });
    expect(m.filter((x) => x.critical).map((x) => x.section).sort()).toEqual(["countries", "industries", "offering"]);
    expect(m.every((x) => x.question.length > 10)).toBe(true);
    expect(m.find((x) => x.section === "employees")?.critical).toBe(false);
  });
  it("B2C asks no size question and no company roles; B2B size is not critical (AC47)", () => {
    const base = { criteria: emptyCriteria(), evidence: [] as IcpEvidence[] };
    const b2c = missingFor({ ...base, profile: { ...emptyProfile(), customer_type: { value: "B2C", label: "FROM_YOU" } } }).map((x) => x.section);
    expect(b2c).not.toContain("employees");
    expect(b2c).not.toContain("decision_roles");
    const b2b = missingFor({ ...base, profile: { ...emptyProfile(), customer_type: { value: "B2B", label: "FROM_YOU" } } });
    expect(b2b.find((x) => x.section === "employees")?.critical).toBe(false);
    expect(b2b.some((x) => x.section === "decision_roles")).toBe(true);
  });
  it("a filled section is not missing", () => {
    expect(missingFor(rich()).map((x) => x.section)).toEqual(["buying_triggers", "objections", "purchasing"]);
  });
  it("validation recommendations follow what is missing, from fixed templates", () => {
    const ids = (b: IcpBody) => validationFor(missingFor(b)).map((x) => x.id);
    expect(ids(rich())).toEqual(["customer_interviews", "sales_call_review"]);
    const none = ids({ criteria: emptyCriteria(), profile: emptyProfile(), evidence: [] });
    expect(none).toContain("crm_review");
    expect(none).toContain("won_deals_review");
    expect(validationFor([])).toEqual([expect.objectContaining({ id: "won_deals_review" })]);
  });
  it("analyze joins everything and satisfies the contract shape", () => {
    const a = analyze(rich());
    expect(a.qualification.length).toBeGreaterThan(0);
    expect(a.confidence.level).toBe("HIGH");
    expect(a.missing.length).toBe(3);
  });
});

describe("relabelOnSave (decision 1): the server sets labels", () => {
  const base = rich();
  it("ignores a client-sent label, snippet and source_url: a new item is From you with no quote", () => {
    const sent = { criteria: base.criteria, profile: { ...emptyProfile(), pain_points: [{ text: "Brand new pain", label: "VERIFIED_ON_SITE" as const, snippet: "forged quote", source_url: "https://evil.example" }] } };
    const out = relabelOnSave(sent, base);
    expect(out.profile.pain_points).toEqual([{ text: "Brand new pain", label: "FROM_YOU" }]);
  });
  it("an unchanged item keeps its label and quote from the base; a changed one becomes From you (AC49)", () => {
    const sent = { criteria: base.criteria, profile: { ...base.profile, pain_points: [{ text: "Few online leads", label: "FROM_YOU" as const }, { text: "Slow site, edited", label: "VERIFIED_ON_SITE" as const, snippet: "x".repeat(20), source_url: "https://x.example/" }] } };
    const out = relabelOnSave(sent, base);
    expect(out.profile.pain_points[0]).toEqual(vItem("Few online leads"));
    expect(out.profile.pain_points[1]).toEqual({ text: "Slow site, edited", label: "FROM_YOU" });
  });
  it("without a base version everything is From you and no evidence survives", () => {
    const out = relabelOnSave({ criteria: base.criteria, profile: base.profile }, null);
    expect(out.evidence).toEqual([]);
    expect(out.profile.customer_type).toEqual({ value: "B2B", label: "FROM_YOU" });
    for (const k of ["offering", "pain_points", "desired_outcomes", "decision_roles"] as const) expect(out.profile[k].every((i) => i.label === "FROM_YOU" && !i.snippet && !i.source_url)).toBe(true);
    expect(computeConfidence(out).inputs.items_verified).toBe(0);
  });
  it("criteria values keep their evidence only when unchanged; an added value has none", () => {
    const out = relabelOnSave({ criteria: { ...base.criteria, industries: ["Logistics", "Mining"], employees_min: 10 }, profile: base.profile }, base);
    expect(out.evidence.filter((e) => e.field === "industries").map((e) => e.value)).toEqual(["Logistics"]);
    expect(out.evidence.some((e) => e.field === "employees")).toBe(false); // size range changed
    expect(out.evidence.some((e) => e.field === "countries")).toBe(true);
  });
  it("never turns an old AI guess into a verified value or a From you value (it keeps its mark), and de-duplicates items", () => {
    const b: IcpBody = { ...base, evidence: [{ field: "industries", basis: "inferred", value: "Logistics", snippet: "s", source_url: "u" }] };
    const out = relabelOnSave({ criteria: base.criteria }, b).evidence;
    expect(out.every((e) => e.basis === "inferred")).toBe(true); // M4c audit H2: the earlier-version mark survives a save
    expect(out.some((e) => e.basis === "stated")).toBe(false);
    expect(unverifiedEarlier(out, "industries", "Logistics")).toBe(true);
    expect(relabelOnSave({ criteria: base.criteria, profile: { offering: [you("A"), you(" a "), you("B")] } }, null).profile.offering.map((i) => i.text)).toEqual(["A", "B"]);
  });
});

describe("verified-only invariant (milestone exit)", () => {
  it("no item without a found quote can carry the verified label, whatever a client sends", () => {
    const evil = { text: "x", label: "VERIFIED_ON_SITE" as const, snippet: "forged", source_url: "https://evil.example" };
    const out = relabelOnSave({ criteria: { ...emptyCriteria(), industries: ["Z"] }, profile: { ...emptyProfile(), offering: [evil], pain_points: [evil], purchasing: [evil], customer_type: { value: "B2B", label: "VERIFIED_ON_SITE", snippet: "forged", source_url: "u" } } }, null);
    const all = [...out.profile.offering, ...out.profile.pain_points, ...out.profile.purchasing];
    expect(all.every((i) => i.label === "FROM_YOU")).toBe(true);
    expect(out.profile.customer_type?.label).toBe("FROM_YOU");
    expect(out.evidence).toEqual([]);
    // and the contract refuses a verified item without a quote
    expect(IcpItem.safeParse({ text: "a", label: "VERIFIED_ON_SITE" }).success).toBe(false);
    expect(IcpProfile.safeParse(out.profile).success).toBe(true);
  });
});

describe("mergeSections (decision 9)", () => {
  const base = rich();
  const fresh: IcpBody = {
    criteria: { ...emptyCriteria(), industries: ["Healthcare"], countries: ["DE"], signals: [], exclusions: ["Tobacco"] },
    profile: { ...emptyProfile(), pain_points: [vItem("Fresh pain")], offering: [vItem("Fresh offering")] },
    evidence: [ev("industries", "Healthcare"), ev("countries", "DE"), ev("exclusions", "Tobacco")],
  };
  it("takes only the requested sections from the fresh result and copies the rest from the base", () => {
    const m = mergeSections(base, fresh, ["industries", "pain_points"]);
    expect(m.criteria.industries).toEqual(["Healthcare"]);
    // M4c audit D6 and M1: the user's own (From you) items in that section are kept, and come first so the cap cannot push them out
    expect(m.profile.pain_points).toEqual([you("Slow site"), vItem("Fresh pain")]);
    expect(m.criteria.countries).toEqual(["GB", "IE"]);
    expect(m.criteria.exclusions).toEqual(["Gambling"]);
    expect(m.profile.offering).toEqual(base.profile.offering);
    expect(m.profile.desired_outcomes).toEqual(base.profile.desired_outcomes);
    expect(m.criteria.employees_min).toBe(20);
    expect(m.evidence.filter((e) => e.field === "industries").map((e) => e.value)).toEqual(["Healthcare"]);
    expect(m.evidence.filter((e) => e.field === "countries").map((e) => e.value)).toEqual(["GB", "IE"]);
  });
  it("keeps the user's From you edits in other sections", () => {
    const edited: IcpBody = { ...base, profile: { ...base.profile, objections: [you("Too expensive")] } };
    expect(mergeSections(edited, fresh, ["industries"]).profile.objections).toEqual([you("Too expensive")]);
  });
  it("regenerating employees with nothing found clears the range; it never invents one", () => {
    const m = mergeSections(base, fresh, ["employees"]);
    expect(m.criteria.employees_min).toBeUndefined();
    expect(m.criteria.employees_max).toBeUndefined();
    expect(m.evidence.some((e) => e.field === "employees")).toBe(false);
    expect(IcpDraftInput.safeParse(m.criteria).success).toBe(true);
  });
  it("works without a base (all other sections empty)", () => {
    const m = mergeSections(null, fresh, ["countries"]);
    expect(m.criteria.countries).toEqual(["DE"]);
    expect(m.criteria.industries).toEqual([]);
  });
});

describe("business_info mapping without the model (decision 3, AC46)", () => {
  it("splits lines, strips bullets and numbering, skips empty lines and repeats", () => {
    expect(splitLines("- One\n* Two\n\n3. Three\n• one\r\n  Four  ")).toEqual(["One", "Two", "Three", "Four"]);
    expect(splitLines(undefined)).toEqual([]);
  });
  it("each line becomes one FROM_YOU item for its section; best customers become customer industries", () => {
    const u = businessInfoItems({
      offering: "Bookkeeping\nPayroll",
      price_range: "from 200 a month",
      value_proposition: "Fast monthly close",
      differentiator: "Fixed fees",
      best_customers: "Dental clinics\nVeterinary practices",
      customer_problems: "- Late accounts\n- Surprise tax bills",
      testimonials: "Saved me ten hours a week",
      documents: [],
    });
    expect(u.industries).toEqual(["Dental clinics", "Veterinary practices"]);
    expect(u.profile.offering.map((i) => i.text)).toEqual(["Bookkeeping", "Payroll", "Value: Fast monthly close", "What sets us apart: Fixed fees"]);
    expect(u.profile.pain_points.map((i) => i.text)).toEqual(["Late accounts", "Surprise tax bills"]);
    expect(u.profile.purchasing.map((i) => i.text)).toEqual(["Price range: from 200 a month"]);
    expect(u.profile.desired_outcomes.map((i) => i.text)).toEqual(["Customers say: Saved me ten hours a week"]);
    const all = Object.values(u.profile).flat();
    expect(all.every((i) => i.label === "FROM_YOU" && !i.snippet && !i.source_url)).toBe(true);
  });
  it("caps lists like the profile and never creates items from nothing", () => {
    const u = businessInfoItems({ customer_problems: Array.from({ length: 12 }, (_, i) => `Problem ${i}`).join("\n"), documents: [] });
    expect(u.profile.pain_points).toHaveLength(6);
    expect(businessInfoItems(undefined).industries).toEqual([]);
    expect(businessInfoItems({ documents: [] }).profile.offering).toEqual([]);
  });
  it("user items come first, a text the site also verified keeps the verified item, evidence is untouched", () => {
    const site: IcpBody = { criteria: { ...emptyCriteria(), industries: ["Retail"] }, profile: { ...emptyProfile(), offering: [vItem("Payroll")] }, evidence: [ev("industries", "Retail")] };
    const user = businessInfoItems({ offering: "Payroll\nTax advice", best_customers: "retail\nClinics", documents: [] });
    const out = addUserItems(site, user);
    expect(out.profile.offering).toEqual([you("Tax advice"), vItem("Payroll")]);
    expect(out.criteria.industries).toEqual(["Clinics", "Retail"]);
    expect(out.evidence).toEqual(site.evidence);
    expect(computeConfidence(out).inputs.items_from_you).toBe(2); // Tax advice, Clinics
  });
});

describe("draft versus complete (decision 4)", () => {
  it("complete needs a customer industry and a country", () => {
    expect(isComplete({ industries: ["A"], countries: ["GB"] })).toBe(true);
    expect(isComplete({ industries: ["A"], countries: [] })).toBe(false);
    expect(isComplete({ industries: [], countries: ["GB"] })).toBe(false);
  });
  it("toIcpState: current is the latest COMPLETE version, draft a newer incomplete one", () => {
    const row = (version: number, complete?: boolean): IcpRow => ({ id: `id${version}`, version, criteria: { industries: complete === false ? [] : ["A"], countries: ["GB"], signals: [], exclusions: [], freshness_months: 12 }, source: "manual", evidence: [], ...(complete === undefined ? {} : { complete }), created_by: null, created_at: "2026-11-26T10:00:00Z" });
    expect(toIcpState([row(1), row(2, false)])).toMatchObject({ current: { version: 1 }, draft: { version: 2, complete: false } });
    expect(toIcpState([row(1, false)])).toMatchObject({ current: null, draft: { version: 1 } });
    expect(toIcpState([row(1, false), row(2, true)])).toMatchObject({ current: { version: 2 }, draft: null });
    expect(toIcpState([row(1)])).toMatchObject({ current: { version: 1, complete: true }, draft: null });
    expect(toIcpState([])).toEqual({ current: null, draft: null, versions: [] });
  });
});

describe("values an earlier method saved as AI guesses (M4c audit D2)", () => {
  it("count as neither verified nor From you, so they do not raise the confidence", () => {
    const body: IcpBody = {
      criteria: { ...emptyCriteria(), industries: ["Logistics", "Retail"], countries: ["GB"] },
      profile: emptyProfile(),
      evidence: [
        { field: "industries", basis: "stated", value: "Logistics", snippet: "We serve logistics.", source_url: "https://x.example/" },
        { field: "industries", basis: "inferred", value: "Retail", note: "AI guess" },
      ],
    };
    expect(sectionCount("industries", body)).toEqual({ verified: 1, fromYou: 0 });
    expect(unverifiedEarlier(body.evidence, "industries", "Retail")).toBe(true);
    expect(unverifiedEarlier(body.evidence, "industries", "Logistics")).toBe(false);
    expect(sectionCount("countries", body)).toEqual({ verified: 0, fromYou: 1 }); // no entry at all: the user's own
  });
});

describe("regenerate keeps the user's own items even when the site fills the cap (M4c audit M1)", () => {
  it("six fresh items and two of the user's: the user's two are kept first, the cap holds", () => {
    const base: IcpBody = { ...rich(), profile: { ...emptyProfile(), pain_points: [you("Mine one"), you("Mine two")] } };
    const fresh: IcpBody = { criteria: emptyCriteria(), profile: { ...emptyProfile(), pain_points: ["a", "b", "c", "d", "e", "f"].map((t) => vItem(`Site ${t}`)) }, evidence: [] };
    const out = mergeSections(base, fresh, ["pain_points"]).profile.pain_points;
    expect(out).toHaveLength(6);
    expect(out.slice(0, 2).map((i) => i.text)).toEqual(["Mine one", "Mine two"]);
    expect(out.every((i, n) => (n < 2 ? i.label === "FROM_YOU" : i.label === "VERIFIED_ON_SITE"))).toBe(true);
  });
  it("an earlier AI guess is not the user's own value, so a regenerate does not keep it", () => {
    const base: IcpBody = { criteria: { ...emptyCriteria(), industries: ["Guessed"], countries: ["GB"] }, profile: emptyProfile(), evidence: [{ field: "industries", basis: "inferred", value: "Guessed", note: "AI guess" }] };
    const fresh: IcpBody = { criteria: { ...emptyCriteria(), industries: ["Logistics"] }, profile: emptyProfile(), evidence: [] };
    expect(mergeSections(base, fresh, ["industries"]).criteria.industries).toEqual(["Logistics"]);
  });
});

describe("the level needs detail and every required field, not only well-backed basics (M4c-I7, owner request 2026-12-01)", () => {
  // All five required fields filled and verified, two detail sections found.
  const base = (): IcpBody => ({
    criteria: { ...emptyCriteria(), industries: ["Startups"], countries: ["IN", "AE", "MY"], niche: "B2B software companies", employees_min: 10, employees_max: 200 },
    profile: {
      ...emptyProfile(),
      offering: [vItem("Branding"), vItem("Digital marketing")],
      pain_points: [vItem("Competitors hold the market")],
      desired_outcomes: [vItem("Impossible to ignore online")],
    },
    evidence: [ev("industries", "Startups"), ev("countries", "IN"), ev("countries", "AE"), ev("countries", "MY"), ev("employees", "10 to 200")],
  });
  it("a high score with only two detail sections found is MEDIUM", () => {
    const c = computeConfidence(base());
    expect(c.score).toBeGreaterThanOrEqual(80);
    expect(c.level).toBe("MEDIUM");
  });
  it("the same ICP with three detail sections found is HIGH", () => {
    const b = base();
    b.profile.purchasing = [vItem("Milestone-based delivery")];
    expect(computeConfidence(b).level).toBe("HIGH");
  });
  it("a missing required field (the company size) keeps it out of HIGH and is named", () => {
    const b = base();
    b.profile.purchasing = [vItem("Milestone-based delivery")];
    delete b.criteria.employees_min;
    delete b.criteria.employees_max;
    const c = computeConfidence(b);
    expect(c.level).toBe("MEDIUM");
    expect(c.breakdown?.missing_required).toEqual(["Company size"]);
  });
  it("the cap never raises a level: an empty ICP stays low", () => {
    expect(computeConfidence({ criteria: emptyCriteria(), profile: emptyProfile(), evidence: [] }).level).toBe("LOW");
  });
});
