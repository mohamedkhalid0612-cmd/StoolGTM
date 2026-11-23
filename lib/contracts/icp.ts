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
    employees_min: z.number().int().min(1),
    employees_max: z.number().int().min(1),
    signals: z.array(IcpSignal).default([]),
    exclusions: z.array(z.string().trim().min(1).max(200)).max(50).default([]),
    freshness_months: z.number().int().min(1).max(60).default(12),
  })
  .refine((v) => v.employees_min <= v.employees_max, { message: "Minimum employees must not exceed maximum", path: ["employees_min"] });
export type IcpInput = z.infer<typeof IcpInput>;

export const IcpVersion = z.object({
  id: z.string().min(1),
  version: z.number().int().min(1),
  criteria: IcpInput,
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
