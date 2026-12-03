/**
 * Section helpers for the deeper ICP page (CR-007, M4c). Pure functions, no React: easy to test.
 * VERIFIED-ONLY: an item is "Verified on your website" only when a quote found by code backs it; every other value is "From you";
 * a section with no value is "Not known". There is no other label. The SERVER sets labels on save; this file never decides them,
 * it only shows what the server saved and builds the request body (a client label is ignored by the server).
 */
import { SIZE_BOTH_REQUIRED } from "./size";
import {
  SaveIcpInput,
  type BusinessInfo,
  type CustomerType,
  type IcpItem,
  type IcpLabel,
  type IcpProfile,
  type IcpSection,
  type IcpSignal,
  type IcpVersion,
} from "@/lib/contracts/icp";

/** `EARLIER_VERSION` (UI only): an earlier version of the method saved this as an AI guess. Not verified, and not from the user. */
export type DisplayLabel = IcpLabel | "EARLIER_VERSION";

export interface DisplayItem {
  text: string;
  label: DisplayLabel;
  snippet?: string;
  source_url?: string;
}

export type SectionBadge = "VERIFIED" | "FROM_YOU" | "MIXED" | "NOT_KNOWN" | "EARLIER";

export type SectionKind = "lines" | "countries" | "employees" | "signals" | "customer_type";

export interface SectionMeta {
  title: string;
  kind: SectionKind;
  /** One plain sentence under the title. */
  help: string;
  /** Used as the label of the edit field. */
  fieldLabel: string;
  placeholder?: string;
  /** Maximum number of items and characters per item (from the contract). */
  maxItems: number;
  maxChars: number;
}

export const SECTION_ORDER: IcpSection[] = [
  "offering",
  "customer_type",
  "industries",
  "countries",
  "employees",
  "pain_points",
  "desired_outcomes",
  "buying_triggers",
  "objections",
  "purchasing",
];

/**
 * Owner request 2026-11-30: "Who you do not serve" (exclusions) and "Who decides (roles)" are no longer shown. Their values stay in the data (exclusions still
 * narrow the company search); they just have no card. Every other section is shown only when the website (or the owner) gave a value, except these:
 * the three key sections, which the ICP needs, and the company size, which always offers an input when nothing is known.
 */
export const ALWAYS_SHOWN: readonly IcpSection[] = ["offering", "industries", "countries", "employees"];

export const SECTION_META: Record<IcpSection, SectionMeta> = {
  offering: { title: "What you sell", kind: "lines", help: "Your own products and services. This is kept apart from who you sell to.", fieldLabel: "What you sell, one per line", maxItems: 10, maxChars: 300 },
  customer_type: { title: "Who you sell to: customer type", kind: "customer_type", help: "Businesses, consumers, or both. The sections below adapt to it.", fieldLabel: "Customer type", maxItems: 1, maxChars: 0 },
  industries: { title: "Customer industries", kind: "lines", help: "The industries and segments your customers are in. Scoring and discovery match these only.", fieldLabel: "Customer industries, one per line", maxItems: 20, maxChars: 100 },
  countries: { title: "Customer countries", kind: "countries", help: "Where your customers are.", fieldLabel: "Countries (two-letter codes, separated by commas)", placeholder: "GB, IE", maxItems: 30, maxChars: 2 },
  employees: { title: "Customer company size", kind: "employees", help: "How many employees your customer companies have. Required before you can go on to offers.", fieldLabel: "Employees", maxItems: 1, maxChars: 0 },
  signals: { title: "Buying signals", kind: "signals", help: "Public signs that a company may be ready to buy.", fieldLabel: "Signals", maxItems: 2, maxChars: 0 },
  exclusions: { title: "Who you do not serve", kind: "lines", help: "Kinds of company to skip.", fieldLabel: "Exclusions, one per line", maxItems: 50, maxChars: 200 },
  pain_points: { title: "Customer problems", kind: "lines", help: "The problems your customers have before they buy.", fieldLabel: "Customer problems, one per line", maxItems: 6, maxChars: 300 },
  desired_outcomes: { title: "Results customers want", kind: "lines", help: "What customers want to achieve.", fieldLabel: "Results customers want, one per line", maxItems: 6, maxChars: 300 },
  buying_triggers: { title: "What makes them buy", kind: "lines", help: "Events that start a search for a supplier like you.", fieldLabel: "Buying triggers, one per line", maxItems: 6, maxChars: 300 },
  decision_roles: { title: "Who decides (roles)", kind: "lines", help: "Job roles only, never named people.", fieldLabel: "Roles, one per line", maxItems: 6, maxChars: 300 },
  objections: { title: "Common objections", kind: "lines", help: "Reasons customers hesitate.", fieldLabel: "Objections, one per line", maxItems: 6, maxChars: 300 },
  purchasing: { title: "How they buy", kind: "lines", help: "How customers buy: steps, timing, budget holders.", fieldLabel: "How customers buy, one per line", maxItems: 6, maxChars: 300 },
};

