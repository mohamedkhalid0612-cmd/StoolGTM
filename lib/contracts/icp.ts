/**
 * ICP contract (PRD v2.2 FR-ICP-1..4). Owner: coordinator.
 * FE posts IcpInput; BE validates with this schema, stores it as a NEW version (never edits), and returns IcpVersion.
 * Each criterion maps to one scoring criterion id (FR-ICP-2): C1_industry, C2_size, C3_expansion, C4_hiring.
 */
import { z } from "zod";

export const IcpSignal = z.enum(["expansion", "hiring"]);
export type IcpSignal = z.infer<typeof IcpSignal>;

/** Scoring criterion ids derived from an ICP version (used by research and scoring in M3/M4). */
export const CRITERION_IDS = ["C1_industry", "C2_size", "C3_expansion", "C4_hiring"] as const;
export type CriterionId = (typeof CRITERION_IDS)[number];

export const IcpInput = z
  .object({
    industries: z.array(z.string().trim().min(1).max(100)).min(1, "Add at least one industry").max(20),
    countries: z.array(z.string().trim().length(2).transform((s) => s.toUpperCase())).min(1, "Add at least one country").max(30),
    /** CR-005: the size range is included only when it is known (stated on the website or typed by hand). Both or neither. */
    employees_min: z.number().int().min(1).optional(),
    employees_max: z.number().int().min(1).optional(),
    signals: z.array(IcpSignal).default([]),
    exclusions: z.array(z.string().trim().min(1).max(200)).max(50).default([]),
    freshness_months: z.number().int().min(1).max(60).default(12),
  })
  .refine((v) => (v.employees_min === undefined) === (v.employees_max === undefined), { message: "Enter both the minimum and the maximum number of employees, or neither", path: ["employees_min"] })
  .refine((v) => v.employees_min === undefined || v.employees_max === undefined || v.employees_min <= v.employees_max, { message: "Minimum employees must not exceed maximum", path: ["employees_min"] });
export type IcpInput = z.infer<typeof IcpInput>;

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
  criteria: IcpInput,
  source: IcpSource.default("manual"),
  evidence: z.array(IcpEvidence).default([]),
  created_by: z.string().nullable(),
  created_at: z.iso.datetime({ offset: true }),
});
export type IcpVersion = z.infer<typeof IcpVersion>;

/** GET /api/icp response: current is null until the first ICP is saved (research stays disabled, FR-ICP-4). */
export const IcpState = z.object({
  current: IcpVersion.nullable(),
  versions: z.array(IcpVersion),
});
export type IcpState = z.infer<typeof IcpState>;

/** POST /api/icp/generate (admin). `website_url` is optional: the organization's saved website is used when omitted. */
export const GenerateIcpInput = z.object({ website_url: z.string().trim().min(3, "Enter your website address").max(300).optional() });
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
