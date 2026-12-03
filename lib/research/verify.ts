/**
 * Code-side verification of AI proposals (FR-PRV-2, FR-RES-6, PRD §13.3). The AI never decides what is verified.
 * Pure functions on strings, small CPU footprint (indexOf on normalized text, no HTML parsing).
 *
 * Rules:
 *  1. The snippet must appear in the page text (whitespace-normalized; quotes/dashes folded; surrounding ellipses ignored).
 *     Not found => label AI_HYPOTHESIS, and no snippet or URL is kept.
 *  2. The claim must be supported by the snippet (numbers in the claim appear in the snippet; >= half of the claim's
 *     significant words, compared by 4-letter stem, appear). Not supported => AI_HYPOTHESIS.
 *  3. The stored snippet is at most 300 characters, cut around the claim, on word boundaries.
 *  4. Date: the proposed published_on, else a date found near the snippet. Older than the ICP freshness months => STALE.
 *  5. Two VERIFIED_SOURCE findings for the same `field` with different numeric values => both CONFLICTING.
 */
import { Finding, SNIPPET_MAX_CHARS, type ExtractionProposal } from "../contracts/research";
import { isContactField } from "./contact-details";

export const normalizeText = (s: string): string =>
  s
    .replace(/[‘’‚′]/g, "'")
    .replace(/[“”„″]/g, '"')
    .replace(/[–—−]/g, "-")
    .replace(/ /g, " ")
    .replace(/\s+/g, " ")
    .trim();

const stripEllipses = (s: string): string => s.replace(/^(\.{3}|…|\s)+/, "").replace(/(\.{3}|…|\s)+$/, "");

const MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];
const MONTH_RE = "(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)";

function monthIndex(name: string): number {
  const p = name.toLowerCase().slice(0, 3);
  return MONTHS.findIndex((m) => m.startsWith(p));
}
const iso = (y: number, m: number, d: number): string => `${String(y).padStart(4, "0")}-${String(m + 1).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
const lastDay = (y: number, m: number): number => new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
const validDate = (y: number, m: number, d: number): boolean => y >= 1990 && y <= 2100 && m >= 0 && m < 12 && d >= 1 && d <= lastDay(y, m);

/** Find the first date in a text: ISO, "2 May 2024", "May 2, 2024", or "May 2024" (month only => last day of that month). */
export function parseDateNear(text: string): string | null {
  let m = /\b(\d{4})-(\d{2})-(\d{2})\b/.exec(text);
  if (m && validDate(+m[1], +m[2] - 1, +m[3])) return iso(+m[1], +m[2] - 1, +m[3]);
  m = new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th)?\\s+${MONTH_RE}\\.?,?\\s+(\\d{4})\\b`, "i").exec(text);
  if (m && validDate(+m[3], monthIndex(m[2]), +m[1])) return iso(+m[3], monthIndex(m[2]), +m[1]);
  m = new RegExp(`\\b${MONTH_RE}\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?,?\\s+(\\d{4})\\b`, "i").exec(text);
  if (m && validDate(+m[3], monthIndex(m[1]), +m[2])) return iso(+m[3], monthIndex(m[1]), +m[2]);
  m = new RegExp(`\\b${MONTH_RE}\\.?\\s+(\\d{4})\\b`, "i").exec(text);
  if (m && validDate(+m[2], monthIndex(m[1]), 1)) return iso(+m[2], monthIndex(m[1]), lastDay(+m[2], monthIndex(m[1])));
  return null;
}