export const CUSTOMER_TYPE_LABEL: Record<CustomerType, string> = {
  B2B: "Businesses (B2B)",
  B2C: "Consumers (B2C)",
  B2B2C: "Businesses and their consumers (B2B2C)",
  OTHER: "Other",
};

export const SIGNAL_LABEL: Record<IcpSignal, string> = { expansion: "Expansion", hiring: "Hiring" };

export function countryName(code: string): string {
  try {
    const name = new Intl.DisplayNames(["en"], { type: "region" }).of(code);
    return name && name !== code ? `${name} (${code})` : code;
  } catch {
    return code;
  }
}

/** The sections that apply: empty optional sections are hidden; the company size always shows because it is required before offers. */
export function sectionsFor(version: IcpVersion): IcpSection[] {
  return SECTION_ORDER.filter((s) => ALWAYS_SHOWN.includes(s) || sectionItems(version, s).length > 0);
}

/** The "What we still need from you" list shows only the sections that are always shown, except company size (it has its own input on its card). */
export const ASKED_WHEN_MISSING: readonly IcpSection[] = ["offering", "industries", "countries"];

const earlierFor = (version: IcpVersion, field: "industries" | "countries" | "employees" | "signals" | "exclusions", value?: string): boolean =>
  version.evidence.some((e) => e.field === field && e.basis === "inferred" && (value === undefined || e.value === undefined || e.value.toLowerCase() === value.toLowerCase()));

const verifiedFor = (version: IcpVersion, field: "industries" | "countries" | "employees" | "signals" | "exclusions", value?: string) =>
  version.evidence.find((e) => e.field === field && e.basis === "stated" && !!e.snippet && (value === undefined || e.value === undefined || e.value.toLowerCase() === value.toLowerCase()));

function fromEvidence(version: IcpVersion, field: "industries" | "countries" | "signals" | "exclusions", values: string[], text: (v: string) => string): DisplayItem[] {
  return values.map((v) => {
    const ev = verifiedFor(version, field, v);
    // An item with no evidence entry that has a quote is shown as From you (kickoff design decision 1).
    if (ev && ev.value !== undefined) return { text: text(v), label: "VERIFIED_ON_SITE", snippet: ev.snippet, source_url: ev.source_url };
    return { text: text(v), label: earlierFor(version, field, v) ? "EARLIER_VERSION" : "FROM_YOU" };
  });
}

