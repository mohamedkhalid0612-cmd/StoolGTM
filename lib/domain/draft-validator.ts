/**
 * The draft validator, rules V1 to V6 (PRD v2.2 §13.3, FR-DRF-3; m5-kickoff.md decision 6) and, for the follow-up only, V7. PURE: no database, no network, no AI.
 * THE MODEL PROPOSES, CODE DECIDES: this runs on the first draft, on the regeneration and on every edit.
 *
 *   V1  every `statement` cites at least one fact; every cited id exists and is a verified or registry fact. A `question` may cite nothing.
 *   V2  no cited fact is STALE or CONFLICTING, or older than the freshness limit (by `published_on`).
 *   V3  every number, date and name in a `statement` appears in the quotes it cites ("six" matches "6 open positions").
 *   V4  a `statement` may not cite an AI guess and may not repeat one; a guess is allowed only as a `question`.
 *   V5  no email address is called verified, and none appears unless it is in a cited quote.
 *   V6  a `sender_statement` says only what the selected offer(s) say; nothing claims the sender's own results.
 *   V7  (CR-015 phase D, only when `ctx.followUp` is set; kickoff decision 12 and "Phase D design" D7) no false familiarity: a follow-up never claims a reply, a call, a meeting, an
 *       agreement or a promise, something the company said, several earlier messages, a relationship, or that the company read the first message. Phrase and pattern checks on the
 *       subject and every sentence, with the quoted fact text and the offer's own words stripped first (see `FAMILIARITY_RULES`: one failing and one honest example per group in
 *       draft-validator-followup.test.ts). A first message is NEVER checked against V7 and `validateDraft` without `followUp` is unchanged.
 *
 * FALSE REJECTIONS MATTER as much as false passes: an honest sentence must go through. Every check below is lenient on form (digits or words,
 * upper or lower case, "Germany" for "German") and strict on substance (a different number, a month that is not in the quote, a name that is
 * not in the quote). The tests keep both lists.
 *
 * A failure carries the rule, the segment index and a plain message that NEVER repeats the draft text (not even a number or a name): the
 * message is shown, sent back to the AI as the reason for the retry and stored, so it names only the kind of problem and the sentence number.
 */
import { findOutcomeClaims } from "@/lib/ai/offer-guard";
import { CITABLE_LABELS, type DraftOfferContext, type DraftProposal, type DraftRule, type DraftRuleFailure, type DraftValidation, type DraftValidatorFact } from "@/lib/contracts";
import { isStale } from "@/lib/research/verify";

export interface DraftValidationContext {
  /** The company's own name: its words and digits are never "names" or "numbers" of the draft. */
  companyName: string;
  /** The selected offer(s) (one or two). */
  offers: readonly DraftOfferContext[];
  /** The calendar day, `YYYY-MM-DD`. */
  today: string;
  freshnessMonths: number;
  /**
   * Phrases that are guesses about the company, not facts, besides the AI_HYPOTHESIS facts: the ICP's pain points given to prompt draft-v2
   * (decision P-43). A statement may not repeat one (V4), exactly like an AI guess; a question may.
   */
  guesses?: readonly string[];
  /**
   * CR-015 phase D: the draft is the follow-up message. Rule V7 (no false familiarity) then also runs, and a sender statement may refer to the one earlier message in plain words
   * ("my earlier message", "following up") without that counting as something the offer does not say. Absent or false: V1 to V6 exactly as before.
   */
  followUp?: boolean;
}

const MAX_FAILURES = 100;

// ---------------------------------------------------------------------------------------------------------------------
// Text helpers
// ---------------------------------------------------------------------------------------------------------------------

/** Lowercase without accents, so "Zürich" and "zurich" are the same word. */
/** Exported for the answer rules (CR-018 F4). */
export const fold = (s: string): string => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

/** Letters and digits only, in order (words of a text, apostrophes and hyphens split words). */
/** Exported for the answer rules (CR-018 F4). */
export const wordsOf = (s: string): string[] => fold(s.normalize("NFKC")).match(/[\p{L}\p{N}]+/gu) ?? [];

function removePhrase(text: string, phrase: string): string {
  const p = phrase.trim();
  if (p.length < 2) return text;
  return text.replace(new RegExp(p.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\s+/g, "\\s+"), "gi"), " ");
}

// ---------------------------------------------------------------------------------------------------------------------
// Numbers (digits and words, one to twenty and the round ones)
// ---------------------------------------------------------------------------------------------------------------------

const NUMBER_WORDS: Record<string, number> = {
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16,
  seventeen: 17, eighteen: 18, nineteen: 19, twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90,
};
const TENS = new Set(["twenty", "thirty", "forty", "fifty", "sixty", "seventy", "eighty", "ninety"]);
const MULTIPLIERS: Record<string, number> = { hundred: 100, thousand: 1_000, million: 1_000_000, billion: 1_000_000_000 };
/** "one" is a number only when it counts something ("one open position"), not in "one of", "no one", "the one", "one day". */
const ONE_BEFORE = new Set(["no", "any", "every", "each", "the", "this", "that", "which", "at", "for", "in", "on", "by", "as", "of", "than"]);
const ONE_AFTER = new Set(["of", "another", "more", "way", "thing", "things", "day", "time", "can", "could", "should", "must", "may", "might", "will", "would", "has", "have", "is", "are", "was", "were", "who", "that", "which", "s", "to", "step", "great", "last", "other", "such"]);

const canon = (n: number): string => String(Math.round(n * 1e6) / 1e6);

