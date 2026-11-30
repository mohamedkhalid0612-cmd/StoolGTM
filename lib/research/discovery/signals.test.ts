/** Buying signals chosen for a run (owner request 2026-11-30): queries, fit, ranking, mock. */
import { describe, expect, it } from "vitest";
import { Candidate, DiscoveryQuery, MAX_QUERIES_PER_RUN } from "../../contracts/discovery";
import { FitItem } from "../../contracts/discovery";
import { evaluateFit, rankCandidates } from "./fit";
import { MOCK_OWN_DOMAIN, createMockSearch, signalsOf } from "./mock";
import { buildQueries } from "./query";
import { runDiscovery } from "./run";
import { SIGNAL_TERMS, normalizeSignals, signalQueryPhrase, textShowsSignal } from "./signals";
import { ctx } from "./test-helpers";
import { hasPhraseLight, lightStem } from "./text";

const base = { industries: ["Dental clinics"], countries: ["GB"] };
const fit = (snippet: string, signals?: Array<"expansion" | "hiring">, extra: Record<string, unknown> = {}, title = "Acme") =>
  evaluateFit({ title, snippet, host: "acme.example", criteria: { ...base, ...extra } as never, signals });

describe("signals: normalizing and phrases", () => {
  it("fixed order, no duplicates, unknown values dropped, at most two", () => {
    expect(normalizeSignals(["hiring", "expansion", "hiring"])).toEqual(["expansion", "hiring"]);
    expect(normalizeSignals(["bogus", "hiring"])).toEqual(["hiring"]);
    expect(normalizeSignals(undefined)).toEqual([]);
    expect(normalizeSignals([])).toEqual([]);
  });
  it("plain phrases for each signal", () => {
    expect(signalQueryPhrase(["expansion"])).toBe("expanding new locations");
    expect(signalQueryPhrase(["hiring"])).toBe("now hiring careers");
    expect(signalQueryPhrase(["hiring", "expansion"])).toBe("expanding new locations now hiring careers");
    expect(signalQueryPhrase([])).toBe("");
  });
});

describe("buildQueries with signals", () => {
  it("none chosen: the queries are exactly as today", () => {
    const plain = buildQueries(base);
    expect(buildQueries(base, { signals: [] })).toEqual(plain);
    expect(buildQueries(base, {})).toEqual(plain);
    expect(plain[0].text).toBe("Dental clinics companies in United Kingdom");
  });
  it("one phrase per chosen signal is added to every query text; industry and country fields unchanged", () => {
    const q = buildQueries({ industries: ["Dental clinics", "Opticians"], countries: ["GB", "DE"] }, { signals: ["expansion"] });
    expect(q.length).toBeGreaterThan(1);
    for (const x of q) {
      expect(x.text.endsWith(" expanding new locations")).toBe(true);
      expect(DiscoveryQuery.safeParse(x).success).toBe(true);
    }
    expect(q[0]).toEqual({ text: "Dental clinics companies in United Kingdom expanding new locations", industry: "Dental clinics", country: "GB" });
    expect(buildQueries(base, { signals: ["hiring"] })[0].text).toBe("Dental clinics companies in United Kingdom now hiring careers");
  });
  it("both signals use both phrases", () => {
    expect(buildQueries(base, { signals: ["hiring", "expansion"] })[0].text).toBe("Dental clinics companies in United Kingdom expanding new locations now hiring careers");
  });
  it("the niche wording stays: niche first, signal phrase last", () => {
    const [q] = buildQueries({ ...base, niche: "cosmetic dentistry clinics" }, { signals: ["expansion"] });
    expect(q.text).toBe("cosmetic dentistry clinics companies in United Kingdom expanding new locations");
    expect(q.industry).toBe("Dental clinics");
  });
  it("still at most 4 queries, within the search limits (300 characters for the text, far under the provider's 500)", () => {
    const q = buildQueries({ industries: ["A".repeat(100), "B".repeat(100), "C".repeat(100)], countries: ["GB", "DE", "FR", "US", "ES"], niche: "n".repeat(100) }, { signals: ["expansion", "hiring"] });
    expect(q).toHaveLength(MAX_QUERIES_PER_RUN);
    for (const x of q) expect(x.text.length).toBeLessThanOrEqual(300);
  });
  it("duplicate texts are still asked once", () => {
    const q = buildQueries({ industries: ["Dental clinics", "Dental practices"], countries: ["GB"], niche: "cosmetic dentistry clinics" }, { signals: ["hiring"] });
    expect(new Set(q.map((x) => `${x.text}|${x.country}`)).size).toBe(q.length);
  });
  it("signals are fixed phrases: nothing from the ICP's own signals field or free text reaches the query", () => {
    const q = buildQueries({ ...base, signals: ["hiring"] } as never);
    expect(q[0].text).toBe("Dental clinics companies in United Kingdom");
  });
});

