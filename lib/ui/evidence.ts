/**
 * Evidence screen logic that does not depend on React (M4): plain-English names for the criteria, the score summary line,
 * which findings form an open conflict, who may resolve it, and the "waiting for Claude Code" check. Owner: WS-FE.
 *
 * Honesty rules: an AI guess is never a fact, a stale or conflicting fact stays visible but is never citable, UNKNOWN is never
 * shown as "not met", and an email is never called verified (this module never touches contacts).
 */
import type { FindingView, ScoreResult } from "@/lib/contracts/evidence";
import type { RunDetail } from "@/lib/contracts/run";
import type { CriterionResult, Role } from "@/lib/contracts/status";
import type { Swatch } from "./chart-palette";

const CRITERION_NAMES: Record<string, { name: string; question: string }> = {
  C1_industry: { name: "Industry", question: "Is the company in one of your target industries?" },
  C2_size: { name: "Company size", question: "Is the company inside your employee range?" },
  C3_expansion: { name: "Expansion signal", question: "Is there recent news of the company expanding?" },
  C4_hiring: { name: "Hiring signal", question: "Is the company hiring right now?" },
};

/** Plain name for a criterion id. An id this screen does not know is made readable instead of shown raw. */
export function criterionName(id: string): string {
  const known = CRITERION_NAMES[id];
  if (known) return known.name;
  const words = id.replace(/^C\d+_/, "").replace(/_/g, " ").trim();
  return words ? words.charAt(0).toUpperCase() + words.slice(1) : "Criterion";
}

export function criterionQuestion(id: string): string | null {
  return CRITERION_NAMES[id]?.question ?? null;
}

export const RESULT_WORDS: Record<CriterionResult, { label: string; hint: string }> = {
  MET: { label: "Met", hint: "A cited fact shows this fits your ICP." },
  NOT_MET: { label: "Not met", hint: "A cited fact shows this does not fit your ICP." },
  UNKNOWN: { label: "Unknown", hint: "We could not tell from the facts we can cite. Unknown is not the same as not met." },
};

/**
 * The score bar (Company choice S1): met is hatched dark teal, not met is solid grey and unknown is dotted teal, and each part has
 * its word, so no result is told apart by colour alone. It is not in chart-palette.ts (the component library's file) yet.
 */
export const SCORE_SWATCH: Readonly<Record<CriterionResult, Swatch>> = {
  MET: { className: "hatch", pattern: "hatch", words: "hatched dark teal" },
  NOT_MET: { className: "pat-solid [--sw:var(--p-chart-5)]", pattern: "solid", words: "solid grey" },
  UNKNOWN: { className: "pat-dots [--sw:var(--p-chart-2)]", pattern: "dots", words: "dotted teal" },
};

export function summaryText(s: { met: number; not_met: number; unknown: number }): string {
  return `${s.met} met · ${s.not_met} not met · ${s.unknown} unknown`;
}

/** The same summary for screen readers, without the separator symbols. */
export function summarySpoken(s: { met: number; not_met: number; unknown: number }): string {
  return `${s.met} met, ${s.not_met} not met, ${s.unknown} unknown`;
}

/** What the score section says when there is no score (the server's `reason` is shown too when present). */
export function noScoreHeadline(status: ScoreResult["status"]): string {
  switch (status) {
    case "NO_EVIDENCE":
      return "Nothing we can score";
    case "NEEDS_RESOLUTION":
      return "A person needs to choose the right fact";
    case "NOT_RESEARCHED":
      return "Not researched yet";
    case "SCORED":
      return "Score";
  }
}

export function noScoreFallbackReason(status: ScoreResult["status"]): string {
  switch (status) {
    case "NO_EVIDENCE":
      return "Fewer than 2 verified facts were found, so there is nothing to score.";
    case "NEEDS_RESOLUTION":
      return "Two sources disagree on a fact the score needs. There is no score until a reviewer or admin chooses which one is right.";
    case "NOT_RESEARCHED":
      return "Research has not been run for this company yet.";
    case "SCORED":
      return "";
  }
}

