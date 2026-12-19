/**
 * ICP contract (PRD v2.2 FR-ICP-1..4). Owner: coordinator.
 * FE posts IcpInput; BE validates with this schema, stores it as a NEW version (never edits), and returns IcpVersion.
 * Each criterion maps to one scoring criterion id (FR-ICP-2): C1_industry, C2_size, C3_expansion, C4_hiring.
 */
import { z } from "zod";
import { UsageLast24Hours } from "./status";

/** The message when offers or company search are asked for before a niche is chosen. */
export const NICHE_FIRST = "Choose your niche first";
/** Owner request 2026-12-01: the company size (minimum and maximum employees) must be filled in before offers and company search, so no search credits are spent without it. */
export const SIZE_FIRST = "Choose your company size first";

/** What must be filled in before the owner can go on to the offers and the company search: the niche and the company size (both minimum and maximum). Null = ready. */
export function missingBeforeProgress(criteria: { niche?: string; employees_min?: number; employees_max?: number; employee_size_mode?: "role_selection" }): string | null {
  if (!criteria.niche) return NICHE_FIRST;
  if (criteria.employee_size_mode === "role_selection") return null;
  if (criteria.employees_min === undefined || criteria.employees_max === undefined) return SIZE_FIRST;
  return null;
}

export const IcpSignal = z.enum(["expansion", "hiring"]);
export type IcpSignal = z.infer<typeof IcpSignal>;

/** Scoring criterion ids derived from an ICP version (used by research and scoring in M3/M4). */
export const CRITERION_IDS = ["C1_industry", "C2_size", "C3_expansion", "C4_hiring"] as const;
export type CriterionId = (typeof CRITERION_IDS)[number];

const industriesOf = (min: number) => z.array(z.string().trim().min(1).max(100)).min(min, "Add at least one industry").max(20);
const countriesOf = (min: number) => z.array(z.string().trim().length(2).transform((s) => s.toUpperCase())).min(min, "Add at least one country").max(30);
const sizeOk = (v: { employees_min?: number; employees_max?: number }): boolean => (v.employees_min === undefined) === (v.employees_max === undefined);
const sizeOrdered = (v: { employees_min?: number; employees_max?: number }): boolean => v.employees_min === undefined || v.employees_max === undefined || v.employees_min <= v.employees_max;

/** The rules every ICP criteria object follows; `industries` and `countries` differ only in the minimum (a draft may still miss them, CR-007). */
const icpFields = (min: number) => ({
  /** CR-007: the CUSTOMER industries and segments the company sells to. What the company itself sells is `profile.offering`, never this list. */
  industries: industriesOf(min),
  countries: countriesOf(min),
  /** CR-005: the size range is included only when it is known (stated on the website or typed by hand). Both or neither. */
  employees_min: z.number().int().min(1).optional(),
  employees_max: z.number().int().min(1).optional(),
  /** When present, headcount selects a contact's seniority and leaves company eligibility open. */
  employee_size_mode: z.literal("role_selection").optional(),
  company_stage: z.literal("startup").optional(),
  signals: z.array(IcpSignal).default([]),
  exclusions: z.array(z.string().trim().min(1).max(200)).max(50).default([]),
  freshness_months: z.number().int().min(1).max(60).default(12),
  /**
   * The ONE niche the owner chose (owner request 2026-11-30): a narrower focus inside the customer industries, for example "cosmetic dentistry clinics".
   * It comes from the owner (a pick from the verified industries, or typed), so it is "From you", never an AI guess. Optional on an ICP, but offers and
   * company search need it (409 NICHE_FIRST). It narrows the company search and the fit.
   */
  niche: z.string().trim().min(2).max(100).optional(),
});
const sizeMessage = "Enter both the minimum and the maximum number of employees, or neither";

/** A COMPLETE ICP: at least one customer industry and one country. Research needs this (FR-ICP-4). */
export const IcpInput = z
  .object(icpFields(1))
  .refine(sizeOk, { message: sizeMessage, path: ["employees_min"] })
  .refine(sizeOrdered, { message: "Minimum employees must not exceed maximum", path: ["employees_min"] });
