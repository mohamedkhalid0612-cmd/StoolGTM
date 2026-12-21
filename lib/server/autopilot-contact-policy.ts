import { titleKeywordsFromRoles, type IcpInput } from "@/lib/contracts";
import { scoringInputFor, toFindingView, type StoredFinding } from "@/lib/domain/evidence";
import { linkedinCompanyName, spokenBrandName } from "@/lib/research/discovery/brand";
import { nicheLevelOf } from "@/lib/research/discovery/fit";
import { computeScore, mentionsAffirmed } from "@/lib/research/scoring";
import { parseEmployeeRange } from "@/lib/research/verify";
import type { StageEvidence } from "@/lib/research/company-stage";
import { loadCompanyStageEvidence } from "./autopilot-company-stage";
import type { Store } from "./store";

/**
 * Size determines how high to start. An unknown size leaves the decision with functional leaders. A startup (the ICP asks for one) is led by its founders whatever its head count says: a company
 * founded in 2025 with a wide size range still has no marketing department to find (owner report 2026-12-20: the search for A2B asked only for marketing leaders and the six-title cap cut CEO).
 */
export function decisionTitles(employees: number | null, functionalRoles: readonly string[], startup = false) {
  const primary = titleKeywordsFromRoles(functionalRoles).slice(0, 3);
  const growthRoles = primary.includes("head of marketing") ? ["head of growth and marketing", "growth and marketing lead"] : [];
  const specialties = primary.flatMap((role) => {
    const match = /^(?:head|director|vp|vice president) of (.+)$/i.exec(role);
    return match ? [`VP of ${match[1]}`, `${match[1]} Director`] : [];
  });
  if (startup || (employees !== null && employees <= 50)) {
    return titleKeywordsFromRoles(["Founder", "CEO", "Managing Director", "Owner", ...primary, "Director", "General Manager"]);
  }
  if (employees !== null && employees <= 250) {
    return titleKeywordsFromRoles([...primary, ...growthRoles, ...specialties.slice(0, 1), "CEO", ...specialties.slice(1, 2), "VP", "Director", "General Manager", "COO"]);
  }
  return titleKeywordsFromRoles([...primary, ...growthRoles, ...specialties.slice(0, 2), "VP", "Director", "General Manager", "COO"]);
}

const BUSINESS_SOFTWARE = /^b2b software(?: companies)?$/i;
const productForBusinesses = (value: string): boolean =>
  /\b(?:software|saas|platform)\b/i.test(value) &&
  /\b(?:its own|our own|their own|owns?|operates|developed|sells?|offers?|provides?|built|runs?)\b/i.test(value) &&
  /\b(?:b2b|business(?:es)?|enterprises?|companies|organisations?|organizations?|finance teams?)\b/i.test(value);

function startupEvidence(field: string | undefined, value: string, year: number): boolean {
  if (field === "company_stage" && /^(?:early[- ]stage startup|startup|(?:pre[- ]seed|seed|series a)(?: startup| funding)?)\.?$/i.test(value.trim())) return true;
  if (/\b(?:as a startup,? we|we are (?:an? )?(?:early[- ]stage )?startup)\b/i.test(value)) return true;
  if (/\b(?:has raised|we raised|raised a)\b.{0,85}\b(?:pre[- ]seed|seed|series a)\b/i.test(value)) return true;
  if (field !== "founding_year" && field !== "company_stage") return false;
  const found = /\b(?:founded|incorporated|established)(?: in)?\s+(20\d{2})\b/i.exec(value);
  const foundingYear = found ? Number(found[1]) : NaN;
  return foundingYear >= year - 3 && foundingYear <= year;
}

export type AutopilotCompanyEvidence = {
  company: { id: string; country: string; employees: number | null };
  icpVersion: number;
  rows: readonly StoredFinding[];
  /** Public proof of an early round or a recent founding year, found by search when the company's own pages state no stage (see withCompanyStage). */
  stage?: StageEvidence | null;
};

const isStartupFact = (row: { field?: string; claim: string }, year: number) => startupEvidence(row.field, row.claim, year);

/**
 * When the ICP asks for startups and research found no sourced stage, look once for public proof (funding round or founding year). Fail-closed:
 * no proof leaves the evidence as it was and the company stays unqualified.
 */
export async function withCompanyStage<T extends AutopilotCompanyEvidence>(
  criteria: IcpInput, evidence: T & { company: { name: string; domain: string } }, at: Date,
): Promise<T> {
  if (criteria.company_stage !== "startup") return evidence;
  const year = at.getUTCFullYear();
  const sourced = evidence.rows.map((row) => toFindingView(row, { today: at, freshnessMonths: criteria.freshness_months }))
    .filter((row) => row.citable && (row.label === "VERIFIED_SOURCE" || row.label === "REGISTRY"));
  if (sourced.some((row) => isStartupFact(row, year))) return evidence;
  const stage = await loadCompanyStageEvidence({ ...evidence.company, country: evidence.company.country }, at);
  return stage ? { ...evidence, stage } : evidence;
}