/** Only admins and reviewers may resolve a conflict (contract: POST /api/companies/[id]/resolution). */
export function canResolve(roles: readonly Role[] | undefined): boolean {
  return !!roles?.some((r) => r === "admin" || r === "reviewer");
}

/** An open conflict: two or more CONFLICTING facts on the same field that no reviewer has settled yet. */
export interface ConflictGroup {
  field: string;
  findings: FindingView[];
}

const FIELD_NAMES: Record<string, string> = {
  employee_count: "number of employees",
  industry: "industry",
  country: "country",
  founded: "year founded",
};

export function fieldName(field: string): string {
  return FIELD_NAMES[field] ?? field.replace(/_/g, " ");
}

export function openConflicts(findings: readonly FindingView[]): ConflictGroup[] {
  const groups = new Map<string, FindingView[]>();
  for (const f of findings) {
    if (f.label !== "CONFLICTING" || f.resolution !== null) continue;
    const key = f.field ?? "other";
    groups.set(key, [...(groups.get(key) ?? []), f]);
  }
  return [...groups.entries()].filter(([, list]) => list.length >= 2).map(([field, list]) => ({ field, findings: list }));
}

/** Why a fact is not citable, always in words. The server's `note` wins; the fallback only covers a missing note. */
export function notCitableNote(f: FindingView): string | null {
  if (f.citable) return null;
  if (f.note) return f.note;
  if (f.resolution === "REJECTED") return "A reviewer rejected this fact, so it is not used.";
  switch (f.label) {
    case "AI_HYPOTHESIS":
      return "An AI guess, not found in the page text. It never decides a score and is never cited.";
    case "STALE":
      return "Older than your freshness limit, so it does not count as current evidence.";
    case "CONFLICTING":
      return "Another source disagrees. It is not cited until a reviewer chooses which one is right.";
    default:
      return "This fact cannot be cited.";
  }
}

/** Facts first, then the ones that cannot be cited; inside each group the original order is kept. */
export function orderFindings(findings: readonly FindingView[]): FindingView[] {
  return [...findings].sort((a, b) => Number(!a.citable) - Number(!b.citable));
}

export function findingAnchor(id: string): string {
  return `finding-${id.replace(/[^A-Za-z0-9_-]/g, "_")}`;
}

/**
 * Development only (CR-004): extraction is a task for Claude Code and the run stays RESEARCHING with `awaiting_ai` in its log.
 * Matches the event name or a `step`/`state` detail so a small wording change by the backend does not hide the hint.
 */
export function isAwaitingAi(run: Pick<RunDetail, "status" | "log"> | null): boolean {
  if (!run || run.status !== "RESEARCHING") return false;
  const last = [...run.log].reverse().find((l) => /awaiting[_ ]ai|waiting for the ai/i.test(l.event));
  if (!last) return false;
  // A later line (for example the AI step finishing) means the wait is over.
  const after = run.log.filter((l) => l.id > last.id);
  return !after.some((l) => /ai (step )?(done|finished|answered)|extraction (done|finished)|findings saved/i.test(l.event));
}

export function formatDate(iso: string): string {
  const d = new Date(iso.length === 10 ? `${iso}T00:00:00Z` : iso);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
}

/** Company contact details (fields contact_email, contact_phone, contact_page) are shown in their own card, never in the facts list or the score. */
export const isContactFinding = (f: Pick<FindingView, "field">): boolean => !!f.field && f.field.startsWith("contact_");

export interface ContactDetailsView {
  emails: FindingView[];
  phones: FindingView[];
  page: FindingView | null;
}
export function contactDetails(findings: readonly FindingView[]): ContactDetailsView {
  const by = (field: string): FindingView[] => findings.filter((f) => f.field === field && f.label === "VERIFIED_SOURCE");
  return { emails: by("contact_email"), phones: by("contact_phone"), page: by("contact_page")[0] ?? null };
}

/** The value after "Company email: " (the claim is written by code as "<kind>: <value>"). */
export const contactValue = (f: Pick<FindingView, "claim">): string => f.claim.replace(/^[^:]+:\s*/, "");
