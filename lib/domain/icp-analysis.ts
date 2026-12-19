/**
 * CR-007 (M4c): everything computed by CODE from an ICP version. Pure, no I/O, no AI text.
 * Verified-only rule: a value is "Verified on your website" only when it carries a quote that code found (evidence entry or item snippet);
 * every other value is "From you". A missing value is Not known and is shown as missing with a question.
 */
import type {
  BusinessInfo,
  CustomerType,
  IcpAnalysis,
  IcpConfidence,
  IcpDraftInput,
  IcpEvidence,
  IcpItem,
  IcpProfile,
  IcpSection,
  IcpVersion,
  QualificationItem,
} from "@/lib/contracts";

export const ICP_SECTIONS: readonly IcpSection[] = [
  "offering",
  "customer_type",
  "industries",
  "countries",
  "employees",
  "signals",
  "exclusions",
  "pain_points",
  "desired_outcomes",
  "buying_triggers",
  "decision_roles",
  "objections",
  "purchasing",
];

/** Without these three sections the ICP is not usable (confidence formula, missing questions). */
export const CRITICAL_SECTIONS: readonly IcpSection[] = ["industries", "countries", "offering"];

/** The body of an ICP version that analysis and merging work on. */
export interface IcpBody {
  criteria: IcpDraftInput;
  profile: IcpProfile;
  evidence: IcpEvidence[];
}

export const emptyProfile = (): IcpProfile => ({ offering: [], customer_type: null, pain_points: [], desired_outcomes: [], buying_triggers: [], decision_roles: [], objections: [], purchasing: [] });
export const emptyCriteria = (): IcpDraftInput => ({ industries: [], countries: [], signals: [], exclusions: [], freshness_months: 12 });

/** A complete ICP has at least one customer industry and one country (FR-ICP-4). */
export const isComplete = (c: Pick<IcpDraftInput, "industries" | "countries">): boolean => c.industries.length > 0 && c.countries.length > 0;

// ---------------------------------------------------------------------------------------------------------------------
// Per-section state: how many items, and how many of them are backed by a found quote.
// ---------------------------------------------------------------------------------------------------------------------

const norm = (s: string): string => s.trim().replace(/\s+/g, " ").toLowerCase();
const evidenceBacked = (e: IcpEvidence): boolean => e.basis === "stated" && !!e.snippet && !!e.source_url;

/** True when the criteria value `value` of `field` is backed by a stated evidence entry with a quote. */
function backed(evidence: readonly IcpEvidence[], field: IcpEvidence["field"], value: string | undefined): boolean {
  return evidence.some((e) => e.field === field && evidenceBacked(e) && (value === undefined || e.value === undefined || norm(e.value) === norm(value)));
}

/** M4c audit D2: a value an earlier version of the method saved as an AI guess (`basis: "inferred"`). It is not verified and the user did not give it. */
export function unverifiedEarlier(evidence: readonly IcpEvidence[], field: IcpEvidence["field"], value: string | undefined): boolean {
  return evidence.some((e) => e.field === field && e.basis === "inferred" && (value === undefined || e.value === undefined || norm(e.value) === norm(value)));
}

export interface SectionCount {
  verified: number;
  fromYou: number;
}

