/**
 * AI box guard (CR-012 kickoff decision 8, G4-4, AC69). PURE and Deno-safe: relative imports only, no Node APIs, no I/O.
 *
 * The model proposes, code decides. A reply is accepted only when ALL of these hold; otherwise the guard names the FIRST rule it broke
 * (one InsightRejection code) with a plain, code-written reason that never repeats the reply's text:
 *   NOT_JSON            the reply is not JSON (or not a JSON object)
 *   BAD_SHAPE           not exactly {answer, fact_ids, next_steps}, an empty answer, more than 8 facts or more than 3 next steps
 *   TOO_LONG            the answer is longer than 600 characters
 *   UNKNOWN_FACT        a cited fact id is not on the sheet
 *   UNKNOWN_ACTION      a next step is not one of the real product actions
 *   ACTION_NOT_ALLOWED  a next step the person cannot take, or whose precondition fails on the sheet
 *   LINK_OR_MARKUP      a web address, an email address, HTML or Markdown
 *   CAPABILITY_CLAIM    sending, emailing, messaging, outreach, LinkedIn, enrichment, scraping, or searching or reading the web
 *   UNCITED_NUMBER      a number that is not the value of a cited fact (numbers in a cited fact's own label, such as the 30 of
 *                       "the last 30 days", count as cited). Numbers written as words count as numbers.
 */
import { FACT_IDS, INSIGHT_ANSWER_MAX, INSIGHT_FACTS_CITED_MAX, INSIGHT_STEPS_MAX, InsightAction, InsightModelReply, factValues, insightActionAllowed, type FactId, type FactSheet, type InsightRejection } from "../contracts/insights";
import type { Role } from "../contracts/status";
import { numbersIn, prep } from "./offer-guard";

/** A reply that passed every rule: the answer trimmed, ids and steps each once, in the order given. */
export interface CheckedInsightReply {
  answer: string;
  fact_ids: FactId[];
  next_steps: InsightAction[];
}

export type InsightGuardResult = { ok: true; reply: CheckedInsightReply } | { ok: false; reason: InsightRejection; message: string };

export interface InsightGuardContext {
  /** The sheet the reply must be answered from (in the development queue: the sheet stored with the task). */
  sheet: FactSheet;
  /** The roles of the person who asked. */
  roles: readonly Role[];
}

/** The reason sent back to the model with a second request (and shown to the developer in the queue). Never contains the reply's text. */
export const INSIGHT_REJECTION_MESSAGES: Record<InsightRejection, string> = {
  NOT_JSON: "The answer was not a JSON object. Return only the JSON object, with nothing before or after it.",
  BAD_SHAPE: `The answer must be exactly {"answer": text, "fact_ids": [...], "next_steps": [...]} with a non-empty answer, at most ${INSIGHT_FACTS_CITED_MAX} fact ids and at most ${INSIGHT_STEPS_MAX} next steps.`,
  TOO_LONG: `The answer is longer than ${INSIGHT_ANSWER_MAX} characters. Shorten it.`,
  UNKNOWN_FACT: "A fact id is not on the fact sheet. Cite only ids from the sheet.",
  UNKNOWN_ACTION: "A next step is not one of the allowed next steps. Use only ids from the ALLOWED NEXT STEPS list.",
  ACTION_NOT_ALLOWED: "A next step is not allowed for this person with these numbers. Use only ids from the ALLOWED NEXT STEPS list.",
  LINK_OR_MARKUP: "The answer contains a link, a web or email address, HTML or Markdown. Write plain sentences only.",
  CAPABILITY_CLAIM: "The answer mentions sending, emailing, messaging, outreach, LinkedIn, enrichment or searching the web. StoolGTM does none of these from this box: leave them out.",
  UNCITED_NUMBER: "The answer uses a number that is not the value of a cited fact. Write only numbers from facts you cite in fact_ids, in digits, and never compute new ones.",
};

const reject = (reason: InsightRejection, extra = ""): InsightGuardResult => ({ ok: false, reason, message: `${INSIGHT_REJECTION_MESSAGES[reason]}${extra}` });

/** Removes invisible characters and folds compatibility forms, so a link or a tag cannot hide behind them. Case and symbols are kept. */
const visible = (t: string): string => t.normalize("NFKC").replace(/[\u00AD\u200B-\u200F\u2060-\u2064\uFEFF\u202A-\u202E]/g, "");

