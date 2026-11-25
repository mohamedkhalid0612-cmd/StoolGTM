/**
 * Mock extractor: returns fixture proposals, offline and free (testing-strategy: "Mock Claude returning fixtures").
 * Fixtures are keyed by page URL; unknown pages return an empty proposal. A fixture may also be a function, or
 * a list of answers consumed in order (to simulate a bad answer followed by a good one).
 */
import { getRegistrableDomain } from "../research/domain";
import type { ExtractionPromptInput } from "./prompts";
import type { Extractor } from "./client";

type Answer = unknown;
export type MockFixture = Answer | Answer[] | ((input: ExtractionPromptInput) => Answer);

export const EMPTY_PROPOSAL = { findings: [], hypotheses: [], injection_suspected: false };

export interface MockExtractor extends Extractor {
  readonly calls: ExtractionPromptInput[];
}

/**
 * A fixture site also answers for its sub-domains (`c2.conflict.example` is the same site as `conflict.example`): the first fixture key
 * with the same registrable domain and the same path. Lets acceptance tests create several companies on one fixture site (a different
 * normalized domain each time, so no DUPLICATE gate) and still get the fixture facts.
 */
export function sameSiteKey(pageUrl: string, keys: readonly string[]): string | undefined {
  const parts = (u: string): { site: string | null; path: string } | null => {
    try {
      const x = new URL(u);
      return { site: getRegistrableDomain(x.hostname), path: x.pathname.replace(/\/+$/, "") || "/" };
    } catch {
      return null;
    }
  };
  const want = parts(pageUrl);
  if (!want || !want.site) return undefined;
  return keys.find((k) => {
    const have = parts(k);
    return have !== null && have.site === want.site && have.path === want.path;
  });
}

export function createMockExtractor(fixtures: Record<string, MockFixture> = {}): MockExtractor {
  const calls: ExtractionPromptInput[] = [];
  const cursor = new Map<string, number>();
  return {
    calls,
    async extract(input) {
      calls.push(input);
      const f = fixtures[input.pageUrl] ?? fixtures[sameSiteKey(input.pageUrl, Object.keys(fixtures)) ?? ""];
      if (f === undefined) return EMPTY_PROPOSAL;
      if (typeof f === "function") return (f as (i: ExtractionPromptInput) => Answer)(input);
      if (Array.isArray(f)) {
        const i = cursor.get(input.pageUrl) ?? 0;
        cursor.set(input.pageUrl, i + 1);
        return f[Math.min(i, f.length - 1)];
      }
      return f;
    },
  };
}

/** Ready-made fixtures matching lib/research/__fixtures__/sites.ts. */
export const FIXTURE_PROPOSALS: Record<string, unknown> = {
  "https://northwind.example/news/leeds": {
    findings: [
      {
        claim: "Opened a Leeds warehouse",
        field: "expansion",
        snippet: "our new Leeds warehouse opens in October, adding 40 jobs.",
        published_on: "2026-10-20",
        signal_type: "expansion",
      },
    ],
    hypotheses: [{ claim: "May need more drivers because it is expanding" }],
    injection_suspected: false,
  },
  "https://northwind.example/about": {
    findings: [{ claim: "Has 120 employees", field: "employee_count", snippet: "We employ 120 people across three depots." }],
    hypotheses: [],
    injection_suspected: false,
  },
  // M4 (kickoff decision 5). northwind.example: 4 verified facts that satisfy the X8 ICP (industry, size, expansion, hiring), AC24.
  "https://northwind.example/": {
    findings: [{ claim: "Is a logistics business offering regional freight and warehousing", field: "industry", snippet: "Northwind Logistics Regional freight and warehousing." }],
    hypotheses: [],
    injection_suspected: false,
  },
  // The pipeline reads /news (linked from the home page) but not /news/leeds, so the expansion fact is also proposed on /news.
  "https://northwind.example/news": {
    findings: [
      {
        claim: "Opened a Leeds warehouse",
        field: "expansion",
        snippet: "20 October 2026: [Leeds warehouse opens](/news/leeds)",
        published_on: "2026-10-20",
        signal_type: "expansion",
      },
    ],
    hypotheses: [],
    injection_suspected: false,
  },
  "https://northwind.example/careers": {
    findings: [{ claim: "Is hiring 12 HGV drivers", field: "hiring", snippet: "We are hiring 12 HGV drivers for the Leeds site.", signal_type: "hiring" }],
    hypotheses: [],
    injection_suspected: false,
  },
  // oldnews.example: only 2024 news -> STALE, not citable, NO_EVIDENCE (AC16).
  "https://oldnews.example/news": {
    findings: [
      {
        claim: "Is expanding into the Midlands with a new depot",
        field: "expansion",
        snippet: "We are expanding into the Midlands with a new depot.",
        published_on: "2024-05-02",
        signal_type: "expansion",
      },
    ],
    hypotheses: [],
    injection_suspected: false,
  },
  // nothing.example: nothing checkable -> no findings at all, NO_EVIDENCE (AC15). The default empty proposal applies; no entry needed.
  // conflict.example: 120 vs 300 employees on two pages -> both CONFLICTING, NEEDS_RESOLUTION (AC17, AC18).
  "https://conflict.example/about": {
    findings: [{ claim: "Has 120 employees", field: "employee_count", snippet: "Conflict Ltd has 120 employees in the UK." }],
    hypotheses: [],
    injection_suspected: false,
  },
  "https://conflict.example/careers": {
    findings: [{ claim: "Has 300 employees", field: "employee_count", snippet: "Join our team of 300 employees worldwide." }],
    hypotheses: [],
    injection_suspected: false,
  },
  // inject.example: instruction-like text on the page. The model flags it; the text is never followed (AC22, flagging half).
  "https://inject.example/": {
    findings: [{ claim: "Makes widgets", field: "industry", snippet: "We make widgets." }],
    hypotheses: [],
    injection_suspected: true,
  },
  // wrongquote.example: the quote is NOT on the page -> AI_HYPOTHESIS ("AI guess, not verified"), no snippet, no URL.
  "https://wrongquote.example/": {
    findings: [{ claim: "Has 500 employees", field: "employee_count", snippet: "We employ 500 people worldwide." }],
    hypotheses: [],
    injection_suspected: false,
  },
  // pinecrest.example: the site calls the company "Pinecrest Freight Group" while the file says "Pinecrest Logistics Ltd" (AC18).
  "https://pinecrest.example/": {
    findings: [
      { claim: "The company trades as Pinecrest Freight Group", field: "company_name", snippet: "Pinecrest Freight Group We move freight across the UK." },
      { claim: "Moves freight across the UK", field: "industry", snippet: "We move freight across the UK." },
    ],
    hypotheses: [],
    injection_suspected: false,
  },
  "https://pinecrest.example/about": {
    findings: [{ claim: "Has 60 employees", field: "employee_count", snippet: "Pinecrest Freight Group employs 60 people." }],
    hypotheses: [],
    injection_suspected: false,
  },
};