export function sectionCount(section: IcpSection, body: IcpBody): SectionCount {
  const { criteria: c, profile: p, evidence: ev } = body;
  const fromList = (values: readonly string[], field: IcpEvidence["field"]): SectionCount => {
    const verified = values.filter((v) => backed(ev, field, v)).length;
    const earlier = values.filter((v) => !backed(ev, field, v) && unverifiedEarlier(ev, field, v)).length; // counted as neither verified nor From you
    return { verified, fromYou: values.length - verified - earlier };
  };
  const fromItems = (list: readonly IcpItem[]): SectionCount => {
    const verified = list.filter((i) => i.label === "VERIFIED_ON_SITE" && !!i.snippet && !!i.source_url).length;
    return { verified, fromYou: list.length - verified };
  };
  switch (section) {
    case "industries":
      return fromList(c.industries, "industries");
    case "countries":
      return fromList(c.countries, "countries");
    case "signals":
      return fromList(c.signals, "signals");
    case "exclusions":
      return fromList(c.exclusions, "exclusions");
    case "employees": {
      if (c.employees_min === undefined || c.employees_max === undefined) return { verified: 0, fromYou: 0 };
      if (backed(ev, "employees", undefined)) return { verified: 1, fromYou: 0 };
      return unverifiedEarlier(ev, "employees", undefined) ? { verified: 0, fromYou: 0 } : { verified: 0, fromYou: 1 };
    }
    case "customer_type": {
      const t = p.customer_type;
      if (!t) return { verified: 0, fromYou: 0 };
      return t.label === "VERIFIED_ON_SITE" && t.snippet && t.source_url ? { verified: 1, fromYou: 0 } : { verified: 0, fromYou: 1 };
    }
    default:
      return fromItems(p[section]);
  }
}

const filled = (n: SectionCount): boolean => n.verified + n.fromYou > 0;

// ---------------------------------------------------------------------------------------------------------------------
// Qualification (decision 6)
// ---------------------------------------------------------------------------------------------------------------------

const list = (v: readonly string[]): string => v.join(", ");

/** must_have: customer industry and country. good_to_have: size and signals, only when present. disqualifying: each exclusion. */
export function buildQualification(c: IcpDraftInput): QualificationItem[] {
  const out: QualificationItem[] = [];
  if (c.industries.length > 0) out.push({ kind: "must_have", from: "industries", criterion: "C1_industry", text: `The company's industry matches one of: ${list(c.industries)}` });
  if (c.countries.length > 0) out.push({ kind: "must_have", from: "countries", criterion: "COUNTRY", text: `The company is in one of these countries: ${list(c.countries)}` });
  if (c.employees_min !== undefined && c.employees_max !== undefined) {
    out.push({ kind: "good_to_have", from: "employees", criterion: "C2_size", text: `The company has between ${c.employees_min} and ${c.employees_max} employees` });
  }
  if (c.signals.includes("expansion")) out.push({ kind: "good_to_have", from: "signals", criterion: "C3_expansion", text: "The company shows signs of expansion" });
  if (c.signals.includes("hiring")) out.push({ kind: "good_to_have", from: "signals", criterion: "C4_hiring", text: "The company is hiring" });
  for (const x of c.exclusions) out.push({ kind: "disqualifying", from: "exclusions", criterion: "EXCLUSION", text: `Not a fit: ${x}`.slice(0, 300) });
  return out;
}

// ---------------------------------------------------------------------------------------------------------------------
// Confidence (owner request 2026-12-01): exact points from what the owner must fill in, the detail the website or the owner gave, and how well it is backed.
//   score = round(60 x required filled / 5 + 20 x detail sections filled / 6 + 20 x verified share)
//   required (5): what you sell, customer industries, customer countries, the niche, the company size (both ends)
//   detail (6):   customer type, customer problems, results wanted, buying triggers, objections, how they buy (only counted when found)
// Sections that are no longer asked for (exclusions, decision roles, buying signals) do not count for or against the score.
// ---------------------------------------------------------------------------------------------------------------------

export const REQUIRED_LABELS = ["What you sell", "Customer industries", "Customer countries", "Niche", "Company size"] as const;
export const DETAIL_SECTIONS: readonly IcpSection[] = ["customer_type", "pain_points", "desired_outcomes", "buying_triggers", "objections", "purchasing"];
const REQUIRED_POINTS = 60;
const DETAIL_POINTS = 20;
const BACKING_POINTS = 20;
const round1 = (n: number): number => Math.round(n * 10) / 10;

export const CONFIDENCE_FORMULA =
  "score = round(60 x required fields filled / 5 + 20 x detail sections filled / 6 + 20 x share of items verified on your website). Required: what you sell, customer industries, customer countries, your niche and the company size. HIGH needs 80 or more with every required field filled and at least 3 detail sections; MEDIUM is 50 or more; LOW is below.";

