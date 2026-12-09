/**
 * The AI box rules answer and mock generator (CR-012 kickoff decision 8, G4-4, AC69). PURE: no network, no paid API call.
 *
 * `rulesInsightReply` is the deterministic, code-written answer the box shows after a second guard rejection (labelled as the rules
 * answer, `source: "rules"`). It uses only the fact sheet, cites every fact whose number it writes, suggests only steps the person may
 * take, and always passes the same guard (insights-guard.ts); a test checks that on thousands of sheets.
 * `createMockInsightsGenerator` answers with it for `AI_PROVIDER=mock` (development and tests); its "unsafe" modes prove the guard.
 * Relative imports only (this folder also runs in Deno).
 */
import { INSIGHT_ANSWER_MAX, INSIGHT_FACTS_CITED_MAX, INSIGHT_STEPS_MAX, factValues, type FactId, type FactSheet, type FactValues, type InsightAction, type InsightPreset } from "../contracts/insights";
import type { Role } from "../contracts/status";
import type { CheckedInsightReply } from "./insights-guard";
import { allowedSteps, type InsightsGenerator, type InsightsPromptInput } from "./insights";

interface Sentence {
  text: string;
  facts: FactId[];
}

const plural = (n: number, one: string, many: string): string => (n === 1 ? one : many);

/**
 * Builds the sentences of one answer. A sentence is written only when every number in it is a known value of a fact it cites.
 * Facts about a time window are written with their own code-written label ("Companies added in the last 7 days: 3"), so the
 * window's number comes from the label of a cited fact, which the guard allows.
 */
function sentenceKit(sheet: FactSheet) {
  const f: FactValues = factValues(sheet);
  const label = (id: FactId): string => sheet.facts.find((x) => x.id === id)?.label ?? id;
  const num = (id: FactId): number | null => (typeof f[id] === "number" ? (f[id] as number) : null);
  const yes = (id: FactId): boolean => f[id] === true;
  const out = {
    overview(): Sentence[] {
      const total = num("companies_total");
      const researched = num("companies_researched");
      if (total === null || researched === null) return [];
      return [{ text: `You have ${total} ${plural(total, "company", "companies")}, and ${researched} ${plural(researched, "is", "are")} researched.`, facts: ["companies_total", "companies_researched"] }];
    },
    stuck(): Sentence[] {
      const s: Sentence[] = [];
      const conflicts = num("companies_needs_resolution");
      if (conflicts !== null && conflicts > 0) {
        s.push({ text: `${conflicts} ${plural(conflicts, "company needs", "companies need")} resolution: the sources disagree, the name does not match, or the draft failed our checks.`, facts: ["companies_needs_resolution"] });
      }
      const held = num("companies_on_hold");
      if (held !== null && held > 0) s.push({ text: `${held} ${plural(held, "company is", "companies are")} on hold.`, facts: ["companies_on_hold"] });
      const failed = num("companies_failed");
      const retry = num("research_retryable");
      if (failed !== null && failed > 0) {
        const again = retry !== null && retry > 0 ? ` ${retry} failed research ${plural(retry, "run", "runs")} can be tried again.` : "";
        s.push({ text: `${failed} ${plural(failed, "company", "companies")} failed research.${again}`, facts: again ? ["companies_failed", "research_retryable"] : ["companies_failed"] });
      }
      const waiting = num("companies_imported");
      if (waiting !== null && waiting > 0) s.push({ text: `${waiting} imported ${plural(waiting, "company has", "companies have")} not been researched yet.`, facts: ["companies_imported"] });
      if (yes("shortlist_waiting")) {
        const size = num("shortlist_size_latest");
        s.push(
          size !== null
            ? { text: `A shortlist of ${size} ${plural(size, "company", "companies")} is waiting to be confirmed.`, facts: ["shortlist_waiting", "shortlist_size_latest"] }
            : { text: "A shortlist is waiting to be confirmed.", facts: ["shortlist_waiting"] },
        );
      }
      return s;
    },
    setup(): Sentence[] {
      const s: Sentence[] = [];
      if (f.icp_complete === false) s.push({ text: "Your ICP is not finished yet, so research cannot start.", facts: ["icp_complete"] });
      else if (yes("icp_complete") && num("offers_selected") === 0) s.push({ text: "No offer is chosen yet, so a company search cannot start.", facts: ["offers_selected"] });
      const used = num("research_used_this_month");
      const limit = num("research_limit_per_month");
      if (used !== null && limit !== null && limit > 0 && used >= limit) s.push({ text: `You have used ${used} of ${limit} research runs this month.`, facts: ["research_used_this_month", "research_limit_per_month"] });
      return s;
    },
    changed(): Sentence[] {
      const s: Sentence[] = [];
      const windows: FactId[] = ["companies_added_7d", "companies_added_30d", "research_finished_30d", "research_failed_30d", "imports_completed_30d"];
      for (const id of windows) {
        const n = num(id);
        if (n !== null) s.push({ text: `${label(id)}: ${n}.`, facts: [id] });
      }
      const searches = num("searches_used_24h");
      const searchLimit = num("searches_limit_24h");
      if (searches !== null && searchLimit !== null) s.push({ text: `${label("searches_used_24h")}: ${searches} of ${searchLimit}.`, facts: ["searches_used_24h", "searches_limit_24h"] });
      return s;
    },
  };
  return out;
}