/** What a section holds now, ready to show. An empty list means "Not known". */
export function sectionItems(version: IcpVersion, section: IcpSection): DisplayItem[] {
  const c = version.criteria;
  const p = version.profile;
  switch (section) {
    case "industries":
      return fromEvidence(version, "industries", c.industries, (v) => v);
    case "countries":
      return fromEvidence(version, "countries", c.countries, countryName);
    case "signals":
      return fromEvidence(version, "signals", c.signals, (v) => SIGNAL_LABEL[v as IcpSignal] ?? v);
    case "exclusions":
      return fromEvidence(version, "exclusions", c.exclusions, (v) => v);
    case "employees": {
      if (c.employees_min === undefined || c.employees_max === undefined) return [];
      const ev = verifiedFor(version, "employees");
      const text = `${c.employees_min} to ${c.employees_max} employees`;
      return [ev ? { text, label: "VERIFIED_ON_SITE", snippet: ev.snippet, source_url: ev.source_url } : { text, label: earlierFor(version, "employees") ? "EARLIER_VERSION" : "FROM_YOU" }];
    }
    case "customer_type": {
      const t = p?.customer_type;
      if (!t) return [];
      return [{ text: CUSTOMER_TYPE_LABEL[t.value], label: t.label, snippet: t.snippet, source_url: t.source_url }];
    }
    default:
      return (p?.[section] ?? []).map((i) => ({ text: i.text, label: i.label, snippet: i.snippet, source_url: i.source_url }));
  }
}

export function badgeFor(items: DisplayItem[]): SectionBadge {
  const counted = items.filter((i) => i.label !== "EARLIER_VERSION"); // values from an earlier method get their own badge, not "From you"
  if (items.length === 0) return "NOT_KNOWN";
  if (counted.length === 0) return "EARLIER";
  const verified = counted.filter((i) => i.label === "VERIFIED_ON_SITE").length;
  if (verified === counted.length) return "VERIFIED";
  return verified === 0 ? "FROM_YOU" : "MIXED";
}

/** True when some value in the section was saved by an earlier version of the method as an AI guess. */
export const hasEarlier = (items: DisplayItem[]): boolean => items.some((i) => i.label === "EARLIER_VERSION");

/** Where the values on the ICP step come from, for the summary bar: items by label, and sections with nothing in them. */
export function icpSourceCounts(version: IcpVersion): { verified: number; fromYou: number; earlier: number; notKnown: number } {
  const out = { verified: 0, fromYou: 0, earlier: 0, notKnown: 0 };
  for (const s of sectionsFor(version)) {
    const items = sectionItems(version, s);
    if (items.length === 0) out.notKnown++;
    for (const i of items) {
      if (i.label === "VERIFIED_ON_SITE") out.verified++;
      else if (i.label === "EARLIER_VERSION") out.earlier++;
      else out.fromYou++;
    }
  }
  return out;
}

/**
 * Values that share the same quote and link (e.g. three countries from one sentence) are shown together with the quote once.
 * Order is kept; items without a quote are each their own group.
 */
export function groupByQuote(items: readonly DisplayItem[]): { items: DisplayItem[]; snippet?: string; source_url?: string }[] {
  const groups: { items: DisplayItem[]; snippet?: string; source_url?: string }[] = [];
  for (const i of items) {
    const g = i.snippet ? groups.find((x) => x.snippet === i.snippet && x.source_url === i.source_url) : undefined;
    if (g) g.items.push(i);
    else groups.push({ items: [i], snippet: i.snippet, source_url: i.source_url });
  }
  return groups;
}

// ---------------------------------------------------------------------------------------------------------------------
// Editing one section
// ---------------------------------------------------------------------------------------------------------------------

export interface EditorState {
  text: string;
  min: string;
  max: string;
  signals: IcpSignal[];
  ctype: CustomerType | "";
}