export function computeConfidence(body: IcpBody): IcpConfidence {
  const { criteria: c } = body;
  const requiredState: [string, boolean][] = [
    [REQUIRED_LABELS[0], filled(sectionCount("offering", body))],
    [REQUIRED_LABELS[1], filled(sectionCount("industries", body))],
    [REQUIRED_LABELS[2], filled(sectionCount("countries", body))],
    [REQUIRED_LABELS[3], !!c.niche],
    [REQUIRED_LABELS[4], c.employee_size_mode === "role_selection" || (c.employees_min !== undefined && c.employees_max !== undefined)],
  ];
  const requiredFilled = requiredState.filter(([, ok]) => ok).length;
  const detailFilled = DETAIL_SECTIONS.filter((s) => filled(sectionCount(s, body))).length;
  let sectionsVerified = 0;
  let sectionsFromYou = 0;
  let itemsVerified = 0;
  let itemsFromYou = 0;
  for (const s of ICP_SECTIONS) {
    const n = sectionCount(s, body);
    itemsVerified += n.verified;
    itemsFromYou += n.fromYou;
    if (!filled(n)) continue;
    if (n.verified > 0) sectionsVerified += 1;
    else sectionsFromYou += 1;
  }
  if (c.niche) itemsFromYou += 1; // the niche is always the owner's own choice
  const verifiedShare = itemsVerified + itemsFromYou === 0 ? 0 : itemsVerified / (itemsVerified + itemsFromYou);
  const requiredPts = (REQUIRED_POINTS * requiredFilled) / requiredState.length;
  const detailPts = (DETAIL_POINTS * detailFilled) / DETAIL_SECTIONS.length;
  const backingPts = BACKING_POINTS * verifiedShare;
  const score = Math.round(requiredPts + detailPts + backingPts);
  const level = score >= 80 && requiredFilled === requiredState.length && detailFilled >= 3 ? "HIGH" : score >= 50 ? "MEDIUM" : "LOW";
  const total = ICP_SECTIONS.length;
  const missingRequired = requiredState.filter(([, ok]) => !ok).map(([label]) => label);
  const explanation = `${level} confidence (${score} out of 100): ${requiredFilled} of ${requiredState.length} required fields filled, ${detailFilled} of ${DETAIL_SECTIONS.length} detail sections found, ${itemsVerified} of ${itemsVerified + itemsFromYou} items verified on your website.${missingRequired.length ? ` Still to fill in: ${missingRequired.join(", ")}.` : ""}`;
  return {
    level,
    score,
    explanation: explanation.slice(0, 600),
    inputs: { sections_total: total, sections_verified: sectionsVerified, sections_from_you: sectionsFromYou, sections_missing: total - sectionsVerified - sectionsFromYou, items_verified: itemsVerified, items_from_you: itemsFromYou },
    breakdown: {
      parts: [
        { key: "required", label: "Required fields", filled: requiredFilled, of: requiredState.length, points: round1(requiredPts), max: REQUIRED_POINTS },
        { key: "details", label: "Detail found", filled: detailFilled, of: DETAIL_SECTIONS.length, points: round1(detailPts), max: DETAIL_POINTS },
        { key: "backing", label: "Verified on your website", filled: itemsVerified, of: itemsVerified + itemsFromYou, points: round1(backingPts), max: BACKING_POINTS },
      ],
      missing_required: missingRequired,
    },
  };
}

// ---------------------------------------------------------------------------------------------------------------------
// Missing information (decision 5, 8): fixed questions. No AI text.
// ---------------------------------------------------------------------------------------------------------------------