/** Every date in a text with where it starts (same formats as parseDateNear), so the one nearest to a quote can be chosen. */
export function datesIn(text: string): { date: string; at: number }[] {
  const out: { date: string; at: number }[] = [];
  const spans: [number, number][] = []; // a shorter form ("May 2024") inside a longer one ("2 May 2024") is the same date, not a second one
  const add = (re: RegExp, make: (m: RegExpExecArray) => string | null): void => {
    for (const m of text.matchAll(re)) {
      const at = m.index ?? 0;
      const end = at + m[0].length;
      if (spans.some(([a, b]) => at >= a && end <= b)) continue;
      const d = make(m as RegExpExecArray);
      if (d) {
        out.push({ date: d, at });
        spans.push([at, end]);
      }
    }
  };
  add(/\b(\d{4})-(\d{2})-(\d{2})\b/g, (m) => (validDate(+m[1], +m[2] - 1, +m[3]) ? iso(+m[1], +m[2] - 1, +m[3]) : null));
  add(new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th)?\\s+${MONTH_RE}\\.?,?\\s+(\\d{4})\\b`, "gi"), (m) => (validDate(+m[3], monthIndex(m[2]), +m[1]) ? iso(+m[3], monthIndex(m[2]), +m[1]) : null));
  add(new RegExp(`\\b${MONTH_RE}\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?,?\\s+(\\d{4})\\b`, "gi"), (m) => (validDate(+m[3], monthIndex(m[1]), +m[2]) ? iso(+m[3], monthIndex(m[1]), +m[2]) : null));
  add(new RegExp(`\\b${MONTH_RE}\\.?\\s+(\\d{4})\\b`, "gi"), (m) => (validDate(+m[2], monthIndex(m[1]), 1) ? iso(+m[2], monthIndex(m[1]), lastDay(+m[2], monthIndex(m[1]))) : null));
  return out;
}

/** True when `publishedOn` (YYYY-MM-DD) is older than `freshnessMonths` before `now`. The cutoff day is clamped to the month's length (no roll-over). */
export function isStale(publishedOn: string, now: Date, freshnessMonths: number): boolean {
  const ty = now.getUTCFullYear();
  const tm = now.getUTCMonth() - freshnessMonths;
  const first = new Date(Date.UTC(ty, tm, 1));
  const cutoff = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth(), Math.min(now.getUTCDate(), lastDay(first.getUTCFullYear(), first.getUTCMonth()))));
  const d = new Date(`${publishedOn}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.getTime() < cutoff.getTime();
}

const STOP = new Set(["with", "from", "that", "this", "have", "has", "will", "their", "they", "your", "about", "into", "over", "also", "been", "were", "which"]);
const stems = (s: string): Set<string> =>
  new Set(
    (s.toLowerCase().match(/[a-z0-9]{4,}/g) ?? [])
      .filter((w) => !STOP.has(w) && !/^\d+$/.test(w))
      .map((w) => w.slice(0, 4)),
  );
const numbers = (s: string): string[] => (s.match(/\d[\d,.]*/g) ?? []).map((n) => n.replace(/[,.]+$/, "").replace(/,/g, ""));

/** Claim supported by snippet? Numbers must all appear; at least half of the claim's significant words must appear. */
export function isClaimSupported(claim: string, snippet: string): boolean {
  const snipNums = new Set(numbers(snippet));
  for (const n of numbers(claim)) if (!snipNums.has(n)) return false;
  const claimStems = stems(claim);
  if (claimStems.size === 0) return true;
  const snipStems = stems(snippet);
  let hit = 0;
  for (const s of claimStems) if (snipStems.has(s)) hit += 1;
  return hit / claimStems.size >= 0.5;
}

/** Cut `snippet` to <= max chars, centred on the first claim word found, on word boundaries. */
export function truncateAroundClaim(snippet: string, claim: string, max: number = SNIPPET_MAX_CHARS): string {
  if (snippet.length <= max) return snippet;
  const lower = snippet.toLowerCase();
  let anchor = 0;
  const words = (claim.toLowerCase().match(/[a-z0-9]{4,}/g) ?? []).sort((a, b) => b.length - a.length);
  for (const w of words) {
    const i = lower.indexOf(w);
    if (i >= 0) {
      anchor = i + Math.floor(w.length / 2);
      break;
    }
  }
  let start = Math.max(0, Math.min(anchor - Math.floor(max / 2), snippet.length - max));
  let end = start + max;
  if (start > 0) {
    const sp = snippet.indexOf(" ", start);
    if (sp >= 0 && sp < anchor) start = sp + 1;
  }
  if (end < snippet.length) {
    const sp = snippet.lastIndexOf(" ", end);
    if (sp > anchor) end = sp;
  }
  return snippet.slice(start, end).trim();
}