/**
 * The numbers a text states, as canonical strings ("1,500" and "1500" and "fifteen hundred" is not handled, "1.5k" is "1500", "six" is "6").
 * `mode "claim"` leaves out the pronoun "one" ("one of your offices"); `mode "all"` (used on quotes and offers) keeps every "one".
 */
export function numbersIn(text: string, mode: "claim" | "all" = "claim"): Set<string> {
  const out = new Set<string>();
  const t = text.normalize("NFKC").toLowerCase();
  const digits = /(?<![\p{L}\d])(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d+))?(?:\s?(million|billion|thousand|hundred)\b|(k|m|bn)\b)?/gu;
  for (const m of t.matchAll(digits)) {
    let v = Number(`${(m[1] ?? "0").replace(/,/g, "")}${m[2] ? `.${m[2]}` : ""}`);
    const word = m[3];
    const suffix = m[4];
    if (word) v *= MULTIPLIERS[word] ?? 1;
    else if (suffix === "k") v *= 1_000;
    else if (suffix === "m") v *= 1_000_000;
    else if (suffix === "bn") v *= 1_000_000_000;
    if (Number.isFinite(v)) out.add(canon(v));
  }
  const toks = t.match(/[a-z]+/g) ?? [];
  for (let i = 0; i < toks.length; i++) {
    const w = toks[i] ?? "";
    let v: number | undefined = NUMBER_WORDS[w] ?? MULTIPLIERS[w];
    if (v === undefined) continue;
    if (w === "one" && mode === "claim" && (ONE_BEFORE.has(toks[i - 1] ?? "") || ONE_AFTER.has(toks[i + 1] ?? ""))) continue;
    const nextWord = toks[i + 1] ?? "";
    if (TENS.has(w) && (NUMBER_WORDS[nextWord] ?? 0) >= 1 && (NUMBER_WORDS[nextWord] ?? 0) <= 9) {
      v += NUMBER_WORDS[nextWord] ?? 0; // "twenty-five"
      i += 1;
    }
    const mult = MULTIPLIERS[toks[i + 1] ?? ""];
    if (mult && NUMBER_WORDS[w] !== undefined) {
      v *= mult; // "six hundred"
      i += 1;
    }
    out.add(canon(v));
  }
  return out;
}

// ---------------------------------------------------------------------------------------------------------------------
// Dates (months)
// ---------------------------------------------------------------------------------------------------------------------

const MONTH_NAMES = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"] as const;
const MONTH_ABBR: Record<string, number> = { jan: 1, feb: 2, mar: 3, apr: 4, jun: 6, jul: 7, aug: 8, sep: 9, sept: 9, oct: 10, nov: 11, dec: 12 };
const MONTH_WORD_SET = new Set<string>([...MONTH_NAMES, ...Object.keys(MONTH_ABBR)]);
const MAY_CONTEXT = /(?:\b(?:in|since|until|by|from|during|of|on|early|late|mid|before|after|end of|start of|beginning of)\s+$)/i;

/** Months (1 to 12) a text names or dates ("March", "Mar", "2024-03-05", "03/2024", "5.3.2024"). "may" counts only as a capitalised month. */
export function monthsIn(text: string): Set<number> {
  const out = new Set<number>();
  const t = text.normalize("NFKC");
  for (const m of t.matchAll(/\b(January|February|March|April|June|July|August|September|October|November|December)\b/gi)) out.add(MONTH_NAMES.indexOf(m[1]!.toLowerCase() as (typeof MONTH_NAMES)[number]) + 1);
  for (const m of t.matchAll(/\b(Jan|Feb|Mar|Apr|Jun|Jul|Aug|Sept|Sep|Oct|Nov|Dec)\b\.?/g)) out.add(MONTH_ABBR[m[1]!.toLowerCase()] ?? 0);
  for (const m of t.matchAll(/\bMay\b/g)) {
    const before = t.slice(Math.max(0, (m.index ?? 0) - 16), m.index ?? 0);
    const after = t.slice((m.index ?? 0) + 3, (m.index ?? 0) + 8);
    if (/^\s*\d/.test(after) || MAY_CONTEXT.test(before)) out.add(5);
  }
  for (const m of t.matchAll(/\b(\d{4})-(\d{2})(?:-(\d{2}))?\b/g)) out.add(Number(m[2]));
  for (const m of t.matchAll(/\b(\d{1,2})\/(\d{4})\b/g)) out.add(Number(m[1]));
  for (const m of t.matchAll(/\b(\d{1,2})[./](\d{1,2})[./](\d{2,4})\b/g)) {
    out.add(Number(m[1])); // either order may be meant: both count, so an honest sentence is not refused
    out.add(Number(m[2]));
  }
  out.delete(0);
  for (const n of [...out]) if (n < 1 || n > 12) out.delete(n);
  return out;
}

// ---------------------------------------------------------------------------------------------------------------------
// Names (capitalised words that are not at the start of a sentence)
// ---------------------------------------------------------------------------------------------------------------------

/** Capitalised abbreviations that are ordinary business words, not names. */
const COMMON_ACRONYMS = new Set(["ceo", "cto", "cfo", "coo", "cmo", "cio", "cpo", "hr", "it", "ai", "b2b", "b2c", "api", "kpi", "roi", "seo", "crm", "erp", "vat", "gdpr", "faq", "pdf", "ok", "tv", "pr", "qa", "ui", "ux", "saas", "okr", "sla"]);

