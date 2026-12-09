/**
 * The words and small rules of the Home AI box (CR-012 Home board "AI box", page choices Home 11, 12; kickoff decision 8).
 * Pure functions, no React. The box answers only from the organisation's own numbers; every answer says so (choice A1) and
 * every state shows how many of the 20 questions are used (choice Q1).
 */
import { INSIGHT_ASKS_PER_DAY, INSIGHT_QUESTION_MAX, type InsightAction, type InsightFact, type InsightPreset, type InsightSource } from "@/lib/contracts/insights";

export { INSIGHT_ASKS_PER_DAY, INSIGHT_QUESTION_MAX };

/** The three ready-made questions, in the order of the board. */
export const ASK_PRESETS: readonly { preset: InsightPreset; label: string }[] = [
  { preset: "WHAT_NEXT", label: "What next?" },
  { preset: "WHAT_CHANGED", label: "What changed?" },
  { preset: "WHERE_STUCK", label: "Where is work stuck?" },
];

/** Every real product step an answer may suggest, as words and a link (kickoff decision 8). The board draws the first three. */
export const ACTION_LINKS: Readonly<Record<InsightAction, { label: string; href: string }>> = {
  START_RESEARCH: { label: "Start research", href: "/companies?status=IMPORTED" },
  RETRY_FAILED_RESEARCH: { label: "Retry failed research", href: "/companies?status=FAILED" },
  REVIEW_CONFLICTS: { label: "Review conflicts", href: "/companies?status=NEEDS_RESOLUTION" },
  REVIEW_HOLDS: { label: "Review holds", href: "/holds" },
  IMPORT_COMPANIES: { label: "Import companies", href: "/import" },
  FIND_COMPANIES: { label: "Find companies", href: "/discover" },
  CONFIRM_SHORTLIST: { label: "Confirm the shortlist", href: "/discover" },
  COMPLETE_ICP: { label: "Complete your ICP", href: "/icp" },
  CHOOSE_OFFER: { label: "Choose your offer", href: "/offers" },
  REVIEW_RESEARCHED: { label: "Review researched companies", href: "/companies?status=RESEARCHED" },
};

const PAGE_NAMES: readonly { prefix: string; name: string }[] = [
  { prefix: "/companies", name: "Companies" },
  { prefix: "/holds", name: "Holds" },
  { prefix: "/discover", name: "Discover" },
  { prefix: "/import", name: "Import" },
  { prefix: "/icp", name: "ICP" },
  { prefix: "/offers", name: "Offers" },
  { prefix: "/lists", name: "Lists" },
  { prefix: "/members", name: "Members" },
  { prefix: "/dashboard", name: "Home" },
];

/** The name of the page a "Numbers used" link opens ("/companies?status=FAILED" is "Companies"). */
export function pageNameFor(href: string): string {
  const path = href.split(/[?#]/)[0];
  return PAGE_NAMES.find((p) => path === p.prefix || path.startsWith(`${p.prefix}/`))?.name ?? "this page";
}

/** A fact's value as shown in "Numbers used": a number with its thousands, Yes or No, or "Not known yet". */
export function factValueText(f: Pick<InsightFact, "value">): string {
  if (f.value === null) return "Not known yet";
  if (typeof f.value === "boolean") return f.value ? "Yes" : "No";
  return f.value.toLocaleString("en-GB");
}

export interface QuestionCheck {
  length: number;
  empty: boolean;
  over: boolean;
}

/** Length of the typed question against the 300-character limit. Spaces at both ends are not counted (the server trims). */
export function checkQuestion(text: string): QuestionCheck {
  const length = text.trim().length;
  return { length, empty: length === 0, over: length > INSIGHT_QUESTION_MAX };
}

/** "5 of 20 questions used in the last 24 hours." */
export function usedWords(used: number, limit: number = INSIGHT_ASKS_PER_DAY): string {
  return `${used} of ${limit} questions used in the last 24 hours.`;
}

/** What the line under the box says in each state. `used` is null while the count is not known. */
export function usageLine(kind: "idle" | "answer" | "rules" | "plain", used: number | null, limit: number = INSIGHT_ASKS_PER_DAY): string {
  const count = used === null ? "" : usedWords(used, limit);
  if (kind === "idle") return used === null ? "Answers use only your StoolGTM numbers." : `${count} Answers use only your StoolGTM numbers.`;
  if (kind === "plain") return count;
  const label = kind === "rules" ? RULES_LABEL : AI_LABEL;
  return used === null ? label : `${label} · ${count}`;
}

/** Choice A1: every reply, the cannot-answer one included, starts with these words. */
export const AI_LABEL = "Written by AI from your StoolGTM numbers only";
/** After a second rejection the box shows the answer written by code, and says so. */
export const RULES_LABEL = "Written by StoolGTM's rules from your StoolGTM numbers, not by AI";

export function sourceLabel(source: InsightSource): string {
  return source === "rules" ? RULES_LABEL : AI_LABEL;
}

/** The 429 message when the server gave none. */
export function limitMessage(limit: number = INSIGHT_ASKS_PER_DAY): string {
  return `Your organization has asked ${limit} questions in the last 24 hours, the most allowed.`;
}

export const ASK_ERROR = "We could not get an answer.";

/** Delay before asking the development queue again: the same rhythm as a company search (quick at first, then calmer). */
export { pollDelayMs as askPollDelayMs } from "./discovery";

/** An answer that has been pending this long is given up on. */
export const ASK_GIVE_UP_MS = 3 * 60 * 1000;
