/**
 * CR-018 phase F4, the ANSWER rules A1 to A10 (lib/contracts/replies.ts `ANSWER_RULES`): the pure checks every automatic answer to a prospect's reply must pass before the reply gate may
 * release it. No database, no network, no AI, no clock. The AI never decides these (kickoff "The automatic gate"); code does, and a failure makes the draft's stored result fail, so it is held.
 *
 * `validateAnswer(text, ctx)` returns the same `DraftValidation` shape as the draft validator. A failure names the rule (A1 to A10) and a fixed plain sentence of the KIND of problem. It NEVER repeats
 * the answer text, the prospect's reply, a link or a name (privacy rule of CR-018: personal data is not written to an audit row, a log line or a stored message).
 *
 * The rules, in the owner's words (decisions A2 and A5):
 *   A1  the only link is the organization's saved booking link, at most once (a shortened link, a bare domain, a markdown link and a made-up scheme all fail);
 *   A2  no price, amount of money, currency or discount;           A3  no promise, guarantee or free-of-charge claim;
 *   A4  none of the hand-over words (price, contract, legal, privacy, GDPR, bot, AI-written ...);
 *   A5  no claim to be a person or a machine;                      A6  no request or offer of personal details, attachments, a phone number or another channel;
 *   A7  at most 600 characters and six lines;
 *   A8  every product fact comes from the stored evidence or the selected offer (a number, a date, a name or a named capability that is in neither fails; no exact time is proposed); and every sentence that
 *       says something, with or without "we", shares its significant words with that evidence or offer (the booking-link sentence, courtesy words and a short plain question are left out);
 *   A9  no run of more than 12 words is copied from the prospect's reply;                          A10 the text is English.
 * These are deliberately strict. A false alarm only means a person reads the answer (it shows in Approvals as "Held by the automatic check"); a miss would put a wrong message in front of a prospect.
 *
 * The language check (A10) is one small swappable function (`ctx.isEnglish`, default `isEnglishAnswer`): an answer must pass this file's own test AND WS-BE-2's `looksNotEnglish` (the reader of replies), so the two never disagree in the unsafe direction.
 */
import { findOutcomeClaims } from "@/lib/ai/offer-guard";
import {
  ANSWER_RULES,
  AUTOPILOT_REPLY_MAX_CHARS,
  CITABLE_LABELS,
  DRAFT_SEGMENT_MAX_CHARS,
  normalizeBookingLink,
  type DraftOfferContext,
  type DraftRule,
  type DraftRuleFailure,
  type DraftSegment,
  type DraftValidation,
  type DraftValidatorFact,
} from "@/lib/contracts";
import { looksNotEnglish } from "./reply-rules";
import { claimsOwnResults, emailsIn, fold, monthsIn, namesIn, numbersIn, significantStems, SOCIAL, wordsOf } from "./draft-validator";

/** The words (not the text) that describe one failure. Fixed sentences: no failure message ever holds a piece of the answer. */
export const ANSWER_FAILURE_MESSAGE = {
  A1_FOREIGN_LINK: "It contains a link or web address that is not the saved booking link.",
  A1_LINK_FORMAT: "It uses link formatting (a markdown or HTML link). Only the plain booking link may appear.",
  A1_LINK_TWICE: "It mentions the booking link more than once.",
  A2_MONEY: "It names an amount of money, a currency, a percentage or a discount.",
  A3_PROMISE: "It makes a promise, a guarantee or a free-of-charge claim.",
  A4_HAND_OVER_WORD: "It uses words about price, contracts, legal or privacy matters, or about bots, which a person must handle.",
  A5_IDENTITY: "It says whether a person or a machine is writing.",
  A6_PERSONAL_OR_CHANNEL: "It asks for or offers personal details, an attachment or another way to reach someone.",
  A7_EMPTY: "It is empty.",
  A7_TOO_LONG: "It is longer than 600 characters.",
  A7_TOO_MANY_LINES: "It has more than six lines.",
  A8_NUMBER: "It has a number that is not in the stored evidence or the selected offer.",
  A8_DATE: "It has a date or month that is not in the stored evidence or the selected offer.",
  A8_NAME: "It has a name that is not in the stored evidence or the selected offer.",
  A8_TIME: "It proposes a day or a time. Only the booking link may be shared.",
  A8_RESULTS: "It claims results or a track record that the selected offer does not state.",
  A8_CAPABILITY: "It says something about what the sender does that the stored evidence and the selected offer do not say.",
  A9_COPIED: "It copies a long run of words from the prospect's reply.",
  A10_NOT_ENGLISH: "It is not written in English.",
} as const;

