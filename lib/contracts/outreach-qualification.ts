import { z } from "zod";

export const OUTREACH_SCORE_CUTOFF = 0.90;
export const OutreachQualification = z.object({
  company_id: z.string(),
  contact_id: z.string(),
  company_name: z.string(),
  contact_name: z.string(),
  company_score: z.number().min(0).max(1).nullable(),
  combined_score: z.number().min(0).max(1).nullable(),
  linkedin_evidence: z.literal("post_details").optional(),
  evidence_checks: z.object({
    icp_match: z.boolean(),
    service_need: z.object({
      offering: z.string().min(1),
      source_url: z.url(),
      source: z.enum(["linkedin", "company"]),
    }).nullable(),
    /** Public proof of an early round or a recent founding year, when the company's own pages stated none. */
    stage_evidence: z.object({
      field: z.enum(["company_stage", "founding_year"]), claim: z.string().min(1).max(60), source_url: z.url(),
    }).optional(),
  }).optional(),
  history: z.enum(["found", "none_verified", "unavailable"]),
  posts: z.array(z.object({ url: z.url(), day: z.iso.date(), topics: z.array(z.string()) })).max(3),
  checked_at: z.iso.datetime({ offset: true }),
  expires_at: z.iso.datetime({ offset: true }),
});
export type OutreachQualification = z.infer<typeof OutreachQualification>;

export function isCurrentOutreachReview(review: OutreachQualification, at: Date): boolean {
  return review.linkedin_evidence === "post_details" && review.evidence_checks !== undefined &&
    Date.parse(review.expires_at) > at.getTime();
}

export function isOutreachQualified(review: OutreachQualification, at: Date): boolean {
  return outreachStatus(review, at) === "Qualified for outreach";
}

/**
 * A stated need for our services is a signal, not a gate (owner decision 2026-12-20): most decision-makers never post
 * "we are looking for an agency", so requiring it rejected strong leads. A LinkedIn-sourced need only counts when it
 * points at one of the reviewed posts.
 */
export function confirmedServiceNeed(review: OutreachQualification) {
  const need = review.evidence_checks?.service_need ?? null;
  if (!need) return null;
  return need.source === "linkedin" && !review.posts.some((post) => post.url === need.source_url) ? null : need;
}

/**
 * Hard gates: a current review with post details, verified LinkedIn history, an ICP match, and a combined LAYA score
 * above the cutoff. The cutoff stays at 90% on purpose: LAYA is trained on mock data and has no measured accuracy on
 * real companies yet, so lowering it needs a calibration on real labelled leads first, not a guess.
 */
export function outreachStatus(review: OutreachQualification, at: Date): string {
  if (!isCurrentOutreachReview(review, at)) return "Recheck needed";
  if (review.history !== "found" || review.posts.length === 0) {
    return review.history === "unavailable" ? "LinkedIn history unavailable" : "LinkedIn history unverified";
  }
  if (!review.evidence_checks?.icp_match) return "ICP match unverified or outside criteria";
  if (review.combined_score === null) return "Combined score unavailable";
  return review.combined_score > OUTREACH_SCORE_CUTOFF ? "Qualified for outreach" : "Combined score must exceed 90%";
}
