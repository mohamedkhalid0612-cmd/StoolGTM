/**
 * Research job contract (PRD v2.2 §7.7 "Research job: input/output") and findings.
 * Shared by API routes (queueing), the research-company Edge Function and the UI.
 */
import { z } from "zod";
import { CompanyStatus, ProvenanceLabel, SignalType } from "./status";

const Id = z.string().min(1);
const IsoDateTime = z.iso.datetime({ offset: true });
const IsoDate = z.iso.date();

export const ResearchLimits = z.object({
  max_pages: z.number().int().min(1).max(10),
  max_rps: z.number().positive().max(1),
  allowed_domain: z.string().min(1),
});

export const ResearchJobInput = z.object({
  org_id: Id,
  run_id: Id,
  company: z.object({
    id: Id,
    name: z.string().min(1),
    domain: z.string().min(1),
    country: z.string().length(2),
  }),
  icp: z.object({
    version: z.number().int().min(1),
    criteria: z.array(z.string().min(1)).min(1),
    freshness_months: z.number().int().min(1),
  }),
  limits: ResearchLimits,
});
export type ResearchJobInput = z.infer<typeof ResearchJobInput>;

/** Maximum stored snippet length (FR-RES-6). */
export const SNIPPET_MAX_CHARS = 300;

export const Finding = z.object({
  id: Id,
  claim: z.string().min(1),
  field: z.string().optional(),
  label: ProvenanceLabel,
  source_url: z.url().optional(),
  retrieved_at: IsoDateTime.optional(),
  published_on: IsoDate.optional(),
  snippet: z.string().max(SNIPPET_MAX_CHARS).optional(),
  signal_type: SignalType.optional(),
});
export type Finding = z.infer<typeof Finding>;

/** A VERIFIED_SOURCE finding must carry URL, retrieval time and snippet (FR-PRV-2). */
export const VerifiedFinding = Finding.extend({
  label: z.literal("VERIFIED_SOURCE"),
  source_url: z.url(),
  retrieved_at: IsoDateTime,
  snippet: z.string().min(1).max(SNIPPET_MAX_CHARS),
});

export const ResearchWarning = z.object({
  code: z.enum(["INJECTION_TEXT_DETECTED", "DOMAIN_REDIRECT", "ROBOTS_DISALLOWED", "SITE_INACCESSIBLE"]),
  url: z.url().optional(),
});

export const ResearchJobOutput = z.object({
  run_id: Id,
  company_id: Id,
  status: CompanyStatus,
  findings: z.array(Finding),
  warnings: z.array(ResearchWarning),
  pages_fetched: z.number().int().min(0).max(10),
});
export type ResearchJobOutput = z.infer<typeof ResearchJobOutput>;

/** What Claude returns for one page during extraction (validated, then checked by code). */
export const ExtractionProposal = z.object({
  findings: z.array(
    z.object({
      claim: z.string().min(1),
      field: z.string().optional(),
      snippet: z.string().min(1),
      published_on: IsoDate.optional(),
      signal_type: SignalType.optional(),
    }),
  ),
  hypotheses: z.array(z.object({ claim: z.string().min(1) })).default([]),
  injection_suspected: z.boolean().default(false),
});
export type ExtractionProposal = z.infer<typeof ExtractionProposal>;