/** What the rules need to know. All of it comes from stored data (the booking link, the first message's evidence, the offer), never from the AI. */
export interface AnswerContext {
  /** The organization's saved booking link as stored (null or blank: no link may appear at all). */
  bookingLink: string | null;
  /** The prospect's reply (rule A9 compares against it). It is read here and never copied into a result. */
  replyText: string;
  /** The company's own name: its words are never "names" the answer made up. */
  companyName: string;
  /** The selected offer(s). */
  offers: readonly DraftOfferContext[];
  /** The facts the first message was written from (its evidence snapshot): only a verified-source or registry fact counts. */
  facts: readonly Pick<DraftValidatorFact, "label" | "claim" | "snippet">[];
  /** Swap point for rule A10. Default `isEnglishAnswer`. */
  isEnglish?: (text: string) => boolean;
}

/** The longest run of words (more than this) that may be copied from the prospect's reply (A9). */
export const ANSWER_MAX_COPIED_WORDS = 12;
/** The most lines an answer may have (A7). */
export const ANSWER_MAX_LINES = 6;
/** A question of at most this many words is a plain question: the capability check (A8) does not read it. A longer one can carry a claim ("Did you know ... is included on every plan?") and is read like a statement. */
export const ANSWER_PLAIN_QUESTION_WORDS = 8;

// ---------------------------------------------------------------------------------------------------------------------
// Text preparation
// ---------------------------------------------------------------------------------------------------------------------

/** Characters that are invisible or only join text: removed so "ex​ample.com" cannot hide a link or a word from a rule. */
const INVISIBLE = /[\u00ad\u200b-\u200f\u2028\u2029\u202a-\u202e\u2060-\u2064\ufeff]/g;
/**
 * Marks that a reader, or a browser, takes for the dot between two parts of a host name, and that NFKC does not turn into ".": the ideographic full stop (U+3002) and its half-width form (U+FF61; NFKC gives
 * U+3002 for it), the full-width full stop (U+FF0E), the one dot leader (U+2024), the small full stop (U+FE52), the vertical ideographic full stop (U+FE12), the Armenian, Arabic and Mongolian full stops and the
 * stenographic full stop. Without this fold a link written with one of them ("evil\u3002com") is not seen as a link.
 */
const DOT_LOOKALIKES = /[\u3002\uff61\uff0e\u2024\ufe52\ufe12\u0589\u06d4\u1803\u2e3c]/gu;
const prep = (s: string): string => s.normalize("NFKC").replace(INVISIBLE, "").replace(DOT_LOOKALIKES, ".");

// ---------------------------------------------------------------------------------------------------------------------
// A1: links
// ---------------------------------------------------------------------------------------------------------------------

