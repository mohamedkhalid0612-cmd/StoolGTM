import type { LeadGenContext } from "@/lib/contracts";
import { isCurrentOutreachReview, isOutreachQualified, type OutreachQualification } from "@/lib/contracts/outreach-qualification";
import { toFindingView } from "@/lib/domain/evidence";
import { toIcpState } from "@/lib/domain/icp";
import type { ContactRow } from "@/lib/domain/linkedin";
import { icpToOfferInput } from "@/lib/domain/offers";
import type { ActivityReview } from "@/lib/research/linkedin-activity";
import { getRegistrableDomain } from "@/lib/research/domain";
import { loadPublicDecisionMakerActivity } from "./autopilot-activity";
import { autopilotOutreachIcpMatch, withCompanyStage, type AutopilotCompanyEvidence } from "./autopilot-contact-policy";
import { findOutreachServiceNeed } from "./outreach-service-need";
import type { PageReader } from "./discovery-page-reader";
import { pageReaderForRun } from "./discovery-seam";
import { scoreActivityComparison, scoreShortlist, type LyaCandidate, type LyaWebsiteExcerpt } from "./lya-gtm-client";
import { websiteQualificationEvidence } from "./lya-website-qualification";
import type { Store } from "./store";

const DAY = 86_400_000;
export const OUTREACH_UNQUALIFIED_MESSAGE = "Autopilot requires an ICP match, verified LinkedIn history, and a combined LAYA score above 90%. A stated service need is recorded as a signal and is not required.";

type QualificationContext = Pick<LeadGenContext, "criteria" | "profile">;
type WebsiteCandidate = LyaCandidate & { source_url: string };

export async function evaluateOutreachQualification(
  context: QualificationContext,
  candidate: WebsiteCandidate,
  contact: ContactRow,
  review: ActivityReview,
  at: Date,
  reader?: PageReader,
  fallback: readonly LyaWebsiteExcerpt[] = [],
  companyEvidence?: AutopilotCompanyEvidence,
): Promise<OutreachQualification> {
  const website = reader ? await websiteQualificationEvidence(context, candidate, reader) : [];
  const evidence = website.length ? website : fallback;
  const timestamp = at.getTime();
  const today = Date.parse(at.toISOString().slice(0, 10));
  const posts = review.posts.filter((post) => {
    const published = Date.parse(post.day);
    return Boolean(post.details) && published <= today && today - published <= 90 * DAY;
  });
  let companyScore: number | null = null;
  let combinedScore: number | null = null;
  if (evidence.length || candidate.quote) {
    if (review.status === "found" && posts.length) {
      const pair = await scoreActivityComparison(context, candidate, evidence, posts);
      companyScore = pair.company_only;
      combinedScore = pair.with_linkedin;
    } else {
      const [base] = await scoreShortlist(context, [candidate], new Map([[candidate.id, evidence]]));
      companyScore = base ?? null;
    }
  }
  const companyDomain = getRegistrableDomain(candidate.domain);
  const publishedRequests = (companyEvidence?.rows ?? []).map((row) => toFindingView(row, {
    today: at, freshnessMonths: context.criteria.freshness_months,
  })).flatMap((fact) => fact.citable && fact.label === "VERIFIED_SOURCE" && fact.published_on &&
    Date.parse(fact.published_on) <= today && fact.source_url && fact.snippet && companyDomain &&
    getRegistrableDomain(fact.source_url) === companyDomain
    ? [{ url: fact.source_url, details: fact.snippet, source: "company" as const }]
    : []);
  const serviceNeed = findOutreachServiceNeed([
    ...(review.status === "found" ? posts.map((post) => ({ ...post, source: "linkedin" as const })) : []),
    ...publishedRequests,
  ], context.profile.offering.map((item) => item.text), candidate.name);
  const endOfWindow = posts.map((post) => Date.parse(post.day) + 91 * DAY);
  const retry = review.status === "unavailable" || !posts.length || combinedScore === null ? 60 * 60_000 : DAY;
  return {
    company_id: contact.company_id, contact_id: contact.id,
    company_name: candidate.name, contact_name: contact.name,
    company_score: companyScore, combined_score: combinedScore, linkedin_evidence: "post_details",
    evidence_checks: {
      icp_match: companyEvidence ? autopilotOutreachIcpMatch(context.criteria, companyEvidence, at) : false,
      service_need: serviceNeed,
      ...(companyEvidence?.stage ? { stage_evidence: companyEvidence.stage } : {}),
    },
    history: posts.length ? review.status : review.status === "unavailable" ? "unavailable" : "none_verified",
    posts: posts.map(({ url, day, topics }) => ({ url, day, topics })), checked_at: at.toISOString(),
    expires_at: new Date(Math.min(timestamp + retry, ...endOfWindow)).toISOString(),
  };
}

