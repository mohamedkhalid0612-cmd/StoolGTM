/** Scoring contract (PRD v2.2 FR-SCR-1–4; example output in §5.3 / §7.8). */
import { z } from "zod";
import { CriterionResult } from "./status";

export const CriterionScore = z.object({
  id: z.string().min(1),
  result: CriterionResult,
  fact_ids: z.array(z.string().min(1)),
  explanation: z.string().min(1),
  /** What decided the result: a verified source fact, the user's own file (shown as "from your file", AC24), or nothing (UNKNOWN). */
  basis: z.enum(["VERIFIED_SOURCE", "USER_SUPPLIED", "NONE"]).optional(),
});

export const Score = z.object({
  company_id: z.string().min(1),
  icp_version: z.number().int().min(1),
  criteria: z.array(CriterionScore).min(1),
  summary: z.object({
    met: z.number().int().min(0),
    not_met: z.number().int().min(0),
    unknown: z.number().int().min(0),
  }),
});
export type Score = z.infer<typeof Score>;

/** Minimum usable verified facts before a draft is allowed (FR-SCR-5, rule R6). */
export const MIN_VERIFIED_FACTS_FOR_DRAFT = 2;