/** Text fields hold one item per line; countries hold comma-separated codes. */
export function initialEditor(version: IcpVersion, section: IcpSection): EditorState {
  const c = version.criteria;
  const base: EditorState = { text: "", min: "", max: "", signals: [], ctype: "" };
  switch (section) {
    case "industries":
      return { ...base, text: c.industries.join("\n") };
    case "countries":
      return { ...base, text: c.countries.join(", ") };
    case "employees":
      return { ...base, min: c.employees_min === undefined ? "" : String(c.employees_min), max: c.employees_max === undefined ? "" : String(c.employees_max) };
    case "signals":
      return { ...base, signals: [...c.signals] };
    case "exclusions":
      return { ...base, text: c.exclusions.join("\n") };
    case "customer_type":
      return { ...base, ctype: version.profile?.customer_type?.value ?? "" };
    default:
      return { ...base, text: (version.profile?.[section] ?? []).map((i) => i.text).join("\n") };
  }
}

export type ParsedEdit = { ok: true; input: SaveIcpInput } | { ok: false; error: string };

const WHOLE = /^\d+$/;

export function splitLines(raw: string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const line of raw.split(/\r?\n/)) {
    const t = line.replace(/^\s*[-*•]\s*/, "").trim();
    if (t && !seen.has(t.toLowerCase())) {
      seen.add(t.toLowerCase());
      out.push(t);
    }
  }
  return out;
}

const emptyProfile = (): IcpProfile => ({ offering: [], customer_type: null, pain_points: [], desired_outcomes: [], buying_triggers: [], decision_roles: [], objections: [], purchasing: [] });

/**
 * Builds the body of POST /api/icp for one edited section. Every other section is sent as it is now; the server compares each item
 * with `base_version` (unchanged keeps its quote, changed or new becomes From you), so no label is decided here.
 */
export function buildSectionSave(version: IcpVersion, section: IcpSection, state: EditorState): ParsedEdit {
  const meta = SECTION_META[section];
  const criteria = { ...version.criteria };
  const profile: IcpProfile = { ...emptyProfile(), ...(version.profile ?? {}) };

  switch (meta.kind) {
    case "lines": {
      const lines = splitLines(state.text);
      if (lines.length > meta.maxItems) return { ok: false, error: `Keep this to ${meta.maxItems} items or fewer.` };
      if (lines.some((l) => l.length > meta.maxChars)) return { ok: false, error: `Keep each item to ${meta.maxChars} characters or fewer.` };
      if (section === "industries") criteria.industries = lines;
      else if (section === "exclusions") criteria.exclusions = lines;
      else {
        const old = new Map((profile[section as "offering"] ?? []).map((i) => [i.text.toLowerCase(), i]));
        const next: IcpItem[] = lines.map((t) => old.get(t.toLowerCase()) ?? { text: t, label: "FROM_YOU" });
        (profile as Record<string, unknown>)[section] = next;
      }
      break;
    }
    case "countries": {
      const codes = [...new Set(state.text.split(/[\s,;]+/).map((s) => s.trim().toUpperCase()).filter(Boolean))];
      const bad = codes.find((c) => !/^[A-Z]{2}$/.test(c));
      if (bad) return { ok: false, error: `"${bad}" is not a two-letter country code. Use codes such as GB or IE.` };
      if (codes.length > 30) return { ok: false, error: "Keep this to 30 countries or fewer." };
      criteria.countries = codes;
      break;
    }
    case "employees": {
      const min = state.min.trim();
      const max = state.max.trim();
      if (!min || !max) return { ok: false, error: SIZE_BOTH_REQUIRED };
      else if (!WHOLE.test(min) || !WHOLE.test(max) || Number(min) < 1 || Number(max) < 1) return { ok: false, error: "Use whole numbers of 1 or more." };
      else if (Number(min) > Number(max)) return { ok: false, error: "The minimum must not be more than the maximum." };
      else {
        criteria.employees_min = Number(min);
        criteria.employees_max = Number(max);
      }
      break;
    }
    case "signals":
      criteria.signals = state.signals;
      break;
    case "customer_type": {
      const old = profile.customer_type;
      profile.customer_type = state.ctype === "" ? null : old && old.value === state.ctype ? old : { value: state.ctype, label: "FROM_YOU" };
      break;
    }
  }

  const input: SaveIcpInput = { criteria, profile, base_version: version.version };
  const parsed = SaveIcpInput.safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Check the value and try again." };
  return { ok: true, input: parsed.data };
}