export interface VerifyContext {
  pageText: string;
  sourceUrl: string;
  /** ISO datetime of retrieval. */
  retrievedAt: string;
  now: Date;
  freshnessMonths: number;
  newId?: () => string;
}

type Proposed = ExtractionProposal["findings"][number];

const defaultId = (): string => globalThis.crypto.randomUUID();

const FIELD_ALIASES: Record<string, string> = {
  headcount: "employee_count",
  employees: "employee_count",
  employee_numbers: "employee_count",
  number_of_employees: "employee_count",
  staff_count: "employee_count",
  team_size: "employee_count",
  company_size: "employee_count",
  sector: "industry",
  industry_sector: "industry",
  vertical: "industry",
  name: "company_name",
  legal_name: "company_name",
  company: "company_name",
};

/** The model's free-text field name as one of our names: lower case, words joined by "_", known synonyms mapped (so conflict and size checks see it). */
export function canonicalField(field: string): string {
  const k = field.trim().toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "");
  return FIELD_ALIASES[k] ?? k;
}

const SIGNAL_WORDS: Record<string, RegExp> = {
  hiring: /\b(hiring|vacanc\w*|open (?:role|position)s?|job openings?|recruit\w*|join our team|careers?)\b/i,
  expansion: /\b(expan\w*|new (?:office|depot|branch|site|location|plant|facility|factory|warehouse|store|market)s?|opening|opened|launch\w*|growing|growth|scal\w*|acquir\w*|acquisition)\b/i,
  funding: /\b(fund\w*|raised|series [a-e]|seed round|investment|investors?|venture)\b/i,
};

/** A signal type counts only when the quote itself is about it; otherwise the fact stays, but without the signal (so it cannot make C3 or C4 MET). */
const signalSupported = (type: string, text: string): boolean => (SIGNAL_WORDS[type] ? SIGNAL_WORDS[type].test(text) : true);

/** Verify one proposed finding against the fetched page text and return a contract Finding. */
export function verifyFinding(p: Proposed, ctx: VerifyContext): Finding {
  const newId = ctx.newId ?? defaultId;
  const field = p.field ? canonicalField(p.field) : undefined;
  const base = { id: newId(), claim: p.claim, ...(field ? { field } : {}) };
  const page = normalizeText(ctx.pageText);
  const wanted = stripEllipses(normalizeText(p.snippet));
  const at = wanted.length >= 8 ? page.indexOf(wanted) : -1; // case-sensitive, exact after normalization
  if (at < 0 || !isClaimSupported(p.claim, wanted)) {
    return Finding.parse({ ...base, label: "AI_HYPOTHESIS" }); // no snippet, no URL: nothing pretends to be sourced
  }
  const snippet = truncateAroundClaim(wanted, p.claim);
  const signalType = p.signal_type && signalSupported(p.signal_type, `${p.claim} ${wanted}`) ? p.signal_type : undefined;
  // The date must be on the page: a date the model proposes is used only when that exact date is written near the quote; otherwise
  // the date nearest to the quote is used (inside the quote first), never an invented one (M4 audit, M4-I12).
  const from = Math.max(0, at - 200);
  const nearby = page.slice(from, at + wanted.length + 200);
  const found = datesIn(nearby).map((d) => ({ date: d.date, dist: Math.max(0, from + d.at < at ? at - (from + d.at) : from + d.at - (at + wanted.length)) }));
  const proposed = p.published_on && found.some((d) => d.date === p.published_on) ? p.published_on : undefined;
  const nearest = [...found].sort((a, b) => a.dist - b.dist)[0]?.date;
  const publishedOn = proposed ?? nearest ?? undefined;
  const label = publishedOn && isStale(publishedOn, ctx.now, ctx.freshnessMonths) ? "STALE" : "VERIFIED_SOURCE";
  return Finding.parse({
    ...base,
    ...(signalType ? { signal_type: signalType } : {}),
    label,
    source_url: ctx.sourceUrl,
    retrieved_at: ctx.retrievedAt,
    snippet,
    ...(publishedOn ? { published_on: publishedOn } : {}),
  });
}