describe("signal terms (whole words, stemmed)", () => {
  it("every listed term shows its signal, in a sentence, in any case", () => {
    for (const [sig, terms] of Object.entries(SIGNAL_TERMS)) {
      for (const t of terms) {
        expect(textShowsSignal(sig as "expansion", `Good news: ${t.toUpperCase()} at our company today.`), `${sig}: ${t}`).toBe(true);
      }
    }
  });
  it("expansion: examples from the request", () => {
    for (const t of ["We are expanding", "Expansion plans", "A new location in Leeds", "New branch", "New clinic", "New office", "We are now open", "Grand opening on Friday"]) {
      expect(textShowsSignal("expansion", t), t).toBe(true);
    }
  });
  it("hiring: examples from the request", () => {
    for (const t of ["We're hiring", "We are hiring dentists", "Join our team", "Careers", "Current vacancies", "Open roles"]) {
      expect(textShowsSignal("hiring", t), t).toBe(true);
    }
  });
  it("near misses do not match: opening hours, a plain open day, hire as a different word, partial words", () => {
    for (const t of ["Opening hours 9 to 5", "Open Monday to Friday", "Located in a new town", "A locally owned clinic", "Branching out", "We hire nobody", "Careful care for your teeth", "Dental care and aftercare"]) {
      expect(textShowsSignal("expansion", t) || textShowsSignal("hiring", t), t).toBe(false);
    }
    expect(textShowsSignal("expansion", "now opening soon")).toBe(true);
    expect(textShowsSignal("hiring", "We're hiring")).toBe(true);
    expect(textShowsSignal("hiring", "Hired guns")).toBe(false);
  });
});

describe("plural-only matching (the stemmer would turn careers into care)", () => {
  it("lightStem keeps the word and only strips plurals", () => {
    expect(lightStem("careers")).toBe("career");
    expect(lightStem("vacancies")).toBe("vacancy");
    expect(lightStem("hiring")).toBe("hiring");
    expect(lightStem("class")).toBe("class");
    expect(hasPhraseLight("Careers and Vacancies", "career vacancy")).toBe(false);
    expect(hasPhraseLight("Open Roles", "open role")).toBe(true);
    expect(hasPhraseLight("anything", "")).toBe(false);
  });
});

describe("evaluateFit with signals", () => {
  it("none chosen: no signal item, counts unchanged, no signal matches even when the text has the words", () => {
    const r = fit("Dental clinic in England. We're hiring.", undefined);
    expect(r.fit.map((f) => f.criterion)).toEqual(["industry", "country"]);
    expect(r).toMatchObject({ checked_count: 2, signal_matches: 0 });
    expect(fit("Dental clinic in England", []).fit).toHaveLength(2);
  });
  it("one item per chosen signal, value is the signal, matched from title or snippet; counts include it", () => {
    const r = fit("Dental clinic in England. We're hiring.", ["expansion", "hiring"]);
    expect(r.fit.map((f) => [f.criterion, f.value, f.matched])).toEqual([["industry", "Dental clinics", true], ["country", "GB", true], ["signal", "expansion", false], ["signal", "hiring", true]]);
    expect(r).toMatchObject({ checked_count: 4, matched_count: 3, fit_score: 0.75, signal_matches: 1 });
    for (const item of r.fit) expect(FitItem.safeParse(item).success).toBe(true);
    const title = fit("Dental clinic in England.", ["expansion"], {}, "New clinic opening soon | Acme");
    expect(title.fit.find((f) => f.criterion === "signal")?.matched).toBe(true);
  });
  it("order with niche and size: industry, niche, country, signals, size (six items at most)", () => {
    const r = fit("Cosmetic dentistry clinics in England. 40 employees. Expanding. Hiring.", ["expansion", "hiring"], { niche: "cosmetic dentistry clinics", employees_min: 10, employees_max: 100 });
    expect(r.fit.map((f) => f.criterion)).toEqual(["industry", "niche", "country", "signal", "signal", "size"]);
    expect(r.fit.length).toBeLessThanOrEqual(6);
    expect(r).toMatchObject({ checked_count: 6, matched_count: 6, signal_matches: 2 });
  });
  it("a signal is never a filter: provenance ignores it, and a candidate without signal words keeps its fit", () => {
    const only = fit("Welcome. We're hiring and expanding.", ["expansion", "hiring"]);
    expect(only.signal_matches).toBe(2);
    expect(only.quote_shows_criterion).toBe(false); // signal words alone do not satisfy provenance
    const none = fit("Dental clinic in England", ["expansion", "hiring"]);
    expect(none.quote_shows_criterion).toBe(true);
    expect(none.signal_matches).toBe(0);
  });
});

describe("ranking: signals rank higher, never drop", () => {
  const c = (id: string, fit_score: number, matched_count: number, niche_level = 0, signal_matches = 0) => ({ id, fit_score, matched_count, niche_level, signal_matches });
  it("niche level first, then signal matches, then score, matched count, provider order", () => {
    const r = rankCandidates([c("plain-perfect", 1, 4), c("one-signal", 0.5, 2, 0, 1), c("niche", 0.5, 2, 1, 0), c("two-signals", 0.5, 3, 0, 2)]);
    expect(r.map((x) => x.id)).toEqual(["niche", "two-signals", "one-signal", "plain-perfect"]);
    expect(r).toHaveLength(4); // nobody dropped
  });
  it("without signals or niche the order is exactly as before", () => {
    expect(rankCandidates([{ id: "z", fit_score: 0.5, matched_count: 1 }, { id: "a", fit_score: 1, matched_count: 2 }]).map((x) => x.id)).toEqual(["a", "z"]);
  });
});