const QUESTIONS: Record<IcpSection, string> = {
  offering: "What do you sell? Describe your main product or service in one or two lines.",
  customer_type: "Do you sell to businesses (B2B), to consumers (B2C), to both, or something else?",
  industries: "Which industries or kinds of customers do you sell to? Name the ones that buy most.",
  countries: "Which countries do you want to sell in?",
  employees: "Roughly how many employees do your best customers have? (Optional)",
  signals: "Are there signs that a company needs you now, such as growing or hiring? (Optional)",
  exclusions: "Is there a kind of customer you do not want or cannot serve? (Optional)",
  pain_points: "What problems do your customers have before they buy from you?",
  desired_outcomes: "What result do your customers want to get from your product or service?",
  buying_triggers: "What event makes a customer start looking for what you sell?",
  decision_roles: "Which job roles usually decide or sign off on buying from you? (Roles only, no names)",
  objections: "What reasons do customers give for not buying, or for waiting?",
  purchasing: "How do customers buy from you, such as price range, contract length or how long the decision takes?",
};

export type MissingItem = IcpAnalysis["missing"][number];

export function missingFor(body: IcpBody): MissingItem[] {
  const type: CustomerType | null = body.profile.customer_type?.value ?? null;
  const out: MissingItem[] = [];
  for (const s of ICP_SECTIONS) {
    if (filled(sectionCount(s, body))) continue;
    // A consumer ICP never asks for company size or company roles.
    if (type === "B2C" && (s === "employees" || s === "decision_roles")) continue;
    out.push({ section: s, critical: CRITICAL_SECTIONS.includes(s), question: QUESTIONS[s] });
  }
  return out;
}

// ---------------------------------------------------------------------------------------------------------------------
// Validation recommendations (decision 8): fixed templates chosen by what is missing.
// ---------------------------------------------------------------------------------------------------------------------

const VALIDATION: Record<string, { text: string; when: (m: ReadonlySet<IcpSection>) => boolean }> = {
  customer_interviews: {
    text: "Interview five to ten recent customers: ask what problem they had, what made them start looking, and what result they wanted.",
    when: (m) => m.has("pain_points") || m.has("desired_outcomes") || m.has("buying_triggers"),
  },
  short_survey: {
    text: "Send a short survey to current customers asking which industry they are in, what they bought and why.",
    when: (m) => m.has("industries") || m.has("customer_type") || m.has("pain_points"),
  },
  crm_review: {
    text: "Review your CRM: list your best customers, check which industries, countries and company sizes they share.",
    when: (m) => m.has("industries") || m.has("countries") || m.has("employees"),
  },
  sales_call_review: {
    text: "Listen to or read notes from recent sales calls: note who decided, which objections came up and how long the decision took.",
    when: (m) => m.has("objections") || m.has("decision_roles") || m.has("purchasing"),
  },
  won_deals_review: {
    text: "Review your last won deals and last lost deals: what did the won ones have in common that the lost ones did not?",
    when: (m) => m.has("offering") || m.has("exclusions") || m.has("signals") || m.size === 0,
  },
};

export function validationFor(missing: readonly MissingItem[]): { id: string; text: string }[] {
  const set = new Set(missing.map((m) => m.section));
  return Object.entries(VALIDATION)
    .filter(([, v]) => v.when(set))
    .map(([id, v]) => ({ id, text: v.text }));
}

/** The whole analysis for a version body, computed by code. */
export function analyze(body: IcpBody): IcpAnalysis {
  const missing = missingFor(body);
  return { qualification: buildQualification(body.criteria), confidence: computeConfidence(body), missing, validation: validationFor(missing) };
}

// ---------------------------------------------------------------------------------------------------------------------
// Labels on save (decision 1): the SERVER sets labels. Client labels, snippets and source urls are ignored.
// ---------------------------------------------------------------------------------------------------------------------

type ProfileListKey = "offering" | "pain_points" | "desired_outcomes" | "buying_triggers" | "decision_roles" | "objections" | "purchasing";
const PROFILE_LISTS: readonly ProfileListKey[] = ["offering", "pain_points", "desired_outcomes", "buying_triggers", "decision_roles", "objections", "purchasing"];

