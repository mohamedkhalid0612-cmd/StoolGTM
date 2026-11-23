/**
 * Shared enums (PRD v2.2 §6.3 status values, §7.8 data model, §13.3 provenance labels).
 * Owner: coordinator. Change only through a coordinator PR (project-docs/coordination.md §3).
 */
import { z } from "zod";

export const Role = z.enum(["admin", "researcher", "reviewer"]);
export type Role = z.infer<typeof Role>;

/** Company status values (PRD §6.3 status table). */
export const CompanyStatus = z.enum([
  "IMPORTED",
  "QUEUED",
  "RESEARCHING",
  "RESEARCHED",
  "NO_EVIDENCE",
  "RESTRICTED",
  "UNREACHABLE",
  "NEEDS_RESOLUTION",
  "ON_HOLD",
  "SUPPRESSED",
  "BLOCKED_EXISTING_CLIENT",
  "DUPLICATE",
  "CANCELLED",
  "FAILED",
  "CAP_REACHED",
]);
export type CompanyStatus = z.infer<typeof CompanyStatus>;

/** Statuses after which a company is never researched, drafted or exported. */
export const FINAL_BLOCKING_STATUSES: readonly CompanyStatus[] = [
  "SUPPRESSED",
  "BLOCKED_EXISTING_CLIENT",
  "DUPLICATE",
] as const;

/** Draft states (PRD §6.3 draft states table). */
export const DraftState = z.enum([
  "GENERATING",
  "VALIDATING",
  "REGENERATING",
  "DRAFT_READY",
  "EDITED",
  "APPROVED",
  "REJECTED",
  "REVOKED",
  "VOIDED",
  "EXPORTED",
  "SENT", // P1 only, behind founder switch F1
  "NEEDS_RESOLUTION",
]);
export type DraftState = z.infer<typeof DraftState>;

/** Provenance labels (PRD §13.3). */
export const ProvenanceLabel = z.enum([
  "USER_SUPPLIED",
  "VERIFIED_SOURCE",
  "REGISTRY",
  "AI_HYPOTHESIS",
  "CONFLICTING",
  "STALE",
]);
export type ProvenanceLabel = z.infer<typeof ProvenanceLabel>;

/** Labels that a draft may cite as a statement (validator rule 1). */
export const CITABLE_LABELS: readonly ProvenanceLabel[] = ["VERIFIED_SOURCE", "REGISTRY"] as const;

export const CriterionResult = z.enum(["MET", "NOT_MET", "UNKNOWN"]);
export type CriterionResult = z.infer<typeof CriterionResult>;

export const HoldReason = z.enum([
  "PERSONAL_DATA_RISK",
  "REGION_RULES_UNKNOWN",
  "MANUAL",
]);
export type HoldReason = z.infer<typeof HoldReason>;

export const EmailStatus = z.enum(["UNCHECKED", "INVALID_SYNTAX", "FREEMAIL", "DOMAIN_MISMATCH"]);
export type EmailStatus = z.infer<typeof EmailStatus>;

/** Signal type per finding (FR-OUT-2, P1; column reserved now). */
export const SignalType = z.enum(["expansion", "hiring", "funding", "website", "other"]);
export type SignalType = z.infer<typeof SignalType>;

export const ImportRowResult = z.enum(["ACCEPTED", "REJECTED_INVALID", "DUPLICATE", "SUPPRESSED", "BLOCKED_EXISTING_CLIENT", "ON_HOLD"]);
export type ImportRowResult = z.infer<typeof ImportRowResult>;