export async function hasQualifiedOutreach(store: Store, org: string, contact: ContactRow, at: Date): Promise<boolean> {
  if (contact.do_not_contact || contact.thread_closed_at) return false;
  const icp = await store.latestIcp(org);
  if (!icp) return false;
  const saved = await store.getOutreachQualification(org, contact.id, icp.version);
  return saved !== null && saved.profile_url === contact.profile_url &&
    saved.result.company_id === contact.company_id && saved.result.contact_id === contact.id &&
    isOutreachQualified(saved.result, at);
}

/** Refresh outside the companion claim. Claims only accept a fresh saved review for the same contact and ICP. */
export async function refreshOutreachQualification(store: Store, org: string, contact: ContactRow, at: Date): Promise<void> {
  const version = await store.latestIcp(org);
  if (!version || contact.do_not_contact || contact.thread_closed_at) return;
  const saved = await store.getOutreachQualification(org, contact.id, version.version);
  if (saved?.profile_url === contact.profile_url && isCurrentOutreachReview(saved.result, at)) return;

  const [icps, company, research, run] = await Promise.all([
    store.listIcpVersionsForServer(org), store.getRunCompany(org, contact.company_id),
    store.loadEvidence(org, contact.company_id), store.getLatestDiscoveryRun(org),
  ]);
  const current = toIcpState(icps).current;
  const context = current && current.version === version.version ? icpToOfferInput(current) : null;
  if (!context || !company || company.status !== "RESEARCHED" || research.injectionFlagged) return;

  const prior = run && run.icp_version === current?.version
    ? (await store.listCandidates(org, run.id)).find((candidate) => !candidate.removed &&
      (candidate.company_id === company.id || candidate.domain === company.domain))
    : undefined;
  const facts = research.rows.map((row) => toFindingView(row, { today: at, freshnessMonths: context.criteria.freshness_months }))
    .filter((fact) => fact.citable && fact.snippet);
  const candidate: WebsiteCandidate = prior ?? {
    id: company.id, name: company.name, domain: company.domain, country: company.country,
    source_url: "https://" + company.domain + "/", quote: facts[0]?.snippet ?? "",
    fit: [], matched_count: 0, checked_count: 0,
  };
  const review = await loadPublicDecisionMakerActivity(org, company, contact, at);
  const fallback: LyaWebsiteExcerpt[] = facts.slice(prior ? 0 : 1, prior ? 3 : 4)
    .map((fact) => ({ text: fact.snippet!, source: "research" }));
  // Only worth a search once the history check can pass; the stage lookup is cached per company.
  const evidence = review.status === "found" && review.posts.length
    ? await withCompanyStage(context.criteria, { company, icpVersion: version.version, rows: research.rows }, at)
    : { company, icpVersion: version.version, rows: research.rows };
  const result = await evaluateOutreachQualification(context, candidate, contact, review, at, pageReaderForRun(), fallback, evidence);
  await store.saveOutreachQualification(org, context.icp_version, { profile_url: contact.profile_url, result });
}
