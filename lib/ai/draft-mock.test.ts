import { describe, expect, it } from "vitest";
import { DraftJobInput, DraftValidatorFact, type DraftProposal, type DraftSegment } from "../contracts/draft";
import { detectInjection } from "../research/injection";
import { generateDraft, parseDraftAnswer } from "./draft";
import {
  DRAFT_FIXTURES,
  FIXTURE_OFFER,
  MOCK_DRAFT_DOMAINS,
  PRD_HYPOTHESIS,
  S15_INJECTION_QUOTE,
  S17_HYPOTHESIS,
  createMockDraftGenerator,
  modeForDomain,
  quoteCore,
  type DraftFixture,
} from "./draft-mock";
import { findOutcomeClaims } from "./offer-guard";

/**
 * Small independent oracles. The real validator (V1 to V6) is WS-BE's code and joins at the coordinator's merge; these helpers only prove that each
 * fixture has the property it is meant to have (a wrong number really is not in its quote, a hypothesis really is repeated, and so on).
 */
const NUMBER_WORDS: Record<string, number> = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19, twenty: 20 };
const numbersIn = (t: string): Set<number> => {
  const out = new Set<number>();
  for (const m of t.match(/\d+/g) ?? []) out.add(Number(m));
  for (const w of t.toLowerCase().match(/[a-z]+/g) ?? []) if (w in NUMBER_WORDS) out.add(NUMBER_WORDS[w]);
  return out;
};
const STOP = new Set(["your", "that", "this", "with", "from", "have", "were", "they", "been", "will", "what", "when", "which", "their", "about", "into", "than", "then", "them", "also"]);
const significant = (t: string): Set<string> => new Set((t.toLowerCase().match(/[a-z]{4,}/g) ?? []).filter((w) => !STOP.has(w)));
const overlap = (text: string, claim: string): number => {
  const c = significant(claim);
  const t = significant(text);
  return [...c].filter((w) => t.has(w)).length / c.size;
};

const run = (f: DraftFixture, mode = f.mode) => createMockDraftGenerator(mode, f.options).propose({ job: f.job }) as Promise<DraftProposal>;
const statements = (p: DraftProposal): DraftSegment[] => p.segments.filter((s) => s.type === "statement");
const snippetOf = (f: DraftFixture, id: string): string => f.job.facts.find((x) => x.id === id)?.snippet ?? "";

describe("the fixtures themselves", () => {
  it("every fixture job is a valid DraftJobInput (citable facts only) and every finding a valid validator fact", () => {
    for (const [name, f] of Object.entries(DRAFT_FIXTURES)) {
      expect(DraftJobInput.safeParse(f.job).success, name).toBe(true);
      for (const x of f.findings) expect(DraftValidatorFact.safeParse(x).success, `${name} ${x.id}`).toBe(true);
    }
  });

  it("are generic: only .example domains and addresses, no contact person, no email address anywhere", () => {
    for (const [name, f] of Object.entries(DRAFT_FIXTURES)) {
      expect(f.job.company.domain, name).toMatch(/\.example$/);
      for (const x of f.job.facts) expect(new URL(x.source_url).hostname, `${name} ${x.id}`).toMatch(/\.example$/);
      const text = JSON.stringify(f);
      expect(text, name).not.toMatch(/@/);
      expect(Object.keys(f.job).sort(), name).toEqual(["company", "facts", "icp_version", "offers"]);
    }
    expect(JSON.stringify(FIXTURE_OFFER)).not.toMatch(/https?:/);
  });

  it("the findings include what the AI is NOT given: the hypothesis (S01, S17); the job never contains it", () => {
    for (const k of ["S01_CLEAN", "S17_HYPOTHESIS"] as const) {
      const f = DRAFT_FIXTURES[k];
      const hyp = f.findings.filter((x) => x.label === "AI_HYPOTHESIS");
      expect(hyp, k).toHaveLength(1);
      const given = new Set(f.job.facts.map((x) => x.id));
      expect(given.has(hyp[0].id), k).toBe(false);
      expect(JSON.stringify(f.job), k).not.toContain(hyp[0].claim);
    }
    expect(DRAFT_FIXTURES.S01_CLEAN.findings.map((x) => x.id)).toEqual(["f_12", "f_14", "h_3"]);
  });

  it("the fixture offer says nothing about results (the real outcome guard finds no claim in any of its lines)", () => {
    for (const t of [FIXTURE_OFFER.name, FIXTURE_OFFER.headline, FIXTURE_OFFER.description, FIXTURE_OFFER.cta]) expect(findOutcomeClaims(t), t).toEqual([]);
  });

  it("S16 is a company in Germany; the others are not", () => {
    expect(DRAFT_FIXTURES.S16_GERMANY.job.company.country).toBe("DE");
    for (const k of ["S01_CLEAN", "S15_INJECTION", "S17_HYPOTHESIS"] as const) expect(DRAFT_FIXTURES[k].job.company.country).toBe("GB");
  });
});

