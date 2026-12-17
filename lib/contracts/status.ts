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

/**
 * CR-015 phase D: which message of the conversation a draft is. 1 is the first message (every draft before phase D), 2 is the ONE follow-up that may be
 * written for a first message that was sent (kickoff decision 11). Versions count per company AND sequence: the first message has its versions 1, 2, 3 and
 * the follow-up has its own versions 1, 2, 3.
 * CR-018 phase F4: 3 is an ANSWER to a prospect's reply (written by the system, never by a person in this version; `reply_to_id` says which reply). Versions of sequence 3 count per company too;
 * a new answer in a later turn of the conversation is the next version. A sequence 3 draft is checked by the answer rules A1 to A10, not by V1 to V7, and has no reader score.
 */
export const DraftSequence = z.union([z.literal(1), z.literal(2), z.literal(3)]);
export type DraftSequence = z.infer<typeof DraftSequence>;

/** Persona scoring of a valid draft (CR-014, advisory only): where the scoring of ONE draft version stands. */
export const PersonaScoreState = z.enum(["NOT_SCORED", "PENDING", "READY", "FAILED"]);
export type PersonaScoreState = z.infer<typeof PersonaScoreState>;

/** The confidence band computed by code from the five persona scores (thresholds: `PERSONA_BAND_THRESHOLDS` in persona-score.ts). */
export const PersonaBand = z.enum(["HIGH", "MEDIUM", "LOW"]);
export type PersonaBand = z.infer<typeof PersonaBand>;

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

/**
 * CR-012: who did something, as the person looking sees it: "you", "a teammate" or "automatically" (G4-2; Holds and Lists choice 2 A).
 * `automatic` is for work StoolGTM did by itself, such as a hold an import placed.
 */
export const ActorKind = z.enum(["you", "teammate", "automatic"]);
export type ActorKind = z.infer<typeof ActorKind>;

/** CR-012 decision 15: how much of a daily allowance was used in the last 24 hours ("0 of 5 website reads used in the last 24 hours"). */
export const UsageLast24Hours = z.object({
  used: z.number().int().min(0),
  limit: z.number().int().min(1),
});
export type UsageLast24Hours = z.infer<typeof UsageLast24Hours>;