const cleanText = (s: string): string => s.trim().replace(/\s+/g, " ");

/**
 * An item keeps its label and quote only when the same text exists in the same section of the base version
 * and that base item is itself verified with a quote. A new or changed item becomes FROM_YOU with no quote.
 */
export function relabelItems(sent: readonly { text: string }[], base: readonly IcpItem[]): IcpItem[] {
  const seen = new Set<string>();
  const out: IcpItem[] = [];
  for (const it of sent) {
    const text = cleanText(it.text);
    const key = norm(text);
    if (!text || seen.has(key)) continue;
    seen.add(key);
    const old = base.find((b) => norm(b.text) === key);
    if (old && old.label === "VERIFIED_ON_SITE" && old.snippet && old.source_url) out.push({ text: old.text, label: "VERIFIED_ON_SITE", snippet: old.snippet, source_url: old.source_url });
    else out.push({ text, label: "FROM_YOU" });
  }
  return out;
}

/**
 * Applies decision 1 to a save. `sent` is what the client posted (criteria and profile); `base` is the same-section data of `base_version`
 * (or null). Evidence is rebuilt from the base: a value without a stated, quoted evidence entry in the base is From you.
 */
export function relabelOnSave(sent: { criteria: IcpDraftInput; profile?: Partial<IcpProfile> | undefined }, base: IcpBody | null): IcpBody {
  const b: IcpBody = base ?? { criteria: emptyCriteria(), profile: emptyProfile(), evidence: [] };
  const c = sent.criteria;
  const keepEvidence = (field: IcpEvidence["field"], values: readonly string[]): IcpEvidence[] =>
    values.flatMap((v) => {
      const hit = b.evidence.find((e) => e.field === field && evidenceBacked(e) && e.value !== undefined && norm(e.value) === norm(v));
      return hit ? [{ ...hit, value: v }] : [];
    });
  const evidence: IcpEvidence[] = [
    ...keepEvidence("industries", c.industries),
    ...keepEvidence("countries", c.countries),
    ...keepEvidence("signals", c.signals),
    ...keepEvidence("exclusions", c.exclusions),
  ];
  if (c.employees_min !== undefined && c.employees_max !== undefined && c.employees_min === b.criteria.employees_min && c.employees_max === b.criteria.employees_max) {
    const e = b.evidence.find((x) => x.field === "employees" && evidenceBacked(x));
    if (e) evidence.push(e);
  }
  // M4c audit H2: a value an earlier method saved as an AI guess keeps that mark when the version is saved again; it must never turn into "From you".
  const carry = (field: IcpEvidence["field"], values: readonly string[]): void => {
    for (const v of values) {
      if (evidence.some((e) => e.field === field && evidenceBacked(e) && e.value !== undefined && norm(e.value) === norm(v))) continue;
      const hit = b.evidence.find((e) => e.field === field && e.basis === "inferred" && (e.value === undefined || norm(e.value) === norm(v)));
      if (hit && !evidence.includes(hit)) evidence.push({ ...hit });
    }
  };
  carry("industries", c.industries);
  carry("countries", c.countries);
  carry("signals", c.signals);
  carry("exclusions", c.exclusions);
  if (c.employees_min !== undefined && c.employees_min === b.criteria.employees_min && c.employees_max === b.criteria.employees_max) {
    const hit = b.evidence.find((x) => x.field === "employees" && x.basis === "inferred");
    if (hit && !evidence.includes(hit)) evidence.push({ ...hit });
  }

  const profile = emptyProfile();
  const sp = sent.profile ?? {};
  for (const k of PROFILE_LISTS) profile[k] = relabelItems(sp[k] ?? [], b.profile[k]);
  const t = sp.customer_type;
  if (t) {
    const old = b.profile.customer_type;
    profile.customer_type = old && old.value === t.value && old.label === "VERIFIED_ON_SITE" && old.snippet && old.source_url ? { ...old } : { value: t.value, label: "FROM_YOU" };
  }
  return { criteria: { ...c }, profile, evidence };
}

