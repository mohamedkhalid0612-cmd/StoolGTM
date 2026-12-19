/**
 * Scoring (Milestone 4, PRD v2.2 FR-SCR-1..5, FR-PRV-3, FR-PRV-4; kickoff decisions 1 and 2). PLAIN CODE, NOT AI.
 *
 * `computeScore(input)` is pure and portable: relative imports only, no network, no clock (today is injected), no Node or Deno APIs.
 * The backend imports the same function to score again after a reviewer resolved a conflict.
 *
 * Rules (exact, the QA fixtures and the UI depend on them):
 *  - Usable fact = label VERIFIED_SOURCE or REGISTRY, not STALE, not CONFLICTING (a rejected fact is simply not passed in).
 *    USER_SUPPLIED facts can decide a criterion but do NOT count toward the 2 usable verified facts.
 *    AI_HYPOTHESIS, STALE and CONFLICTING never decide a criterion and are never cited by a fact ID.
 *  - STALE: published_on older than the ICP freshness months (`isStale`). A finding with no date is not stale.
 *  - Conflicts: two usable facts of one field with different values become CONFLICTING (`markConflicts`).
 *    Two CONFLICTING facts on employee_count, industry or company_name that nobody resolved -> NEEDS_RESOLUTION, no score.
 *  - Fewer than 2 usable verified facts -> NO_EVIDENCE, no score.
 *  - C1_industry, C2_size always; C3_expansion and C4_hiring only when the ICP lists that signal.
 *  - UNKNOWN is never NOT_MET. The absence of a signal is never NOT_MET.
 *  - Explanations are one plain sentence built from fixed words and the user's own ICP terms, never from page text.
 *
 * Re-scoring after a resolution: pass the chosen finding with its restored label (VERIFIED_SOURCE or USER_SUPPLIED) and leave the
 * rejected finding out (or leave it CONFLICTING: one CONFLICTING fact alone is not an open conflict and never decides anything).
 */
import { isContactField } from "./contact-details";
import type { Finding } from "../contracts/research";
import type { ScoringInput, ScoringOutcome } from "../contracts/evidence";
import type { CriterionResult } from "../contracts/status";
import { factValue, isStale, markConflicts, parseEmployeeRange } from "./verify";

/** Fields a criterion needs, plus the company name (AC18). An open conflict on one of them stops scoring. */
export const RESOLUTION_FIELDS = ["employee_count", "industry", "company_name"] as const;

const FIELD_WORDS: Record<string, string> = {
  employee_count: "the number of employees",
  industry: "the industry",
  company_name: "the company name",
};

type Criterion = NonNullable<ScoringOutcome["score"]>["criteria"][number];

const isUsable = (f: Finding): boolean => (f.label === "VERIFIED_SOURCE" || f.label === "REGISTRY") && !isContactField(f.field); // contact details are not facts for the score
const lower = (s: string): string => s.toLowerCase();
/** Whole-word match, so a short term such as "AI" does not match "email" or "maintain" (M4 audit 2026-11-25). */
const mentions = (text: string, term: string): boolean => {
  const t = lower(term.trim());
  if (t === "") return false;
  return new RegExp(`(?<![a-z0-9])${t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![a-z0-9])`).test(lower(text));
};

const NEGATION = /\b(not|no|never|don't|doesn't|do not|does not|without|except|excluding|exclude|avoid|avoids|unlike|non)\b[^.;\n]{0,40}$/;

/** Like `mentions`, but a mention that comes after a negation in the same sentence ("we do not work with gambling") does not count (M4 audit, M4-I13). */
export function mentionsAffirmed(text: string, term: string): boolean {
  const t = lower(term.trim());
  if (t === "") return false;
  const re = new RegExp(`(?<![a-z0-9])${t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![a-z0-9])`, "g");
  const l = lower(text);
  for (const m of l.matchAll(re)) {
    const before = l.slice(Math.max(0, (m.index ?? 0) - 60), m.index ?? 0);
    if (!NEGATION.test(before)) return true;
  }
  return false;
}

/** Applies the freshness rule: a dated VERIFIED_SOURCE or REGISTRY fact older than the limit is STALE. */
function applyFreshness(findings: Finding[], today: Date, months: number): Finding[] {
  return findings.map((f) =>
    isUsable(f) && f.published_on && isStale(f.published_on, today, months) ? { ...f, label: "STALE" as const } : f,
  );
}

/** Fields with two or more CONFLICTING findings that a criterion (or the company identity) depends on. */
function openConflicts(findings: Finding[]): string[] {
  const counts = new Map<string, number>();
  for (const f of findings) if (f.label === "CONFLICTING" && f.field) counts.set(f.field, (counts.get(f.field) ?? 0) + 1);
  return [...counts.entries()].filter(([field, n]) => n >= 2 && (RESOLUTION_FIELDS as readonly string[]).includes(field)).map(([field]) => field);
}