/** Verify a whole extraction proposal: findings are checked; hypotheses are stored as AI_HYPOTHESIS without a snippet. */
export function verifyExtraction(proposal: ExtractionProposal, ctx: VerifyContext): Finding[] {
  const newId = ctx.newId ?? defaultId;
  const out = proposal.findings.map((f) => verifyFinding(f, ctx));
  for (const h of proposal.hypotheses) out.push(Finding.parse({ id: newId(), claim: h.claim, label: "AI_HYPOTHESIS" }));
  return out;
}

/** Default value extractor for conflict detection: the sorted numbers in the claim, or null if none. */
export function numericValue(f: Finding): string | null {
  const n = numbers(f.claim);
  return n.length ? [...new Set(n)].sort().join("|") : null;
}

const EMPLOYEE_WORDS = "(?:full[- ]time\\s+|permanent\\s+)?(?:employees?|staff|people|colleagues|team members|workers)";

/**
 * Employee count stated in a claim, as a range (a single number has lo === hi). "Has 120 employees" -> 120..120,
 * "between 50 and 100 staff" -> 50..100, "1,200 people" -> 1200..1200. Falls back to the first number that is not a year.
 * Null when the text has no usable number. Pure; never guesses.
 */
export function parseEmployeeRange(text: string): { lo: number; hi: number } | null {
  // "1.2k" and "5K" are thousands; a decimal that is not a thousands form is never read as its integer part (M4 audit 2026-11-25).
  const t = text
    .replace(/(\d),(\d{3})/g, "$1$2")
    .replace(/(\d+(?:\.\d+)?)\s*k\b/gi, (_m, n: string) => String(Math.round(parseFloat(n) * 1000)))
    .replace(/\d+\.\d+/g, " ");
  const range = new RegExp(`(\\d+)\\s*(?:-|to|and)\\s*(\\d+)\\s*\\+?\\s*${EMPLOYEE_WORDS}`, "i").exec(t);
  if (range) {
    const a = +range[1];
    const b = +range[2];
    return { lo: Math.min(a, b), hi: Math.max(a, b) };
  }
  const single = new RegExp(`(\\d+)\\s*\\+?\\s*${EMPLOYEE_WORDS}`, "i").exec(t);
  if (single) return { lo: +single[1], hi: +single[1] };
  const loose = (t.match(/\d+/g) ?? []).map(Number).find((n) => !(n >= 1900 && n <= 2100));
  return loose === undefined ? null : { lo: loose, hi: loose };
}

/** Value used to compare findings of the same field: the employee range for `employee_count`, else the numbers in the claim. */
export function factValue(f: Finding): string | null {
  if (isContactField(f.field)) return null; // contact details are shown, never compared or scored
  if (f.field === "employee_count") {
    const r = parseEmployeeRange(f.claim);
    return r ? `${r.lo}-${r.hi}` : null;
  }
  return numericValue(f);
}

/**
 * Detect conflicting values for the same `field` across VERIFIED_SOURCE and REGISTRY findings (possibly from several pages).
 * All findings in a conflicting group become CONFLICTING (both sides kept, never silently picked).
 * STALE and AI_HYPOTHESIS findings never take part: an old value differing from a fresh one is expected.
 */
export function markConflicts(findings: Finding[], valueOf: (f: Finding) => string | null = factValue): Finding[] {
  const groups = new Map<string, { f: Finding; v: string }[]>();
  for (const f of findings) {
    if ((f.label !== "VERIFIED_SOURCE" && f.label !== "REGISTRY") || !f.field) continue;
    const v = valueOf(f);
    if (v === null) continue;
    const g = groups.get(f.field) ?? [];
    g.push({ f, v });
    groups.set(f.field, g);
  }
  const conflicting = new Set<string>();
  for (const g of groups.values()) {
    if (new Set(g.map((x) => x.v)).size > 1) for (const x of g) conflicting.add(x.f.id);
  }
  return findings.map((f) => (conflicting.has(f.id) ? { ...f, label: "CONFLICTING" as const } : f));
}