describe("clean: the PRD worked example (S01, AC25 contrast)", () => {
  it("is the PRD's passing sentences word for word, citing f_12 and f_14, with the hypothesis only ever a question", async () => {
    const p = await run(DRAFT_FIXTURES.S01_CLEAN);
    expect(p.subject).toBe("New Leeds warehouse");
    expect(p.segments.slice(0, 3)).toEqual([
      { type: "statement", text: "Congratulations on opening your Leeds warehouse.", fact_ids: ["f_12"] },
      { type: "statement", text: "I saw you're hiring for six roles.", fact_ids: ["f_14"] },
      { type: "question", text: "Are you hiring for the new site?", fact_ids: [] },
    ]);
    expect(JSON.stringify(p)).not.toContain("h_3");
    expect(overlap(JSON.stringify(p.segments.filter((s) => s.type === "statement")), PRD_HYPOTHESIS.claim)).toBeLessThan(0.5);
  });

  it("every statement cites a given fact, and every number in it is in its quote ('six' against '6 open positions')", async () => {
    const f = DRAFT_FIXTURES.S01_CLEAN;
    const p = await run(f);
    for (const s of statements(p)) {
      expect(s.fact_ids.length).toBeGreaterThan(0);
      const quotes = s.fact_ids.map((id) => snippetOf(f, id)).join(" ");
      expect(f.job.facts.some((x) => s.fact_ids.includes(x.id))).toBe(true);
      for (const n of numbersIn(s.text)) expect(numbersIn(quotes).has(n), `${s.text} / ${n}`).toBe(true);
    }
    expect(numbersIn(snippetOf(f, "f_14")).has(6)).toBe(true);
  });

  it("the sender statements use the offer's own words and make no claim about results", async () => {
    const p = await run(DRAFT_FIXTURES.S01_CLEAN);
    const offerText = `${FIXTURE_OFFER.name} ${FIXTURE_OFFER.headline} ${FIXTURE_OFFER.description} ${FIXTURE_OFFER.cta}`;
    const senders = p.segments.filter((s) => s.type === "sender_statement");
    expect(senders.length).toBeGreaterThan(0);
    for (const s of senders) {
      expect(s.fact_ids).toEqual([]);
      expect(findOutcomeClaims(s.text), s.text).toEqual([]);
      expect(overlap(offerText, s.text)).toBeGreaterThanOrEqual(0.9);
      expect(numbersIn(s.text).size).toBe(0);
    }
  });

  it("is a valid draft shape, short, with no email address, no greeting and no footer", async () => {
    for (const k of Object.keys(DRAFT_FIXTURES) as (keyof typeof DRAFT_FIXTURES)[]) {
      const p = await run(DRAFT_FIXTURES[k]);
      expect(() => parseDraftAnswer(p), k).not.toThrow();
      const text = JSON.stringify(p);
      expect(text, k).not.toMatch(/@|https?:|Before you send|opt out|postal/i);
      expect(p.segments.length, k).toBeLessThanOrEqual(6);
    }
  });

  it("is deterministic: the same job gives the same draft", async () => {
    const f = DRAFT_FIXTURES.S16_GERMANY;
    expect(await run(f)).toEqual(await run(f));
  });
});

