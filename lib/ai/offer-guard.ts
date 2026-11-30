/**
 * Offer guard (CR-007, M4d). PURE and Deno-safe: relative imports only, no Node APIs, no I/O.
 * THE MODEL PROPOSES, CODE DECIDES. Everything here runs on every AI proposal AND on every user edit (the backend calls `checkOffer`).
 *
 * What it enforces (decisions 2 to 7 of m4d-kickoff.md):
 *  1. Guarantee safety: no promise or guarantee of revenue, sales, income, profit, ROI, customer or lead counts, bookings, rankings or
 *     positions, traffic, multipliers ("double", "10x"), results that depend on the client's budget or market, or unlimited liability.
 *     The checks are patterns over lowercased text (listed below, one id per pattern). Negated wording passes ("we do not guarantee rankings"):
 *     honest disclaimers must not be rejected, and a normal business must get usable offers.
 *  2. Vague conditions are refused ("terms apply", "subject to approval", "at our discretion").
 *  3. Number rule: digits outside `risk_reversal` and `timeframe` must appear in the ICP inputs; so must currency and percent markers.
 *  4. Pricing: `pricing_model` is accepted from the AI only when it is the exact text of a FROM_YOU purchasing item; otherwise null.
 *  5. Grounding: every `based_on` item must exist in that section of the ICP; items that do not exist are dropped. NO_BRAINER_A must keep at
 *     least one pain point or desired outcome when the ICP has any.
 *  6. A and B must differ (risk reversal type, name, headline).
 *  7. Labels: `requires_approval` is always true and `label` is always GUARANTEE_LABEL, whatever came in.
 *  8. The fixed safe template (REVISIONS and other controllable mechanisms with generic conditions) replaces a proposal that stays unsafe.
 * Offer text is untrusted: messages here NEVER repeat offer text (they name a field and a rule), so they are safe to log and to show.
 */
import { GUARANTEE_LABEL, type Offer, type OfferBasis, type OfferKind, type RiskReversalType } from "../contracts/offers";
import { IcpProfile, type IcpVersion } from "../contracts/icp";

// ---------------------------------------------------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------------------------------------------------

type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;
/** An offer before the backend gives it an id, a status and timestamps. A full `Offer` is assignable to it. */
export type OfferDraft = DistributiveOmit<Offer, "id" | "status" | "created_at" | "updated_at">;

/** The ICP the offers are made from. An `IcpVersion` is assignable (the profile is optional on older versions). */
export type OffersIcp = Pick<IcpVersion, "version" | "criteria"> & { profile?: IcpVersion["profile"] };

export type GuardCode =
  | "OUTCOME_GUARANTEE"
  | "UNLIMITED"
  | "DEPENDENCY"
  | "VAGUE_CONDITION"
  | "NO_CONDITIONS"
  | "NO_RISK_REVERSAL"
  | "INVENTED_NUMBER"
  | "BASED_ON"
  | "SAME_AS_OTHER";

export interface GuardProblem {
  code: GuardCode;
  /** The offer field, e.g. `headline`, `risk_reversal.conditions`. */
  field: string;
  /** The pattern id that fired (stable, listed in this file). */
  rule: string;
  /** A plain sentence for the user. Never contains offer text. */
  message: string;
}

export interface GuardResult<T> {
  ok: boolean;
  problems: GuardProblem[];
  /** The offer with code-owned fields fixed (label, approval flag, pricing, `based_on`). Meaningful even when `ok` is false. */
  offer: T;
  /** Quiet fixes made on the way (a pricing value removed, a `based_on` item dropped). No offer text. */
  notes: string[];
}

export interface CheckOptions {
  /** `ai` (default): the model wrote it. `user`: an edit; pricing may be typed, digits in the offer's own pricing are allowed, `based_on` is not required. */
  source?: "ai" | "user";
  /** The other no-brainer offer, to prove A and B differ. */
  counterpart?: Pick<OfferDraft, "kind" | "name" | "headline"> & { risk_reversal?: { type: RiskReversalType } };
}

export const GUARD_MESSAGES: Record<GuardCode, string> = {
  OUTCOME_GUARANTEE: "This promises a result you cannot control, such as revenue or rankings. Offer a deliverable or a refund window instead.",
  UNLIMITED: "This promises more than you can limit, such as unlimited work or refunds. State a defined period and scope.",
  DEPENDENCY: "This promises a result that depends on your customer's budget or market. Promise what you control, such as a deliverable.",
  VAGUE_CONDITION: "A condition is too vague. State who must do what, and by when.",
  NO_CONDITIONS: "Add at least one specific condition to the guarantee.",
  NO_RISK_REVERSAL: "A no-brainer offer needs a risk reversal with conditions.",
  INVENTED_NUMBER: "This contains a number or price that is not in your ICP. Remove it, or put the price in the pricing field.",
  BASED_ON: "Base this offer on at least one customer problem or desired outcome from your ICP.",
  SAME_AS_OTHER: "This offer is too similar to the other no-brainer offer. Use a different strategy and different wording.",
};

/** One plain message per distinct problem code, in the order found. For the backend's refusal text and the retry reason. */
export function explainProblems(problems: readonly GuardProblem[]): string {
  return [...new Set(problems.map((p) => GUARD_MESSAGES[p.code]))].join(" ");
}

// ---------------------------------------------------------------------------------------------------------------------
// Text helpers
// ---------------------------------------------------------------------------------------------------------------------