function industryCriterion(input: ScoringInput, usable: Finding[]): Criterion {
  const { industries, exclusions } = input.icp;
  const industryFacts = usable.filter((f) => f.field === "industry");
  const websiteFacts = usable.filter((f) => f.signal_type === "website" && f.field !== "industry");
  const text = (f: Finding): string => `${f.claim} ${f.snippet ?? ""}`;

  const excluded = [...industryFacts, ...websiteFacts].filter((f) => exclusions.some((x) => mentionsAffirmed(text(f), x)));
  if (excluded.length > 0) {
    const term = exclusions.find((x) => excluded.some((f) => mentionsAffirmed(text(f), x))) ?? "";
    return {
      id: "C1_industry",
      result: "NOT_MET",
      fact_ids: excluded.map((f) => f.id),
      explanation: `The company is in an area you excluded ("${term}").`,
      basis: "VERIFIED_SOURCE",
    };
  }
  const matching = [...industryFacts, ...websiteFacts].filter((f) => industries.some((i) => mentions(text(f), i)));
  if (matching.length > 0) {
    const term = industries.find((i) => matching.some((f) => mentions(text(f), i))) ?? "";
    return {
      id: "C1_industry",
      result: "MET",
      fact_ids: matching.map((f) => f.id),
      explanation: `The industry matches your ICP: "${term}" is named in a verified source.`,
      basis: "VERIFIED_SOURCE",
    };
  }
  if (industryFacts.length > 0) {
    return {
      id: "C1_industry",
      result: "NOT_MET",
      fact_ids: industryFacts.map((f) => f.id),
      explanation: "A verified source names the company's industry and it is not one of the industries in your ICP.",
      basis: "VERIFIED_SOURCE",
    };
  }
  return {
    id: "C1_industry",
    result: "UNKNOWN",
    fact_ids: [],
    explanation: "No verified source states the company's industry, so this is unknown (not a miss).",
    basis: "NONE",
  };
}

const rangeText = (min: number, max: number): string => `${min} to ${max}`;

/** Result of one employee range against the ICP range: MET inside, NOT_MET outside, UNKNOWN when it straddles a limit. */
function sizeResult(r: { lo: number; hi: number }, min: number, max: number): CriterionResult {
  if (r.lo >= min && r.hi <= max) return "MET";
  if (r.hi < min || r.lo > max) return "NOT_MET";
  return "UNKNOWN";
}

const describeCount = (r: { lo: number; hi: number }): string => (r.lo === r.hi ? `${r.lo}` : `${r.lo} to ${r.hi}`);

function sizeCriterion(input: ScoringInput, usable: Finding[], all: Finding[], min: number, max: number): Criterion {
  const verified = usable
    .filter((f) => f.field === "employee_count")
    .map((f) => ({ f, r: parseEmployeeRange(f.claim) }))
    .filter((x): x is { f: Finding; r: { lo: number; hi: number } } => x.r !== null);
  const userFinding = all.find((f) => f.label === "USER_SUPPLIED" && f.field === "employee_count");
  const userRange = (userFinding ? parseEmployeeRange(userFinding.claim) : null) ?? (input.company.employees !== null ? { lo: input.company.employees, hi: input.company.employees } : null);

  if (verified.length > 0) {
    const { r } = verified[0];
    const result = sizeResult(r, min, max);
    const ids = verified.map((x) => x.f.id);
    let explanation: string;
    if (result === "UNKNOWN") {
      explanation = `A verified source gives ${describeCount(r)} employees, which straddles your ${rangeText(min, max)} range, so this is unknown.`;
    } else {
      const inside = result === "MET";
      explanation = `A verified source gives ${describeCount(r)} employees, ${inside ? "inside" : "outside"} your ${rangeText(min, max)} range.`;
      if (userRange) {
        const agrees = sizeResult(userRange, min, max) === result;
        explanation += agrees ? " This matches the number in your file." : ` Your file says ${describeCount(userRange)}, which gives a different answer.`;
      }
    }
    return { id: "C2_size", result, fact_ids: ids, explanation, basis: "VERIFIED_SOURCE" };
  }
  if (userRange) {
    const result = sizeResult(userRange, min, max);
    const explanation =
      result === "UNKNOWN"
        ? `Your file gives ${describeCount(userRange)} employees, which straddles your ${rangeText(min, max)} range, so this is unknown.`
        : `Your file says ${describeCount(userRange)} employees, ${result === "MET" ? "inside" : "outside"} your ${rangeText(min, max)} range (from your file, not verified).`;
    return { id: "C2_size", result, fact_ids: userFinding ? [userFinding.id] : [], explanation, basis: "USER_SUPPLIED" };
  }
  return {
    id: "C2_size",
    result: "UNKNOWN",
    fact_ids: [],
    explanation: "No employee count was found in a verified source and your file has none, so this is unknown.",
    basis: "NONE",
  };
}

