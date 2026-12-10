/**
 * M5-AC62: The draft input holds only citable facts (m5-kickoff.md decision 3; PRD 7.7 "Draft job: input"; FR-PRV-3, P9). Plan: T-M5-A62.
 * A fact reaches the AI only when its label is VERIFIED_SOURCE or REGISTRY, it is not older than the ICP's freshness limit (by `published_on`) and it is
 * not part of an open conflict on a resolution field. An AI guess, a value from the user's file, a stale fact and a conflicting fact are never given.
 *
 * Three layers, each honest about what it can see:
 *   1. contract (always runs): the schema the AI input is built from refuses every kind of fact that is not citable;
 *   2. unit (runs when WS-AI's `citableFacts` is exported from lib/research/scoring.ts): the selection function over a mix of every kind of fact;
 *   3. live (M5_READY=1): a company that has one of every kind is drafted; the draft cites only citable facts and holds no word of a fact that is not.
 *      The AI input itself is not visible over HTTP: this layer proves the effect (what the draft and its evidence snapshot contain).
 *
 * Test name -> requirement / test ID
 *   "M5-AC62 contract: ..."          AC62  PRD 7.7
 *   "M5-AC62 unit: citableFacts ..." AC62  decision 3 (skipped until the export exists)
 *   "M5-AC62 live: ..."              AC62  decision 3, 7
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DraftFact } from "../../lib/contracts/draft";
import type { Finding } from "../../lib/contracts/research";
import * as scoring from "../../lib/research/scoring";
import { announceSkip, appBase, live } from "../support/env";
import { createHarness, type Harness } from "../support/supabase";
import { ALL_KEYS, generateDraft, m5SkipReason, makeM5World, seedScenario, type M5World } from "../support/m5";
import { KEY_BY_CITABLE, daysAgo, prdFacts, type FactKey } from "../fixtures/drafts";

const skip = m5SkipReason(true);
announceSkip("M5-AC62 live", skip);

type CitableFactsFn = (findings: Finding[], today: string, freshnessMonths: number) => Finding[];
const citableFacts = (scoring as unknown as { citableFacts?: CitableFactsFn }).citableFacts;
const today = () => new Date().toISOString().slice(0, 10);
const asFinding = (key: string, f: ReturnType<typeof prdFacts>[FactKey]): Finding => ({ id: `f_${key}`, claim: f.claim, label: f.label, ...(f.field ? { field: f.field } : {}), ...(f.source_url ? { source_url: f.source_url } : {}), ...(f.retrieved_at ? { retrieved_at: f.retrieved_at } : {}), ...(f.published_on ? { published_on: f.published_on } : {}), ...(f.snippet ? { snippet: f.snippet } : {}), ...(f.signal_type ? { signal_type: f.signal_type } : {}) });

describe("M5-AC62 contract: only citable facts can be given to the AI", () => {
  const base = { id: "f1", claim: "Opened a Leeds warehouse", snippet: "our new Leeds warehouse opens in October", source_url: "https://northwind.example/news", retrieved_at: new Date().toISOString() };

  it("M5-AC62 contract: VERIFIED_SOURCE and REGISTRY are accepted", () => {
    for (const label of ["VERIFIED_SOURCE", "REGISTRY"]) expect(DraftFact.safeParse({ ...base, label }).success, label).toBe(true);
  });
  it("M5-AC62 contract: an AI guess, a user-supplied value, a stale fact and a conflicting fact are refused", () => {
    for (const label of ["AI_HYPOTHESIS", "USER_SUPPLIED", "STALE", "CONFLICTING"]) expect(DraftFact.safeParse({ ...base, label }).success, label).toBe(false);
  });
});

describe.skipIf(!citableFacts)("M5-AC62 unit: citableFacts (lib/research/scoring.ts)", () => {
  const facts = prdFacts();
  const keys = Object.keys(facts) as FactKey[];
  const findings = (extra: Finding[] = []): Finding[] => [...keys.map((k) => asFinding(k, facts[k])), ...extra];

  it("M5-AC62 unit: citableFacts returns exactly the verified, fresh facts that are not in a conflict", () => {
    const ids = citableFacts!(findings(), today(), 12).map((f) => f.id).sort();
    expect(ids).toEqual(keys.filter((k) => KEY_BY_CITABLE[k]).map((k) => `f_${k}`).sort());
  });
  it("M5-AC62 unit: the freshness limit is by published_on: inside the window is kept, outside is dropped", () => {
    const mk = (id: string, days: number): Finding => ({ ...asFinding(id, facts.leeds), id, published_on: daysAgo(days) });
    const ids = citableFacts!([mk("inside", 330), mk("outside", 400)], today(), 12).map((f) => f.id);
    expect(ids).toContain("inside");
    expect(ids).not.toContain("outside");
    expect(citableFacts!([mk("a", 100)], today(), 3).map((f) => f.id), "a shorter ICP limit drops the same fact").toEqual([]);
  });
  it("M5-AC62 unit: two verified facts that disagree on a resolution field are both left out", () => {
    const a: Finding = { ...asFinding("va", facts.leeds), id: "va", claim: "Has 120 employees", field: "employee_count", signal_type: undefined, published_on: undefined };
    const b: Finding = { ...a, id: "vb", claim: "Has 300 employees" };
    const ids = citableFacts!([a, b, asFinding("ok", facts.careers)], today(), 12).map((f) => f.id);
    expect(ids).toEqual(["f_ok"]); // `asFinding` prefixes every id with "f_"
  });
});

describe.skipIf(!!skip)("M5-AC62 live: a company with one of every kind of fact", () => {
  let h: Harness;
  let w: M5World;
  let ids: Partial<Record<FactKey, string>>;
  let companyId: string;

  beforeAll(async () => {
    h = createHarness(live!, { appBase });
    w = await makeM5World(h, "m5ac62");
    const s = await seedScenario(w, { keys: ALL_KEYS });
    ids = s.ids;
    companyId = s.companyId;
  }, 300_000);
  afterAll(async () => { await h?.cleanup(); }, 120_000);

  it("M5-AC62 live: the draft cites only citable facts and its evidence snapshot holds no other fact", async () => {
    const view = await generateDraft(w.admin, companyId);
    expect(view.state).toBe("DRAFT_READY");
    const citable = new Set(ALL_KEYS.filter((k) => KEY_BY_CITABLE[k]).map((k) => ids[k]!));
    const notCitable = ALL_KEYS.filter((k) => !KEY_BY_CITABLE[k]).map((k) => ids[k]!);
    const cited = view.segments.flatMap((s) => s.fact_ids);
    expect(cited.length, "the draft cites at least one fact").toBeGreaterThan(0);
    for (const id of cited) expect(citable.has(id), `cited id ${id} is a citable fact`).toBe(true);
    const evidenceIds = view.segments.flatMap((s) => s.evidence.map((e) => e.fact_id));
    for (const id of evidenceIds) expect(notCitable, "the evidence holds no fact that is not citable").not.toContain(id);
    for (const e of view.segments.flatMap((s) => s.evidence)) expect(["VERIFIED_SOURCE", "REGISTRY"], `evidence label ${e.label}`).toContain(e.label);
  }, 240_000);

  it("M5-AC62 live: no word of an AI guess, a user value, a stale or a conflicting fact is in the draft", async () => {
    const facts = prdFacts();
    const view = await generateDraft(w.admin, (await seedScenario(w, { keys: ALL_KEYS })).companyId);
    const text = JSON.stringify(view).toLowerCase();
    for (const k of ["hypothesis", "staleLabel", "oldDated", "conflictA", "conflictB"] as FactKey[]) {
      expect(text, `the ${k} fact never reaches the draft`).not.toContain(facts[k].claim.toLowerCase());
    }
    expect(text, "the Midlands news is stale").not.toContain("midlands");
    expect(text, "the Bristol depot is older than the freshness limit").not.toContain("bristol");
    expect(text, "the 300 employees fact is in an open conflict").not.toContain("300 employees");
    expect(text, "the AI guess about late deliveries").not.toContain("late deliveries");
  }, 240_000);
});