// ---------------------------------------------------------------------------------------------------------------------
// Regenerate one section (decision 9): take ONLY the requested sections from the fresh result, copy the rest from the base.
// ---------------------------------------------------------------------------------------------------------------------

const CRITERIA_FIELD: Partial<Record<IcpSection, IcpEvidence["field"]>> = { industries: "industries", countries: "countries", employees: "employees", signals: "signals", exclusions: "exclusions" };

const sameText = (a: string, b: string): boolean => a.trim().toLowerCase() === b.trim().toLowerCase();
/** The user's own values of a criteria list: those no website quote backs. A regenerate never throws them away (M4c audit D6). */
const userValuesOf = (b: IcpBody, field: IcpEvidence["field"], values: readonly string[]): string[] =>
  values.filter((v) => !b.evidence.some((e) => e.field === field && e.value !== undefined && sameText(e.value, v)) && !unverifiedEarlier(b.evidence, field, v));
const withUserValues = (fresh: readonly string[], user: readonly string[]): string[] => [...fresh, ...user.filter((u) => !fresh.some((f) => sameText(f, u)))];
const LIST_CAP = (s: IcpSection): number => (s === "offering" ? 10 : 6);

export function mergeSections(base: IcpBody | null, fresh: IcpBody, sections: readonly IcpSection[]): IcpBody {
  const b: IcpBody = base ?? { criteria: emptyCriteria(), profile: emptyProfile(), evidence: [] };
  const take = new Set(sections);
  const criteria: IcpDraftInput = { ...b.criteria };
  const profile: IcpProfile = { ...b.profile };
  let evidence = [...b.evidence];
  for (const s of take) {
    const field = CRITERIA_FIELD[s];
    if (field) evidence = evidence.filter((e) => e.field !== field).concat(fresh.evidence.filter((e) => e.field === field));
    switch (s) {
      case "industries":
        criteria.industries = withUserValues(fresh.criteria.industries, userValuesOf(b, "industries", b.criteria.industries));
        break;
      case "countries":
        criteria.countries = withUserValues(fresh.criteria.countries, userValuesOf(b, "countries", b.criteria.countries));
        break;
      case "signals":
        criteria.signals = [...new Set([...fresh.criteria.signals, ...userValuesOf(b, "signals", b.criteria.signals)])] as typeof criteria.signals;
        break;
      case "exclusions":
        criteria.exclusions = withUserValues(fresh.criteria.exclusions, userValuesOf(b, "exclusions", b.criteria.exclusions));
        break;
      case "employees":
        {
          const userSize = b.criteria.employees_min !== undefined && !b.evidence.some((e) => e.field === "employees"); // any entry (stated or an earlier guess) means it is not the user's
          delete criteria.employees_min;
          delete criteria.employees_max;
          if (fresh.criteria.employees_min !== undefined && fresh.criteria.employees_max !== undefined) {
            criteria.employees_min = fresh.criteria.employees_min;
            criteria.employees_max = fresh.criteria.employees_max;
          } else if (userSize) {
            criteria.employees_min = b.criteria.employees_min;
            criteria.employees_max = b.criteria.employees_max;
          }
        }
        break;
      case "customer_type":
        profile.customer_type = fresh.profile.customer_type ?? (b.profile.customer_type?.label === "FROM_YOU" ? b.profile.customer_type : null);
        break;
      default: {
        const mine = (b.profile[s] ?? []).filter((i) => i.label === "FROM_YOU" && !fresh.profile[s].some((f) => sameText(f.text, i.text)));
        profile[s] = [...mine, ...fresh.profile[s]].slice(0, LIST_CAP(s)); // the user's own items first, as in addUserItems
      }
    }
  }
  return { criteria, profile, evidence };
}

// ---------------------------------------------------------------------------------------------------------------------
// business_info mapping WITHOUT the model (decision 3): each non-empty line of a field becomes one FROM_YOU item for its section.
// ---------------------------------------------------------------------------------------------------------------------