describe("runDiscovery with signals on the mock", () => {
  const mock = createMockSearch();
  const run = (signals?: Array<"expansion" | "hiring">) => runDiscovery(ctx(), mock, { ownDomains: [MOCK_OWN_DOMAIN], signals });
  const rank = (o: Awaited<ReturnType<typeof run>>, key: string) => o.candidates.find((x) => x.domain.includes(`-${key}-`))!.rank;

  it("signalsOf reads the phrases back from the query text", () => {
    const q = (text: string) => ({ text, industry: "Dental clinics", country: "GB" });
    expect(signalsOf(q("Dental clinics companies in United Kingdom"))).toEqual([]);
    expect(signalsOf(q("Dental clinics companies in United Kingdom expanding new locations"))).toEqual(["expansion"]);
    expect(signalsOf(q("Dental clinics companies in United Kingdom expanding new locations now hiring careers"))).toEqual(["expansion", "hiring"]);
  });
  it("no signals: queries, shortlist and ranks are exactly as today", async () => {
    const plain = await runDiscovery(ctx(), mock, { ownDomains: [MOCK_OWN_DOMAIN] });
    const none = await run([]);
    expect(none.queries).toEqual(plain.queries);
    expect(none.candidates).toEqual(plain.candidates);
    for (const cand of none.candidates) expect(cand.fit.map((f) => f.criterion)).not.toContain("signal");
  });
  it("every query carries the phrase; the shortlist is the same set of companies (signals never filter)", async () => {
    const plain = await run([]);
    const exp = await run(["expansion"]);
    expect(exp.queries.every((q) => q.text.endsWith("expanding new locations"))).toBe(true);
    expect(exp.candidates.map((x) => x.domain).sort()).toEqual(plain.candidates.map((x) => x.domain).sort());
    expect(exp.counts).toEqual(plain.counts);
  });
  it("companies with signal words rank above those without; chips show the signal", async () => {
    const o = await run(["expansion"]);
    const alpha = o.candidates.find((x) => x.domain.includes("-alpha-"))!;
    expect(alpha.fit.find((f) => f.criterion === "signal")).toMatchObject({ value: "expansion", matched: true });
    expect(rank(o, "alpha")).toBeLessThan(rank(o, "bravo"));
    expect(rank(o, "echo")).toBeLessThan(rank(o, "bravo"));
    const hiring = await run(["hiring"]);
    expect(rank(hiring, "bravo")).toBeLessThan(rank(hiring, "alpha"));
  });
  it("both signals: the company that shows both ranks first among the rest", async () => {
    const o = await run(["expansion", "hiring"]);
    expect(rank(o, "echo")).toBeLessThan(rank(o, "alpha"));
    expect(rank(o, "echo")).toBeLessThan(rank(o, "bravo"));
    expect(rank(o, "alpha")).toBeLessThan(rank(o, "charlie"));
    expect(o.candidates.some((x) => x.domain.includes("-foxtrot-"))).toBe(true); // a company with neither is still on the list
  });
  it("the returned candidates have no signal count and still fit the contract", async () => {
    const o = await run(["expansion", "hiring"]);
    for (const cand of o.candidates) {
      expect("signal_matches" in cand).toBe(false);
      expect(Candidate.safeParse({ ...cand, id: "i", run_id: "r", removed: false, gate_result: null, company_id: null, research_started: false }).success).toBe(true);
    }
  });
  it("with niche and signals together the niche still ranks first", async () => {
    const o = await runDiscovery(ctx({ niche: "cosmetic dentistry clinics" }), mock, { ownDomains: [MOCK_OWN_DOMAIN], signals: ["hiring"] });
    expect(o.queries[0].text).toBe("cosmetic dentistry clinics companies in United Kingdom now hiring careers");
    // delta has the niche but no hiring words; echo has hiring words but no niche phrase: the niche wins
    expect(rank(o, "delta")).toBeLessThan(rank(o, "echo"));
    expect(rank(o, "bravo")).toBeLessThan(rank(o, "delta")); // niche and hiring beats niche only
  });
  it("duplicate pages of a domain: the page showing more signals represents it", async () => {
    const o = await runDiscovery(
      ctx(),
      {
        search: async () => [
          { url: "https://a.example/one", title: "A", snippet: "Dental clinic in England." },
          { url: "https://a.example/careers", title: "A", snippet: "Dental clinic in England. We're hiring." },
        ],
      },
      { signals: ["hiring"] },
    );
    expect(o.candidates).toHaveLength(1);
    expect(o.candidates[0].source_url).toBe("https://a.example/careers");
  });
});
