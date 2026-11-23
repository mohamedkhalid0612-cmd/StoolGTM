/** Draft job contract (PRD v2.2 §7.7 "Draft job: input and output"). */
import { z } from "zod";

export const DraftSegment = z.object({
  type: z.enum(["statement", "question", "sender_statement"]),
  text: z.string().min(1),
  fact_ids: z.array(z.string().min(1)),
});
export type DraftSegment = z.infer<typeof DraftSegment>;

export const DraftOutput = z.object({
  draft_id: z.string().min(1),
  company_id: z.string().min(1),
  version: z.number().int().min(1),
  subject: z.string().min(1).max(200),
  segments: z.array(DraftSegment).min(1),
  validator: z.object({ passed: z.boolean(), errors: z.array(z.string()) }),
});
export type DraftOutput = z.infer<typeof DraftOutput>;

/** What Claude returns when drafting (before validation by code). */
export const DraftProposal = z.object({
  subject: z.string().min(1).max(200),
  segments: z.array(DraftSegment).min(1),
});
export type DraftProposal = z.infer<typeof DraftProposal>;