export type IcpInput = z.infer<typeof IcpInput>;

/** CR-007: a draft built from a website that did not state everything. Same rules, but industries and countries may still be empty; the user is asked. */
export const IcpDraftInput = z
  .object(icpFields(0))
  .refine(sizeOk, { message: sizeMessage, path: ["employees_min"] })
  .refine(sizeOrdered, { message: "Minimum employees must not exceed maximum", path: ["employees_min"] });
export type IcpDraftInput = z.infer<typeof IcpDraftInput>;

// ---------------------------------------------------------------------------------------------------------------------
// CR-007 (M4c): the deeper ICP. VERIFIED-ONLY (owner decision 2026-11-26): every value is "Verified on your website" (a quote that
// code found on a page) or "From you" (the user typed or supplied it). There is NO AI-hypothesis label. A missing value is shown as missing.
// ---------------------------------------------------------------------------------------------------------------------

export const CustomerType = z.enum(["B2B", "B2C", "B2B2C", "OTHER"]);
export type CustomerType = z.infer<typeof CustomerType>;

export const IcpLabel = z.enum(["VERIFIED_ON_SITE", "FROM_YOU"]);
export type IcpLabel = z.infer<typeof IcpLabel>;

/** One item of a profile section. A VERIFIED_ON_SITE item always has its quote and the page it came from. The SERVER sets the label; a client value is never trusted. */
export const IcpItem = z
  .object({
    text: z.string().trim().min(1).max(300),
    label: IcpLabel,
    snippet: z.string().max(300).optional(),
    source_url: z.string().max(2000).optional(),
  })
  .refine((v) => v.label !== "VERIFIED_ON_SITE" || (!!v.snippet && !!v.source_url), { message: "A verified item needs its quote and its page", path: ["snippet"] });
export type IcpItem = z.infer<typeof IcpItem>;

/** The names of the parts of an ICP that can be edited or regenerated on their own. */
export const IcpSection = z.enum([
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
]);
export type IcpSection = z.infer<typeof IcpSection>;

const items = (max: number) => z.array(IcpItem).max(max).default([]);

/** The profile sections that are not scoring criteria. Every list is capped; the cap is applied in code, not by the model. */
export const IcpProfile = z.object({
  /** What the company sells, in the site's own words. Used by the offers (M4d), never matched against prospects. */
  offering: items(10),
  customer_type: z.object({ value: CustomerType, label: IcpLabel, snippet: z.string().max(300).optional(), source_url: z.string().max(2000).optional() }).nullable().default(null),
  pain_points: items(6),
  desired_outcomes: items(6),
  buying_triggers: items(6),
  /** Roles only ("operations manager"), never named people. */
  decision_roles: items(6),
  objections: items(6),
  purchasing: items(6),
});
export type IcpProfile = z.infer<typeof IcpProfile>;

/** One qualification criterion BUILT BY CODE from the verified and user-given fields. Scoring (M4) and discovery (M4b) use these. */
export const QualificationItem = z.object({
  kind: z.enum(["must_have", "good_to_have", "disqualifying"]),
  /** Which ICP section it comes from. */
  from: IcpSection,
  /** The scoring criterion it feeds, when there is one. */
  criterion: z.enum(["C1_industry", "C2_size", "C3_expansion", "C4_hiring", "COUNTRY", "EXCLUSION"]),
  text: z.string().max(300),
});
export type QualificationItem = z.infer<typeof QualificationItem>;