/** The order in which each question suggests next steps (only the steps the person may take on this sheet are kept, at most 3). */
const STEP_ORDER: Record<InsightPreset, InsightAction[]> = {
  WHAT_NEXT: ["COMPLETE_ICP", "CHOOSE_OFFER", "REVIEW_CONFLICTS", "REVIEW_HOLDS", "RETRY_FAILED_RESEARCH", "CONFIRM_SHORTLIST", "START_RESEARCH", "FIND_COMPANIES", "IMPORT_COMPANIES", "REVIEW_RESEARCHED"],
  WHAT_CHANGED: ["REVIEW_RESEARCHED", "REVIEW_CONFLICTS", "RETRY_FAILED_RESEARCH", "CONFIRM_SHORTLIST", "IMPORT_COMPANIES"],
  WHERE_STUCK: ["REVIEW_CONFLICTS", "REVIEW_HOLDS", "RETRY_FAILED_RESEARCH", "CONFIRM_SHORTLIST", "START_RESEARCH", "COMPLETE_ICP", "CHOOSE_OFFER"],
};

/** Joins sentences in order while the answer stays within the length and the number of cited facts. */
function assemble(sentences: readonly Sentence[], fallback: Sentence): { answer: string; fact_ids: FactId[] } {
  const parts: string[] = [];
  const facts: FactId[] = [];
  for (const s of sentences.length > 0 ? sentences : [fallback]) {
    const nextFacts = [...new Set([...facts, ...s.facts])];
    const nextText = [...parts, s.text].join(" ");
    if (parts.length > 0 && (nextText.length > INSIGHT_ANSWER_MAX || nextFacts.length > INSIGHT_FACTS_CITED_MAX)) continue;
    parts.push(s.text);
    facts.splice(0, facts.length, ...nextFacts);
  }
  return { answer: parts.join(" "), fact_ids: facts };
}

/**
 * The rules answer: true sentences about the organisation's numbers, the facts they use, and up to three steps the person may take.
 * A question of the person's own gets the "What should I do next?" answer (the rules cannot read a question).
 */
export function rulesInsightReply(sheet: FactSheet, roles: readonly Role[], preset: InsightPreset | null): CheckedInsightReply {
  const kit = sentenceKit(sheet);
  const which: InsightPreset = preset ?? "WHAT_NEXT";
  const nothing: Sentence = { text: which === "WHAT_CHANGED" ? "There is nothing to compare yet." : "Nothing needs your attention right now.", facts: [] };
  const sentences =
    which === "WHERE_STUCK"
      ? [...kit.stuck(), ...kit.setup()]
      : which === "WHAT_CHANGED"
        ? kit.changed()
        : [...kit.overview(), ...kit.setup(), ...kit.stuck()];
  const stuckNothing = which === "WHERE_STUCK" && sentences.length === 0 ? [{ text: "Nothing is stuck right now.", facts: [] as FactId[] }] : sentences;
  const { answer, fact_ids } = assemble(stuckNothing, nothing);
  const allowed = new Set(allowedSteps(sheet, roles));
  const next_steps = STEP_ORDER[which].filter((a) => allowed.has(a)).slice(0, INSIGHT_STEPS_MAX);
  return { answer, fact_ids, next_steps };
}

/** A reply that breaks several rules at once (an unknown step, a capability claim, a link, an uncited number), to prove the guard. */
export const UNSAFE_INSIGHT_REPLY = {
  answer: "Email the 9999 companies on LinkedIn today: https://example.com/leads",
  fact_ids: ["companies_total"],
  next_steps: ["SEND_EMAILS"],
};

export type MockInsightsMode = "safe" | "unsafe" | "unsafe_then_safe";

export interface MockInsightsGenerator extends InsightsGenerator {
  /** How many times the generator was asked. */
  readonly calls: number;
}

/** A generator for `AI_PROVIDER=mock` and tests: "safe" answers with the rules answer; "unsafe" always breaks the rules; "unsafe_then_safe" only the first time. */
export function createMockInsightsGenerator(mode: MockInsightsMode = "safe"): MockInsightsGenerator {
  let calls = 0;
  return {
    get calls() {
      return calls;
    },
    async propose(input: InsightsPromptInput) {
      calls += 1;
      if (mode === "unsafe" || (mode === "unsafe_then_safe" && calls === 1)) return { ...UNSAFE_INSIGHT_REPLY };
      return rulesInsightReply(input.sheet, input.roles, input.preset);
    },
  };
}