// ---------------------------------------------------------------------------------------------------------------------
// "Tell us more": optional business information (all optional, all labelled From you by the server)
// ---------------------------------------------------------------------------------------------------------------------

export const MAX_DOCUMENTS = 5;
export const MAX_DOC_CHARS = 20000;
export const DOC_EXTENSIONS = [".txt", ".md", ".pdf"];

export interface BusinessInfoValues {
  offering: string;
  price_range: string;
  value_proposition: string;
  differentiator: string;
  best_customers: string;
  customer_problems: string;
  testimonials: string;
  pasted_text: string;
  documents: { name: string; text: string }[];
}

export const EMPTY_BUSINESS_INFO: BusinessInfoValues = {
  offering: "",
  price_range: "",
  value_proposition: "",
  differentiator: "",
  best_customers: "",
  customer_problems: "",
  testimonials: "",
  pasted_text: "",
  documents: [],
};

const TEXT_KEYS = ["offering", "price_range", "value_proposition", "differentiator", "best_customers", "customer_problems", "testimonials", "pasted_text"] as const;

/** Only the fields the user filled in. Returns undefined when nothing was entered (nothing is required). */
export function toBusinessInfo(v: BusinessInfoValues): BusinessInfo | undefined {
  const out: Record<string, unknown> = {};
  for (const k of TEXT_KEYS) {
    const t = v[k].trim();
    if (t) out[k] = k === "pasted_text" ? v[k] : t;
  }
  if (v.documents.length > 0) out.documents = v.documents;
  return Object.keys(out).length > 0 ? (out as unknown as BusinessInfo) : undefined;
}

export type DocCheck = { ok: true; doc: { name: string; text: string }; notice?: string } | { ok: false; error: string };

/**
 * Checks one file chosen in the browser (D-19 / P-35: text, Markdown or PDF files, up to 5 files of 2 MB; the text used is at most 20,000 characters).
 * Nothing is uploaded; a PDF's text is read in the browser (lib/ui/pdf-text.ts). `text` of a PDF is its extracted text.
 * `pagesCut` is true when a long PDF was read only up to its page limit.
 */
export function checkDocument(name: string, text: string, existing: { name: string }[], opts: { bytes?: number; pagesCut?: boolean } = {}): DocCheck {
  const lower = name.toLowerCase();
  if (!DOC_EXTENSIONS.some((e) => lower.endsWith(e))) return { ok: false, error: `${name}: only .txt, .md and .pdf files can be used.` };
  if ((opts.bytes ?? 0) > 2 * 1024 * 1024) return { ok: false, error: `${name}: the file is larger than 2 MB.` };
  if (existing.length >= MAX_DOCUMENTS) return { ok: false, error: `${name}: you can add up to ${MAX_DOCUMENTS} files.` };
  if (existing.some((d) => d.name === name)) return { ok: false, error: `${name} is already added.` };
  if (text.trim() === "") return { ok: false, error: `${name}: the file is empty.` };
  if (lower.endsWith(".pdf")) {
    const cut = text.length > MAX_DOC_CHARS;
    const notes = [cut ? `only the first ${MAX_DOC_CHARS.toLocaleString("en-GB")} characters are used` : "", opts.pagesCut ? "only the first pages were read" : ""].filter(Boolean);
    return { ok: true, doc: { name: name.slice(0, 200), text: cut ? text.slice(0, MAX_DOC_CHARS) : text }, notice: notes.length ? `${name}: ${notes.join("; ")}.` : undefined };
  }
  if (text.length > MAX_DOC_CHARS) return { ok: false, error: `${name}: the file is longer than ${MAX_DOC_CHARS.toLocaleString("en-GB")} characters. Paste the part that matters instead.` };
  return { ok: true, doc: { name: name.slice(0, 200), text } };
}