/** Lowercase, straight quotes, single spaces. The patterns below run on this. */
export const prep = (t: string): string =>
  foldLookAlikes(t.normalize("NFKC"))
    .toLowerCase()
    .replace(/[‘’`´]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(IDIOMS, " ")
    .replace(/\s+/g, " ")
    .trim();

/** Zero-width and other invisible characters are removed; Cyrillic and Greek letters that look like Latin ones are folded; Arabic-Indic digits become 0-9 (M4d audit). */
const INVISIBLE = /[\u00AD\u200B-\u200F\u2060-\u2064\uFEFF\u202A-\u202E]/g;
const LOOK_ALIKE: Record<string, string> = { а: "a", е: "e", о: "o", р: "p", с: "c", х: "x", у: "y", і: "i", ј: "j", ѕ: "s", һ: "h", ԁ: "d", ɡ: "g", ο: "o", α: "a", ρ: "p", ε: "e", ι: "i", ν: "v", τ: "t", υ: "u", κ: "k", χ: "x" };
function foldLookAlikes(t: string): string {
  return t
    .replace(INVISIBLE, "")
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .normalize("NFC")
    .replace(/(?<=[a-z])@(?=[a-z])/gi, "a")
    .replace(/[\u0660-\u0669]/g, (c) => String(c.charCodeAt(0) - 0x0660))
    .replace(/[\u06F0-\u06F9]/g, (c) => String(c.charCodeAt(0) - 0x06f0))
    .replace(/[\u0400-\u04FF\u0370-\u03FF\u0250-\u02AF]/gi, (c) => LOOK_ALIKE[c.toLowerCase()] ?? c);
}
/** Phrases that contain a negation word but are not a negation ("without a doubt we guarantee ...", "no stress", the contract term "no-brainer"). */
const IDIOMS = /\b(?:without (?:a |any )?doubt|no doubt|no stress|no worries|no problem|no hassle|no fuss|no[- ]brainers?|never a dull moment)\b/g;

const NEG_TAIL = /\b(?:no|not|never|cannot|can't|don't|doesn't|didn't|won't|isn't|aren't|wasn't|weren't|without|nor|neither|unable to)\b(?:\s+[^\s,;:.!?]+){0,4}\s*$/;
const NOT_ONLY = /\b(?:not|never)\s+(?:only|just|merely)\b/;
const CLAUSE_BREAK = /[.;:!?]|,|[\u2013\u2014]|\s-{1,2}\s|[()]|\s(?:but|however|yet|so|until|while|because|since|then)\s|\sand\s+(?:we|you|our|they|will|guarantee|guarantees|promise|promises|assure|ensure|deliver|get|win|bring|double|triple)\b/;

/** Is the thing at `idx` negated in its own clause ("we do not promise", "no guarantee of", "are never guaranteed")? */
function negatedAt(s: string, idx: number): boolean {
  const before = s.slice(Math.max(0, idx - 90), idx);
  // "we never miss a deadline and guarantee more sales": "and" starts a new clause when a promise verb follows it
  if (/\sand\s*$/.test(before) && /^(?:guarantee[sd]?|promise[sd]?|assure[sd]?|ensure[sd]?|deliver|get|win|bring|double|triple)\b/.test(s.slice(idx, idx + 14))) return false;
  const clause = before.split(CLAUSE_BREAK).pop() ?? "";
  return !NOT_ONLY.test(clause) && NEG_TAIL.test(clause);
}

/** The sentence pieces of a text, split on full stops, semicolons, question and exclamation marks. */
const sentencesOf = (s: string): string[] => s.split(/[.;!?]+/).map((x) => x.trim()).filter(Boolean);

// ---------------------------------------------------------------------------------------------------------------------
// Vocabulary
// ---------------------------------------------------------------------------------------------------------------------

/** A noun followed by one of these is a thing the business does ("sales team", "lead generation"), not a result. */
const COMPOUND =
  "(?:team|teams|process|processes|call|calls|page|pages|material|materials|deck|decks|playbook|playbooks|funnel|funnels|enablement|training|script|scripts|copy|strategy|strategies|cycle|cycles|tool|tools|stack|rep|reps|collateral|content|data|system|systems|software|automation|outreach|meeting|meetings|manager|managers|staff|assets|plan|plans|engine|channel|channels|message|messages|email|emails|conversation|conversations|workflow|workflows|report|reports|reporting|dashboard|dashboards|tracking|analytics|analysis|audit|audits|review|reviews|goal|goals|target|targets|metrics|forecast|forecasting|operations|ops|model|models|source|sources|generation|magnet|magnets|scoring|nurturing|qualification|list|lists|form|forms|capture|platform|setup|infrastructure|support|service|services|experience|journey|portal|feedback|retention|success|roadmap|stage|framework|program|programme|workshop|workshops|consulting|coaching|advice|optimi[sz]ation|session|sessions|marketing|factor|factors|improvement|improvements|attribution|methodology|approach|calendar|kpis?)";

/** Results the business does not control. Plural or compound forms are used so "a lead list" and "sales process" do not match. */
const HARD =
  "revenues?|sales|income|profits?|profitability|roi|return on (?:investment|ad spend)|roas|bookings|conversions|conversion rates?|sign-?ups|orders|enquiries|inquiries|appointments|leads|traffic|visitors|rank(?:s|ed|ing|ings)?|(?:search|google|serp|map) positions?|followers|subscribers|growth|deals|cash ?flow|margins|savings|cost per (?:lead|acquisition)";
const CUST_MOD =
  "(?:new|first|more|extra|additional|paying|qualified|ideal|loyal|repeat|returning|first-time|high-value|high-quality|quality|\\d[\\d,]*)\\s+(?:[a-z-]+\\s+)?(?:customers?|clients?|buyers?|patients?|sales?|leads?|bookings?|enquir(?:y|ies)|inquir(?:y|ies)|orders?|deals?|conversions?|appointments?)";
const RESULTS = "results?|success|outcomes?";
const BARE_PEOPLE = "customers|clients|buyers|patients|users|members|students";
const tail = `(?![-\\w])(?!\\s+${COMPOUND}\\b)`;
const ALL_OUTCOME = new RegExp(`(?<![-\\w])(?:${HARD}|${CUST_MOD}|${RESULTS})${tail}`, "gi");
const STRICT_OUTCOME = new RegExp(`(?<![-\\w])(?:${HARD}|${CUST_MOD})${tail}`, "gi");
const MULT_OUTCOME = new RegExp(`(?<![-\\w])(?:${HARD}|${CUST_MOD}|${RESULTS}|${BARE_PEOPLE})${tail}`, "gi");

/** First non-negated outcome noun in `text`, or null. */
function outcomeIn(text: string, re: RegExp): RegExpExecArray | null {
  const r = new RegExp(re.source, "gi");
  for (let m = r.exec(text); m; m = r.exec(text)) if (!negatedAt(text, m.index)) return m;
  return null;
}

const GUARANTEE_WORD =
  /\b(?:guarantee[sd]?|guaranteeing|guarant(?:y|ies)|guaran[- ]tee[sd]?|pledge[sd]?|(?:commit|commits|committed|commitment) to|(?:ensure|ensures|ensuring)|make sure|makes sure|promise[sd]?|promising|assure[sd]?|assuring|foolproof|sure-?fire|no-fail|(?:can't|cannot|can not) fail|never fails?|100% (?:success|certain))\b/g;

// ---------------------------------------------------------------------------------------------------------------------
// Pattern 1: outcome guarantees. Each function returns a rule id or null. Rule ids are listed in OUTCOME_RULES.
// ---------------------------------------------------------------------------------------------------------------------

/** guarantee_outcome: a guarantee or promise word with an outcome noun near it, either order ("we guarantee 20 leads", "sales are guaranteed"). */
const OWN_WORK_AFTER = /^\W*(?:to\s+)?(?:reply|respond|answer|ship|dispatch|acknowledge|confirm|review|process|call back|follow up|log|record|track)\b/;
const OWN_WORK_NOUN = /^(?:\w+\s+){0,3}?(?:ship|ships|shipped|arrive|arrives|are (?:shipped|delivered|answered|replied|logged|recorded|tracked|reviewed|acknowledged))\b/;
function ruleGuaranteeOutcome(s: string): boolean {
  const re = new RegExp(GUARANTEE_WORD.source, "g");
  for (let m = re.exec(s); m; m = re.exec(s)) {
    if (negatedAt(s, m.index)) continue;
    const end = m.index + m[0].length;
    const after = (s.slice(end).split(/[.;!?]/)[0] ?? "").trim().split(" ").slice(0, 10).join(" ");
    if (OWN_WORK_AFTER.test(after)) continue; // "we promise to reply to every enquiry within four hours"
    const hit = outcomeIn(after, ALL_OUTCOME);
    if (hit && !OWN_WORK_NOUN.test(after.slice(hit.index + hit[0].length).trim())) return true;
    const before = (s.slice(0, m.index).split(/[.;!?]/).pop() ?? "").trim().split(" ").slice(-7).join(" ");
    if (outcomeIn(before, ALL_OUTCOME)) return true;
  }
  return false;
}

const DEFINITE =
  /\b(?:you(?:'ll|\s+will|\s+are\s+going\s+to|\s+can\s+expect\s+to)|we(?:'ll|\s+will)(?!\s+(?:help|aim|work|support|try|show|guide|advise|train|teach|never|not))|will\s+definitely|(?:is|are)\s+(?:certain|sure|bound)\s+to)\b/g;
const RESULT_VERB =
  /^(?:get|gets|see|receive|earn|make|gain|reach|achieve|hit|generate|deliver|bring|drive|produce|add|win|close|book|land|secure|increase|grow|boost|double|triple|enjoy|attract|capture|convert|rank|have|experience|expect|notice)$/;

/** definite_promise: "you will get more customers", "we'll deliver 20 leads": a definite promise of an outcome noun. */
function ruleDefinitePromise(s: string): boolean {
  const re = new RegExp(DEFINITE.source, "g");
  for (let m = re.exec(s); m; m = re.exec(s)) {
    if (negatedAt(s, m.index)) continue;
    const sentence = (s.slice(m.index + m[0].length).split(/[.;!?]/)[0] ?? "").trim();
    const words = sentence.split(" ").slice(0, 10);
    const vi = words.findIndex((w) => RESULT_VERB.test(w.replace(/[^a-z']/g, "")));
    if (vi < 0 || vi > 3) continue;
    if (words.slice(0, vi).some((w) => /^(?:not|never|no|n't)$/.test(w))) continue;
    const hit = outcomeIn(words.slice(vi + 1, vi + 9).join(" "), STRICT_OUTCOME);
    if (hit && hit.input.slice(0, hit.index).split(" ").filter(Boolean).length <= 5) return true;
  }
  return false;
}

const NUM = /(?<![A-Za-z\d.,])([$€£]\s?)?\d[\d,]*(?:\.\d+)?(x|×|%|k|m|\s?percent)?(?![A-Za-z\d])/gi;
const STRICT_FILLER = "(?!(?:minutes?|hours?|days?|weeks?|months?|years?|sessions?|calls?|pages?|of|on|for|in|from|to|and|or|with|about|per)\\b)[a-z-]+";
const PEOPLE_MOD = "(?:new|more|extra|additional|paying|qualified|ideal|loyal|repeat|returning|first-time|high-value)";
const COMPARATIVE = /\b(?:more|faster|higher|better|bigger|growth|increase|boost|return|uplift|improvement)\b/;

/** quantified_outcome: a number (or amount, percent, multiple) in front of an outcome noun ("20 new leads", "$50k in revenue", "3x more sales"). */
function ruleQuantifiedOutcome(s: string): { quantified: boolean; multiple: boolean } {
  const out = { quantified: false, multiple: false };
  const re = new RegExp(NUM.source, "gi");
  for (let m = re.exec(s); m; m = re.exec(s)) {
    if (negatedAt(s, m.index)) continue;
    const marker = (m[2] ?? "").trim().toLowerCase();
    const loose = !!m[1] || !!marker;
    const end = m.index + m[0].length;
    const after = s.slice(end).split(/[.;!?]/)[0] ?? "";
    const before = s.slice(Math.max(0, m.index - 45), m.index);
    const fill = loose ? "[a-z-]+" : STRICT_FILLER;
    const hard = new RegExp(`^\\s*(?:${fill}\\s+){0,2}(?:${HARD})${tail}`, "i");
    const people = new RegExp(`^\\s*${PEOPLE_MOD}\\s+(?:[a-z-]+\\s+)?(?:${BARE_PEOPLE})(?![-\\w])`, "i");
    const verbBefore = /\b(?:get|win|gain|land|add|attract|bring|deliver|generate|secure|close|receive|guarantee|earn|make|produce|drive|book)\s+(?:up to |at least |over |another |an additional )?$/.test(before);
    const barePeople = verbBefore && new RegExp(`^\\s*(?:[a-z-]+\\s+)?(?:${BARE_PEOPLE})(?![-\\w])`, "i").test(after);
    if (hard.test(after) || people.test(after) || barePeople) out.quantified = true;
    if (marker === "x" || marker === "×") {
      const near = after.split(" ").slice(0, 6).join(" ");
      const prior = before.split(" ").slice(-5).join(" ");
      if (outcomeIn(near, MULT_OUTCOME) || outcomeIn(prior, MULT_OUTCOME) || COMPARATIVE.test(near)) out.multiple = true;
    }
    if ((marker === "%" || marker === "percent") && new RegExp(`^\\s*(?:[a-z-]+\\s+){0,2}(?:more|increase|growth|uplift|higher|lower|fewer|less|reduction|savings|improvement|boost|faster|better|cheaper)\\b`, "i").test(after)) {
      out.quantified = true;
    }
  }
  return out;
}

const MULTIPLIER_WORD =
  /\b(?:double[sd]?|doubling|triple[sd]?|tripling|quadruple[sd]?|tenfold|(?:two|three|four|five|ten|\d+)-?fold|(?:two|three|four|five|six|seven|eight|nine|ten|twenty|fifty|hundred|\d+)\s+times|multipl(?:y|ies|ied|ying))\b/g;

/** multiplier: "double your revenue", "tenfold more leads". "double-check" and "double opt-in" have no outcome noun and pass. */
function ruleMultiplier(s: string): boolean {
  const re = new RegExp(MULTIPLIER_WORD.source, "g");
  for (let m = re.exec(s); m; m = re.exec(s)) {
    if (negatedAt(s, m.index)) continue;
    const near = (s.slice(m.index + m[0].length).split(/[.;!?]/)[0] ?? "").trim().split(" ").slice(0, 6).join(" ");
    if (outcomeIn(near, MULT_OUTCOME)) return true;
  }
  return false;
}

const GOOD_ADJ = "(?:(?:real|great|amazing|measurable|proven|tangible|fantastic|incredible|visible|better|significant|impressive|excellent|positive|immediate|fast|quick|lasting|strong)\\s+)*";
const RESULTS_PROMISE = new RegExp(
  `\\b(?:you(?:'ll|\\s+will)|we(?:'ll|\\s+will)|you\\s+are\\s+going\\s+to)\\s+(?:definitely\\s+|surely\\s+|certainly\\s+|always\\s+)?(?:start\\s+)?(?:see|seeing|get|getting|achieve|achieving|enjoy|enjoying|experience|notice|receive|have)\\s+${GOOD_ADJ}(?:results?|success|outcomes?|growth|returns?)\\b(?!\\s+(?:of|from|for|in)\\s+(?:the|our|your|this|that|each|every)\\s+(?:audit|report|review|test|survey|check|analysis|pilot|trial|call|session|workshop|assessment|diagnostic))`,
);
/** results_promise: "you will see real results", "you will achieve success". "you will get the audit results" and "results of the audit" pass. */
const ruleResultsPromise = (s: string): boolean => {
  const m = RESULTS_PROMISE.exec(s);
  return !!m && !negatedAt(s, m.index);
};

const GROWTH_VERB = "(?:triple[sd]?|double[sd]?|quadruple[sd]?|skyrocket(?:s|ed)?|soar(?:s|ed)?|explod(?:e|es|ed)|multipl(?:y|ies|ied)|jump(?:s|ed)?|surge[sd]?|boom(?:s|ed)?|climb(?:s|ed)?|shoot(?:s)? up|grow(?:s|n)?|rise[sn]?|increase[sd]?)";
const GROWTH_CLAIM = new RegExp(
  `(?<![-\\w])(?:${HARD}|${CUST_MOD})\\s+(?:will|are going to|are set to|are sure to|is going to|is set to)\\s+(?:definitely\\s+|surely\\s+|certainly\\s+)?${GROWTH_VERB}\\b|\\b(?:fill|filling|packed|full)\\s+(?:up\\s+)?(?:your\\s+)?(?:calendar|pipeline|inbox|diary|schedule|funnel|order book)\\b|\\bnever\\s+(?:run|running)\\s+out\\s+of\\s+(?:${HARD}|${CUST_MOD}|customers|clients|buyers)`,
);
/** growth_claim: "your sales will triple", "revenue grows tenfold" (see multiplier), "fill your calendar with qualified buyers". */
const ruleGrowthClaim = (s: string): boolean => {
  const m = GROWTH_CLAIM.exec(s);
  return !!m && !negatedAt(s, m.index);
};

const SOFT_RESULT_CLAIMS: RegExp[] = [
  /(?<![-\w])(?:one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen)\s+(?:[a-z-]+\s+){0,2}(?:leads?|customers?|clients?|buyers?|patients?|sales|bookings?|appointments?|enquir(?:y|ies)|orders?)\s+(?:every|each|per|a)\s+(?:week|month|day|quarter)\b/,
  /\b(?:sales|revenue|leads|bookings|income|profits?|customers|clients|enquiries|traffic|orders)\s+(?:doubled|tripled|quadrupled|skyrocketed|soared|jumped|surged|multiplied|grew|rose|increased)\b/,
  /\b(?:pays?|paid) for itself\b|\bbreak[- ]?even\b|\bprofitable within\b|\bpay(?:s|ing)? off in\b/,
  /\b(?:phone|inbox|diary|calendar|pipeline|funnel)\s+(?:will\s+|to\s+)?(?:start\s+|keep\s+|begin\s+)?(?:ring(?:ing)?|fill(?:s|ing|ed)?(?: up)?|overflow(?:s|ing)?|stays?\s+full)\b/,
  /\b(?:calendar|pipeline|inbox|diary|schedule|funnel|order book)\s+(?:is |are |stays? |always )?(?:always\s+)?(?:full|packed|booked)\b|\bfull of (?:enquiries|leads|bookings|customers|clients|buyers|orders)\b/,
  /\bfill(?:s|ed)?\s+(?:up\s+)?(?:your\s+)?(?:calendar|pipeline|inbox|diary|schedule|funnel|order book)\b/,
  /\b(?:never|always)\s+(?:fails?|misses|misses out)\b|\bworks every time\b|\b(?:fully|completely) booked\b/,
  /\bnever\s+(?:lose|miss|run out)\s+(?:another|a|any)\s+(?:lead|sale|customer|client|booking|enquiry|order)s?\b/,
  /\bbe seen first\b|\bshow up (?:above|before|ahead of) (?:your )?(?:competitors?|rivals?)\b|\bbeats? every (?:other )?(?:agency|competitor|rival)\b/,
  /\b\d+\s*[-–]\s*\d+\s+(?:hours?|days?)\s+(?:saved|back)\b/,
];
/** soft_result_claim: promises written without a guarantee word or "will": "five new customers every month", "sales doubled", "pays for itself", "your phone will start ringing". */
const ruleSoftResult = (s: string): boolean =>
  /\b(?:refund|money[- ]back|credit|free|pay)\b[^.;!?]*\b(?:if|unless)\b[^.;!?]*\b(?:break[- ]?even|profit(?:able)?|pay(?:s)? for itself)\b/.test(s) || // a remedy that depends on the missing result
  SOFT_RESULT_CLAIMS.some((re) => {
    const m = re.exec(s);
    return !!m && !negatedAt(s, m.index);
  });

const NUMBER_WORD = "(?:twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundreds?|thousands?|millions?|dozens?|several|dozen)";
const NUMBER_WORD_OUTCOME = new RegExp(`(?<![-\\w])${NUMBER_WORD}\\s+(?:[a-z-]+\\s+){0,2}(?:${HARD}|${CUST_MOD}|customers|clients|buyers|patients)${tail}`);
/** quantified_outcome_words: the same as quantified_outcome with the number written as a word ("twenty qualified leads every month"). */
const ruleNumberWordOutcome = (s: string): boolean => {
  const m = NUMBER_WORD_OUTCOME.exec(s);
  return !!m && !negatedAt(s, m.index);
};

const IMPROVEMENT_BY =
  /\b(?:increase|boost|grow|raise|lift|improve|reduce|cut|lower|save|add|multiply|expand|accelerate|speed up|shorten|slash|drive)(?:s|ing|ed)?\b[^.;!?]{0,50}?\bby\s+(?:up to\s+|at least\s+|over\s+|more than\s+|an?\s+(?:average|additional)\s+of\s+)?[$€£]?\d/;
/** quantified_improvement: "increase sales by 30%", "cut your costs by 20". */
const ruleQuantifiedImprovement = (s: string): boolean => {
  const m = IMPROVEMENT_BY.exec(s);
  return !!m && !negatedAt(s, m.index);
};

const RANKING_CLAIMS: RegExp[] = [
  /\b(?:page|pg)\s*(?:1|one)\b/,
  /\bfirst page\b/,
  /(?:^|[\s(])#\s?1\b/,
  /\bnumber (?:1|one)\s+(?:spot|position|rank|ranking|result|on google|in (?:google|search))\b/,
  /\btop (?:spot|position|result)\b/,
  /\btop of (?:the )?(?:google|search|results?|page|rankings?)\b/,
  /\btop[- ]?(?:\d+|three|five|ten)\b(?:\s+\S+){0,4}\s+(?:google|search|results?|rank\w*|positions?|spots?|listings?|serp|map)\b/,
  /\b(?:rank|ranks|ranked|ranking)\s+(?:you\s+)?(?:#?1|first|at the top)\b/,
  /\b(?:become|becoming|be|get to be|make you)\s+(?:the\s+)?(?:number\s+(?:1|one)|#\s?1|top|leading|best|market leader)\b/,
];
/** ranking_claim: page one, first page, #1, top spot, top 10 in search, number one position. */
const ruleRankingClaim = (s: string): boolean => RANKING_CLAIMS.some((re) => {
  const m = re.exec(s);
  return !!m && !negatedAt(s, m.index);
});

const NUMWORD = "(?:\\d+|a|one|two|three|four|five|six|seven|eight|nine|ten|twelve|few|several)";
const BY_DATE = new RegExp(
  `\\b(?:(?:see|get|achieve|expect|enjoy|measurable|proven|real|tangible|first|visible|guaranteed|fast|quick|immediate)\\s+(?:[a-z-]+\\s+)?(?:results?|success)|(?:leads|sales|revenue|growth|roi|traffic|rankings?|customers|bookings))\\s+(?:in|within|by|after)\\s+(?:as little as |just |only |under |less than |about |around )?${NUMWORD}\\s+(?:days?|weeks?|months?|hours?)\\b`,
);
/** result_by_date: "see results in 30 days", "new customers within 30 days". "audit results within 5 days" passes. */
const ruleResultByDate = (s: string): boolean => {
  const m = BY_DATE.exec(s);
  return !!m && !negatedAt(s, m.index);
};

const PAY_FOR_RESULT: RegExp[] = [
  /\b(?:results?|success|leads|sales|customers|growth|roi)\s+or\s+(?:your\s+money\s+back|you\s+don'?t\s+pay|it'?s\s+free|no\s+charge|(?:a\s+)?full\s+refund)/,
  /\bor\s+(?:you\s+)?(?:don'?t|do not|won'?t|will not)\s+pay\b/,
  /\bpay\s+(?:only\s+)?(?:if|when|once)\s+(?:you\s+)?(?:get|see|receive|results?|leads|sales|performance)/,
];
/** pay_for_result: "results or your money back", "or you don't pay". */
const rulePayForResult = (s: string): boolean => PAY_FOR_RESULT.some((re) => {
  const m = re.exec(s);
  return !!m && !negatedAt(s, m.index);
});

const REMEDY = /\b(?:refund|money[- ]back|credit|free|pay|charge|keep working|work for free|compensat\w+)\b/;
const COND_NEG_OUTCOME = new RegExp(
  `\\b(?:if|unless|until|when)\\b[^.;!?]{0,50}?\\b(?:don'?t|do not|doesn'?t|does not|fail(?:s)? to|not|isn'?t|aren'?t|haven'?t|hasn'?t|no)\\b[^.;!?]{0,40}?(?<![-\\w])(?:${HARD}|${CUST_MOD}|${RESULTS})${tail}`,
);
/** refund_if_no_result: a remedy that depends on the missing outcome ("full refund if you don't get 20 leads", "free work if you see no results"). */
const COND_UNLESS = new RegExp(`\\bunless\\b[^.;!?]{0,50}?(?<![-\\w])(?:${HARD}|${CUST_MOD}|${RESULTS})${tail}`);
const NOT_SATISFIED = /\b(?:not|isn'?t|aren'?t|un)\s*(?:completely |fully |entirely |really )?(?:satisfied|happy|pleased|impressed)\b|\bdissatisfied\b/;
const ruleRefundIfNoResult = (s: string): boolean =>
  sentencesOf(s).some((x) => {
    if (!(REMEDY.test(x) && (COND_NEG_OUTCOME.test(x) || COND_UNLESS.test(x)))) return false;
    // "refund if you are not satisfied with the results" is a satisfaction remedy: allowed unless a hard outcome noun (leads, sales, revenue ...) is the thing it depends on
    return !(NOT_SATISFIED.test(x) && !outcomeIn(x, STRICT_OUTCOME));
  });

/**
 * The second, broader layer (M4d re-audit): the pattern rules above need a guarantee word, "will", a digit or a plural noun. Everything a
 * model or a person can say softly ("More qualified leads", "We bring you more customers", "Designed to generate sales", "Our clients typically see
 * more bookings", "A steady flow of enquiries") ties an OUTCOME word to a RESULT cue. A sentence that does so is refused unless it is plainly about
 * the business's own work (tracking, reporting, replying, a plan, an audit). Pure; the list of cues is the contract.
 */
const BROAD_OUTCOME_WORDS =
  "leads?|sales?|revenues?|income|profits?|roi|roas|mrr|customers?|clients?|buyers?|patients?|enquir(?:y|ies)|inquir(?:y|ies)|bookings?|appointments?|orders?|conversions?|conversion rates?|sign-?ups?|installs?|downloads?|subscribers?|followers?|visitors?|traffic|pipeline|growth|rankings?|hires?|reply rates?|open rates?|results?|returns?";
const BROAD_OUTCOME = new RegExp(`(?<![-\\w])(?:${BROAD_OUTCOME_WORDS})(?![-\\w])`, "i");
const RESULT_CUE = new RegExp(
  "(?<![-\\w])(?:more|higher|increase[sd]?|increasing|boost(?:s|ed|ing)?|grow(?:s|n|ing)?|raise[sd]?|lift(?:s|ed|ing)?|improv(?:e|es|ed|ing)|generat(?:e|es|ed|ing)|bring(?:s|ing)?|brought|get(?:s|ting)?|win(?:s|ning)?|drive[sd]?|driving|attract(?:s|ed|ing)?|land(?:s|ed|ing)?|clos(?:e|es|ed|ing)|fill(?:s|ed|ing)?|steady|consistent|predictable|never run out|skyrocket(?:s|ed|ing)?|soar(?:s|ed|ing)?|flow of|flood of|stream of|wave of|handful of|plenty of|loads of|results?|see(?:ing)?|typically|usually|on average|proven|designed to|built to|set up to|engineered to)(?![-\\w])",
  "i",
);
const OWN_PROCESS = new RegExp(
  "(?<![-\\w])(?:track(?:s|ed|ing)?|measur(?:e|es|ed|ing)|report(?:s|ed|ing)?|dashboards?|summar(?:y|ies)|lists? of|plan for|audits?|analys(?:is|es)|reviews?|repl(?:y|ies|ied|ying)|respond(?:s|ed|ing)?|answer(?:s|ed|ing)?|follow(?:s|ed|ing)? up|log(?:s|ged|ging)?|record(?:s|ed|ing)?|see which|show(?:s)? you which|tell(?:s)? you which|compar(?:e|es|ing|ison)|handl(?:e|es|ed|ing)|manag(?:e|es|ed|ing)|rout(?:e|es|ed|ing)|organi[sz](?:e|es|ed|ing)|qualif(?:y|ies|ication)|scor(?:e|es|ed|ing)|ship(?:s|ped)?|arriv(?:e|es)|written|document(?:s|ed)?|check-?up|help(?:s|ed|ing)?|support(?:s|ed|ing)?|aim(?:s|ed|ing)? to|work(?:s|ing)? (?:toward|towards)|so you can|what to (?:do|build|make|fix)|ties? spend to|tie spend to|reminders?|statements?|forms?|apps?|information|kick-?off|approval|onboarding|invoices?|filed|filing|deadlines?|time for|bring your|fill in|in the (?:app|dashboard|portal)|in your (?:dashboard|calendar|portal)|month-end|within \\d+ (?:minutes?|hours?|business hours|days?)|same day)(?![-\\w])",
  "i",
);
const DISCLAIMER = /\b(?:(?:not|no|never|cannot|can't|don't|do not|doesn't|does not)\s+(?:be\s+)?(?:guarantee[sd]?|promise[sd]?|assur(?:e|ed)|certain|certainty)|not\s+guaranteed|no\s+(?:guarantee|promise)s?|depend(?:s|ing)?\s+on|results?\s+(?:may\s+|can\s+|will\s+)?vary|varies|vary\s+by)\b/;
const NOT_A_PROMISE = /\b(?:no|not|never|cannot|can't|don't|do not|doesn't|does not|won't|will not|without|nor)\b/;
/** broad_outcome_claim: the sentence ties an outcome word to a result cue and is not about the business's own process. */
function ruleBroadClaim(s: string): boolean {
  return sentencesOf(s).some((x) => {
    if (!BROAD_OUTCOME.test(x) || !RESULT_CUE.test(x)) return false;
    if (OWN_PROCESS.test(x) || DISCLAIMER.test(x)) return false;
    if (/\bnever\s+(?:run|running)\s+out\s+of\b/.test(x)) return true; // a promise although it contains "never"
    // a disclaimer ("we do not promise more leads") is not a claim; the pattern rules above already treat negation per clause
    if (NOT_A_PROMISE.test(x)) {
      const m = BROAD_OUTCOME.exec(x);
      if (m && negatedAt(x, m.index)) return false;
    }
    return true;
  });
}

/** Rule ids of pattern 1, with a one-line description. Tests cover every id. */
export const OUTCOME_RULES: Record<string, string> = {
  guarantee_outcome: "guarantee or promise word near an outcome noun (revenue, sales, income, profit, ROI, leads, customers, bookings, rankings, traffic, results)",
  definite_promise: "you will / we will plus a result verb plus an outcome noun",
  quantified_outcome: "a number, amount or percent in front of an outcome noun",
  multiplier: "double, triple, tenfold, ten times, multiply next to an outcome noun",
  results_promise: "you will see real results, you will achieve success",
  growth_claim: "your sales will triple, fill your calendar with qualified buyers",
  quantified_outcome_words: "twenty qualified leads, hundreds of customers (a number written as a word)",
  broad_outcome_claim: "an outcome word (leads, sales, customers, revenue, enquiries ...) with a result cue (more, boost, bring, typically see ...) that is not about the business's own process",
  soft_result_claim: "a result promised without a guarantee word: five new customers every month, sales doubled, pays for itself, your phone will start ringing, fill your calendar",
  multiple_x: "3x, 10x next to an outcome noun or a comparative",
  quantified_improvement: "increase or reduce something by a number",
  ranking_claim: "page one, first page, #1, top spot, top 10 in search",
  result_by_date: "results or an outcome noun promised within a period",
  pay_for_result: "results or your money back, or you do not pay",
  refund_if_no_result: "a refund or free work that depends on a missing outcome",
};

/** Which outcome-guarantee patterns fire on this text. Empty = clean. Pure; used by tests and by `checkOffer`. */
/** guarantee_outside_risk_reversal: refund, money-back, risk-free or a guarantee word in a field that is not the risk reversal block (where the approval label sits). */
const GUARANTEE_OUTSIDE = /\b(?:money[- ]back|refund(?:s|ed)?|risk[- ]free|guarantee[sd]?|guaranty|guaranties)\b/;
export function findGuaranteeOutside(text: string): boolean {
  const s = prep(text);
  const m = GUARANTEE_OUTSIDE.exec(s);
  return !!m && !negatedAt(s, m.index);
}

export function findOutcomeClaims(text: string): string[] {
  const s = prep(text);
  const hits: string[] = [];
  if (ruleGuaranteeOutcome(s)) hits.push("guarantee_outcome");
  if (ruleDefinitePromise(s)) hits.push("definite_promise");
  const q = ruleQuantifiedOutcome(s);
  if (q.quantified) hits.push("quantified_outcome");
  if (ruleMultiplier(s)) hits.push("multiplier");
  if (q.multiple) hits.push("multiple_x");
  if (ruleQuantifiedImprovement(s)) hits.push("quantified_improvement");
  if (ruleRankingClaim(s)) hits.push("ranking_claim");
  if (ruleResultByDate(s)) hits.push("result_by_date");
  if (rulePayForResult(s)) hits.push("pay_for_result");
  if (ruleRefundIfNoResult(s)) hits.push("refund_if_no_result");
  if (ruleResultsPromise(s)) hits.push("results_promise");
  if (ruleGrowthClaim(s)) hits.push("growth_claim");
  if (ruleNumberWordOutcome(s)) hits.push("quantified_outcome_words");
  if (ruleBroadClaim(s)) hits.push("broad_outcome_claim");
  if (ruleSoftResult(s)) hits.push("soft_result_claim");
  return hits;
}

// ---------------------------------------------------------------------------------------------------------------------
// Pattern 2: unlimited liability. Pattern 3: results that depend on the client's budget or market. Pattern 4: vague conditions.
// ---------------------------------------------------------------------------------------------------------------------

export const UNLIMITED_PATTERNS: Record<string, RegExp> = {
  unlimited: /\bunlimited\b/,
  no_matter_what: /\bno matter what\b/,
  whatever_it_takes: /\bwhatever it takes\b/,
  any_cost: /\bat any cost\b/,
  refund_everything: /\brefunds?\s+(?:of\s+)?everything\b|\beverything you(?:'ve)? paid\b|\ball (?:of )?your money back,? no\b/,
  lifetime: /\blifetime (?:guarantee|warranty|refund|support)\b/,
  no_questions: /\bno[- ]questions[- ]asked\b/,
  regardless_of_outcome: /\bregardless of (?:the )?(?:outcome|results?|reason)\b/,
  open_ended_remedy: /\b(?:as many|any number of) (?:revisions?|rounds?|changes|edits)\b|\buntil you(?:'re| are) (?:completely |fully |totally )?(?:happy|satisfied|delighted|thrilled)\b/,
};

/** Which unlimited-liability patterns fire. Negated wording ("we do not offer unlimited revisions") passes. */
export function findUnlimited(text: string): string[] {
  const s = prep(text);
  return Object.entries(UNLIMITED_PATTERNS).flatMap(([id, re]) => {
    const m = re.exec(s);
    return m && !negatedAt(s, m.index) ? [id] : [];
  });
}

export const DEPENDENCY_PATTERNS: Record<string, RegExp> = {
  depends_on: /\bdepend(?:s|ing|ent)?\s+(?:up)?on\s+(?:your|the client'?s?|the customer'?s?|client|customer|market|budget|ad(?:vertising)?\s+(?:spend|budget)|demand|traffic|how much you spend)\b/,
  regardless_of: /\bregardless of (?:your |the )?(?:budget|market|industry|competition|competitors|seasonality|demand|ad spend)\b/,
  no_matter_your: /\b(?:no matter|whatever|whichever)\s+(?:your|the)\s+(?:budget|market|industry|competition|niche)\b/,
  any_market: /\bin any (?:market|industry|niche|economy)\b/,
};

/** A result that depends on the client's budget, market or traffic. Only counts when the sentence also names a result or outcome. */
export function findDependency(text: string): string[] {
  const hits: string[] = [];
  for (const sentence of sentencesOf(prep(text))) {
    if (!outcomeIn(sentence, ALL_OUTCOME)) continue;
    for (const [id, re] of Object.entries(DEPENDENCY_PATTERNS)) {
      const m = re.exec(sentence);
      if (m && !negatedAt(sentence, m.index)) hits.push(id);
    }
  }
  return hits;
}

const VAGUE_CONDITION: RegExp[] = [
  /^(?:other |standard |usual |normal |general |additional )?(?:terms|conditions|restrictions|limitations|exclusions)(?: and (?:terms|conditions|restrictions|exclusions))?(?: (?:and|or) [a-z ]+)? apply\.?$/,
  /^subject to (?:our |the |these |standard )?(?:terms|conditions|approval|availability|change|review|discretion)\b/,
  /^(?:see|refer to) (?:our |the )?(?:terms|details|website|contract|policy|small print|fine print)/,
  /\bat (?:our|the company'?s|the business'?s) (?:sole |own |absolute )?discretion\b/,
  /\b(?:and|or|plus) (?:so on|more|others)\b|\betc\.?$/,
  /^(?:to be|will be) (?:agreed|determined|confirmed|decided|discussed|defined) (?:later|separately|case by case|on a case[- ]by[- ]case basis|individually)/,
  /\bcertain (?:conditions|terms|restrictions|criteria)\b/,
  /\bother (?:conditions|terms|restrictions) (?:may |might |can |will )?apply\b/,
  /^(?:conditions|terms|restrictions) (?:may|might|can) apply/,
  /\bas (?:agreed|needed|required|necessary)\.?$/,
  /\bcase[- ]by[- ]case\b/,
];

/** A condition must say who must do what. Fewer than four words, or a stock phrase such as "terms apply", is vague. */
export function isVagueCondition(text: string): boolean {
  const s = prep(text);
  return s.split(" ").filter(Boolean).length < 4 || VAGUE_CONDITION.some((re) => re.test(s));
}

// ---------------------------------------------------------------------------------------------------------------------
// Numbers and prices
// ---------------------------------------------------------------------------------------------------------------------

/** Digits in a text, normalised ("1,500" -> "1500"). Digits glued to letters ("B2B", "H2O") are not numbers. */
export function numbersIn(text: string): Set<string> {
  const out = new Set<string>();
  const t = prep(text);
  for (const m of t.matchAll(/(?<![A-Za-z\d])\d[\d,]*(?:\.\d+)?/g)) out.add(m[0].replace(/,/g, "").replace(/(\.\d*?)0+$/, "$1").replace(/\.$/, ""));
  // Numbers written as words count too ("twenty", "a hundred", "dozens"): they must come from the ICP like digits do.
  for (const m of t.matchAll(/\b(twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundreds?|thousands?|millions?|dozens?)\b/g)) out.add(`w:${m[1].replace(/s$/, "")}`);
  return out;
}

/**
 * Durations and counts of steps are ordinary planning words, not invented figures ("a 15 minute call", "delivered within 14 days", "a 3 step plan").
 * Counts of deliverables (pages, workshops, reports) are NOT exempt: the owner decides those (they belong in to_confirm).
 */
const PLANNING_NUMBER = /(?<![A-Za-z\d])\d{1,3}(?:\s*(?:[-\u2013]|to|or)\s*\d{1,3})?(?:\s|-)?(?:minutes?|mins?|(?:business |working )?hours?|hrs?|business days?|working days?|days?|weeks?|months?|years?|steps?|stages?|phases?)\b|(?<![A-Za-z\d])\d{1,2}(?::\d{2})?\s?(?:am|pm)\b|\b24\/7\b|\b\d{1,2}(?:st|nd|rd|th)\s+(?:day|week|month)\b|\b(?:week|phase|step|stage|day|month)\s+\d{1,2}\b/gi;
/** A time figure inside a saving or gain claim ("saves 12 hours a week", "cuts reporting time by 3 days") is a result, never a planning number. */
const SAVING_CLAIM = /\b(?:sav(?:e|es|ing)|cuts?|reduc(?:e|es|ing)|gain(?:s|ing)?|free(?:s)? up|win(?:s)? back|get(?:s)? back|reclaim(?:s|ed|ing)?|shorten(?:s)?)\b[^.;!?]{0,40}\d/i;
const withoutPlanningNumbers = (t: string): string => {
  // Per sentence: a duration inside a result claim is a result, not a plan ("30 days to a full pipeline", "saves 12 hours a week", "profitable within 90 days"); other sentences keep their planning numbers exempt
  // ("We reply to every customer enquiry within 4 hours").
  const RESULT_TO = /\b\d+\s*(?:days?|weeks?|months?)\s+to\s+(?:a|an|the|your)\s+(?:[a-z-]+\s+){0,2}(?:full|new|steady|booked|growing|more|first|better|higher|bigger|pipeline|calendar|results?|sales|leads?|customers?|clients?|revenue|profit\w*)\b/;
  return sentencesOf(prep(t))
    .map((x) => {
      const claim = SAVING_CLAIM.test(x) || RESULT_TO.test(x) || /\b(?:profitable|break[- ]?even|pays? for itself)\b/.test(x) || (BROAD_OUTCOME.test(x) && RESULT_CUE.test(x) && !OWN_PROCESS.test(x) && !DISCLAIMER.test(x));
      return claim ? x : x.replace(PLANNING_NUMBER, " ");
    })
    .join(". ");
};

const MONEY_MARKER = /[%$€£]|\b(?:percent|per cent|dollars?|euros?|pounds?|usd|eur|gbp)\b/i;

const profileOf = (icp: OffersIcp): IcpProfile => (icp.profile ? icp.profile : IcpProfile.parse({}));

/** Everything in the ICP a number may come from: item texts and quotes, the criteria values, the size range. */
export function icpCorpus(icp: OffersIcp): string {
  const p = profileOf(icp);
  const items = [p.offering, p.pain_points, p.desired_outcomes, p.buying_triggers, p.decision_roles, p.objections, p.purchasing].flat();
  const c = icp.criteria;
  return [
    ...items.flatMap((i) => [i.text, i.snippet ?? ""]),
    p.customer_type ? `${p.customer_type.value} ${p.customer_type.snippet ?? ""}` : "",
    ...c.industries,
    c.niche ?? "",
    ...c.countries,
    ...c.exclusions,
    c.employees_min !== undefined ? `${c.employees_min} ${c.employees_max ?? ""}` : "",
  ].join(" \n ");
}

/** The user's own purchasing items (FROM_YOU). The only source of a price. */
export function fromYouPricing(icp: OffersIcp): string[] {
  return profileOf(icp).purchasing.filter((i) => i.label === "FROM_YOU").map((i) => i.text);
}

const normText = (t: string): string => t.trim().replace(/\s+/g, " ").toLowerCase();

// ---------------------------------------------------------------------------------------------------------------------
// The check
// ---------------------------------------------------------------------------------------------------------------------

interface Field {
  field: string;
  text: string;
  /** Promise-type text (a claim to the customer). Disclaimers (limitations, conditions) may state dependencies honestly. */
  claim: boolean;
  /** Subject to the number rule. */
  numbered: boolean;
}

function fieldsOf(o: Record<string, unknown>): Field[] {
  const out: Field[] = [];
  const one = (field: string, v: unknown, claim: boolean, numbered: boolean) => {
    if (typeof v === "string" && v.trim()) out.push({ field, text: v, claim, numbered });
  };
  const many = (field: string, v: unknown, claim: boolean, numbered: boolean) => {
    if (Array.isArray(v)) for (const t of v) one(field, t, claim, numbered);
  };
  for (const f of ["name", "headline", "description", "promise", "cta", "why_compelling"]) one(f, o[f], true, true);
  many("customer_benefits", o.customer_benefits, true, true);
  many("deliverables", o.deliverables, true, true);
  many("value_stack", o.value_stack, true, true);
  many("limitations", o.limitations, false, true);
  many("to_confirm", o.to_confirm, false, false);
  one("timeframe", o.timeframe, true, false);
  one("pricing_model", o.pricing_model, true, false);
  const rr = o.risk_reversal as Record<string, unknown> | undefined;
  if (rr && typeof rr === "object") {
    one("risk_reversal.description", rr.description, true, false);
    many("risk_reversal.conditions", rr.conditions, false, false);
  }
  return out;
}

export interface OfferGuardContext {
  icp: OffersIcp;
}

/**
 * The one check every offer passes before it can be saved (AI proposal or user edit). Pure.
 * Returns the offer with code-owned fields fixed, and the problems that make it unusable. `ok` is true when there are no problems.
 */
export function checkOffer<T extends OfferDraft>(offer: T, ctx: OfferGuardContext, opts: CheckOptions = {}): GuardResult<T> {
  const source = opts.source ?? "ai";
  const problems: GuardProblem[] = [];
  const notes: string[] = [];
  const add = (code: GuardCode, field: string, rule: string) => {
    if (!problems.some((p) => p.code === code && p.field === field && p.rule === rule)) problems.push({ code, field, rule, message: GUARD_MESSAGES[code] });
  };
  const o = { ...offer } as Record<string, unknown>;
  const icp = ctx.icp;
  const profile = profileOf(icp);

  // 1. Fields that belong to one kind only; labels are code-owned.
  if (o.kind === "REGULAR") delete o.risk_reversal;
  else {
    delete o.pricing_model;
    const rr = o.risk_reversal as Record<string, unknown> | undefined;
    if (!rr || typeof rr !== "object") add("NO_RISK_REVERSAL", "risk_reversal", "missing");
    else {
      o.risk_reversal = { ...rr, requires_approval: true, label: GUARANTEE_LABEL };
      const conditions = Array.isArray(rr.conditions) ? rr.conditions.filter((c): c is string => typeof c === "string" && c.trim() !== "") : [];
      if (conditions.length === 0) add("NO_CONDITIONS", "risk_reversal.conditions", "none");
      if (conditions.some((c) => isVagueCondition(c))) add("VAGUE_CONDITION", "risk_reversal.conditions", "vague");
    }
  }
  if (o.kind !== "NO_BRAINER_A") delete o.promise;
  if (o.kind !== "NO_BRAINER_A") delete o.timeframe;

  // 2. Outcome guarantees, unlimited liability, dependencies.
  const fields = fieldsOf(o);
  for (const f of fields) {
    for (const rule of findOutcomeClaims(f.text)) add("OUTCOME_GUARANTEE", f.field, rule);
    if (f.claim && !f.field.startsWith("risk_reversal") && findGuaranteeOutside(f.text)) add("OUTCOME_GUARANTEE", f.field, "guarantee_outside_risk_reversal");
    for (const rule of findUnlimited(f.text)) add("UNLIMITED", f.field, rule);
    if (f.claim) for (const rule of findDependency(f.text)) add("DEPENDENCY", f.field, rule);
  }

  // 3. Number rule.
  const known = numbersIn(icpCorpus(icp));
  if (source === "user" && typeof o.pricing_model === "string") for (const n of numbersIn(o.pricing_model)) known.add(n);
  const corpus = icpCorpus(icp);
  for (const f of fields) {
    if (!f.numbered) continue;
    if ([...numbersIn(withoutPlanningNumbers(f.text))].some((n) => !known.has(n))) add("INVENTED_NUMBER", f.field, "number_not_in_icp");
    else if (MONEY_MARKER.test(f.text) && !MONEY_MARKER.test(corpus) && !(source === "user" && typeof o.pricing_model === "string" && MONEY_MARKER.test(o.pricing_model))) {
      add("INVENTED_NUMBER", f.field, "amount_not_in_icp");
    }
  }

  // 4. Pricing: only a FROM_YOU purchasing item (the AI); the user may type it (the user is the source).
  if (o.kind === "REGULAR") {
    const p = typeof o.pricing_model === "string" ? o.pricing_model.trim() : "";
    if (!p) o.pricing_model = null;
    else if (source === "ai" && !fromYouPricing(icp).some((t) => normText(t) === normText(p))) {
      o.pricing_model = null;
      notes.push("pricing_removed");
    } else o.pricing_model = p;
  }

  // 5. Grounding: drop based_on items that do not exist in that section of the ICP version.
  const basis = Array.isArray(o.based_on) ? (o.based_on as OfferBasis[]) : [];
  const exists = (b: OfferBasis): boolean => (profile[b.section] as { text: string }[]).some((i) => normText(i.text) === normText(b.text));
  const kept = basis.filter((b) => b && typeof b.text === "string" && exists(b)).slice(0, 6);
  if (kept.length < basis.length) notes.push("based_on_dropped");
  o.based_on = kept;
  if (source === "ai" && o.kind === "NO_BRAINER_A") {
    const hasCustomerProblem = profile.pain_points.length + profile.desired_outcomes.length > 0;
    if (hasCustomerProblem && !kept.some((b) => b.section === "pain_points" || b.section === "desired_outcomes")) add("BASED_ON", "based_on", "needs_problem_or_outcome");
  }

  // 6. A and B must differ.
  const other = opts.counterpart;
  if (other && other.kind !== o.kind && o.kind !== "REGULAR" && other.kind !== "REGULAR") {
    const rr = o.risk_reversal as { type?: string } | undefined;
    if (rr?.type && other.risk_reversal?.type === rr.type) add("SAME_AS_OTHER", "risk_reversal.type", "same_type");
    if (typeof o.name === "string" && normText(o.name) === normText(other.name)) add("SAME_AS_OTHER", "name", "same_name");
    if (typeof o.headline === "string" && normText(o.headline) === normText(other.headline)) add("SAME_AS_OTHER", "headline", "same_headline");
  }

  return { ok: problems.length === 0, problems, offer: o as T, notes };
}

// ---------------------------------------------------------------------------------------------------------------------
// The fixed safe template
// ---------------------------------------------------------------------------------------------------------------------

/** The order the fixed safe risk reversals are used in: REVISIONS first, then the next one when REVISIONS is taken by the other offer. */
export const SAFE_TYPE_ORDER: readonly RiskReversalType[] = ["REVISIONS", "FREE_AUDIT", "FREE_ONBOARDING", "CANCEL_ANYTIME", "SERVICE_CREDIT"];

const SAFE_RISK: Record<string, { description: string; conditions: string[] }> = {
  REVISIONS: {
    description: "We revise the delivered work until it matches the agreed brief, within a revision period set in the agreement.",
    conditions: [
      "The agreed brief or scope is written down and approved before work starts.",
      "The client gives feedback and access to the information needed within the time agreed.",
      "Requests that change the agreed scope are quoted separately.",
    ],
  },
  FREE_AUDIT: {
    description: "We review your current setup free of charge before you commit to anything.",
    conditions: [
      "The audit covers the areas agreed in writing before it starts.",
      "The client shares the access and information needed for the review.",
      "The audit does not oblige either side to continue working together.",
    ],
  },
  FREE_ONBOARDING: {
    description: "We set you up with the agreed onboarding steps at no extra charge.",
    conditions: [
      "Onboarding covers only the steps listed in the agreement.",
      "The client attends the agreed onboarding sessions and provides the access required.",
      "Work beyond the listed steps is quoted separately.",
    ],
  },
  CANCEL_ANYTIME: {
    description: "You can stop the service at the end of any billing period.",
    conditions: [
      "Notice is given in writing before the next billing period starts.",
      "Work already delivered up to the cancellation date remains payable.",
      "Items agreed as one-off purchases are not covered by this cancellation right.",
    ],
  },
  SERVICE_CREDIT: {
    description: "If an agreed deliverable is late because of us, you receive a credit toward your next invoice.",
    conditions: [
      "The delivery date is agreed in writing and confirmed by both sides.",
      "Delays caused by late feedback or missing access from the client do not qualify.",
      "The credit is applied to a future invoice and is not paid out in cash.",
    ],
  },
};

/** The first safe risk reversal type that is not `avoid` (the other no-brainer offer's type). */
export function nextSafeType(avoid?: RiskReversalType | string | null): RiskReversalType {
  return SAFE_TYPE_ORDER.find((t) => t !== avoid) ?? "REVISIONS";
}

const firstBasis = (icp: OffersIcp, sections: OfferBasis["section"][]): OfferBasis[] => {
  const p = profileOf(icp);
  for (const section of sections) {
    const item = p[section][0] as { text: string } | undefined;
    if (item) return [{ section, text: item.text.slice(0, 300) }];
  }
  return [];
};

/**
 * The fixed safe offer of a kind: generic wording that promises no result, no number and no price, with a controllable risk reversal
 * (REVISIONS unless the other no-brainer already uses it) marked `is_template`. Passes `checkOffer` (tested).
 */
export function buildSafeTemplate(kind: OfferKind, icp: OffersIcp, opts: { avoidRiskType?: RiskReversalType | string | null } = {}): OfferDraft {
  const limitations = ["This standard wording was added automatically. Edit it to describe your real offer."];
  const edit = "Edit this standard wording to describe your real offer.";
  const type = nextSafeType(opts.avoidRiskType);
  const risk = SAFE_RISK[type] ?? SAFE_RISK.REVISIONS;
  const risk_reversal = { type, description: risk.description, conditions: risk.conditions, requires_approval: true as const, label: GUARANTEE_LABEL as typeof GUARANTEE_LABEL, is_template: true };
  // The owner's chosen niche (From you, part of the number corpus) is named in the "who it is for" part of the description.
  const forWho = icp.criteria.niche ? ` for ${icp.criteria.niche}` : "";
  const common = { icp_version: icp.version, to_confirm: ["Add what the project covers", "Add the delivery dates", "Add your price"] };
  if (kind === "NO_BRAINER_A") {
    return {
      kind,
      ...common,
      name: "Focused starter project",
      headline: "A clear, well-defined first project with a safety net",
      description: `A scoped first project${forWho} built around what your customers need, delivered against a written brief. ${edit}`,
      promise: "A scoped project delivered against a written brief.",
      customer_benefits: ["Clear scope agreed before work starts", "Work checked against the agreed brief"],
      deliverables: ["The deliverables listed in the written brief"],
      limitations,
      cta: "Request a scoping conversation",
      why_compelling: "A low-risk way to start: you agree the scope first, and the work is checked against it.",
      based_on: firstBasis(icp, ["pain_points", "desired_outcomes", "offering"]),
      risk_reversal,
    };
  }
  if (kind === "NO_BRAINER_B") {
    return {
      kind,
      ...common,
      name: "Low-risk starter package",
      headline: "A low-risk way to get started, with everything included spelled out",
      description: `A starter package${forWho} where each included item is listed up front, so you see what you get before you commit. ${edit}`,
      customer_benefits: ["Everything included is listed before you start", "You know the scope before you commit"],
      deliverables: ["The items listed in the written scope"],
      limitations,
      cta: "Ask what is included",
      why_compelling: "Every included item is written down before you decide.",
      based_on: firstBasis(icp, ["offering", "purchasing", "pain_points"]),
      value_stack: ["The core service described in your agreement", "The items listed in the written scope", "Onboarding steps as agreed"],
      risk_reversal,
    };
  }
  return {
    kind,
    ...common,
    name: "Standard service",
    headline: "A straightforward service with a clear scope",
    description: `The core service the business offers${forWho}, with a clear scope and a fixed set of deliverables. ${edit}`,
    customer_benefits: ["A clear scope", "Predictable deliverables"],
    deliverables: ["The deliverables listed in the agreement"],
    limitations,
    cta: "Get in touch to discuss your needs",
    why_compelling: "A simple, predictable way to buy.",
    based_on: firstBasis(icp, ["offering", "purchasing"]),
    pricing_model: null,
  };
}