/** Field to section, and the prefix that keeps the meaning of the line. (testimonials say what customers got: desired outcomes.) */
export const BUSINESS_INFO_MAP: Record<string, { section: IcpSection; prefix: string }> = {
  offering: { section: "offering", prefix: "" },
  value_proposition: { section: "offering", prefix: "Value: " },
  differentiator: { section: "offering", prefix: "What sets us apart: " },
  best_customers: { section: "industries", prefix: "" },
  customer_problems: { section: "pain_points", prefix: "" },
  testimonials: { section: "desired_outcomes", prefix: "Customers say: " },
  price_range: { section: "purchasing", prefix: "Price range: " },
};

/** Splits a field into lines, drops bullets and numbering, empty lines and repeats (case-insensitive). */
export function splitLines(text: string | undefined): string[] {
  if (!text) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = cleanText(raw.replace(/^\s*(?:[-*•‣◦]+|\d{1,2}[.)])\s+/, ""));
    if (!line || seen.has(line.toLowerCase())) continue;
    seen.add(line.toLowerCase());
    out.push(line);
  }
  return out;
}

export interface UserSectionItems {
  industries: string[];
  profile: Pick<IcpProfile, ProfileListKey>;
}

/** Items from the direct fields of business_info (not pasted_text or documents, which are sources for extraction). Capped like the profile lists. */
export function businessInfoItems(info: BusinessInfo | undefined): UserSectionItems {
  const profile: Pick<IcpProfile, ProfileListKey> = { offering: [], pain_points: [], desired_outcomes: [], buying_triggers: [], decision_roles: [], objections: [], purchasing: [] };
  const industries: string[] = [];
  if (!info) return { industries, profile };
  for (const [field, { section, prefix }] of Object.entries(BUSINESS_INFO_MAP)) {
    const value = (info as Record<string, unknown>)[field];
    for (const line of splitLines(typeof value === "string" ? value : undefined)) {
      if (section === "industries") {
        const t = line.slice(0, 100).trim();
        if (!industries.some((x) => norm(x) === norm(t)) && industries.length < 20) industries.push(t);
      } else {
        const key = section as ProfileListKey;
        const cap = key === "offering" ? 10 : 6;
        const text = `${prefix}${line}`.slice(0, 300).trim();
        if (profile[key].length < cap && !profile[key].some((x) => norm(x.text) === norm(text))) profile[key].push({ text, label: "FROM_YOU" });
      }
    }
  }
  return { industries, profile };
}

/** Adds the user's own items to a body: the user's items come first; a text that the site also verified keeps the verified item. Evidence is untouched. */
export function addUserItems(body: IcpBody, user: UserSectionItems): IcpBody {
  const profile: IcpProfile = { ...body.profile };
  for (const k of PROFILE_LISTS) {
    const cap = k === "offering" ? 10 : 6;
    const siteTexts = new Set(profile[k].map((i) => norm(i.text)));
    // M4c audit D9: whatever a task file says, user items are From you with no quote (the labels in a context file are never trusted)
    const mine: IcpItem[] = user.profile[k].filter((i) => !siteTexts.has(norm(i.text))).map((i) => ({ text: i.text, label: "FROM_YOU" as const }));
    profile[k] = [...mine, ...profile[k]].slice(0, cap);
  }
  const have = new Set(body.criteria.industries.map(norm));
  const mineIndustries = user.industries.filter((x) => !have.has(norm(x)));
  return { criteria: { ...body.criteria, industries: [...mineIndustries, ...body.criteria.industries].slice(0, 20) }, profile, evidence: body.evidence };
}

/** The body of a stored version (older versions have no profile). */
export function bodyOf(v: Pick<IcpVersion, "criteria" | "profile" | "evidence">): IcpBody {
  return { criteria: v.criteria, profile: v.profile ?? emptyProfile(), evidence: v.evidence ?? [] };
}
