/**
 * Mock extractor: returns fixture proposals, offline and free (testing-strategy: "Mock Claude returning fixtures").
 * Fixtures are keyed by page URL; unknown pages return an empty proposal. A fixture may also be a function, or
 * a list of answers consumed in order (to simulate a bad answer followed by a good one).
 */
import type { ExtractionPromptInput } from "./prompts";
import type { Extractor } from "./client";

type Answer = unknown;
export type MockFixture = Answer | Answer[] | ((input: ExtractionPromptInput) => Answer);

export const EMPTY_PROPOSAL = { findings: [], hypotheses: [], injection_suspected: false };

export interface MockExtractor extends Extractor {
  readonly calls: ExtractionPromptInput[];
}

export function createMockExtractor(fixtures: Record<string, MockFixture> = {}): MockExtractor {
  const calls: ExtractionPromptInput[] = [];
  const cursor = new Map<string, number>();
  return {
    calls,
    async extract(input) {
      calls.push(input);
      const f = fixtures[input.pageUrl];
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
};