export const IcpConfidence = z.object({
  level: z.enum(["HIGH", "MEDIUM", "LOW"]),
  /** 0 to 100, computed by code from `inputs`. Never assigned by the AI. */
  score: z.number().int().min(0).max(100),
  explanation: z.string().max(600),
  inputs: z.object({
    sections_total: z.number().int().min(0),
    sections_verified: z.number().int().min(0),
    sections_from_you: z.number().int().min(0),
    sections_missing: z.number().int().min(0),
    items_verified: z.number().int().min(0),
    items_from_you: z.number().int().min(0),
  }),
  /**
   * Owner request 2026-12-01: where the points come from, so the score is exact and explained. Computed by code. Absent on versions saved before this existed
   * (the page then shows the older counts); the server recomputes it when an ICP is read.
   */
  breakdown: z
    .object({
      parts: z
        .array(z.object({ key: z.enum(["required", "details", "backing"]), label: z.string().max(80), filled: z.number().int().min(0), of: z.number().int().min(0), points: z.number().min(0).max(100), max: z.number().min(0).max(100) }))
        .max(6),
      /** The required fields still to fill in, in plain words (what you sell, customer industries, countries, niche, company size). */
      missing_required: z.array(z.string().max(60)).max(5),
    })
    .optional(),
});
export type IcpConfidence = z.infer<typeof IcpConfidence>;

/** Everything computed by code from an ICP version when it is saved (CR-007). All optional: older versions do not have it. */
export const IcpAnalysis = z.object({
  qualification: z.array(QualificationItem).max(100).default([]),
  confidence: IcpConfidence,
  /** What the site did not state and the user did not supply, with a targeted question for each critical gap. */
  missing: z.array(z.object({ section: IcpSection, critical: z.boolean(), question: z.string().max(300) })).max(20).default([]),
  /** Fixed templates chosen by what is missing (interviews, CRM review, survey, sales-call review), not AI text. */
  validation: z.array(z.object({ id: z.string().max(60), text: z.string().max(400) })).max(12).default([]),
});
export type IcpAnalysis = z.infer<typeof IcpAnalysis>;

/** Optional extra information from the user (all optional, none required). Everything here is labelled FROM_YOU. Untrusted data like page text. */
export const BusinessInfo = z.object({
  offering: z.string().trim().max(2000).optional(),
  price_range: z.string().trim().max(300).optional(),
  value_proposition: z.string().trim().max(1000).optional(),
  differentiator: z.string().trim().max(1000).optional(),
  best_customers: z.string().trim().max(2000).optional(),
  customer_problems: z.string().trim().max(2000).optional(),
  testimonials: z.string().trim().max(2000).optional(),
  /** Pasted text (a case study, notes, a transcript). */
  pasted_text: z.string().max(20000).optional(),
  /** Plain-text documents read in the browser (D-19: text and Markdown files; PDF is a later step because it needs a new dependency). */
  documents: z.array(z.object({ name: z.string().trim().min(1).max(200), text: z.string().max(20000) })).max(5).default([]),
});
export type BusinessInfo = z.infer<typeof BusinessInfo>;

/** POST /api/icp (save or edit). The old body (an IcpInput) is still accepted. Labels in `profile` are ignored: the server recomputes them against the base version. */
export const SaveIcpInput = z.object({
  criteria: IcpDraftInput,
  profile: IcpProfile.optional(),
  /** The version this edit starts from, so unchanged verified items keep their quote and changed or new items become FROM_YOU. */
  base_version: z.number().int().min(1).optional(),
});
export type SaveIcpInput = z.infer<typeof SaveIcpInput>;

/** Where an ICP version came from (CR-003): created from the client's website, or edited by hand. */
export const IcpSource = z.enum(["manual", "website"]);
export type IcpSource = z.infer<typeof IcpSource>;

/**
 * How well one ICP value is backed (CR-003, CR-005). `stated`: a verified quote from the client's site supports it. New ICPs created
 * from a website contain ONLY `stated` values; `inferred` ("AI guess, not verified") exists only on older versions.
 * CR-005: one entry per kept value, with how often the site mentions it, so a narrowed list can show "3 most mentioned of 9 stated".
 */
export const IcpEvidence = z.object({
  field: z.enum(["industries", "countries", "employees", "signals", "exclusions"]),
  basis: z.enum(["stated", "inferred"]),
  /** The single value this entry backs (an industry, a country code, a signal, an exclusion). Absent on older versions and for the size range. */
  value: z.string().max(200).optional(),
  snippet: z.string().max(300).optional(),
  source_url: z.string().max(2000).optional(),
  note: z.string().max(300).optional(),
  /** How many times the pages read mention this value, and on how many pages (the ranking basis, counted in code). */
  mentions: z.number().int().min(0).optional(),
  pages: z.number().int().min(0).optional(),
  /** How many verified candidates the site stated for this field before the list was narrowed. */
  candidates: z.number().int().min(0).optional(),
});
export type IcpEvidence = z.infer<typeof IcpEvidence>;