function signalCriterion(id: "C3_expansion" | "C4_hiring", signal: "expansion" | "hiring", usable: Finding[], all: Finding[], months: number): Criterion {
  const word = signal === "expansion" ? "expansion" : "hiring";
  const hits = usable.filter((f) => f.signal_type === signal);
  if (hits.length > 0) {
    return { id, result: "MET", fact_ids: hits.map((f) => f.id), explanation: `A recent verified source shows ${word}.`, basis: "VERIFIED_SOURCE" };
  }
  const old = all.some((f) => f.label === "STALE" && f.signal_type === signal);
  const guess = all.some((f) => f.label === "AI_HYPOTHESIS" && f.signal_type === signal);
  const why = old
    ? `Only older news about ${word} was found (older than your ${months}-month limit), so this is unknown.`
    : guess
      ? `Only an AI guess about ${word} exists and it is not verified, so this is unknown.`
      : `No verified source shows ${word}; that is unknown, not a miss.`;
  return { id, result: "UNKNOWN", fact_ids: [], explanation: why, basis: "NONE" };
}

/**
 * How many usable verified facts these findings give: the SAME count `computeScore` uses for the "fewer than 2" rule
 * (freshness applied, conflicts marked, contact details excluded). `today` is a calendar day, `YYYY-MM-DD`.
 * Used by the research pipeline to decide whether the llms.txt fallback is needed (CR-013); it changes no scoring rule.
 */
export function countUsableFacts(findings: Finding[], today: string, freshnessMonths: number): number {
  const day = new Date(`${today}T00:00:00Z`);
  return markConflicts(applyFreshness(findings, day, freshnessMonths), factValue).filter(isUsable).length;
}

/**
 * The facts a draft may cite (M5, kickoff decision 3): exactly the findings that `computeScore` counts as usable. Label VERIFIED_SOURCE or
 * REGISTRY only, not STALE (a dated fact older than the ICP freshness limit, by `published_on`), not CONFLICTING (two usable facts of one field with
 * different values, so neither side is cited), and never a contact detail. A hypothesis, a USER_SUPPLIED value, a stale fact and a conflicting fact
 * are never returned. The facts come back unchanged and in their original order (an excluded fact is simply left out); the draft job's caller
 * still caps the list and maps each fact to the contract's `DraftFact`. `today` is a calendar day, `YYYY-MM-DD`.
 * This changes no scoring rule: it is the same filter as `countUsableFacts`, so `citableFacts(...).length === countUsableFacts(...)`.
 */
export function citableFacts(findings: Finding[], today: string, freshnessMonths: number): Finding[] {
  const day = new Date(`${today}T00:00:00Z`);
  return markConflicts(applyFreshness(findings, day, freshnessMonths), factValue).filter(isUsable);
}

export function computeScore(input: ScoringInput): ScoringOutcome {
  const today = new Date(`${input.today}T00:00:00Z`);
  const findings = markConflicts(applyFreshness(input.findings, today, input.icp.freshness_months), factValue);
  const usable = findings.filter(isUsable);

  // CR-005: an ICP without a size rule has no C2_size criterion, so a disagreement about employee counts cannot block scoring.
  const hasSize = input.icp.employees_min !== undefined && input.icp.employees_max !== undefined;
  const conflicts = openConflicts(findings).filter((f) => f !== "employee_count" || hasSize);
  if (conflicts.length > 0) {
    const what = conflicts.map((f) => FIELD_WORDS[f] ?? f).join(" and ");
    return {
      status: "NEEDS_RESOLUTION",
      score: null,
      reason: `Two sources disagree about ${what}. A reviewer needs to pick the one that is right before this company can be scored.`,
      usable_facts: usable.length,
      findings,
    };
  }

  if (usable.length < 2) {
    const stale = findings.filter((f) => f.label === "STALE").length;
    return {
      status: "NO_EVIDENCE",
      score: null,
      reason: `Fewer than 2 usable verified facts were found (${usable.length}), so there is nothing to score.${stale > 0 ? ` ${stale} older fact${stale === 1 ? " is" : "s are"} kept but not used.` : ""}`,
      usable_facts: usable.length,
      findings,
    };
  }

  const criteria: Criterion[] = [industryCriterion(input, usable)];
  if (hasSize) criteria.push(sizeCriterion(input, usable, findings, input.icp.employees_min as number, input.icp.employees_max as number));
  if (input.icp.signals.includes("expansion")) criteria.push(signalCriterion("C3_expansion", "expansion", usable, findings, input.icp.freshness_months));
  if (input.icp.signals.includes("hiring")) criteria.push(signalCriterion("C4_hiring", "hiring", usable, findings, input.icp.freshness_months));

  const count = (r: CriterionResult): number => criteria.filter((c) => c.result === r).length;
  return {
    status: "SCORED",
    score: {
      company_id: input.company_id,
      icp_version: input.icp_version,
      criteria,
      summary: { met: count("MET"), not_met: count("NOT_MET"), unknown: count("UNKNOWN") },
    },
    reason: null,
    usable_facts: usable.length,
    findings,
  };
}