/** Names in a text: capitalised words not at the start of a sentence, not the company's own words, not months, not ordinary acronyms. */
export function namesIn(text: string, ownWords: ReadonlySet<string>): string[] {
  const out: string[] = [];
  const t = text.normalize("NFKC");
  for (const m of t.matchAll(/[\p{L}][\p{L}\p{N}'’]*(?:-[\p{L}][\p{L}\p{N}'’]*)*/gu)) {
    const before = t.slice(0, m.index ?? 0);
    const atStart = /^[\s"“'‘(\[]*$/.test(before) || /[.!?…]["”')\]]*\s+["“'‘(\[]*$/.test(before);
    const parts = m[0].split("-");
    for (let p = 0; p < parts.length; p++) {
      const core = (parts[p] ?? "").split(/['’]/)[0] ?? "";
      if (core.length < 2 || !/^\p{Lu}/u.test(core) || /\d/.test(core)) continue;
      if (p === 0 && atStart) continue;
      const low = fold(core);
      if (ownWords.has(low) || MONTH_WORD_SET.has(low)) continue;
      if (core === core.toUpperCase() && COMMON_ACRONYMS.has(low)) continue;
      out.push(core);
    }
  }
  return out;
}

/** A name is in the quote when a word of the quote is it, or starts with it, or it starts with that word ("German" and "Germany", "Berlin" and "Berliner"). */
function nameInQuote(name: string, quoteWords: readonly string[]): boolean {
  const n = fold(name);
  return quoteWords.some((q) => q === n || (Math.min(q.length, n.length) >= 4 && (q.startsWith(n) || n.startsWith(q))));
}

// ---------------------------------------------------------------------------------------------------------------------
// Significant words (V4 and V6)
// ---------------------------------------------------------------------------------------------------------------------

const STOP = new Set(
  (
    "about above after again against also although always among another because been before being below between both bring cannot could does doing done down during each either else enough even ever every few from further " +
    "gets give goes going gone have having here hers however into itself just keep know less like made make many might more most much must myself near need never next none nobody nothing only onto other ours ourselves " +
    "over rather really same shall should since some something still such take than that their theirs them themselves then there these they thing things think this those though through thus under until upon very want wants " +
    "well were what when where whether which while whom whose will with within without would yours yourself yourselves"
  ).split(" "),
);
/** Courtesy and glue words that say nothing about an offer; ignored only when checking a sender statement against the offer. */
/** Exported for the answer rules (CR-018 F4). */
export const SOCIAL = new Set(
  (
    "hello best regards thanks thank kind cheers sincerely hope regarding quick brief reach reaching reached write writing wrote message email note introduce introducing interested happy glad pleased appreciate " +
    "chat talk contact touch time week today tomorrow soon share sharing send sending hear hearing please wondering wonder curious open perhaps maybe welcome reading read forward looking look wishing greetings yours " +
    "truly faithfully reply response respond feel regard thought idea"
  ).split(" "),
);

/**
 * CR-015 phase D: extra courtesy words ignored when a FOLLOW-UP's sender statement is checked against the offer, so an honest reference to the one earlier message ("I wrote to you
 * last week", "I have not heard back, which is fine") is not refused as "something the offer does not say". Used only when `ctx.followUp` is set; a first message never gets them.
 */
const FOLLOW_UP_SOCIAL = new Set(
  (
    "follow following followed earlier previous previously again back heard missed inbox busy fine bump circling checking wanted ago last days days sent wrote written lately recently " +
    "buried timing convenient convenience mind pressure worries worry reminder reminders nudge ignore ignored right radar relevant useful moment suits ping pinging"
  ).split(" "),
);

const stem = (w: string): string => (w.length > 5 ? w.slice(0, 5) : w);

/** The stems of the significant words (4 letters or more, not a stop word, not a digit string) of a text. */
/** Exported for the answer rules (CR-018 F4). */
export function significantStems(text: string, skip: ReadonlySet<string>, extraStop?: ReadonlySet<string>): Set<string> {
  const out = new Set<string>();
  for (const w of wordsOf(text)) {
    if (w.length < 4 || /^\d+$/.test(w) || STOP.has(w) || skip.has(w) || extraStop?.has(w)) continue;
    out.add(stem(w));
  }
  return out;
}

// ---------------------------------------------------------------------------------------------------------------------
// Emails (V5)
// ---------------------------------------------------------------------------------------------------------------------

const EMAIL = /[\p{L}\p{N}._%+-]+@[\p{L}\p{N}.-]+\.[\p{L}]{2,}/gu;

function normaliseEmails(t: string): string {
  return t
    .normalize("NFKC")
    .replace(/\s*[[(]\s*at\s*[\])]\s*/gi, "@")
    .replace(/\s*[[(]\s*dot\s*[\])]\s*/gi, ".");
}

/** The email addresses a text contains, lowercased (an address written as "name [at] domain [dot] com" counts). */
export function emailsIn(text: string): string[] {
  return (normaliseEmails(text).match(EMAIL) ?? []).map((e) => e.toLowerCase());
}

const EMAIL_WORD = /^(?:e-?mails?|mailbox(?:es)?)$/i;
const VERIFIED_WORD = /^(?:verified|validated|confirmed|authenticated|deliverable|checked|valid)$/i;

/** True when a sentence calls an email address verified: a "verified"-type word within six words of "email" or of an address. */
function callsEmailVerified(text: string): boolean {
  const toks = normaliseEmails(text)
    .split(/\s+/)
    .map((x) => x.replace(/^[^\p{L}\p{N}@]+|[^\p{L}\p{N}@]+$/gu, ""))
    .filter(Boolean);
  const emailAt: number[] = [];
  const verifiedAt: number[] = [];
  toks.forEach((tok, i) => {
    if (EMAIL_WORD.test(tok) || tok.includes("@")) emailAt.push(i);
    if (VERIFIED_WORD.test(tok)) verifiedAt.push(i);
  });
  return emailAt.some((a) => verifiedAt.some((v) => Math.abs(a - v) <= 6));
}

// ---------------------------------------------------------------------------------------------------------------------
// V6: claims about the sender's own results
// ---------------------------------------------------------------------------------------------------------------------

/** First or second person: the sentence speaks for the sender or promises something to the reader. A sentence about the prospect alone is not checked for results. */
const SENDER_VOICE = /\b(?:we|we're|we've|we'll|we'd|our|ours|us|i|i'm|i've|i'll|i'd|my|me|you(?:'ll|\s+will|\s+can\s+expect|\s+are\s+going\s+to|\s+are\s+sure\s+to))\b/i;

/** The sender's track record, beyond the outcome patterns of the offer guard: counts of clients, "clients like you", "trusted by", past results. */
const TRACK_RECORD: readonly (readonly [string, RegExp])[] = [
  ["clients_like_you", /\b(?:clients?|customers?|companies|businesses|teams|firms|brands|practices|clinics|shops|stores|agencies)\s+(?:like|similar to)\s+(?:you|yours|your)\b/i],
  ["client_count", /\b(?:\d[\d,]*\+?|dozens|hundreds|thousands|many|several|countless)\s+(?:of\s+)?(?:[\p{L}-]+\s+){0,2}(?:clients?|customers?|companies|businesses|brands|projects|campaigns)\b/iu],
  ["track_record", /\b(?:we|i)(?:'ve|\s+have|\s+had)?\s+(?:helped|worked\s+with|served|delivered|achieved|generated|grown|saved|increased|boosted|doubled)\b/i],
  ["trusted_by", /\b(?:trusted|chosen|used|loved|recommended)\s+by\b/i],
  ["proven", /\b(?:proven\s+(?:track\s+record|results|method|system|process|approach|success)|award[- ]winning|market[- ]leading|industry[- ]leading|top[- ]rated|number\s+one|#\s?1)\b/i],
];

/** Exported for the answer rules (CR-018 F4, rule A8): the same test of a claimed result or track record. */
export function claimsOwnResults(text: string): boolean {
  if (findOutcomeClaims(text).length > 0) return true;
  return TRACK_RECORD.some(([, re]) => re.test(text));
}

// ---------------------------------------------------------------------------------------------------------------------
// The validator
// ---------------------------------------------------------------------------------------------------------------------

// ---------------------------------------------------------------------------------------------------------------------
// V7: no false familiarity (CR-015 phase D, follow-up only)
// ---------------------------------------------------------------------------------------------------------------------

/** The seven groups of claims V7 refuses. Each has a plain message that names the KIND of problem and never repeats the text. */
export const FAMILIARITY_GROUPS = ["REPLY", "CALL", "AGREEMENT", "SAID", "SEVERAL_MESSAGES", "RELATIONSHIP", "SEEN"] as const;
export type FamiliarityGroup = (typeof FAMILIARITY_GROUPS)[number];

const FAMILIARITY_MESSAGE: Record<FamiliarityGroup, string> = {
  REPLY: "says the company replied or answered, but no reply was recorded",
  CALL: "refers to a call, chat or meeting that did not happen",
  AGREEMENT: "refers to an agreement, a promise or a request that did not happen",
  SAID: "says the company told or said something to the sender, but nothing came back",
  SEVERAL_MESSAGES: "refers to several earlier messages, but only one message was sent",
  RELATIONSHIP: "claims a relationship or work together that does not exist",
  SEEN: "says the company read or opened the first message, which is not known",
};

interface FamiliarityRule {
  group: FamiliarityGroup;
  /** Matched against the lower-cased text with apostrophes straightened. */
  re: RegExp;
  /** A match is NOT a claim when this matches the words before it in the same clause (a condition or a wish: "if you replied", "it would be great to hear from you"). */
  unless_before?: RegExp;
  /** A match is NOT a claim when this matches the words after it in the same sentence (a public source: "you mentioned on your careers page"). */
  unless_after?: RegExp;
}

const CONDITION = /\b(?:if|in\s+case|whether|unless)\b/;
/** A hypothetical or a question that is about to be asked ("once you have read my note", "did you read my note"). */
const NOT_A_CLAIM = /\b(?:if|in\s+case|whether|unless|when|once|after|as\s+soon\s+as|whenever|did|do|does|would|could|will|can|should|might|may|have|has|had)\b/;
const WISH = /\b(?:would|will|'d|be|if|hope|hoping|love|like|look(?:ing)?\s+forward|whenever|could|can|might|may|should)\b/;
/** "on your careers page", "in your blog post": the company said it in public, on its own site, which is what the cited quotes are. */
const PUBLIC_SOURCE = /\b(?:on|in|at|via|through|from|across)\s+(?:your|the|its|their)\s+(?:own\s+)?(?:web\s*site|site|blog|pages?|news(?:room)?|careers|press|about|linkedin|company\s+page|announcements?|posts?|releases?|profile|home\s*page|social|channels?)\b/;
const CONVERSATION = "(?:phone\\s+call|video\\s+call|call|chat|conversation|meeting|discussion|talk|demo|catch-?up|zoom|exchange|correspondence)";

/**
 * The strict pattern table of V7 (kickoff D7). Every rule is a plain regular expression on the text; the honest references to the ONE message that was sent
 * ("my earlier message", "I wrote to you last week about ...", "following up on my note", "I have not heard back, which is fine") match none of them.
 * Each GROUP has at least one failing and one honest passing example in lib/domain/draft-validator-followup.test.ts.
 */
export const FAMILIARITY_RULES: readonly FamiliarityRule[] = [
  // ---- REPLY: a reply or response from the company ----
  { group: "REPLY", re: /\bthank(?:s|\s+you)(?:\s+(?:so|very))?(?:\s+much)?(?:\s+again)?\s+for\s+(?:getting|coming|writing|replying|responding|reaching|answering|your\s+(?:reply|response|answer|feedback|interest|email|e-mail|message|note|input))/g },
  { group: "REPLY", re: /\byou(?:'ve|\s+have|\s+had|\s+already)?\s+(?:replied|responded|answered|wrote\s+back|got\s+back|came\s+back|got\s+in\s+touch|reached\s+out|emailed\s+me|messaged\s+me|contacted\s+me|wrote\s+to\s+me)\b/g, unless_before: CONDITION },
  { group: "REPLY", re: /\b(?:great|good|nice|lovely)\s+to\s+(?:hear|have\s+heard)\s+from\s+you\b/g, unless_before: WISH },
  { group: "REPLY", re: /\b(?:got|received|read|saw)\s+your\s+(?:reply|response|answer|message|email|e-mail|note|feedback)\b/g },
  { group: "REPLY", re: /\byour\s+(?:earlier|previous|last|recent|prior)\s+(?:message|email|e-mail|reply|response|note|answer|feedback)\b/g },
  { group: "REPLY", re: /\bthank(?:s|\s+you)\s+for\s+(?:letting\s+me\s+know|telling\s+me|confirming|clarifying|explaining)\b/g },
  // ---- CALL: a call, chat, conversation or meeting that happened ----
  { group: "CALL", re: new RegExp(`\\bour\\s+(?:(?:last|recent|earlier|previous|prior|brief|short|quick|first|initial|latest|little)\\s+)*${CONVERSATION}\\b`, "g") },
  { group: "CALL", re: /\bwe(?:'ve|\s+have|\s+had|\s+already|\s+last)?\s+(?:spoken|spoke|talked|chatted|met|discussed|connected|caught\s+up|agreed)\b/g },
  { group: "CALL", re: /\b(?:great|good|nice|lovely|a\s+pleasure|pleasure)\s+(?:to\s+(?:speak|talk|chat|meet|see)(?:\s+(?:with|to))?\s+you|meeting\s+you|speaking\s+(?:with|to)\s+you|talking\s+(?:with|to)\s+you|seeing\s+you)\b/g, unless_before: WISH },
  { group: "CALL", re: /\b(?:i|we)\s+(?:called|phoned|rang|left\s+(?:you\s+)?a\s+voice\s*mail|stopped\s+by|dropped\s+by|tried\s+(?:calling|phoning|to\s+call|to\s+phone))\b/g },
  { group: "CALL", re: /\b(?:last|previous|earlier)\s+(?:call|chat|conversation|meeting|discussion|talk|demo)\b/g },
  // ---- AGREEMENT: an agreement, a promise or a request ----
  { group: "AGREEMENT", re: /\bas\s+(?:we\s+)?(?:agreed|discussed|promised|requested|arranged|planned|confirmed|decided|expected|scheduled)\b/g },
  { group: "AGREEMENT", re: /\bas\s+you\s+(?:asked|requested|suggested|wanted|agreed|promised|advised|instructed|recommended)\b/g },
  { group: "AGREEMENT", re: /\b(?:as\s+)?per\s+(?:your|our)\s+(?:request|instructions?|email|e-mail|message|note|reply|feedback|suggestion|agreement|conversation|call|discussion)\b/g },
  { group: "AGREEMENT", re: /\bour\s+(?:agreement|deal|arrangement|contract|commitment)\b/g },
  { group: "AGREEMENT", re: /\byou\s+(?:agreed|promised|confirmed|committed|accepted|approved|signed|booked|scheduled|invited\s+me|asked\s+me|requested|said\s+yes|authori[sz]ed)\b/g, unless_before: CONDITION },
  { group: "AGREEMENT", re: /\b(?:i|we)\s+(?:promised|agreed|committed)\b/g },
  // ---- SAID: something the company told the sender (a public statement on its own site is the cited quote, so it is allowed) ----
  { group: "SAID", re: /\b(?:you|what\s+you)\s+(?:mentioned|said|stated|noted|explained|indicated|pointed\s+out|expressed|shared|described|wrote|announced|posted)\b/g, unless_before: CONDITION, unless_after: PUBLIC_SOURCE },
  { group: "SAID", re: /\byou\s+(?:told\s+me|let\s+me\s+know|asked\s+me|sent\s+me|called\s+me|answered\s+me)\b/g, unless_before: CONDITION },
  // ---- SEVERAL_MESSAGES: more than the one message that was sent ----
  { group: "SEVERAL_MESSAGES", re: /\b(?:my|our|the|your)\s+(?:previous|earlier|prior|past|last\s+few|last\s+couple\s+of|first\s+few)\s+(?:emails|e-mails|messages|note(?:s)|attempts|mails|letters|follow-?ups|reminders|conversations|discussions|exchanges|calls|meetings)\b/g },
  { group: "SEVERAL_MESSAGES", re: /\b(?:i|we)(?:'ve|\s+have|\s+had)?\s+(?:written|emailed|e-mailed|messaged|contacted|reached\s+out|tried|followed\s+up|chased|pinged|nudged|called)\s+(?:to\s+)?(?:you\s+)?(?:a\s+few|several|a\s+couple\s+of|multiple|many|numerous|a\s+number\s+of|two|three|four|five|six|ten|twice|thrice|repeatedly)\b/g },
  { group: "SEVERAL_MESSAGES", re: /\b(?:again\s+and\s+again|over\s+and\s+over|several\s+times|multiple\s+times|a\s+few\s+times|many\s+times|numerous\s+times|a\s+couple\s+of\s+times|countless\s+times|three\s+times|four\s+times|twice\s+already)\b/g },
  { group: "SEVERAL_MESSAGES", re: /\b(?:third|fourth|fifth|3rd|4th|5th)\s+(?:attempt|reminder|email|e-mail|message|time|follow-?up|try|nudge|note)\b/g },
  // ---- RELATIONSHIP: a relationship or work together ----
  { group: "RELATIONSHIP", re: /\bour\s+(?:ongoing\s+|existing\s+|current\s+|long-?standing\s+|long\s+term\s+|working\s+|business\s+)?(?:partnership|relationship|collaboration|cooperation|work\s+together|time\s+together|joint\s+work|friendship|association|projects?)\b/g },
  { group: "RELATIONSHIP", re: /\bwelcome\s+(?:aboard|on\s+board|to\s+the\s+(?:team|family|community))\b|\b(?:since|when)\s+you\s+(?:joined|signed(?:\s+up)?|became|subscribed|onboarded)\b/g },
  { group: "RELATIONSHIP", re: /\byou(?:'re|\s+are|\s+have\s+been)\s+(?:already\s+|still\s+)?(?:a|an|our|one\s+of\s+our)\s+(?:valued\s+|loyal\s+|existing\s+|current\s+|long-?time\s+)?(?:customers?|clients?|partners?|members?|users?|subscribers?)\b/g },
  { group: "RELATIONSHIP", re: /\bas\s+(?:a|an|one\s+of\s+our)\s+(?:valued\s+|loyal\s+|existing\s+|current\s+|long-?time\s+)?(?:customers?|clients?|partners?|members?|users?|subscribers?)\b|\b(?:valued|loyal|existing|long-?time)\s+(?:customers?|clients?)\s+of\s+ours\b/g },
  { group: "RELATIONSHIP", re: /\bwe(?:'ve|\s+have|\s+had)?\s+(?:worked|collaborated|partnered|cooperated)\s+(?:together|with\s+you)\b|\bour\s+(?:past|previous|earlier|prior|joint)\s+(?:work|projects?|collaboration|partnership)\b/g },
  // ---- SEEN: the company read, opened or clicked the first message (the product cannot know); asking "have you seen my message?" is honest and matches none of these ----
  { group: "SEEN", re: /\byou(?:'ve|\s+have|\s+had)\s+(?:already\s+)?(?:seen|read|opened|viewed|clicked\s+on|clicked|liked|forwarded|checked|skimmed)\s+(?:my|our|the)\s+(?:message|email|e-mail|note|mail|link|profile|post|invitation|invite|request)\b/g, unless_before: NOT_A_CLAIM },
  { group: "SEEN", re: /\byou\s+(?:opened|viewed|clicked\s+on|clicked|skimmed|forwarded|read|saw)\s+(?:my|our|the)\s+(?:message|email|e-mail|note|mail|link|profile|post|invitation|invite|request)\b/g, unless_before: NOT_A_CLAIM },
  { group: "SEEN", re: /\b(?:i|we)\s+(?:noticed|saw|see|can\s+see|know)\s+(?:that\s+)?you(?:'ve|\s+have)?\s+(?:already\s+)?(?:seen|read|opened|viewed|clicked|visited|looked|checked|skimmed)\b/g, unless_before: CONDITION },
];

const clauseStart = (t: string, at: number): number => Math.max(t.lastIndexOf(".", at - 1), t.lastIndexOf("!", at - 1), t.lastIndexOf("?", at - 1), t.lastIndexOf(";", at - 1), t.lastIndexOf(":", at - 1), t.lastIndexOf("\n", at - 1)) + 1;
const sentenceEnd = (t: string, from: number): number => {
  const ends = [".", "!", "?", ";", "\n"].map((c) => t.indexOf(c, from)).filter((i) => i >= 0);
  return ends.length > 0 ? Math.min(...ends) : t.length;
};

/** The text as the patterns see it: lower case, apostrophes straightened, one space between words. */
const familiarityText = (s: string): string => s.normalize("NFKC").replace(/[\u2018\u2019\u02bc`]/g, "'").replace(/\s+/g, " ").toLowerCase();

/**
 * Removes from `text` every run of THREE or more words that appears word for word in one of the `sources` (a cited quote, the offer): what a quote or the offer itself says is not the
 * draft's own claim (D7: "after stripping the quoted fact text of that segment"). Pure; words are compared in lower case without punctuation.
 */
export function withoutQuotedRuns(text: string, sources: readonly string[]): string {
  const normal = (w: string): string => fold(w.normalize("NFKC")).replace(/[^\p{L}\p{N}]+/gu, "");
  const hay = sources.map((s) => ` ${s.split(/\s+/).map(normal).filter(Boolean).join(" ")} `).filter((h) => h.trim() !== "");
  if (hay.length === 0) return text;
  const tokens = [...text.matchAll(/\S+/g)].map((m) => ({ start: m.index ?? 0, end: (m.index ?? 0) + m[0].length, word: normal(m[0]) }));
  const drop = new Array<boolean>(tokens.length).fill(false);
  for (let i = 0; i < tokens.length; i += 1) {
    if (tokens[i]!.word === "") continue;
    let best = 0;
    let run = "";
    for (let j = i; j < tokens.length && tokens[j]!.word !== ""; j += 1) {
      run = `${run} ${tokens[j]!.word}`;
      if (hay.some((h) => h.includes(`${run} `))) best = j - i + 1;
      else break;
    }
    if (best >= 3) for (let k = i; k < i + best; k += 1) drop[k] = true;
  }
  let out = "";
  let last = 0;
  tokens.forEach((t, i) => {
    if (!drop[i]) return;
    out += `${text.slice(last, t.start)} `;
    last = t.end;
  });
  return out + text.slice(last);
}

/**
 * The groups of V7 a text breaks, de-duplicated and in the order of `FAMILIARITY_GROUPS`. Pure: the text is never returned or logged.
 */
export function findFalseFamiliarity(text: string): FamiliarityGroup[] {
  const t = familiarityText(text);
  const hit = new Set<FamiliarityGroup>();
  for (const rule of FAMILIARITY_RULES) {
    for (const m of t.matchAll(rule.re)) {
      const at = m.index ?? 0;
      if (rule.unless_before && rule.unless_before.test(t.slice(clauseStart(t, at), at))) continue;
      if (rule.unless_after && rule.unless_after.test(t.slice(at + m[0].length, sentenceEnd(t, at + m[0].length)))) continue;
      hit.add(rule.group);
    }
  }
  return FAMILIARITY_GROUPS.filter((g) => hit.has(g));
}

const isCitable = (f: DraftValidatorFact): boolean => (CITABLE_LABELS as readonly string[]).includes(f.label);
const quoteOf = (f: DraftValidatorFact): string => (f.snippet && f.snippet.trim() !== "" ? f.snippet : f.claim);

/** Words of a company name that must never count as "names" of the draft (the company is allowed to be named). */
function ownWordsOf(companyName: string): Set<string> {
  return new Set(wordsOf(companyName));
}

export function validateDraft(proposal: DraftProposal, facts: readonly DraftValidatorFact[], ctx: DraftValidationContext): DraftValidation {
  const byId = new Map(facts.map((f) => [f.id, f]));
  const today = new Date(`${ctx.today}T00:00:00Z`);
  const own = ownWordsOf(ctx.companyName);
  const failures: DraftRuleFailure[] = [];
  const seen = new Set<string>();
  const fail = (rule: DraftRule, segment: number | null, message: string): void => {
    const key = `${rule}|${segment}|${message}`;
    if (seen.has(key) || failures.length >= MAX_FAILURES) return;
    seen.add(key);
    failures.push({ rule, segment, message });
  };
  const at = (i: number): string => `Sentence ${i + 1}`;

  // AI guesses (AI_HYPOTHESIS facts) and the ICP's pain points (draft-v2, P-43): a statement may repeat neither as a fact (V4).
  const hypotheses: { claim: string; painPoint: boolean }[] = [
    ...facts.filter((f) => f.label === "AI_HYPOTHESIS").map((f) => ({ claim: f.claim, painPoint: false })),
    ...(ctx.guesses ?? []).map((g) => ({ claim: g, painPoint: true })),
  ];
  const offerText = ctx.offers.map((o) => [o.name, o.headline, o.description, o.cta].join(" ")).join(" \n ");
  const offerNumbers = numbersIn(offerText, "all");
  const offerStems = significantStems(offerText, own);
  const allCited = new Set(proposal.segments.flatMap((s) => s.fact_ids));
  const draftQuotes = [...allCited].map((id) => byId.get(id)).filter((f): f is DraftValidatorFact => !!f).map(quoteOf).join(" \n ");

  proposal.segments.forEach((seg, i) => {
    const ids = [...new Set(seg.fact_ids)];
    const cited = ids.map((id) => ({ id, fact: byId.get(id) }));
    const known = cited.filter((c): c is { id: string; fact: DraftValidatorFact } => !!c.fact);

    // ---- V1 and V2 and the citation half of V4: what the segment cites ----
    if (seg.type === "statement" && ids.length === 0) fail("V1", i, `${at(i)} says something about the company but cites no verified fact.`);
    if (cited.some((c) => !c.fact)) fail("V1", i, `${at(i)} cites a fact that does not exist.`);
    for (const { fact } of known) {
      if (fact.label === "AI_HYPOTHESIS") {
        if (seg.type === "question") continue; // a guess may be asked as a question
        if (seg.type === "statement") fail("V4", i, `${at(i)} states an AI guess as a fact. A guess may only be asked as a question.`);
        else fail("V1", i, `${at(i)} cites a fact that is not a verified or registry fact.`);
        continue;
      }
      if (fact.label === "STALE") fail("V2", i, `${at(i)} cites a fact that is out of date.`);
      else if (fact.label === "CONFLICTING") fail("V2", i, `${at(i)} cites a fact that is in conflict with another source.`);
      else if (!isCitable(fact)) fail("V1", i, `${at(i)} cites a fact that is not a verified or registry fact.`);
      else if (fact.published_on && isStale(fact.published_on, today, ctx.freshnessMonths)) fail("V2", i, `${at(i)} cites a fact that is older than your freshness limit.`);
    }

    // ---- V3 and V4 (repeat): what a statement says about the company ----
    if (seg.type === "statement") {
      const quoted = known.filter(({ fact }) => fact.label !== "AI_HYPOTHESIS" && fact.label !== "USER_SUPPLIED");
      const quotes = quoted.map(({ fact }) => quoteOf(fact)).join(" \n ");
      const text = removePhrase(seg.text, ctx.companyName);
      if (quoted.length > 0) {
        const quoteNumbers = numbersIn(quotes, "all");
        for (const { fact } of quoted) for (const n of numbersIn(fact.published_on ?? "", "all")) quoteNumbers.add(n);
        if ([...numbersIn(text, "claim")].some((n) => !quoteNumbers.has(n))) fail("V3", i, `${at(i)} has a number that is not in the quote it cites.`);
        const quoteMonths = monthsIn(quotes);
        for (const { fact } of quoted) for (const mo of monthsIn(fact.published_on ?? "")) quoteMonths.add(mo);
        if ([...monthsIn(text)].some((mo) => !quoteMonths.has(mo))) fail("V3", i, `${at(i)} has a date that is not in the quote it cites.`);
        const quoteWords = wordsOf(quotes);
        if (namesIn(text, own).some((n) => !nameInQuote(n, quoteWords))) fail("V3", i, `${at(i)} has a name that is not in the quote it cites.`);
      }
      // A statement may not repeat an AI guess. The words the cited quotes already contain do not count: a guess that only restates a verified fact is not repeated.
      const said = significantStems(seg.text, own);
      const supported = significantStems(quoted.map(({ fact }) => `${fact.claim} ${quoteOf(fact)}`).join(" \n "), own);
      for (const h of hypotheses) {
        const hs = significantStems(h.claim, own);
        if (hs.size < 3) continue;
        const shared = [...hs].filter((w) => said.has(w));
        const novel = shared.filter((w) => !supported.has(w));
        if (shared.length / hs.size >= 0.6 && novel.length > 0) {
          fail(
            "V4",
            i,
            h.painPoint
              ? `${at(i)} states a problem of your ideal customers as a fact about this company. It may only be asked as a question.`
              : `${at(i)} repeats an AI guess as a fact. A guess may only be asked as a question.`,
          );
          break;
        }
      }
    }

    // ---- V5: email addresses ----
    const quotesOfSegment = known.map(({ fact }) => quoteOf(fact)).join(" \n ").toLowerCase();
    for (const e of emailsIn(seg.text)) {
      if (!quotesOfSegment.includes(e)) fail("V5", i, `${at(i)} contains an email address that is not in the quote it cites.`);
    }
    if (callsEmailVerified(seg.text)) fail("V5", i, `${at(i)} calls an email address verified. No email address is verified here.`);

    // ---- V6: the sender ----
    if (seg.type === "sender_statement") {
      const mine = significantStems(seg.text, own, ctx.followUp ? new Set([...SOCIAL, ...FOLLOW_UP_SOCIAL]) : SOCIAL);
      if (mine.size > 0) {
        const shared = [...mine].filter((w) => offerStems.has(w));
        if (shared.length / mine.size < 0.5) fail("V6", i, `${at(i)} says something about the sender that the selected offer does not say.`);
      }
      if ([...numbersIn(seg.text, "claim")].some((n) => !offerNumbers.has(n))) fail("V6", i, `${at(i)} has a number about the sender that is not in the selected offer.`);
      if (claimsOwnResults(seg.text)) fail("V6", i, `${at(i)} claims results or a track record for the sender. Say only what the offer says.`);
    } else if (SENDER_VOICE.test(seg.text) && claimsOwnResults(seg.text)) {
      fail("V6", i, `${at(i)} claims results or a track record for the sender. Say only what the offer says.`);
    }
  });

  // ---- The subject: email addresses and promises of results (it cites nothing, so numbers and names are not checked) ----
  const subject = proposal.subject;
  for (const e of emailsIn(subject)) {
    if (!draftQuotes.toLowerCase().includes(e)) fail("V5", null, "The subject contains an email address that is not in a quote.");
  }
  if (callsEmailVerified(subject)) fail("V5", null, "The subject calls an email address verified.");
  if (SENDER_VOICE.test(subject) && claimsOwnResults(subject)) fail("V6", null, "The subject claims results or a track record for the sender.");

  // ---- V7 (follow-up only): no false familiarity. After V1 to V6, so a failure list reads in the order of DRAFT_RULES_FOLLOW_UP. ----
  if (ctx.followUp) {
    const offerWords = ctx.offers.flatMap((o) => [o.name, o.headline, o.description, o.cta]);
    const strip = (t: string, quoted: readonly string[]): string => withoutQuotedRuns(removePhrase(t, ctx.companyName), [...quoted, ...offerWords]);
    proposal.segments.forEach((seg, i) => {
      const quoted = [...new Set(seg.fact_ids)].map((id) => byId.get(id)).filter((f): f is DraftValidatorFact => !!f).flatMap((f) => [quoteOf(f), f.claim]);
      for (const g of findFalseFamiliarity(strip(seg.text, quoted))) fail("V7", i, `${at(i)} ${FAMILIARITY_MESSAGE[g]}.`);
    });
    for (const g of findFalseFamiliarity(strip(subject, []))) fail("V7", null, `The subject ${FAMILIARITY_MESSAGE[g]}.`);
  }

  return { passed: failures.length === 0, failures };
}

/** The rule numbers of a validation, de-duplicated and in order, for audit rows and logs ("V3", "V4"): never any text. */
export function failedRules(v: DraftValidation): DraftRule[] {
  return [...new Set(v.failures.map((f) => f.rule))].sort();
}
