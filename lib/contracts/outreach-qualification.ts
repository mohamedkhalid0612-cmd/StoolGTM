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

export function outreachStatus(review: OutreachQualification, at: Date): string {
  if (!isCurrentOutreachReview(review, at)) return "Recheck needed";
  if (review.history !== "found" || review.posts.length === 0) {
    return review.history === "unavailable" ? "LinkedIn history unavailable" : "LinkedIn history unverified";
  }
  if (!review.evidence_checks?.icp_match) return "ICP match unverified or outside criteria";
  const need = review.evidence_checks.service_need;
  if (!need || (need.source === "linkedin" && !review.posts.some((post) => post.url === need.source_url))) return "Service need unverified";
  if (review.combined_score === null) return "Combined score unavailable";
  return review.combined_score > OUTREACH_SCORE_CUTOFF ? "Qualified for outreach" : "Combined score must exceed 90%";
}