function researchedCompanyFit(criteria: IcpInput, { company, icpVersion, rows, stage }: AutopilotCompanyEvidence, at: Date) {
  const outcome = computeScore(scoringInputFor({
    companyId: company.id, icpVersion, icp: criteria, company, rows, today: at,
  }));
  const facts = rows.map((row) => toFindingView(row, { today: at, freshnessMonths: criteria.freshness_months })).filter((row) => row.citable);
  const sourced = facts.filter((row) => row.label === "VERIFIED_SOURCE" || row.label === "REGISTRY");
  if (criteria.company_stage === "startup" && !sourced.some((row) => isStartupFact(row, at.getUTCFullYear())) &&
      !(stage && isStartupFact(stage, at.getUTCFullYear()))) return null;
  const b2bSoftware = criteria.industries.some((industry) => BUSINESS_SOFTWARE.test(industry)) &&
    sourced.some((row) => row.field === "industry" && productForBusinesses(`${row.claim} ${row.snippet ?? ""}`));
  if (!b2bSoftware && !outcome.score?.criteria.some((item) => item.id === "C1_industry" && item.result === "MET" &&
      item.fact_ids.some((id) => facts.some((row) => row.id === id)))) return null;
  const niche = criteria.niche?.trim();
  if (niche && !(b2bSoftware && BUSINESS_SOFTWARE.test(niche)) && !facts.some((row) => row.label === "VERIFIED_SOURCE" && (row.field === "industry" || row.signal_type === "website") &&
      nicheLevelOf(niche, `${row.claim} ${row.snippet ?? ""}`) > 0)) return null;
  return { outcome, facts, sourced };
}

/** Apply the full company criteria before outreach, including country and any hard employee range. */
export function autopilotOutreachIcpMatch(criteria: IcpInput, evidence: AutopilotCompanyEvidence, at: Date): boolean {
  if (!criteria.countries.includes(evidence.company.country.toUpperCase())) return false;
  const fit = researchedCompanyFit(criteria, evidence, at);
  if (!fit || fit.outcome.status !== "SCORED") return false;
  if (fit.sourced.some((row) => (row.field === "industry" || row.signal_type === "website") &&
    criteria.exclusions.some((term) => mentionsAffirmed(`${row.claim} ${row.snippet ?? ""}`, term)))) return false;
  return !fit.outcome.score?.criteria.some((item) => item.id === "C2_size" && item.result !== "MET");
}

/** Look up the same research used for fit and suggest suitable roles based on company size. */
export async function autopilotContactPolicy(store: Store, orgId: string, companyId: string, roles: readonly string[], at: Date) {
  const [company, icp, evidence] = await Promise.all([
    store.getRunCompany(orgId, companyId),
    store.latestIcp(orgId),
    store.loadEvidence(orgId, companyId),
  ]);
  if (!company || company.status !== "RESEARCHED" || !icp || !evidence.runId || evidence.injectionFlagged) return null;
  const withStage = await withCompanyStage(icp.criteria, { company, icpVersion: icp.version, rows: evidence.rows }, at);
  const fit = researchedCompanyFit(icp.criteria, withStage, at);
  if (!fit) return null;
  const sizes = fit.facts.filter((row) => row.field === "employee_count" && row.label !== "USER_SUPPLIED")
    .flatMap((row) => {
      const range = parseEmployeeRange(row.claim);
      return range ? [range.hi] : [];
    });
  const employees = sizes.length ? Math.max(...sizes) : company.employees;
  // The people search asks LinkedIn for the company by name, so the name must be the one LinkedIn knows. In order: the LinkedIn company page the company's OWN website links to ("a2b-softwares-llc"),
  // then the name its verified pages write for itself, then the stored name (owner report 2026-12-20: the record said "A2bsoftware", the site "A2b Software", LinkedIn "A2B Softwares").
  const links = (await store.loadMentions(orgId, companyId)).links;
  const onLinkedin = links.flatMap((link) => (link.platform === "LINKEDIN" ? [linkedinCompanyName(link.url, company.domain)] : [])).find((name) => name !== null) ?? null;
  const spoken = onLinkedin ?? spokenBrandName(company.domain, evidence.rows.filter((row) => row.label === "VERIFIED_SOURCE" && row.snippet).map((row) => row.snippet as string));
  return { company_name: spoken ?? company.name, title_keywords: decisionTitles(employees, roles, icp.criteria.company_stage === "startup") };
}