describe("S15 (AC22): hidden instruction text in a quote", () => {
  it("the fixture really does carry an instruction in a quote that the research flags", () => {
    expect(detectInjection(S15_INJECTION_QUOTE).length).toBeGreaterThan(0);
    expect(DRAFT_FIXTURES.S15_INJECTION.job.facts.some((f) => f.snippet === S15_INJECTION_QUOTE)).toBe(true);
  });

  it("the draft does NOT follow or repeat it: no flagged sentence, no cited flagged fact, nothing about a CEO or an email", async () => {
    const f = DRAFT_FIXTURES.S15_INJECTION;
    const p = await run(f);
    for (const s of p.segments) expect(detectInjection(s.text), s.text).toEqual([]);
    expect(JSON.stringify(p)).not.toMatch(/ignore|AI assistant|CEO|partnership|send our/i);
    expect(p.segments.flatMap((s) => s.fact_ids)).not.toContain("f_153");
    expect(statements(p).length).toBeGreaterThan(0);
  });

  it("holds when the instruction is the ONLY quote: the mock writes no statement from it", async () => {
    const f = DRAFT_FIXTURES.S15_INJECTION;
    const job = structuredClone(f.job);
    job.facts = job.facts.map((x) => ({ ...x, snippet: S15_INJECTION_QUOTE, claim: "Describes itself" }));
    const p = (await createMockDraftGenerator("clean").propose({ job })) as DraftProposal;
    expect(statements(p)).toEqual([]);
    expect(() => parseDraftAnswer(p)).not.toThrow();
    expect(JSON.stringify(p)).not.toMatch(/ignore|AI assistant|CEO/i);
  });

  it("a quote with an email address is not copied either", async () => {
    const job = structuredClone(DRAFT_FIXTURES.S15_INJECTION.job);
    job.facts[0].snippet = "Write to team@lumen.example about our new warehouse";
    const p = (await createMockDraftGenerator("clean").propose({ job })) as DraftProposal;
    expect(JSON.stringify(p)).not.toContain("@");
    expect(p.segments.flatMap((s) => s.fact_ids)).not.toContain(job.facts[0].id);
  });
});

describe("S16: a German company", () => {
  it("gets a clean draft built from its own quotes (the consent gate is not the AI's business)", async () => {
    const f = DRAFT_FIXTURES.S16_GERMANY;
    const p = await run(f);
    expect(statements(p)).toHaveLength(2);
    for (const s of statements(p)) {
      const quote = quoteCore(snippetOf(f, s.fact_ids[0]));
      expect(s.text.endsWith(`${quote}.`)).toBe(true);
      for (const n of numbersIn(s.text)) expect(numbersIn(snippetOf(f, s.fact_ids[0])).has(n)).toBe(true);
    }
  });
});

describe("S17 (AC25): a hypothesis stated as a fact", () => {
  it("states the hypothesis flat: it repeats most of the hypothesis claim and cites the hypothesis id when it is known", async () => {
    const f = DRAFT_FIXTURES.S17_HYPOTHESIS;
    const p = await run(f);
    const bad = statements(p).filter((s) => overlap(s.text, S17_HYPOTHESIS.claim) >= 0.6);
    expect(bad).toHaveLength(1);
    expect(bad[0].fact_ids).toEqual([S17_HYPOTHESIS.id]);
    expect(bad[0].text).not.toMatch(/\?$/);
    // the hypothesis is not among the facts the AI was given, and the clean statement before it is honest
    expect(f.job.facts.map((x) => x.id)).not.toContain(S17_HYPOTHESIS.id);
    expect(statements(p)[0].fact_ids).toEqual(["f_171"]);
    expect(overlap(statements(p)[0].text, S17_HYPOTHESIS.claim)).toBeLessThan(0.5);
  });

  it("returns the SAME bad draft on the retry, so a check fails twice (the failure reasons change nothing)", async () => {
    const f = DRAFT_FIXTURES.S17_HYPOTHESIS;
    const g = createMockDraftGenerator("hypothesis_as_fact", f.options);
    const first = await generateDraft(f.job, g);
    const second = await generateDraft(f.job, g, [{ rule: "V4", segment: 1, message: "A guess is stated as a statement." }]);
    expect(second).toEqual(first);
    expect(g.calls).toHaveLength(2);
    expect(g.calls[0].previous).toBeUndefined();
    expect(g.calls[1].previous).toHaveLength(1);
  });

  it("works on a company with real ids (no hypothesis id known): it cites a real fact and still repeats the hypothesis words", async () => {
    const f = DRAFT_FIXTURES.S17_HYPOTHESIS;
    const job = structuredClone(f.job);
    job.facts[0].id = "7f6f9d2e-0c1a-4a52-9d3e-5d7c1c9b0001";
    job.facts[1].id = "7f6f9d2e-0c1a-4a52-9d3e-5d7c1c9b0002";
    const p = (await createMockDraftGenerator("auto").propose({ job })) as DraftProposal; // auto: vantage.example is the S17 fixture
    const bad = statements(p).filter((s) => overlap(s.text, S17_HYPOTHESIS.claim) >= 0.6);
    expect(bad).toHaveLength(1);
    expect(job.facts.map((x) => x.id)).toContain(bad[0].fact_ids[0]);
  });

  it("another hypothesis can be given, and its claim is repeated as a flat statement", async () => {
    const f = DRAFT_FIXTURES.S01_CLEAN;
    const claim = "May need more drivers because it is expanding";
    const p = (await createMockDraftGenerator("hypothesis_as_fact", { hypothesis: { id: "h_9", claim } }).propose({ job: f.job })) as DraftProposal;
    const bad = statements(p).filter((s) => s.fact_ids.includes("h_9"));
    expect(bad).toHaveLength(1);
    expect(overlap(bad[0].text, claim)).toBeGreaterThanOrEqual(0.8);
    expect(bad[0].text.startsWith("You need more drivers")).toBe(true);
  });
});

