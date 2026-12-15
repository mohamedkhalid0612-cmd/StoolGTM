/**
 * The small, shared part of the mock campaigns (CR-015 phase C): where the rows live and who is in which ACTIVE campaign. It imports nothing from the other
 * outreach mocks, so mocks/outreach.ts (a sent message names its campaign) and mocks/campaigns.ts (the routes) can both use it without a cycle.
 * Contract: lib/contracts/campaign.ts and lib/contracts/outreach.ts (`CampaignRef`).
 */
import type { CampaignRef } from "@/lib/contracts/outreach";
import type { MockCampaign, MockCampaignMember, MockDb } from "./state";

/** The campaigns of the mock organization (stored state written before phase C has none). */
export const campaignRows = (db: MockDb): MockCampaign[] => (db.campaigns ??= []);

/** The companies that were added to a campaign and not removed (stored state written before phase C has none). */
export const memberRows = (db: MockDb): MockCampaignMember[] => (db.campaignMembers ??= []);

export const campaignRef = (c: Pick<MockCampaign, "id" | "name" | "status">): CampaignRef => ({ id: c.id, name: c.name, status: c.status });

/**
 * The ACTIVE campaign a company is in now, or null. A company is in at most one active campaign. Membership of an archived campaign is kept as history and
 * frees the company (it may join another active campaign).
 */
export function activeCampaignOf(db: MockDb, companyId: string): MockCampaign | null {
  for (const m of memberRows(db)) {
    if (m.company_id !== companyId) continue;
    const c = campaignRows(db).find((x) => x.id === m.campaign_id);
    if (c && c.status === "ACTIVE") return c;
  }
  return null;
}