/** Links, web and email addresses, HTML and Markdown. Run on the visible text (case kept, backticks kept). */
const LINK_OR_MARKUP: RegExp[] = [
  /[a-z][a-z0-9+.-]*:\/\//i, // any scheme: https://, ftp://
  /\b(?:mailto|javascript|data|tel):/i,
  /\bwww\s*\./i,
  /[^\s@]+@[^\s@]+\.[a-z]{2,}/i, // an email address
  /\b[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.(?:com|net|org|io|co|uk|ai|app|dev|info|biz|me|us|de|fr|in|eu|ly|gg|xyz|site|online|example)\b/i, // a bare domain
  /<\/?[a-z!][^>]*>/i, // an HTML tag
  /&(?:[a-z]+|#\d+|#x[0-9a-f]+);/i, // an HTML entity
  /!?\[[^\]]*\]\([^)]*\)/, // a Markdown link or image
  /`/, // Markdown code
  /\*\*|__|~~/, // Markdown bold or strike-through
  /(?:^|\n)\s*(?:#{1,6}\s|>\s|[-*+]\s|\d+[.)]\s)/, // a Markdown heading, quote or list item
];

/** Claims or advice the box must never make (decision 8): StoolGTM never sends, emails, messages, enriches or searches the web from here. Run on prep()'d text. */
const CAPABILITY: RegExp[] = [
  /\be-?mail(?:s|ed|ing)?\b/,
  /\b(?:send|sends|sending|sent|resend)\b/,
  /\bmessag(?:e|es|ed|ing)\s+(?:them|him|her|these|those|the|each|every|your|their)\b/,
  /\b(?:dm|dms|inmail|direct message)\b/,
  /\boutreach\b/,
  /\breach(?:es|ed|ing)?\s+out\b/,
  /\blinked\s*-?\s*in\b/,
  /\benrich(?:es|ed|ing|ment|ments)?\b/,
  /\bscrap(?:e|es|ed|ing)\b/,
  /\bsearch(?:es|ed|ing)?\s+(?:the\s+|on\s+the\s+)?(?:web|internet|online|google)\b/,
  /\b(?:web|internet|online|google)\s+search(?:es|ed|ing)?\b/,
  /\bgoogl(?:e|ed|ing)\b/,
  /\bbrows(?:e|ed|ing)\b/,
  /\b(?:i|we)\s+(?:have\s+|just\s+)?(?:searched|looked\s+up|checked\s+online|visited|read\s+(?:their|the|your)\s+(?:website|site|page)s?)\b/,
];

/** Small numbers written as words count as numbers too ("two companies failed"); "one" is left out (it is mostly a pronoun). */
const SMALL_NUMBER_WORDS: Record<string, string> = {
  two: "2", three: "3", four: "4", five: "5", six: "6", seven: "7", eight: "8", nine: "9", ten: "10", eleven: "11", twelve: "12",
  thirteen: "13", fourteen: "14", fifteen: "15", sixteen: "16", seventeen: "17", eighteen: "18", nineteen: "19", dozen: "w:dozen",
};

/** Every number in a text: digits (normalised, "1,284" → "1284"), the larger number words of numbersIn, and two to nineteen. */
export function insightNumbersIn(text: string): Set<string> {
  const out = numbersIn(text);
  for (const m of prep(text).matchAll(/\b(two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|dozen)\b/g)) out.add(SMALL_NUMBER_WORDS[m[1]]!);
  return out;
}

/** The numbers a reply may use: the values of the cited facts and the numbers in their own labels. */
function citedNumbers(sheet: FactSheet, ids: readonly FactId[]): Set<string> {
  const known = new Set<string>();
  for (const f of sheet.facts) {
    if (!ids.includes(f.id)) continue;
    if (typeof f.value === "number") known.add(String(f.value));
    for (const n of insightNumbersIn(f.label)) known.add(n);
  }
  return known;
}

/** Parses a raw reply: an object as it is, or a string holding JSON (the model's text). Null when it is not a JSON object. */
function parseRaw(raw: unknown): unknown {
  if (typeof raw === "string") {
    try {
      return JSON.parse(raw) as unknown;
    } catch {
      return null;
    }
  }
  return raw;
}

const uniq = <T>(xs: readonly T[]): T[] => [...new Set(xs)];

/** Checks one reply against the sheet and the asker's roles. Never throws. */
export function checkInsightReply(raw: unknown, ctx: InsightGuardContext): InsightGuardResult {
  const value = parseRaw(raw);
  if (value === null || typeof value !== "object" || Array.isArray(value)) return reject("NOT_JSON");
  const shape = InsightModelReply.safeParse(value);
  if (!shape.success) return reject("BAD_SHAPE");
  const answer = shape.data.answer.trim();
  const factIds = uniq(shape.data.fact_ids);
  const steps = uniq(shape.data.next_steps);
  if (answer === "" || factIds.length > INSIGHT_FACTS_CITED_MAX || steps.length > INSIGHT_STEPS_MAX) return reject("BAD_SHAPE");
  if (answer.length > INSIGHT_ANSWER_MAX) return reject("TOO_LONG");

  const onSheet = new Set<string>(ctx.sheet.facts.map((f) => f.id));
  if (factIds.some((id) => !(FACT_IDS as readonly string[]).includes(id) || !onSheet.has(id))) return reject("UNKNOWN_FACT");
  if (steps.some((s) => !InsightAction.safeParse(s).success)) return reject("UNKNOWN_ACTION");
  const values = factValues(ctx.sheet);
  if (steps.some((s) => !insightActionAllowed(s as InsightAction, values, ctx.roles))) return reject("ACTION_NOT_ALLOWED");

  const shown = visible(answer);
  if (LINK_OR_MARKUP.some((re) => re.test(shown))) return reject("LINK_OR_MARKUP");
  const plain = prep(answer);
  if (CAPABILITY.some((re) => re.test(plain))) return reject("CAPABILITY_CLAIM");

  const known = citedNumbers(ctx.sheet, factIds as FactId[]);
  const stray = [...insightNumbersIn(answer)].filter((n) => !known.has(n));
  // The reason may name the stray number (digits or a number word), never any other part of the reply.
  if (stray.length > 0) return reject("UNCITED_NUMBER", ` Not on a cited fact: ${stray.slice(0, 3).map((n) => n.replace(/^w:/, "")).join(", ")}.`);

  return { ok: true, reply: { answer, fact_ids: factIds as FactId[], next_steps: steps as InsightAction[] } };
}