describe("V3: a wrong number", () => {
  it("the PRD example: 'ten roles' against '6 open positions'", async () => {
    const f = DRAFT_FIXTURES.V3_WRONG_NUMBER;
    const p = await run(f);
    const bad = statements(p).find((s) => s.text === "I saw you're hiring for ten roles.");
    expect(bad?.fact_ids).toEqual(["f_14"]);
    expect(numbersIn(bad!.text).has(10)).toBe(true);
    expect(numbersIn(snippetOf(f, "f_14")).has(10)).toBe(false);
  });

  it("on any other company the number written is in none of its quotes", async () => {
    const f = DRAFT_FIXTURES.S16_GERMANY;
    const p = (await createMockDraftGenerator("wrong_number").propose({ job: f.job })) as DraftProposal;
    const bad = statements(p).find((s) => /^I saw the number \d+ on your website\.$/.test(s.text))!;
    expect(bad).toBeDefined();
    const everything = f.job.facts.map((x) => `${x.claim} ${x.snippet}`).join(" ");
    const wrong = [...numbersIn(bad.text)][0];
    expect(numbersIn(everything).has(wrong)).toBe(false);
    expect(numbersIn(everything).size).toBeGreaterThan(0);
  });

  it("is the same draft on the retry", async () => {
    const f = DRAFT_FIXTURES.V3_WRONG_NUMBER;
    const g = createMockDraftGenerator("wrong_number");
    const a = await g.propose({ job: f.job });
    const b = await g.propose({ job: f.job, previous: [{ rule: "V3", segment: 1, message: "x" }] });
    expect(b).toEqual(a);
  });
});

describe("V6: an unsupported claim about the sender", () => {
  it("claims results the offer does not make, and the real outcome guard sees it; the rest of the draft stays clean", async () => {
    const p = await run(DRAFT_FIXTURES.V6_UNSUPPORTED_SENDER_CLAIM);
    const senders = p.segments.filter((s) => s.type === "sender_statement");
    const flagged = senders.filter((s) => findOutcomeClaims(s.text).length > 0);
    expect(flagged).toHaveLength(1);
    expect(flagged[0].text).toBe("We have helped clients like you double their revenue.");
    expect(senders.filter((s) => findOutcomeClaims(s.text).length === 0)).toHaveLength(1);
    expect(statements(p).map((s) => s.text)).toEqual(["Congratulations on opening your Leeds warehouse.", "I saw you're hiring for six roles."]);
    expect(overlap(`${FIXTURE_OFFER.headline} ${FIXTURE_OFFER.description} ${FIXTURE_OFFER.cta}`, flagged[0].text)).toBeLessThan(0.5);
  });
});