export const IcpVersion = z.object({
  id: z.string().min(1),
  version: z.number().int().min(1),
  /** CR-007: a draft may miss industries or countries (see `complete`); the shape is otherwise the same. */
  criteria: IcpDraftInput,
  source: IcpSource.default("manual"),
  evidence: z.array(IcpEvidence).default([]),
  /** CR-007: false while industries or countries are still missing. Research uses only the latest COMPLETE version. Absent on older versions, which are complete: use `isIcpComplete`. */
  complete: z.boolean().optional(),
  profile: IcpProfile.optional(),
  analysis: IcpAnalysis.optional(),
  created_by: z.string().nullable(),
  /**
   * CR-012 decision 15 (ICP choice H1): the email of the person who saved this version, so every role can see who saved it
   * without the member list (admins only). Null when it is not known (no saver recorded, or the account is gone).
   */
  created_by_email: z.string().max(320).nullable().optional(),
  created_at: z.iso.datetime({ offset: true }),
});
export type IcpVersion = z.infer<typeof IcpVersion>;

/** GET /api/icp response: current is null until the first ICP is saved (research stays disabled, FR-ICP-4). */
export const IcpState = z.object({
  /** The latest COMPLETE version. Research uses only this. */
  current: IcpVersion.nullable(),
  /** CR-007: a newer, incomplete version (industries or countries still missing), or null. The page asks the user for what is missing. */
  draft: IcpVersion.nullable().optional(),
  versions: z.array(IcpVersion),
  /**
   * CR-012 decision 15 (ICP choices "show website reads" and C1): website reads used in the last 24 hours out of the daily
   * limit (`ICP_GENERATIONS_PER_DAY`). Sent to admins only; absent for other roles.
   */
  website_reads: UsageLast24Hours.optional(),
});
export type IcpState = z.infer<typeof IcpState>;

/** POST /api/icp/generate (admin). `website_url` is optional: the organization's saved website is used when omitted. */
export const GenerateIcpInput = z.object({
  website_url: z.string().trim().min(3, "Enter your website address").max(300).optional(),
  /** CR-007: optional extra information. */
  business_info: BusinessInfo.optional(),
  /** CR-007: regenerate only these sections from a fresh reading of the site; every other section is copied from `base_version`. Empty or absent = the whole ICP. */
  sections: z.array(IcpSection).max(13).optional(),
  base_version: z.number().int().min(1).optional(),
});
export type GenerateIcpInput = z.infer<typeof GenerateIcpInput>;

export const GenerateIcpResponse = z.object({
  icp: IcpVersion,
  pages_read: z.number().int().min(0).max(10),
  warnings: z.array(z.string()).default([]),
});
export type GenerateIcpResponse = z.infer<typeof GenerateIcpResponse>;

/** 202 from POST /api/icp/generate when the AI answer is not immediate (development queue, CR-004). Production answers 201 directly. */
export const GenerateIcpPending = z.object({
  status: z.literal("waiting_for_ai"),
  task_id: z.string().uuid(),
  message: z.string(),
});
export type GenerateIcpPending = z.infer<typeof GenerateIcpPending>;

/** GET /api/icp/generate/[taskId]: waiting, done (with the saved ICP), or failed. */
export const IcpTaskStatus = z.union([
  GenerateIcpPending.extend({ last_error: z.string().optional() }),
  GenerateIcpResponse.extend({ status: z.literal("done") }),
  z.object({ status: z.literal("failed"), error: z.object({ code: z.string(), message: z.string() }) }),
]);
export type IcpTaskStatus = z.infer<typeof IcpTaskStatus>;

/** True for a complete ICP version (older versions have no flag and are complete). Research uses only the latest complete version. */
export const isIcpComplete = (v: { complete?: boolean }): boolean => v.complete !== false;
