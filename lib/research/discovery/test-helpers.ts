/** Test helper (not imported by production code): builds a LeadGenContext from criteria. */
import type { LeadGenContext } from "../../contracts/offers";

export interface CriteriaInput {
  industries?: string[];
  countries?: string[];
  employees_min?: number;
  employees_max?: number;
  exclusions?: string[];
  niche?: string;
}

export function ctx(c: CriteriaInput = {}, profile: Record<string, unknown> = {}): LeadGenContext {
  return {
    icp_version: 1,
    offer: {} as never,
    criteria: { industries: ["Dental clinics"], countries: ["GB"], signals: [], exclusions: [], freshness_months: 12, ...c },
    qualification: [],
    profile: profile as never,
  } as LeadGenContext;
}