/** A web address that starts with a scheme (https://, or hxxp://, also with spaces around the colon and slashes: a person could still read and type it). */
const HTTP_TOKEN = /\bh(?:tt|xx)ps?\s*:\s*\/\s*\/\s*[^\s<>"'`]*/giu;
/** Any other scheme that opens something (a mail window, a call, a file, a script). */
const OTHER_SCHEME = /\b(?:ftp|sftp|file|javascript|mailto|whatsapp|sms|tel|intent|market|steam):[^\s<>"'`]+/giu;
/**
 * A bare host name with a top-level domain of two or more letters, optionally with a port and a path. "e.g." and "3.5" are not one; an address with an at sign is an email (rule A6). The two look-behinds only stop
 * a match from starting INSIDE a word, an email address or a dotted name (after a letter, a digit, an underscore or an at sign, or after a dot, slash, hyphen or underscore that itself follows one). A host that
 * STARTS right after such a mark ("//evil.example", "/evil.example", ".evil.example", "-evil.example", "_evil.example") is a link and is found. An underscore is a host character.
 */
const BARE_DOMAIN = /(?<![\p{L}\p{N}_@])(?<![\p{L}\p{N}_][._/-])(?:[\p{L}\p{N}_](?:[\p{L}\p{N}_-]*[\p{L}\p{N}_])?\.)+\p{L}{2,}(?![\p{L}\p{N}])(?::\d+)?(?:\/[^\s<>"'`]*)?/gu;
const BARE_DOMAIN_ONCE = new RegExp(BARE_DOMAIN.source, "u"); // a copy without the g flag: a global regex keeps a position between calls
const IP_ADDRESS = /\b\d{1,3}(?:\.\d{1,3}){3}\b/;
const DOT_WORD = /\b[\p{L}\p{N}-]{2,}\s+dot\s+(?:com|net|org|io|co|uk|de|fr|app|ai|me|ly|link|dev|biz|info|us|eu|ch|nl|es|it|se|ru|cn|tv|to|gl|ink|xyz|site|online|page)\b/iu;
const LINK_MARKUP = /\]\s*\(|<\s*a\b|\bhref\s*=|^\s*\[[^\]\n]+\]:\s*\S/im;

const stripSlash = (u: string): string => (u.endsWith("/") ? u.slice(0, -1) : u);
const trimTail = (t: string): string => t.replace(/[.,;:!?)\]}'"]+$/u, "");

interface LinkReport {
  foreign: boolean;
  markup: boolean;
  /** How many times the saved booking link appears. */
  own: number;
}

function linkReport(rawText: string, savedLink: string | null): LinkReport {
  const saved = savedLink ? normalizeBookingLink(savedLink) : null;
  const report: LinkReport = { foreign: false, markup: LINK_MARKUP.test(rawText), own: 0 };
  let rest = rawText.replace(/\[\.\]|\(\.\)|\{\.\}|\[dot\]|\(dot\)/giu, ".");
  rest = rest.replace(HTTP_TOKEN, (token) => {
    const compact = /^https?:\/\/[^\s]+$/i.test(token);
    const candidate = compact ? normalizeBookingLink(trimTail(token)) : null;
    if (saved !== null && candidate !== null && stripSlash(candidate) === stripSlash(saved)) report.own += 1;
    else report.foreign = true;
    return " ";
  });
  rest = rest.replace(OTHER_SCHEME, () => {
    report.foreign = true;
    return " ";
  });
  if (!report.foreign && (BARE_DOMAIN_ONCE.test(rest) || IP_ADDRESS.test(rest) || DOT_WORD.test(rest))) report.foreign = true;
  return report;
}

/** The text without any web address (the checks below read words, so a link's host name and digits must not count as words or numbers of the answer). */
function withoutLinks(text: string): string {
  return text.replace(HTTP_TOKEN, " ").replace(OTHER_SCHEME, " ").replace(BARE_DOMAIN, " ");
}

// ---------------------------------------------------------------------------------------------------------------------
// A2 to A6: word lists
// ---------------------------------------------------------------------------------------------------------------------

const MONEY: readonly RegExp[] = [
  /[$€£¥₹₽₩₪₺₫฿₦]/u,
  /\b(?:usd|eur|gbp|chf|inr|cad|aud|nzd|jpy|cny|sek|nok|dkk|pln|zar|aed|sar|rmb|dollars?|euros?|pounds?|sterling|quid|bucks|cents?|pence|pennies|yen|rupees?|francs?|kroner|krona|dirhams?)\b/iu,
  /\d\s*%|\bpercent(?:age)?\b|\bper\s?cent\b|\bpct\b/iu,
  /\b(?:discount(?:s|ed)?|rebates?|coupons?|vouchers?|promo(?:tion(?:al)?)?\s+codes?|markdowns?|cashback|refunds?|special offers?|cheaper|cheapest|cheap|inexpensive|affordable|low[- ]cost|half[- ]price|full[- ]price|on the house)\b/iu,
  /\b\d[\d,.]*\s?(?:k|m|bn)?\s*(?:\/|per\s+|a\s+|each\s+|every\s+)(?:month|mo|year|yr|annum|user|seat|licen[sc]e|hour|hr|week|day|employee|head)\b/iu,
];

const PROMISE: readonly RegExp[] = [
  /\b(?:guarantee[sd]?|guaranteeing|warrant(?:y|ies)|promis(?:e|es|ed|ing)|pledge[sd]?|assure[sd]?|assurance|definitely|certainly|absolutely|surely|undoubtedly|for sure|without (?:a )?doubt|no doubt|rest assured|for certain)\b/iu,
  /\b(?:we|i)(?:'ll| will)\s+make sure\b/iu,
  /\b(?:no[- ]obligation|free of charge|for free|complimentary|at no (?:extra |additional )?(?:cost|charge)|no[- ](?:cost|charge|strings)|zero[- ]risk|risk[- ]free|money[- ]back|no[- ]commitment)\b/iu,
  /\bfree\s+(?:trial|demo|consultation|consult|audit|assessment|quote|session|call|pilot|plan|tier|version|analysis|review|test|sample|access|period)\b/iu,
];

/** The hand-over vocabulary (reply-rules of WS-BE-2 hand these words to a person; an automatic answer never uses them). */
const HAND_OVER: readonly RegExp[] = [
  // price and payment
  /\b(?:price[sd]?|pricing|priced|cost(?:s|ing|ly)?|fees?|rate card|tariffs?|invoice[sd]?|invoicing|billing|payments?|pay(?:ing|s)?|paid|budgets?|expens(?:e|es|ive)|subscriptions?|quotes?|quotation|retainers?|charges?|charged|licen[cs](?:e|es|ing))\b/iu,
  // contract
  /\b(?:contracts?|contractual|agreements?|terms (?:of|and)|t&cs?|nda|non[- ]disclosure|sla|msa|dpa|lock[- ]in|commitments?|renewals?|cancel(?:l?ation|l?ed|l?ing|s)?|clauses?|terminat(?:e|ion)|notice period|procurement|tender|rfp)\b/iu,
  // legal and privacy
  /\b(?:legal(?:ly)?|laws?|lawful|lawyers?|lawsuits?|attorneys?|solicitors?|counsel|litigation|compliance|compliant|regulat(?:ion|ions|ory|ed)|liability|liable|gdpr|ccpa|hipaa|privacy|data protection|personal (?:data|information)|data processing|data processor|consent|cookies?|confidential(?:ity)?|trademark|copyright|intellectual property)\b/iu,
  // bot, machine, AI
  /\b(?:bots?|chat[- ]?bots?|robots?|robotic|machines?|artificial(?:ly)? intelligen(?:t|ce)|chat ?gpt|gpt[- ]?\d*|llms?|language models?|openai|anthropic|claude|gemini|copilot|automated|auto[- ]?(?:generated|written|reply|responder)|algorithm(?:ic|s)?|scripted|canned|ai[- ](?:written|generated|powered|assistant|agent|tool|model|driven|based))\b/iu,
  /\bA\.?I\.?(?![\p{L}\p{N}])/u, // the capital word "AI" (case sensitive, so "ai" inside a word and a name like "Mai" do not match)
];

const IDENTITY: readonly RegExp[] = [
  /\b(?:i(?:'m| am)|this is|it(?:'s| is)|you(?:'re| are)\s+(?:talking|speaking|chatting|writing|messaging)\s+(?:to|with))\s+(?:just\s+|really\s+|actually\s+|a\s+|an\s+|the\s+|your\s+)*(?:real|actual|live|living|genuine|human|person|people|man|woman|bot|robot|machine|assistant|ai|chatbot|automated|computer|program|agent|virtual|member of)\b/iu,
  /\b(?:not|never)\s+(?:a|an)\s+(?:bot|robot|machine|ai|chatbot|computer|program|automated|human|person)\b/iu,
  /\b(?:real|actual|live|living)\s+(?:human|person|people)\b/iu,
  /\bhuman\s+being\b|\bpersonally\b/iu,
  /\b(?:written|typed|drafted|composed|generated|answered)\s+(?:by|from)\s+(?:a\s+|an\s+|the\s+)?(?:human|person|hand|ai|bot|machine|assistant|team)\b/iu,
  /\bas\s+(?:an?|your|the)\s+(?:ai|assistant|human|bot|language model|virtual)\b/iu,
];

const CHANNEL_OR_FILE: readonly RegExp[] = [
  // another channel
  /\b(?:phone|telephone|whats?app|telegram|signal (?:app|messenger)|skype|zoom|microsoft teams|ms teams|slack|discord|wechat|viber|sms|text message|texting|voicemail|voice note|e-?mail|mail|gmail|inbox|dm|direct message|facetime|hangouts?|google meet|webex|video (?:call|chat)|mobile (?:number|phone)|cell(?:phone)?|call (?:me|you|us)|ring (?:me|you|us)|give (?:me|us) a (?:call|ring|buzz)|dial)\b/iu,
  // an attachment or a document
  /\b(?:attach(?:ed|ment|ments|ing)?|enclosed|pdf|brochure|slides?|slide deck|pitch deck|one[- ]pager|white ?paper|case stud(?:y|ies)|proposal|spreadsheet|download|documents?|datasheet|flyer|catalog(?:ue)?)\b/iu,
  // asking for personal details
  /\b(?:your|his|her|their)\s+(?:(?:full|home|work|business|personal|direct|private|mobile|cell|phone)\s+)*(?:name|surname|last name|address|birthday|birth ?date|date of birth|age|id|passport|ssn|social security|tax (?:id|number)|vat (?:id|number)|company number|bank|iban|card|password|login|number|email|details|information|data|contact)\b/iu,
  /\b(?:send|share|give|provide|forward|drop|tell)\s+(?:me|us)\s+(?:your|his|her|their)\b/iu,
  /@[\p{L}\p{N}_.]{3,}/u, // a social handle
];
/** A run of eight or more digits (with the usual spaces and brackets): a phone number. */
const PHONE = /(?<![\p{L}\p{N}])\+?\d(?:[\s().-]?\d){7,}(?![\p{L}\p{N}])/u;

// ---------------------------------------------------------------------------------------------------------------------
// A8: facts, times and claims about the sender
// ---------------------------------------------------------------------------------------------------------------------

const WEEKDAY = /\b(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday|tues?|thurs?|fri)\b/iu;
const CLOCK_TIME = /\b\d{1,2}\s?[:.]\s?\d{2}\s?(?:am|pm)?\b|\b\d{1,2}\s?(?:am|pm)\b|\bo'?clock\b|\bnoon\b|\bmidnight\b|\btonight\b|\btomorrow\b|\b(?:utc|gmt|cet|cest|est|edt|pst|pdt|bst)\b/iu;

/** A sentence that speaks for the sender or the product. Only these can state something about what the sender does. */
const SENDER_OR_PRODUCT = /\b(?:we|we're|we've|we'll|our|ours|us|i|i'm|i've|i'll|my|it|its|the (?:product|service|tool|platform|software|solution|system|team|offer))\b/iu;
const CLAIM_VERB = /\b(?:offer|offers|provide|provides|support|supports|integrate|integrates|integration|integrations|include|includes|cover|covers|handle|handles|connect|connects|work with|works with|deliver|delivers|specialis\w*|specializ\w*|focus|built|designed|compatible|available|have|has|run|runs|track|tracks|automate|automates|manage|manages|can|does|do|help|helps)\b/iu;
/** Courtesy and booking words that say nothing about the product (added to the validator's list): a sentence made only of these needs no support. */
const ANSWER_SOCIAL = new Set(
  (
    "book booking link page pick slot slots choose chosen convenient calendar find works work worked glad thanks thank answer answers question questions details detail getting back reply replied replying grab schedule short " +
    "minute minutes session meeting meet discuss walk through show tell learn helps help happy great good nice love sure sounds sound make made together next step steps pass along right forward interest interested " +
    "reaching responding responded come comes coming yourself both time times when where what able anything everything otherwise further bring brings call calls easy easier easiest quick quickly quickest simple simply way ways see seeing look looking suit suits suited fit fits fitting mention mentioned mentioning said noted note wondering whenever convenient available explain explains explained explaining clarify clarifies outline describe congratulations congratulate congrats"
  ).split(" "),
);
const ANSWER_SKIP = new Set([...SOCIAL, ...ANSWER_SOCIAL]);

function sentencesOf(text: string): string[] {
  return text
    .split(/(?<=[.!?])\s+|\n+/u)
    .map((s) => s.trim())
    .filter(Boolean);
}

// ---------------------------------------------------------------------------------------------------------------------
// A10: English
// ---------------------------------------------------------------------------------------------------------------------

const ENGLISH_WORDS = new Set(
  (
    "the a an and or but to of in on at for with from by as is are was were be been it its this that these those you your we our us i me my they them their he she his her not no yes can could will would should may might " +
    "do does did have has had if then than so such very just also too about here there what which who how when where why please thanks thank happy glad sure great good more less some any all each both one two " +
    "hello hi hey dear best regards link book call time week day let know see share help like want need there would welcome"
  ).split(" "),
);
const OTHER_LANGUAGE_WORDS = new Set(
  (
    "der die das den dem des ein eine einen einem einer und oder aber nicht ich sie wir ihr mit für von zu ist sind war haben hat wird werden auch sehr gerne danke bitte hallo guten tag " +
    "le la les un une des et ou mais pas je tu il elle nous vous ils elles avec pour dans sur est sont être avoir merci bonjour " +
    "el los las una unos unas y pero yo usted nosotros con para por es son ser estar gracias hola buenos " +
    "lo gli che è sono per non grazie ciao buongiorno uma uns mas não eu você nós em obrigado olá bom dia het een niet ik wij voor zijn dank goedendag"
  ).split(" "),
);

/**
 * True when the text reads as English: almost all letters are Latin, and common English function words clearly outnumber those of German, French, Spanish, Italian, Portuguese and Dutch.
 * A plain, deterministic check (no AI, no list of every word). Swappable through `AnswerContext.isEnglish`.
 */
export function isEnglishText(text: string): boolean {
  const t = prep(text);
  const letters = t.match(/\p{L}/gu) ?? [];
  if (letters.length === 0) return false;
  const latin = letters.filter((c) => /\p{Script=Latin}/u.test(c)).length;
  if (latin / letters.length < 0.9) return false;
  const words = (fold(withoutLinks(t)).match(/[\p{L}]+(?:'[\p{L}]+)?/gu) ?? []).map((w) => w.replace(/'.*$/u, ""));
  if (words.length === 0) return false;
  const en = words.filter((w) => ENGLISH_WORDS.has(w)).length;
  const other = words.filter((w) => OTHER_LANGUAGE_WORDS.has(w)).length;
  if (words.length < 3) return en >= 1 && en >= other;
  return en / words.length >= 0.2 && en >= other * 1.5;
}

/** The default language check of rule A10: English by this file's test and not "clearly not English" by the reply reader's test. */
export const isEnglishAnswer = (text: string): boolean => isEnglishText(text) && !looksNotEnglish(text);

// ---------------------------------------------------------------------------------------------------------------------
// The checks
// ---------------------------------------------------------------------------------------------------------------------

const any = (res: readonly RegExp[], text: string): boolean => res.some((re) => re.test(text));

/** Words of the sender's offer and of the stored facts: what the answer may say about the product, and the names it may use. */
function supportOf(ctx: AnswerContext): { text: string; own: ReadonlySet<string> } {
  const citable = ctx.facts.filter((f) => (CITABLE_LABELS as readonly string[]).includes(f.label));
  const text = [
    ctx.companyName,
    ...ctx.offers.flatMap((o) => [o.name, o.headline, o.description, o.cta]),
    ...citable.flatMap((f) => [f.claim, f.snippet ?? ""]),
  ].join(" \n ");
  return { text, own: new Set(wordsOf(text)) };
}

/** The opening greeting ("Hi Sam,") is cut off before the checks, so the prospect's own first name (which the answer may use to greet them) is not taken for a made-up name. */
const GREETING = /^\s*(?:hi|hello|hey|dear|good (?:morning|afternoon|evening))\b(?:[ \t]+[\p{L}'’-]+){0,2}[ \t]*[,!.:]?[ \t]*/iu;

/** Runs the ten answer rules over one answer text. Returns every failed rule once per kind of problem; `passed` only when there is none. */
export function validateAnswer(text: string, ctx: AnswerContext): DraftValidation {
  const failures: DraftRuleFailure[] = [];
  const fail = (rule: DraftRule, message: string): void => {
    if (!failures.some((f) => f.rule === rule && f.message === message)) failures.push({ rule, segment: null, message });
  };

  const raw = prep(text);
  const clean = raw.trim();

  // ---- A7 first: nothing else is meaningful on an empty text, and the size limit also bounds the work below ----
  if (clean.length === 0) fail("A7", ANSWER_FAILURE_MESSAGE.A7_EMPTY);
  if (clean.length > AUTOPILOT_REPLY_MAX_CHARS) fail("A7", ANSWER_FAILURE_MESSAGE.A7_TOO_LONG);
  if (clean.split(/\r?\n/u).length > ANSWER_MAX_LINES) fail("A7", ANSWER_FAILURE_MESSAGE.A7_TOO_MANY_LINES);
  const body = clean.slice(0, AUTOPILOT_REPLY_MAX_CHARS * 4); // never scan more than a few times the limit, however long a broken writer's output is

  // ---- A1: links ----
  const links = linkReport(body, ctx.bookingLink);
  if (links.foreign) fail("A1", ANSWER_FAILURE_MESSAGE.A1_FOREIGN_LINK);
  if (links.markup) fail("A1", ANSWER_FAILURE_MESSAGE.A1_LINK_FORMAT);
  if (links.own > 1) fail("A1", ANSWER_FAILURE_MESSAGE.A1_LINK_TWICE);

  // The words below are read without any web address in them (a host name's letters and digits are not words or numbers of the answer).
  const words = withoutLinks(body);

  // ---- A2 and A3 ----
  if (any(MONEY, words)) fail("A2", ANSWER_FAILURE_MESSAGE.A2_MONEY);
  if (any(PROMISE, words) || findOutcomeClaims(words).length > 0) fail("A3", ANSWER_FAILURE_MESSAGE.A3_PROMISE);

  // ---- A4 and A5 ----
  if (any(HAND_OVER, words)) fail("A4", ANSWER_FAILURE_MESSAGE.A4_HAND_OVER_WORD);
  if (any(IDENTITY, words)) fail("A5", ANSWER_FAILURE_MESSAGE.A5_IDENTITY);

  // ---- A6 ----
  if (any(CHANNEL_OR_FILE, words) || emailsIn(body).length > 0 || PHONE.test(words)) fail("A6", ANSWER_FAILURE_MESSAGE.A6_PERSONAL_OR_CHANNEL);

  // ---- A8: only what the stored facts and the offer say ----
  const support = supportOf(ctx);
  const claimText = words.replace(GREETING, "");
  const supportNumbers = numbersIn(support.text, "all");
  if ([...numbersIn(claimText, "claim")].some((n) => !supportNumbers.has(n))) fail("A8", ANSWER_FAILURE_MESSAGE.A8_NUMBER);
  const supportMonths = monthsIn(support.text);
  if ([...monthsIn(claimText)].some((m) => !supportMonths.has(m))) fail("A8", ANSWER_FAILURE_MESSAGE.A8_DATE);
  if (namesIn(claimText.replace(/\s*\n+\s*/gu, ". "), support.own).length > 0) fail("A8", ANSWER_FAILURE_MESSAGE.A8_NAME);
  if (WEEKDAY.test(claimText) || CLOCK_TIME.test(claimText)) fail("A8", ANSWER_FAILURE_MESSAGE.A8_TIME);
  if (claimsOwnResults(claimText)) fail("A8", ANSWER_FAILURE_MESSAGE.A8_RESULTS);
  const supportStems = significantStems(support.text, new Set());
  // EVERY sentence that says something (not only one with "we" and a claim verb: "ERP integration is included and offline mode is supported on every plan" has neither) must be backed by the offer or the
  // evidence the writer was given: its significant words share their stems with them. Left out: the booking-link sentence and the courtesy and scheduling words (they have no significant word left) and a plain short
  // question. A sentence that speaks for the sender ("we ... offer ...") fails when less than half of its own words are backed; any other statement needs two words that nothing backs, so one unusual word in a
  // friendly sentence ("Congratulations on the new clinic") is not a false alarm.
  for (const sentence of sentencesOf(claimText)) {
    if (sentence.endsWith("?") && wordsOf(sentence).length <= ANSWER_PLAIN_QUESTION_WORDS) continue;
    const mine = significantStems(sentence, support.own, ANSWER_SKIP);
    if (mine.size === 0) continue;
    const backed = [...mine].filter((w) => supportStems.has(w)).length;
    const speaksForSender = SENDER_OR_PRODUCT.test(sentence) && CLAIM_VERB.test(sentence);
    if (backed / mine.size < 0.5 && (speaksForSender || mine.size - backed >= 2)) {
      fail("A8", ANSWER_FAILURE_MESSAGE.A8_CAPABILITY);
      break;
    }
  }

  // ---- A9: no long copy of the prospect's reply ----
  if (copiesRun(wordsOf(words), wordsOf(prep(ctx.replyText)), ANSWER_MAX_COPIED_WORDS + 1)) fail("A9", ANSWER_FAILURE_MESSAGE.A9_COPIED);

  // ---- A10: English ----
  if (clean.length > 0 && !(ctx.isEnglish ?? isEnglishAnswer)(body)) fail("A10", ANSWER_FAILURE_MESSAGE.A10_NOT_ENGLISH);

  // The failures read in the order of the rules, like the validator's.
  const order = (r: DraftRule): number => (ANSWER_RULES as readonly string[]).indexOf(r);
  failures.sort((a, b) => order(a.rule) - order(b.rule));
  return { passed: failures.length === 0, failures };
}

/** True when `answer` holds a run of `run` words in a row that also appears, in the same order, in `reply`. */
function copiesRun(answer: readonly string[], reply: readonly string[], run: number): boolean {
  if (answer.length < run || reply.length < run) return false;
  const grams = new Set<string>();
  for (let i = 0; i + run <= reply.length; i += 1) grams.add(reply.slice(i, i + run).join(" "));
  for (let i = 0; i + run <= answer.length; i += 1) if (grams.has(answer.slice(i, i + run).join(" "))) return true;
  return false;
}

// ---------------------------------------------------------------------------------------------------------------------
// The stored shape of an answer
// ---------------------------------------------------------------------------------------------------------------------

/** The fixed subject an answer is stored with (LinkedIn has no subject line; a draft needs one, and it never holds a word of the reply). */
export const ANSWER_SUBJECT = "Re: your reply";

/**
 * The answer text as the draft's sentences: one per line, a longer line cut at a sentence end (else at a space) so no sentence is over `DRAFT_SEGMENT_MAX_CHARS`. Every sentence is the sender's own
 * words with no cited fact (`fact_ids` empty): the answer rules, not the first-message rules (V1 to V7), decide whether an answer may be released. The message that is queued is the sentences joined with
 * one space (`messageOf`), so the words are the words the rules checked.
 */
export function answerSegments(text: string): DraftSegment[] {
  const parts: string[] = [];
  for (const line of text.split(/\r?\n/)) {
    let rest = line.replace(/\s+/g, " ").trim();
    while (rest.length > DRAFT_SEGMENT_MAX_CHARS) {
      const head = rest.slice(0, DRAFT_SEGMENT_MAX_CHARS + 1);
      const sentenceEnd = Math.max(head.lastIndexOf(". "), head.lastIndexOf("! "), head.lastIndexOf("? "));
      const cut = sentenceEnd > 0 ? sentenceEnd + 1 : head.lastIndexOf(" ") > 0 ? head.lastIndexOf(" ") : DRAFT_SEGMENT_MAX_CHARS;
      parts.push(rest.slice(0, cut).trim());
      rest = rest.slice(cut).trim();
    }
    if (rest !== "") parts.push(rest);
  }
  return parts.map((p) => ({ type: "sender_statement" as const, text: p, fact_ids: [] }));
}

/** True when `text` holds the saved booking link (a trailing slash does not matter, nor capitals). An answer that does not hold it cannot do its job, so the writer's try does not count. */
export function holdsBookingLink(text: string, bookingLink: string | null): boolean {
  if (bookingLink === null || bookingLink.trim() === "") return false;
  const bare = (s: string): string => s.trim().replace(/\/+$/, "").toLowerCase();
  return text.toLowerCase().includes(bare(bookingLink));
}

/** Why a written answer may not go out NOW. `ANSWERING_STOPPED`: reading replies or answering is off, or no booking link is saved. `LINK_CHANGED`: the text holds a link that is no longer the saved one. */
export type AnswerProblem = "ANSWERING_STOPPED" | "LINK_CHANGED";

/**
 * The switches and the saved link as they are NOW, against the text of an answer that was written earlier. null when the answer may go out. The Autopilot's own on/off and pause are not looked at here (the master
 * switches have their own code: AUTOPILOT_STOPPED). An answer must carry the CURRENT link: after the link changed, the old text is never delivered.
 */
export function answerProblem(settings: { read_replies: boolean; answer_replies: boolean; booking_link: string | null } | null, text: string): AnswerProblem | null {
  const link = settings?.booking_link?.trim() ?? "";
  if (!settings || !settings.read_replies || !settings.answer_replies || link === "") return "ANSWERING_STOPPED";
  return holdsBookingLink(text, link) ? null : "LINK_CHANGED";
}