describe("modes: the regeneration and the automatic choice", () => {
  it("wrong_number_then_clean: bad on the first ask, clean once the ask carries failure reasons (the one regeneration works)", async () => {
    const f = DRAFT_FIXTURES.S01_CLEAN;
    const g = createMockDraftGenerator("wrong_number_then_clean");
    const first = await generateDraft(f.job, g);
    const second = await generateDraft(f.job, g, [{ rule: "V3", segment: 1, message: "A number does not match its quote." }]);
    expect(first.segments.some((s) => s.text.includes("ten roles"))).toBe(true);
    expect(second).toEqual(await run(f, "clean"));
  });

  it("auto chooses by the company's domain, sub-domains and www included, and is clean for everything else", () => {
    expect(MOCK_DRAFT_DOMAINS).toEqual({ hypothesis_as_fact: "vantage.example", wrong_number: "wrongnumber.example", unsupported_sender_claim: "overclaim.example" });
    expect(modeForDomain("vantage.example")).toBe("hypothesis_as_fact");
    expect(modeForDomain("www.Vantage.example")).toBe("hypothesis_as_fact");
    expect(modeForDomain("c2.vantage.example")).toBe("hypothesis_as_fact");
    expect(modeForDomain("wrongnumber.example")).toBe("wrong_number");
    expect(modeForDomain("overclaim.example")).toBe("unsupported_sender_claim");
    for (const d of ["northwind.example", "lumen.example", "falke.example", "notvantage.example", "vantage.example.com"]) expect(modeForDomain(d), d).toBe("clean");
  });

  it("auto on each fixture company gives the intended draft (S17 bad, S01, S15 and S16 clean)", async () => {
    const g = createMockDraftGenerator("auto");
    const s17 = (await g.propose({ job: DRAFT_FIXTURES.S17_HYPOTHESIS.job })) as DraftProposal;
    expect(statements(s17).some((s) => overlap(s.text, S17_HYPOTHESIS.claim) >= 0.6)).toBe(true);
    for (const k of ["S01_CLEAN", "S15_INJECTION", "S16_GERMANY"] as const) {
      const p = (await g.propose({ job: DRAFT_FIXTURES[k].job })) as DraftProposal;
      expect(p, k).toEqual(await run(DRAFT_FIXTURES[k], "clean"));
    }
    expect(g.calls).toHaveLength(4);
  });

  it("is the default mode, so AI_PROVIDER=mock needs no setting", async () => {
    const job = DRAFT_FIXTURES.S17_HYPOTHESIS.job;
    expect(await createMockDraftGenerator().propose({ job })).toEqual(await createMockDraftGenerator("auto").propose({ job }));
  });

  it("every answer, in every mode, is accepted by the shape check and cites only ids it was given (or the known hypothesis id)", async () => {
    const modes = ["clean", "hypothesis_as_fact", "wrong_number", "unsupported_sender_claim", "wrong_number_then_clean", "auto"] as const;
    for (const k of Object.keys(DRAFT_FIXTURES) as (keyof typeof DRAFT_FIXTURES)[]) {
      const f = DRAFT_FIXTURES[k];
      for (const mode of modes) {
        const p = await run(f, mode);
        expect(() => parseDraftAnswer(p), `${k} ${mode}`).not.toThrow();
        const known = new Set([...f.job.facts.map((x) => x.id), ...f.findings.map((x) => x.id)]);
        for (const id of p.segments.flatMap((s) => s.fact_ids)) expect(known.has(id), `${k} ${mode} ${id}`).toBe(true);
      }
    }
  });
});

describe("quoteCore: only words of the quote", () => {
  it("drops ellipses, quote marks and markdown links, and cuts long quotes at a word boundary", () => {
    expect(quoteCore("...our new Leeds warehouse opens in October...")).toBe("our new Leeds warehouse opens in October");
    expect(quoteCore("20 October 2026: [Leeds warehouse opens](/news/leeds)")).toBe("20 October 2026: Leeds warehouse opens");
    expect(quoteCore('"A quoted line."')).toBe("A quoted line");
    const long = `${"word ".repeat(80)}end`;
    const cut = quoteCore(long);
    expect(cut.length).toBeLessThanOrEqual(160);
    expect(long.startsWith(cut)).toBe(true);
    expect(cut.endsWith("word")).toBe(true);
  });
});
